#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077

if [[ "${EUID}" -ne 0 ]]; then
  printf 'Run this staging-only installer with sudo.\n' >&2
  exit 1
fi

SCRIPT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="${REPO_ROOT:-$(cd "${SCRIPT_ROOT}/.." && pwd -P)}"
DEPLOY_ROOT=/srv/echo-archives
STAGING_USER=echo-archives-staging
STAGING_GROUP=echo-archives-staging
STAGING_SERVICE=echo-archives-staging.service
PRODUCTION_SERVICE=echo-archives.service
STAGING_ENV_FILE="${DEPLOY_ROOT}/shared/env/staging.env"
STAGING_STATE=/var/lib/echo-archives-staging
STAGING_DATABASE="${STAGING_STATE}/community.sqlite"
STAGING_RUNTIME="${DEPLOY_ROOT}/runtime/staging"
RELEASES="${DEPLOY_ROOT}/releases"

fail() {
  printf 'Staging isolation install failed: %s\n' "$*" >&2
  exit 1
}

STAGING_DATABASE_MODE=preserve
if [[ "$#" -gt 1 ]]; then
  fail "usage: install-staging-isolation.sh [--fresh-community-database]"
fi
if [[ "$#" -eq 1 ]]; then
  case "$1" in
    --fresh-community-database) STAGING_DATABASE_MODE=fresh ;;
    *) fail "usage: install-staging-isolation.sh [--fresh-community-database]" ;;
  esac
fi

for command_name in chown chmod cmp date find getent grep id install node passwd realpath rm setfacl stat systemctl systemd-analyze useradd; do
  command -v "${command_name}" >/dev/null 2>&1 || fail "required command is missing: ${command_name}"
done

[[ -d "${REPO_ROOT}" && ! -L "${REPO_ROOT}" ]] || fail "repository root is missing or unsafe"
[[ -f "${SCRIPT_ROOT}/echo-archives-staging.service" && ! -L "${SCRIPT_ROOT}/echo-archives-staging.service" ]] ||
  fail "reviewed staging unit is missing or unsafe"
[[ -f "${STAGING_ENV_FILE}" && ! -L "${STAGING_ENV_FILE}" ]] || fail "staging environment file is missing or unsafe"
[[ "$(stat -c '%a' "${STAGING_ENV_FILE}")" == 600 ]] || fail "staging environment file must remain mode 0600"
[[ -d "${STAGING_STATE}" && ! -L "${STAGING_STATE}" ]] || fail "staging state directory is missing or unsafe"
[[ -d "${STAGING_RUNTIME}" && ! -L "${STAGING_RUNTIME}" ]] || fail "staging runtime directory is missing or unsafe"
[[ -d "${RELEASES}" && ! -L "${RELEASES}" ]] || fail "release directory is missing or unsafe"

PRODUCTION_PID_BEFORE="$(systemctl show "${PRODUCTION_SERVICE}" -p MainPID --value)"
[[ "${PRODUCTION_PID_BEFORE}" =~ ^[1-9][0-9]*$ ]] || fail "production service must be active before staging changes"
PRODUCTION_STATE_BEFORE="$(systemctl show "${PRODUCTION_SERVICE}" -p ActiveState --value)"
[[ "${PRODUCTION_STATE_BEFORE}" == active ]] || fail "production service is not active"

if ! id "${STAGING_USER}" >/dev/null 2>&1; then
  useradd --system --user-group --home-dir /nonexistent --shell /usr/sbin/nologin "${STAGING_USER}"
fi
getent passwd "${STAGING_USER}" >/dev/null || fail "dedicated staging user is unavailable"
getent group "${STAGING_GROUP}" >/dev/null || fail "dedicated staging group is unavailable"
STAGING_PASSWD_LINE="$(getent passwd "${STAGING_USER}")"
IFS=: read -r _ _ STAGING_UID _ _ STAGING_HOME STAGING_SHELL <<<"${STAGING_PASSWD_LINE}"
[[ "${STAGING_UID}" =~ ^[1-9][0-9]*$ && "${STAGING_UID}" -lt 1000 &&
  "${STAGING_HOME}" == /nonexistent && "${STAGING_SHELL}" == /usr/sbin/nologin ]] ||
  fail "existing staging account must be a locked system identity with no login shell or home"
[[ "$(id -Gn "${STAGING_USER}")" == "${STAGING_GROUP}" ]] ||
  fail "staging account must have only its dedicated primary group"
STAGING_GROUP_LINE="$(getent group "${STAGING_GROUP}")"
IFS=: read -r _ _ _ STAGING_GROUP_MEMBERS <<<"${STAGING_GROUP_LINE}"
[[ -z "${STAGING_GROUP_MEMBERS}" ]] || fail "dedicated staging group has unexpected members"
[[ "$(passwd -S "${STAGING_USER}" | awk '{print $2}')" == L ]] ||
  fail "dedicated staging account must have its password locked"

BACKUP_DIR="/var/backups/echo-archives/host-units/operation-ironclad-iii-staging-$(date -u +%Y%m%dT%H%M%SZ)-$$"
install -d -o root -g root -m 0700 "${BACKUP_DIR}"
if [[ -L "/etc/systemd/system/${STAGING_SERVICE}" ]]; then
  fail "installed staging unit is a symlink; resolve it before replacing the unit"
fi
if [[ -f "/etc/systemd/system/${STAGING_SERVICE}" && ! -L "/etc/systemd/system/${STAGING_SERVICE}" ]]; then
  install -o root -g root -m 0600 "/etc/systemd/system/${STAGING_SERVICE}" "${BACKUP_DIR}/${STAGING_SERVICE}.before"
fi
install -o root -g root -m 0600 "${STAGING_ENV_FILE}" "${BACKUP_DIR}/staging.env.before"
STAGING_ENV_CANDIDATE="${BACKUP_DIR}/staging.env.candidate"
install -o root -g root -m 0600 "${STAGING_ENV_FILE}" "${STAGING_ENV_CANDIDATE}"

ECHO_STAGING_ENV_EXAMPLE="$REPO_ROOT/deploy/env/staging.env.example" /usr/bin/node - "$STAGING_ENV_CANDIDATE" <<'NODE'
const crypto = require("node:crypto");
const fs = require("node:fs");
const file = process.argv[2];
const stat = fs.statSync(file);
let content = fs.readFileSync(process.env.ECHO_STAGING_ENV_EXAMPLE, "utf8");
const replacements = new Map([
  ["REPLACE_WITH_A_RANDOM_32_PLUS_CHARACTER_STAGING_SECRET", crypto.randomBytes(32).toString("hex")],
  ["REPLACE_WITH_A_RANDOM_32_PLUS_CHARACTER_STAGING_ANALYTICS_SECRET", crypto.randomBytes(32).toString("hex")],
]);
for (const [placeholder, value] of replacements) {
  if (content.split(placeholder).length !== 2) throw new Error("reviewed staging example has an invalid secret placeholder");
  content = content.replace(placeholder, value);
}
fs.writeFileSync(file, content, { mode: stat.mode & 0o777 });
fs.chmodSync(file, stat.mode & 0o777);
NODE

env -i PATH=/usr/bin:/bin NODE_ENV=production ECHO_ENV_FILE="${STAGING_ENV_CANDIDATE}" \
  /usr/bin/node --env-file="${STAGING_ENV_CANDIDATE}" "${REPO_ROOT}/deploy/validate-env.js" staging ||
  fail "staging environment validation failed; values were not printed"
env -i PATH=/usr/bin:/bin NODE_ENV=production ECHO_ENV_FILE="${STAGING_ENV_CANDIDATE}" \
  /usr/bin/node --env-file="${STAGING_ENV_CANDIDATE}" "${REPO_ROOT}/backend/scripts/check-config.js" ||
  fail "staging application configuration validation failed"

systemd-analyze verify "${SCRIPT_ROOT}/echo-archives-staging.service" || fail "staging unit verification failed"

# Stop and replace only staging. Its SQLite file and overlays are preserved by default.
systemctl stop "${STAGING_SERVICE}"
STAGING_DATABASE_PRESENT=false
STAGING_DATABASE_SIDECARS_PRESENT=false
for database_file in \
  "${STAGING_DATABASE}" \
  "${STAGING_DATABASE}-wal" \
  "${STAGING_DATABASE}-shm" \
  "${STAGING_DATABASE}-journal"; do
  if [[ -e "${database_file}" || -L "${database_file}" ]]; then
    [[ -f "${database_file}" && ! -L "${database_file}" ]] ||
      fail "staging database or SQLite sidecar is not a regular file"
    if [[ "${database_file}" == "${STAGING_DATABASE}" ]]; then
      STAGING_DATABASE_PRESENT=true
    else
      STAGING_DATABASE_SIDECARS_PRESENT=true
    fi
  fi
done
if [[ "${STAGING_DATABASE_SIDECARS_PRESENT}" == true && "${STAGING_DATABASE_PRESENT}" != true ]]; then
  fail "staging SQLite sidecars exist without the database; preserve and inspect them before continuing"
fi
if [[ "${STAGING_DATABASE_PRESENT}" == true ]]; then
  STAGING_DB_BACKUP="${BACKUP_DIR}/staging-community-before-isolation.sqlite"
  env -i PATH=/usr/bin:/bin NODE_ENV=production \
    /usr/bin/node "${REPO_ROOT}/tools/backup-database.js" \
    --source "${STAGING_DATABASE}" --destination "${STAGING_DB_BACKUP}" ||
    fail "could not create and integrity-check a private staging database copy"
  if [[ "${STAGING_DATABASE_MODE}" == fresh ]]; then
    STAGING_DATABASE_ARCHIVE="${BACKUP_DIR}/staging-community-original"
    install -d -o root -g root -m 0700 "${STAGING_DATABASE_ARCHIVE}"
    for database_file in \
      "${STAGING_DATABASE}" \
      "${STAGING_DATABASE}-wal" \
      "${STAGING_DATABASE}-shm" \
      "${STAGING_DATABASE}-journal"; do
      if [[ -e "${database_file}" ]]; then
        archived_file="${STAGING_DATABASE_ARCHIVE}/$(basename "${database_file}")"
        install -o root -g root -m 0600 -- "${database_file}" "${archived_file}" ||
          fail "could not preserve the original staging database and SQLite sidecars"
        cmp -s -- "${database_file}" "${archived_file}" ||
          fail "preserved staging database or SQLite sidecar failed byte comparison"
      fi
    done
    for database_file in \
      "${STAGING_DATABASE}" \
      "${STAGING_DATABASE}-wal" \
      "${STAGING_DATABASE}-shm" \
      "${STAGING_DATABASE}-journal"; do
      if [[ -e "${database_file}" ]]; then
        rm -- "${database_file}" || fail "could not prepare an empty staging community database"
      fi
    done
    [[ ! -e "${STAGING_DATABASE}" && ! -L "${STAGING_DATABASE}" ]] ||
      fail "original staging database remains at the active path"
  fi
fi
if find "${STAGING_STATE}" -xdev -type l -print -quit | grep -q .; then
  fail "staging state contains a symlink; refusing recursive ownership change"
fi
chown -R "${STAGING_USER}:${STAGING_GROUP}" "${STAGING_STATE}"
chmod 0750 "${STAGING_STATE}"
while IFS= read -r -d '' database_file; do
  chmod 0600 "${database_file}"
done < <(find "${STAGING_STATE}" -xdev -type f \( -name '*.sqlite' -o -name '*.sqlite-wal' -o -name '*.sqlite-shm' -o -name '*.sqlite-journal' \) -print0)

setfacl -m "u:${STAGING_USER}:r-x" "${DEPLOY_ROOT}" "${RELEASES}" "${DEPLOY_ROOT}/runtime" "${STAGING_RUNTIME}"
find "${RELEASES}" -xdev -type d -exec setfacl -m "u:${STAGING_USER}:r-x" {} +
find "${RELEASES}" -xdev -type f -exec setfacl -m "u:${STAGING_USER}:r--" {} +
find "${STAGING_RUNTIME}" -xdev -type d -exec setfacl -m "u:${STAGING_USER}:r-x" {} +
find "${STAGING_RUNTIME}" -xdev -type f -exec setfacl -m "u:${STAGING_USER}:r--" {} +
setfacl -d -m "u:${STAGING_USER}:r-x" "${STAGING_RUNTIME}"

source "${SCRIPT_ROOT}/runtime-mutable-paths.sh"
ACTIVE_STAGING_RUNTIME="$(realpath -e "${STAGING_RUNTIME}/current")" || fail "active staging runtime is unavailable"
[[ "${ACTIVE_STAGING_RUNTIME}" == "${STAGING_RUNTIME}/"* ]] || fail "active staging runtime resolves outside staging"
for relative_path in "${runtime_mutable_paths[@]}"; do
  path="${ACTIVE_STAGING_RUNTIME}/${relative_path}"
  if [[ -d "${path}" && ! -L "${path}" ]]; then
    find "${path}" -xdev -type d -exec setfacl -m "u:${STAGING_USER}:rwx,d:u:${STAGING_USER}:rwx" {} +
    find "${path}" -xdev -type f -exec setfacl -m "u:${STAGING_USER}:rw" {} +
  elif [[ -f "${path}" && ! -L "${path}" ]]; then
    setfacl -m "u:${STAGING_USER}:rw" "${path}"
  elif [[ -e "${path}" || -L "${path}" ]]; then
    fail "unexpected staging mutable path type: ${relative_path}"
  fi
done

install -o root -g root -m 0600 "${STAGING_ENV_CANDIDATE}" "${STAGING_ENV_FILE}"

install -o root -g root -m 0644 "${SCRIPT_ROOT}/echo-archives-staging.service" \
  "/etc/systemd/system/${STAGING_SERVICE}"
systemctl daemon-reload

PRODUCTION_PID_AFTER="$(systemctl show "${PRODUCTION_SERVICE}" -p MainPID --value)"
PRODUCTION_STATE_AFTER="$(systemctl show "${PRODUCTION_SERVICE}" -p ActiveState --value)"
[[ "${PRODUCTION_PID_AFTER}" == "${PRODUCTION_PID_BEFORE}" && "${PRODUCTION_STATE_AFTER}" == active ]] ||
  fail "production service state changed during staging installation"

printf '%s\n' \
  "Dedicated staging identity and reviewed systemd unit installed." \
  "Staging remains stopped until the exact release is deployed with ./deploy/echo staging <verified-sha>." \
  "Protected staging-unit/environment copies are in ${BACKUP_DIR}." \
  "Production remained active with PID ${PRODUCTION_PID_AFTER}."
if [[ "${STAGING_DATABASE_MODE}" == fresh ]]; then
  printf '%s\n' \
    "Staging will initialize a fresh community database on first startup; the prior database and SQLite sidecars are preserved in the root-only installer backup."
else
  printf '%s\n' "The existing staging community database and SQLite sidecars were preserved."
fi

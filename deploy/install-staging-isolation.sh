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

STAGING_DATA_MODE=preserve
if [[ "$#" -gt 1 ]]; then
  fail "usage: install-staging-isolation.sh [--fresh-staging-state]"
fi
if [[ "$#" -eq 1 ]]; then
  case "$1" in
    --fresh-staging-state) STAGING_DATA_MODE=fresh ;;
    *) fail "usage: install-staging-isolation.sh [--fresh-staging-state]" ;;
  esac
fi

for command_name in chown chmod date find findmnt flock getent grep id install mv node passwd realpath rm runuser setfacl stat systemctl systemd-analyze useradd; do
  command -v "${command_name}" >/dev/null 2>&1 || fail "required command is missing: ${command_name}"
done
mv --help 2>&1 | grep -q -- '--no-copy' || fail "mv must support --no-copy directory renames"

[[ -d "${REPO_ROOT}" && ! -L "${REPO_ROOT}" ]] || fail "repository root is missing or unsafe"
[[ -f "${SCRIPT_ROOT}/echo-archives-staging.service" && ! -L "${SCRIPT_ROOT}/echo-archives-staging.service" ]] ||
  fail "reviewed staging unit is missing or unsafe"
[[ -f "${STAGING_ENV_FILE}" && ! -L "${STAGING_ENV_FILE}" ]] || fail "staging environment file is missing or unsafe"
[[ "$(stat -c '%a' "${STAGING_ENV_FILE}")" == 600 ]] || fail "staging environment file must remain mode 0600"
[[ -d "${STAGING_STATE}" && ! -L "${STAGING_STATE}" ]] || fail "staging state directory is missing or unsafe"
[[ -d "${STAGING_RUNTIME}" && ! -L "${STAGING_RUNTIME}" ]] || fail "staging runtime directory is missing or unsafe"
[[ -d "${RELEASES}" && ! -L "${RELEASES}" ]] || fail "release directory is missing or unsafe"

STAGING_DEPLOY_OWNER="$(stat -c '%U' "${DEPLOY_ROOT}")" || fail "could not identify the release deployment owner"
STAGING_DEPLOY_GROUP="$(stat -c '%G' "${DEPLOY_ROOT}")" || fail "could not identify the release deployment group"
[[ "${STAGING_DEPLOY_OWNER}" != root && -n "${STAGING_DEPLOY_GROUP}" ]] ||
  fail "release deployment directory must have a non-root owner and group"
getent passwd "${STAGING_DEPLOY_OWNER}" >/dev/null || fail "release deployment account is unavailable"

PRODUCTION_PID_BEFORE="$(systemctl show "${PRODUCTION_SERVICE}" -p MainPID --value)"
[[ "${PRODUCTION_PID_BEFORE}" =~ ^[1-9][0-9]*$ ]] || fail "production service must be active before staging changes"
PRODUCTION_STATE_BEFORE="$(systemctl show "${PRODUCTION_SERVICE}" -p ActiveState --value)"
[[ "${PRODUCTION_STATE_BEFORE}" == active ]] || fail "production service is not active"
STAGING_STATE_BEFORE="$(systemctl show "${STAGING_SERVICE}" -p ActiveState --value)" || fail "could not inspect staging service state"

DEPLOYMENT_LOCK_FILE="${DEPLOY_ROOT}/shared/state/deployment.lock"
[[ -d "${DEPLOY_ROOT}/shared/state" && ! -L "${DEPLOY_ROOT}/shared/state" ]] ||
  fail "shared deployment state directory is missing or unsafe"
[[ -f "${DEPLOYMENT_LOCK_FILE}" && ! -L "${DEPLOYMENT_LOCK_FILE}" ]] ||
  fail "shared deployment lock is missing or unsafe"
exec 9<>"${DEPLOYMENT_LOCK_FILE}" || fail "could not open the shared deployment lock"
flock -n 9 || fail "another Echo release operation is already running"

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
[[ ! -e "/etc/systemd/system/${STAGING_SERVICE}" || -f "/etc/systemd/system/${STAGING_SERVICE}" ]] ||
  fail "installed staging unit is not a regular file"
STAGING_UNIT_MODE=0644
if [[ -f "/etc/systemd/system/${STAGING_SERVICE}" && ! -L "/etc/systemd/system/${STAGING_SERVICE}" ]]; then
  STAGING_UNIT_MODE="$(stat -c '%a' "/etc/systemd/system/${STAGING_SERVICE}")"
  install -o root -g root -m 0600 "/etc/systemd/system/${STAGING_SERVICE}" "${BACKUP_DIR}/${STAGING_SERVICE}.before"
fi
install -o root -g root -m 0600 "${STAGING_ENV_FILE}" "${BACKUP_DIR}/staging.env.before"
STAGING_ENV_CANDIDATE="${BACKUP_DIR}/staging.env.candidate"
install -o root -g root -m 0600 "${STAGING_ENV_FILE}" "${STAGING_ENV_CANDIDATE}"

STAGING_STOPPED_FOR_INSTALL=false
STAGING_STATE_ARCHIVE="${BACKUP_DIR}/staging-state-before-isolation"
STAGING_RUNTIME_ARCHIVE="${BACKUP_DIR}/staging-runtime-before-isolation"
FRESH_STATE_INCOMPLETE="${BACKUP_DIR}/staging-state-fresh-incomplete"
FRESH_RUNTIME_INCOMPLETE="${BACKUP_DIR}/staging-runtime-fresh-incomplete"

rollback_staging_install() {
  local rollback_ok=true
  local runtime_rollback_ok=true
  local state_rollback_ok=true

  if [[ -d "${STAGING_RUNTIME_ARCHIVE}" && ! -L "${STAGING_RUNTIME_ARCHIVE}" ]]; then
    if [[ -e "${STAGING_RUNTIME}" || -L "${STAGING_RUNTIME}" ]]; then
      if [[ ! -e "${FRESH_RUNTIME_INCOMPLETE}" && ! -L "${FRESH_RUNTIME_INCOMPLETE}" ]]; then
        mv --no-copy -T -- "${STAGING_RUNTIME}" "${FRESH_RUNTIME_INCOMPLETE}" || runtime_rollback_ok=false
      else
        runtime_rollback_ok=false
      fi
    fi
    if [[ "${runtime_rollback_ok}" == true ]]; then
      mv --no-copy -T -- "${STAGING_RUNTIME_ARCHIVE}" "${STAGING_RUNTIME}" || runtime_rollback_ok=false
    fi
    [[ "${runtime_rollback_ok}" == true ]] || rollback_ok=false
  fi

  if [[ -d "${STAGING_STATE_ARCHIVE}" && ! -L "${STAGING_STATE_ARCHIVE}" ]]; then
    if [[ -e "${STAGING_STATE}" || -L "${STAGING_STATE}" ]]; then
      if [[ ! -e "${FRESH_STATE_INCOMPLETE}" && ! -L "${FRESH_STATE_INCOMPLETE}" ]]; then
        mv --no-copy -T -- "${STAGING_STATE}" "${FRESH_STATE_INCOMPLETE}" || state_rollback_ok=false
      else
        state_rollback_ok=false
      fi
    fi
    if [[ "${state_rollback_ok}" == true ]]; then
      mv --no-copy -T -- "${STAGING_STATE_ARCHIVE}" "${STAGING_STATE}" || state_rollback_ok=false
    fi
    [[ "${state_rollback_ok}" == true ]] || rollback_ok=false
  fi

  if [[ -f "${BACKUP_DIR}/staging.env.before" ]]; then
    install -o "${STAGING_DEPLOY_OWNER}" -g "${STAGING_DEPLOY_GROUP}" -m 0600 \
      "${BACKUP_DIR}/staging.env.before" "${STAGING_ENV_FILE}" || rollback_ok=false
  else
    rollback_ok=false
  fi

  if [[ -f "${BACKUP_DIR}/${STAGING_SERVICE}.before" ]]; then
    install -o root -g root -m "${STAGING_UNIT_MODE}" \
      "${BACKUP_DIR}/${STAGING_SERVICE}.before" "/etc/systemd/system/${STAGING_SERVICE}" || rollback_ok=false
  else
    rm -f -- "/etc/systemd/system/${STAGING_SERVICE}" || rollback_ok=false
  fi

  systemctl daemon-reload || rollback_ok=false
  if [[ "${rollback_ok}" == true && "${STAGING_STATE_BEFORE}" == active ]]; then
    systemctl start "${STAGING_SERVICE}" || rollback_ok=false
    [[ "$(systemctl show "${STAGING_SERVICE}" -p ActiveState --value)" == active ]] || rollback_ok=false
  fi
  [[ "${rollback_ok}" == true ]]
}

handle_installer_exit() {
  local exit_status="$1"
  trap - EXIT
  if [[ "${exit_status}" -ne 0 && "${STAGING_STOPPED_FOR_INSTALL}" == true ]]; then
    set +e
    if rollback_staging_install; then
      printf '%s\n' "Staging installation failed; prior staging state, runtime, environment, and unit were restored." >&2
    else
      printf '%s\n' "Staging installation failed and automatic staging rollback was incomplete. Protected recovery material remains in ${BACKUP_DIR}." >&2
    fi
  fi
  exit "${exit_status}"
}
trap 'handle_installer_exit "$?"' EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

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
if [[ "${STAGING_DATA_MODE}" == fresh ]]; then
  [[ ! -e "${STAGING_RUNTIME_ARCHIVE}" && ! -L "${STAGING_RUNTIME_ARCHIVE}" &&
    ! -e "${STAGING_STATE_ARCHIVE}" && ! -L "${STAGING_STATE_ARCHIVE}" &&
    ! -e "${FRESH_RUNTIME_INCOMPLETE}" && ! -L "${FRESH_RUNTIME_INCOMPLETE}" &&
    ! -e "${FRESH_STATE_INCOMPLETE}" && ! -L "${FRESH_STATE_INCOMPLETE}" ]] ||
    fail "staging state archive destination already exists"
  if [[ -L "${STAGING_RUNTIME}/current" ]]; then
    STAGING_RUNTIME_TARGET="$(realpath -e "${STAGING_RUNTIME}/current")" ||
      fail "active staging runtime pointer is broken; preserve and inspect it before continuing"
    [[ "$(dirname "${STAGING_RUNTIME_TARGET}")" == "${STAGING_RUNTIME}" &&
      "$(basename "${STAGING_RUNTIME_TARGET}")" =~ ^[0-9a-f]{40}$ &&
      -d "${STAGING_RUNTIME_TARGET}" && ! -L "${STAGING_RUNTIME_TARGET}" ]] ||
      fail "active staging runtime pointer resolves outside its release-specific directory"
  elif [[ -e "${STAGING_RUNTIME}/current" ]]; then
    fail "staging runtime current path is not a symlink"
  fi
  [[ "$(stat -c '%d' "${STAGING_RUNTIME}")" == "$(stat -c '%d' "${BACKUP_DIR}")" ]] ||
    fail "staging runtime and protected installer backup are on different filesystems"
  [[ "$(stat -c '%d' "${STAGING_STATE}")" == "$(stat -c '%d' "${BACKUP_DIR}")" ]] ||
    fail "staging state and protected installer backup are on different filesystems"
  STAGING_RUNTIME_MOUNT_ID="$(findmnt -rn -o ID -T "${STAGING_RUNTIME}")" ||
    fail "could not identify the staging runtime mount"
  STAGING_STATE_MOUNT_ID="$(findmnt -rn -o ID -T "${STAGING_STATE}")" ||
    fail "could not identify the staging state mount"
  BACKUP_MOUNT_ID="$(findmnt -rn -o ID -T "${BACKUP_DIR}")" ||
    fail "could not identify the protected installer backup mount"
  [[ "${STAGING_RUNTIME_MOUNT_ID}" == "${BACKUP_MOUNT_ID}" ]] ||
    fail "staging runtime and protected installer backup are on different mounts"
  [[ "${STAGING_STATE_MOUNT_ID}" == "${BACKUP_MOUNT_ID}" ]] ||
    fail "staging state and protected installer backup are on different mounts"
  STAGING_RUNTIME_OWNER="$(stat -c '%U' "${DEPLOY_ROOT}/runtime")" ||
    fail "could not identify the deployment owner for a fresh staging runtime"
  STAGING_RUNTIME_GROUP="$(stat -c '%G' "${DEPLOY_ROOT}/runtime")" ||
    fail "could not identify the deployment group for a fresh staging runtime"
  [[ "${STAGING_RUNTIME_OWNER}" == "${STAGING_DEPLOY_OWNER}" &&
    "${STAGING_RUNTIME_GROUP}" == "${STAGING_DEPLOY_GROUP}" ]] ||
    fail "deployment and runtime ownership must match before a fresh staging runtime can be installed"
fi

STAGING_STOPPED_FOR_INSTALL=true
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
fi
if [[ "${STAGING_DATA_MODE}" == fresh ]]; then
  mv --no-copy -T -- "${STAGING_STATE}" "${STAGING_STATE_ARCHIVE}" ||
    fail "could not atomically preserve the prior staging state directory"
  install -d -o "${STAGING_USER}" -g "${STAGING_GROUP}" -m 0750 "${STAGING_STATE}" ||
    fail "could not create a fresh staging state directory"
  mv --no-copy -T -- "${STAGING_RUNTIME}" "${STAGING_RUNTIME_ARCHIVE}" ||
    fail "could not atomically preserve the prior staging runtime overlay"
  install -d -o "${STAGING_RUNTIME_OWNER}" -g "${STAGING_RUNTIME_GROUP}" -m 0750 "${STAGING_RUNTIME}" ||
    fail "could not create a fresh staging runtime directory"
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
if [[ -L "${STAGING_RUNTIME}/current" ]]; then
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
elif [[ "${STAGING_DATA_MODE}" != fresh || -e "${STAGING_RUNTIME}/current" ]]; then
  fail "active staging runtime is unavailable outside fresh-state installation"
fi

install -o "${STAGING_DEPLOY_OWNER}" -g "${STAGING_DEPLOY_GROUP}" -m 0600 \
  "${STAGING_ENV_CANDIDATE}" "${STAGING_ENV_FILE}"
runuser -u "${STAGING_DEPLOY_OWNER}" -- /usr/bin/test -r "${STAGING_ENV_FILE}" ||
  fail "staging environment is not readable by the release deployment user"

install -o root -g root -m 0644 "${SCRIPT_ROOT}/echo-archives-staging.service" \
  "/etc/systemd/system/${STAGING_SERVICE}"
systemctl daemon-reload

PRODUCTION_PID_AFTER="$(systemctl show "${PRODUCTION_SERVICE}" -p MainPID --value)"
PRODUCTION_STATE_AFTER="$(systemctl show "${PRODUCTION_SERVICE}" -p ActiveState --value)"
[[ "${PRODUCTION_PID_AFTER}" == "${PRODUCTION_PID_BEFORE}" && "${PRODUCTION_STATE_AFTER}" == active ]] ||
  fail "production service state changed during staging installation"

trap - EXIT
printf '%s\n' \
  "Dedicated staging identity and reviewed systemd unit installed." \
  "Staging remains stopped until the exact release is deployed with ./deploy/echo staging <verified-sha>." \
  "Protected staging-unit/environment copies are in ${BACKUP_DIR}." \
  "Production remained active with PID ${PRODUCTION_PID_AFTER}."
if [[ "${STAGING_DATA_MODE}" == fresh ]]; then
  printf '%s\n' \
    "Staging will initialize a fresh community database and runtime from the selected release; prior database, SQLite sidecars, and complete runtime overlay are preserved under ${BACKUP_DIR}."
else
  printf '%s\n' "The existing staging community database and runtime overlay were preserved."
fi

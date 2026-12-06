#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077

SCRIPT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
APP_RELEASE_ROOT="$(cd "${SCRIPT_ROOT}/.." && pwd -P)"
DATABASE_PATH="${1:-}"
EXPECTED_PODCASTS="${2:-}"
RESTORE_ROOT="${3:-}"

fail() {
  printf 'Isolated restore application failed: %s\n' "$*" >&2
  exit 1
}

[[ "${EUID}" -eq 0 ]] || fail "run this boundary helper with sudo"
[[ "$#" -eq 3 && "${EXPECTED_PODCASTS}" =~ ^[1-9][0-9]*$ ]] ||
  fail "usage: run-isolated-restored-application.sh DATABASE_FILE EXPECTED_PODCAST_COUNT RESTORE_ROOT"
[[ "${APP_RELEASE_ROOT}" =~ ^/srv/echo-archives/releases/[0-9a-f]{40}$ &&
  -d "${APP_RELEASE_ROOT}" && ! -L "${APP_RELEASE_ROOT}" &&
  "$(realpath -e -- "${APP_RELEASE_ROOT}")" == "${APP_RELEASE_ROOT}" ]] ||
  fail "application release path is missing or unsafe"
[[ -f "${SCRIPT_ROOT}/verify-restored-application.sh" &&
  ! -L "${SCRIPT_ROOT}/verify-restored-application.sh" ]] ||
  fail "isolated application verifier is missing or unsafe"
[[ "${RESTORE_ROOT}" == /var/lib/echo-archives-monitoring/restore-verify.* &&
  -d "${RESTORE_ROOT}" && ! -L "${RESTORE_ROOT}" &&
  "$(realpath -e -- "${RESTORE_ROOT}")" == "${RESTORE_ROOT}" ]] ||
  fail "restore root is outside the guarded service-state directory"
[[ -f "${DATABASE_PATH}" && ! -L "${DATABASE_PATH}" &&
  "$(realpath -e -- "${DATABASE_PATH}")" == "${RESTORE_ROOT}"/database/*.sqlite ]] ||
  fail "restored database path is outside the selected restore root"
DATABASE_DIRECTORY="$(dirname -- "${DATABASE_PATH}")"
[[ -d "${DATABASE_DIRECTORY}" && ! -L "${DATABASE_DIRECTORY}" &&
  "$(realpath -e -- "${DATABASE_DIRECTORY}")" == "${RESTORE_ROOT}/database" ]] ||
  fail "restored database directory is unsafe"
for database_file in \
  "${DATABASE_PATH}" \
  "${DATABASE_PATH}-journal" \
  "${DATABASE_PATH}-shm" \
  "${DATABASE_PATH}-wal"; do
  if [[ -e "${database_file}" || -L "${database_file}" ]]; then
    [[ -f "${database_file}" && ! -L "${database_file}" ]] ||
      fail "restored database sidecar is unsafe"
    chown charlie:charlie "${database_file}"
    chmod 0600 "${database_file}"
  fi
done
chown root:charlie "${RESTORE_ROOT}"
chmod 0710 "${RESTORE_ROOT}"
chown charlie:charlie "${DATABASE_DIRECTORY}"
chmod 0700 "${DATABASE_DIRECTORY}"
ISOLATED_VERIFIER="${RESTORE_ROOT}/verify-restored-application.sh"
[[ ! -e "${ISOLATED_VERIFIER}" && ! -L "${ISOLATED_VERIFIER}" ]] ||
  fail "isolated verifier destination already exists"
command -v install >/dev/null 2>&1 || fail "install is unavailable"
install -o root -g root -m 0500 -- \
  "${SCRIPT_ROOT}/verify-restored-application.sh" "${ISOLATED_VERIFIER}" ||
  fail "could not stage the isolated application verifier"
[[ "$(stat -c '%U:%G %a' "${ISOLATED_VERIFIER}")" == "root:root 500" ]] ||
  fail "staged isolated verifier permissions are unsafe"
if ! /usr/bin/node - "${APP_RELEASE_ROOT}/release.json" "$(basename "${APP_RELEASE_ROOT}")" <<'NODE'
const fs = require("node:fs");
const [file, expected] = process.argv.slice(2);
try {
  process.exit(JSON.parse(fs.readFileSync(file, "utf8")).commit === expected ? 0 : 1);
} catch {
  process.exit(1);
}
NODE
then
  fail "release metadata does not match the selected directory"
fi

command -v systemd-run >/dev/null 2>&1 || fail "systemd-run is unavailable"
unit_name="echo-archives-restore-app-${BASHPID}-$(date +%s%N)"
exec /usr/bin/systemd-run --quiet --wait --pipe --collect \
  --unit="${unit_name}" \
  --property=Type=exec \
  --property=User=root \
  --property=Group=root \
  --property=PrivateNetwork=yes \
  --property=PrivateTmp=yes \
  --property=PrivateDevices=yes \
  --property=PrivateIPC=yes \
  --property=ProtectSystem=strict \
  --property="ReadWritePaths=/var/tmp ${DATABASE_DIRECTORY}" \
  --property=ProtectHome=read-only \
  --property=ProtectProc=invisible \
  --property=ProcSubset=pid \
  --property=ProtectClock=yes \
  --property=ProtectControlGroups=yes \
  --property=ProtectHostname=yes \
  --property=ProtectKernelLogs=yes \
  --property=ProtectKernelModules=yes \
  --property=ProtectKernelTunables=yes \
  --property=NoNewPrivileges=yes \
  --property='CapabilityBoundingSet=CAP_SETUID CAP_SETGID' \
  --property=LockPersonality=yes \
  --property=RestrictNamespaces=yes \
  --property=RestrictRealtime=yes \
  --property=SystemCallArchitectures=native \
  --property='RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6' \
  --property='InaccessiblePaths=-/srv/echo-archives/current -/srv/echo-archives/runtime/production -/srv/echo-archives/shared/env/production.env -/srv/echo-archives/shared/state -/var/lib/echo-archives -/var/backups/echo-archives' \
  --property="ReadOnlyPaths=${APP_RELEASE_ROOT} ${ISOLATED_VERIFIER}" \
  -- /usr/bin/env \
    "APP_USER=charlie" \
    "REPO_ROOT=${APP_RELEASE_ROOT}" \
    "RESTORE_ALLOWED_ROOT=${RESTORE_ROOT}" \
    "PATH=/usr/bin:/bin" \
    /bin/bash "${ISOLATED_VERIFIER}" \
    "${DATABASE_PATH}" "${EXPECTED_PODCASTS}"

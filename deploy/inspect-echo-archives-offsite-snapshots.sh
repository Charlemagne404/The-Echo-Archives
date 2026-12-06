#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077

readonly ENV_FILE="/etc/echo-archives/pi-restic.env"
readonly PASSWORD_FILE="/etc/echo-archives/pi-restic-password"
readonly STATE_DIR="/var/lib/echo-archives-monitoring"
readonly DEPLOY_ROOT="/srv/echo-archives"
readonly EXPECTED_REPOSITORY="sftp:echo-backup-pi:/home/echo-backup/echo-archives-restic"
RELEASE_SHA="${1:-}"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

[[ "${EUID}" -eq 0 ]] || fail "Run as root with sudo."
[[ "$#" -eq 1 && "${RELEASE_SHA}" =~ ^[0-9a-f]{40}$ ]] ||
  fail "Usage: inspect-echo-archives-offsite-snapshots.sh FULL_40_CHARACTER_RELEASE_SHA"
[[ -d "${DEPLOY_ROOT}/releases/${RELEASE_SHA}" && ! -L "${DEPLOY_ROOT}/releases/${RELEASE_SHA}" &&
  "$(realpath -e -- "${DEPLOY_ROOT}/releases/${RELEASE_SHA}")" == "${DEPLOY_ROOT}/releases/${RELEASE_SHA}" ]] ||
  fail "Selected release directory is missing or unsafe."
readonly APP_RELEASE_ROOT="${DEPLOY_ROOT}/releases/${RELEASE_SHA}"
readonly WORKFLOW="${APP_RELEASE_ROOT}/deploy/offsite-backup-workflow.js"
[[ -f "${WORKFLOW}" && ! -L "${WORKFLOW}" ]] || fail "Off-site workflow helper is unavailable."
if ! /usr/bin/node - "${APP_RELEASE_ROOT}/release.json" "${RELEASE_SHA}" <<'NODE'
const fs = require("node:fs");
const [file, expected] = process.argv.slice(2);
try {
  process.exit(JSON.parse(fs.readFileSync(file, "utf8")).commit === expected ? 0 : 1);
} catch {
  process.exit(1);
}
NODE
then
  fail "Selected release metadata does not match the requested full SHA."
fi

[[ -f "${ENV_FILE}" && ! -L "${ENV_FILE}" ]] || fail "Protected Restic environment is unavailable."
[[ "$(stat -c '%U:%G %a' "${ENV_FILE}")" == "root:root 600" ]] ||
  fail "Protected Restic environment must be root:root mode 0600."
[[ -f "${PASSWORD_FILE}" && ! -L "${PASSWORD_FILE}" ]] || fail "Protected Restic password file is unavailable."
[[ "$(stat -c '%U:%G %a' "${PASSWORD_FILE}")" == "root:root 600" ]] ||
  fail "Protected Restic password file must be root:root mode 0600."

set -a
source "${ENV_FILE}"
set +a
[[ "${RESTIC_REPOSITORY:-}" == "${EXPECTED_REPOSITORY}" ]] ||
  fail "Configured repository differs from the reviewed Echo destination."
[[ "${RESTIC_PASSWORD_FILE:-}" == "${PASSWORD_FILE}" ]] ||
  fail "Configured password path differs from the protected Echo password file."
[[ -z "${RESTIC_PASSWORD:-}" ]] || fail "RESTIC_PASSWORD must not be stored inline in the environment file."
export HOME=/root
export RESTIC_CACHE_DIR=/var/cache/echo-archives-pi-restic

exec 9>"${STATE_DIR}/offsite-backup.lock"
/usr/bin/flock -n 9 || fail "Another Echo off-site backup or restore verification is active."
/usr/bin/restic cat config >/dev/null 2>&1 || fail "Configured Restic repository is unavailable."
ECHO_OFFSITE_LOCK_HELD=1 /usr/bin/node "${WORKFLOW}" inventory-restores

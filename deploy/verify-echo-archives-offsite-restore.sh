#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077

readonly ENV_FILE="/etc/echo-archives/pi-restic.env"
readonly PASSWORD_FILE="/etc/echo-archives/pi-restic-password"
readonly STATE_DIR="/var/lib/echo-archives-monitoring"
RELEASE_SHA=""
if [[ "$#" -ge 2 ]]; then RELEASE_SHA="$2"; fi
readonly RELEASE_SHA
readonly APP_RELEASE_ROOT="/srv/echo-archives/releases/$RELEASE_SHA"
readonly WORKFLOW="$APP_RELEASE_ROOT/deploy/offsite-backup-workflow.js"
readonly DATABASE_CHECK="$APP_RELEASE_ROOT/tools/check-database-backup.js"
readonly EXPECTED_REPOSITORY="sftp:echo-backup-pi:/home/echo-backup/echo-archives-restic"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

[[ "${EUID}" -eq 0 ]] || fail "Run as root with sudo."
[[ "$#" -eq 2 && "$1" =~ ^[0-9a-f]{64}$ && "$RELEASE_SHA" =~ ^[0-9a-f]{40}$ ]] ||
  fail "Usage: echo-archives-offsite-restore FULL_64_CHARACTER_SNAPSHOT_ID FULL_40_CHARACTER_RELEASE_SHA"
[[ -d "$APP_RELEASE_ROOT" && ! -L "$APP_RELEASE_ROOT" &&
  "$(realpath -e -- "$APP_RELEASE_ROOT")" == "$APP_RELEASE_ROOT" ]] ||
  fail "Selected application release directory is missing or unsafe."
[[ -f "${ENV_FILE}" && ! -L "${ENV_FILE}" ]] || fail "Protected Restic environment is unavailable."
[[ "$(stat -c '%U:%G %a' "${ENV_FILE}")" == "root:root 600" ]] ||
  fail "Protected Restic environment must be root:root mode 0600."
[[ -f "${PASSWORD_FILE}" && ! -L "${PASSWORD_FILE}" ]] || fail "Protected Restic password file is unavailable."
[[ "$(stat -c '%U:%G %a' "${PASSWORD_FILE}")" == "root:root 600" ]] ||
  fail "Protected Restic password file must be root:root mode 0600."
[[ -f "${WORKFLOW}" && ! -L "${WORKFLOW}" ]] || fail "Restore verification tool is unavailable."
[[ -f "${DATABASE_CHECK}" && ! -L "${DATABASE_CHECK}" ]] || fail "SQLite backup checker is unavailable."
if ! /usr/bin/node - "$APP_RELEASE_ROOT/release.json" "$RELEASE_SHA" <<'NODE'
const fs = require("node:fs");
const [file, expected] = process.argv.slice(2);
try {
  const release = JSON.parse(fs.readFileSync(file, "utf8"));
  process.exit(release.commit === expected ? 0 : 1);
} catch {
  process.exit(1);
}
NODE
then
  fail "Selected release metadata does not match the requested full SHA."
fi

set -a
# Root-owned mode-0600 file; never print or copy its values to the journal.
source "${ENV_FILE}"
set +a
[[ "${RESTIC_REPOSITORY:-}" == "${EXPECTED_REPOSITORY}" ]] ||
  fail "Configured repository differs from the reviewed Echo Pi destination."
[[ "${RESTIC_PASSWORD_FILE:-}" == "${PASSWORD_FILE}" ]] ||
  fail "Configured password path differs from the protected Echo password file."
[[ -z "${RESTIC_PASSWORD:-}" ]] ||
  fail "RESTIC_PASSWORD must not be stored inline in the environment file."
export HOME=/root
export RESTIC_CACHE_DIR=/var/cache/echo-archives-pi-restic

exec 9>"${STATE_DIR}/offsite-backup.lock"
/usr/bin/flock -n 9 || fail "Another Echo off-site backup or restore verification is active."
/usr/bin/restic cat config >/dev/null 2>&1 ||
  fail "Configured Restic repository is unavailable; no restore was attempted."
ECHO_RESTORE_APP_ROOT="$APP_RELEASE_ROOT" ECHO_OFFSITE_LOCK_HELD=1 /usr/bin/node "${WORKFLOW}" \
  verify-restore "$1" "${STATE_DIR}" "${DATABASE_CHECK}"

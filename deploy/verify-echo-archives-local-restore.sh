#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077

BACKUP_FILE="${1:-}"
RELEASE_SHA="${2:-}"
BACKUP_DIR=/var/backups/echo-archives
MAX_BACKUP_AGE_HOURS="${MAX_BACKUP_AGE_HOURS:-6}"
RESTORE_ROOT=""

fail() {
  printf 'Local restore verification failed: %s\n' "$*" >&2
  exit 1
}

cleanup() {
  if [[ -n "${RESTORE_ROOT}" &&
    "${RESTORE_ROOT}" == /var/lib/echo-archives-monitoring/restore-verify.local.* &&
    -d "${RESTORE_ROOT}" && ! -L "${RESTORE_ROOT}" ]]; then
    find "${RESTORE_ROOT}" -xdev -depth -delete
  fi
}
trap cleanup EXIT

[[ "${EUID}" -eq 0 ]] || fail "run this check with sudo"
[[ "$#" -eq 2 && "${RELEASE_SHA}" =~ ^[0-9a-f]{40}$ ]] ||
  fail "usage: verify-echo-archives-local-restore.sh BACKUP_FILE FULL_40_CHARACTER_RELEASE_SHA"
[[ "${MAX_BACKUP_AGE_HOURS}" =~ ^[1-9][0-9]*$ ]] ||
  fail "MAX_BACKUP_AGE_HOURS must be a positive integer"
[[ "${BACKUP_FILE}" == "${BACKUP_DIR}/"* && -f "${BACKUP_FILE}" && ! -L "${BACKUP_FILE}" ]] ||
  fail "select a regular local backup file directly under ${BACKUP_DIR}"
[[ "$(realpath -e -- "$(dirname -- "${BACKUP_FILE}")")" == "${BACKUP_DIR}" ]] ||
  fail "local backup directory resolves outside ${BACKUP_DIR}"
[[ "$(stat -c '%a' "${BACKUP_FILE}")" == 600 || "$(stat -c '%a' "${BACKUP_FILE}")" == 640 ]] ||
  fail "local backup file must remain private (mode 0600 or 0640)"
command -v cp >/dev/null 2>&1 || fail "required command is missing: cp"

APP_RELEASE_ROOT="/srv/echo-archives/releases/${RELEASE_SHA}"
[[ -d "${APP_RELEASE_ROOT}" && ! -L "${APP_RELEASE_ROOT}" &&
  "$(realpath -e -- "${APP_RELEASE_ROOT}")" == "${APP_RELEASE_ROOT}" ]] ||
  fail "selected application release directory is missing or unsafe"
[[ -f "${APP_RELEASE_ROOT}/tools/check-database-backup.js" &&
  ! -L "${APP_RELEASE_ROOT}/tools/check-database-backup.js" ]] ||
  fail "selected release database checker is missing or unsafe"
[[ -f "${APP_RELEASE_ROOT}/deploy/run-isolated-restored-application.sh" &&
  ! -L "${APP_RELEASE_ROOT}/deploy/run-isolated-restored-application.sh" ]] ||
  fail "selected release isolated application runner is missing or unsafe"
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
  fail "selected release metadata does not match the requested full SHA"
fi

[[ -d /var/lib/echo-archives-monitoring && ! -L /var/lib/echo-archives-monitoring ]] ||
  fail "protected monitoring state directory is unavailable"
RESTORE_ROOT="$(mktemp -d /var/lib/echo-archives-monitoring/restore-verify.local.XXXXXX)"
install -d -o root -g root -m 0700 "${RESTORE_ROOT}/database"
RESTORE_DATABASE="${RESTORE_ROOT}/database/community.sqlite"
drill_started_ns="$(/usr/bin/node -e 'process.stdout.write(process.hrtime.bigint().toString())')" ||
  fail "could not start monotonic restore-drill timing"
source_check_output="$(
  /usr/bin/node "${APP_RELEASE_ROOT}/tools/check-database-backup.js" \
    --file "${BACKUP_FILE}" \
    --max-age-hours "${MAX_BACKUP_AGE_HOURS}"
)" || fail "local backup failed SQLite integrity, schema, freshness, or privacy verification"
source_signature="$(stat -c '%d:%i:%s:%y:%a' "${BACKUP_FILE}")"
cp --preserve=mode,timestamps --no-preserve=ownership -- "${BACKUP_FILE}" "${RESTORE_DATABASE}" ||
  fail "could not make a timestamp-preserving private restore copy"
[[ "$(stat -c '%d:%i:%s:%y:%a' "${BACKUP_FILE}")" == "${source_signature}" ]] ||
  fail "selected local backup changed while its restore copy was created"
copy_check_output="$(
  /usr/bin/node "${APP_RELEASE_ROOT}/tools/check-database-backup.js" \
    --file "${RESTORE_DATABASE}" \
    --max-age-hours "${MAX_BACKUP_AGE_HOURS}"
)" || fail "restore copy failed SQLite integrity, schema, freshness, or privacy verification"
restore_summary="$(/usr/bin/node - "${source_check_output}" "${copy_check_output}" <<'NODE'
const [sourceText, copyText] = process.argv.slice(2);
const source = JSON.parse(sourceText);
const copy = JSON.parse(copyText);
for (const result of [source, copy]) {
  if (
    result.ok !== true || result.integrity !== "ok" ||
    result.foreignKeyViolations !== 0 ||
    !Number.isInteger(result.counts?.podcasts) || result.counts.podcasts < 1 ||
    !Number.isFinite(result.ageHours) || result.ageHours < 0
  ) process.exit(1);
}
if (
  source.bytes !== copy.bytes ||
  JSON.stringify(source.counts) !== JSON.stringify(copy.counts)
) process.exit(1);
process.stdout.write(`${source.counts.podcasts}\t${source.ageHours}`);
NODE
)" || fail "backup and isolated copy checks did not agree"
IFS=$'\t' read -r podcast_count backup_age_hours <<<"${restore_summary}"

application_output="$(/bin/bash "${APP_RELEASE_ROOT}/deploy/run-isolated-restored-application.sh" \
  "${RESTORE_DATABASE}" "${podcast_count}" "${RESTORE_ROOT}")" ||
  fail "isolated application validation failed"
printf '%s\n' "${application_output}"
restore_drill_duration_ms="$(/usr/bin/node - "${drill_started_ns}" <<'NODE'
const startedAt = BigInt(process.argv[2] || "0");
const elapsed = process.hrtime.bigint() - startedAt;
if (startedAt <= 0n || elapsed < 0n) process.exit(1);
process.stdout.write(String(elapsed / 1_000_000n));
NODE
)" || fail "could not calculate monotonic restore-drill duration"

printf 'Local restore verified: record_count=%s backup_age_hours=%s release=%s restore_drill_duration_ms=%s.\n' \
  "${podcast_count}" "${backup_age_hours}" "${RELEASE_SHA}" "${restore_drill_duration_ms}"

#!/usr/bin/env bash
# RECOVERY-ONLY: runs an isolated restored-application drill.
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077

APP_USER="${APP_USER:-charlie}"
SCRIPT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="${REPO_ROOT:-$(cd "${SCRIPT_ROOT}/.." && pwd -P)}"
PORT="${RESTORE_TEST_PORT:-3911}"
INTERNAL_HEALTH_PORT="$((PORT + 1000))"
DATABASE_PATH="${1:-}"
EXPECTED_PODCASTS="${2:-}"
OLLAMA_URL_OVERRIDE="${OLLAMA_URL_OVERRIDE:-http://127.0.0.1:11434/api/generate}"
VERIFY_ARCHIVIST_EXPECTED_SOURCE="${VERIFY_ARCHIVIST_EXPECTED_SOURCE:-}"
RESTORE_ALLOWED_ROOT="${RESTORE_ALLOWED_ROOT:-}"
APP_PID=""
APP_PGID=""
TEMP_DIR=""

cleanup() {
  if [[ "${APP_PGID}" =~ ^[1-9][0-9]*$ ]] && kill -0 -- "-${APP_PGID}" 2>/dev/null; then
    kill -TERM -- "-${APP_PGID}" 2>/dev/null || true
    wait "${APP_PID}" 2>/dev/null || true
  fi
  APP_PID=""
  APP_PGID=""
  if [[ -n "${TEMP_DIR}" &&
    "${TEMP_DIR}" == /var/tmp/echo-archives-restore-app.* &&
    -d "${TEMP_DIR}" &&
    ! -L "${TEMP_DIR}" ]]; then
    find "${TEMP_DIR}" -xdev -depth -delete
  fi
}
trap cleanup EXIT

on_signal() {
  local signal="$1"
  local status="$2"
  trap - EXIT INT TERM HUP
  echo "Restored application verification interrupted by ${signal}." >&2
  cleanup
  exit "${status}"
}
trap 'on_signal INT 130' INT
trap 'on_signal TERM 143' TERM
trap 'on_signal HUP 129' HUP

fail() {
  echo "Restored application verification failed: $*" >&2
  exit 1
}

[[ "${EUID}" -eq 0 ]] || fail "run this check through the root-owned restore drill"
[[ -f "${DATABASE_PATH}" && ! -L "${DATABASE_PATH}" ]] ||
  fail "restored database is missing, not regular, or a symlink"
if [[ "${DATABASE_PATH}" == /var/tmp/echo-archives-pi-restore.*/*.sqlite ]]; then
  restore_relative="${DATABASE_PATH#/var/tmp/}"
  restore_component="${restore_relative%%/*}"
  restore_root="/var/tmp/${restore_component}"
  [[ "${DATABASE_PATH}" == "${restore_root}/"* ]] ||
    fail "could not resolve the guarded local restore root"
elif [[ -n "${RESTORE_ALLOWED_ROOT}" &&
  "${RESTORE_ALLOWED_ROOT}" == /var/lib/echo-archives-monitoring/restore-verify.* &&
  -d "${RESTORE_ALLOWED_ROOT}" && ! -L "${RESTORE_ALLOWED_ROOT}" &&
  "${DATABASE_PATH}" == "${RESTORE_ALLOWED_ROOT}"/database/*.sqlite ]]; then
  restore_root="${RESTORE_ALLOWED_ROOT}"
else
  fail "database must be inside a guarded local or offsite restore directory"
fi
[[ "${EXPECTED_PODCASTS}" =~ ^[1-9][0-9]*$ ]] ||
  fail "expected podcast count must be a positive integer"
if [[ -n "${VERIFY_ARCHIVIST_EXPECTED_SOURCE}" ]]; then
  [[ "${VERIFY_ARCHIVIST_EXPECTED_SOURCE}" == "ollama" ||
    "${VERIFY_ARCHIVIST_EXPECTED_SOURCE}" == "fallback" ]] ||
    fail "VERIFY_ARCHIVIST_EXPECTED_SOURCE must be ollama, fallback, or blank"
fi
[[ "${PORT}" =~ ^[1-9][0-9]*$ && "${PORT}" -le 65535 ]] ||
  fail "RESTORE_TEST_PORT must be between 1 and 65535"
[[ "${INTERNAL_HEALTH_PORT}" -le 65535 ]] ||
  fail "RESTORE_TEST_PORT leaves no room for the loopback health listener"

for command_name in chown chmod curl date find grep kill mktemp node realpath runuser sed setsid sleep ss stat; do
  command -v "${command_name}" >/dev/null 2>&1 ||
    fail "required command is missing: ${command_name}"
done

if ss -H -ltn "sport = :${PORT}" | grep -q .; then
  fail "loopback verification port ${PORT} is already in use"
fi

canonical_restore_root="$(realpath -e -- "${restore_root}")"
canonical_database_path="$(realpath -e -- "${DATABASE_PATH}")"
[[ "${canonical_restore_root}" == "${restore_root}" &&
  "${canonical_database_path}" == "${canonical_restore_root}/"* ]] ||
  fail "restored database path resolves outside the guarded restore root"
database_dir="$(dirname -- "${DATABASE_PATH}")"
[[ "$(stat -c '%U:%G %a' "${restore_root}")" == "root:${APP_USER} 710" ]] ||
  fail "restore root permissions were not prepared by the isolated runner"
[[ "$(stat -c '%U:%G %a' "${database_dir}")" == "${APP_USER}:${APP_USER} 700" ]] ||
  fail "restored database directory permissions are not private"
for database_file in \
  "${DATABASE_PATH}" \
  "${DATABASE_PATH}-journal" \
  "${DATABASE_PATH}-shm" \
  "${DATABASE_PATH}-wal"; do
  if [[ -e "${database_file}" || -L "${database_file}" ]]; then
    [[ -f "${database_file}" && ! -L "${database_file}" ]] ||
      fail "restored SQLite sidecar is unsafe: ${database_file}"
    [[ "$(stat -c '%U:%G %a' "${database_file}")" == "${APP_USER}:${APP_USER} 600" ]] ||
      fail "restored SQLite file or sidecar permissions are not private"
  fi
done
runuser -u "${APP_USER}" -- test -r "${DATABASE_PATH}" ||
  fail "runtime account cannot read the restored database"
runuser -u "${APP_USER}" -- test -w "${database_dir}" ||
  fail "runtime account cannot write beside the restored database"

TEMP_DIR="$(mktemp -d /var/tmp/echo-archives-restore-app.XXXXXX)"
chown "${APP_USER}:${APP_USER}" "${TEMP_DIR}"
chmod 0700 "${TEMP_DIR}"
app_log="${TEMP_DIR}/application.log"
health_json="${TEMP_DIR}/health.json"
catalog_json="${TEMP_DIR}/catalog.json"
show_html="${TEMP_DIR}/show.html"
chat_json="${TEMP_DIR}/chat.json"
database_bytes_before="$(stat -c '%s' "${DATABASE_PATH}")"
application_started_ms="$(date +%s%3N)"

setsid runuser -u "${APP_USER}" -- env -i \
  HOME="${TEMP_DIR}" \
  PATH=/usr/bin:/bin \
  NODE_ENV=development \
  HOST=127.0.0.1 \
  PORT="${PORT}" \
  INTERNAL_HEALTH_PORT="${INTERNAL_HEALTH_PORT}" \
  STATIC_ROOT="${REPO_ROOT}" \
  SERVE_STATIC=true \
  SITE_URL=https://echoarchives.net \
  DB_PATH="${DATABASE_PATH}" \
  OLLAMA_URL="${OLLAMA_URL_OVERRIDE}" \
  REQUEST_TIMEOUT_MS=30000 \
  COMMUNITY_RATING_WRITES_ENABLED=false \
  COMMUNITY_TURNSTILE_ENABLED=false \
  PUBLIC_ANALYTICS_ENABLED=false \
  DATA_RETENTION_CLEANUP_ENABLED=false \
  IMPORT_SUBMISSION_COPY_RETENTION_ENABLED=false \
  ACCESS_LOG_ENABLED=false \
  ARCHIVIST_ENABLED=false \
  ECHO_RESTORE_DRILL=true \
  IMPORT_AUTO_WORKER=false \
  IMPORT_AUTO_DISCOVERY=false \
  /usr/bin/node "${REPO_ROOT}/backend/server.js" > "${app_log}" 2>&1 &
APP_PID="$!"
APP_PGID="${APP_PID}"

for attempt in {1..30}; do
  if curl --fail --silent --show-error --max-time 2 \
    --output "${health_json}" "http://127.0.0.1:${PORT}/api/health"; then
    application_ready_ms="$(date +%s%3N)"
    break
  fi
  if ! kill -0 "${APP_PID}" 2>/dev/null; then
    fail "isolated application exited before becoming healthy"
  fi
  if [[ "${attempt}" -eq 30 ]]; then
    fail "isolated application did not become healthy"
  fi
  sleep 1
done

curl --fail --silent --show-error --max-time 5 \
  --output "${health_json}" "http://127.0.0.1:${INTERNAL_HEALTH_PORT}/api/health" ||
  fail "isolated application detailed health listener did not become ready"

ss -H -ltn | awk -v port=":${PORT}" '
  index($4, port) && $4 != "127.0.0.1" port { bad = 1 }
  $4 == "127.0.0.1" port { found = 1 }
  END { exit(found && !bad ? 0 : 1) }
' || fail "isolated application is not listening only on 127.0.0.1:${PORT}"

curl --fail --silent --show-error --max-time 5 \
  --output "${catalog_json}" "http://127.0.0.1:${PORT}/data/shows.json"

first_show_id="$(
  node - "${health_json}" "${catalog_json}" "${EXPECTED_PODCASTS}" <<'NODE'
const fs = require("node:fs");
const [healthPath, catalogPath, expectedText] = process.argv.slice(2);
const health = JSON.parse(fs.readFileSync(healthPath, "utf8"));
const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
const expected = Number(expectedText);
if (
  health.ok !== true ||
  health.service !== "echo-archives" ||
  health.catalogCount !== expected ||
  health.durability?.journalMode !== "WAL" ||
  health.durability?.synchronous !== "FULL" ||
  !Array.isArray(catalog) ||
  catalog.length !== expected ||
  typeof catalog[0]?.id !== "string"
) process.exit(1);
process.stdout.write(catalog[0].id);
NODE
)" || fail "health and representative catalog read did not match the restored database"

curl --fail --silent --show-error --max-time 5 \
  --output "${show_html}" "http://127.0.0.1:${PORT}/shows/${first_show_id}"
grep -Fq "<title>" "${show_html}" ||
  fail "representative restored show page did not render HTML"

migration_lock_ms="$(node - "${app_log}" <<'NODE'
const fs = require("node:fs");
const log = fs.readFileSync(process.argv[2], "utf8");
for (const line of log.split(/\r?\n/)) {
  try {
    const record = JSON.parse(line);
    if (record.event === "startup_migrations_complete" && Number.isFinite(record.migrationLockDurationMs)) {
      process.stdout.write(String(record.migrationLockDurationMs));
      process.exit(0);
    }
  } catch (_error) {
    // Other application log lines are not part of this redacted measurement.
  }
}
process.exit(1);
NODE
)" || fail "isolated application did not report its startup migration lock duration"
application_startup_ms="$((application_ready_ms - application_started_ms))"
database_bytes_after="$(stat -c '%s' "${DATABASE_PATH}")"

if [[ -n "${VERIFY_ARCHIVIST_EXPECTED_SOURCE}" ]]; then
  curl --fail --silent --show-error --max-time 45 \
    --header "Content-Type: application/json" \
    --data '{"message":"What should I listen to next?","history":[]}' \
    --output "${chat_json}" "http://127.0.0.1:${PORT}/api/chat"
  node - "${chat_json}" "${VERIFY_ARCHIVIST_EXPECTED_SOURCE}" <<'NODE'
const fs = require("node:fs");
const [chatPath, expectedSource] = process.argv.slice(2);
const result = JSON.parse(fs.readFileSync(chatPath, "utf8"));
if (
  result.source !== expectedSource ||
  typeof result.answer !== "string" ||
  result.answer.trim().length === 0 ||
  !Array.isArray(result.recommendations)
) {
  const actualSource = typeof result.source === "string" ? result.source : "missing";
  console.error(
    `Ask the Archivist behavior mismatch: expected source ${expectedSource}, got ${actualSource}.`,
  );
  process.exit(1);
}
NODE
  echo "Ask the Archivist verified with ${VERIFY_ARCHIVIST_EXPECTED_SOURCE} response behavior."
fi

kill -TERM -- "-${APP_PGID}"
wait "${APP_PID}" || {
  status="$?"
  [[ "${status}" -eq 0 || "${status}" -eq 143 ]] ||
    fail "isolated application exited with unexpected status ${status}"
}
if ss -H -ltn "sport = :${PORT}" | grep -q .; then
  fail "isolated application listener remained after shutdown"
fi
APP_PID=""
APP_PGID=""

post_migration_counts="$(
  runuser -u "${APP_USER}" -- env -i PATH=/usr/bin:/bin HOME=/tmp \
    /usr/bin/node "${REPO_ROOT}/tools/check-database-backup.js" \
    --file "${DATABASE_PATH}" --max-age-hours 876000
)" || fail "restored database failed post-migration integrity, schema, or foreign-key checks"
post_migration_summary="$(node - "${post_migration_counts}" "${EXPECTED_PODCASTS}" <<'NODE'
const [output, expectedText] = process.argv.slice(2);
let result;
try { result = JSON.parse(output); } catch { process.exit(1); }
const expectedPodcasts = Number(expectedText);
if (
  result.ok !== true || result.integrity !== "ok" || result.foreignKeyViolations !== 0 ||
  result.counts?.podcasts !== expectedPodcasts ||
  !Number.isInteger(result.counts?.catalog_import_candidates) ||
  !Number.isInteger(result.counts?.community_profiles) ||
  !Number.isInteger(result.counts?.catalog_discovery_sources)
) process.exit(1);
process.stdout.write(JSON.stringify(result.counts));
NODE
)" || fail "post-migration restored database verification returned unexpected record counts"

echo "Isolated restored application verified: health, ${EXPECTED_PODCASTS} catalog records, and show HTML; post_migration_integrity=ok; foreign_key_violations=0; record_counts=${post_migration_summary}; startup_ms=${application_startup_ms}; migration_lock_ms=${migration_lock_ms}; database_bytes_before=${database_bytes_before}; database_bytes_after=${database_bytes_after}."

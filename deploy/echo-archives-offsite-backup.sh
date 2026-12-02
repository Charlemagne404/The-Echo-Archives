#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077

DEPLOY_ROOT="${DEPLOY_ROOT:-/srv/echo-archives}"
APP_RELEASE_ROOT="${APP_RELEASE_ROOT:-${DEPLOY_ROOT}/current}"
PUBLICATION_ROOT="${PUBLICATION_ROOT:-${DEPLOY_ROOT}/runtime/production/current}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/echo-archives}"
IMPORT_STAGING_DIR="${IMPORT_STAGING_DIR:-${PUBLICATION_ROOT}/import-staging}"
BACKEND_ENV="${BACKEND_ENV:-${DEPLOY_ROOT}/shared/env/production.env}"
SUCCESS_MARKER="/var/lib/echo-archives-monitoring/offsite-backup-success"
STATE_DIR="/var/lib/echo-archives-monitoring"
CACHE_DIR="${RESTIC_CACHE_DIR:-/var/cache/echo-archives-pi-restic}"
MAX_LOCAL_BACKUP_AGE_HOURS="${MAX_LOCAL_BACKUP_AGE_HOURS:-6}"
RETENTION_AUTHORIZATION="/etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf"
VERIFY_DIR=""
RETENTION_PROBE=""
WORKFLOW_SCRIPT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/offsite-backup-workflow.js"

log() {
  printf '[%s] %s\n' "$(date --iso-8601=seconds)" "$*"
}

cleanup() {
  if [[ -n "${RETENTION_PROBE}" &&
    "${RETENTION_PROBE}" == "${BACKUP_DIR}"/.retention-write-probe.* &&
    -f "${RETENTION_PROBE}" && ! -L "${RETENTION_PROBE}" ]]; then
    rm -f -- "${RETENTION_PROBE}"
  fi
  if [[ -n "${VERIFY_DIR}" &&
    "${VERIFY_DIR}" == "${STATE_DIR}"/recovery-staging.* &&
    -d "${VERIFY_DIR}" &&
    ! -L "${VERIFY_DIR}" ]]; then
    find "${VERIFY_DIR}" -xdev -depth -delete
  fi
}

fail() {
  log "ERROR: $*"
  exit 1
}

on_error() {
  local status="$?"
  local line="$1"
  trap - ERR
  log "ERROR: Off-site backup stopped at line ${line} with status ${status}."
  exit "${status}"
}

stage_private_configuration() {
  local source="$1"
  local destination_name="$2"
  [[ ! -L "${source}" ]] ||
    fail "Recovery configuration source is not a safe regular file: ${source}"
  if [[ ! -e "${source}" ]]; then
    log "Optional recovery configuration is absent: ${destination_name}."
    return 0
  fi
  [[ -f "${source}" ]] ||
    fail "Recovery configuration source is not a safe regular file: ${source}"
  install -m 0600 -- "${source}" \
    "${recovery_root}/configuration/${destination_name}"
}

stage_publication_directory() {
  local relative_path="$1"
  local source="${PUBLICATION_ROOT}/${relative_path}"
  local destination_parent="${recovery_root}/publication/$(dirname -- "${relative_path}")"
  [[ -d "${source}" && ! -L "${source}" ]] ||
    fail "Runtime publication directory is missing or unsafe: ${source}"
  if find "${source}" -xdev -type l -print -quit | grep -q .; then
    fail "Runtime publication directory contains a symbolic link: ${source}"
  fi
  install -d -m 0700 "${destination_parent}"
  cp --archive --no-dereference --one-file-system -- \
    "${source}" "${destination_parent}/"
}

stage_publication_file() {
  local relative_path="$1"
  local source="${PUBLICATION_ROOT}/${relative_path}"
  local destination="${recovery_root}/publication/${relative_path}"
  [[ -f "${source}" && ! -L "${source}" ]] ||
    fail "Runtime publication file is missing or unsafe: ${source}"
  install -D -m 0600 -- "${source}" "${destination}"
}

trap cleanup EXIT
trap 'on_error "${LINENO}"' ERR

on_signal() {
  local signal="$1"
  local status="$2"
  trap - EXIT ERR INT TERM HUP
  log "ERROR: Off-site backup interrupted by ${signal}."
  cleanup || log "ERROR: Temporary backup cleanup also failed."
  exit "${status}"
}
trap 'on_signal INT 130' INT
trap 'on_signal TERM 143' TERM
trap 'on_signal HUP 129' HUP

[[ "${EUID}" -eq 0 ]] || fail "Run this job through its root-owned systemd service."
[[ -f "${WORKFLOW_SCRIPT}" && ! -L "${WORKFLOW_SCRIPT}" ]] ||
  fail "Off-site backup workflow helper is missing or unsafe."

for command_name in basename chmod chown cmp cp cut date dirname find flock grep hostname install mktemp node realpath restic rm sed sort stat; do
  command -v "${command_name}" >/dev/null 2>&1 || fail "Required command is missing: ${command_name}"
done

[[ "${MAX_LOCAL_BACKUP_AGE_HOURS}" =~ ^[1-9][0-9]*$ ]] ||
  fail "MAX_LOCAL_BACKUP_AGE_HOURS must be a positive integer."
: "${RESTIC_REPOSITORY:?RESTIC_REPOSITORY must be set by /etc/echo-archives/pi-restic.env}"
: "${RESTIC_PASSWORD_FILE:?RESTIC_PASSWORD_FILE must be set by /etc/echo-archives/pi-restic.env}"
[[ "${RESTIC_REPOSITORY}" == "sftp:echo-backup-pi:/home/echo-backup/echo-archives-restic" ]] ||
  fail "RESTIC_REPOSITORY must match the reviewed Echo Raspberry Pi destination."
[[ -z "${RESTIC_PASSWORD:-}" ]] ||
  fail "RESTIC_PASSWORD must not be stored inline; configure RESTIC_PASSWORD_FILE."

[[ "${CACHE_DIR}" == "/var/cache/echo-archives-pi-restic" ]] ||
  fail "RESTIC_CACHE_DIR must be the reviewed Pi cache directory."
export RESTIC_CACHE_DIR="${CACHE_DIR}"
state_real="$(realpath -e -- "${STATE_DIR}")" ||
  fail "Backup state directory cannot be resolved safely."
cache_real="$(realpath -e -- "${CACHE_DIR}")" ||
  fail "Restic cache directory cannot be resolved safely."
[[ "${state_real}" != "${cache_real}" &&
  "${state_real}" != "${cache_real}"/* &&
  "${cache_real}" != "${state_real}"/* ]] ||
  fail "Recovery staging and the Restic cache must be separate directory trees."
[[ "${RESTIC_PASSWORD_FILE}" == /* ]] || fail "RESTIC_PASSWORD_FILE must be an absolute path."
[[ -f "${RESTIC_PASSWORD_FILE}" ]] || fail "RESTIC_PASSWORD_FILE does not exist."
[[ "$(stat -c '%U:%G' "${RESTIC_PASSWORD_FILE}")" == "root:root" ]] ||
  fail "RESTIC_PASSWORD_FILE must be owned by root:root."
[[ "$(stat -c '%a' "${RESTIC_PASSWORD_FILE}")" == "600" ]] ||
  fail "RESTIC_PASSWORD_FILE must have mode 0600."

latest_backup="$(
  find "${BACKUP_DIR}" -maxdepth 1 -type f -name '*.sqlite' -printf '%T@ %p\n' |
    sort -nr |
    sed -n '1p' |
    cut -d' ' -f2-
)"
[[ -n "${latest_backup}" ]] || fail "No completed local SQLite backup was found."

install -d -m 0755 -o root -g root "${STATE_DIR}"
install -d -m 0700 -o root -g root "${CACHE_DIR}"
exec 9>"${STATE_DIR}/offsite-backup.lock"
flock -n 9 || fail "Another Echo off-site backup or restore verification is active."
export ECHO_OFFSITE_LOCK_HELD=1
RETENTION_REQUEST="${ECHO_APPLY_RETENTION:-0}"
RETENTION_MODE="$(/usr/bin/node "${WORKFLOW_SCRIPT}" check-retention-authorization "${RETENTION_AUTHORIZATION}")" ||
  fail "ECHO_APPLY_RETENTION must be exactly 0 or 1."
if [[ "${RETENTION_REQUEST}" == "1" && "${RETENTION_MODE}" != "1" ]]; then
  log "Retention was requested by the environment but its separate reviewed root-owned authorization drop-in is absent or invalid; forcing no-prune mode."
fi
if [[ "${RETENTION_MODE}" == "1" ]]; then
  RETENTION_PROBE="$(mktemp "${BACKUP_DIR}/.retention-write-probe.XXXXXX")"
  [[ "${RETENTION_PROBE}" == "${BACKUP_DIR}"/.retention-write-probe.* &&
    -f "${RETENTION_PROBE}" && ! -L "${RETENTION_PROBE}" ]] ||
    fail "Completed-backup retention write probe returned an unsafe path."
  rm -f -- "${RETENTION_PROBE}"
  RETENTION_PROBE=""
  log "Explicit retention opt-in is active; the completed-backup directory is writable."
else
  log "Retention is disabled by default; existing remote snapshots and local backups will be preserved."
fi
# Restic deliberately excludes its own cache tree when that tree is supplied
# as a backup source. Keep the unencrypted, root-only recovery inventory in
# persistent service state instead; the EXIT trap removes it on every outcome.
VERIFY_DIR="$(mktemp -d "${STATE_DIR}/recovery-staging.XXXXXX")"
recovery_root="${VERIFY_DIR}/recovery"
staged_backup="${recovery_root}/database/$(basename -- "${latest_backup}")"
install -d -m 0700 "${recovery_root}/database" "${recovery_root}/configuration"
cp --preserve=mode,timestamps -- "${latest_backup}" "${staged_backup}"

log "Verifying a protected byte-for-byte staging copy of the newest completed local backup."
node "${APP_RELEASE_ROOT}/tools/check-database-backup.js" \
  --file "${staged_backup}" \
  --max-age-hours "${MAX_LOCAL_BACKUP_AGE_HOURS}"
cmp --silent -- "${latest_backup}" "${staged_backup}" ||
  fail "The verified staging copy differs from the selected local backup."

if [[ -L "${IMPORT_STAGING_DIR}" ]]; then
  fail "Importer staging root must not be a symbolic link: ${IMPORT_STAGING_DIR}"
fi
if [[ -d "${IMPORT_STAGING_DIR}" ]]; then
  if find "${IMPORT_STAGING_DIR}" -type l -print -quit | grep -q .; then
    fail "Importer staging contains a symbolic link: ${IMPORT_STAGING_DIR}"
  fi
  log "Staging importer cover state in the protected recovery inventory."
  cp --archive -- "${IMPORT_STAGING_DIR}" "${recovery_root}/import-staging"
fi

log "Staging every runtime-writable publication path in the protected recovery inventory."
for relative_path in \
  catalog-src/shows \
  catalog-src/collections \
  catalog-src/reviews \
  images/covers \
  images/generated/covers \
  data/reviews; do
  stage_publication_directory "${relative_path}"
done
for relative_path in \
  data/shows.json \
  data/collections.json \
  data/search-index.json \
  data/entities.json \
  data/entity-graph.json \
  data/runtime-evidence.json \
  data/archive-stats.json \
  data/tag-taxonomy.json \
  docs/generated/catalog-status.json \
  docs/generated/catalog-status.md; do
  stage_publication_file "${relative_path}"
done

stage_private_configuration "${BACKEND_ENV}" "backend.env"
stage_private_configuration "/etc/caddy/Caddyfile" "Caddyfile"
stage_private_configuration "/etc/echo-archives/monitoring.env" "monitoring.env"
stage_private_configuration "/etc/echo-archives/better-stack.env" "better-stack.env"
stage_private_configuration "/etc/echo-archives/pi-restic.env" "pi-restic.env"
stage_private_configuration \
  "/etc/systemd/journald@echo-archives.conf.d/retention.conf" \
  "echo-archives-journald.conf"
stage_private_configuration \
  "/etc/systemd/system/echo-archives-discovery.service.d/10-runtime-account.conf" \
  "echo-archives-discovery-runtime-account.conf"
stage_private_configuration \
  "/etc/systemd/system/echo-archives-offsite-backup.service.d/better-stack-heartbeat.conf" \
  "echo-archives-offsite-backup-heartbeat.conf"
stage_private_configuration \
  "/var/lib/echo-archives-runtime-account/readiness" \
  "echo-archives-runtime-account-readiness"
stage_private_configuration "/etc/systemd/system/ollama.service" "ollama.service"

for unit_name in \
  echo-archives.service \
  echo-archives-backup.service \
  echo-archives-backup.timer \
  echo-archives-discovery.service \
  echo-archives-discovery.timer \
  echo-archives-local-monitor.service \
  echo-archives-local-monitor.timer \
  echo-archives-offsite-backup.service \
  echo-archives-offsite-backup.timer; do
  unit_path="/etc/systemd/system/${unit_name}"
  [[ ! -L "${unit_path}" ]] ||
    fail "Systemd recovery configuration is a symbolic link: ${unit_path}"
  if [[ -f "${unit_path}" ]]; then
    install -m 0600 -- "${unit_path}" \
      "${recovery_root}/configuration/${unit_name}"
  fi
done

required_paths="${recovery_root}/REQUIRED_PATHS"
find "${recovery_root}" -xdev -mindepth 1 \
  ! -path "${required_paths}" -printf '%P\n' |
  sort > "${required_paths}"
printf '%s\n' "REQUIRED_PATHS" >> "${required_paths}"
[[ -s "${required_paths}" ]] ||
  fail "Recovery inventory manifest is unexpectedly empty."

/usr/bin/node "${WORKFLOW_SCRIPT}" \
  --stage-root "${recovery_root}" \
  --staged-database "${staged_backup}" \
  --backup-dir "${BACKUP_DIR}" \
  --state-dir "${STATE_DIR}" \
  --success-marker "${SUCCESS_MARKER}" \
  --host "$(hostname)" \
  --retention-mode "${RETENTION_MODE}" \
  --retention-request "${RETENTION_REQUEST}" \
  --retention-authorization "${RETENTION_AUTHORIZATION}" \
  --database-check "${APP_RELEASE_ROOT}/tools/check-database-backup.js"

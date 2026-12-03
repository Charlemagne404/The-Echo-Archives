#!/usr/bin/env bash
# Linux production-host monitor. GNU coreutils (including stat -c) and
# systemd are intentional deployment requirements; developer portability is
# covered by separate repository tests.
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077

DEPLOY_ROOT="${DEPLOY_ROOT:-/srv/echo-archives}"
APP_RELEASE_ROOT="${APP_RELEASE_ROOT:-${DEPLOY_ROOT}/current}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/echo-archives}"
LOCAL_HEALTH_URL="http://127.0.0.1:3010/api/health"
LOCAL_INTERNAL_HEALTH_URL="${LOCAL_INTERNAL_HEALTH_URL:-http://127.0.0.1:4010/api/health}"
PUBLIC_ORIGIN="https://echoarchives.net"
WWW_ORIGIN="https://www.echoarchives.net"
LEGACY_ORIGIN="https://echo.continental-hub.com"
OFFSITE_SUCCESS_MARKER="${OFFSITE_SUCCESS_MARKER:-/var/lib/echo-archives-monitoring/offsite-backup-success}"
OFFSITE_BACKUP_TIMER="${OFFSITE_BACKUP_TIMER:-echo-archives-offsite-backup.timer}"
MAX_BACKUP_AGE_HOURS="${MAX_BACKUP_AGE_HOURS:-30}"
MIN_FREE_GIB="${MIN_FREE_GIB:-10}"
WARN_DISK_PERCENT="${WARN_DISK_PERCENT:-75}"
MAX_DISK_PERCENT="${MAX_DISK_PERCENT:-80}"
TLS_MINIMUM_SECONDS="${TLS_MINIMUM_SECONDS:-1814400}"
EXPECTED_COMMUNITY_RATING_WRITES="${EXPECTED_COMMUNITY_RATING_WRITES:-true}"
EXPECTED_MAINTAINER_REVIEW="${EXPECTED_MAINTAINER_REVIEW:-true}"
EXPECTED_ACCESS_LOGS="${EXPECTED_ACCESS_LOGS:-true}"

# A previous local-monitor failure must not make the next monitor invocation
# fail before it can perform current checks. The backup and discovery
# services are included alongside their timers so a failed scheduled
# operation remains visible. The off-site service is added dynamically only
# while its timer is enabled; a disabled off-site installation is intentional.
MONITORED_SYSTEMD_UNITS=(
  echo-archives.service
  caddy.service
  echo-archives-backup.timer
  echo-archives-backup.service
  echo-archives-discovery.timer
  echo-archives-discovery.service
)

TEMP_DIR=""

log() {
  printf '[%s] %s\n' "$(date --iso-8601=seconds)" "$*"
}

cleanup() {
  if [[ -n "${TEMP_DIR}" && "${TEMP_DIR}" == /tmp/echo-production-check.* ]]; then
    rm -rf -- "${TEMP_DIR}"
  fi
}

fail() {
  log "FAIL: $*"
  exit 1
}

if ! [[ "${WARN_DISK_PERCENT}" =~ ^[0-9]{1,3}$ ]]; then
  fail "WARN_DISK_PERCENT must be an integer from 0 to 100."
fi
if ! [[ "${MAX_DISK_PERCENT}" =~ ^[0-9]{1,3}$ ]]; then
  fail "MAX_DISK_PERCENT must be an integer from 0 to 100."
fi
warn_disk_percent=$((10#${WARN_DISK_PERCENT}))
max_disk_percent=$((10#${MAX_DISK_PERCENT}))
(( warn_disk_percent <= 100 && max_disk_percent <= 100 &&
  warn_disk_percent < max_disk_percent )) ||
  fail "WARN_DISK_PERCENT must be lower than MAX_DISK_PERCENT, and both must be at most 100."

check_required_systemd_failures() {
  local unit
  local failed_units=()
  for unit in "${MONITORED_SYSTEMD_UNITS[@]}"; do
    if systemctl is-failed --quiet "${unit}"; then
      failed_units+=("${unit}")
    fi
  done
  if systemctl is-enabled --quiet "${OFFSITE_BACKUP_TIMER}"; then
    if systemctl is-failed --quiet echo-archives-offsite-backup.service; then
      failed_units+=(echo-archives-offsite-backup.service)
    fi
  fi
  if ((${#failed_units[@]} > 0)); then
    fail "Required systemd units are failed: ${failed_units[*]}."
  fi
}

check_offsite_backup_freshness() {
  local marker_time
  local now
  local marker_age_seconds
  local max_age_seconds

  if ! systemctl is-enabled --quiet "${OFFSITE_BACKUP_TIMER}"; then
    log "WARN: off-site backup freshness is not required because ${OFFSITE_BACKUP_TIMER} is disabled."
    return 0
  fi

  [[ -f "${OFFSITE_SUCCESS_MARKER}" && ! -L "${OFFSITE_SUCCESS_MARKER}" ]] ||
    fail "Off-site backup success marker is missing or unsafe."
  marker_time="$(stat -c %Y "${OFFSITE_SUCCESS_MARKER}")"
  now="$(date +%s)"
  [[ "${marker_time}" =~ ^[0-9]+$ && "${now}" =~ ^[0-9]+$ &&
    "${marker_time}" -le "${now}" ]] ||
    fail "Off-site backup success marker timestamp is invalid or in the future."
  marker_age_seconds=$(( now - marker_time ))
  max_age_seconds=$(( MAX_BACKUP_AGE_HOURS * 3600 ))
  (( marker_age_seconds <= max_age_seconds )) ||
    fail "Off-site backup success marker is ${marker_age_seconds}s old (maximum ${max_age_seconds}s)."
}

trap cleanup EXIT

for command_name in curl date df grep mktemp node npm openssl rm stat systemctl tail tr; do
  command -v "${command_name}" >/dev/null 2>&1 || fail "Required command is missing: ${command_name}"
done

# Report disk pressure before network, backup, or service checks can fail so
# the advisory remains visible during an unrelated outage.
disk_percent="$(df --output=pcent / | tail -n 1 | tr -cd '0-9')"
available_bytes="$(df --output=avail -B1 / | tail -n 1 | tr -d ' ')"
minimum_bytes=$((MIN_FREE_GIB * 1024 * 1024 * 1024))
if (( disk_percent > warn_disk_percent )); then
  log "WARN: Root filesystem usage is ${disk_percent}%, above the ${warn_disk_percent}% advisory threshold; start storage cleanup before the ${max_disk_percent}% monitor-failure threshold."
fi
(( disk_percent <= max_disk_percent )) ||
  fail "Production filesystem usage is ${disk_percent}%."
(( available_bytes >= minimum_bytes )) ||
  fail "Production filesystem has less than ${MIN_FREE_GIB} GiB free."

[[ -d "${APP_RELEASE_ROOT}" ]] || fail "Application release is missing: ${APP_RELEASE_ROOT}"
TEMP_DIR="$(mktemp -d /tmp/echo-production-check.XXXXXX)"

for unit in \
  echo-archives.service \
  caddy.service \
  echo-archives-backup.timer \
  echo-archives-discovery.timer; do
  systemctl is-enabled --quiet "${unit}" || fail "${unit} is not enabled."
  systemctl is-active --quiet "${unit}" || fail "${unit} is not active."
done

check_required_systemd_failures

validate_public_health_json() {
  local file="$1"
  node -e '
    const fs = require("node:fs");
    const health = JSON.parse(fs.readFileSync(process.argv[1]));
    if (health.ok !== true || health.status !== "ok") process.exit(1);
  ' "${file}"
}

validate_internal_health_json() {
  local file="$1"
  node -e '
    const fs = require("node:fs");
    const health = JSON.parse(fs.readFileSync(process.argv[1]));
    const parseExpected = (value, label) => {
      if (value !== "true" && value !== "false") throw new Error(`${label} must be true or false`);
      return value === "true";
    };
    if (
      health.ok !== true ||
      health.status !== "ok" ||
      !(health.catalogCount > 0) ||
      !(health.collectionCount > 0) ||
      health.features?.communityRatingWrites !== parseExpected(process.argv[2], "EXPECTED_COMMUNITY_RATING_WRITES") ||
      health.features?.maintainerReview !== parseExpected(process.argv[3], "EXPECTED_MAINTAINER_REVIEW") ||
      health.features?.accessLogs !== parseExpected(process.argv[4], "EXPECTED_ACCESS_LOGS") ||
      health.durability?.journalMode !== "WAL" ||
      health.durability?.synchronous !== "FULL"
    ) process.exit(1);
  ' "${file}" "${EXPECTED_COMMUNITY_RATING_WRITES}" "${EXPECTED_MAINTAINER_REVIEW}" "${EXPECTED_ACCESS_LOGS}"
}

validate_catalog_json() {
  local origin="$1"
  local label="$2"
  for resource in data/shows.json data/collections.json; do
    local output="${TEMP_DIR}/${label//[^a-zA-Z0-9_-]/_}-${resource##*/}"
    curl --compressed --fail --silent --show-error --max-time 15 \
      --output "${output}" "${origin}/${resource}" || fail "${label} ${resource} request failed."
    node -e '
      const fs = require("node:fs");
      const value = JSON.parse(fs.readFileSync(process.argv[1]));
      if (!Array.isArray(value) || value.length < 1) process.exit(1);
    ' "${output}" || fail "${label} ${resource} was empty or invalid."
  done
}

validate_catalog_routes() {
  local origin="$1"
  local label="$2"
  for resource in data/shows.json data/collections.json; do
    curl --fail --silent --show-error --head --max-time 15 \
      --output /dev/null "${origin}/${resource}" || fail "${label} ${resource} route request failed."
  done
}

curl --fail --silent --show-error --max-time 10 \
  --output "${TEMP_DIR}/local-health.json" "${LOCAL_HEALTH_URL}" ||
  fail "Local health request failed."
validate_public_health_json "${TEMP_DIR}/local-health.json" || fail "Local health response semantics failed."

if curl --fail --silent --show-error --max-time 10 \
  --output "${TEMP_DIR}/local-internal-health.json" "${LOCAL_INTERNAL_HEALTH_URL}"; then
  validate_internal_health_json "${TEMP_DIR}/local-internal-health.json" ||
    fail "Loopback internal health response semantics failed."
else
  log "Detailed loopback health is unavailable; continuing with coarse legacy health checks."
fi
validate_catalog_json "http://127.0.0.1:3010" "local" || fail "Local catalog checks failed."

curl --fail --silent --show-error --max-time 15 \
  --output "${TEMP_DIR}/public-health.json" "${PUBLIC_ORIGIN}/api/health" ||
  fail "Public health request failed."
validate_public_health_json "${TEMP_DIR}/public-health.json" || fail "Public health response semantics failed."
# The local check validates catalog bodies. Keep the public check header-only so
# the five-minute monitor does not repeatedly download the full catalog through
# Cloudflare just to prove the routes are reachable.
validate_catalog_routes "${PUBLIC_ORIGIN}" "public" || fail "Public catalog route checks failed."

curl --fail --silent --show-error --max-time 15 \
  --output "${TEMP_DIR}/apex.html" "${PUBLIC_ORIGIN}/" ||
  fail "Public apex request failed."
grep -q 'The Echo Archives' "${TEMP_DIR}/apex.html" ||
  fail "Public apex identity did not match."

curl --silent --show-error --max-time 15 \
  --dump-header "${TEMP_DIR}/www.headers" --output /dev/null \
  "${WWW_ORIGIN}/monitoring-probe?source=local" ||
  fail "Public www redirect request failed."
grep -qiE '^HTTP/[0-9.]+ (301|308)' "${TEMP_DIR}/www.headers" ||
  fail "Public www did not return a permanent redirect."
grep -qiE '^location: https://echoarchives\.net/monitoring-probe\?source=local' \
  "${TEMP_DIR}/www.headers" ||
  fail "Public www redirect did not preserve path and query."

curl --silent --show-error --max-time 15 \
  --dump-header "${TEMP_DIR}/legacy.headers" --output /dev/null \
  "${LEGACY_ORIGIN}/monitoring-probe?source=local" ||
  fail "Public legacy redirect request failed."
grep -qiE '^HTTP/[0-9.]+ (301|308)' "${TEMP_DIR}/legacy.headers" ||
  fail "Public legacy host did not return a permanent redirect."
grep -qiE '^location: https://echoarchives\.net/monitoring-probe\?source=local' \
  "${TEMP_DIR}/legacy.headers" ||
  fail "Public legacy redirect did not preserve path and query."

for host in echoarchives.net www.echoarchives.net echo.continental-hub.com; do
  openssl s_client -connect "${host}:443" -servername "${host}" \
    </dev/null > "${TEMP_DIR}/${host}.public.pem" 2>/dev/null ||
    fail "Could not retrieve the public TLS certificate for ${host}."
  openssl x509 -in "${TEMP_DIR}/${host}.public.pem" \
    -checkend "${TLS_MINIMUM_SECONDS}" -noout ||
    fail "Public TLS certificate for ${host} expires within 21 days."

  openssl s_client -connect 127.0.0.1:443 -servername "${host}" \
    </dev/null > "${TEMP_DIR}/${host}.origin.pem" 2>/dev/null ||
    fail "Could not retrieve Caddy's origin TLS certificate for ${host}."
  openssl x509 -in "${TEMP_DIR}/${host}.origin.pem" \
    -checkend "${TLS_MINIMUM_SECONDS}" -noout ||
    fail "Caddy's origin TLS certificate for ${host} expires within 21 days."
done

/usr/bin/node "${APP_RELEASE_ROOT}/tools/check-database-backup.js" \
  --directory "${BACKUP_DIR}" \
  --max-age-hours "${MAX_BACKUP_AGE_HOURS}"

check_offsite_backup_freshness

if [[ -e /run/reboot-required ]]; then
  log "WARN: the host reports that a reboot is required."
fi

log "PASS: Echo Archives local production checks succeeded."

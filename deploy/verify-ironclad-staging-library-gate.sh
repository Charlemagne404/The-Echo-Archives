#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077
trap 'status=$?; printf "STOPPED: exit=%s line=%s command=%s\n" "$status" "$LINENO" "$BASH_COMMAND" >&2' ERR

REPO_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
readonly EXPECTED_STAGING_SHA="${EXPECTED_STAGING_SHA:-$(git -C "$REPO_ROOT" rev-parse HEAD)}"
readonly PREVIOUS_STAGING_SHA="24518785408f029ae4aa5790c29ba3394970ee1d"
readonly EXPECTED_PRODUCTION_SHA="092faa604982ffd229fe0686157c4d275818e303"
readonly LIBRARY_GATE_PRODUCTION_SERVICE="echo-archives.service"
readonly LIBRARY_GATE_STAGING_SERVICE="echo-archives-staging.service"
readonly LIBRARY_GATE_MONITOR_SERVICE="echo-archives-local-monitor.service"
readonly LIBRARY_GATE_STAGING_RELEASE_LINK="/srv/echo-archives/staging"
readonly LIBRARY_GATE_STAGING_RUNTIME_CURRENT="/srv/echo-archives/runtime/staging/current"
readonly LIBRARY_GATE_STAGING_DATABASE="/var/lib/echo-archives-staging/community.sqlite"
readonly LIBRARY_GATE_RELEASE_ROOT="/srv/echo-archives/releases/${EXPECTED_STAGING_SHA}"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

assert_host_guards() {
  [[ "$(systemctl show "$LIBRARY_GATE_PRODUCTION_SERVICE" -p ActiveState --value)" == active ]] ||
    fail "production service is not active"
  [[ "$(systemctl show "$LIBRARY_GATE_PRODUCTION_SERVICE" -p MainPID --value)" == "$PRODUCTION_PID" ]] ||
    fail "production PID changed"
  [[ "$(readlink -f -- /srv/echo-archives/current)" == "/srv/echo-archives/releases/${EXPECTED_PRODUCTION_SHA}" ]] ||
    fail "production release pointer changed"
  curl --connect-timeout 5 --max-time 10 --fail --silent --show-error \
    https://echoarchives.net/api/health >/dev/null ||
    fail "public production health check failed"
  [[ "$(systemctl show "$LIBRARY_GATE_MONITOR_SERVICE" -p Result --value)" == success ]] ||
    fail "disk monitor result is not successful"
  [[ "$(systemctl show "$LIBRARY_GATE_MONITOR_SERVICE" -p ExecMainStatus --value)" == 0 ]] ||
    fail "disk monitor exit status is not zero"
  local usage available
  usage="$(df -P / | awk 'NR == 2 { gsub(/%/, "", $5); print $5 }')"
  available="$(df -B1 / | awk 'NR == 2 { print $4 }')"
  (( usage <= 80 && available >= 10737418240 )) ||
    fail "disk guard failed (usage=${usage}%, available=${available} bytes)"
}

assert_staging_pointer() {
  local expected_sha="$1"
  [[ "$(systemctl show "$LIBRARY_GATE_STAGING_SERVICE" -p ActiveState --value)" == active ]] ||
    fail "staging service is not active"
  [[ "$(readlink -f -- "$LIBRARY_GATE_STAGING_RELEASE_LINK")" == "/srv/echo-archives/releases/${expected_sha}" ]] ||
    fail "staging release pointer differs from ${expected_sha}"
  [[ "$(readlink -f -- "$LIBRARY_GATE_STAGING_RUNTIME_CURRENT")" == "/srv/echo-archives/runtime/staging/${expected_sha}" ]] ||
    fail "staging runtime pointer differs from ${expected_sha}"
}

verify_effective_staging_config() {
  local config_report
  config_report="$(sudo /usr/bin/node "$REPO_ROOT/deploy/effective-config-report.js" staging)" ||
    fail "effective staging configuration report failed"
  printf 'effective_staging_config=%s\n' "$config_report"
  /usr/bin/node - "$config_report" "$EXPECTED_STAGING_SHA" <<'NODE'
const report = JSON.parse(process.argv[2]);
const expectedSha = process.argv[3];
const integrations = report.integrations || {};
if (
  report.service !== "echo-archives-staging.service" ||
  report.environment !== "staging" ||
  report.releaseCommit !== expectedSha ||
  report.configurationValid !== true ||
  report.analytics?.publicCollectionEnabled !== false ||
  report.analytics?.popularityEventEligibilityEnabled !== false ||
  report.analytics?.libraryAnalyticsControlAvailable !== true ||
  report.analytics?.libraryClientAnalyticsEnabled !== false ||
  report.analytics?.libraryEventIngestionEnabled !== false ||
  report.privacy?.importerCopyRetentionPolicyAvailable !== true ||
  report.privacy?.importerCopyRetentionEnabled !== false ||
  report.privacy?.importerCopyRetentionDaysAfterExplicitClosure !== 90 ||
  report.privacy?.listenerIntakePersonalRetentionDays !== 180 ||
  report.community?.turnstileEnabled !== false ||
  integrations.archivistEnabled !== false ||
  integrations.discordWebhookConfigured !== false ||
  integrations.podcastIndexCredentialsConfigured !== false ||
  integrations.importWorkerEnabled !== false ||
  integrations.importDiscoveryEnabled !== false ||
  integrations.dataRetentionCleanupControlAvailable !== true ||
  integrations.dataRetentionSchedulerEnabled !== false
) {
  console.error("Staging effective configuration does not satisfy the reviewed privacy and isolation policy.");
  process.exit(1);
}
console.log("staging_effective_privacy=passed");
NODE
}

verify_rendered_staging_flags() {
  # This probe joins only the isolated staging network namespace and reads its
  # public home page. It does not submit analytics or write staging data.
  # shellcheck source=release-common.sh
  source "$REPO_ROOT/deploy/release-common.sh"
  run_staging_probe /usr/bin/curl --connect-timeout 5 --max-time 10 \
    --fail --silent --show-error http://127.0.0.1:3011/ |
    /usr/bin/node -e '
      let html = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (part) => { html += part; });
      process.stdin.on("end", () => {
        const attribute = (name) => new RegExp(`\\b${name}="(true|false)"`).exec(html)?.[1];
        if (
          attribute("data-analytics-enabled") !== "false" ||
          attribute("data-library-analytics-enabled") !== "false"
        ) {
          console.error("Staging home page does not render both analytics gates as disabled.");
          process.exit(1);
        }
        console.log("staging_rendered_privacy_flags=passed");
      });
    '
}

[[ -z "$(git -C "$REPO_ROOT" status --porcelain)" ]] ||
  fail "operation worktree must be clean"
git -C "$REPO_ROOT" fetch origin main
[[ "$(git -C "$REPO_ROOT" rev-parse HEAD)" == "$(git -C "$REPO_ROOT" rev-parse origin/main)" ]] ||
  fail "operation worktree must be at fetched origin/main"
[[ "$EXPECTED_STAGING_SHA" =~ ^[0-9a-f]{40}$ ]] ||
  fail "expected staging release must be a full SHA"
git -C "$REPO_ROOT" merge-base --is-ancestor "$EXPECTED_STAGING_SHA" origin/main ||
  fail "the selected staging candidate is not contained in origin/main"
git -C "$REPO_ROOT" show "$EXPECTED_STAGING_SHA:backend/server.js" | grep 'LIBRARY_ANALYTICS_ENABLED' >/dev/null ||
  fail "the selected staging candidate lacks the server-side Library analytics gate"
git -C "$REPO_ROOT" diff --quiet "$PREVIOUS_STAGING_SHA" "$EXPECTED_STAGING_SHA" -- backend/lib/store/database.js ||
  fail "the candidate changes database migration code; review it before this rollback rehearsal"

PRODUCTION_PID="$(systemctl show "$LIBRARY_GATE_PRODUCTION_SERVICE" -p MainPID --value)"
STAGING_PID_BEFORE="$(systemctl show "$LIBRARY_GATE_STAGING_SERVICE" -p MainPID --value)"
[[ "$PRODUCTION_PID" =~ ^[1-9][0-9]*$ && "$STAGING_PID_BEFORE" =~ ^[1-9][0-9]*$ ]] ||
  fail "production or staging has no live main process"
assert_host_guards
[[ "$(systemctl show "$LIBRARY_GATE_STAGING_SERVICE" -p User --value)" == echo-archives-staging ]] ||
  fail "staging service identity differs from the dedicated account"
[[ "$(systemctl show "$LIBRARY_GATE_STAGING_SERVICE" -p Group --value)" == echo-archives-staging ]] ||
  fail "staging service group differs from the dedicated group"
[[ "$(systemctl show "$LIBRARY_GATE_STAGING_SERVICE" -p PrivateNetwork --value)" == yes ]] ||
  fail "staging private network is not enabled"
[[ "$(systemctl show "$LIBRARY_GATE_STAGING_SERVICE" -p PrivateIPC --value)" == yes ]] ||
  fail "staging private IPC is not enabled"
[[ "$(systemctl show "$LIBRARY_GATE_STAGING_SERVICE" -p NRestarts --value)" == 0 ]] ||
  fail "staging has automatic restarts before this rehearsal"

CURRENT_STAGING_PATH="$(readlink -f -- "$LIBRARY_GATE_STAGING_RELEASE_LINK")"
CURRENT_STAGING_SHA="${CURRENT_STAGING_PATH##*/}"
[[ "$CURRENT_STAGING_SHA" == "$PREVIOUS_STAGING_SHA" ||
   "$CURRENT_STAGING_SHA" == "$EXPECTED_STAGING_SHA" ]] ||
  fail "staging is on an unexpected release: ${CURRENT_STAGING_SHA}"
[[ -d "/srv/echo-archives/releases/${PREVIOUS_STAGING_SHA}" &&
   ! -L "/srv/echo-archives/releases/${PREVIOUS_STAGING_SHA}" ]] ||
  fail "the previous staging rollback candidate is unavailable"
sudo test -f "$LIBRARY_GATE_STAGING_DATABASE" && sudo test ! -L "$LIBRARY_GATE_STAGING_DATABASE" ||
  fail "the staging database is missing or unsafe"
STAGING_DATABASE_BYTES_BEFORE="$(sudo stat -c '%s' "$LIBRARY_GATE_STAGING_DATABASE")"
sudo -v

if [[ "$CURRENT_STAGING_SHA" != "$EXPECTED_STAGING_SHA" ]]; then
  if ! RUN_STAGING_SMOKE=true "$REPO_ROOT/deploy/echo" staging "$EXPECTED_STAGING_SHA"; then
    assert_host_guards
    [[ "$(readlink -f -- "$LIBRARY_GATE_STAGING_RELEASE_LINK")" == "/srv/echo-archives/releases/${PREVIOUS_STAGING_SHA}" ]] ||
      fail "staging deployment failed and did not restore its previous release"
    fail "staging-only deployment failed; production remains guarded"
  fi
fi

assert_host_guards
assert_staging_pointer "$EXPECTED_STAGING_SHA"
[[ "$(systemctl show "$LIBRARY_GATE_STAGING_SERVICE" -p NRestarts --value)" == 0 ]] ||
  fail "staging service reported an automatic restart after candidate startup"
verify_effective_staging_config
verify_rendered_staging_flags
"$REPO_ROOT/deploy/echo" verify-staging-isolation
assert_host_guards
"$REPO_ROOT/deploy/echo" smoke --crawl
assert_host_guards
EXPECTED_STAGING_SHA="$EXPECTED_STAGING_SHA" \
  bash "$REPO_ROOT/deploy/verify-ironclad-staging-resume.sh"
/usr/bin/env npm --prefix "$LIBRARY_GATE_RELEASE_ROOT/backend" run test:database-migrations
assert_host_guards
sudo -u echo-archives-staging -- /usr/bin/node "$REPO_ROOT/tools/check-staging-database.js"

# Exercise staging rollback to the verified pre-gate release, then restore the
# candidate. The deployment tool switches only the private staging pointer.
"$REPO_ROOT/deploy/echo" staging-rollback "$PREVIOUS_STAGING_SHA"
assert_host_guards
assert_staging_pointer "$PREVIOUS_STAGING_SHA"
if ! RUN_STAGING_SMOKE=true "$REPO_ROOT/deploy/echo" staging "$EXPECTED_STAGING_SHA"; then
  assert_host_guards
  fail "staging redeploy after rollback failed; production remains guarded"
fi

assert_host_guards
assert_staging_pointer "$EXPECTED_STAGING_SHA"
[[ "$(systemctl show "$LIBRARY_GATE_STAGING_SERVICE" -p NRestarts --value)" == 0 ]] ||
  fail "staging service reported an automatic restart after rollback and redeploy"
verify_effective_staging_config
verify_rendered_staging_flags
EXPECTED_STAGING_SHA="$EXPECTED_STAGING_SHA" \
  bash "$REPO_ROOT/deploy/verify-ironclad-staging-resume.sh"
"$REPO_ROOT/deploy/echo" verify-staging-isolation
assert_host_guards
STAGING_DATABASE_BYTES_AFTER="$(sudo stat -c '%s' "$LIBRARY_GATE_STAGING_DATABASE")"
STAGING_DATABASE_GROWTH_BYTES="$((STAGING_DATABASE_BYTES_AFTER - STAGING_DATABASE_BYTES_BEFORE))"
STAGING_PID_AFTER="$(systemctl show "$LIBRARY_GATE_STAGING_SERVICE" -p MainPID --value)"
systemctl show "$LIBRARY_GATE_STAGING_SERVICE" -p MainPID -p NRestarts -p MemoryCurrent -p MemoryPeak
printf 'staging_library_gate=passed staging_release=%s staging_pid_before=%s staging_pid_after=%s database_bytes_before=%s database_bytes_after=%s database_growth_bytes=%s production_pid=%s\n' \
  "$EXPECTED_STAGING_SHA" "$STAGING_PID_BEFORE" "$STAGING_PID_AFTER" \
  "$STAGING_DATABASE_BYTES_BEFORE" "$STAGING_DATABASE_BYTES_AFTER" \
  "$STAGING_DATABASE_GROWTH_BYTES" "$PRODUCTION_PID"

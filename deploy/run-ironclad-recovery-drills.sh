#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077
trap 'status=$?; printf "STOPPED: exit=%s line=%s command=%s\n" "$status" "$LINENO" "$BASH_COMMAND" >&2' ERR

REPO_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
readonly PRODUCTION_SHA="092faa604982ffd229fe0686157c4d275818e303"
readonly PRODUCTION_SERVICE="echo-archives.service"
readonly STAGING_SERVICE="echo-archives-staging.service"
readonly MONITOR_SERVICE="echo-archives-local-monitor.service"
readonly KNOWN_STAGING_ROLLBACK_SHA="24518785408f029ae4aa5790c29ba3394970ee1d"
readonly KNOWN_RECENT_BACKUP="/var/backups/echo-archives/echo-predeploy-20261206T115828Z.sqlite"
readonly STAGING_DATABASE="/var/lib/echo-archives-staging/community.sqlite"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

[[ -z "$(git -C "$REPO_ROOT" status --porcelain)" ]] ||
  fail "the remediation worktree must be clean"
git -C "$REPO_ROOT" fetch origin main
FIX_SHA="$(git -C "$REPO_ROOT" rev-parse HEAD)"
[[ "$FIX_SHA" == "$(git -C "$REPO_ROOT" rev-parse origin/main)" ]] ||
  fail "the remediation worktree must be at fetched origin/main"
[[ "$FIX_SHA" =~ ^[0-9a-f]{40}$ ]] || fail "origin/main did not resolve to a full commit SHA"

PRODUCTION_RELEASE="/srv/echo-archives/releases/$PRODUCTION_SHA"
[[ -d "$PRODUCTION_RELEASE" && ! -L "$PRODUCTION_RELEASE" ]] ||
  fail "the reviewed production release directory is unsafe"
test -r "$PRODUCTION_RELEASE/tools/check-database-backup.js"
test -r "$PRODUCTION_RELEASE/tools/backup-database.js"
PRODUCTION_PID="$(systemctl show "$PRODUCTION_SERVICE" -p MainPID --value)"
INITIAL_STAGING_PATH="$(readlink -f -- /srv/echo-archives/staging)"
case "$INITIAL_STAGING_PATH" in
  /srv/echo-archives/releases/*) ;;
  *) fail "staging does not resolve to a release directory" ;;
esac
STAGING_SHA="${INITIAL_STAGING_PATH##*/}"
[[ "$STAGING_SHA" =~ ^[0-9a-f]{40}$ ]] || fail "staging release pointer is not a full SHA"
[[ "$STAGING_SHA" == "$KNOWN_STAGING_ROLLBACK_SHA" || "$STAGING_SHA" == "$FIX_SHA" ]] ||
  fail "staging points to an unexpected release; preserve it and inspect before proceeding"
[[ -d "$INITIAL_STAGING_PATH" && ! -L "$INITIAL_STAGING_PATH" ]] ||
  fail "the selected staging release directory is unsafe"
git -C "$REPO_ROOT" merge-base --is-ancestor "$STAGING_SHA" origin/main ||
  fail "the currently selected staging release is not contained in origin/main"
[[ "$(readlink -f -- /srv/echo-archives/runtime/staging/current)" == "/srv/echo-archives/runtime/staging/$STAGING_SHA" ]] ||
  fail "staging runtime content does not match the selected release"
[[ -d "/srv/echo-archives/runtime/staging/$STAGING_SHA/import-staging" &&
   ! -L "/srv/echo-archives/runtime/staging/$STAGING_SHA/import-staging" ]] ||
  fail "staging import-staging is not a real runtime directory"
if ! /usr/bin/node - "$INITIAL_STAGING_PATH/release.json" "$STAGING_SHA" <<'NODE'
const fs = require("node:fs");
const [file, expected] = process.argv.slice(2);
try {
  process.exit(JSON.parse(fs.readFileSync(file, "utf8")).commit === expected ? 0 : 1);
} catch {
  process.exit(1);
}
NODE
then
  fail "the selected staging release metadata does not match its directory SHA"
fi

[[ "$(systemctl show "$PRODUCTION_SERVICE" -p ActiveState --value)" == active ]] ||
  fail "production service is not active"
[[ "$PRODUCTION_PID" =~ ^[1-9][0-9]*$ ]] || fail "production has no live main process"
[[ "$(readlink -f -- /srv/echo-archives/current)" == "$PRODUCTION_RELEASE" ]] ||
  fail "production release pointer differs from the reviewed release"
[[ "$(systemctl show "$STAGING_SERVICE" -p ActiveState --value)" == active ]] ||
  fail "staging service is not active"
STAGING_PID="$(systemctl show "$STAGING_SERVICE" -p MainPID --value)"
[[ "$STAGING_PID" =~ ^[1-9][0-9]*$ ]] || fail "staging has no live main process"
[[ "$(systemctl show "$STAGING_SERVICE" -p User --value)" == echo-archives-staging ]] ||
  fail "staging is not running as its dedicated service account"
[[ "$(systemctl show "$STAGING_SERVICE" -p Group --value)" == echo-archives-staging ]] ||
  fail "staging is not using its dedicated service group"
[[ "$(systemctl show "$STAGING_SERVICE" -p PrivateNetwork --value)" == yes ]] ||
  fail "staging network namespace isolation is not enabled"
[[ "$(systemctl show "$STAGING_SERVICE" -p PrivateIPC --value)" == yes ]] ||
  fail "staging IPC isolation is not enabled"
[[ "$(systemctl show "$MONITOR_SERVICE" -p Result --value)" == success ]] ||
  fail "the disk monitor is not green"
[[ "$(systemctl show "$MONITOR_SERVICE" -p ExecMainStatus --value)" == 0 ]] ||
  fail "the disk monitor returned a nonzero status"
[[ "$(systemctl show "$STAGING_SERVICE" -p NRestarts --value)" == 0 ]] ||
  fail "staging has recorded automatic restarts before this rehearsal"

assert_production_unchanged() {
  [[ "$(systemctl show "$PRODUCTION_SERVICE" -p ActiveState --value)" == active ]] ||
    fail "production service is not active"
  [[ "$(systemctl show "$PRODUCTION_SERVICE" -p MainPID --value)" == "$PRODUCTION_PID" ]] ||
    fail "production PID changed"
  [[ "$(readlink -f -- /srv/echo-archives/current)" == "$PRODUCTION_RELEASE" ]] ||
    fail "production release pointer changed"
  curl --connect-timeout 5 --max-time 10 --fail --silent --show-error \
    https://echoarchives.net/api/health >/dev/null ||
    fail "public production health check failed"
}

assert_host_unchanged() {
  assert_production_unchanged
  [[ "$(systemctl show "$STAGING_SERVICE" -p ActiveState --value)" == active ]] ||
    fail "staging service is not active"
  [[ "$(systemctl show "$STAGING_SERVICE" -p MainPID --value)" == "$STAGING_PID" ]] ||
    fail "staging PID changed outside the reviewed staging rehearsal"
  [[ "$(readlink -f -- /srv/echo-archives/staging)" == "/srv/echo-archives/releases/$STAGING_SHA" ]] ||
    fail "staging release pointer changed outside the reviewed staging rehearsal"
  [[ "$(readlink -f -- /srv/echo-archives/runtime/staging/current)" == "/srv/echo-archives/runtime/staging/$STAGING_SHA" ]] ||
    fail "staging runtime pointer changed outside the reviewed staging rehearsal"
  [[ "$(systemctl show "$MONITOR_SERVICE" -p Result --value)" == success ]] ||
    fail "the disk monitor is not green"
  [[ "$(systemctl show "$MONITOR_SERVICE" -p ExecMainStatus --value)" == 0 ]] ||
    fail "the disk monitor returned a nonzero status"
  local usage available
  usage="$(df -P / | awk 'NR == 2 { gsub(/%/, "", $5); print $5 }')"
  available="$(df -B1 / | awk 'NR == 2 { print $4 }')"
  (( usage <= 80 && available >= 10737418240 )) ||
    fail "disk guard failed (usage=${usage}%, available=${available} bytes)"
}

assert_production_unchanged
ROOT_USAGE="$(df -P / | awk 'NR == 2 { gsub(/%/, "", $5); print $5 }')"
ROOT_AVAILABLE="$(df -B1 / | awk 'NR == 2 { print $4 }')"
(( ROOT_USAGE <= 80 && ROOT_AVAILABLE >= 10737418240 )) ||
  fail "disk guard failed before backup or staging work (usage=${ROOT_USAGE}%, available=${ROOT_AVAILABLE} bytes)"
printf 'preflight=passed main=%s production=%s production_pid=%s staging=%s staging_pid=%s root_usage=%s%% root_available_bytes=%s\n' \
  "$FIX_SHA" "$PRODUCTION_SHA" "$PRODUCTION_PID" "$STAGING_SHA" "$STAGING_PID" \
  "$ROOT_USAGE" "$ROOT_AVAILABLE"
test "$(readlink -f -- /srv/echo-archives/current)" = "$PRODUCTION_RELEASE"

PRODUCTION_CONFIG_REPORT="$(sudo /usr/bin/node "$REPO_ROOT/deploy/effective-config-report.js" production)"
printf 'effective_production_config=%s\n' "$PRODUCTION_CONFIG_REPORT"
/usr/bin/node - "$PRODUCTION_CONFIG_REPORT" "$PRODUCTION_SHA" <<'NODE'
const production = JSON.parse(process.argv[2]);
const expectedSha = process.argv[3];
if (
  production.service !== "echo-archives.service" ||
  production.environment !== "production" ||
  production.releaseCommit !== expectedSha ||
  production.configurationValid !== true ||
  production.analytics?.ingestionHardeningEnabled !== true ||
  production.analytics?.popularityEventEligibilityEnabled !== false ||
  production.analytics?.rawEventRetentionDays !== 400 ||
  production.privacy?.listenerIntakePersonalRetentionDays !== 180 ||
  production.community?.maintainerAuthenticationEnabled !== true
) {
  console.error("STOPPED: production service identity or safety-critical configuration changed.");
  process.exit(1);
}
const gaps = [];
if (
  production.privacy?.importerCopyRetentionPolicyAvailable !== true ||
  production.privacy?.importerCopyRetentionEnabled !== true ||
  production.privacy?.importerCopyRetentionDaysAfterExplicitClosure !== 90
) gaps.push("production_importer_copy_retention_policy_unavailable_or_disabled");
if (production.integrations?.dataRetentionCleanupControlAvailable !== true) {
  gaps.push("production_retention_cleanup_control_unavailable_on_active_release");
}
if (
  production.analytics?.libraryAnalyticsControlAvailable !== true ||
  production.analytics?.libraryClientAnalyticsEnabled !== false ||
  production.analytics?.libraryEventIngestionEnabled !== false
) gaps.push("production_library_analytics_not_effectively_disabled");
console.log("production_policy_gaps=" + JSON.stringify(gaps));
NODE
assert_production_unchanged

if systemctl is-active --quiet echo-archives-backup.service ||
  systemctl is-active --quiet echo-archives-offsite-backup.service; then
  fail "a scheduled backup service is active; retry after it completes"
fi
sudo -v

BACKUP=""
BACKUP_REPORT=""
if sudo test -f "$KNOWN_RECENT_BACKUP" && sudo test ! -L "$KNOWN_RECENT_BACKUP"; then
  if BACKUP_REPORT="$(sudo /usr/bin/node "$PRODUCTION_RELEASE/tools/check-database-backup.js" \
    --file "$KNOWN_RECENT_BACKUP" --max-age-hours 2 2>/dev/null)" &&
    /usr/bin/node -e '
      try {
        const report = JSON.parse(process.argv[1]);
        process.exit(report.ok === true && report.integrity === "ok" &&
          report.foreignKeyViolations === 0 && report.counts?.podcasts === 760 &&
          Number.isFinite(report.ageHours) && report.ageHours <= 2 ? 0 : 1);
      } catch { process.exit(1); }
    ' "$BACKUP_REPORT"; then
    BACKUP="$KNOWN_RECENT_BACKUP"
  fi
fi
if [[ -z "$BACKUP" ]]; then
  BACKUP="/var/backups/echo-archives/echo-predeploy-$(date -u +%Y%m%dT%H%M%SZ)-$$.sqlite"
  sudo test ! -e "$BACKUP" && sudo test ! -L "$BACKUP" || fail "unique backup destination already exists"
  sudo -u echo-archives /usr/bin/node "$PRODUCTION_RELEASE/tools/backup-database.js" \
    --source /var/lib/echo-archives/community.sqlite --destination "$BACKUP"
  BACKUP_REPORT="$(sudo /usr/bin/node "$PRODUCTION_RELEASE/tools/check-database-backup.js" \
    --file "$BACKUP" --max-age-hours 2)"
fi
printf 'fresh_local_backup=%s\n' "$BACKUP_REPORT"
/usr/bin/node - "$BACKUP_REPORT" <<'NODE'
const report = JSON.parse(process.argv[2]);
if (
  report.ok !== true || report.integrity !== "ok" ||
  report.foreignKeyViolations !== 0 || report.counts?.podcasts !== 760 ||
  !Number.isFinite(report.ageHours) || report.ageHours > 2
) process.exit(1);
NODE
assert_host_unchanged

if [[ "$STAGING_SHA" != "$FIX_SHA" ]]; then
  if ! RUN_STAGING_SMOKE=true "$REPO_ROOT/deploy/echo" staging "$FIX_SHA"; then
    assert_production_unchanged
    [[ "$(readlink -f -- /srv/echo-archives/staging)" == "$INITIAL_STAGING_PATH" ]] ||
      fail "staging deploy failed and automatic rollback did not restore its previous release"
    fail "staging-only deployment failed; production remains guarded"
  fi
  STAGING_SHA="$FIX_SHA"
  RESTORE_RELEASE="/srv/echo-archives/releases/$STAGING_SHA"
  STAGING_PID="$(systemctl show "$STAGING_SERVICE" -p MainPID --value)"
  [[ "$STAGING_PID" =~ ^[1-9][0-9]*$ ]] || fail "staging deployment has no live main process"
  assert_host_unchanged
  test -x "$RESTORE_RELEASE/deploy/verify-echo-archives-local-restore.sh"
  test -x "$RESTORE_RELEASE/deploy/verify-echo-archives-offsite-restore.sh"
  for path in \
    deploy/verify-echo-archives-local-restore.sh \
    deploy/verify-echo-archives-offsite-restore.sh \
    deploy/inspect-echo-archives-offsite-snapshots.sh \
    deploy/run-isolated-restored-application.sh; do
    git -C "$REPO_ROOT" show "$FIX_SHA:$path" | cmp -s - "$RESTORE_RELEASE/$path" ||
      fail "staging release does not contain the merged recovery fix at $path"
  done
else
  RESTORE_RELEASE="$INITIAL_STAGING_PATH"
  git -C "$REPO_ROOT" show "$FIX_SHA:deploy/verify-echo-archives-local-restore.sh" |
    cmp -s - "$RESTORE_RELEASE/deploy/verify-echo-archives-local-restore.sh" ||
    fail "the active staging release does not contain the merged local-restore fix"
  git -C "$REPO_ROOT" show "$FIX_SHA:deploy/run-isolated-restored-application.sh" |
    cmp -s - "$RESTORE_RELEASE/deploy/run-isolated-restored-application.sh" ||
    fail "the active staging release does not contain the merged isolated-runner fix"
fi

EXPECTED_STAGING_SHA="$FIX_SHA" \
  bash "$REPO_ROOT/deploy/verify-ironclad-staging-library-gate.sh"
STAGING_SHA="$FIX_SHA"
STAGING_PID="$(systemctl show "$STAGING_SERVICE" -p MainPID --value)"
RESTORE_RELEASE="/srv/echo-archives/releases/$STAGING_SHA"
assert_host_unchanged
[[ "$(systemctl show "$STAGING_SERVICE" -p NRestarts --value)" == 0 ]] ||
  fail "staging recorded an automatic restart during acceptance"
sudo -u echo-archives-staging -- /usr/bin/node "$REPO_ROOT/tools/check-staging-database.js"
STAGING_DATABASE_BYTES="$(sudo stat -c '%s' "$STAGING_DATABASE")"
systemctl show "$STAGING_SERVICE" -p MainPID -p NRestarts -p MemoryCurrent -p MemoryPeak
printf 'staging_acceptance=passed release=%s database_bytes=%s production_pid=%s staging_pid=%s\n' \
  "$STAGING_SHA" "$STAGING_DATABASE_BYTES" "$PRODUCTION_PID" "$STAGING_PID"

STAGING_CONFIG_REPORT="$(sudo /usr/bin/node "$REPO_ROOT/deploy/effective-config-report.js" staging)"
printf 'effective_staging_config=%s\n' "$STAGING_CONFIG_REPORT"
/usr/bin/node - "$STAGING_CONFIG_REPORT" "$STAGING_SHA" <<'NODE'
const staging = JSON.parse(process.argv[2]);
const expectedSha = process.argv[3];
const integrations = staging.integrations || {};
if (
  staging.service !== "echo-archives-staging.service" ||
  staging.environment !== "staging" ||
  staging.releaseCommit !== expectedSha ||
  staging.configurationValid !== true ||
  staging.analytics?.publicCollectionEnabled !== false ||
  staging.analytics?.popularityEventEligibilityEnabled !== false ||
  staging.analytics?.libraryAnalyticsControlAvailable !== true ||
  staging.analytics?.libraryClientAnalyticsEnabled !== false ||
  staging.analytics?.libraryEventIngestionEnabled !== false ||
  staging.privacy?.importerCopyRetentionPolicyAvailable !== true ||
  staging.privacy?.importerCopyRetentionEnabled !== false ||
  staging.privacy?.importerCopyRetentionDaysAfterExplicitClosure !== 90 ||
  staging.privacy?.listenerIntakePersonalRetentionDays !== 180 ||
  staging.community?.turnstileEnabled !== false ||
  integrations.archivistEnabled !== false ||
  integrations.discordWebhookConfigured !== false ||
  integrations.podcastIndexCredentialsConfigured !== false ||
  integrations.importWorkerEnabled !== false ||
  integrations.importDiscoveryEnabled !== false ||
  integrations.dataRetentionCleanupControlAvailable !== true ||
  integrations.dataRetentionSchedulerEnabled !== false
) {
  console.error("STOPPED: staging privacy or integration isolation policy changed.");
  process.exit(1);
}
console.log("staging_policy_gaps=[]");
NODE
assert_host_unchanged

test -r "$RESTORE_RELEASE/tools/check-database-backup.js"
test -x "$RESTORE_RELEASE/deploy/verify-echo-archives-local-restore.sh"
test -x "$RESTORE_RELEASE/deploy/verify-echo-archives-offsite-restore.sh"
if OFFSITE_INVENTORY="$(sudo "$REPO_ROOT/deploy/inspect-echo-archives-offsite-snapshots.sh" "$STAGING_SHA")"; then
  OFFSITE_ROW="$(printf '%s\n' "$OFFSITE_INVENTORY" | awk -F '\t' \
    '$3 == "host_match=true" && $4 == "database=true" && $5 == "archive_stats=true" { print; exit }')"
else
  OFFSITE_ROW=""
fi

sudo "$RESTORE_RELEASE/deploy/verify-echo-archives-local-restore.sh" "$BACKUP" "$STAGING_SHA"
assert_host_unchanged

OFFSITE_RESULT=not-run
if [[ -z "$OFFSITE_ROW" ]]; then
  printf 'offsite_restore=not-run; no complete same-host Restic snapshot was verified; continuing independent staging transaction recovery\n' >&2
else
  SNAPSHOT_ID="$(cut -f 1 <<<"$OFFSITE_ROW")"
  SNAPSHOT_TIME="$(cut -f 2 <<<"$OFFSITE_ROW")"
  SNAPSHOT_EPOCH="$(date --date="$SNAPSHOT_TIME" +%s)"
  NOW_EPOCH="$(date +%s)"
  (( SNAPSHOT_EPOCH <= NOW_EPOCH )) || fail "selected Restic snapshot timestamp is in the future"
  printf 'selected_offsite_snapshot=%s\n' "$OFFSITE_ROW"
  printf 'offsite_rpo_seconds=%s\n' "$((NOW_EPOCH - SNAPSHOT_EPOCH))"
  if sudo "$RESTORE_RELEASE/deploy/verify-echo-archives-offsite-restore.sh" "$SNAPSHOT_ID" "$STAGING_SHA"; then
    OFFSITE_RESULT=passed
  else
    OFFSITE_EXIT=$?
    OFFSITE_RESULT=failed
    printf 'offsite_restore=failed exit=%s; continuing independent staging transaction recovery\n' "$OFFSITE_EXIT" >&2
  fi
  assert_host_unchanged
fi

sudo "$REPO_ROOT/deploy/verify-ironclad-staging-transaction-recovery.sh" "$STAGING_SHA"
assert_host_unchanged
systemctl show "$STAGING_SERVICE" -p MainPID -p NRestarts -p MemoryCurrent -p MemoryPeak
if [[ "$OFFSITE_RESULT" != passed ]]; then
  printf 'recovery_drills=partial local_restore=passed transaction_recovery=passed offsite_restore=%s production_pid=%s staging_pid=%s\n' \
    "$OFFSITE_RESULT" "$PRODUCTION_PID" "$STAGING_PID" >&2
  exit 1
fi
printf 'recovery_drills=passed local_restore=passed offsite_restore=passed transaction_recovery=passed production_pid=%s staging_pid=%s\n' \
  "$PRODUCTION_PID" "$STAGING_PID"

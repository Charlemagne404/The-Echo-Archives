#!/usr/bin/env bash
set -Eeuo pipefail
trap 'status=$?; printf "STOPPED: exit=%s line=%s command=%s\n" "$status" "$LINENO" "$BASH_COMMAND" >&2' ERR

REPO_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
EXPECTED_STAGING_SHA="${EXPECTED_STAGING_SHA:-}"
EXPECTED_PRODUCTION_SHA=092faa604982ffd229fe0686157c4d275818e303
STAGING_SERVICE=echo-archives-staging.service
PRODUCTION_SERVICE=echo-archives.service
STAGING_RUNTIME=/srv/echo-archives/runtime/staging
STAGING_CURRENT="$STAGING_RUNTIME/current"
STAGING_DB=/var/lib/echo-archives-staging/community.sqlite

if [[ ! "$EXPECTED_STAGING_SHA" =~ ^[0-9a-f]{40}$ ]]; then
  printf 'Set EXPECTED_STAGING_SHA to the verified active staging release SHA.\n' >&2
  exit 2
fi

if [[ -n "$(git -C "$REPO_ROOT" status --porcelain)" ||
      "$(git -C "$REPO_ROOT" rev-parse HEAD)" != "$(git -C "$REPO_ROOT" rev-parse origin/main)" ]]; then
  printf 'Operation worktree must be clean and at the fetched origin/main revision.\n' >&2
  exit 2
fi

PRODUCTION_PID_BEFORE="$(systemctl show "$PRODUCTION_SERVICE" -p MainPID --value)"
STAGING_PID_BEFORE="$(systemctl show "$STAGING_SERVICE" -p MainPID --value)"

assert_production_unchanged() {
  [[ "$(systemctl show "$PRODUCTION_SERVICE" -p ActiveState --value)" == active &&
     "$(systemctl show "$PRODUCTION_SERVICE" -p MainPID --value)" == "$PRODUCTION_PID_BEFORE" &&
     "$(readlink -f -- /srv/echo-archives/current)" == "/srv/echo-archives/releases/$EXPECTED_PRODUCTION_SHA" ]] &&
    curl --fail --silent --show-error https://echoarchives.net/api/health >/dev/null
}

sudo -v
test -r "$REPO_ROOT/tools/check-staging-database.js"
test "$(systemctl show "$PRODUCTION_SERVICE" -p ActiveState --value)" = active
[[ "$PRODUCTION_PID_BEFORE" =~ ^[1-9][0-9]*$ ]]
test "$(readlink -f -- /srv/echo-archives/current)" = "/srv/echo-archives/releases/$EXPECTED_PRODUCTION_SHA"
test "$(systemctl show "$STAGING_SERVICE" -p ActiveState --value)" = active
test "$(systemctl show "$STAGING_SERVICE" -p User --value)" = echo-archives-staging
test "$(systemctl show "$STAGING_SERVICE" -p Group --value)" = echo-archives-staging
test "$(systemctl show "$STAGING_SERVICE" -p PrivateNetwork --value)" = yes
test "$(systemctl show "$STAGING_SERVICE" -p PrivateIPC --value)" = yes
[[ "$STAGING_PID_BEFORE" =~ ^[1-9][0-9]*$ ]]
test "$(readlink -f -- /srv/echo-archives/staging)" = "/srv/echo-archives/releases/$EXPECTED_STAGING_SHA"
test "$(readlink -f -- "$STAGING_CURRENT")" = "$STAGING_RUNTIME/$EXPECTED_STAGING_SHA"
test -d "$STAGING_CURRENT/import-staging"
test ! -L "$STAGING_CURRENT/import-staging"
sudo test -f "$STAGING_DB"
sudo test ! -L "$STAGING_DB"
printf 'staging_release=%s staging_pid=%s\n' "$EXPECTED_STAGING_SHA" "$STAGING_PID_BEFORE"

if sudo -u echo-archives-staging /usr/bin/node "$REPO_ROOT/tools/check-staging-database.js"; then
  DB_CHECK_STATUS=0
else
  DB_CHECK_STATUS=$?
fi

STAGING_ACTIVE_AT="$(systemctl show "$STAGING_SERVICE" -p ActiveEnterTimestamp --value)"
STAGING_ACTIVE_SINCE="$(date --date="$STAGING_ACTIVE_AT" --iso-8601=seconds)"
sudo journalctl -u "$STAGING_SERVICE" --since "$STAGING_ACTIVE_SINCE" -o cat --no-pager |
  /usr/bin/node -e '
    let input = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (part) => { input += part; });
    process.stdin.on("end", () => {
      const values = [];
      for (const line of input.split(/\r?\n/)) {
        try {
          const entry = JSON.parse(line);
          if (entry.event === "startup_migrations_complete" && Number.isFinite(entry.migrationLockDurationMs)) {
            values.push(entry.migrationLockDurationMs);
          }
        } catch {}
      }
      const value = values.at(-1);
      process.stdout.write(value === undefined ? "migrationLockDurationMs=not-recorded\n" : `migrationLockDurationMs=${value}\n`);
    });
  '

test "$(systemctl show "$STAGING_SERVICE" -p MainPID --value)" = "$STAGING_PID_BEFORE"
systemctl show "$STAGING_SERVICE" -p ActiveState -p MainPID -p NRestarts -p MemoryCurrent -p MemoryPeak
assert_production_unchanged
curl --fail --silent --show-error https://echoarchives.net/api/health

if ((DB_CHECK_STATUS != 0)); then
  printf 'Staging database check failed; this script made no staging or production changes.\n' >&2
  exit "$DB_CHECK_STATUS"
fi

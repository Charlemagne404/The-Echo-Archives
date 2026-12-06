#!/usr/bin/env bash
set -Eeuo pipefail
IFS=$'\n\t'
umask 0077

STAGING_SHA="${1:-}"
readonly EXPECTED_STAGING_SHA="$STAGING_SHA"
readonly PRODUCTION_SHA="092faa604982ffd229fe0686157c4d275818e303"
readonly STAGING_SERVICE="echo-archives-staging.service"
readonly PRODUCTION_SERVICE="echo-archives.service"
readonly MONITOR_SERVICE="echo-archives-local-monitor.service"
readonly STAGING_DB="/var/lib/echo-archives-staging/community.sqlite"
readonly STAGING_DATA_DIR="/var/lib/echo-archives-staging"
readonly RELEASE_ROOT="/srv/echo-archives/releases/${STAGING_SHA}"
readonly BETTER_SQLITE3="${RELEASE_ROOT}/backend/node_modules/better-sqlite3"
readonly OPEN_DATABASE="${RELEASE_ROOT}/backend/lib/store/database.js"
DRILL_ROOT=""

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

[[ "$STAGING_SHA" =~ ^[0-9a-f]{40}$ ]] ||
  fail "pass the full SHA of the currently selected staging release"

assert_host_unchanged() {
  [[ "$(systemctl show "$PRODUCTION_SERVICE" -p ActiveState --value)" == active ]] ||
    fail "production service is not active"
  [[ "$(systemctl show "$PRODUCTION_SERVICE" -p MainPID --value)" == "$PRODUCTION_PID" ]] ||
    fail "production PID changed"
  [[ "$(readlink -f -- /srv/echo-archives/current)" == "/srv/echo-archives/releases/${PRODUCTION_SHA}" ]] ||
    fail "production release pointer changed"
  [[ "$(systemctl show "$STAGING_SERVICE" -p ActiveState --value)" == active ]] ||
    fail "staging service is not active"
  [[ "$(systemctl show "$STAGING_SERVICE" -p MainPID --value)" == "$STAGING_PID" ]] ||
    fail "staging PID changed"
  [[ "$(readlink -f -- /srv/echo-archives/staging)" == "$RELEASE_ROOT" ]] ||
    fail "staging release pointer changed"
  [[ "$(systemctl show "$MONITOR_SERVICE" -p Result --value)" == success ]] ||
    fail "disk monitor result is not successful"
  [[ "$(systemctl show "$MONITOR_SERVICE" -p ExecMainStatus --value)" == 0 ]] ||
    fail "disk monitor exit status is not zero"
  curl --connect-timeout 5 --max-time 10 --fail --silent --show-error \
    https://echoarchives.net/api/health >/dev/null ||
    fail "public production health check failed"
  local usage available
  usage="$(df -P / | awk 'NR == 2 { gsub(/%/, "", $5); print $5 }')"
  available="$(df -B1 / | awk 'NR == 2 { print $4 }')"
  (( usage <= 80 && available >= 10737418240 )) ||
    fail "disk guard failed (usage=${usage}%, available=${available} bytes)"
}

cleanup_drill_root() {
  local status=$?
  trap - EXIT INT TERM HUP
  if [[ -n "$DRILL_ROOT" ]]; then
    case "$DRILL_ROOT" in
      /var/lib/echo-archives-staging/ironclad-transaction-*) ;;
      *) printf 'Refusing unsafe staging drill cleanup path.\n' >&2; exit 1 ;;
    esac
    if sudo test -d "$DRILL_ROOT" && sudo test ! -L "$DRILL_ROOT"; then
      sudo find "$DRILL_ROOT" -xdev -depth -delete || status=1
    fi
  fi
  exit "$status"
}

[[ -d "$RELEASE_ROOT" && ! -L "$RELEASE_ROOT" ]] || fail "selected staging release is unsafe"
[[ -r "$BETTER_SQLITE3/package.json" && -r "$OPEN_DATABASE" ]] ||
  fail "installed staging database runtime is unavailable"
[[ -d "$STAGING_DATA_DIR" && ! -L "$STAGING_DATA_DIR" ]] ||
  fail "staging database directory is unsafe"
[[ "$(readlink -f -- "$STAGING_DATA_DIR")" == "$STAGING_DATA_DIR" ]] ||
  fail "staging database directory resolves through a symlink"
[[ "$(systemctl show "$STAGING_SERVICE" -p User --value)" == echo-archives-staging ]] ||
  fail "staging unit does not run as the dedicated account"
[[ "$(systemctl show "$STAGING_SERVICE" -p Group --value)" == echo-archives-staging ]] ||
  fail "staging unit does not use the dedicated group"
[[ "$(systemctl show "$STAGING_SERVICE" -p PrivateNetwork --value)" == yes ]] ||
  fail "staging private network is not enabled"
[[ "$(systemctl show "$STAGING_SERVICE" -p PrivateIPC --value)" == yes ]] ||
  fail "staging private IPC is not enabled"
[[ "$(readlink -f -- /srv/echo-archives/current)" == "/srv/echo-archives/releases/${PRODUCTION_SHA}" ]] ||
  fail "production release does not match the reviewed release"
[[ "$(readlink -f -- /srv/echo-archives/staging)" == "$RELEASE_ROOT" ]] ||
  fail "staging release does not match the reviewed release"
if ! /usr/bin/node - "$RELEASE_ROOT/release.json" "$EXPECTED_STAGING_SHA" <<'NODE'
const fs = require("node:fs");
const [file, expected] = process.argv.slice(2);
try {
  process.exit(JSON.parse(fs.readFileSync(file, "utf8")).commit === expected ? 0 : 1);
} catch {
  process.exit(1);
}
NODE
then
  fail "selected staging release metadata does not match its directory SHA"
fi
[[ "$(systemctl show "$PRODUCTION_SERVICE" -p ActiveState --value)" == active ]] ||
  fail "production service is not active"
[[ "$(systemctl show "$STAGING_SERVICE" -p ActiveState --value)" == active ]] ||
  fail "staging service is not active"
[[ "$(systemctl show "$MONITOR_SERVICE" -p Result --value)" == success ]] ||
  fail "disk monitor result is not successful"
[[ "$(systemctl show "$MONITOR_SERVICE" -p ExecMainStatus --value)" == 0 ]] ||
  fail "disk monitor exit status is not zero"
sudo test -f "$STAGING_DB" && sudo test ! -L "$STAGING_DB" ||
  fail "staging database is missing or unsafe"
[[ "$(sudo stat -c '%U:%G %a' "$STAGING_DB")" == "echo-archives-staging:echo-archives-staging 640" ]] ||
  fail "staging database owner, group, or mode differs from the accepted state"
PRODUCTION_PID="$(systemctl show "$PRODUCTION_SERVICE" -p MainPID --value)"
STAGING_PID="$(systemctl show "$STAGING_SERVICE" -p MainPID --value)"
[[ "$PRODUCTION_PID" =~ ^[1-9][0-9]*$ && "$STAGING_PID" =~ ^[1-9][0-9]*$ ]] ||
  fail "production or staging has no live main process"
assert_host_unchanged
sudo -v

DRILL_ROOT="${STAGING_DATA_DIR}/ironclad-transaction-${STAGING_SHA}-$(date -u +%Y%m%dT%H%M%SZ)-$$"
sudo test ! -e "$DRILL_ROOT" && sudo test ! -L "$DRILL_ROOT" ||
  fail "unique transaction drill directory already exists"
sudo install -d -o echo-archives-staging -g echo-archives-staging -m 0700 "$DRILL_ROOT"
trap cleanup_drill_root EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
[[ "$(sudo stat -c '%U:%G %a' "$DRILL_ROOT")" == "echo-archives-staging:echo-archives-staging 700" ]] ||
  fail "transaction drill directory permissions are incorrect"

TRANSACTION_REPORT="$(sudo -u echo-archives-staging -- /usr/bin/node - \
  "$BETTER_SQLITE3" "$OPEN_DATABASE" "$STAGING_DB" "$DRILL_ROOT/community.sqlite" <<'NODE'
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const Database = require(process.argv[2]);
const { openDatabase } = require(process.argv[3]);
const sourcePath = process.argv[4];
const copyPath = process.argv[5];
const fs = require("node:fs");

function counts(db) {
  const names = ["podcasts", "community_profiles", "rating_submissions", "show_submissions"];
  return Object.fromEntries(names.map((name) => [
    name,
    db.prepare(`SELECT COUNT(*) AS count FROM ${name}`).get().count,
  ]));
}

function migrationMarkers(db) {
  return db.prepare("SELECT COUNT(*) AS count FROM app_migrations").get().count;
}

function assertHealthy(db, expectedCounts, expectedMigrations) {
  assert.deepEqual(db.pragma("integrity_check").map((row) => row.integrity_check), ["ok"]);
  assert.deepEqual(db.pragma("foreign_key_check"), []);
  assert.deepEqual(counts(db), expectedCounts);
  assert.equal(migrationMarkers(db), expectedMigrations);
}

async function createConsistentCopy() {
  const source = new Database(sourcePath, { readonly: true, fileMustExist: true });
  try {
    await source.backup(copyPath);
  } finally {
    source.close();
  }
}

async function killUncommittedWriter() {
  const source = `
    const Database = require(process.argv[1]);
    const db = new Database(process.argv[2]);
    db.exec("BEGIN IMMEDIATE");
    db.exec("CREATE TABLE ironclad_uncommitted_probe (id TEXT PRIMARY KEY)");
    db.prepare("INSERT INTO ironclad_uncommitted_probe (id) VALUES (?)").run("uncommitted");
    process.stdout.write("transaction-open");
    setInterval(() => {}, 1000);
  `;
  const writer = spawn(process.execPath, ["-e", source, process.argv[2], copyPath], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let diagnostics = "";
  writer.stderr.setEncoding("utf8");
  writer.stderr.on("data", (part) => { diagnostics += part; });
  let output = "";
  const opened = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("transaction writer did not reach its open marker")), 10000);
    writer.stdout.setEncoding("utf8");
    writer.stdout.on("data", (part) => {
      output += part;
      if (output.includes("transaction-open")) {
        clearTimeout(timer);
        resolve();
      }
    });
    writer.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    writer.once("exit", (code, signal) => {
      if (!output.includes("transaction-open")) {
        clearTimeout(timer);
        reject(new Error(`transaction writer exited before opening (${code ?? signal}): ${diagnostics}`));
      }
    });
  });
  try {
    await opened;
    const exited = once(writer, "exit");
    writer.kill("SIGKILL");
    const [, signal] = await exited;
    assert.equal(signal, "SIGKILL");
  } catch (error) {
    if (writer.exitCode === null && writer.signalCode === null) {
      const exited = once(writer, "exit");
      writer.kill("SIGKILL");
      await exited;
    }
    throw error;
  }
}

async function main() {
  await createConsistentCopy();
  const databaseBytesBefore = fs.statSync(copyPath).size;
  const before = new Database(copyPath);
  const expectedCounts = counts(before);
  const expectedMigrations = migrationMarkers(before);
  assert.equal(expectedCounts.podcasts, 752);
  assertHealthy(before, expectedCounts, expectedMigrations);
  before.close();

  await killUncommittedWriter();

  const recovered = new Database(copyPath);
  assert.equal(recovered.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get("ironclad_uncommitted_probe"), undefined);
  assertHealthy(recovered, expectedCounts, expectedMigrations);
  recovered.close();

  const durations = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const restarted = openDatabase(copyPath, {
      onMigrationsComplete: (durationMs) => durations.push(durationMs),
    });
    assertHealthy(restarted, expectedCounts, expectedMigrations);
    restarted.close();
  }
  assert.equal(durations.length, 2);
  assert.ok(durations.every((durationMs) => Number.isFinite(durationMs) && durationMs >= 0));
  const databaseBytesAfter = fs.statSync(copyPath).size;
  process.stdout.write(JSON.stringify({
    ok: true,
    recovery: "SIGKILL rolled back uncommitted schema and row changes",
    integrity: "ok",
    foreignKeyViolations: 0,
    podcasts: expectedCounts.podcasts,
    communityProfiles: expectedCounts.community_profiles,
    ratingSubmissions: expectedCounts.rating_submissions,
    showSubmissions: expectedCounts.show_submissions,
    migrationMarkers: expectedMigrations,
    databaseBytesBefore,
    databaseBytesAfter,
    startupMigrationLockMs: durations,
    idempotentReopens: durations.length,
  }) + "\n");
}

main().catch((error) => {
  process.stderr.write(`Isolated transaction recovery failed: ${error.message || String(error)}\n`);
  process.exitCode = 1;
});
NODE
)"
sudo chmod 0600 "$DRILL_ROOT/community.sqlite"
[[ "$(sudo stat -c '%U:%G %a' "$DRILL_ROOT/community.sqlite")" == "echo-archives-staging:echo-archives-staging 600" ]] ||
  fail "staging database snapshot owner, group, or mode is incorrect"
printf 'staging_transaction_recovery=%s\n' "$TRANSACTION_REPORT"
assert_host_unchanged
printf 'transaction_recovery_drill=passed production_pid=%s staging_pid=%s\n' \
  "$PRODUCTION_PID" "$STAGING_PID"

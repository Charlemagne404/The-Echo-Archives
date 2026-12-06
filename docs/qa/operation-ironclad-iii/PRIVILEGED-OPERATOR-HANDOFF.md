# Operation Ironclad III privileged operator handoff

Sections 1 and 2 and the initial staging-isolation installation in Section 3
have already been completed by the owner. Do not rerun those steps or the
installer. The remaining repair batch is staging-only except for read-only
production health/PID checks. It does not promote, restart, migrate, or write
to production and never enables retention cleanup.

The variables and command blocks in Sections 1 and 2 document the already-completed storage, configuration, and backup work. Do not rerun them. Use the “Retry host staging with the corrected MCP smoke protocol” block for the remaining staging action; it deploys the current exact commit from the clean remediation worktree.

```bash
REPO=/tmp/echo-archives-runtime-importfix-20261204
CANDIDATE_SHA=57686e860890112cd3daa8561215456a5671684b
BASELINE_SHA=62b57b9fc1d25c2557652d8799e87fc445897308
```

Run the release workflow as the deployment account (`charlie`), not through
`sudo`. Use `sudo` only for the explicit root-owned operations below. Keep all
output in the protected operation checkpoint; do not capture environment
contents, database rows, or credentials.

## 1. Confirm the release and inspect the cleanup preview

```bash
cd "$REPO"
git fetch origin main
git merge --ff-only origin/main
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)"
test "$(git rev-parse "$CANDIDATE_SHA^{commit}")" = "$CANDIDATE_SHA"
git merge-base --is-ancestor "$BASELINE_SHA" "$CANDIDATE_SHA"
sudo -v
df -h /
sudo du -xsh /srv/echo-archives/releases /srv/echo-archives/runtime/production \
  /srv/echo-archives/runtime/staging /srv/echo-archives/preflight /tmp \
  /var/cache/apt/archives
systemctl is-active echo-archives.service
curl --fail --silent --show-error https://echoarchives.net/api/health
./deploy/echo status
./deploy/echo cleanup 8
```

Review every proposed release and runtime removal. Keep the current production
and staging releases, the previous known-good production rollback release, the
eight newest releases, all preflight snapshots, backups, and every runtime
overlay whose unique mutable content cannot be proved duplicated. The updated
cleanup tool compares overlays before removing release code and independently
revisits orphan snapshots; it preserves candidates when the publication-lock
comparison cannot run. Inspect the orphan-runtime preview before applying:

```bash
./deploy/echo cleanup 8 --apply
```

If package management is idle, clear only the apt download cache; do not
remove `/tmp` trees, preflight directories, backups, or remaining project,
browser, or Codex caches:

```bash
if ! pgrep -x apt >/dev/null && ! pgrep -x apt-get >/dev/null && ! pgrep -x dpkg >/dev/null; then
  sudo apt-get clean
fi
df -h /
```

The owner approved an advisory warning above 75% and a monitor failure above
80%. Install the reviewed one-shot monitor script and set only those two
values in the protected environment file. The updater below preserves every
other setting, refuses symlinks/non-regular files, and prints only the two
disk thresholds:

```bash
MONITOR_BACKUP_DIR="/var/backups/echo-archives/host-tools/monitor-$(date -u +%Y%m%dT%H%M%SZ)-$$"
sudo install -d -o root -g root -m 0700 "$MONITOR_BACKUP_DIR"
sudo test -f /usr/local/lib/echo-archives/check-echo-archives-production.sh
sudo test ! -L /usr/local/lib/echo-archives/check-echo-archives-production.sh
sudo install -o root -g root -m 0600 \
  /usr/local/lib/echo-archives/check-echo-archives-production.sh \
  "$MONITOR_BACKUP_DIR/check-echo-archives-production.sh.before"
sudo install -o root -g echo-archives -m 0750 \
  "$REPO/deploy/check-echo-archives-production.sh" \
  /usr/local/lib/echo-archives/check-echo-archives-production.sh
sudo python3 - <<'PY'
import os, re, stat, tempfile
from pathlib import Path

path = Path('/etc/echo-archives/monitoring.env')
st = path.lstat()
if not stat.S_ISREG(st.st_mode) or st.st_uid != 0:
    raise SystemExit('refusing unsafe monitoring.env type or owner')
raw = path.read_text()
lines = raw.splitlines()
values = {'WARN_DISK_PERCENT': '75', 'MAX_DISK_PERCENT': '80'}
for key, value in values.items():
    assignment = re.compile(r'^\s*' + re.escape(key) + r'\s*=')
    lines = [line for line in lines if not assignment.match(line)]
    lines.append(f'{key}={value}')
content = ('\n'.join(lines) + '\n').encode()
fd, temp_name = tempfile.mkstemp(prefix='.monitoring.env.', dir=path.parent)
try:
    os.fchown(fd, 0, 0)
    os.fchmod(fd, 0o600)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temp_name, path)
    dir_fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(dir_fd)
    finally:
        os.close(dir_fd)
finally:
    if os.path.exists(temp_name):
        os.unlink(temp_name)
print('WARN_DISK_PERCENT=75')
print('MAX_DISK_PERCENT=80')
PY
sudo systemctl start echo-archives-local-monitor.service
sudo systemctl show echo-archives-local-monitor.service -p Result -p ExecMainStatus
sudo stat -c '%U:%G %a' /etc/echo-archives/monitoring.env
sudo journalctl -u echo-archives-local-monitor.service --since '-5 minutes' \
  -o cat | grep -Ei 'WARN: root filesystem|PASS:|FAIL:' || true
df -h /
systemctl is-active echo-archives.service
curl --fail --silent --show-error https://echoarchives.net/api/health
```

At the observed 78% usage, expect one advisory warning and a successful
one-shot result; this monitor never stops or restarts production. Continue
with the online backup and isolated staging work while usage stays below 80%
and at least 10 GiB remains free. If usage exceeds 80% or free space falls
below 10 GiB, pause storage-increasing work and investigate. Do not remove
protected or unverified data to chase 70%.

If the root filesystem is still above 75%, run this additional read-only
inventory before considering any cleanup. The unprivileged `du` total is about
23 GiB below `df`, and Docker's storage summary could not be queried without
root. These commands report sizes only; do not remove Snap revisions, crash
reports, Flatpak runtimes, or project data based on size alone:

```bash
sudo docker system df
sudo du -x -d1 -B1 / | sort -n
for path in \
  /root \
  /srv/echo-archives/runtime \
  /srv/echo-archives/releases \
  /srv/echo-archives/preflight \
  /var/lib/docker \
  /var/lib/containerd \
  /var/lib/flatpak \
  /var/lib/snapd \
  /var/lib/systemd/coredump \
  /var/crash \
  /var/cache \
  /var/log \
  /opt \
  /usr/local; do
  if sudo test -e "$path"; then
    sudo du -xsh -- "$path"
  fi
done
df -B1 --output=size,used,avail,pcent /

# Summarize deleted-but-open files on / without printing paths or process IDs.
# SIZE/OFF is apparent size; sparse-file disk blocks may be smaller.
root_device=$(findmnt -n -o MAJ:MIN / | tr ':' ',')
if [ -z "$root_device" ]; then
  printf "root_deleted_open_inventory_status=root_device_unavailable\n"
else
  sudo lsof -nP +L1 2>/dev/null | awk -v root_device="$root_device" '
    NR == 1 {
      have_header = 1
      next
    }
    $6 == root_device && $5 == "REG" && $8 == 0 &&
      $7 ~ /^[0-9]+$/ && $9 ~ /^[0-9]+$/ {
        inode = $6 ":" $9
        if (!(inode in seen)) {
          seen[inode] = 1
          files++
          bytes += $7
        }
      }
    END {
      if (!have_header) {
        print "root_deleted_open_inventory_status=no_lsof_output"
      } else {
        printf "root_deleted_open_files=%d apparent_size_bytes=%d\n", files, bytes
      }
    }
  '
  lsof_status=${PIPESTATUS[0]}
  if [ "$lsof_status" -ne 0 ]; then
    printf "root_deleted_open_inventory_status=incomplete\n"
  fi
fi
```

The seven disabled Snap revision files measure 432.2 MiB, but revision removal
also creates a data/config snapshot retained for 31 days; the net gain is
unknown. Do not pass `--purge`, which would suppress that recovery snapshot.
Report the inventory before any cleanup is proposed.

## 2. Inspect effective production configuration and create a fresh backup

The report reads only the live service process environment, loads the config
module from that process's active immutable release, validates it, and prints
policy states and secret-presence booleans. It does not print secret values:

```bash
sudo /usr/bin/node "$REPO/deploy/effective-config-report.js" production
```

Review the report against the owner decisions and record only the redacted
output. Confirm 90-day importer-copy and 180-day listener-intake rules remain
distinct. Preserve the existing raw analytics retention policy; do not
activate historical Library aggregate cleanup. New Library save/status
signals are excluded by the current analytics event contract. Preserve
existing historical Library aggregates; make no score, migration, or deletion
change.

After the monitor policy is installed and production health remains green,
create and verify one fresh online backup. This reads the live database
and writes only the new backup file:

```bash
BACKUP="/var/backups/echo-archives/echo-predeploy-$(date -u +%Y%m%dT%H%M%SZ).sqlite"
sudo -u echo-archives /usr/bin/node /srv/echo-archives/current/tools/backup-database.js \
  --source /var/lib/echo-archives/community.sqlite --destination "$BACKUP"
sudo /usr/bin/node /srv/echo-archives/current/tools/check-database-backup.js \
  --file "$BACKUP" --max-age-hours 2
```

Keep all prior local and Restic backups. Do not install or activate retention
cleanup.

## 3. Staging isolation and repair-only staging redeploy

**Host-state update (2026-12-04):** the owner has already completed Sections 1
and 2 and the staging-isolation installer portion of this section. Do not
rerun the installer or repeat the fresh-state archival. The approved monitor
is installed at a 75% advisory / 80% one-shot ceiling and passed at 79% usage;
the 10 GiB minimum-free safeguard is met. A fresh online production backup at
`/var/backups/echo-archives/echo-predeploy-20261204T065030Z.sqlite` is
130,584,576 bytes, integrity-checked, has zero foreign-key violations, and
contains 760 podcasts. Redacted production configuration validation passed;
analytics ingestion hardening is enabled, popularity eligibility is disabled,
raw analytics retention is 400 days, and importer/listener retention remains
90/180 days.

The dedicated `echo-archives-staging` identity and hardened unit are installed
with `PrivateNetwork=yes`. Exact candidate
`57686e860890112cd3daa8561215456a5671684b` remains selected. At 16:44 UTC the
owner archived the original `import-staging` symlink and replaced it with a
real runtime directory with staging write/default ACLs. The next command
stopped before deployment because the fresh staging database is created only
on first application startup. Production remains active on
`092faa604982ffd229fe0686157c4d275818e303`, PID 3859, and public health is
green. Use the resume block below; do not repeat the installer or archive
repair. Isolation probes, application smoke, restart, and rollback rehearsal
remain pending.

PR #28 has since merged as `7ead603505ca3b1bd204a9adb88d6bd1ff042dde`. The
owner advanced the clean operation worktree to this verified main commit.
The completed repair archived the bad pointer and replaced only the staging
runtime path; the resume block deploys this exact merged SHA to staging. The
source `57686...` release remains selected as the previous staging candidate
and stays available for rollback.

### Repair only the failed staging import path (completed; reference)

The owner completed this operation. This block records the guarded path repair
for audit; do not run it again. It
fast-forwards the clean operation worktree to merged main, stops only the
failed staging service, archives the old symlink in protected backup storage,
and replaces that path with a real directory owned by the deployment account.
It then builds and deploys the merged runtime fix to staging, carrying forward
staging-only mutable state. Existing runtime-root ACLs remain; the new path
grants write access only to the staging identity. Strict preconditions abort
if the selected SHA, path, empty target, unit identity, clean source worktree,
or production health/PID do not match expectations. It does not rerun
`install-staging-isolation.sh`, touch production, or delete backups or archived
staging state.

The owner output confirms the archive and ACL steps completed, then the batch
stopped before deployment at the pre-start DB-size read.

```bash
set -Eeuo pipefail
trap 'status=$?; printf "STOPPED: exit=%s line=%s command=%s\n" "$status" "$LINENO" "$BASH_COMMAND" >&2' ERR
REPO=/tmp/echo-archives-operation-ironclad-iii-20261203
CANDIDATE_SHA=57686e860890112cd3daa8561215456a5671684b
FIX_SHA=7ead603505ca3b1bd204a9adb88d6bd1ff042dde
SERVICE=echo-archives-staging.service
PRODUCTION=echo-archives.service
PRODUCTION_RELEASE=092faa604982ffd229fe0686157c4d275818e303
STAGING_RUNTIME=/srv/echo-archives/runtime/staging
STAGING_CURRENT="$STAGING_RUNTIME/current"
IMPORT_STAGING="$STAGING_CURRENT/import-staging"
RELEASE_IMPORT="/srv/echo-archives/releases/$CANDIDATE_SHA/import-staging"
STAGING_DB=/var/lib/echo-archives-staging/community.sqlite
PRODUCTION_PID_BEFORE="$(systemctl show "$PRODUCTION" -p MainPID --value)"

assert_production_unchanged() {
  if [[ "$(systemctl show "$PRODUCTION" -p ActiveState --value)" == active &&
        "$(systemctl show "$PRODUCTION" -p MainPID --value)" == "$PRODUCTION_PID_BEFORE" ]] &&
      curl --fail --silent --show-error https://echoarchives.net/api/health >/dev/null; then
    return 0
  fi
  sudo systemctl stop "$SERVICE" || true
  printf 'Production state changed during staging work; staging was stopped for investigation.\n' >&2
  return 1
}

test -x "$REPO/deploy/echo"
test "$(systemctl show "$PRODUCTION" -p ActiveState --value)" = active
[[ "$PRODUCTION_PID_BEFORE" =~ ^[1-9][0-9]*$ ]]
test "$(readlink -f -- /srv/echo-archives/current)" = "/srv/echo-archives/releases/$PRODUCTION_RELEASE"
test "$(systemctl show "$SERVICE" -p User --value)" = echo-archives-staging
test "$(systemctl show "$SERVICE" -p Group --value)" = echo-archives-staging
test "$(systemctl show "$SERVICE" -p PrivateNetwork --value)" = yes
test "$(systemctl show "$SERVICE" -p PrivateIPC --value)" = yes
test "$(readlink -f -- "$STAGING_CURRENT")" = "$STAGING_RUNTIME/$CANDIDATE_SHA"
test -L "$IMPORT_STAGING"
test "$(readlink -f -- "$IMPORT_STAGING")" = "$RELEASE_IMPORT"
test -d "$RELEASE_IMPORT" && test ! -L "$RELEASE_IMPORT"
test -z "$(find "$RELEASE_IMPORT" -mindepth 1 -maxdepth 1 -print -quit)"
curl --fail --silent --show-error https://echoarchives.net/api/health

test -z "$(git -C "$REPO" status --porcelain)"
git -C "$REPO" fetch origin main
git -C "$REPO" merge --ff-only origin/main
test "$(git -C "$REPO" rev-parse HEAD)" = "$FIX_SHA"
test "$(git -C "$REPO" rev-parse origin/main)" = "$FIX_SHA"
test "$(git -C "$REPO" rev-parse "$FIX_SHA^{commit}")" = "$FIX_SHA"
git -C "$REPO" merge-base --is-ancestor "$CANDIDATE_SHA" "$FIX_SHA"

DEPLOY_OWNER="$(stat -c '%U' /srv/echo-archives)"
DEPLOY_GROUP="$(stat -c '%G' /srv/echo-archives)"
test "$DEPLOY_OWNER" != root
test "$(systemctl show "$SERVICE" -p ActiveState --value)" = failed
LOCK_FILE=/srv/echo-archives/shared/state/deployment.lock
test -f "$LOCK_FILE" && test ! -L "$LOCK_FILE" && test -w "$LOCK_FILE"
exec 9<>"$LOCK_FILE"
flock -n 9

ARCHIVE="/var/backups/echo-archives/host-units/ironclad-import-staging-link-$(date -u +%Y%m%dT%H%M%SZ)-$$"
sudo install -d -o root -g root -m 0700 "$ARCHIVE"
printf 'Protected archive directory prepared: %s\n' "$ARCHIVE"
sudo systemctl stop "$SERVICE" || true
STOP_STATE="$(systemctl show "$SERVICE" -p ActiveState --value)"
STOP_PID="$(systemctl show "$SERVICE" -p MainPID --value)"
# systemd may retain ActiveState=failed after a stopped failed unit; a zero
# MainPID is the required condition before moving its runtime symlink.
case "$STOP_STATE" in
  inactive|failed) ;;
  *) printf 'Staging did not stop cleanly (ActiveState=%s).\n' "$STOP_STATE" >&2; exit 1 ;;
esac
test "$STOP_PID" = 0
sudo cp -a --no-dereference -- "$IMPORT_STAGING" "$ARCHIVE/import-staging.before"
sudo test -L "$ARCHIVE/import-staging.before"
sudo test "$(sudo readlink -f -- "$ARCHIVE/import-staging.before")" = "$RELEASE_IMPORT"
sudo unlink -- "$IMPORT_STAGING"
sudo install -d -o "$DEPLOY_OWNER" -g "$DEPLOY_GROUP" -m 0750 "$IMPORT_STAGING"
sudo setfacl -m u:echo-archives-staging:rwx,d:u:echo-archives-staging:rwx "$IMPORT_STAGING"
test -d "$IMPORT_STAGING" && test ! -L "$IMPORT_STAGING"
sudo runuser -u echo-archives-staging -- test -r "$IMPORT_STAGING"
sudo runuser -u echo-archives-staging -- test -w "$IMPORT_STAGING"
sudo runuser -u echo-archives-staging -- test -x "$IMPORT_STAGING"
sudo runuser -u echo-archives-staging -- sh -eu -c '
  probe="$1/.ironclad-write-probe-$$"
  trap "rm -f -- \"$probe\"" EXIT
  : > "$probe"
  test -f "$probe"
' sh "$IMPORT_STAGING"
sudo getfacl -cp "$IMPORT_STAGING"
sudo test -L "$ARCHIVE/import-staging.before"
sudo test "$(sudo readlink -f -- "$ARCHIVE/import-staging.before")" = "$RELEASE_IMPORT"

flock -u 9
if sudo test -e "$STAGING_DB" || sudo test -L "$STAGING_DB"; then
  sudo test -f "$STAGING_DB" && sudo test ! -L "$STAGING_DB"
  DB_BYTES_BEFORE="$(sudo stat -c '%s' "$STAGING_DB")"
else
  for suffix in -wal -shm -journal; do
    if sudo test -e "${STAGING_DB}${suffix}" || sudo test -L "${STAGING_DB}${suffix}"; then
      printf 'Staging database is absent but a SQLite sidecar exists; preserve and inspect it.\n' >&2
      exit 1
    fi
  done
  DB_BYTES_BEFORE=0
fi
DEPLOY_STARTED_AT="$(date --iso-8601=seconds)"
if ! RUN_STAGING_SMOKE=true "$REPO/deploy/echo" staging "$FIX_SHA"; then
  assert_production_unchanged
  printf 'Staging deploy failed; inspect its reported staging rollback state before continuing.\n' >&2
  exit 1
fi
assert_production_unchanged
test "$(readlink -f -- /srv/echo-archives/staging)" = "/srv/echo-archives/releases/$FIX_SHA"
test "$(readlink -f -- "$STAGING_CURRENT")" = "$STAGING_RUNTIME/$FIX_SHA"
test -d "$IMPORT_STAGING" && test ! -L "$IMPORT_STAGING"
sudo runuser -u echo-archives-staging -- test -r "$IMPORT_STAGING"
sudo runuser -u echo-archives-staging -- test -w "$IMPORT_STAGING"
sudo runuser -u echo-archives-staging -- test -x "$IMPORT_STAGING"
sudo runuser -u echo-archives-staging -- sh -eu -c '
  probe="$1/.ironclad-write-probe-$$"
  trap "rm -f -- \"$probe\"" EXIT
  : > "$probe"
  test -f "$probe"
' sh "$IMPORT_STAGING"
sudo getfacl -cp "$IMPORT_STAGING"

"$REPO/deploy/echo" verify-staging-isolation
assert_production_unchanged
"$REPO/deploy/echo" smoke --crawl
assert_production_unchanged
sudo test -f "$STAGING_DB" && sudo test ! -L "$STAGING_DB"
test "$(sudo stat -c '%U' "$STAGING_DB")" = echo-archives-staging
# Do not apply backup-file modes to the live staging database or sidecars.
DB_BYTES_AFTER="$(sudo stat -c '%s' "$STAGING_DB")"
sudo -u echo-archives-staging /usr/bin/node "$REPO/tools/check-staging-database.js"
sudo journalctl -u "$SERVICE" --since "$DEPLOY_STARTED_AT" -o cat --no-pager |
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
printf 'staging_database_bytes_before=%s after=%s release=%s\n' \
  "$DB_BYTES_BEFORE" "$DB_BYTES_AFTER" "$FIX_SHA"
assert_production_unchanged
curl --fail --silent --show-error https://echoarchives.net/api/health
systemctl show "$SERVICE" -p User -p Group -p MainPID -p PrivateNetwork -p PrivateIPC \
  -p NRestarts -p MemoryCurrent -p MemoryPeak
systemctl show "$PRODUCTION" -p ActiveState -p MainPID
printf 'Archived prior import-staging symlink: %s\n' "$ARCHIVE/import-staging.before"
printf 'previous_staging_release=%s\n' "$CANDIDATE_SHA"
printf 'staging_fix_release=%s\n' "$FIX_SHA"
flock -u 9
```

The block captures the current production PID and confirms the existing
production release before staging changes; it verifies that the PID and
service state remain unchanged afterward. It exercises the merged `7ead6035…`
runtime fix on the host. A successful start is only the first staging
acceptance step: migration, startup, memory, database integrity/counts,
catalogue-overlay, restart, and rollback evidence remain required before the
staging gate can close.

The merged source fix prevents runtime overlays from linking `import-staging`
into a release and rejects an already-present symlink. The host path repair is
complete; do not weaken the application's path validation.

### First resume attempt (failed MCP smoke; do not repeat)

The operator resumed from the repaired path and staging started successfully.
The application smoke passed its API, browser, write-safety, and origin checks,
but its MCP requests returned HTTP 400. The smoke mixed the legacy
`initialize` exchange with the stateless `2026-07-28` protocol. The staging
deploy correctly rolled back to candidate
`57686e860890112cd3daa8561215456a5671684b`; its rollback health check passed.
Do not rerun this old block or repeat the installer/path repair. The staging
database now exists and has already completed its first startup migration.
Use the next block after the corrected MCP smoke code is merged.

```bash
set -Eeuo pipefail
trap 'status=$?; printf "STOPPED: exit=%s line=%s command=%s\n" "$status" "$LINENO" "$BASH_COMMAND" >&2' ERR
REPO=/tmp/echo-archives-operation-ironclad-iii-20261203
CANDIDATE_SHA=57686e860890112cd3daa8561215456a5671684b
FIX_SHA=7ead603505ca3b1bd204a9adb88d6bd1ff042dde
SERVICE=echo-archives-staging.service
PRODUCTION=echo-archives.service
PRODUCTION_RELEASE=092faa604982ffd229fe0686157c4d275818e303
STAGING_RUNTIME=/srv/echo-archives/runtime/staging
STAGING_CURRENT="$STAGING_RUNTIME/current"
IMPORT_STAGING="$STAGING_CURRENT/import-staging"
RELEASE_IMPORT="/srv/echo-archives/releases/$CANDIDATE_SHA/import-staging"
STAGING_DB=/var/lib/echo-archives-staging/community.sqlite
ARCHIVE=/var/backups/echo-archives/host-units/ironclad-import-staging-link-20261204T164406Z-3112449
PRODUCTION_PID_BEFORE="$(systemctl show "$PRODUCTION" -p MainPID --value)"

assert_production_unchanged() {
  if [[ "$(systemctl show "$PRODUCTION" -p ActiveState --value)" == active &&
        "$(systemctl show "$PRODUCTION" -p MainPID --value)" == "$PRODUCTION_PID_BEFORE" ]] &&
      curl --fail --silent --show-error https://echoarchives.net/api/health >/dev/null; then
    return 0
  fi
  sudo systemctl stop "$SERVICE" || true
  printf 'Production state changed during staging work; staging was stopped for investigation.\n' >&2
  return 1
}

sudo -v
test -x "$REPO/deploy/echo"
test -z "$(git -C "$REPO" status --porcelain)"
git -C "$REPO" merge-base --is-ancestor "$FIX_SHA" "$(git -C "$REPO" rev-parse HEAD)"
test "$(systemctl show "$PRODUCTION" -p ActiveState --value)" = active
[[ "$PRODUCTION_PID_BEFORE" =~ ^[1-9][0-9]*$ ]]
test "$(readlink -f -- /srv/echo-archives/current)" = "/srv/echo-archives/releases/$PRODUCTION_RELEASE"
test "$(systemctl show "$SERVICE" -p User --value)" = echo-archives-staging
test "$(systemctl show "$SERVICE" -p Group --value)" = echo-archives-staging
test "$(systemctl show "$SERVICE" -p PrivateNetwork --value)" = yes
test "$(systemctl show "$SERVICE" -p PrivateIPC --value)" = yes
test "$(systemctl show "$SERVICE" -p ActiveState --value)" = failed
test "$(systemctl show "$SERVICE" -p MainPID --value)" = 0
test "$(readlink -f -- /srv/echo-archives/staging)" = "/srv/echo-archives/releases/$CANDIDATE_SHA"
test "$(readlink -f -- "$STAGING_CURRENT")" = "$STAGING_RUNTIME/$CANDIDATE_SHA"
test -d "$IMPORT_STAGING" && test ! -L "$IMPORT_STAGING"
sudo test -L "$ARCHIVE/import-staging.before"
sudo test "$(sudo readlink -f -- "$ARCHIVE/import-staging.before")" = "$RELEASE_IMPORT"
test -d "$RELEASE_IMPORT" && test ! -L "$RELEASE_IMPORT"
test -z "$(sudo find "$RELEASE_IMPORT" -mindepth 1 -maxdepth 1 -print -quit)"
sudo runuser -u echo-archives-staging -- test -r "$IMPORT_STAGING"
sudo runuser -u echo-archives-staging -- test -w "$IMPORT_STAGING"
sudo runuser -u echo-archives-staging -- sh -eu -c '
  probe="$1/.ironclad-write-probe-$$"
  trap "rm -f -- \"$probe\"" EXIT
  : > "$probe"
  test -f "$probe"
' sh "$IMPORT_STAGING"

if sudo test -e "$STAGING_DB" || sudo test -L "$STAGING_DB"; then
  sudo test -f "$STAGING_DB" && sudo test ! -L "$STAGING_DB"
  DB_BYTES_BEFORE="$(sudo stat -c '%s' "$STAGING_DB")"
else
  for suffix in -wal -shm -journal; do
    if sudo test -e "${STAGING_DB}${suffix}" || sudo test -L "${STAGING_DB}${suffix}"; then
      printf 'Staging database is absent but a SQLite sidecar exists; preserve and inspect it.\n' >&2
      exit 1
    fi
  done
  DB_BYTES_BEFORE=0
fi
DEPLOY_STARTED_AT="$(date --iso-8601=seconds)"
if ! RUN_STAGING_SMOKE=true "$REPO/deploy/echo" staging "$FIX_SHA"; then
  assert_production_unchanged
  printf 'Staging deploy failed; inspect its reported staging rollback state before continuing.\n' >&2
  exit 1
fi
assert_production_unchanged
test "$(readlink -f -- /srv/echo-archives/staging)" = "/srv/echo-archives/releases/$FIX_SHA"
test "$(readlink -f -- "$STAGING_CURRENT")" = "$STAGING_RUNTIME/$FIX_SHA"
test -d "$IMPORT_STAGING" && test ! -L "$IMPORT_STAGING"
"$REPO/deploy/echo" verify-staging-isolation
assert_production_unchanged
"$REPO/deploy/echo" smoke --crawl
assert_production_unchanged

sudo test -f "$STAGING_DB" && sudo test ! -L "$STAGING_DB"
test "$(sudo stat -c '%U' "$STAGING_DB")" = echo-archives-staging
# Do not apply backup-file modes to the live staging database or sidecars.
DB_BYTES_AFTER="$(sudo stat -c '%s' "$STAGING_DB")"
sudo -u echo-archives-staging /usr/bin/node "$REPO/tools/check-staging-database.js"
sudo journalctl -u "$SERVICE" --since "$DEPLOY_STARTED_AT" -o cat --no-pager |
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
printf 'staging_database_bytes_before=%s after=%s release=%s\n' \
  "$DB_BYTES_BEFORE" "$DB_BYTES_AFTER" "$FIX_SHA"
assert_production_unchanged
curl --fail --silent --show-error https://echoarchives.net/api/health
systemctl show "$SERVICE" -p User -p Group -p MainPID -p PrivateNetwork -p PrivateIPC \
  -p NRestarts -p MemoryCurrent -p MemoryPeak
systemctl show "$PRODUCTION" -p ActiveState -p MainPID
printf 'Preserved import-staging pointer: %s\n' "$ARCHIVE/import-staging.before"
```

### Completed: host staging retry with the corrected MCP smoke protocol

The owner ran this block on 2026-12-04 at 23:23 CET. Release `7f8388745b85c2b06d94cf58499a1d258fa4f077` deployed, reached health, and passed all 276 staging smoke checks, including MCP and isolated API writes. Do not repeat this block. Its separate isolation verifier then reported three harness failures described in the next section.

The smoke driver now follows the server's `2026-07-28` stateless protocol:
`server/discover`, per-request protocol/client metadata, and the required
method/name headers. This block uses the current clean worktree commit as the
staging-only release SHA. The failed attempt's rollback left the prior staging
candidate active, and the first-start database is now present. It preserves the
archived symlink and all staging state; it does not rerun the installer or path
repair.

```bash
set -Eeuo pipefail
trap 'status=$?; printf "STOPPED: exit=%s line=%s command=%s\n" "$status" "$LINENO" "$BASH_COMMAND" >&2' ERR
REPO=/tmp/echo-archives-runtime-importfix-20261204
CANDIDATE_SHA=57686e860890112cd3daa8561215456a5671684b
FIX_SHA="$(git -C "$REPO" rev-parse HEAD)"
MERGED_PATH_FIX=7ead603505ca3b1bd204a9adb88d6bd1ff042dde
SERVICE=echo-archives-staging.service
PRODUCTION=echo-archives.service
PRODUCTION_RELEASE=092faa604982ffd229fe0686157c4d275818e303
STAGING_RUNTIME=/srv/echo-archives/runtime/staging
STAGING_CURRENT="$STAGING_RUNTIME/current"
IMPORT_STAGING="$STAGING_CURRENT/import-staging"
STAGING_DB=/var/lib/echo-archives-staging/community.sqlite
ARCHIVE=/var/backups/echo-archives/host-units/ironclad-import-staging-link-20261204T164406Z-3112449
PRODUCTION_PID_BEFORE="$(systemctl show "$PRODUCTION" -p MainPID --value)"

assert_production_unchanged() {
  if [[ "$(systemctl show "$PRODUCTION" -p ActiveState --value)" == active &&
        "$(systemctl show "$PRODUCTION" -p MainPID --value)" == "$PRODUCTION_PID_BEFORE" ]] &&
      curl --fail --silent --show-error https://echoarchives.net/api/health >/dev/null; then
    return 0
  fi
  sudo systemctl stop "$SERVICE" || true
  printf 'Production state changed during staging work; staging was stopped for investigation.\n' >&2
  return 1
}

sudo -v
test -x "$REPO/deploy/echo"
test -z "$(git -C "$REPO" status --porcelain)"
[[ "$FIX_SHA" =~ ^[0-9a-f]{40}$ ]]
git -C "$REPO" fetch origin main
git -C "$REPO" merge-base --is-ancestor "$FIX_SHA" origin/main
git -C "$REPO" merge-base --is-ancestor "$MERGED_PATH_FIX" "$FIX_SHA"
test "$(systemctl show "$PRODUCTION" -p ActiveState --value)" = active
[[ "$PRODUCTION_PID_BEFORE" =~ ^[1-9][0-9]*$ ]]
test "$(readlink -f -- /srv/echo-archives/current)" = "/srv/echo-archives/releases/$PRODUCTION_RELEASE"
test "$(systemctl show "$SERVICE" -p User --value)" = echo-archives-staging
test "$(systemctl show "$SERVICE" -p Group --value)" = echo-archives-staging
test "$(systemctl show "$SERVICE" -p PrivateNetwork --value)" = yes
test "$(systemctl show "$SERVICE" -p PrivateIPC --value)" = yes
test "$(systemctl show "$SERVICE" -p ActiveState --value)" = active
[[ "$(systemctl show "$SERVICE" -p MainPID --value)" =~ ^[1-9][0-9]*$ ]]
test "$(readlink -f -- /srv/echo-archives/staging)" = "/srv/echo-archives/releases/$CANDIDATE_SHA"
test "$(readlink -f -- "$STAGING_CURRENT")" = "$STAGING_RUNTIME/$CANDIDATE_SHA"
test -d "$IMPORT_STAGING" && test ! -L "$IMPORT_STAGING"
sudo test -L "$ARCHIVE/import-staging.before"
sudo test "$(sudo readlink -f -- "$ARCHIVE/import-staging.before")" = "/srv/echo-archives/releases/$CANDIDATE_SHA/import-staging"
test -z "$(sudo find "/srv/echo-archives/releases/$CANDIDATE_SHA/import-staging" -mindepth 1 -maxdepth 1 -print -quit)"
sudo test -f "$STAGING_DB" && sudo test ! -L "$STAGING_DB"
test "$(sudo stat -c '%U' "$STAGING_DB")" = echo-archives-staging
DB_BYTES_BEFORE="$(sudo stat -c '%s' "$STAGING_DB")"
assert_production_unchanged

DEPLOY_STARTED_AT="$(date --iso-8601=seconds)"
if ! RUN_STAGING_SMOKE=true "$REPO/deploy/echo" staging "$FIX_SHA"; then
  assert_production_unchanged
  systemctl show "$SERVICE" -p ActiveState -p MainPID -p NRestarts
  printf 'Staging deploy failed and rolled back; inspect that staging-only state before continuing.\n' >&2
  exit 1
fi
assert_production_unchanged
test "$(readlink -f -- /srv/echo-archives/staging)" = "/srv/echo-archives/releases/$FIX_SHA"
test "$(readlink -f -- "$STAGING_CURRENT")" = "$STAGING_RUNTIME/$FIX_SHA"
test -d "$IMPORT_STAGING" && test ! -L "$IMPORT_STAGING"
"$REPO/deploy/echo" verify-staging-isolation
assert_production_unchanged
"$REPO/deploy/echo" smoke --crawl
assert_production_unchanged

sudo test -f "$STAGING_DB" && sudo test ! -L "$STAGING_DB"
test "$(sudo stat -c '%U' "$STAGING_DB")" = echo-archives-staging
# Do not apply backup-file modes to the live staging database or sidecars.
DB_BYTES_AFTER="$(sudo stat -c '%s' "$STAGING_DB")"
sudo -u echo-archives-staging /usr/bin/node "$REPO/tools/check-staging-database.js"
sudo journalctl -u "$SERVICE" --since "$DEPLOY_STARTED_AT" -o cat --no-pager |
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
      process.stdout.write(value === undefined ? "migrationLockDurationMs=not-recorded\\n" : `migrationLockDurationMs=${value}\\n`);
    });
  '
printf 'staging_database_bytes_before=%s after=%s release=%s\n' \
  "$DB_BYTES_BEFORE" "$DB_BYTES_AFTER" "$FIX_SHA"
assert_production_unchanged
curl --fail --silent --show-error https://echoarchives.net/api/health
systemctl show "$SERVICE" -p User -p Group -p MainPID -p PrivateNetwork -p PrivateIPC \
  -p NRestarts -p MemoryCurrent -p MemoryPeak
systemctl show "$PRODUCTION" -p ActiveState -p MainPID
printf 'Preserved import-staging pointer: %s\n' "$ARCHIVE/import-staging.before"
```

---

### Completed: redeploy with the corrected isolation-probe sandbox

The owner ran this block on 2026-12-05 at 00:33 CET. Release `f7824dd9f3eaabbd8447830dc734056498ec52e6` deployed, reached health in 2,536 ms, and passed all 276 staging smoke checks. The corrected probe also passed effective configuration, production filesystem fences, state-directory create/remove, loopback-only interfaces, process invisibility, production-port blocking, and external connectivity checks. It stopped only because the IPv6 route parser classified a loopback route as an egress default route. Do not repeat this block. The following section corrects that parser.

After this fix merges to `origin/main`, this block updates the clean operation worktree, confirms the exact running staging and production release pointers, and deploys the merged commit to staging. It does not rerun the installer or alter the archived runtime path, database, production, or networking.

```bash
set -Eeuo pipefail
trap 'status=$?; printf "STOPPED: exit=%s line=%s command=%s\n" "$status" "$LINENO" "$BASH_COMMAND" >&2' ERR
REPO=/tmp/echo-archives-runtime-importfix-20261204
EXPECTED_STAGE=7f8388745b85c2b06d94cf58499a1d258fa4f077
EXPECTED_PRODUCTION=092faa604982ffd229fe0686157c4d275818e303
SERVICE=echo-archives-staging.service
PRODUCTION=echo-archives.service
PRODUCTION_PID_BEFORE="$(systemctl show "$PRODUCTION" -p MainPID --value)"

assert_production_unchanged() {
  if [[ "$(systemctl show "$PRODUCTION" -p ActiveState --value)" == active &&
        "$(systemctl show "$PRODUCTION" -p MainPID --value)" == "$PRODUCTION_PID_BEFORE" ]] &&
      curl --fail --silent --show-error https://echoarchives.net/api/health >/dev/null; then
    return 0
  fi
  sudo systemctl stop "$SERVICE" || true
  printf 'Production state changed during staging work; staging was stopped for investigation.\n' >&2
  return 1
}

sudo -v
test -x "$REPO/deploy/echo"
test -z "$(git -C "$REPO" status --porcelain)"
git -C "$REPO" fetch origin main
git -C "$REPO" switch --detach origin/main
test -z "$(git -C "$REPO" status --porcelain)"
FIX_SHA="$(git -C "$REPO" rev-parse HEAD)"
git -C "$REPO" show "$FIX_SHA:deploy/verify-staging-isolation.js" | grep -q '/proc/self/net/route'
git -C "$REPO" show "$FIX_SHA:deploy/release-common.sh" | grep -q -- '--property=ReadWritePaths=/var/lib/echo-archives-staging'
test "$(systemctl show "$PRODUCTION" -p ActiveState --value)" = active
[[ "$PRODUCTION_PID_BEFORE" =~ ^[1-9][0-9]*$ ]]
test "$(readlink -f -- /srv/echo-archives/current)" = "/srv/echo-archives/releases/$EXPECTED_PRODUCTION"
test "$(systemctl show "$SERVICE" -p ActiveState --value)" = active
test "$(systemctl show "$SERVICE" -p User --value)" = echo-archives-staging
test "$(systemctl show "$SERVICE" -p Group --value)" = echo-archives-staging
test "$(systemctl show "$SERVICE" -p PrivateNetwork --value)" = yes
test "$(systemctl show "$SERVICE" -p PrivateIPC --value)" = yes
test "$(readlink -f -- /srv/echo-archives/staging)" = "/srv/echo-archives/releases/$EXPECTED_STAGE"
test "$(readlink -f -- /srv/echo-archives/runtime/staging/current)" = "/srv/echo-archives/runtime/staging/$EXPECTED_STAGE"
test -d /srv/echo-archives/runtime/staging/current/import-staging
test ! -L /srv/echo-archives/runtime/staging/current/import-staging
sudo test -f /var/lib/echo-archives-staging/community.sqlite
DB_BYTES_BEFORE="$(sudo stat -c '%s' /var/lib/echo-archives-staging/community.sqlite)"
assert_production_unchanged

if ! RUN_STAGING_SMOKE=true "$REPO/deploy/echo" staging "$FIX_SHA"; then
  assert_production_unchanged
  systemctl show "$SERVICE" -p ActiveState -p MainPID -p NRestarts
  printf 'Staging deploy failed; inspect the reported staging rollback state before continuing.\n' >&2
  exit 1
fi
assert_production_unchanged
test "$(readlink -f -- /srv/echo-archives/staging)" = "/srv/echo-archives/releases/$FIX_SHA"
test "$(readlink -f -- /srv/echo-archives/runtime/staging/current)" = "/srv/echo-archives/runtime/staging/$FIX_SHA"
"$REPO/deploy/echo" verify-staging-isolation
assert_production_unchanged
"$REPO/deploy/echo" smoke --crawl
assert_production_unchanged
sudo -u echo-archives-staging /usr/bin/node "$REPO/tools/check-staging-database.js"
DB_BYTES_AFTER="$(sudo stat -c '%s' /var/lib/echo-archives-staging/community.sqlite)"
printf 'staging_database_bytes_before=%s after=%s release=%s\n' "$DB_BYTES_BEFORE" "$DB_BYTES_AFTER" "$FIX_SHA"
systemctl show "$SERVICE" -p ActiveState -p MainPID -p NRestarts -p MemoryCurrent -p MemoryPeak
systemctl show "$PRODUCTION" -p ActiveState -p MainPID
assert_production_unchanged
curl --fail --silent --show-error https://echoarchives.net/api/health
```

A successful deployment will select the merged release in staging and leave
production on its existing release and PID. If the isolation verifier still
fails, preserve the active staging release and return its complete redacted
output; do not roll it back or rerun installation until the specific check is
reviewed.

---

### Completed: IPv6 isolation fix deployed to host staging

The owner deployed release `24518785408f029ae4aa5790c29ba3394970ee1d` to host staging. The effective-identity isolation verifier and full crawl smoke returned successfully. Startup-to-health was 2,559 ms. The owner later ran the resume verifier: the live staging database passed read-only checks at 1,376,256 bytes, mode `0640`, correct staging UID/GID, no world access, SQLite integrity `ok`, zero foreign-key violations, seven community profiles, and 752 podcasts. The run stopped when `journalctl --since` rejected systemd's display-form `ActiveEnterTimestamp`. A separate read-only query normalized that timestamp and found the recorded migration-lock duration of 5 ms. Staging remains active with zero restarts; production remains active on its existing release and its public health check passes. Neither run deployed, restarted, chmodded, or wrote staging or production.

### Resume verification for the already-deployed staging release

Run this short block after the timestamp-parsing fix is merged. It updates the clean operation worktree, then runs the read-only verifier against the existing staging release. It does not deploy, restart, chmod, or write staging. The verifier checks the expected staging and production release pointers, service identities and isolation properties, SQLite integrity/foreign keys/required table counts under the staging service identity, the existing migration-lock metric, memory and restarts, and production health/PID preservation.

```bash
set -Eeuo pipefail
REPO=/tmp/echo-archives-runtime-importfix-20261204
test -z "$(git -C "$REPO" status --porcelain)"
git -C "$REPO" fetch origin main
git -C "$REPO" switch --detach origin/main
test -z "$(git -C "$REPO" status --porcelain)"
EXPECTED_STAGING_SHA=24518785408f029ae4aa5790c29ba3394970ee1d bash "$REPO/deploy/verify-ironclad-staging-resume.sh"
```

---

### Original installation procedure (completed; reference only)

At initial installation, the host evidence did not establish the provenance
of the staging database or mutable runtime overlay. The owner has since run
the fresh-state installation described here. The installer took an
integrity-checked SQLite backup, then moved the entire
staging state directory (including the original database and any WAL/SHM/
journal sidecars) and the entire staging runtime directory (including every
snapshot and mutable overlay) into its protected installer backup. It creates
fresh state and runtime roots owned by their respective service/deployment
accounts. The selected release builds fresh runtime content from its own
source catalogue (752 shows); old staging state is not carried into the
candidate runtime or readable by the staging service. The archived state
remains available for recovery.

This operation takes the shared deployment lock and stops only staging after
preflight checks. Both source directories and the backup directory must share
the same mount; the installer also requires no-copy directory renames so a
bind-mount boundary cannot fall back to copy/delete. The installer creates a
dedicated staging identity with fresh random local secrets, fences production
paths, enables a private network namespace, and checks that production's PID
and active state did not change. The empty-database startup is a clean-install
baseline; OL-07 remains open until the real local and Restic restore drills
exercise the exact release against verified backup data.

The installed staging environment remains mode `0600` and owned by the release
deployment account so the unprivileged release builder can read it; the
installer verifies that access using the deployment identity. If installation
fails after stopping staging, it preserves any incomplete fresh roots in the
protected backup, restores the prior state/runtime/environment/unit, reloads
systemd, and attempts to start staging only if it was active before. Continue
only after the installer reports success; if automatic rollback is incomplete,
stop and inspect the protected backup before any retry.

The original installation commands and runtime path repair are complete; do
not rerun them as part of this recovery. The corrected retry block above
resumes the existing staging state after its automatic rollback.

The staging deployment command builds, starts, and smoke-tests only staging.
Do not run `deploy`, `promote`, or a production rollback command. Confirm
production remains active on its previous release and public health still
returns HTTP 200:

```bash
systemctl is-active echo-archives.service
curl --fail --silent --show-error https://echoarchives.net/api/health
systemctl show echo-archives-staging.service \
  -p User -p Group -p MainPID -p PrivateNetwork -p NRestarts \
  -p MemoryCurrent -p MemoryPeak
```

The isolation probe runs under the staging service identity in its joined
network namespace. It checks effective environment values without printing
secrets; denies production database, runtime, env, and backup paths; confirms
the production process is invisible; restricts `socket(2)` address families
to IPv4/IPv6 (disabling ordinary AF_UNIX socket creation); requires a
loopback-only network namespace; and probes host production listeners, public
production, and external connectivity. The service defines no socket
activation. Keep the normal host network, SSH, Tailnet, and production service
settings untouched.

Record `startup_migrations_complete`'s redacted `migrationLockDurationMs`, the
deployment's `startup-to-health duration_ms`, staging `MemoryCurrent` and
`MemoryPeak`, database file size before and after deployment, `NRestarts`, and
the post-start `PRAGMA integrity_check` / foreign-key result. Restart staging
once and repeat health, isolation, smoke, and database checks. Then rehearse
staging-only rollback to the prior candidate and redeploy the fixed release.
The successful retry block prints the deployed SHA; the prior candidate is
`57686e860890112cd3daa8561215456a5671684b`. Rehearse rollback and redeploy
with the exact tested staging SHA printed by that block:

```bash
REPO=/tmp/echo-archives-runtime-importfix-20261204
PREVIOUS_STAGING_SHA=57686e860890112cd3daa8561215456a5671684b
FIX_SHA="$(git -C "$REPO" rev-parse HEAD)"
"$REPO/deploy/echo" staging-rollback "$PREVIOUS_STAGING_SHA"
"$REPO/deploy/echo" staging "$FIX_SHA"
"$REPO/deploy/echo" smoke --crawl
```

`staging-rollback` requires an existing release SHA and never calls production
rollback or promotion. It restores the prior staging release automatically if
the selected rollback release fails readiness or smoke checks.

Catalogue boundary: production has 760 shows and source has 752. Do not copy
production database or catalogue data into staging. The isolated fixture check
in the candidate verifies that the eight production-only shows, relationships,
and artwork survive the runtime overlay migration. On host staging, verify its
sanitized catalog count and overlay state; fail if deployment would replace a
production runtime overlay or silently discard production-only content. Never
point staging at production paths.

## 4. Run both real restore drills

This guarded block revalidates redacted effective production and staging
configuration, creates one fresh online production backup, inventories the
tagged offsite snapshots, runs both isolated application restore drills, and
executes transaction recovery against a consistent copy of the staging
database. Restore tools use the exact host-staged application release. The
block stops before recovery work if the approved disk ceiling, service state,
release pointers, safety-critical configuration, or public production health
check has changed. Approved privacy-policy gaps are recorded in the output and
do not block isolated recovery evidence. The active production release may
predate the 90-day importer-copy control; in that case, the report must show
the policy as unavailable, and production remains a no-go until a separately
authorized release implements it. The isolated legacy staging unit may also
lack an explicit importer-copy environment setting; that is recorded as a
staging policy gap when its import worker, discovery, and retention scheduler
are disabled. An explicitly enabled staging importer-copy control still stops
the drill. Existing backups and Restic snapshots are preserved. The selected
offsite row is the newest snapshot whose host, database, and archive-stat file
checks all pass; the inventory helper emits no paths, hostnames, or secrets.
The production and staging config reports include service/release identity and
redacted settings only, never secret values. The transaction drill kills a writer only
inside a temporary SQLite backup of staging; it does not restart the live
staging service.

```bash
(
set -Eeuo pipefail
trap 'status=$?; printf "STOPPED: exit=%s line=%s command=%s\n" "$status" "$LINENO" "$BASH_COMMAND" >&2' ERR

REPO=/tmp/echo-archives-runtime-importfix-20261204
PRODUCTION_SHA=092faa604982ffd229fe0686157c4d275818e303
STAGING_SHA=24518785408f029ae4aa5790c29ba3394970ee1d
PRODUCTION=echo-archives.service
STAGING=echo-archives-staging.service
MONITOR=echo-archives-local-monitor.service
RESTORE_RELEASE="/srv/echo-archives/releases/$STAGING_SHA"
PRODUCTION_PID="$(systemctl show "$PRODUCTION" -p MainPID --value)"
STAGING_PID="$(systemctl show "$STAGING" -p MainPID --value)"

test -z "$(git -C "$REPO" status --porcelain)"
git -C "$REPO" fetch origin main
git -C "$REPO" checkout --detach origin/main
test -z "$(git -C "$REPO" status --porcelain)"
test "$(readlink -f -- /srv/echo-archives/current)" = "/srv/echo-archives/releases/$PRODUCTION_SHA"
test "$(readlink -f -- /srv/echo-archives/staging)" = "$RESTORE_RELEASE"
test "$(systemctl show "$PRODUCTION" -p ActiveState --value)" = active
test "$(systemctl show "$STAGING" -p ActiveState --value)" = active
test "$(systemctl show "$MONITOR" -p Result --value)" = success
test "$(systemctl show "$MONITOR" -p ExecMainStatus --value)" = 0
[[ "$PRODUCTION_PID" =~ ^[1-9][0-9]*$ && "$STAGING_PID" =~ ^[1-9][0-9]*$ ]]

assert_host_unchanged() {
  test "$(systemctl show "$PRODUCTION" -p ActiveState --value)" = active
  test "$(systemctl show "$PRODUCTION" -p MainPID --value)" = "$PRODUCTION_PID"
  test "$(readlink -f -- /srv/echo-archives/current)" = "/srv/echo-archives/releases/$PRODUCTION_SHA"
  test "$(systemctl show "$STAGING" -p ActiveState --value)" = active
  test "$(systemctl show "$STAGING" -p MainPID --value)" = "$STAGING_PID"
  test "$(readlink -f -- /srv/echo-archives/staging)" = "$RESTORE_RELEASE"
  test "$(systemctl show "$MONITOR" -p Result --value)" = success
  test "$(systemctl show "$MONITOR" -p ExecMainStatus --value)" = 0
  curl --fail --silent --show-error https://echoarchives.net/api/health >/dev/null
  local usage available
  usage="$(df -P / | awk 'NR == 2 { gsub(/%/, "", $5); print $5 }')"
  available="$(df -B1 / | awk 'NR == 2 { print $4 }')"
  (( usage <= 80 && available >= 10737418240 ))
}

assert_host_unchanged
PRODUCTION_CONFIG_REPORT="$(sudo /usr/bin/node "$REPO/deploy/effective-config-report.js" production)"
STAGING_CONFIG_REPORT="$(sudo /usr/bin/node "$REPO/deploy/effective-config-report.js" staging)"
printf 'effective_production_config=%s\n' "$PRODUCTION_CONFIG_REPORT"
printf 'effective_staging_config=%s\n' "$STAGING_CONFIG_REPORT"
/usr/bin/node - "$PRODUCTION_CONFIG_REPORT" "$STAGING_CONFIG_REPORT" "$PRODUCTION_SHA" "$STAGING_SHA" <<'NODE'
const production = JSON.parse(process.argv[2]);
const staging = JSON.parse(process.argv[3]);
const productionSha = process.argv[4];
const stagingSha = process.argv[5];
if (
  production.service !== "echo-archives.service" ||
  production.environment !== "production" ||
  production.releaseCommit !== productionSha ||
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
const stagingIntegrations = staging.integrations || {};
if (
  staging.service !== "echo-archives-staging.service" ||
  staging.environment !== "staging" ||
  staging.releaseCommit !== stagingSha ||
  staging.configurationValid !== true ||
  staging.analytics?.publicCollectionEnabled !== false ||
  staging.analytics?.popularityEventEligibilityEnabled !== false ||
  (staging.privacy?.importerCopyRetentionPolicyAvailable === true &&
    staging.privacy?.importerCopyRetentionEnabled !== false) ||
  staging.community?.turnstileEnabled !== false ||
  stagingIntegrations.archivistEnabled !== false ||
  stagingIntegrations.discordWebhookConfigured !== false ||
  stagingIntegrations.podcastIndexCredentialsConfigured !== false ||
  stagingIntegrations.importWorkerEnabled !== false ||
  stagingIntegrations.importDiscoveryEnabled !== false ||
  stagingIntegrations.dataRetentionSchedulerEnabled !== false
) {
  console.error("STOPPED: staging service identity or isolation configuration changed.");
  process.exit(1);
}
const productionPolicyGaps = [];
if (
  production.privacy?.importerCopyRetentionPolicyAvailable !== true ||
  production.privacy?.importerCopyRetentionEnabled !== true ||
  production.privacy?.importerCopyRetentionDaysAfterExplicitClosure !== 90
) productionPolicyGaps.push("production_importer_copy_retention_policy_unavailable_or_disabled");
if (production.integrations?.dataRetentionCleanupControlAvailable !== true) {
  productionPolicyGaps.push("production_retention_cleanup_control_unavailable_on_active_release");
}
if (
  production.analytics?.libraryAnalyticsControlAvailable !== true ||
  production.analytics?.libraryClientAnalyticsEnabled !== false ||
  production.analytics?.libraryEventIngestionEnabled !== false
) productionPolicyGaps.push("production_library_analytics_not_effectively_disabled");
const stagingPolicyGaps = [];
if (staging.privacy?.importerCopyRetentionPolicyAvailable !== true) {
  stagingPolicyGaps.push("staging_importer_copy_retention_policy_unavailable_on_legacy_unit");
}
if (
  staging.analytics?.libraryAnalyticsControlAvailable !== true ||
  staging.analytics?.libraryEventIngestionEnabled !== false
) stagingPolicyGaps.push("staging_library_analytics_server_gate_unavailable");
console.log("effective_config_review=" + JSON.stringify({
  result: productionPolicyGaps.length === 0 && stagingPolicyGaps.length === 0
    ? "passed"
    : "open_policy_gaps",
  productionPolicyGaps,
  stagingPolicyGaps,
}));
NODE
assert_host_unchanged
test -r "$RESTORE_RELEASE/tools/check-database-backup.js"
test -x "$RESTORE_RELEASE/deploy/verify-echo-archives-local-restore.sh"
test -x "$RESTORE_RELEASE/deploy/verify-echo-archives-offsite-restore.sh"
if systemctl is-active --quiet echo-archives-backup.service ||
  systemctl is-active --quiet echo-archives-offsite-backup.service; then
  printf 'STOPPED: a scheduled backup service is active; retry after it completes.\n' >&2
  exit 1
fi
sudo -v

BACKUP="/var/backups/echo-archives/echo-predeploy-$(date -u +%Y%m%dT%H%M%SZ).sqlite"
test ! -e "$BACKUP"
sudo -u echo-archives /usr/bin/node /srv/echo-archives/current/tools/backup-database.js \
  --source /var/lib/echo-archives/community.sqlite --destination "$BACKUP"
BACKUP_REPORT="$(sudo /usr/bin/node /srv/echo-archives/current/tools/check-database-backup.js \
  --file "$BACKUP" --max-age-hours 2)"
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

if OFFSITE_INVENTORY="$(sudo "$REPO/deploy/inspect-echo-archives-offsite-snapshots.sh" "$STAGING_SHA")"; then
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
  (( SNAPSHOT_EPOCH <= NOW_EPOCH ))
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
sudo "$REPO/deploy/verify-ironclad-staging-transaction-recovery.sh" "$STAGING_SHA"
assert_host_unchanged
systemctl show "$STAGING" -p MainPID -p NRestarts -p MemoryCurrent -p MemoryPeak
if [[ "$OFFSITE_RESULT" != passed ]]; then
  printf 'recovery_drills=partial local_restore=passed transaction_recovery=passed offsite_restore=%s production_pid=%s staging_pid=%s\n' \
    "$OFFSITE_RESULT" "$PRODUCTION_PID" "$STAGING_PID" >&2
  exit 1
fi
printf 'recovery_drills=passed production_pid=%s staging_pid=%s\n' "$PRODUCTION_PID" "$STAGING_PID"
)
```

Each drill restores only to a private temporary directory, validates SQLite
integrity, foreign keys, schema, and record counts, starts the selected release
against the restored copy with analytics, retention, integrations, and
background work disabled, checks health and representative rendered catalog
content, records startup/migration/DB growth plus monotonic
`restore_drill_duration_ms` from restore verification through application
acceptance, and removes only its own temporary tree. This end-to-end duration
is a conservative measured upper bound for RTO. The local tool checks the original backup's freshness
before copying and preserves the source timestamp. Neither drill touches
production data or activates cleanup.

Record the redacted configuration reports, observed backup age as RPO evidence,
and elapsed restore plus startup time as measured RTO evidence. The staging
transaction result reports SIGKILL recovery, stable counts, integrity,
database size before/after, two idempotent application-database opens, and
their migration-lock durations. The final systemd read reports staging
current/peak memory and restart count.
Report freshness gaps or any failed check as open; do not infer offsite success
from the latest backup job alone. If Restic inventory or restore is unavailable
or fails, the batch records that offsite gap, still runs the independent staging
transaction drill, prints `recovery_drills=partial`, and returns nonzero.

## 5. Install and verify the Library analytics gate on host staging

Run after Section 4 completes its local restore and staging transaction drills.
If its only remaining gap is `offsite_restore=not-run` or `offsite_restore=failed`,
record that blocker and continue with this independent staging-only rehearsal.
Do not continue if the local restore, staging transaction, service, production
health, or disk guards fail. The rehearsal deploys the merged candidate,
confirms the effective configuration
and rendered browser flags, runs isolation plus API/browser/MCP/crawl checks,
checks the database and migration metrics, rolls staging back to the known
previous release, and redeploys the candidate. It will stop if production PID,
release pointer, health, disk monitor, or disk headroom changes. Production
checks are read-only; all deployment, restart, migration, database tests, and
namespace probes target staging.

```bash
(
set -Eeuo pipefail
REPO=/tmp/echo-archives-runtime-importfix-20261204
test -z "$(git -C "$REPO" status --porcelain)"
test "$(git -C "$REPO" rev-parse HEAD)" = "$(git -C "$REPO" rev-parse origin/main)"
bash -n "$REPO/deploy/verify-ironclad-staging-library-gate.sh"
bash "$REPO/deploy/verify-ironclad-staging-library-gate.sh"
)
```

The report contains only effective non-secret settings, synthetic smoke results,
release and PID identifiers, migration timing, database size, and memory use.
Keep production on its existing release; its missing importer-copy control and
Library-event gate remain separate blockers requiring explicit deployment
authorization.

## Stop conditions

- If disk exceeds 80% or free space falls below 10 GiB, do not start a
  disk-growing backup or staging operation until reviewed headroom is available.
  The 75% warning is advisory; it does not block this mission's controlled
  verification work.
- If the cleanup preview includes protected or unique data, do not apply it.
- If production health or PID changes during any staging operation, stop and
  investigate without restarting production.
- If isolation probes reach any production service, database, secret, public
  endpoint, or external integration, stop staging acceptance.
- Do not activate historical Library aggregate cleanup; preserve existing
  analytics, importer-copy, and listener-intake retention settings.
- Never promote the candidate. Production deployment requires separate
  explicit authorization after all gates close.

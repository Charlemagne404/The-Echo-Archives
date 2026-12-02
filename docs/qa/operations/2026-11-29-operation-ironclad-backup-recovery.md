# Operation Ironclad — Echo Backup Recovery

**Date:** 2026-11-29  
**Scope:** Repository implementation and isolated validation only. No
privileged commands, production data, live systemd state, Pi repository,
off-site snapshot, or retention policy was changed.

## Executive summary

The prior off-site sequence could expire remote snapshots and local SQLite
backups before checking that the Restic repository was healthy. The former
privileged setup path also bundled recovery, retention, and timer activation.
That setup is now install-only; the broader launch-maintenance apply entry
point fails closed pending this separate recovery sequence.

The new workflow verifies the configured repository, uploads the staged
inventory, requires a valid backup summary and exact snapshot metadata, checks
Restic, restores representative files into a private temporary directory,
validates the SQLite database and publication JSON, and only then considers
retention. No-prune is the default. Retention requires an exact separate
root-owned drop-in; inherited environment values alone cannot authorize it.
The install-only setup refuses to proceed if the drop-in is already present.
Timer activation remains a separate owner decision.

Implementation and isolated checks are complete. The first live backup,
restore drill, retention decision, and timer activation remain for the owner.
The actual Pi repository was not used by tests.

## What was wrong

- Previous order: Restic backup, remote forget/prune, repository check, then
  local backup pruning. A failed integrity check could occur after recovery
  points had already been deleted.
- Previous setup path combined restore/recovery, retention, and scheduling
  changes into one privileged action.
- A successful backup command did not prove that representative data could be
  restored and checked.
- Backup and restore verification did not share a host-local concurrency lock.
- The success marker needed to be held until repository, snapshot, and restore
  checks had succeeded.
- A stale environment value must not silently authorize retention on the first
  recovery run.

## Implemented behavior

### Backup and verification order

1. Validate repository identity, protected password-file metadata, required
   commands, local backup freshness, and separate state/cache paths.
2. Confirm the initialized Restic repository is reachable with
   restic cat config; never initialize it as part of recovery.
3. Acquire the host-local flock, shared with restore verification.
4. Stage the newest completed SQLite backup and selected writable
   publication/configuration paths into a root-only recovery inventory.
   Validate and byte-compare the staged database.
5. Run restic backup --json; require a full snapshot ID and expected processed
   file and byte counts.
6. Run restic check --quiet; then require the new ID, host, tag, and single
   recovery-root path to match this invocation.
7. Restore only the selected .sqlite file and
   publication/data/archive-stats.json under a fresh mode-0700 directory.
   Restic verifies restored bytes. The SQLite checker requires integrity
   ok, zero foreign-key violations, and a non-empty podcast count. The JSON
   file must parse as an object.
8. Remove only the workflow's staged inventory and its own restore-test
   directory.
9. In default mode, skip both remote Restic retention and local backup
   pruning. Only the exact root-owned retention drop-in authorizes both.
10. Atomically publish the success marker after all required operations pass.

A failure in preflight, backup, repository check, snapshot check, restore
verification, or staged-inventory cleanup exits before retention and leaves
the previous marker unchanged. Restic stderr is not copied to routine logs.

### Selected-file restore verification

The restore helper requires a full 64-character snapshot ID, checks its
tagged metadata, shares the backup lock, and restores only the selected
SQLite database and archive-stats.json. It never targets production paths.
It reports the snapshot ID, relative paths, SQLite integrity and foreign-key
results, and JSON result. Cleanup is restricted to its own
restore-verify.* directory under /var/lib/echo-archives-monitoring.

This is a representative file-recovery check, not a whole-host restoration
rehearsal. A full-host rebuild and recovery exercise remains necessary.

### Retention authorization

The reviewed policy is preserved:

- Restic: 7 daily, 5 weekly, 12 monthly, 2 yearly, grouped by host and the
  echo-archives tag.
- Local SQLite backups: 30 days, keeping at least 7 copies.

The retention file is not installed by setup. Setup refuses to install when
the exact retention drop-in already exists. At runtime, retention is accepted
only when that path is a regular non-symlink, root-owned mode-0644 file with
the exact reviewed four-line contents. An environment-file value alone cannot
enable prune; a value of 1 without the drop-in is logged and forced to
no-prune. Invalid values fail closed.

After the owner explicitly installs the reviewed drop-in, a successful run
performs remote retention and then local pruning, but only after upload,
integrity, snapshot, and restore verification. Expired snapshots are
irrecoverable from that repository, so approval is required.

## Installed-state evidence and limits

- A read-only byte comparison of
  /etc/systemd/system/echo-archives-offsite-backup.service with the checked-in
  unit returned equality during this task.
- The installed backup script and secret-bearing Restic environment were not
  readable in this session. Their installed contents and drift remain
  unverified. Install-only saves prior files and hashes before replacing them.
- The Pi, its repository contents, snapshot inventory, credentials, repository
  lock state, off-site backup, real restore, prune, and timer were not accessed
  or changed.
- Baseline facts are from the request, not new measurements: local backup last
  verified 2026-11-28; local timer enabled; off-site timer disabled; success
  marker dated 2026-08-31; intended destination
  echo-backup-pi:/home/echo-backup/echo-archives-restic.
- No sudo or privilege escalation was used. Nothing under /etc or /usr/local,
  live systemd, production data, the Pi, or the Restic repository was modified.

## Files changed for this recovery

- deploy/echo-archives-offsite-backup.sh — no-prune default, authorization
  gate, preflight, lock, staging, and workflow handoff.
- deploy/offsite-backup-workflow.js — backup/check/snapshot/restore/retention
  sequence, selected-file validation, atomic marker, and cleanup.
- deploy/verify-echo-archives-offsite-restore.sh — root-only restore command.
- deploy/echo-archives-offsite-backup-retention.conf — separate later opt-in.
- deploy/complete-pi-backup-setup.sh — install-only setup with protected
  before-copies, manifest, checksums, validation, and disabled-timer checks.
- deploy/rollback-pi-backup-install.sh — guarded rollback of installed files.
- deploy/bootstrap-echo-archives.sh — includes the helper and restore tool.
- deploy/complete-launch-maintenance.sh and
  deploy/COMPLETE_LAUNCH_MAINTENANCE.md — disable bundled apply while this
  recovery is performed independently.
- deploy/OFF_HOST_BACKUP_PLAN.md, deploy/DISASTER_RECOVERY.md,
  deploy/MONITORING_PLAN.md, and docs/OPERATIONS.md — updated recovery and
  scheduling guidance.
- tools/test/offsite-backup-workflow.test.js,
  tools/test/complete-launch-maintenance.test.js,
  tools/test/better-stack-monitoring.test.js, and
  tools/test/operations.test.js — focused assertions for workflow and separate
  recovery.
- This report.

Unrelated dirty repository work was preserved.

## Validation

Focused tests passed:

~~~text
node --test tools/test/offsite-backup-workflow.test.js \
  tools/test/better-stack-monitoring.test.js \
  tools/test/complete-launch-maintenance.test.js
tests 3, pass 3, fail 0
~~~

The workflow test uses an isolated temporary local Restic repository, not the
real Pi. It covers no-prune preservation, backup/check failures, missing
destination, lock contention, restore failure, retention ordering and opt-in,
local-prune ordering, secret redaction, selected restore, marker safety, and
install-only safeguards.

Also passed:

~~~text
bash -n deploy/echo-archives-offsite-backup.sh \
  deploy/verify-echo-archives-offsite-restore.sh \
  deploy/complete-pi-backup-setup.sh \
  deploy/rollback-pi-backup-install.sh \
  deploy/complete-launch-maintenance.sh \
  deploy/bootstrap-echo-archives.sh
node --check deploy/offsite-backup-workflow.js
systemd-analyze verify deploy/echo-archives-offsite-backup.service \
  deploy/echo-archives-offsite-backup.timer
git diff --check
~~~

An attempted broader tools/test/operations.test.js run could not complete in
this sandbox: its database-check child returned empty output and a loopback
listener fixture failed with EPERM, followed by EPIPE. This is an environment
limitation; that suite is not claimed as passing.

## Owner commands, in order

Run each stage separately. Keep the off-site timer disabled through install,
the first no-prune run, and restore verification.

### 1. Read-only local preflight

~~~bash
cd /home/charlie/echo-archives
bash -n deploy/echo-archives-offsite-backup.sh \
  deploy/verify-echo-archives-offsite-restore.sh \
  deploy/complete-pi-backup-setup.sh \
  deploy/rollback-pi-backup-install.sh
node --check deploy/offsite-backup-workflow.js
systemd-analyze verify deploy/echo-archives-offsite-backup.service \
  deploy/echo-archives-offsite-backup.timer
git diff --check
~~~

Inspect metadata and unit state without printing credential contents:

~~~bash
sudo stat -c '%n %U:%G %a' \
  /etc/echo-archives/pi-restic.env \
  /etc/echo-archives/pi-restic-password
sudo systemctl show echo-archives-offsite-backup.service \
  -p LoadState -p ActiveState
sudo systemctl show echo-archives-offsite-backup.timer \
  -p LoadState -p ActiveState -p UnitFileState
sudo test ! -e /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf
sudo test ! -L /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf
~~~

Preconditions: both credential files are root-owned mode 0600; service and
timer inactive; timer disabled; retention drop-in absent. Setup repeats the
important checks. If a retention drop-in exists, stop and review; do not remove
it automatically.

### 2. Install tooling and unit files only

~~~bash
sudo /home/charlie/echo-archives/deploy/complete-pi-backup-setup.sh --install-only
~~~

Expected: scripts and units installed, prior versions saved beneath the exact
path printed by the command,
/var/backups/echo-archives/host-units/offsite-install-<timestamp>-<pid>/;
systemd reloaded; no backup, restore, retention, service start, or timer
activation. Record the actual printed path for rollback.

Verify installed versions and the disabled timer:

~~~bash
sudo cmp -s /home/charlie/echo-archives/deploy/echo-archives-offsite-backup.sh \
  /usr/local/lib/echo-archives/echo-archives-offsite-backup.sh
sudo cmp -s /home/charlie/echo-archives/deploy/offsite-backup-workflow.js \
  /usr/local/lib/echo-archives/offsite-backup-workflow.js
sudo cmp -s /home/charlie/echo-archives/deploy/echo-archives-offsite-backup.service \
  /etc/systemd/system/echo-archives-offsite-backup.service
sudo cmp -s /home/charlie/echo-archives/deploy/echo-archives-offsite-backup.timer \
  /etc/systemd/system/echo-archives-offsite-backup.timer
sudo test ! -e /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf
sudo systemctl show echo-archives-offsite-backup.timer \
  -p ActiveState -p UnitFileState
sudo systemd-analyze verify \
  /etc/systemd/system/echo-archives-offsite-backup.service \
  /etc/systemd/system/echo-archives-offsite-backup.timer
~~~

Expected: comparisons succeed and timer remains disabled/inactive. Any mismatch
or unexpected activation is a stop condition.

### 3. First off-site backup, with no prune

Reconfirm timer disabled/inactive and retention drop-in absent, then run only
the oneshot service:

~~~bash
sudo systemctl start echo-archives-offsite-backup.service
~~~

If it fails, leave the timer disabled and do not enable retention or edit the
marker. Inspect:

~~~bash
sudo systemctl show echo-archives-offsite-backup.service \
  -p Result -p ExecMainStatus -p ExecMainExitTimestamp
sudo journalctl -u echo-archives-offsite-backup.service \
  --since '30 minutes ago' --no-pager
sudo sed -n '1,2p' /var/lib/echo-archives-monitoring/offsite-backup-success
~~~

Expected success is Result=success, ExecMainStatus=0, a new completed_at, and a
full snapshot_id. Default mode skips remote and local retention. The marker
follows backup, repository, snapshot, and selected restore checks.

### 4. Restore verification

~~~bash
snapshot_id="$(sudo awk -F= '$1 == "snapshot_id" { print $2 }' \
  /var/lib/echo-archives-monitoring/offsite-backup-success)"
[[ "$snapshot_id" =~ ^[0-9a-f]{64}$ ]] || {
  printf 'Missing or invalid full snapshot ID; stop here.\n' >&2
  exit 1
}
sudo /usr/local/sbin/echo-archives-offsite-restore "$snapshot_id"
unset snapshot_id
~~~

Expected output identifies the snapshot and selected SQLite path, reports
integrity ok and zero foreign-key violations, and reports archive-stats.json
valid. This is not a full-host restore test. On failure keep retention and
timer disabled.

### 5. Optional later retention — owner approval required

Retention deletes remote recovery points and local backup files. Proceed only
after the no-prune run and restore drill pass and the owner accepts the policy.
Confirm service and timer inactive, timer disabled, and the target absent:

~~~bash
sudo systemctl show echo-archives-offsite-backup.service -p ActiveState
sudo systemctl show echo-archives-offsite-backup.timer \
  -p ActiveState -p UnitFileState
sudo test ! -e /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf
sudo test ! -L /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf
~~~

Only after approval, install the exact drop-in without overwriting:

~~~bash
sudo test ! -e /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf && \
  sudo test ! -L /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf && \
  sudo install -d -o root -g root -m 0755 \
    /etc/systemd/system/echo-archives-offsite-backup.service.d
sudo test ! -e /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf && \
  sudo test ! -L /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf && \
  sudo install -o root -g root -m 0644 \
    /home/charlie/echo-archives/deploy/echo-archives-offsite-backup-retention.conf \
    /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf
sudo cmp -s \
  /home/charlie/echo-archives/deploy/echo-archives-offsite-backup-retention.conf \
  /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf && \
  sudo systemd-analyze verify \
    /etc/systemd/system/echo-archives-offsite-backup.service && \
  sudo systemctl daemon-reload
~~~

Then run one manual retention-enabled backup and inspect it:

~~~bash
sudo systemctl start echo-archives-offsite-backup.service
sudo systemctl show echo-archives-offsite-backup.service \
  -p Result -p ExecMainStatus -p ExecMainExitTimestamp
sudo journalctl -u echo-archives-offsite-backup.service \
  --since '30 minutes ago' --no-pager
sudo sed -n '1,2p' /var/lib/echo-archives-monitoring/offsite-backup-success
~~~

Retention only follows successful verification. If remote pruning succeeds but
local pruning fails, the marker remains stale although remote snapshots may
already have expired; review repository state before retrying.

### 6. Restore daily scheduling separately

No-prune daily operation accumulates local backups. Decide whether to accept
that disk-growth risk or approve the policy above before scheduling:

~~~bash
sudo systemctl enable --now echo-archives-offsite-backup.timer
sudo systemctl list-timers --all echo-archives-offsite-backup.timer
sudo systemctl show echo-archives-offsite-backup.timer \
  -p ActiveState -p UnitFileState
~~~

Expected: enabled, active timer and a next daily run. This is separate from
installation, initial backup, restore verification, and retention.

## Rollback

To stop future scheduled runs, disable only the timer. Do not stop an active
backup without reviewing its journal and Restic lock:

~~~bash
sudo systemctl disable --now echo-archives-offsite-backup.timer
sudo systemctl show echo-archives-offsite-backup.timer \
  -p ActiveState -p UnitFileState
~~~

After confirming the exact retention file matches the reviewed source, disable
future retention:

~~~bash
sudo cmp -s \
  /home/charlie/echo-archives/deploy/echo-archives-offsite-backup-retention.conf \
  /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf && \
  sudo rm -- /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf && \
  sudo systemctl daemon-reload
~~~

This cannot recover snapshots or local files already pruned.

Once the service is inactive and timer disabled, restore pre-install files
using the directory actually printed during installation:

~~~bash
sudo /home/charlie/echo-archives/deploy/rollback-pi-backup-install.sh \
  /var/backups/echo-archives/host-units/offsite-install-YYYYMMDDTHHMMSSZ-PID
~~~

Replace the example path; do not use it literally. Rollback checks install-time
hashes, restores only files recorded as present, removes only files recorded
as absent, reloads systemd, and never runs backup, retention, service start, or
timer activation. It refuses changed installed files. No rollback restores
snapshots deleted by approved retention.

## Remaining decisions and limitations

- Owner approval is needed for destructive remote/local retention and for
  daily scheduling.
- If daily scheduling is enabled while retention is off, local backup storage
  grows without bound until separately managed.
- Pi reachability, repository size/health, snapshot inventory, remote lock, and
  credential usability were not tested.
- Restic password and SSH identity need a separate protected recovery copy;
  neither is recoverable from the repository they unlock.
- Selected-file verification does not prove whole-host recovery time. A
  separate isolated full-host recovery exercise is outstanding.
- The installed script/config could not be read without elevated access; only
  installed service-unit equality was established.
- The local timer and latest local backup were not rechecked in this task; they
  remain the supplied baseline, not new measurements.

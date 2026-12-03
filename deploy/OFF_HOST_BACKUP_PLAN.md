# Encrypted Off-Host Backup Plan

## Objective

Keep the verified local SQLite backup as the first recovery layer and upload a
stable recovery inventory to the existing independent Restic repository over
SFTP through Tailscale:

`echo-backup-pi:/home/echo-backup/echo-archives-restic`

Continental is on the same physical machine and is not an off-host backup.
Never initialize or replace the existing Pi repository as part of recovery.

## Canonical components

- `tools/check-database-backup.js` validates backup freshness, permissions,
  SQLite integrity, foreign keys, required tables, and counts.
- `deploy/echo-archives-offsite-backup.sh` selects the newest completed local
  SQLite backup, stages a protected recovery inventory, performs repository
  preflight and locking, then delegates Restic operations to
  `deploy/offsite-backup-workflow.js`.
- `deploy/verify-echo-archives-offsite-restore.sh` provides a separate
  isolated database and application recovery drill for a full snapshot ID and
  the exact release SHA used to open the restored database.
- `deploy/echo-archives-offsite-backup.service` and `.timer` are the systemd
  oneshot and daily schedule. Installation does not start or enable either.
- `deploy/echo-archives-offsite-backup-retention.conf` is an explicit opt-in;
  it is not installed by the install-only setup script.
- `deploy/complete-pi-backup-setup.sh --install-only` backs up installed files,
  installs the scripts and unit templates, validates them, and reloads systemd.
  It performs no backup, restore, retention, start, or timer activation.

Secrets remain outside the repository in root-protected configuration,
password, and SSH identity files. Never print them or pass credential values as
command arguments.

## Recovery inventory

Each snapshot contains the newest verified local `.sqlite` file, when-present
importer cover staging, runtime-writable publication directories and generated
catalog/status files, including entity data, the entity graph, and runtime
evidence, plus selected private runtime/system configuration. The live
database, SQLite WAL/SHM files, Restic password, and SSH private key are not
staged. A manifest records the inventory's relative paths.

## Required operation order

1. Validate root-owned credentials and required local files.
2. Confirm that the configured, initialized Restic repository is reachable.
   Never run `restic init` as recovery.
3. Acquire the host-local `flock` used by both backup and restore verification.
4. Upload the protected inventory and require a valid Restic summary.
5. Run `restic check` before any retention operation.
6. Require exact new-snapshot ID, host, tag, and source-path metadata.
7. Restore selected representative files into a fresh mode-0700 temporary
   directory under service state. Restic verifies restored bytes; the SQLite
   checker requires integrity `ok` and zero foreign-key violations; the
   publication JSON must parse. Remove only the exact temporary directory.
8. With the default mode, skip both remote and local retention. Only the exact
   root-owned, mode-0644 reviewed retention drop-in permits remote
   forget/prune and then local pruning. An environment-file value by itself is
   ignored and forces no-prune mode; an invalid value fails closed.
9. Atomically publish the success marker only after all selected steps succeed.

A failed backup, repository check, snapshot check, restore verification, or
staging cleanup exits before retention and leaves the previous success marker
unchanged. Restic stderr is suppressed from routine logs; errors report the
failed operation without echoing environment values or credentials.

## Retention policy

When importer-copy cleanup is enabled, it redacts eligible values from live
records 180 days after closure, but it does not rewrite existing SQLite or
Restic snapshots.
Those snapshots can therefore retain pre-redaction values beyond that period;
with retention disabled, they remain until separately authorized cleanup.
The current opt-in snapshot schedule also keeps yearly recovery points for up
to two years. Do not describe the 180-day rule as covering backup copies, and
do not enable pruning as a privacy fix: a backup-history policy must preserve
the required recovery guarantees while bounding retained submission copies.
This repository change does not authorize snapshot deletion, rewriting, or
production cleanup.

The existing owner-approved policy is preserved:

- 7 daily snapshots
- 5 weekly snapshots
- 12 monthly snapshots
- 2 yearly snapshots
- Local completed SQLite backups: 30 days with a minimum of 7 copies

Retention groups Restic snapshots by host and `echo-archives` tag. The policy
is disabled by default. Keep all existing recovery points during the first
no-prune backup and restore verification. After both pass and the owner
explicitly approves deletion, install the checked-in drop-in separately:

```bash
sudo install -d -o root -g root -m 0755 /etc/systemd/system/echo-archives-offsite-backup.service.d
sudo install -o root -g root -m 0644 "${ECHO_SOURCE_ROOT:-/srv/echo-archives/source}/deploy/echo-archives-offsite-backup-retention.conf" /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf
sudo systemctl daemon-reload
```

Then review and start one service run. Enabling retention does not enable the
timer. Only after that run succeeds should the timer be enabled separately.

## First installation and no-prune run

The install script requires the off-site timer to be disabled, both service
and timer inactive, and the separate retention drop-in absent. It saves prior installed copies under
`/var/backups/echo-archives/host-units/offsite-install-<timestamp>-<pid>/`.
It does not alter the Pi, credentials, repository contents, or retention state.

```bash
sudo "${ECHO_SOURCE_ROOT:-/srv/echo-archives/source}/deploy/complete-pi-backup-setup.sh" --install-only
sudo systemctl is-enabled echo-archives-offsite-backup.timer
sudo systemctl is-active echo-archives-offsite-backup.timer
sudo systemctl start echo-archives-offsite-backup.service
sudo systemctl show echo-archives-offsite-backup.service -p Result -p ExecMainStatus
sudo sed -n '1,2p' /var/lib/echo-archives-monitoring/offsite-backup-success
```

The `is-enabled` and `is-active` checks should report disabled/inactive before
starting the service. The service's default is no-prune.

## Selected-file restore verification

Use the full `snapshot_id` in the success marker or service journal and a
release SHA already installed under `/srv/echo-archives/releases/`. The helper
checks the tagged snapshot metadata, restores one `.sqlite` file and
`publication/data/archive-stats.json` to an isolated temporary directory,
checks SQLite integrity, foreign keys, schema, and record counts, then starts
the selected release against the restored copy with analytics, retention,
integrations, and background jobs disabled. It records startup, migration-lock,
and database-size measurements and removes only its own temporary directory:

```bash
sudo /srv/echo-archives/releases/FULL_40_CHARACTER_RELEASE_SHA/deploy/verify-echo-archives-offsite-restore.sh \
  FULL_64_CHARACTER_SNAPSHOT_ID FULL_40_CHARACTER_RELEASE_SHA
```

Run the matching local-backup drill with the exact selected `.sqlite` file and
same release SHA:

```bash
sudo /srv/echo-archives/releases/FULL_40_CHARACTER_RELEASE_SHA/deploy/verify-echo-archives-local-restore.sh \
  /var/backups/echo-archives/SELECTED_BACKUP.sqlite FULL_40_CHARACTER_RELEASE_SHA
```

Both drills are representative database/application recovery paths, not a
full-host restore rehearsal. The local drill verifies the original backup's
freshness before copying it and preserves its timestamp for the isolated
integrity check. Conduct full-system recovery drills separately on isolated
storage.

## Daily schedule activation

After the first no-prune backup succeeds and the selected restore verifier
passes, make an explicit owner decision about retention. If retention remains
disabled, daily runs will keep accumulating local backups; check available disk
space and decide how to manage that growth before enabling the timer. Enable the
daily timer as a separate step only after accepting that storage policy:

```bash
sudo systemctl enable --now echo-archives-offsite-backup.timer
sudo systemctl list-timers --all echo-archives-offsite-backup.timer
```

A failed first run means leave the timer disabled. Do not install retention or
prune snapshots/local backups while investigating.

## Rollback and recovery boundaries

- To stop future scheduled executions, disable and stop only the off-site timer;
  do not stop a currently running backup without reviewing its journal and
  Restic lock first.
- To disable retention, remove only
  `/etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf`,
  then run `systemctl daemon-reload`. This does not restore snapshots already
  expired by an authorized retention run.
- The installer records the previous script/unit files. Restore the exact files
  from its reported backup directory with
  `sudo deploy/rollback-pi-backup-install.sh <exact-reported-backup-directory>`.
  It verifies installed checksums, refuses files changed since install, and
  requires the service/timer inactive with the timer disabled. It then reloads
  systemd without starting a service.
- Never delete snapshots, local SQLite backups, or the previous success marker
  during rollback.
- The repository password and SSH private key cannot be recovered from the
  repository they unlock. Their separately-held recovery copy and access test
  remain an owner-controlled requirement.

## Ongoing checks

- Alert when the newest successful remote marker is older than 30 hours.
- Review service and timer results after every scheduled run.
- Perform the selected-file restore check after first setup and quarterly.
- Review storage growth and the retention policy quarterly.
- Keep logs free of cookies, authorization headers, tokens, passwords, and
  private submission content.

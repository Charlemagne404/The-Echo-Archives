# Operation Launch backup and restore assessment

**Date:** 2026-12-03. No production backup was created, moved, or restored during this operation.

## Current host evidence

The daily local backup timer was active. Its latest one-shot service run exited 0 at approximately 03:19:31; the monitor saw a 130,031,616-byte SQLite backup about 4.48 hours old, with integrity `ok` and zero foreign-key violations. The production DB file was the same approximate size. This is evidence that a recent local backup exists and passed the monitor's checks, not a restore demonstration and not a deployment-fresh backup.

The offsite timer was active. Its one-shot service last succeeded at approximately 04:05:51 with exit 0 and a root-owned success marker at that time. The retention/pruning drop-in was absent. The local monitor run failed its disk threshold before checking offsite freshness. The operator account could not inspect protected Restic inventory or the root restore helper; `sudo -n` required a password. Snapshot contents, integrity, repository availability, and end-to-end remote restore therefore remain unverified.

Do not delete backups or change retention. The local host has limited disk headroom and the root filesystem is above the monitor ceiling. No production or offsite files were modified.

## Synthetic restore drill

A disposable SQLite database from the local production-like instance (only synthetic test data) was backed up with the repository's `tools/backup-database.js` to a new temporary path. The utility created and validated a 1,376,256-byte online backup. It was copied to a separate mode-0600 restore path under a mode-0700 directory. The restored file passed `PRAGMA integrity_check` (`ok`) and `PRAGMA foreign_key_check` (0 violations). The candidate app then started against that restored database; `/api/health`, `/api/v1/stats`, and `/` all returned HTTP 200. This is an actual restore of disposable synthetic data, not a restore of production or offsite data. The temporary source, backup, and restored database are removed at closeout.

The backup utility opens the source read-only and uses SQLite's online backup API, then validates, fsyncs, and atomically publishes a new destination. That is the right consistency primitive for a live WAL database. Do not use a raw copy of only `community.sqlite` while production is live; WAL/SHM state can matter.

## Data coverage and limits

The SQLite database is independently backed up by the daily timer. Static catalogue source, runtime mutable catalogue/cover data, generated files, environment files, release artifacts, importer staging, and offsite recovery contents follow separate filesystem and Restic inventories. The release docs say production mutable data is carried forward; authored source and non-regenerable runtime changes still require recovery backup. Browser-local Library data lives in IndexedDB and cannot be reconstructed from server backups.

The actual offsite snapshot age, selected files, encrypted repository check, restore RTO, and production record-count recovery were not established because access required a privileged owner. The host's last marker is not a substitute for that evidence.

## Pre-deployment backup procedure

After the owner has cleared the current disk/monitor gate and approved deployment, create a unique production backup immediately before promotion:

```bash
sudo -u echo-archives /usr/bin/node \
  /srv/echo-archives/current/tools/backup-database.js \
  --source /var/lib/echo-archives/community.sqlite \
  --destination /var/backups/echo-archives/echo-predeploy-<UTC>.sqlite

sudo -u echo-archives /usr/bin/node \
  /srv/echo-archives/current/tools/check-database-backup.js \
  --file /var/backups/echo-archives/echo-predeploy-<UTC>.sqlite \
  --max-age-hours 2
```

Use the same exact path in both commands, confirm mode/owner and `integrity_check`, foreign-key check, required tables, and an accepted timestamp. Also record the active production SHA, DB file size, migration marker IDs, and current production show/collection counts using read-only queries. Do not print personal rows. The example `<UTC>` and freshness window must be replaced with a unique, reviewed value. The deployment fast path also creates a verified promotion backup; it does not replace the required external restore evidence.

## Restore path

The service-release rollback switches application/runtime pointers and restarts the application; it does not restore SQLite or reverse migrations. A production database restore is a separate incident action requiring explicit owner authorization and a maintenance window: preserve the current database and WAL/SHM sidecars, stop the affected service, restore an exact verified snapshot to the approved path with reviewed ownership/mode, run integrity/schema/count checks, then start and verify health. Never run this procedure as part of this launch rehearsal or over a live database.

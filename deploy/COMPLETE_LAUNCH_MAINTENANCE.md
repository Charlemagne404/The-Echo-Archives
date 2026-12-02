# Complete launch maintenance

The older `deploy/complete-launch-maintenance.sh --apply` workflow combined
many live host operations, including a Restic restore, backup, retention, and
timer activation. It is now guarded to fail before performing any of those
operations. Do not use `--apply` as an off-site backup recovery path.

`--repository-check` remains the unprivileged offline source check. `--check`
performs the host preflight and writes protected diagnostic evidence, but does
not apply production configuration. Both modes can inspect active services,
network endpoints, and package artifacts; they are outside the backup recovery
sequence.

Use the independently staged procedure in `deploy/OFF_HOST_BACKUP_PLAN.md`:

1. Install scripts and units with `complete-pi-backup-setup.sh --install-only`.
2. Review that the off-site timer remains disabled.
3. Run one default no-prune service execution.
4. Verify the selected SQLite and publication JSON files from the resulting
   snapshot.
5. Decide separately whether to enable remote and local retention.
6. Enable the daily timer only after the first backup and restore checks pass.

The setup script prints the protected pre-install backup directory and writes
an exact manifest plus checksums. `deploy/rollback-pi-backup-install.sh` restores
only those installed files, refuses files modified after installation, and
requires the service and timer to be inactive with the timer disabled. It does
not touch snapshots, local backup data, the success marker, or running Echo.

# Operation Ironclad III status report

**Current disposition: NO-GO for host-staging acceptance and production promotion.** The owner-installed disk policy and protected production configuration checks are green, and the fresh local backup is verified. Staging isolation is installed, but staging failed before application acceptance because its import-staging path was a symlink into an immutable release. The application correctly rejected it. PR #28 merged a source fix; the guarded host repair and deployment of that merged SHA remain pending. Production remains online and has not been restarted, migrated, or reconfigured.

## Release identities

- Verified starting release: `62b57b9fc1d25c2557652d8799e87fc445897308`.
- Failed host-staging candidate: `57686e860890112cd3daa8561215456a5671684b`.
- Staging runtime-path fix: PR #28 merged as `7ead603505ca3b1bd204a9adb88d6bd1ff042dde`; the repair handoff deploys this SHA only to staging.
- Production host release reported by the owner: `092faa604982ffd229fe0686157c4d275818e303`.

## Current host evidence

- The owner installed a 75% advisory and 80% one-shot monitor ceiling. The one-shot returned `Result=success`, `ExecMainStatus=0` at 79%. A read-only recheck at 09:24 UTC measured 79% use with 101,963,612,160 bytes (about 95 GiB) available. The 75% preference remains unmet; the owner authorized controlled work under the 80% ceiling and 10 GiB minimum-free safeguard.
- The authorized redacted production configuration report passed. It confirmed analytics ingestion hardening enabled, popularity eligibility disabled, raw analytics retention 400 days, and importer/listener retention of 90/180 days.
- The owner-created online backup `/var/backups/echo-archives/echo-predeploy-20261204T065030Z.sqlite` is 130,584,576 bytes, integrity OK, with zero foreign-key violations and 760 podcasts. It remains preserved. Local and Restic application restore drills are still pending.
- The owner approved preserving historical Library aggregates, keeping new Library analytics disabled, and making no scoring or data deletion changes for this release. Historical cleanup remains disabled.
- Staging uses the dedicated `echo-archives-staging` account and a hardened unit with `PrivateNetwork=yes`. It entered failed state after five restarts because `runtime/staging/<candidate>/import-staging` linked into the immutable release tree. That release target was verified empty. The first owner repair batch stopped before replacing the link; read-only recheck confirms the failed unit has `MainPID=0` and the selected symlink is unchanged. The handoff now accepts `failed` only with no main process. No staging database, archived state, or backup was deleted.
- The owner reports production remains active on `092faa604982ffd229fe0686157c4d275818e303`, PID 3859, with public health green, 760 shows, and 54 collections. No production service, database, catalogue, or configuration was changed.

## Remediation status

PR #28 keeps `import-staging` as a real mutable runtime directory, rejects an existing symlink, and adds a regression test. Its focused local suite passed **42/42**, and the required hosted Verify run passed after retrying an unrelated browser timing failure. The guarded operator block in [PRIVILEGED-OPERATOR-HANDOFF.md](./PRIVILEGED-OPERATOR-HANDOFF.md) advances the clean host worktree to `7ead6035…`, archives the old pointer, repairs only the staging runtime path, and deploys that SHA to staging. It then checks effective-identity isolation, crawl smoke, database integrity/counts, migration-lock telemetry, memory, and production PID/health. These host checks have not run yet.

Still open: staging migration/startup acceptance; empirical filesystem, process, database, credential, and network isolation; the 760-production-versus-752-source catalogue-overlay rehearsal; restart/idempotency and staging-only rollback; local and Restic restore drills with measured RPO/RTO; and final OL-01–OL-14 dispositions. Source and hosted checks do not prove host behavior.

## Owner decisions and safeguards

- Preserve existing Library aggregates, keep new Library analytics disabled, and make no scoring, migration, reclassification, or deletion change for this release.
- Preserve the distinct 90-day importer-copy and 180-day listener-intake policies; keep historical cleanup disabled.
- Do not promote production. A production deployment requires separate explicit authorization.

## Immediate next action

Run the corrected **“Repair only the failed staging import path”** block in the operator handoff from the `charlie` shell. It requires interactive `sudo`; stop and report any failed precondition. Return redacted output so the remaining staging acceptance and isolated restoration drills can proceed. The previously verified online backup is now older than the six-hour restore-drill limit, so Section 4 will require a newly verified point before the restore drill.

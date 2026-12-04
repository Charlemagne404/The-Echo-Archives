# Operation Ironclad III status report

**Current disposition: NO-GO for host-staging acceptance and production promotion.** The disk monitor is green under the owner-approved 75% advisory / 80% ceiling, and effective production configuration was validated. Staging isolation is installed, and the repaired staging service completed its first startup and most application smoke checks. MCP smoke then failed because the checker mixed legacy initialization with the `2026-07-28` stateless protocol; the deploy tool automatically rolled back to the prior staging candidate and verified rollback health. A repository fix now switches the checker to stateless discovery and per-request metadata. The fix still needs hosted checks and a host-staging retry. Production remains online and untouched by staging deployment.

## Release identities

- Verified starting release: `62b57b9fc1d25c2557652d8799e87fc445897308`.
- Failed host-staging candidate: `57686e860890112cd3daa8561215456a5671684b`.
- Staging runtime-path fix: PR #28 merged as `7ead603505ca3b1bd204a9adb88d6bd1ff042dde`. That SHA booted but its staging smoke failed on the MCP protocol mismatch; the corrected smoke is in the current PR and still needs staging verification.
- Production host release reported by the owner: `092faa604982ffd229fe0686157c4d275818e303`.

## Current host evidence

- The owner installed a 75% advisory and 80% one-shot monitor ceiling. The one-shot returned `Result=success`, `ExecMainStatus=0` at 79%. A read-only recheck at 09:24 UTC measured 79% use with 101,963,612,160 bytes (about 95 GiB) available. The 75% preference remains unmet; the owner authorized controlled work under the 80% ceiling and 10 GiB minimum-free safeguard.
- The authorized redacted production configuration report passed. It confirmed analytics ingestion hardening enabled, popularity eligibility disabled, raw analytics retention 400 days, and importer/listener retention of 90/180 days.
- The owner-created online backup `/var/backups/echo-archives/echo-predeploy-20261204T065030Z.sqlite` is 130,584,576 bytes, integrity OK, with zero foreign-key violations and 760 podcasts. It remains preserved. Local and Restic application restore drills are still pending.
- The owner approved preserving historical Library aggregates, keeping new Library analytics disabled, and making no scoring or data deletion changes for this release. Historical cleanup remains disabled.
- Staging uses the dedicated `echo-archives-staging` account and a hardened unit with `PrivateNetwork=yes`. Its original runtime symlink was archived and replaced with a real directory; the owner verified the staging write/default ACL. The first deploy continuation then stopped because the freshly installed staging DB does not exist until the app's first startup. No migration or staging application startup occurred in that attempt. The updated resume block accepts this empty DB baseline and preserves any orphan SQLite sidecars.
- The next attempt built and started `7ead603505ca3b1bd204a9adb88d6bd1ff042dde`; startup reached health in 2,523 ms. API, browser, write-safety, and origin smoke checks passed. MCP tools/list and tools/call returned HTTP 400 because the smoke used legacy initialize semantics followed by modern stateless headers. Automatic rollback restored staging candidate `57686e860890112cd3daa8561215456a5671684b` and its health passed after three attempts. The staging database and archived import path remain preserved. The next handoff block uses the corrected stateless MCP request sequence and the current clean-worktree commit SHA.
- The owner reports production remains active on `092faa604982ffd229fe0686157c4d275818e303`, PID 3859, with public health green, 760 shows, and 54 collections. No production service, database, catalogue, or configuration was changed.

## Remediation status

PR #28 keeps `import-staging` as a real mutable runtime directory, rejects an existing symlink, and adds a regression test. Its focused local suite passed **42/42**, and its required hosted Verify run passed after retrying an unrelated browser timing failure. The new MCP smoke fix is being added to the existing remediation PR; its exact SHA will be deployed only to host staging after hosted checks pass. The handoff continues with effective-identity isolation, crawl smoke, database integrity/counts, migration-lock telemetry, memory, and production PID/health checks.

Still open: staging migration/startup acceptance; empirical filesystem, process, database, credential, and network isolation; the 760-production-versus-752-source catalogue-overlay rehearsal; restart/idempotency and staging-only rollback; local and Restic restore drills with measured RPO/RTO; and final OL-01–OL-14 dispositions. Source and hosted checks do not prove host behavior.

## Owner decisions and safeguards

- Preserve existing Library aggregates, keep new Library analytics disabled, and make no scoring, migration, reclassification, or deletion change for this release.
- Preserve the distinct 90-day importer-copy and 180-day listener-intake policies; keep historical cleanup disabled.
- Do not promote production. A production deployment requires separate explicit authorization.

## Immediate next action

Run the **“Retry host staging with the corrected MCP smoke protocol”** block in the operator handoff from the `charlie` shell after the source commit is merged and present in the clean worktree. It requires interactive `sudo`; stop and report any failed precondition. Return redacted output so staging isolation and remaining acceptance can proceed. The previously verified online backup is older than the six-hour restore-drill limit, so Section 4 requires a newly verified point before restore drills.

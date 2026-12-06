# Operation Ironclad III status report

**Current disposition: NO-GO for production promotion.** The approved disk monitor is green at 79% with 95 GiB free. Dedicated, network-isolated host staging is running the exact release below; isolation, API/browser/MCP smoke, crawl, database integrity, and staging rollback/redeploy checks have passed. A synthetic host-helper overlay rehearsal retained all eight production-only catalogue fixtures over the 752-show candidate tree. Production remains online on its original release. Fresh local and offsite restore drills and transaction-recovery evidence against a consistent copy of the real staging database remain open. The active production release also lacks the approved importer-copy retention control, so production remains NO-GO. Production must not be promoted during this operation.

## Release identities

- Verified starting release: `62b57b9fc1d25c2557652d8799e87fc445897308`.
- Current host-staging release: `24518785408f029ae4aa5790c29ba3394970ee1d`.
- Production host release: `092faa604982ffd229fe0686157c4d275818e303`.

## Current host evidence

- The owner applied safe release cleanup at 20:52 CET. Five unreferenced releases and three runtime snapshots proven redundant under the publication lock were removed; runtime snapshots with unique mutable data were preserved. Root use fell from 81% to 79%, with 100,973,342,720 bytes available. The 75% advisory / 80% ceiling one-shot returned `Result=success`, `ExecMainStatus=0`.
- The owner-provided redacted production report confirmed analytics ingestion hardening enabled, popularity eligibility disabled, raw analytics retention 400 days, and listener personal-data retention 180 days. Its reported 90-day importer-copy period was hardcoded by the old report helper and is not effective-config evidence. Read-only inspection of active production release `092faa604982ffd229fe0686157c4d275818e303` confirms the importer-copy control is absent; the corrected report now emits unavailable/null for unsupported release controls. This is an open production privacy blocker.
- The owner-created online backup `/var/backups/echo-archives/echo-predeploy-20261204T065030Z.sqlite` is 130,584,576 bytes, integrity OK, with zero foreign-key violations and 760 podcasts. It remains preserved but is older than the six-hour drill window. A fresh online backup and local/Restic application restore drills remain pending.
- The owner approved preserving historical Library aggregates, keeping new Library analytics disabled, and making no scoring or data deletion changes for this release. Historical cleanup remains disabled.
- Staging runs under `echo-archives-staging` with private network and IPC. The owner verified the real mutable import directory and ACLs. The latest candidate passed the effective-identity isolation verifier, 276 smoke checks, and 1,082 crawl checks with zero errors; three warnings were bounded route-reference caps. A planned rollback to `013bf5b9703edf8617ca1d9e62e94c8a360ce449` and redeploy to the current candidate reached health in 2,566 ms and 2,544 ms. Final staging DB integrity was `ok`, foreign-key violations were zero, owner/group and mode `0640` matched expectations, and the source catalogue contained 752 shows.
- After the staging rehearsal, all eight production-only show pages still returned their exact canonical URLs. The last verified production backup contained 760 shows, and the production release/PID remained unchanged. The exact host-installed preservation helper passed a synthetic overlay rehearsal: eight extra fixture shows, their collection relationships, and artwork were copied from a 760-show prior overlay onto a 752-show candidate tree. Only a disposable `/tmp` tree was used; live staging and production runtime data were not modified.
- Production remains active on `092faa604982ffd229fe0686157c4d275818e303`, PID 3859, with public health green. Staging remains active on `24518785408f029ae4aa5790c29ba3394970ee1d`, PID 1176780. No production service, database, catalogue, or configuration was changed.
- A read-only host recheck on 2026-12-06 confirms both services remain active with zero restarts and the same release pointers/PIDs. The monitor one-shot remains `success`/0 and public production health is green. No new backup or restore drill was run; interactive sudo is still required.

## Remediation status

The remediation PR series corrected import-path repair, MCP stateless smoke, effective-identity isolation, IPv6 route classification, release-pointer checks, staging database verification, journal timestamp parsing, and the restore-handoff release-path checks. PR #37 merged as `a49532ac76737edc3c58053a60e3f504077c5f0b` after hosted Verify passed. The exact installed staging release's migration-recovery suite passed 7/7 on isolated temporary fixture databases, including failure rollback and reopening a migrated fixture. This is code-level recovery evidence, not the still-required injected failure against an isolated copy of the host staging database.

Still open: the corrected Section 4 recovery batch has not yet been rerun, so no fresh online backup or local/Restic restore drills with measured RPO/RTO are claimed; transaction-failure/restart recovery against an isolated copy of the real staging DB; effective feature-specific production Library analytics verification; and final OL-01–OL-14 dispositions. The active production release also lacks the approved importer-copy retention control. Owner policy decisions are recorded; no history cleanup or production mutation is authorized. `npm run build:catalog`, `npm run build:pages`, and `npm run test:staging-isolation` passed with a temporary dependency symlink to the installed staging backend; all 48 tests passed and the symlink was removed. The new PR head must pass hosted Verify before these changes are merged. Do not promote production.

## Owner decisions and safeguards

- Preserve existing Library aggregates, keep new Library analytics disabled, and make no scoring, migration, reclassification, or deletion change for this release.
- Preserve the distinct approved 90-day importer-copy and 180-day listener-intake policies. Current production does not implement the importer-copy setting; keep production promotion blocked. Preserve historical Library aggregates and leave new Library analytics disabled.
- Do not promote production. A production deployment requires separate explicit authorization.

## Immediate next action

After the config-report correction passes hosted Verify and merges, run the corrected guarded Section 4 batch from the clean operation worktree. It records the active production policy gaps without stopping the safe recovery work, creates a fresh online backup, executes both real restore drills, and exercises transaction recovery only on a consistent staging DB copy. Return redacted output so recovery readiness can be measured. Never promote production.

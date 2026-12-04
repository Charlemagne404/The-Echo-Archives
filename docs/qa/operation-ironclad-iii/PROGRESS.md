# Operation Ironclad III progress

**Started:** 2026-12-03
**Starting verified release:** `62b57b9fc1d25c2557652d8799e87fc445897308`
**Staging release candidate:** `57686e860890112cd3daa8561215456a5671684b` (PR #14; do not promote to production).
**Main checkpoint before this follow-up:** `dcbf1b6f0b522a68cb330941cf0dfb5332126faf` (PR #18 merged).
**Clean remediation worktree:** `/tmp/echo-archives-operation-ironclad-iii-20261203` on `codex/ironclad-runtime-prune-recovery`, fast-forwarded to the PR #18 main checkpoint. The canonical checkout remains dirty and untouched.

## 2026-12-03 — Baseline and host evidence

- Confirmed `origin/main` is exactly the user-supplied verified release. The canonical checkout remains dirty and untouched.
- Read the Operation Atlas and Operation Launch reports, including OL-01 through OL-14. See the [remediation register](./REMEDIATION-REGISTER.md).
- Production and staging health endpoints returned HTTP 200. Production runs `092faa604982ffd229fe0686157c4d275818e303` with 760 shows; staging runs `b65d6060deafb76cc72b6de87a55df9a3737166f` with 752 shows.
- Root filesystem is currently reported at 83% used, about 80 GiB available. The existing monitor service failed at its unchanged 80% ceiling.
- Production and staging both run as `echo-archives` (UID 994). The installed staging unit has `PrivateNetwork=no` and no IP filters. Staging logs show its periodic data-retention cleanup is running.
- Latest local and offsite backup jobs succeeded, but no real local or Restic restore drill has been demonstrated. Protected production configuration and Restic inventory were not readable without interactive sudo.
- Ran the deployed `./deploy/echo cleanup 8` in preview mode. It identifies old release/runtime trees while retaining current, staging, rollback, and the newest eight releases. No cleanup was applied. All September preflight snapshots remain protected recovery material.
- `sudo -n` requires a password. Privileged work is consolidated in [the operator handoff](./PRIVILEGED-OPERATOR-HANDOFF.md); independent source and local validation work continues in this worktree.
- Owner approved preserving existing historical Library aggregates for this release, leaving new Library analytics disabled, and making no scoring or deletion change. Effective production flags still require protected, redacted inspection.

## Current phase

Repository hardening is implemented and focused local tests are green. Host staging installation, service-account/network isolation, actual backup restore drills, protected configuration review, exact-release host staging, migration measurement, disk relief, and rollback rehearsal remain host-owner steps because `sudo -n` requires an interactive password.

## 2026-12-03 — Remediation implementation and local verification

- Added a staging-only retention guard, a dedicated staging account/unit installer, filesystem and private-network fences, and an effective-identity isolation probe. The host unit and account have not been installed.
- Improved release pruning to preserve inactive runtime overlays whenever mutable content is unique or cannot be proven redundant; cleanup keeps a minimum of eight releases and stale-artifact pruning is age-bounded.
- Added redacted active-release configuration reporting and local/offsite isolated database-plus-application restore drills. The local drill verifies source backup age before copying and preserves its timestamp. No actual host restore was run.
- Added migration-transaction and startup-to-health measurements, staging MCP and invalid-Origin smoke coverage, rollback/restart acceptance checks, and an explicit fixture for 760 production shows versus 752 source shows.
- Focused local results: staging/isolation and operations **38/38 passed**; migration recovery **7/7 passed**; offsite backup workflow **21/21 passed**; the responsive browser test passed independently **1/1** after timing out once in the full run.
- Final `npm run verify` completed successfully (exit 0) after the restore integrity and catalogue relationship assertions. It built the catalog and pages, passed structure/generated/release-artifact checks and deterministic generation (2,501 generated files; SHA-256 `712eb4068654bac1a0fca31226894cd3f27a2ea4b7b0c0544582c4da48cbf8a2`), passed tools **272/273** (one skip), backend **735/736** (one skip), and all required browser smoke segments. The previously load-sensitive responsive browser test passed in this run (**1/1**, 34.7 seconds).
- `git diff --check` passes. These are repository verification results only; they do not represent host acceptance.
- After that full run, final handoff review found that the existing offsite restore bootstrap invokes its runner directly while the file lacked an executable bit. Set it executable and added a regression assertion; the affected staging/operations suite passed **38/38** and offsite workflow suite passed **21/21** afterward. No application runtime code changed after the full run; hosted PR checks will validate the exact commit.
- First hosted PR verification caught one environment-dependent test setup: the release cleanup floor test called the full Linux deployment prerequisite check, but GitHub Actions provides Node through its tool cache and not `/usr/bin/node`. Production correctly keeps the fixed `/usr/bin/node` host contract. The unit test now overrides only that unrelated prerequisite so it tests the cleanup floor; `npm run test:staging-isolation` passed **38/38** and `npm run test:tools` passed **272/273** (one skip) after the correction. The updated commit is awaiting hosted recheck.
- The latest host monitor evidence remains red at 83%; the local backup last reported integrity `ok`, zero FK violations, and age 8.83 hours. No host files, services, production data/configuration, backups, or retention state were changed.
- See the consolidated [privileged operator handoff](./PRIVILEGED-OPERATOR-HANDOFF.md) for the authorized host work that still requires interactive root access.

## Current disposition

The repository remediations are merged and hosted verification passed. The operation remains **NO-GO** until the root-only host work in the [remediation register](./REMEDIATION-REGISTER.md) is executed and verified. Production remains on its pre-existing release; no deployment, restart, migration, write, configuration change, or retention cleanup occurred.

## 2026-12-03 — Hosted verification and merge

- PR [#14](https://github.com/Charlemagne404/The-Echo-Archives/pull/14) merged after hosted `Verify` and clean-checkout reproducibility passed.
- Exact remediation release SHA: `57686e860890112cd3daa8561215456a5671684b`.
- The initial hosted run caught a `/usr/bin/node` precondition in the cleanup-floor unit test; the test was narrowed to the function under test without changing the production runtime contract. The complete tools suite passed after correction and the refreshed hosted workflow passed.
- The final report and privileged handoff now reference the merged SHA. All host acceptance gates remain pending; do not promote production.

## 2026-12-03 — Safe host space recovery and pruning follow-up

- Rechecked `origin/main` at `1ba8633b83849f93c54be164420171ae0313f772`, disk usage, service identity/PIDs, current release pointers, and public production health before cleanup. Production stayed on `092faa604982ffd229fe0686157c4d275818e303` (PID 3859); staging stayed on `b65d6060deafb76cc72b6de87a55df9a3737166f` (PID 3863). Public production health returned HTTP 200.
- Applied `./deploy/echo cleanup 8 --apply` as `charlie`. The protected cleanup removed 22 inactive release directories totaling about 13.85 GiB; current, staging, rollback, and the eight-release floor were retained. No stale temporary release directories matched the cleanup pattern.
- The root-only runtime comparison could not run (`sudo -n` required a password), so every runtime snapshot was preserved. A subsequent preview from the updated cleanup candidate confirmed that the old staging and production runtime snapshots are now discovered as orphans. This exposed a retryability gap: the prior cleanup removed release code before a failed runtime comparison, leaving overlays that later runs could not find.
- PR #16 (`04a4408c790780b23e9f2e14ae8df2e6d820aafa`) compares runtime overlays before release deletion, retains release code when comparison is unavailable, and independently revisits orphan snapshots. Focused `npm run test:staging-isolation` passed **40/40**; hosted full `Verify` and clean-checkout reproducibility passed. It merged as `96a13f20a4b34e6af2575562b62ef319cc506910`.
- Re-ran the cleanup preview from the merged `origin/main`; it discovers 21 staging and 19 production orphan snapshots and preserves all because interactive root comparison is still unavailable. No additional storage was removed.
- Cleared the idle user npm download cache (about 2.5 GiB) and pip cache (1,003 cache files; about 460 MiB). Disk now reports 79% used with 96 GiB available. The enabled monitor timer then ran its one-shot service automatically at 14:57 CET; the latest run exited 0 and logged `PASS` at the unchanged threshold. Disk still needs root-only runtime cleanup to reach below 75%.
- Classified `/srv/echo-archives/preflight` (about 4.4 GiB) as protected recovery material because it includes production SQLite snapshots and manifests. Left it intact. `/tmp` is about 22 GiB and includes dirty verification trees and Atlas work; comparisons showed the Cathedral verification copies are not identical, so none were removed. Other project, browser, Codex, and mutable-data caches remain intact.
- No production configuration, database, catalogue, service state, or release pointer was modified. Host staging, real restore drills, protected config inspection, and root-only runtime cleanup remain open.
- Cross-checked four prior hardening-review findings against the merged source: the staging installer rejects extra groups and unlocked/login-capable identities; it preserves SQLite WAL/SHM sidecars while making a verified staging database copy; runtime comparison/deletion holds the catalogue snapshot journal; and the restore startup duration uses the timestamp of first successful health. These are already present in the merged source; host behavior still requires the pending staged rehearsal.

## 2026-12-03 — Read-only host recheck

- After the 15:18:50 CET monitor run, `/` remained at 79% used with 96 GiB available. The local monitor timer was active; its one-shot exited successfully and logged `PASS` without a threshold change.
- Production remained active as `echo-archives` on PID 3859 at `092faa604982ffd229fe0686157c4d275818e303`; local detailed health reported 760 records and public health was healthy. Staging remained active as `echo-archives` on PID 3863 at `b65d6060deafb76cc72b6de87a55df9a3737166f`, with 752 records, `PrivateNetwork=no`, `PrivateIPC=no`, and empty `InaccessiblePaths`; its baseline `ProtectSystem=strict` and read-only release mount remain active. The dedicated account remains absent.
- The sanitized backup monitor record now reports age 11.99 hours, integrity `ok`, and zero foreign-key violations. It is too old for the six-hour restore-drill freshness gate; no online backup was started while disk use remains above 75%.
- Local detailed health reports production Discord integration enabled and running. The rest of the effective production configuration still needs protected, redacted inspection.
- These were read-only checks. No production configuration, data, services, or release pointers changed. The owner-approved Library policy remains preserving historical aggregates, keeping new Library analytics disabled, and making no scoring or deletion change.

## 2026-12-03 — Backup verification and host recheck

- The 16:05:50 CET local monitor run passed at the unchanged threshold. Root usage remained 79% with 96 GiB available; `sudo -n` still requires an interactive password.
- The monitor's redacted local-backup result reports source age 12.77h, integrity `ok`, zero FK violations, and 760 catalogue records. It is older than the six-hour restore-drill source gate.
- The offsite backup service last completed at 04:05 CET. Its journal records a Restic repository integrity check and byte-for-byte restore verification of selected database and `publication/data/archive-stats.json` files. Retention was disabled. This is real selected-file verification, not the required isolated local/offsite application restore. The observed backup-point ages are about 12.77h local and 12h offsite; application RTO remains unmeasured.
- Production remained healthy on PID 3859 and its existing release; staging remained healthy on PID 3863 and its old shared-account release. No services or live data/configuration changed.

## 2026-12-03 — Latest storage and staging recheck

- PR #18 merged after hosted Verify and clean-checkout reproducibility passed; `origin/main` is `dcbf1b6f0b522a68cb330941cf0dfb5332126faf`.
- At 16:28 CET, `/` reported 78% used with 100 GiB available. The monitor passed at 16:28:25 with the unchanged threshold. The change from 79% to 78% occurred without an Operation Ironclad cleanup action; its cause has not been established.
- The merged cleanup dry-run at 16:28:39 identified 12 staging and 19 production orphan runtime candidates and preserved them because root-only publication-lock comparisons were unavailable. No deletion occurred. Exact candidate bytes need a fresh root inventory; the old 11.57 GiB estimate is not assumed to describe these current candidates.
- The running staging service still executes its five-minute `privacy_retention_cleanup` job. Journal summaries contain only counts: 34 profile-metadata redactions, with zero submission deletions and zero analytics event/visitor deletions. No profile contents were read. The staging dataset's provenance remains unknown, and the dedicated account/hardened unit is not installed.
- Production and staging health remain available. No services, databases, configuration, backups, retention state, release pointers, or public networking were changed.

## 2026-12-03 — Owner-run storage cleanup and opportunity review

- The owner completed Section 1 of the privileged handoff with the merged cleanup fix. Git checks, cleanup preview/apply, and apt-cache clean succeeded. The root-capable apply removed no further runtime directories because remaining candidates contain unique or unverifiable mutable data; those candidates were preserved.
- At the 17:17 CET read-only recheck, `/` remained 78% used (346 GiB used, 99 GiB available). The unchanged disk monitor returned `Result=success`, `ExecMainStatus=0`; production stayed active and public health returned `{"ok":true,"status":"ok"}`. The below-75% objective is still open.
- Apt cache is now 20 KiB. Remaining areas include 17 GiB under `/home/charlie/.cache`, 23 GiB under `/tmp`, and 2.0 GiB in journald at the configured 2 GiB cap. The cache contents serve Playwright, Midas, Codex, UV, and other projects; `/tmp` includes Atlas recovery and distinct verification/work trees. All were preserved. No additional safe cleanup candidate is established.
- The attempted recursive removal of the 1.5 GiB UV cache was rejected by terminal safety review; no UV-specific cleaner is installed, and no remaining project/Codex cache files were removed. The root cleanup task stopped before staging, as requested. Production/staging configuration and data were not changed.

## 2026-12-03 — Staging installer hardening and exact storage inventory

- PR #19 merged as `55ea890931c5b1117ca245e55a16878060d821c6` after both hosted Verify runs passed. PR #20's isolated worktree was rebased onto this main checkpoint.
- Updated fresh staging setup to archive the whole old staging database/state and runtime overlay, require a same-mount no-copy rename, take the shared release lock, and roll back old state/runtime/environment/unit on installer failure. The new staging environment remains mode `0600`, deployment-account-owned, and readable to the release builder; the installer checks that as the deployment identity. Independent review findings for state/runtime rollback ordering, bind mounts, and deployment ownership were corrected.
- Current host read-only checks show `/srv/echo-archives` and `/srv/echo-archives/runtime` owned by `charlie:charlie`; staging state and `/var/backups/echo-archives` are `echo-archives:echo-archives`. All source/destination paths resolve to filesystem mount ID 33. Coreutils `mv` is 9.4 and supports `--no-copy`. These checks support the proposed installer preflight but do not replace its root run.
- The final focused staging/isolation suite passed **40/40** after `npm run build:pages`; `bash -n deploy/install-staging-isolation.sh` and `git diff --check` passed. Generated ignored build outputs and the temporary dependency symlink were removed from the isolated worktree afterward.
- A fresh storage inventory found seven disabled Snap revision files totaling 432.2 MiB. Snap's docs say revision removal also creates a 31-day data/config snapshot, so net reclamation is unknown; `--purge` would discard that recovery copy and was not used. None were removed. The root filesystem remains 78% used; approximately 12.6 GiB additional reclamation is needed for below 75%. No additional safe candidate is established.
- Added a root-only, read-only follow-up batch to the operator handoff for Docker and system-storage size summaries because the unprivileged `du` total is about 23 GiB below `df`; it contains no cleanup command. Await its redacted size output before assessing further targets.
- The user explicitly directed stopping after the storage check. No staging, production, service, database, backup, retention, or configuration operation was run in this phase. PR #20 head `b75458d3` passed both hosted Verify runs (15m56s and 25m47s) and merged as `e295c69b`. Host acceptance still requires the user's instruction to resume, sufficient disk headroom, and root participation.


## 2026-12-03 — Post-cleanup storage opportunity review

- A fresh read-only df -B1 reports / at 78%, with 370,921,861,120 bytes used and 105,373,773,824 bytes available. Crossing below 75% requires about 13,700,134,912 bytes (12.8 GiB); reaching 70% requires about 35.0 GiB. The owner reports the unchanged 80% monitor green and production health healthy.
- Unprivileged du -x -d1 -B1 / totals 346,281,971,712 bytes and emits 171 permission/IO diagnostics, leaving 24,639,889,408 bytes (22.95 GiB) unaccounted against df. sudo -n true still requires a password. The existing handoff includes a read-only root size pass for this gap and Docker/system storage; no host cleanup was run.
- /tmp totals 24,346,890,240 bytes. Operation Atlas recovery is 1,569,460,224 bytes and remains protected. Four non-Git Cathedral verification snapshots occupy 1,060,376,576–1,064,820,736 bytes each; pairwise content manifests share 1,018,022,116–1,041,751,081 bytes of identical path/content, but the complete trees differ. Their distinct files and verification evidence are unreviewed, so no snapshot was removed. Five dirty Git verification worktrees at 4656c17f occupy 1.06–2.00 GB each and each has 147–149 tracked modifications and 46–48 untracked files; preserve their unique work.
- Additional unprivileged size detail: /srv releases are 7,550,828,544 bytes and preflight is 4,627,333,120 bytes; /srv runtime is 16,535,183,360 bytes but traversal emitted 19 permission diagnostics, so it remains partial and protected. /var is 11,838,758,912 bytes with 115 permission diagnostics; visible components include Snap 5,309,300,736 bytes, Flatpak 2,146,209,792 bytes, journald 2,650,603,520 allocated bytes, and apt metadata cache 133,246,976 bytes. /var/tmp is 65,925,120 bytes and includes a 62,418,944-byte Midas verification directory. /opt is 695,951,360 bytes and contains installed browser/application software. No system data was removed.
- The 16.2 GiB user cache includes 6.38 GB of Playwright browser data, 5.60 GB of Midas reliability data, 1.94 GB of Codex runtimes, 1.46 GB of UV archives, and a 287,576,064-byte Go build cache. Seven of eight Playwright consumer registrations resolve to installed packages; all installed browser revisions are referenced by at least one resolvable consumer. One registration is stale. The local Flatpak CLI rejects flatpak list --unused, so the 2.0 GiB installation has no verified unused-runtime candidate. uv is not installed. These caches were retained.
- A 383,939,584-byte (366 MiB) node-runtime.tar.xz installer artifact under Codex's runtime cache has a 2026-10-14 timestamp and no process command line refers to its path. It may be retrievable but is not proven disposable; no cleanup was run. The 607.9 MiB package cache contains Node binaries for multiple platforms; its active build consumers are not established. The Go build cache (287,576,064 bytes) and npm cache (310,595,584 bytes) are tool-managed candidates; together they are about 0.56 GiB and would require recompilation or network fetches.
- After making staging rollback test recording conditional on the configured smoke gate, repository verification completed: page generation succeeded; staging/isolation tests passed 40/40; offsite backup-workflow tests passed 23/23. The temporary dependency symlink was removed. These results validate source only and do not change the host boundary. Staging and production actions remain stopped.
- After measurement, removed 364,638,208 bytes of ignored page/social-card outputs generated by my own page-build verification from the isolated worktree. A fresh df afterward reports 370,921,861,120 bytes used and 105,373,773,824 available (78%); the below-75% target remains about 12.8 GiB away. No canonical checkout, Atlas recovery, host runtime, database, backup, or service was touched.

## 2026-12-03 — PR #22 merge checkpoint

- PR #22 head `0e5a19de1568a22144a01aa9373ea08e76f57e93` passed both hosted Verify runs (15m11s and 18m48s) and merged to main as `c130f3b7c0d45846a05fb0224957a46109ceb3f3`.
- The follow-up fixes add sanitized Restic required-file inventory, monotonic restore-drill duration reporting, a smoke-gated staging rollback eligibility record, and a 10-second completion window for the existing browser-history smoke after one hosted run exposed an intermittent 5-second timeout. The application candidate SHA is unchanged.
- Storage remains at 78%; the read-only root size inventory is still outstanding. No additional storage cleanup, staging operation, or production operation was performed.

## 2026-12-03 — Deleted-open storage reconciliation

- At 20:01 UTC, read-only df reported 370,865,643,520 bytes used and 105,429,991,424 available (78%). Unprivileged root du reported 346,224,214,016 bytes, leaving 24,641,429,504 bytes (22.95 GiB) unexplained. Crossing below 75% needs about 13,643,917,312 bytes (12.71 GiB).
- An unprivileged lsof +L1 aggregate at 19:57 found 20 distinct unlinked regular files on root device 259:2 with 29,493,483 apparent bytes (28.1 MiB), and 140 distinct unlinked regular files totaling 452,827,771 apparent bytes on non-root device 0:1. A repeat at 20:01 found zero unlinked regular files on root device; no descriptor was closed and no process was restarted. This is only the current user's view and does not explain the gap; apparent size can exceed allocated blocks for sparse files.
- The handoff adds a privileged aggregate for deleted-open regular files on /, deduplicated by device/inode and emitting only a count and apparent bytes. No file descriptors were closed and no process was restarted. sudo -n true still requires owner participation. No cleanup, staging, or production operation was performed.

## 2026-12-04 — Owner-approved disk policy and resumed remediation

- The owner approved an advisory disk warning above 75% and a one-shot monitor failure above 80%, and directed the operation to continue at the current 78%. This supersedes the earlier below-75% staging stop condition. The 80% ceiling, 10 GiB minimum-free check, and preservation of protected data remain in force.
- Latest read-only host check reports `/` at 78% (371,181,666,304 bytes used; 105,113,968,640 bytes available). Production and staging remain active as `echo-archives` (PIDs 3859 and 3863); public production health returns `{"ok":true,"status":"ok"}`. The local monitor timer is active; its one-shot is currently inactive after its latest completed run.
- Docker builder-cache cleanup, run by the owner after inventory review, reclaimed 565,825,536 bytes. No untagged images, remaining runtime overlays, system caches, preflight data, backup, or unique work was deleted.
- PR #25 adds a configurable warning above 75% and monitor failure above 80%; the disk check now runs before service, network, and backup checks so unrelated failures cannot hide the advisory. A local host-usage-path check at 78% logged the warning before an intentional missing-release failure. Hosted checks later passed; no live monitor script/config update is claimed.
- The operator handoff now installs only the monitor script, atomically updates only `WARN_DISK_PERCENT=75` and `MAX_DISK_PERCENT=80` in the protected environment file, and checks warning/pass behavior plus production health. Root actions still need the owner's interactive sudo session; independent repository work continues.
- A final staging boundary review found that `PrivateNetwork=true` does not constrain `AF_UNIX` sockets. The candidate now limits staging and its joined-namespace probe to `AF_INET AF_INET6` for `socket(2)`, refuses installation unless the effective systemd property matches, and configures no socket activation. Added regression coverage for the 75/80% monitor boundaries; the focused `npm run test:staging-isolation` suite passed **41/41** after generating the isolated worktree's missing site fixtures; no host service was touched.

## 2026-12-04 — PR #25 verified and current host recheck

- PR #25 merged as `125068be47bb775f1008d90cd239ecc758d2777a`. Both PR Verify runs passed (15m07s and 18m10s); the post-merge `main` Verify run passed in 18m44s. The exact application candidate remains `57686e860890112cd3daa8561215456a5671684b`.
- The owner-approved policy is an advisory above 75% and one-shot monitor failure above 80%; it replaces the previous below-75% staging stop condition. The 10 GiB minimum-free safeguard remains.
- Fresh read-only host recheck: `/` is 78% (501,864,161,280 total; 371,202,318,336 used; 105,093,316,608 available). Production remains active as `echo-archives` PID 3859 with zero restarts and public health `{"ok":true,"status":"ok"}`. Staging remains active as the shared `echo-archives` identity, PID 3863, `PrivateNetwork=no`, `PrivateIPC=no`, and AF_UNIX allowed. No systemd socket unit activates staging.
- The updated monitor script/config has not been installed. The existing timer is active; its last one-shot succeeded at 01:14 CET under the prior installed policy. `sudo -n true` still requires the owner's interactive password. No production service, database, config, or data was changed; no new cleanup was performed.
- The privileged handoff requests only the threshold-install block and Section 2's redacted production configuration report plus fresh local backup. Staging and local/offsite restore drills remain pending that output and subsequent owner-run installation.


## 2026-12-04 — PR #26 merged and storage investigation resumed

- Documentation checkpoint PR #26 merged normally as `6a0afab68eb90f821f7ad538650764dd3e0a6d73` after the PR-triggered Verify run passed. A duplicate push-triggered Verify run had one unrelated 10-second browser wait timeout in `discovery-stability.smoke.js`; its selective retry was in progress at the latest recheck. The failed duplicate did not block the merge because the required PR check for the same head was green.
- At 00:52 UTC, read-only host recheck: `/` is 79% used (501,864,161,280 bytes total; 372,161,683,456 used; 104,133,951,488 available). Production is active as PID 3859 with zero restarts and healthy public API. Staging remains PID 3863 under `echo-archives`, with `PrivateNetwork=no` and `PrivateIPC=no`. The local monitor timer is active; its latest one-shot succeeded, but recent logs contain no 75% advisory. The installed root-owned script and protected environment values remain unverified because `sudo -n true` requires an interactive password.
- The root inventory reports `/home` 248.03 GB and `/var` 33.87 GB. The user-home scan found large recovery/data trees, unique repositories, Playwright browser installs, Codex runtimes, and project dependency caches; all remain preserved. The unprivileged `/var` scan is incomplete because many protected directories are unreadable.
- Post-prune Docker summary: 2.402 GB build cache with 0 B reclaimable; 3.084 GB images with 1.859 GB reclaimable, but all six untagged images lack tags, digests, and source/revision labels; active container and volume state remains. No image, container, or volume was removed.
- Snap cache inspection found 31 hash-named files in the pasted combined inventory; 26 share inodes with installed `.snap` files. Five files totaling 1,118,724,096 apparent bytes have no same-inode installed `.snap` row. Snap's official data-location documentation describes `/var/lib/snapd/cache` as a working cache used to reuse downloads and speed refreshes. With no verified content-to-snap mapping or supported safe eviction operation, no cache file or disabled revision was removed. Journald reports 1.9 GB against its 2 GB configured cap; two files (48 MiB) are older than 60 days; no journal vacuum or retention change was performed.
- No new storage candidate with established contents and dependencies was found. The 75% threshold is advisory; the approved monitor ceiling remains 80%, with the 10 GiB minimum-free safeguard. This allows the controlled staging and backup work to proceed once the owner runs the root-only handoff. No production service, database, config, or data was changed.

# Operation Ironclad III operational evidence

This file contains dated, redacted host observations. It does not contain production secrets, personal data, raw environment values, or database contents.

## 2026-12-04 17:15 UTC — first staging boot and failed MCP smoke

| Check | Observation |
| --- | --- |
| Exact staging build | Owner output shows release `7ead603505ca3b1bd204a9adb88d6bd1ff042dde` was built from the merged runtime-path fix and selected for staging. |
| Startup | Staging reached health in 2,523 ms. The app smoke proceeded through its API, browser, write-safety, and foreign-Origin checks. |
| MCP | `initialize` returned HTTP 200; `tools/list` and the read-only overview call each returned HTTP 400. The smoke had mixed a legacy initialize exchange with the `2026-07-28` stateless protocol and omitted stateless discovery/request metadata. |
| Automatic recovery | The deploy tool restored candidate `57686e860890112cd3daa8561215456a5671684b`; rollback health passed after three attempts. The output states production was not touched. The next batch must recheck the production PID and public health. |
| Staging state | The first-start staging database, corrected runtime directory, and archived original symlink were preserved. The handoff stopped before database integrity/count, migration-lock, memory, or namespace-isolation reporting. |
| Remediation | `deploy/staging-smoke.js` now uses `server/discover`, per-request protocol/client metadata, and the stateless method/name headers. A staging-only retry block expects the rollback candidate and existing DB, and selects the exact current clean-worktree commit. Host verification is pending. |
| Local verification | `npm run test:staging-isolation`: 38 passed, 4 failed because local backend dependencies (`better-sqlite3`, `express`) are absent. No dependency installation was run in this worktree. |

## 2026-12-03 baseline

| Check | Observation |
| --- | --- |
| Source | `origin/main` and clean remediation worktree are `62b57b9fc1d25c2557652d8799e87fc445897308`. |
| Canonical checkout | Dirty checkout at `/home/charlie/echo-archives` was not edited, reset, cleaned, or used as a deployment source. |
| Production service | Active; `User=echo-archives`; release `092faa604982ffd229fe0686157c4d275818e303`; local health HTTP 200; catalogue health reports 760 shows. |
| Staging service | Active; `User=echo-archives`; `PrivateNetwork=no`; empty `IPAddressAllow`/`IPAddressDeny`; release `b65d6060deafb76cc72b6de87a55df9a3737166f`; local health HTTP 200; catalogue health reports 752 shows. |
| Filesystem boundary | Installed staging has `ProtectSystem=strict` and a read-only release mount, but no `InaccessiblePaths` for production data/secrets. It also has `PrivateIPC=no`; the dedicated account and network isolation are not installed. Production environment file metadata is root-owned mode 0600. No protected values were read. |
| Background work | Staging journal records periodic `privacy_retention_cleanup` activity. Staging must have side-effectful cleanup and other jobs disabled before acceptance. |
| Disk | Latest `/` observation is 83% used with about 80 GiB available; the configured monitor ceiling remains 80%; local monitor unit is failed. |
| Storage inventory | About 22 GiB in releases, 19 GiB in runtime trees, 4.4 GiB in protected September preflight snapshots, 21 GiB in `/tmp`, and 569 MiB in apt downloads. `/tmp`, user caches, preflight snapshots, and unique work are preserved; apt cleanup is conditional on package-manager idleness. |
| Backups | The 15:18 CET monitor record reported local backup integrity `ok`, zero FK violations, and age 11.99 hours, beyond its 6-hour freshness gate. Local/offsite jobs had succeeded, but neither an isolated local nor Restic application restore had been performed in this operation at that checkpoint. |
| Privilege | `sudo -n true` failed because an interactive password is required. Root-only inventory, service installation, protected config, and restore paths remain uninspected. |
| Cleanup preview | The deployed `./deploy/echo cleanup 8` preview listed old unreferenced release/runtime candidates. No deletion occurred. The candidate improves pruning with an eight-release floor and a byte-equivalence guard for unique mutable runtime data. `/srv/echo-archives/preflight` contains about 4.4 GiB of September recovery snapshots and remains preserved. |
| Data protection | Owner approved preserving historical Library aggregates for this release, keeping new Library analytics disabled, and making no scoring or deletion changes. Effective flags remain to be verified. |

## Candidate implementation checks (2026-12-03)

- `npm run test:staging-isolation`: **38/38 passed**, including the `PrivateTmp` release-path probe assertions, isolated restore namespace checks, lock-aware runtime pruning, and the 760-versus-752 fixture.
- `npm --prefix backend run test:database-migrations`: **7/7 passed**, including migration timing and transaction rollback after injected failure.
- `npm run test:offsite-backup-workflow`: **21/21 passed**, including a selected-file Restic restore fixture and no-prune safeguards.
- Final `npm run verify`: **exit 0**. Catalog and pages generated; structure, generated-file, artifact, and deterministic checks passed (2,501 generated files; SHA-256 `712eb4068654bac1a0fca31226894cd3f27a2ea4b7b0c0544582c4da48cbf8a2`). Tool tests: **272 passed, 1 skipped**. Backend tests: **735 passed, 1 skipped**. Required accessibility, responsive, browser, API, MCP, security, and operational smoke segments completed without failures. The responsive robustness test passed in the full run (**1/1**, 34.7 seconds).
- `git diff --check`: passed.
- After the full run, the offsite restore entrypoint was made executable for its existing direct bootstrap invocation, and an executable-mode regression assertion was added. The affected staging/operations suite then passed **38/38**, and the offsite backup workflow suite passed **21/21**. No application runtime code changed afterward; hosted PR checks are required for the exact commit.
- Initial hosted PR verification exposed that the release cleanup floor unit test inherited the deployment-only `/usr/bin/node` prerequisite. The GitHub runner's configured Node is in its tool cache, so the test now bypasses only that unrelated host prerequisite. After this test-only correction, the staging/operations suite passed **38/38** and all tool tests passed **272/273** (one skip); the PR's hosted workflow must re-run before merge.
- Updated PR head `56cf6652c4eafc84e19b3a7edfc23a91d73ddf0b` passed hosted `Verify` and clean-checkout reproducibility. PR #14 merged as release SHA `57686e860890112cd3daa8561215456a5671684b`.
- Candidate code has not been installed on the host. No source test result is treated as host acceptance evidence.

## Evidence limits

- Production was queried only through health endpoints/systemd metadata and the read-only public count in health output. There was no production restart, migration, write, environment edit, or catalogue mutation.
- The report does not claim that a real local/offsite restore, actual isolated staging deployment, migration rehearsal, or rollback has passed.
- The baseline cleanup preview was superseded by the host cleanup recorded below. The unchanged monitor timer has since run successfully; the below-75% disk objective remains open.

## 2026-12-03 host storage follow-up

| Check | Observation |
| --- | --- |
| Pre-cleanup recheck | `/` was 83% used. Production PID 3859 and staging PID 3863 were active on their recorded release pointers; public production health returned HTTP 200. |
| Release pruning | `./deploy/echo cleanup 8 --apply`, run as `charlie`, removed 22 inactive release directories (about 13.85 GiB). The eight-release floor, current production/staging pointers, and recorded rollback candidate were preserved. No stale temporary release directories matched. |
| Runtime overlays | Root-only comparison returned `sudo: a password is required`; the cleanup preserved those overlays. The 19 GiB runtime trees remain for an interactive root comparison. The updated candidate preview discovers 21 staging and 19 production orphan snapshots and fails closed until that comparison can run. |
| User caches | `npm cache clean --force` cleared about 2.5 GiB. `python3 -m pip cache purge` removed 1,003 files and reduced the pip cache from 467 MiB to 6.7 MiB. No npm, pip, apt, or dpkg process was active at the time. |
| Post-cleanup filesystem | `/` reports 79% used and 96 GiB available. The enabled local monitor timer ran at 14:57 CET; the one-shot service exited 0 and logged `PASS`. The configured threshold was not changed. Usage still misses the requested below-75% target. |
| Recovery preservation | `/srv/echo-archives/preflight` (4.4 GiB) contains production database snapshots and manifests, so it remains intact. `/tmp` (about 22 GiB) contains non-identical verification trees and Atlas work; it remains intact. The UV package cache (about 1.5 GiB) remains because no `uv` executable is installed and the direct removal was blocked by the command safety layer. Apt downloads (about 442 MiB) remain for interactive root cleanup. The 2 GiB system journal and runtime, backup, Codex, browser, and other project data were preserved. |
| Production check | Production PID 3859, release pointer, and staging PID 3863 were unchanged after cleanup. Public production health continued to return HTTP 200. No production config, database, catalogue, or service action occurred. |
| Pruning fix | PR #16 merged as `96a13f20a4b34e6af2575562b62ef319cc506910` after hosted full `Verify` and clean-checkout reproducibility passed. The post-merge preview discovers 21 staging and 19 production orphan snapshots and preserves them because `sudo -n` still requires a password. |

## 2026-12-03 source hardening cross-check

- The merged staging installer validates that the staging identity is a locked system user with `/usr/sbin/nologin`, `/nonexistent` home, and only its dedicated group. It leaves the SQLite database and sidecars in place while creating an integrity-checked staging copy; it does not discard WAL contents.
- Runtime equivalence comparison and candidate deletion run while `beginCatalogRuntimeSnapshot` holds the same publication journal that catalogue writers must acquire. The existing suite includes publication-lock rejection during pruning.
- The isolated restore drill records `application_ready_ms` at the first successful health request and calculates startup duration from that timestamp, before later content and integrity checks.
- These are source-review findings, not host acceptance results. The actual installer, isolation probe, restore drills, and measurements remain pending.

## 2026-12-03 read-only host recheck (after 15:18 CET monitor run)

| Check | Observation |
| --- | --- |
| Filesystem and monitor | `/` remains at 79% used with 96 GiB available. The `echo-archives-local-monitor.timer` is active; its 15:18:50 run exited successfully and logged `PASS` at the unchanged threshold. |
| Production | Service remains active as `echo-archives` on PID 3859 and release `092faa604982ffd229fe0686157c4d275818e303`. Detailed local health and public `/api/health` return healthy responses with 760 catalogue records. No production service or data changes occurred. |
| Staging | Service remains active as `echo-archives` on PID 3863 and release `b65d6060deafb76cc72b6de87a55df9a3737166f`; `PrivateNetwork=no`, `PrivateIPC=no`, and `InaccessiblePaths` is empty. The unit retains baseline `ProtectSystem=strict` and a read-only release mount. The dedicated account is absent. Local health reports 752 catalogue records. |
| Backup freshness | The monitor's sanitized local-backup summary reports integrity `ok`, zero foreign-key violations, and age 11.99 hours. This is older than the six-hour source-age gate for an isolated restore drill. |
| Production integrations | Local detailed health reports the Discord integration enabled and running. This does not resolve the remaining redacted effective-config review for analytics, authentication, and retention. |
| Actions | Read-only checks only. No protected environment values, database contents, or personal data were read; no services were restarted. |

## 2026-12-03 backup and host recheck (after 16:05 CET monitor run)

| Check | Observation |
| --- | --- |
| Filesystem and monitor | `/` remains at 79% used with 96 GiB available. The unchanged local monitor passed at 16:05:50 CET; the timer remains active. The below-75% target remains unmet. |
| Local backup | The monitor reports `community-2026-12-03T02-19-30-045Z.sqlite`, source age 12.77 hours, integrity `ok`, zero foreign-key violations, and 760 catalogue records. This exceeds the six-hour source-age gate for a restore drill. |
| Offsite backup | `echo-archives-offsite-backup.service` last ran at 04:04:57 CET and exited successfully. Its journal records a Restic integrity check, selected-file restore verification for the database and `publication/data/archive-stats.json`, and retention disabled. The completed snapshot was about 12 hours old at this recheck. |
| Recovery evidence limits | The offsite log verifies selected files from an actual Restic snapshot, not an isolated application restore. Full local/remote inventories and coverage, isolated application compatibility, and application RTO remain unverified. The observed local/offsite backup-point ages are 12.77h/about 12h; these are measured ages, not demonstrated maximum RPO. |
| Host services | Production remained active as `echo-archives` PID 3859 on `092faa604982ffd229fe0686157c4d275818e303`; public and local health were healthy with 760 records. Staging remained active as `echo-archives` PID 3863 on `b65d6060deafb76cc72b6de87a55df9a3737166f`, with 752 records and `PrivateNetwork=no`, `PrivateIPC=no`. |
| Privilege and actions | `sudo -n` still requires a password. These checks were read-only; no service, production data/configuration, backup, or retention state changed. |

## 2026-12-03 latest host state (after 16:28 CET monitor run)

| Check | Observation |
| --- | --- |
| Filesystem and monitor | At 16:28 CET, `/` reported 78% used and 100 GiB available (down from the earlier 79% observation; the intervening change is unattributed). The 16:28:25 local monitor run exited successfully and logged `PASS` at the unchanged threshold. Usage remains above the 75% target. |
| Runtime cleanup preview | The dry-run at 16:28:39 reported 12 staging and 19 production orphan runtime candidates. Every comparison failed closed because interactive sudo is unavailable; no runtime or release files were removed. The previous 11.57 GiB orphan-size estimate needs a fresh root-capable measurement before apply. |
| Runtime inventory limits | Unprivileged enumeration found 20 staging and 24 production runtime directories. Production runtime size traversal was denied for protected importer-state paths, so the partial unprivileged `du` output is not a full size estimate. |
| Staging background job | Staging journal continues to record `privacy_retention_cleanup` runs about every five minutes. Redacted summaries report `profileMetadataRedacted=34` and zero submission deletions or analytics event/visitor deletions. No profile contents were read. Staging data provenance is still unverified; the running staging unit has not been replaced by the candidate unit that disables cleanup and other jobs. |
| Services and privilege | Production remained active on PID 3859 at its existing release and public health returned healthy. Staging remained active on PID 3863, same shared account, with `PrivateNetwork=no` and `PrivateIPC=no`. `sudo -n` still requires a password. No cleanup was applied and no production or staging service was restarted. |

## 2026-12-03 owner-run storage cleanup and opportunity review (17:17 CET recheck)

| Check | Observation |
| --- | --- |
| Root cleanup result | Owner completed Section 1 with the merged cleanup fix. Git verification, cleanup preview/apply, and apt-cache cleanup completed. The apply removed no additional runtime directories: remaining candidates contained unique or unverifiable mutable data and were preserved. No production service or data/configuration was changed. |
| Filesystem and monitor | A read-only recheck reports `/` at 78% used, 346 GiB used, and 99 GiB available. The unchanged local monitor reports `Result=success`, `ExecMainStatus=0`; public production health returned `{"ok":true,"status":"ok"}`. The below-75% objective remains unmet. |
| Apt and release storage | `/var/cache/apt/archives` is 20 KiB after the owner-run clean. `/srv/echo-archives/releases` is 7.1 GiB after earlier release pruning. The 4.4 GiB preflight area remains protected. |
| Remaining caches | `/home/charlie/.cache` totals 17 GiB: Playwright 6.0 GiB, Midas reliability 5.3 GiB, Codex runtimes 1.9 GiB, UV 1.5 GiB, with smaller project caches. These support browser verification, project tooling, or Codex runtimes; no cache was deleted. An attempted UV-cache recursive removal was rejected by the terminal safety review; no UV-specific cache-clean command is installed, so the 1.5 GiB cache remains intact. |
| Temporary work and journals | `/tmp` totals 23 GiB and includes the 1.5 GiB Operation Atlas recovery directory plus distinct verification/work trees; these were not removed. The system journal uses 2.0 GiB; effective journald settings are `SystemMaxUse=2G`, `SystemKeepFree=5G`, and `MaxRetentionSec=60day`, so the journal is already at its configured size cap. No vacuum or retention change was performed. |
| Remaining storage disposition | The root-run release cleanup found no further safely removable runtime snapshots. No new exact-size candidate with verified duplicate content was established; preserve remaining caches, worktrees, preflight data, runtime overlays, journals, and backups. |

## 2026-12-03 read-only storage opportunity review (17:26 CET)

| Check | Observation |
| --- | --- |
| Filesystem headroom | `/` remains 78% used (346 GiB used, 99 GiB available). Based on the current `df` denominator, approximately 12.6 GiB must be reclaimed to fall below 75%. The monitor remains green at its unchanged 80% threshold. |
| Larger preserved areas | `/srv/echo-archives/runtime` is 16 GiB, releases 7.1 GiB, and protected preflight data 4.4 GiB. `/tmp` is 23 GiB and contains Atlas recovery and distinct work/verification trees. `~/.cache` is 17 GiB, `~/.codex` 6.0 GiB, `~/.npm` 297 MiB, and `~/.pkg-cache` 607 MiB. Unique mutable/runtime/recovery data, worktrees, and project/Codex caches remain preserved. |
| Retention-bound system data | `journalctl --disk-usage` reports 2.0 GiB; `du` reports 2.5 GiB allocated. Effective journald limits remain `SystemMaxUse=2G`, `SystemKeepFree=5G`, and 60 days. No journal vacuum or retention change was performed. Apt downloads are 20 KiB. |
| Disabled Snap revisions | `snap list --all` marks seven revisions disabled; their files total 453,160,960 bytes (432.2 MiB): core22 2987, core26 750, curl 2429, firmware-updater 262, snap-store 1509, snapd 28254, and thunderbird 1312. [Snap's remove documentation](https://snapcraft.io/docs/tutorials/get-started/) says removal saves a data/config snapshot retained for 31 days; the net disk gain is therefore unknown. `--purge` would skip that recovery snapshot and was not used. No Snap revision was removed. |
| Unverified system candidates | `/var/crash` is 140 MiB and may be diagnostic evidence. Flatpak data is 2.0 GiB, but no unused-runtime candidate was verified. Neither was touched. |
| Privileged inspection limit | `sudo -n true` reports that a password is required. The unprivileged `./deploy/echo cleanup 8` preview therefore preserved runtime overlays when its root-only catalogue comparison could not run. The roughly 23 GiB gap between unprivileged `du` totals and `df` usage remains unexplained. No additional cleanup was applied. |
| Staging boundary | The owner requested stopping after the storage check. No staging installation, service stop/restart, or production operation was run. |

## 2026-12-03 fresh-staging installer hosted verification

- PR #20 head `b75458d3e331c331fc9e2c8aa0908697fdfd644d` passed both hosted Verify runs (15m56s and 25m47s) and merged normally as `e295c69b4f6c4ba1f8e00eb4c82946008b27d815`.
- The merged installer archives prior staging state/runtime and restores both independently if setup fails. Local checks passed: staging/isolation **40/40**, page build, shell parse, and `git diff --check`.
- This verifies repository behavior only. The installer has not been run on the host; the user's instruction to stop after storage verification remains in effect.


## 2026-12-03 fresh storage inventory and duplicate review

| Check | Observation |
| --- | --- |
| Exact filesystem headroom | Read-only df -B1: size 501,864,161,280 bytes; used 370,921,861,120 bytes; available 105,373,773,824 bytes; 78%. Approximately 13,700,134,912 bytes (12.8 GiB) must be reclaimed to cross below 75%; reaching 70% requires about 35.0 GiB on the current denominator. The owner reports the unchanged 80% monitor green. |
| Unprivileged size boundary | Read-only du -x -d1 -B1 / reports 346,281,971,712 bytes and 171 permission/IO diagnostics. This is 24,639,889,408 bytes (22.95 GiB) below the df used count. sudo -n true fails because a password is required. The host handoff includes root-only, read-only du and Docker size summaries; their output is needed to classify the missing space. |
| Temporary verification snapshots | /tmp totals 24,346,890,240 bytes. Four non-Git Cathedral snapshots each occupy 1,060,376,576–1,064,820,736 bytes. Their content manifests are not identical; pairwise they share 1,018,022,116–1,041,751,081 bytes at identical paths with identical content. Deleting any whole snapshot would reclaim about 1.06 GB but discard its differing files/evidence; no snapshot was removed. |
| Dirty verification worktrees | Five Cathedral Git verification directories at HEAD 4656c17f occupy 1,064,820,736–2,002,132,992 bytes and report 147–149 tracked modifications plus 46–48 untracked files each. These are not safe cleanup candidates while unique work is unreviewed. Atlas recovery at 1,569,460,224 bytes remains protected. |
| Cache consumers | ~/.cache is 17,386,811,392 bytes. Playwright is 6,375,727,104 bytes, Midas reliability 5,600,821,504 bytes, Codex runtimes 1,941,757,952 bytes, UV archives 1,462,132,736 bytes, and Go build cache 287,576,064 bytes. Seven of eight Playwright link registrations resolve to existing packages; every installed browser revision maps to at least one resolvable package consumer. The local flatpak list --unused command fails because this Flatpak version does not support --unused; its 2.0 GiB store has no verified unused runtime. uv is not installed. No cache was cleared. |
| Small tool-managed candidate | Codex's runtime cache contains a 383,939,584-byte node-runtime.tar.xz installer artifact last modified 2026-10-14; no running command line references its path. Its retry/rollback value is unknown, so it remains intact. ~/.pkg-cache totals 637,427,712 bytes and contains Node archives for Linux, macOS, and Windows targets; current cross-platform build dependence is unverified. The Go build cache (287,576,064 bytes) and npm cache (310,595,584 bytes) could be regenerated but together save only about 0.56 GiB and may require recompilation or network fetches. |
| System directories with read-only size scans | /srv/echo-archives/releases is 7,550,828,544 bytes and preflight is 4,627,333,120 bytes with no traversal diagnostics; /srv/echo-archives/runtime is 16,535,183,360 bytes but has 19 access diagnostics, so the mutable production/staging runtime sizes are incomplete. /var is 11,838,758,912 bytes with 115 access diagnostics; visible large items are Snap 5,309,300,736 bytes, Flatpak 2,146,209,792 bytes, journald 2,650,603,520 allocated bytes, and apt metadata cache 133,246,976 bytes. /var/tmp totals 65,925,120 bytes, including a 62,418,944-byte Midas verification directory. /opt is 695,951,360 bytes and contains installed browser/application software. All were preserved. |
| Source-only verification | Page generation succeeded; staging/isolation tests passed 40/40 and offsite backup-workflow tests passed 23/23 after the staging rollback smoke-gate fix. JavaScript syntax, shell parsing, and diff checks passed. No host behavior changed. |
| Disposition | No further host cleanup was performed. After the initial inventory, 364,638,208 bytes of ignored page/social-card outputs generated by this worktree's build verification were removed from the isolated worktree. Fresh df reports 370,921,861,120 bytes used and 105,373,773,824 bytes available; 78% is still displayed. The large dirty worktrees, snapshots, backups, preflight material, runtime overlays, project/Codex caches, crash evidence, and capped journal remain preserved. A root-only breakdown is required before selecting a candidate capable of meeting the 12.8 GiB target. The owner-directed pause before staging remains in force. |

## 2026-12-03 follow-up df/du and deleted-open check

At 20:01 UTC, a fresh read-only df reported 370,865,643,520 bytes used, 105,429,991,424 available, and 78% use. The current unprivileged du -x -d1 -B1 / total was 346,224,214,016 bytes, leaving a 24,641,429,504-byte (22.95 GiB) gap. Approximately 13,643,917,312 bytes (12.71 GiB) must be reclaimed to fall below 75%. An unprivileged lsof +L1 view at 19:57 found 20 distinct unlinked regular files on the root filesystem (device 259:2), totaling 29,493,483 apparent bytes (28.1 MiB); 140 other distinct files totaling 452,827,771 apparent bytes were on non-root device 0:1. A repeat at 20:01 found zero unlinked regular files on the root device. These unprivileged results do not explain the gap or establish root-wide totals. Apparent size may exceed allocated blocks for sparse files. No descriptor was closed and no process was restarted.

The privileged handoff now includes a root-only aggregate lsof query filtered to the root filesystem device. It prints only distinct-file count and apparent bytes, with no paths or PIDs. The output is still required before assessing deleted-open storage or proposing cleanup.

## 2026-12-04 disk policy decision and host recheck

| Check | Observation |
| --- | --- |
| Owner decision | Owner approved a warning above 75% and one-shot monitor failure above 80%, and directed remediation to continue at current usage. The 80% ceiling and 10 GiB free-space check remain active; no weakening of other checks is authorized. |
| Root filesystem | Latest read-only `df -B1` reports total 501,864,161,280 bytes, used 371,202,318,336 bytes, available 105,093,316,608 bytes, and 78% use. |
| Safe storage action | Owner-applied Docker builder-cache cleanup reclaimed 565,825,536 bytes. No image, container, volume, backup, runtime overlay, or unverified cache was removed. |
| Services | `echo-archives.service` and `echo-archives-staging.service` are active as `echo-archives`, PIDs 3859 and 3863. Production public health returns `{"ok":true,"status":"ok"}`. The local monitor timer is active; the one-shot service is currently inactive. |
| Monitor implementation | PR #25 merged as `125068be47bb775f1008d90cd239ecc758d2777a`; both PR Verify runs and the post-merge `main` Verify passed. It adds a warning above 75% and keeps one-shot failure above 80%; it never stops or restarts production. Host script installation and protected env update remain pending. The old monitor one-shot succeeded at 01:14 CET under the prior installed policy. |
| Source warning path | With the host at 78%, a local run of the reviewed script using an intentionally missing release path logged the 75% advisory before failing on that unrelated path. This verifies warning ordering only; it is not evidence that the new script is installed on the host. |
| Staging socket isolation review | Source review identified AF_UNIX as an IPC path not constrained by `PrivateNetwork=true`. The merged candidate unit and joined-namespace probe restrict ordinary `socket(2)` creation to AF_INET/AF_INET6; the service defines no socket activation, and the effective-policy assertion rejects different settings. The focused suite passed 41/41. Latest host recheck still reports the old shared identity, `PrivateNetwork=no`, `PrivateIPC=no`, and AF_UNIX allowed. No systemd socket unit activates staging. Installation and empirical probe remain pending. |
| Privilege and action boundary | `sudo -n true` still requires an interactive password. The latest host checks were read-only. No production service, database, config, or data was changed; the owner-applied Docker builder-cache cleanup remains the only host cleanup. |

## 2026-12-04 post-merge host recheck

| Check | Observation |
| --- | --- |
| Repository | PR #25 merged as `125068be47bb775f1008d90cd239ecc758d2777a`; PR Verify runs 47229453019 and 47229463421 passed, and post-merge main run 47230340371 passed. Application candidate remains `57686e860890112cd3daa8561215456a5671684b`. |
| Disk | `/` is 78%: 501,864,161,280 bytes total, 371,202,318,336 used, 105,093,316,608 available. Owner-approved advisory/failure thresholds are 75/80%; the monitor install is pending. |
| Production | Active as `echo-archives` PID 3859, zero restarts; public health returned `{"ok":true,"status":"ok"}`. No production deployment or restart occurred. |
| Staging | Active as `echo-archives` PID 3863, zero restarts; still uses shared identity and reports `PrivateNetwork=no`, `PrivateIPC=no`, `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`. Read-only socket inventory found no socket unit activating this service. |
| Root actions | `sudo -n true` reports that a password is required. Updated monitor installation, redacted production configuration report, fresh local backup, staging installation, and restore drills are not claimed. |


## 2026-12-04 owner-provided storage inventory and current recheck

| Check | Observation |
| --- | --- |
| Disk policy and current headroom | Owner-approved policy is advisory above 75%, monitor one-shot failure above 80%, and continue while below 80% with at least 10 GiB free. At 00:52 UTC, read-only `df -B1`: 501,864,161,280 bytes total; 372,161,683,456 used; 104,133,951,488 available; 79%. The earlier below-75% staging gate is superseded. |
| Root directory summary | The owner-provided root-only breakdown reported `/home` 248.03 GB, `/var` 33.87 GB, `/srv` 29.83 GB, `/tmp` 24.35 GB, `/usr` 22.73 GB, `/root` 2.30 GB, and `/opt` 696 MB. A later unprivileged breakdown of `/var` saw 12.23 GB and could not read 56 directories at depth two; it is incomplete. |
| `/home` | Unprivileged scan totals about 248.08 GB. Large contents include user data/recovery trees, unique project repositories, 17.39 GB under `.cache`, 9.60 GB under `.local`, and 6.31 GB under `.codex`. Playwright browser data is 6.38 GB, Codex runtimes 1.94 GB, UV archives 1.46 GB, and Midas reliability cache 5.60 GB. These have user, recovery, or active tool/project dependencies; none were removed. |
| Docker | After owner-run `docker builder prune --force`, `docker system df` reports images 3.084 GB / 1.859 GB reclaimable, build cache 2.402 GB / 0 B reclaimable, two containers (one active), and one active 383.5 MB volume with 0 B reclaimable. Six untagged images have no tags, digests, or OCI source/revision/version labels. They remain because provenance/rebuildability is unverified. |
| Snap | The pasted combined inode listing showed 26 of 31 hash-named cache files sharing an inode with an installed `.snap` file. Five entries totaling 1,118,724,096 apparent bytes had no same-inode installed `.snap` row. The files are SquashFS packages; the current `snap changes` result had no in-progress operation. Snap documents the cache as working data that reuses downloads to speed refreshes ([data locations](https://snapcraft.io/docs/reference/administration/data-locations/)). The five files' package/revision purpose is not verified and no daemon-supported eviction path was established; no cache or disabled revision was removed. |
| Other `/var` candidates | `journalctl --disk-usage` reports 1.9 GB; effective limits are `SystemMaxUse=2G`, `SystemKeepFree=5G`, and `MaxRetentionSec=60day`. Two journal files totaling 48 MiB have mtimes older than 60 days; no vacuum was run. The root listing reported Flatpak about 2.0 GB; this Flatpak CLI has no `flatpak list --unused` option, so no unused runtime was verified. |
| Monitor | The local monitor timer is active; service state is `Result=success`, `ExecMainStatus=0`. Journal output at 01:46 and 01:51 CET contains `PASS` but no 75% warning. The updated root-owned script and protected environment values could not be inspected or installed without interactive sudo. |
| Production/staging | Production is active as `echo-archives` PID 3859 with zero restarts; public health returns `{"ok":true,"status":"ok"}`. Staging is active as PID 3863 with zero restarts, still using `User=echo-archives`, `PrivateNetwork=no`, and `PrivateIPC=no`. `sudo -n true` requires an interactive password. No service, database, production configuration, public networking, or data changed. |
| Disposition | No further cleanup was applied. With `/` at 79% and 104.6 GB available, the approved 80%/10 GiB policy allows controlled staging and backup work. The root-only monitor install, redacted production config report, fresh local backup, isolated staging install, and restore drills remain pending the operator handoff. |

## 2026-12-04 owner-run monitor, configuration, backup, and staging install

| Check | Observation |
| --- | --- |
| Disk monitor | Owner reports the 75% advisory / 80% one-shot ceiling installed. At 79% use and 96 GiB available, the monitor returned `Result=success`, `ExecMainStatus=0`. The 10 GiB free-space safeguard is met; the monitor ceiling was not raised beyond the owner-approved 80%. |
| Effective production configuration | The redacted authorized report confirmed analytics ingestion hardening enabled, popularity eligibility disabled, raw analytics retention 400 days, and listener retention 180 days. It also printed a 90-day importer-copy duration; source inspection recorded on 2026-12-06 established that value was hardcoded by the old report helper and the active production release has no importer-copy-retention config key. No secret values were included. |
| Online backup | Fresh backup `/var/backups/echo-archives/echo-predeploy-20261204T065030Z.sqlite`; 130,584,576 bytes; integrity OK; zero foreign-key violations; 760 podcasts. It remains preserved. |
| Staging identity and unit | The installer completed its isolation setup: dedicated `echo-archives-staging` user/group and `PrivateNetwork=yes`. The exact selected staging candidate is `57686e860890112cd3daa8561215456a5671684b`. |
| Startup failure | Staging startup failed with `The import staging path contains a symlink or non-directory component.` Systemd made five automatic restart attempts and entered `failed`. Read-only investigation found the candidate runtime's `import-staging` path symlinked into the immutable release tree; the release target is an empty regular directory. The application path validation remains correct. A source fix now keeps the path as a real mutable runtime directory and rejects a pre-existing symlink. |
| Production boundary | Owner reports production remains active on `092faa604982ffd229fe0686157c4d275818e303`, PID 3859, with public health green, 760 shows, and 54 collections. No production service, database, catalogue, or configuration was changed. |
| Remaining acceptance | The guarded repair-only handoff archives the old symlink, creates the runtime directory with staging-only ACLs, starts the existing staging unit, and runs its effective-identity isolation probe and crawl smoke. Those commands have not yet been run. No migration, memory, restart, overlay, or rollback acceptance is claimed. |

## 2026-12-04 09:24 UTC — read-only staging repair preflight

| Check | Observation |
| --- | --- |
| Root filesystem | `df -B1`: 501,864,161,280 bytes total; 374,332,022,784 used; 101,963,612,160 available; 79%. This remains below the owner-approved 80% one-shot ceiling and above the 10 GiB minimum-free safeguard. |
| Production | `echo-archives.service` active/running as `echo-archives`, PID 3859, zero restarts; release pointer still resolves to `092faa604982ffd229fe0686157c4d275818e303`; public health returned `{"ok":true,"status":"ok"}`. |
| Staging unit | `echo-archives-staging.service` failed, MainPID 0, five restarts; identity is `echo-archives-staging`; `PrivateNetwork=yes` and `PrivateIPC=yes`. |
| Import-staging path | The selected candidate runtime path remains a symlink into its immutable release. The target is a regular directory with zero entries. No path, service, or data was modified during this check. |
| Privilege | `sudo -n true` reports that non-interactive sudo is unavailable; the owner must run the consolidated repair block with interactive sudo. |
| Disposition | Preconditions match the repair-only handoff. Preserve the symlink at the protected archive path, create the runtime directory, and deploy merged SHA `7ead603505ca3b1bd204a9adb88d6bd1ff042dde` only to staging. |

## 2026-12-04 16:25 UTC — owner repair attempt stopped before path replacement

| Check | Observation |
| --- | --- |
| Owner-run batch | The operator reported the batch fast-forwarded the clean host worktree from `6a0afab6` to `7ead6035` and stopped with its error trap at line 87 after entering the archive/repair section. The detailed failing command was not included. |
| Staging pointer after stop | Read-only recheck shows release `57686e860890112cd3daa8561215456a5671684b` is still selected; its runtime `import-staging` remains a symlink to the same verified-empty release directory. No unlink or replacement is evidenced. |
| Unit after stop | Staging remains failed with `MainPID=0`, five restarts, dedicated identity, `PrivateNetwork=yes`, and `PrivateIPC=yes`. The corrected precondition accepts only `inactive` or `failed` plus `MainPID=0` after stopping. This handles systemd retaining a failed unit state; no service isolation property is relaxed. |
| Production after stop | Production remains active on release `092faa604982ffd229fe0686157c4d275818e303`, PID 3859; public health returned `{"ok":true,"status":"ok"}`. No production action was performed. |
| Archive handling | The batch may have created an empty protected archive directory before stopping. Non-interactive sudo is unavailable, so its contents were not inspected. Preserve it; the corrected run uses a unique timestamp/PID archive path and does not delete prior archive material. |
| Restore point freshness | The previously reported online backup was created at 06:50 UTC and is now older than the six-hour restore-drill limit. The Section 4 handoff now validates the newest local point at drill time and requires a fresh authorized online backup if it is stale. |

## 2026-12-04 16:44 UTC — runtime path repaired; first boot still pending

| Check | Observation |
| --- | --- |
| Archive and path repair | Owner output confirms the original `import-staging` symlink was preserved at `/var/backups/echo-archives/host-units/ironclad-import-staging-link-20261204T164406Z-3112449/import-staging.before`; the selected staging runtime entry is now a real directory. ACL output grants the staging identity read/write/execute and default inheritance. Do not rerun installer or archive repair. |
| Stop point | The first deployment attempt stopped before starting staging when `stat` required `/var/lib/echo-archives-staging/community.sqlite`, which did not yet exist. No migration or staging application startup occurred in that attempt. |
| Database creation behavior | Source inspection confirms `openDatabase()` calls `fs.mkdirSync(path.dirname(dbPath), { recursive: true })` and opens the SQLite path with create semantics. An absent database is therefore expected before the first staging startup when the fresh state directory has no database or sidecars. The resume block records zero pre-start bytes only after confirming there are no `-wal`, `-shm`, or `-journal` sidecars. |
| Current services | Read-only recheck: production remains active on `092faa604982ffd229fe0686157c4d275818e303`, PID 3859, public health green. Staging remains failed with `MainPID=0`, still selecting candidate `57686e860890112cd3daa8561215456a5671684b`; its runtime path is repaired. |
| Next step | Run only the “Resume deployment after the runtime path repair” block. It deploys merged SHA `7ead603505ca3b1bd204a9adb88d6bd1ff042dde` to staging, validates isolation and crawl smoke, then checks the newly created DB and measures growth/migration duration. |


## 2026-12-04 22:23 UTC — staging smoke passed; isolation probe harness corrected

| Check | Observation |
| --- | --- |
| Staging release | Owner output reports `7f8388745b85c2b06d94cf58499a1d258fa4f077` deployed and healthy in 2,545 ms. Staging smoke reported 276 passed, 0 errors, 3 bounded crawl-reference warnings. MCP discovery, tool listing, read-only overview, foreign-Origin rejection, isolated rating write/removal, submission write, and filtered-write safety path passed. |
| Probe results | The staging-identity probe reported only loopback, hidden production process, blocked production loopback ports 3010/4010, and blocked external connectivity. It failed route-file reads at `/proc/net/route` and `/proc/net/ipv6_route` with `ENOENT`, and its own state-directory write check. |
| Diagnosis | The probe runs with `ProcSubset=pid`, which hides the top-level `/proc/net` aliases; use `/proc/self/net/*` to inspect the joined network namespace. The transient probe also applied `ProtectSystem=strict` without the service's `/var/lib/echo-archives-staging` RW exception, so its state write test did not match the service mount. The application service had already passed isolated API writes. |
| Source fix | Probe now uses `/proc/self/net/route` and `/proc/self/net/ipv6_route`, validates state directory type/owner, and actually creates/removes a unique mode-0600 probe file. `run_staging_probe` grants the transient verifier only `/var/lib/echo-archives-staging` writable. Service restrictions remain unchanged. |
| Production boundary | The handoff's production PID and public-health assertions passed immediately after staging deployment and before the failed verifier. Production stayed on its existing release; no production action or staging rollback occurred. |
| Remaining evidence | Corrected probe has not yet been deployed to host staging. Staging DB integrity/record count, growth, memory, migration lock duration, restart, overlay, and explicit rollback/redeploy evidence remain open. |


## 2026-12-04 23:33 UTC — corrected staging probe passed except IPv6 loopback route classification

| Check | Observation |
| --- | --- |
| Staging release | Owner output reports merge `f7824dd9f3eaabbd8447830dc734056498ec52e6` deployed; startup-to-health was 2,536 ms and 276 staging smoke checks passed with 0 errors. MCP, API writes, browser, and foreign-Origin checks passed. |
| Isolation probe | Effective configuration, protected production filesystem, actual staging-state create/remove, loopback-only interface, hidden production process, blocked production listeners, and blocked external connectivity passed. IPv4 reported no non-loopback default. The IPv6 check reported a default route. |
| Route parser diagnosis | `/proc/self/net/ipv6_route` is headerless, but the prior parser discarded its first row and rejected any `::/0` without checking its interface. A loopback-bound default route does not provide external egress; the effective connectivity probes also failed as expected. The new helper rejects only a default route whose interface is not `lo`, while treating IPv4 and IPv6 file formats separately. |
| Source verification | Focused route-policy and isolation-hardening tests passed 2/2. `node --check` for both route files, `bash -n deploy/release-common.sh`, and `git diff --check` passed. PR hosted verification and host redeploy remain pending. |
| Production boundary | The handoff's production PID and public-health assertions passed during staging deployment. No production service, database, config, or data was changed. |
| Remaining evidence | Staging DB integrity/counts, DB growth, memory, migration lock duration, restart, overlay, explicit rollback/redeploy, and local/offsite restore drills remain open. |


## 2026-12-05 — IPv6 repair handoff stopped in local preflight

| Check | Observation |
| --- | --- |
| Repository fix | PR #31 (`09bb66f2db9b4ab20048717546762db9569f4d4d`) passed hosted Verify and merged. It fixes IPv4/IPv6 route parsing and only treats a non-loopback default as egress. |
| Owner-run block | The owner extracted and started the updated redeploy section. It fetched `origin/main`, detached the clean worktree at `09bb66f2`, then stopped at a `grep` looking for `interfaceName !== "lo"` in `staging-route-policy.js`. That comparison is in `verify-staging-isolation.js`. |
| Host scope | The failing grep occurs before production/staging status comparisons and before the deploy command. The script made one read-only production `MainPID` query; it ran no staging status query, deployment, restart, or networking operation. The previously reported host candidate remains `f7824dd9…`; no new host status was observed. |
| Correction | Handoff now checks that `staging-route-policy.js` exists and checks the helper call and loopback comparison in `verify-staging-isolation.js`. A new regression test reads the exact extracted section and asserts those paths. |
| Verification | Focused route-policy and handoff-preflight tests pass 2/2; both JS syntax checks, extracted `bash -n`, and `git diff --check` pass. Hosted Verify for this follow-up is pending. |


## 2026-12-05 — dynamic staging rollback-pointer preflight

| Check | Observation |
| --- | --- |
| Owner-run block | The owner reran the merged PR #32 handoff. It fetched `013bf5b9703edf8617ca1d9e62e94c8a360ce449`, passed route-source checks and the read-only production/staging service preconditions, then stopped because the selected staging link did not match the stale hardcoded `f7824dd9…` SHA. |
| Host effect | The block stopped before import-path and database checks and before deployment. No staging restart, migration, isolation probe, or production mutation occurred. The host-selected staging SHA is unknown from the returned output. |
| Correction | The handoff derives the rollback release SHA from the canonical `/srv/echo-archives/staging` target, validates its 40-character release path and matching staging runtime pointer, confirms a live staging MainPID, and prints the selected SHA before deployment. |
| Verification | `node --test --test-name-pattern='IPv6 route repair handoff|staging route policy' tools/test/operations.test.js` passed 2/2. The exact extracted handoff block passed `bash -n`; `node --check tools/test/operations.test.js` and `git diff --check` passed. The broader `npm run test:staging-isolation` suite had 40 passes and 4 failures because the isolated checkout lacks `better-sqlite3` and `express`; the new focused regression passed. |
| Remaining evidence | The route fix has not yet been redeployed to host staging. Database/migration, effective-identity isolation, overlay preservation, restart, rollback, and real local/offsite restore evidence remain open. |


## 2026-12-05 — deployed staging release stopped at backup-only DB permission check

| Check | Observation |
| --- | --- |
| Deployment | Owner output reports staging moved from preserved release/runtime `013bf5b9703edf8617ca1d9e62e94c8a360ce449` to merged release `24518785408f029ae4aa5790c29ba3394970ee1d`. Startup-to-health was 2,559 ms. |
| Acceptance reached | The effective-identity isolation verifier and `smoke --crawl` both returned successfully. Production-preservation assertions passed after deployment, after isolation verification, and after crawl smoke. |
| Stop point | The handoff passed `/var/lib/echo-archives-staging/community.sqlite` to `check-database-backup.js`, which rejected its group/world mode under the backup artifact policy. The staging unit uses `UMask=0027`; this is the live service-owned SQLite database, not a backup. The command stopped before its final DB/memory/journal report. |
| Host effects | The failed checker opened the database read-only and did not chmod or write it. The handoff performed no production deployment or mutation. Staging remained on the successfully deployed release; no rollback or restart was run after the checker failure. |
| Correction | Added `tools/check-staging-database.js`, which runs as `echo-archives-staging`, checks ownership/group and denies world access while allowing the dedicated group mode, opens SQLite readonly/query-only, and reports integrity, foreign keys, required table counts, mode and bytes. Added a resume-only shell script pinned to the observed staging SHA; it performs no deployment, restart or permission changes and checks production PID/health. |
| Verification | Focused checker and resume-script regressions passed 2/2; shell syntax, JS syntax, handoff extraction and `git diff --check` passed. Hosted Verify is pending. |


## 2026-12-05 — staging database verified; journal timestamp format fixed

| Check | Observation |
| --- | --- |
| Staging DB | Read-only check as `echo-archives-staging` passed: 1,376,256 bytes, mode `0640`, owner and primary group match, world access disabled, SQLite integrity `ok`, zero foreign-key violations, and counts of 0 discovery sources, 0 import candidates, 7 community profiles, and 752 podcasts. |
| Migration event | The verifier's `journalctl --since` rejected `systemd`'s display timestamp. A separate read-only query converted it to ISO 8601 and retrieved `migrationLockDurationMs=5`. |
| Live state | Staging active, PID 892075, zero restarts; memory current/peak 193,634,304 / 420,732,928 bytes at inspection. Production active on release `092faa604982ffd229fe0686157c4d275818e303`, PID 3859; public health returned `{"ok":true,"status":"ok"}`. |
| Host effect | The failed verifier stopped after reporting the DB and did not deploy, restart, chmod, or write either environment. |
| Correction | The resume verifier now converts `ActiveEnterTimestamp` to an ISO-8601 timestamp before calling `journalctl`. A regression assertion covers this conversion. The final status/production-preservation pass remains pending. |


## 2026-12-05 20:53 CET — safe pruning and staging rollback/redeploy passed

| Check | Observation |
| --- | --- |
| Storage cleanup | The owner applied `./deploy/echo cleanup 8 --apply`. It removed five unreferenced release directories and three production runtime snapshots proven redundant under the catalogue publication lock. Runtime snapshots containing unique mutable data were preserved. No backup, preflight snapshot, or project/Codex cache was deleted. |
| Disk monitor | Root use fell from 81% to 79%; available space is 100,973,342,720 bytes. `echo-archives-local-monitor.service` completed with `Result=success`, `ExecMainStatus=0`. The 75% advisory and 80% ceiling remain installed. |
| Staging rehearsal | Owner output reports rollback from `24518785408f029ae4aa5790c29ba3394970ee1d` to `013bf5b9703edf8617ca1d9e62e94c8a360ce449` (health in 2,566 ms), then redeploy to `24518785408f029ae4aa5790c29ba3394970ee1d` (health in 2,544 ms). Smoke passed 276/276 and crawl passed 1,082/1,082 with zero errors. Three crawl warnings were the bounded per-route reference caps. |
| Staging DB | Final read-only report: 1,376,256 bytes, mode `0640`, owner/group matched, no world access, integrity `ok`, zero foreign-key violations, 752 podcasts. Staging PID 1176780 had zero restarts. |
| Production boundary | Production remained active on `092faa604982ffd229fe0686157c4d275818e303`, PID 3859; staging remained active on `24518785408f029ae4aa5790c29ba3394970ee1d`, PID 1176780. Public health returned `{"ok":true,"status":"ok"}`. |
| Restore handoff correction | Review found Section 4 used the repository HEAD for a release-directory lookup and invoked the restore runners from `/tmp`. The restore tools require the exact installed release under `/srv/echo-archives/releases/`. The corrected block pins the staged SHA, preflights disk/monitor/services/pointers/production health, creates and checks a fresh online backup, selects a complete same-host Restic snapshot, and runs both restore tools from the staged release. A regression test extracts and syntax-checks the block and rejects repository-local restore-runner paths. |
| Remaining | The fresh backup and local/Restic restore drills have not yet been run. Host overlay preservation (760 production shows versus 752 staging source shows) and transaction-recovery testing remain open. |


## 2026-12-05 — production-only catalogue entries remain reachable after staging rehearsal

| Check | Observation |
| --- | --- |
| Production source/overlay counts | The installed staging release's source `data/shows.json` contains 752 shows. The previously verified online production backup contains 760 podcasts, leaving eight production-only catalogue entries. |
| Post-rehearsal availability | After the staging rollback/redeploy, read-only requests to all eight production-only show routes returned HTTP 200 with the exact canonical show URL. Production remained on release `092faa604982ffd229fe0686157c4d275818e303`, PID 3859; public health was green. |
| Preservation evidence | The repository fixture exercises the runtime-preservation helper with eight production-only records, their public relationships, and artwork paths. The current host check confirms these entries remained available after staging operations. No production promotion or write was performed. |
| Remaining | The fixture preservation test is not a host run of the helper over a synthetic 752-plus-8 overlay. Run that within isolated staging if safely practical; do not test through production promotion. |


## 2026-12-05 22:05 CET — installed migration and overlay verification

| Check | Observation |
| --- | --- |
| Repository workflow | PR #37 merged as `a49532ac76737edc3c58053a60e3f504077c5f0b`; hosted Verify passed on the exact PR head `39561ec01347e7ab09b73170b1e8783abe9fd7d6`. The clean operation worktree fast-forwarded to the merge commit. |
| Host recheck | Production active on `092faa604982ffd229fe0686157c4d275818e303`, PID 3859; staging active on `24518785408f029ae4aa5790c29ba3394970ee1d`, PID 1176780; root 79%, about 94 GiB available; monitor `Result=success`, `ExecMainStatus=0`; public health passed; both backup timers active. |
| Migration recovery | Ran the exact installed staging release package command `npm --prefix /srv/echo-archives/releases/24518785408f029ae4aa5790c29ba3394970ee1d/backend run test:database-migrations`. All 7 tests passed. The forced migration failure left no partial structural changes or marker writes; a historical-schema migration and reopening the migrated fixture passed; timing, backup, and restore fixture checks passed. The test suite writes only to temporary fixture databases. |
| Catalogue overlay | Ran the exact installed `deploy/preserve-runtime-mutable-state.sh` on a disposable synthetic runtime tree under `/tmp`. Candidate source started at 752 shows; the simulated prior overlay had those 752 plus eight fixture records, related collection membership, and cover/generated artwork. The helper copied the overlay; target verification found 760 shows, all eight extras, their relationships, and artwork. The temporary tree was removed after success. No live staging or production runtime path was used. |
| Local staging test suite | `npm run test:staging-isolation` on the clean checkout reported 42 passed and 4 environment failures because its isolated worktree does not contain `better-sqlite3` or `express`. The tests for the restore handoff syntax, staging resume verifier, and all eight production-only fixture records passed. Hosted Verify remained green. |
| Remaining host evidence | No real online backup or local/Restic restore drill has yet been reported. A deliberate transaction-failure/restart drill against an isolated copy of the real staging DB remains open. Production was not touched. |


## 2026-12-06 — post-cleanup host and local validation recheck

| Check | Observation |
| --- | --- |
| Disk and monitor | `/` reports 79% used and 95 GiB available. `echo-archives-local-monitor.service` shows `Result=success`, `ExecMainStatus=0`; it is inactive after the successful one-shot. The 75% advisory / 80% ceiling remains installed. |
| Services and pointers | Production is active at `092faa604982ffd229fe0686157c4d275818e303`, PID 3859, zero restarts. Staging is active at `24518785408f029ae4aa5790c29ba3394970ee1d`, PID 1176780, zero restarts. |
| Public health | `https://echoarchives.net/api/health` returned `{"ok":true,"status":"ok"}`. |
| Privileged work | `sudo -n true` reports an interactive password is required. No new online backup or real local/offsite restore drill was run in this read-only recheck. The verified 2026-12-04 backup is outside the six-hour restore source gate. |
| Local validation | `bash -n` passed for the extracted Section 4 block and new transaction helper; `node --check tools/test/operations.test.js` and `git diff --check` passed. With the installed staging backend dependencies temporarily linked, `npm run build:catalog`, `npm run build:pages`, and `npm run test:staging-isolation` passed; all 47 tests passed. The temporary symlink was removed. Hosted Verify on the updated PR head remains authoritative and pending. |
| Production boundary | No production service, release pointer, database, configuration, catalogue, or public network state was changed. |


## 2026-12-06 — owner Section 4 stopped at stale importer-policy assertion

| Check | Observation |
| --- | --- |
| Owner-run batch | It fetched merged main `c272a72b`, printed redacted effective production/staging configuration reports, then stopped at the production assertion expecting `importerCopyRetentionEnabled=true`. It stopped before fresh-backup creation, Restic inventory, or either restore drill. |
| Effective production release | Read-only inspection of `/srv/echo-archives/releases/092faa604982ffd229fe0686157c4d275818e303` confirms the release has no importer-copy-retention config key or data-retention scheduler control key. Its `backend/server.js` starts the legacy data-retention worker at startup and on its configured interval. Therefore the old report's hardcoded 90-day importer-copy duration is not proof of an effective importer-copy policy. |
| Staging release | Release `24518785408f029ae4aa5790c29ba3394970ee1d` includes both controls; the owner report shows importer-copy retention disabled and data-retention scheduler disabled in staging. |
| Local correction | The report now emits explicit availability booleans and `null` values for controls absent from the inspected release. Section 4 now stops on service identity or safety-critical configuration mismatches, prints known production privacy/control gaps, and proceeds to the separately authorized backup/restore steps. Staging disabled integration and retention requirements remain hard gates. |
| Host unchanged | A new read-only check after the stopped run: root 79%; production active on the same release, PID 3859, zero restarts; staging active on the same release, PID 1176780, zero restarts; monitor `success`/0; public health `ok`. No backup, restore, production restart, deployment, configuration change, or data mutation occurred. |
| Validation | Catalog and page builds passed; `npm run test:staging-isolation` passed 48/48 using a temporary link to the exact installed staging dependencies, which was removed after the run. `node --check`, extracted handoff `bash -n`, and `git diff --check` passed. Hosted Verify for the correction and the next operator run remain pending. |
| Disposition | OL-03 restore evidence remains open. OL-04 remains open because the active production release lacks the approved 90-day importer-copy control. The report showed `PUBLIC_ANALYTICS_ENABLED=true`; active-release source inspection confirms Library save/status events are emitted and accepted for ingestion even though popularity eligibility is disabled. OL-09 is open because new Library event capture remains enabled on production. The source-only default-off gate is not installed. No production promotion is authorized. |


## 2026-12-06 — owner cleanup passed; restore gate and Library privacy findings

| Check | Observation |
| --- | --- |
| Cleanup/monitor | Owner-run cleanup removed five unreferenced releases and three runtime snapshots proven redundant under the active overlay. Unique mutable runtime snapshots were preserved. Root usage is 79% with 100,973,342,720 bytes available; the 75% advisory / 80% ceiling monitor returned `Result=success`, `ExecMainStatus=0`. |
| Production/staging | Production remained active on `092faa604982ffd229fe0686157c4d275818e303`, PID 3859; staging remained active on `24518785408f029ae4aa5790c29ba3394970ee1d`, PID 1176780. Both remained active with zero restarts. Public health returned `{"ok":true,"status":"ok"}`. |
| Section 4 attempt | Owner fetched main `c272a72b`, printed redacted effective-config reports, then stopped at a Node assertion expecting importer-copy retention to be enabled. It stopped before backup creation, Restic inventory, or either restore drill. Production and staging were not restarted or changed. |
| Effective production privacy | The redacted report showed public analytics collection enabled, ingestion hardening enabled, popularity eligibility disabled, and raw retention of 400 days. Active-release source inspection shows `Show Saved` and `Library State Changed` events are emitted and accepted by the analytics endpoint. Popularity eligibility does not prevent raw collection. No analytics rows or profile contents were queried. |
| Source remediation | Added default-off `LIBRARY_ANALYTICS_ENABLED` gating to browser emission and server ingestion; staging configuration rejects enabling it. The report distinguishes unavailable controls from effective values, and Section 4 records production policy gaps while allowing authorized isolated recovery to continue. Tests verify default-off behavior, mixed-batch filtering, server-side rejection, report behavior, and shell preflight. This code is not installed on production or staging. |
| Validation | `npm run test:staging-isolation` passed 90/90. `npm run build:catalog`, `npm run build:pages`, JS syntax checks, extracted Section 4 shell syntax, and `git diff --check` passed. A temporary link to installed staging dependencies was removed afterward. Hosted Verify remains pending for the updated PR. |
| Remaining | No fresh online backup, local restore, Restic restore, or staging DB-copy transaction failure/restart drill has yet run. OL-04 and OL-09 remain production blockers. No production configuration, data, service, or release pointer changed. |


## 2026-12-06 — PR #39 merged; recovery batch still awaits owner execution

| Check | Observation |
| --- | --- |
| Repository | PR #39 merged as `20a2a42bb008dfb2e6bccc7a3bd2ee335d493eed`; GitHub reports the required Verify checks successful. The clean remediation worktree and fetched `origin/main` match this commit. |
| Host recheck | Production active on `092faa604982ffd229fe0686157c4d275818e303`, PID 3859, zero restarts. Staging active on `24518785408f029ae4aa5790c29ba3394970ee1d`, PID 1176780, zero restarts. Public health returned `{"ok":true,"status":"ok"}`. Root usage is 79%, with 100,598,988,800 bytes available; monitor result is success/0. |
| Recovery execution | No corrected Section 4 execution output is available. `sudo -n true` failed because interactive authentication is required, and the protected backup directory is unreadable from this session. The extracted block from the merged worktree passed required-marker validation and `bash -n`; this verifies syntax only, not host backup or restore behavior. |
| Production boundary | No production service, release pointer, database, configuration, catalogue, or public network state changed. The Library gate is merged source but remains uninstalled on both host services. OL-03 recovery and OL-04/OL-09 production blockers remain open. |

## 2026-12-06 — Section 4 output and corrected handoff

| Check | Observation |
| --- | --- |
| Owner-run Section 4 | The extracted script selected main `c272a72b`, printed redacted production/staging configuration reports, then stopped in the production-policy assertion because importer-copy retention was not an effective setting on the active release. It stopped before fresh-backup creation, Restic inventory, either restore drill, or staging transaction recovery. No database or service mutation occurred. |
| Effective production configuration | The report showed public collection enabled, ingestion hardening enabled, popularity eligibility disabled, raw retention 400 days, and listener intake retention 180 days. The active release lacks the importer-copy and retention-cleanup controls; the stale report did not expose their availability. Production remains on `092faa604982ffd229fe0686157c4d275818e303`, PID 3859. |
| Effective staging configuration | The report showed public collection disabled, popularity eligibility disabled, importer-copy retention disabled, listener retention 180 days, and external integrations/background jobs disabled. The active release predates the Library server gate; that is an open staging policy gap until the merged candidate is rehearsed. |
| Handoff correction | PR #41 changes Section 4 to record unsupported production and legacy-staging controls as explicit gaps while retaining strict service, release, health, monitor, and disk guards. Offsite gaps are reported as partial recovery, while independent local and staging transaction drills continue where safe. It also adds a staging-only candidate deploy, verification, rollback, and redeploy script for the Library analytics gate. |
| Latest read-only host state | Root is 80% used with 99,305,005,056 bytes available. The approved 75% advisory / 80% ceiling monitor reports success/0. Production is active at PID 3859; staging is active at PID 1176780; both show zero restarts. Public production health is `{"ok":true,"status":"ok"}`. No production or staging host state changed during this turn. |
| Repository validation | Focused recovery/config/staging-verifier tests passed 3/3. Full `npm run test:tools` passed 285, skipped 1, failed 0 using a temporary dependency symlink to the installed staging release; the symlink was removed. PR #41 hosted Verify remains pending. |
| Remaining | No fresh online backup, local restore, Restic restore, or staging transaction-failure/restart drill has yet run. The updated handoff must be fetched from merged main before operator execution. OL-04/09 remain production blockers; production promotion is still unauthorized. |

## 2026-12-06 — merged staging gate and regression-suite recheck

| Check | Observation |
| --- | --- |
| Repository | PR #41 merged as `1d0bffdbe39f052c602f8fa0084fef18999a0c3d`. The updated Section 4 handoff and staging Library-gate rehearsal are on main. At the latest check, one PR Verify run passed, the second PR Verify run remained in progress, and the post-merge main Verify run was in progress. |
| Staging/privacy tests | On the exact merged main checkout, `npm run test:staging-isolation` passed 91/91. Coverage includes Library analytics default-off behavior, rejecting an enabled staging override, and server-side rejection of Library events. `npm run test:tools` passed 285, skipped 1, failed 0. The temporary symlink to installed staging backend dependencies was removed after both runs. |
| Host boundary | Read-only recheck after testing: `/` at 80% with about 99.3 GB available; monitor `Result=success`, `ExecMainStatus=0`. Production PID 3859 remains on `092faa604982ffd229fe0686157c4d275818e303`; staging PID 1176780 remains on `24518785408f029ae4aa5790c29ba3394970ee1d`. Both have zero restarts; public production health remains `ok`. |
| Recovery preflight | Local/offsite restore verifier files and the staging transaction helper are present; scheduled backup services are inactive. `sudo -n true` still reports that an interactive password is required. No fresh backup or restore drill has run, and the new Library-gate candidate has not yet been deployed to staging. |
| Disposition | OL-03 and OL-07 remain open pending owner-run fresh backup, local/offsite restore, and transaction recovery. OL-04/09 remain production blockers. No production mutation or promotion occurred. |

## 2026-12-06 — owner recovery run deployed candidate; gate stopped before restore drills

| Check | Observation |
| --- | --- |
| Preflight and disk | At run start root was 80% used with 99,329,376,256 bytes available. The approved 75% advisory / 80% monitor was green. |
| Production configuration | Redacted inspection passed safety-critical checks and reported the active release lacks importer-copy retention, retention-cleanup control availability, and the effective Library analytics disable gate. Production remained on `092faa604982ffd229fe0686157c4d275818e303`, PID 3859. |
| Local backup | `/var/backups/echo-archives/echo-predeploy-20261206T162925Z-2551851.sqlite`; 130,932,736 bytes, age 0 hours, integrity `ok`, zero FK violations, 760 podcasts. Preserve it. |
| Staging candidate | `9a780678738d06631553f7ff6e869b6507896391` built and selected after preserving `24518785408f029ae4aa5790c29ba3394970ee1d`. Startup-to-health was 2,617 ms. Staging smoke returned 276 passed, 0 errors, 3 reference-cap warnings. Effective staging privacy checks passed. |
| Stop point | The Library gate failed when sourcing `release-common.sh` because its `STAGING_LINK` global collided with a read-only gate variable. No rendered privacy probe, candidate isolation verifier, migration timing, rollback/redeploy, local restore, Restic inventory/restore, or staging transaction drill ran. The candidate remained selected on staging; production was not touched. |
| Repository fix | Namespace the Library gate's guard variables and test sourcing `release-common.sh` under all gate read-only declarations. Remove the stale two-SHA resume whitelist; require the selected staging commit to exist in fetched history, be an `origin/main` ancestor, match release metadata, and retain the existing runtime/import-staging checks. |
| Remaining | Rerun the guarded rehearsal from the existing staging candidate. OL-03/07/10/12 remain open. No production promotion. |

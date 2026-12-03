# Operation Ironclad III final report

**Disposition: NO-GO for production promotion and host-staging acceptance.** The source remediation and follow-up cleanup retry fix are merged and hosted-verified. Root-only storage comparison, staging isolation, backups/restores, production config inspection, and host staging remain open. Production was not deployed, restarted, migrated, or modified.

## Release identity

- Verified starting release: `62b57b9fc1d25c2557652d8799e87fc445897308`.
- Remediation candidate SHA: `57686e860890112cd3daa8561215456a5671684b` (PR #14 merge commit; hosted verification passed).
- Starting main checkpoint for this follow-up: 33a19b36ad741446658529935f9ecde395c16373 (PR #21 docs-only host-pause checkpoint). PR #20 (`e295c69b`) added the fresh-staging installer. Follow-up operational tooling PR #22 passed both hosted Verify runs and merged as `c130f3b7` (head `0e5a19de`); it improved restore inventory/timing and staging rollback eligibility without changing the application release candidate. These operational tools are not the application release SHA.
- The separate host staging deployment must use that merged SHA. Promotion to production is prohibited in this operation.

## Verified implementation

- Hardened staging service account, service unit, private network/filesystem boundary, disabled staging cleanup and integrations, and empirical identity probe.
- Release/runtime cleanup preserves active, rollback, protected, and unique mutable data; release retention has an eight-release floor and publication lock protection.
- Manual staging rollback records a tested release only when its configured smoke suite runs; with smoke disabled, it restores health but remains non-promotion-eligible.
- Redacted effective-production-config reporting and local/Restic restore drills with isolated application startup, integrity/schema/record-count checks, and recovery measurements.
- Staging and restore smoke checks cover migration recovery/idempotency/restart, startup and migration timings, resource and database-growth measurements, and the 760-production-versus-752-source catalogue overlay boundary.
- Owner approved preserving existing historical Library aggregates, keeping new Library save/status analytics disabled, and making no scoring or deletion change.

## Repository verification

`npm run verify` completed with exit code 0. Catalog/page generation, structure/generated-artifact checks, deterministic generation (2,501 generated files), 272/273 tool tests (one skip), 735/736 backend tests (one skip), and all required browser smoke segments passed. Hosted full Verify and clean-checkout reproducibility passed on PRs #17 and #18; PR #17's initial push run hit a transient offline service-worker browser timeout and its rerun passed. `git diff --check` passed. Full details are in [operational evidence](./OPERATIONAL-EVIDENCE.md).

These results verify source behavior in isolated local tests. They do not prove host installation, isolation, restoration, or production configuration.

PR #20's fresh-staging installer and recovery changes passed the focused staging/isolation suite (**40/40**), page generation, shell parsing, and `git diff --check` in the isolated worktree. Both hosted Verify runs passed on PR head `b75458d3`; the changes merged as `e295c69b`. The installer has not been run on the host.

## Open host gates

1. Root filesystem remains at 78%. A fresh read-only df reports 370,921,861,120 bytes used and 105,373,773,824 bytes available; approximately 13,700,134,912 bytes (12.8 GiB) must be reclaimed to cross below 75%. The owner reports the unchanged monitor green at 80% and public production health healthy. The unprivileged root du scan reports 346,281,971,712 bytes with 171 permission/IO diagnostics, 24,639,889,408 bytes (22.95 GiB) below df; root-only sizes for Docker and protected system directories remain unavailable. /tmp is 24,346,890,240 bytes and includes protected Atlas recovery plus dirty worktrees and near-duplicate verification snapshots. Four non-Git Cathedral snapshots each occupy about 1.06 GB; they share 1.02–1.04 GB of identical path/content pairwise but their complete trees differ. Five Git verification worktrees occupy 1.06–2.00 GB each and contain 147–149 tracked changes plus 46–48 untracked files. A stale-looking Codex runtime installer archive occupies 383,939,584 bytes (366 MiB), but its recovery value is unknown. Browser caches are tied to installed Playwright consumers; Midas, UV, Codex, package, and project caches remain protected. The root-only inventory is needed before classifying further cleanup. No further host storage cleanup was run. I removed only 364,638,208 bytes of ignored build outputs created by verification in the isolated worktree. See [operational evidence](./OPERATIONAL-EVIDENCE.md) for sizes, duplicate checks, and risks.
2. The installed host still has the old shared staging identity and no production `InaccessiblePaths`, `PrivateNetwork`, or `PrivateIPC` boundary; staging retains baseline `ProtectSystem=strict` and a read-only release mount. Its five-minute `privacy_retention_cleanup` job runs; aggregate log summaries report 34 profile-metadata redactions and zero submission or analytics event/visitor deletions. Staging data provenance remains unverified. PR #20's isolation installer is merged but not installed. No host isolation test or exact-release staging deployment was run because the owner directed this operation to stop after storage verification.
3. No isolated local or offsite application restore drill was run. At the 16:28 CET monitor run, the local backup was 13.15 hours old, integrity `ok`, with zero FK violations. The 04:05 CET Restic job checked repository integrity and verified selected database and catalogue files, with retention disabled; this is not an application restore. Observed backup-point ages were 13.15h local and about 12.4h offsite, while application RTO remains unmeasured. Production detailed health reports Discord integration enabled and running; analytics, authentication, and retention flags still need redacted inspection.
4. Effective production configuration remains unread. Its credential values must stay redacted. Analytics/popularity/integration flags and retention safeguards must be recorded before staging acceptance.
5. Startup migration, transaction recovery, catalogue overlay preservation, memory/database growth, restart, and rollback have not been rehearsed on host staging.

The operator explicitly directed this operation to stop after storage verification; no staging installation or deployment was run after that instruction. See the [OL-01–OL-14 remediation register](./REMEDIATION-REGISTER.md) for per-issue dispositions and the [privileged operator handoff](./PRIVILEGED-OPERATOR-HANDOFF.md) for the consolidated reviewed host batch.

## Decisions and recommendations

- **Resolved:** preserve historical Library aggregates; do not emit new Library save/status analytics; do not change ranking or delete aggregates. Historical cleanup stays disabled.
- **Retention:** keep the existing 90-day importer-copy and 180-day listener-intake policies distinct. Preserve the current raw analytics retention policy; do not activate historical cleanup.
- **Recommendation pending redacted host inspection:** preserve the effective production ingestion and popularity-eligibility settings for this release. Do not broaden scoring eligibility or change ranking in an infrastructure-only remediation.
- No further product decision is required to proceed with isolated staging once the host gates pass. Production deployment requires separate explicit authorization.

## Deployment instruction

After the owner resumes the operation, identify a verifiable source for the remaining disk headroom; the disabled-Snap files are not treated as net reclamation because removal snapshots data. Require disk use below 75% and the unchanged monitor green before staging deployment. Then install staging isolation, deploy the exact application release SHA `57686e860890112cd3daa8561215456a5671684b` only to staging, perform the real local/offsite restore drills, and complete the staged rehearsal and rollback. Never run production promotion commands.

# Operation Ironclad III final report

**Disposition: NO-GO for production promotion and host-staging acceptance.** The source remediation and follow-up cleanup retry fix are merged and hosted-verified. Root-only storage comparison, staging isolation, backups/restores, production config inspection, and host staging remain open. Production was not deployed, restarted, migrated, or modified.

## Release identity

- Verified starting release: `62b57b9fc1d25c2557652d8799e87fc445897308`.
- Remediation candidate SHA: `57686e860890112cd3daa8561215456a5671684b` (PR #14 merge commit; hosted verification passed).
- Main at the latest merged checkpoint: `e295c69b4f6c4ba1f8e00eb4c82946008b27d815` (PR #20 fresh-staging recovery merge). The cleanup retry and staging-installer changes are operational tooling; they are not the application release SHA.
- The separate host staging deployment must use that merged SHA. Promotion to production is prohibited in this operation.

## Verified implementation

- Hardened staging service account, service unit, private network/filesystem boundary, disabled staging cleanup and integrations, and empirical identity probe.
- Release/runtime cleanup preserves active, rollback, protected, and unique mutable data; release retention has an eight-release floor and publication lock protection.
- Redacted effective-production-config reporting and local/Restic restore drills with isolated application startup, integrity/schema/record-count checks, and recovery measurements.
- Staging and restore smoke checks cover migration recovery/idempotency/restart, startup and migration timings, resource and database-growth measurements, and the 760-production-versus-752-source catalogue overlay boundary.
- Owner approved preserving existing historical Library aggregates, keeping new Library save/status analytics disabled, and making no scoring or deletion change.

## Repository verification

`npm run verify` completed with exit code 0. Catalog/page generation, structure/generated-artifact checks, deterministic generation (2,501 generated files), 272/273 tool tests (one skip), 735/736 backend tests (one skip), and all required browser smoke segments passed. Hosted full Verify and clean-checkout reproducibility passed on PRs #17 and #18; PR #17's initial push run hit a transient offline service-worker browser timeout and its rerun passed. `git diff --check` passed. Full details are in [operational evidence](./OPERATIONAL-EVIDENCE.md).

These results verify source behavior in isolated local tests. They do not prove host installation, isolation, restoration, or production configuration.

PR #20's fresh-staging installer and recovery changes passed the focused staging/isolation suite (**40/40**), page generation, shell parsing, and `git diff --check` in the isolated worktree. Both hosted Verify runs passed on PR head `b75458d3`; the changes merged as `e295c69b`. The installer has not been run on the host.

## Open host gates

1. Root filesystem remains 78% used (346 GiB used, 99 GiB available) after removing 22 obsolete release directories (about 13.85 GiB), npm/pip caches, and the reviewed root cleanup. The owner-run apply removed no further runtime directories because remaining candidates contain unique or unverifiable mutable data; apt cache is now 20 KiB. The unchanged monitor reports `Result=success`, `ExecMainStatus=0`, and public production health is healthy. Usage still misses the below-75% objective by about 12.6 GiB. The remaining large areas are `/srv/echo-archives/runtime` (16 GiB), releases (7.1 GiB), protected preflight (4.4 GiB), `/tmp` (23 GiB), `~/.cache` (17 GiB), and `~/.codex` (6.0 GiB). These runtime trees, worktrees, project/Codex caches, journal (2.0 GiB per `journalctl`, 2.5 GiB allocated), and backups were preserved. Seven disabled Snap revision files total 432.2 MiB, but removal creates a retained data/config snapshot, so net reclamation is unknown; bypassing the snapshot was not authorized. None were removed; no other large source was verified safe. See [operational evidence](./OPERATIONAL-EVIDENCE.md) for the itemized storage sizes and risk notes.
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

# Operation Ironclad III final report

**Disposition: NO-GO for production promotion and host-staging acceptance.** The source remediation and follow-up cleanup retry fix are merged and hosted-verified. Root-only storage comparison, staging isolation, backups/restores, production config inspection, and host staging remain open. Production was not deployed, restarted, migrated, or modified.

## Release identity

- Verified starting release: `62b57b9fc1d25c2557652d8799e87fc445897308`.
- Remediation candidate SHA: `57686e860890112cd3daa8561215456a5671684b` (PR #14 merge commit; hosted verification passed).
- Current repository main SHA: `96a13f20a4b34e6af2575562b62ef319cc506910` (PR #16 merge, including PR #15 documentation). The cleanup retry code is operational tooling; it is not the application release SHA.
- The separate host staging deployment must use that merged SHA. Promotion to production is prohibited in this operation.

## Verified implementation

- Hardened staging service account, service unit, private network/filesystem boundary, disabled staging cleanup and integrations, and empirical identity probe.
- Release/runtime cleanup preserves active, rollback, protected, and unique mutable data; release retention has an eight-release floor and publication lock protection.
- Redacted effective-production-config reporting and local/Restic restore drills with isolated application startup, integrity/schema/record-count checks, and recovery measurements.
- Staging and restore smoke checks cover migration recovery/idempotency/restart, startup and migration timings, resource and database-growth measurements, and the 760-production-versus-752-source catalogue overlay boundary.
- Owner approved preserving existing historical Library aggregates, keeping new Library save/status analytics disabled, and making no scoring or deletion change.

## Repository verification

`npm run verify` completed with exit code 0. Catalog/page generation, structure/generated-artifact checks, deterministic generation (2,501 generated files), 272/273 tool tests (one skip), 735/736 backend tests (one skip), and all required browser smoke segments passed. `git diff --check` passed. Full details are in [operational evidence](./OPERATIONAL-EVIDENCE.md).

These results verify source behavior in isolated local tests. They do not prove host installation, isolation, restoration, or production configuration.

## Open host gates

1. Root filesystem is 79% used with 96 GiB available after removing 22 obsolete release directories (about 13.85 GiB) and regenerable npm/pip caches (about 3 GiB). The unchanged monitor timer has since run and logged `PASS`; usage still misses the below-75% objective. Root-only runtime comparison remains pending. Remaining plausible reclaim candidates include 11.57 GiB in orphan runtime snapshots pending integrity-equivalence checks, a 1.5 GiB UV package cache, and 442 MiB of apt downloads. The 4.4 GiB preflight recovery area, `/tmp`, unique work, active data, system journal, and backups remain preserved.
2. Production and staging still share the `echo-archives` account. Staging retains baseline `ProtectSystem=strict` and a read-only release mount, but has no production `InaccessiblePaths`, `PrivateNetwork`, or `PrivateIPC` boundary. No host isolation test or exact-release staging deployment was run.
3. No isolated local or offsite application restore drill was run. At the 16:05 CET recheck, the local backup was 12.77 hours old, integrity `ok`, with zero FK violations. The 04:05 CET Restic job checked repository integrity and verified selected database and catalogue files, with retention disabled; this is not an application restore. Observed backup-point ages were about 12.77h local and 12h offsite, while application RTO remains unmeasured. Production detailed health reports Discord integration enabled and running; analytics, authentication, and retention flags still need redacted inspection.
4. Effective production configuration remains unread. Its credential values must stay redacted. Analytics/popularity/integration flags and retention safeguards must be recorded before staging acceptance.
5. Startup migration, transaction recovery, catalogue overlay preservation, memory/database growth, restart, and rollback have not been rehearsed on host staging.

See the [OL-01–OL-14 remediation register](./REMEDIATION-REGISTER.md) for per-issue dispositions and the [privileged operator handoff](./PRIVILEGED-OPERATOR-HANDOFF.md) for the consolidated reviewed host batch.

## Decisions and recommendations

- **Resolved:** preserve historical Library aggregates; do not emit new Library save/status analytics; do not change ranking or delete aggregates. Historical cleanup stays disabled.
- **Retention:** keep the existing 90-day importer-copy and 180-day listener-intake policies distinct. Preserve the current raw analytics retention policy; do not activate historical cleanup.
- **Recommendation pending redacted host inspection:** preserve the effective production ingestion and popularity-eligibility settings for this release. Do not broaden scoring eligibility or change ranking in an infrastructure-only remediation.
- No further product decision is required to proceed with isolated staging once the host gates pass. Production deployment requires separate explicit authorization.

## Deployment instruction

Use the reviewed storage cleanup in [the operator handoff](./PRIVILEGED-OPERATOR-HANDOFF.md) to compare and prune only duplicate inactive runtime snapshots; require disk use below 75% and the unchanged monitor green before staging deployment. Then install staging isolation, deploy the exact application release SHA `57686e860890112cd3daa8561215456a5671684b` only to staging, perform the real local/offsite restore drills, and complete the staged rehearsal and rollback. Never run production promotion commands.

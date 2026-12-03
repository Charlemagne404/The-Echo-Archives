# Operation Ironclad III final report

**Disposition: NO-GO for production promotion.** The remediation source candidate is locally verified and will be merged through the normal PR workflow. Critical host acceptance gates remain open because interactive root access is required. Production was not deployed, restarted, migrated, or modified.

## Release identity

- Verified starting release: `62b57b9fc1d25c2557652d8799e87fc445897308`.
- Remediation candidate SHA: `57686e860890112cd3daa8561215456a5671684b` (PR #14 merge commit; hosted verification passed).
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

1. Root filesystem is 83% used; the local monitor is failed at its unchanged 80% threshold. No cleanup was applied.
2. Production and staging still share the `echo-archives` account. The installed staging unit lacks the candidate filesystem and network fences. No host isolation test or staging deployment was run.
3. No real local or offsite application restore drill was run. The latest local backup evidence was 8.83 hours old, beyond the six-hour freshness gate.
4. Effective production configuration remains unread. Its credential values must stay redacted. Analytics/popularity/integration flags and retention safeguards must be recorded before staging acceptance.
5. Startup migration, transaction recovery, catalogue overlay preservation, memory/database growth, restart, and rollback have not been rehearsed on host staging.

See the [OL-01–OL-14 remediation register](./REMEDIATION-REGISTER.md) for per-issue dispositions and the [privileged operator handoff](./PRIVILEGED-OPERATOR-HANDOFF.md) for the consolidated reviewed host batch.

## Decisions and recommendations

- **Resolved:** preserve historical Library aggregates; do not emit new Library save/status analytics; do not change ranking or delete aggregates. Historical cleanup stays disabled.
- **Retention:** keep the existing 90-day importer-copy and 180-day listener-intake policies distinct. Preserve the current raw analytics retention policy; do not activate historical cleanup.
- **Recommendation pending redacted host inspection:** preserve the effective production ingestion and popularity-eligibility settings for this release. Do not broaden scoring eligibility or change ranking in an infrastructure-only remediation.
- No further product decision is required to proceed with isolated staging once the host gates pass. Production deployment requires separate explicit authorization.

## Deployment instruction

After the merged remediation SHA and hosted checks are recorded, use that exact SHA in [the operator handoff](./PRIVILEGED-OPERATOR-HANDOFF.md). Run its reviewed storage preview and apply only its protected cleanup candidates; require disk use below 75% and the unchanged monitor green before staging deployment. Then install the staging isolation, deploy that exact SHA only to staging, perform the real local/offsite restore drills, and complete the staged rehearsal and rollback. Never run production promotion commands.

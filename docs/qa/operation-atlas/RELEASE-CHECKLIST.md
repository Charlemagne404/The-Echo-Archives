# Operation Atlas Release Checklist

**Candidate:** `codex/echo-production-readiness-20261202`
**Baseline:** `4656c17f8af5c018b36124af4d4d497db5215eac`
**Validated head:** `d171b20141225b641754b131f731ec005e0e07e3`
**Merged on `main`:** `2de048f5d382a2f566fe927e645f578f6d678b29` via [PR #11](https://github.com/Charlemagne404/The-Echo-Archives/pull/11)
**Production status:** Not deployed by Operation Atlas.

## Candidate validation

- [x] Complete `npm run verify` on the final candidate after all source and generated-file changes; see [VALIDATION-REPORT.md](./VALIDATION-REPORT.md).
- [x] Complete the focused Library/browser regression and security/API route checks; see [VALIDATION-REPORT.md](./VALIDATION-REPORT.md) and [SECURITY-REVIEW.md](./SECURITY-REVIEW.md).
- [x] Rebuild and confirm deterministic generated artifacts from the exact release candidate; see [VALIDATION-REPORT.md](./VALIDATION-REPORT.md).
- [x] Confirm the branch pushed and the same validated tree merged to `main`; the final candidate head and merge commit are recorded above and in [FINAL-REPORT.md](./FINAL-REPORT.md).
- [x] Compare the post-merge canonical working-tree status with the saved pre-integration recovery manifest before cleanup; the 155 tracked modifications and 55 untracked paths are unchanged and preserved.
- [x] Confirm both push and PR GitHub verification runs passed on the exact candidate head; see [VALIDATION-REPORT.md](./VALIDATION-REPORT.md).

## Before any production deployment

- [ ] Positively verify the staging environment uses a separate database, configuration, runtime, and storage with no production dependency. Atlas did not establish an external staging environment; its browser and backend checks used disposable local servers and databases.
- [ ] Rehearse the candidate against a sanitized disposable copy and review the marker-backed SQLite startup migrations. The importer-retention cache-owner migration scans current importer candidates/evidence/sources and writes derived owner-index rows. Estimate migration time and confirm restart behavior before production.
- [ ] Take and verify a restorable production database backup under the normal owner-approved process before any deployment that may run startup migrations.
- [ ] Confirm deployed `ANALYTICS_RETENTION_DAYS` and analytics-retention-table policy with the data owner. Atlas did not inspect production settings or counts.
- [ ] Obtain a product/privacy decision on whether historical Library-derived aggregates should continue to influence lifetime Popular ranking. No historical analytics rows or aggregates were modified.
- [ ] Confirm importer-copy cleanup remains disabled unless separately approved and configured. Keep the 90-day importer-copy and 180-day listener-intake policies distinct; do not run a historical purge as part of deployment.
- [ ] Review exact generated catalogue, sitemap, press screenshot, and API documentation from the merged commit.
- [ ] Confirm deployment operator access, monitored health checks, and the rollback procedure in [ROLLBACK.md](./ROLLBACK.md).

## During an approved deployment

- [ ] Deploy the exact merged commit and record the release identifier.
- [ ] Observe migration logs and startup duration; stop rollout on migration errors or unexpected migration volume.
- [ ] Verify health, browse/search, show detail pages, creator pages, My Shows privacy, public API, RSS/OPML, embeds, MCP, and maintainer authentication.
- [ ] Check CSP, cache headers, CORS/method restrictions, sitemap routes, and error rates.
- [ ] Confirm no retention cleanup, analytics backfill, import cleanup, or historical data operation was triggered beyond reviewed startup migrations.
- [ ] Record post-deploy checks and any follow-up issues.

## Explicitly out of scope

- Production deployment, service restarts, production migrations, production DB/environment changes, network/DNS/Cloudflare changes, analytics/community data changes, and historical cleanup were not performed by Atlas.

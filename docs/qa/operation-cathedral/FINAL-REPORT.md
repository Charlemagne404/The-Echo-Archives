# Operation Cathedral — Final Report

**Date:** 2026-12-02
**Repository state:** `main`, dirty and uncommitted; no integration or deployment performed.

## Executive summary

Operation Cathedral completed 69 recorded engineering cycles across Echo Archives reliability, submission handling, importer/publisher safety, discovery, catalogue quality, operational recovery, and performance measurement. The owner then closed the improvement phase. This report ends the operation; it does not authorize Cycle 70, integration, production cleanup, or deployment.

The final retention correction is explicit: importer submission copies use a fixed 90-day period after valid terminal workflow closure. The separate listener-intake personal-data policy remains 180 days. The importer cleanup flag is still off, and no historical or production cleanup was run.

The final review found one missing generated-artifact group in the off-site backup staging inventory and added `data/entities.json`, `data/entity-graph.json`, and `data/runtime-evidence.json`, with test and runbook coverage. Independent backend, discovery/performance, and operations/security reviews found no additional closeout blocker.

The final isolated `npm run verify` log shows every stage passing, including content/link validation, 265 tool tests with one environment-dependent skip, 720 backend serial tests, and 124 required browser smoke checks. The parent shell session expired before returning its final exit code. This report records the stage results and that limitation. Local verification does not establish production readiness.

## Engineering accomplishments

### Submissions, privacy, and moderation

- Added retry-safe submission idempotency, payload conflict detection, bounded retention of browser retry fingerprints, and stable event identifiers for retryable notifications.
- Improved submission lifecycle/event handling, source attribution, maintainer request checks, and moderation/review flows. Added coverage for public submission, creator verification, corrections, reviews, retries, and history.
- Kept intake records, importer copies, and publication artifacts under separate retention and dependency rules. Read-only retention inventory reports aggregate findings without exposing record IDs or filenames.
- Cleanup remains opt-in and disabled by default. Unknown legacy provenance remains protected rather than inferred.

### Importer and publisher reliability

- Fenced expired/reclaimed jobs from stale writes and bounded terminalization of exhausted leases. Protected per-claim staged covers from competing workers.
- Pinned runtime roots at process startup and tightened path/symlink handling so a release switch cannot redirect a running publisher or importer.
- Strengthened publication transaction, recovery-journal, artifact-inventory, and failure handling. Incomplete or unclassified publisher state fails closed for retention.
- Added field-origin evidence for new submission handoffs; known submission copies can be redacted separately from independently supported values. Legacy rows without trustworthy origin or closure evidence are retained.

### Discovery, catalogue, and user experience

- Added source-backed corrections to selected catalogue metadata and entity profiles while preserving editorial ratings and review tiers. Improved checks for episode-count scope, runtime comparisons, format/genre evidence, and managed metadata provenance.
- Improved public catalogue route boundaries and entity/show relationships. Search keeps working when collection data is unavailable, and public discovery indexes refresh with runtime evidence.
- Tuned similarity-index reuse and public-match candidate processing while preserving scoring, tie breaks, reasons, and output ordering in tested comparisons. Added route, catalog-scale, and relevance-review diagnostics.
- Improved submission, review, creator, browse, mobile, and listener-library flows with focused browser and accessibility coverage. Prepared blinded relevance packets; no human judgments have been collected.

### Operations, backup, and observability

- Hardened off-site backup authorization handoff, locking, bounded process termination/output, protected staging, restore verification, and failure behavior. Pruning remains authorization-gated and defaults to no-prune.
- Completed the generated-output inventory review and added the three missing entity/runtime data artifacts to backup staging and its regression assertions.
- Expanded monitoring, maintenance, and recovery documentation and local tooling. No timer was enabled, no privileged host install was run, and no production Restic repository was accessed.

## Important architectural changes

- Public catalog routes now have a narrower router factory and explicit dependencies rather than relying on the full mutable server state.
- A shared runtime-root resolver pins the active application and staging locations at startup. Existing processes remain attached to their selected release when the `current` symlink changes.
- Importer cleanup has a separate source-aware policy, durable bounded inventory, and dependency checks across candidates, jobs, submissions, caches, run inputs, and publisher artifacts. It does not inherit the listener-intake cutoff.
- Publisher artifacts are inventoried and redacted through known typed structures. Mixed/shared plans are kept intact until every affected dependency is eligible; unreadable, incomplete, oversized, or unfinished-recovery states hold cleanup.
- Off-site backup staging now includes the generated entity graph and runtime evidence outputs as well as entity data. The workflow retains an explicit authorization check before any pruning path.

## Reliability and security

Verified locally: stale worker fencing, submission deduplication, recovery journals, publication artifact checks, symlink/path boundaries, maintainer request-origin checks, bounded backup child-process handling, authorization revalidation, and restore-workflow fixtures. Retention protections cover active/shared candidates, published candidates and provenance, unresolved accepted submissions, active jobs/handoffs, shared caches/plans, unavailable locks, and unfinished or unknown publisher recovery.

The final operations review checked the full generated catalogue-output set against the off-site backup inventory. It found exactly three omissions, which were fixed and covered by `tools/test/operations.test.js`.

These are local code and fixture results. There was no production database access, host/physical restore rehearsal, privileged service/timer change, live backup operation, security exercise against the deployed service, or external traffic observation.

## Discovery and performance

All measurements below are bounded local measurements, not service-level objectives or production capacity claims.

### Synthetic scale

The 2026-12-02 synthetic benchmark used Linux x64, Node 22.23.4, an Intel i5-9400F, six logical CPUs, and a deterministic corpus of 25,000 shows, 1,250 collections, and 1,250 entities. Three repeated runs measured median catalogue loading of 5,049.65 ms, artifact generation of 1,706.15 ms, Discovery startup of 4,030.24 ms, and peak RSS of 2.63 GB. With three warm-ups and 20 measured samples per query in each of three processes, the broad `synthetic creator` query returned all 25,000 records and averaged 1,486.76–1,514.87 ms per run; its nearest-rank p95 ranged from 1,525.13 to 1,584.64 ms. This broad all-results query is not representative of every search.

One Chromium sample at 390 × 844 measured 2,616.60 ms to hydrate the synthetic 25,000-record search index; the compact local HTTP response was 33,464,781 bytes and took 136.60 ms. This was one uncompressed local-path measurement without TLS, CDN, production compression, or repeated browser samples.

### Authored catalogue and local route samples

The authored delivery benchmark used an isolated copy of the 752-show, 54-collection catalogue, a temporary SQLite database, local Caddy with the repository gzip/zstd directives, and Chromium. Three warm-ups and 20 serial requests were used for each of four selected show pages. Full-response median/p95 values ranged from 3.76/4.40 ms to 7.91/11.23 ms; a 24-request, concurrency-eight burst to the largest selected full-review page measured 32.33 ms median, 53.86 ms p95, and 57 ms maximum. These tests did not include TLS, Cloudflare, internet round trips, or sustained production traffic.

The bounded mixed local backend profile returned 500/500 HTTP 200 responses at 95.2 requests/second, with p50 124.2 ms, p95 775.9 ms, and p99 4,444.7 ms. Of those requests, 129 first-visit show pages had p95 4,342 ms; 371 repeat visits had p95 297.7 ms. The large first-visit tail remains visible; the single-run comparison with earlier profiles is too noisy to support a production latency claim.

### Optimization evidence and limits

A sampled local 32-request CPU profile measured `compareShows` self-time at 123.59 ms before and 104.16 ms after a candidate-processing change; sampled garbage-collector self-time moved from 84.51 ms to 43.28 ms. These are profiler samples with run-to-run noise, not request latency or retained-memory guarantees. A comparable earlier renderer sample measured first-use similarity p50 at 31.54 ms before and 28.31 ms after bounded normalization reuse (30 observations per side); the roughly 10% median difference is directional and does not establish an end-to-end improvement. A selector comparison measured a paired median 0.02 ms difference, too small to justify another optimization.

Recommendation score/order parity was checked in targeted synthetic/full-catalog comparisons in several cycles. No ranking change was made. The prepared blind evaluation covers 57 query cases, 251 candidates, and three reviewers, but reviewer judgments are outstanding. No claim about improved recommendation relevance is made.

## Submission and retention

### Listener intake — 180 days

The listener-intake policy remains 180 days for its applicable submission personal-data lifecycle. It is controlled by its own configuration and governs intake rows/events under that policy.

### Importer submission copies — 90 days after valid closure

The final owner-approved importer policy is fixed at **90 days after explicit valid terminal closure** (`duplicate` or `rejected` with a trustworthy `closed_at`). This is not the listener-intake policy and is not configurable through the importer retention call. A closed-to-closed status edit preserves the original closure clock; reopening clears it; a later valid closure starts a new clock. Legacy rows without trustworthy closure evidence are not eligible.

Redaction is field-specific and dependency-aware. New submission handoffs mark copied values as submission-origin evidence; independently supported values and maintainer notes survive. Active and shared candidates, published candidates/metadata and necessary publication provenance, unresolved accepted submissions, active jobs/handoffs, shared cache/run/plan dependencies, and any unfinished or unknown publisher recovery are protected. A missing publisher lock, incomplete inventory, unclassified artifact, or exceeded scan/plan budget fails closed.

Source submission IDs remain only when a documented operational need exists and the source/provenance is privacy-safe. Otherwise redundant IDs are cleared from candidate data, events, jobs, cache identity, run inputs, and artifacts. Historical cleanup has not been run and requires separate explicit authorization. `IMPORT_SUBMISSION_COPY_RETENTION_ENABLED` remains false; no automatic cleanup was enabled in this operation. Dry-run inventory and bounded cleanup mechanisms remain available for future review.

Focused final coverage passed for 90-day eligibility, 89-day protection, rejection of non-90-day overrides, field-level origin, active/shared/published holds, privacy-safe IDs, publisher artifact handling, and recovery/lock/inventory holds.

## Verification

**Verification date:** 2026-12-02. Final full verification ran in `/tmp/echo-archives-cathedral-final-20261202`, an isolated copy to keep generated output away from the shared dirty worktree. The copy excluded `.git`, `.env*`, and live SQLite/WAL/SHM state, and used the existing backend dependency tree.

| Command/check | Result on final code |
| --- | --- |
| `npm --prefix backend run test:data-retention` | Passed, 33/33 |
| `npm --prefix backend run test:import-retention-audit` | Passed, 18/18 |
| `npm --prefix backend run test:submission-history` | Passed, 101/101 |
| `node --test tools/test/operations.test.js` | Passed, 18/18; includes the three backup inventory artifacts |
| `npm run validate:data` | Passed: 752 shows, 54 collections, 0 content-integrity errors; relationship type/role warnings remain |
| `npm run verify` stages | Catalogue/page build; structure and release-artifact checks; generated-page validation passed for 170 pages, while its Git-boundary subcheck was skipped because the isolated copy had no `.git`; tools 265 passed, 1 environment-dependent skip, 0 failed; deterministic build 2,493 outputs, SHA-256 `f18e08eaf3f0eb1df51ec540a7584c2e49f9144c9ce70c7e9a25ef241227ab65`; data validation; links for 18 public pages, all shows and collections; backend serial 720/720; required browser smoke 124/124 with no skips — all executed stage output passed |
| Full `npm run verify` parent exit code | **Not captured.** The exec session expired after the complete successful stage output. No failure appears in the log and no process remains. No expensive rerun was made solely to recover this shell status. |
| Latest standalone `npm run test:normal` | Completed before the final 90-day constant correction; exit 0, tools 265 passed with one environment-dependent skip and backend serial 720/720. Not used alone as final-code evidence. |
| `git diff --check` | Passed after closeout documentation was written |

The full verify log is `/tmp/echo-cathedral-final-verify.log`; the standalone normal-suite log is `/tmp/echo-cathedral-cycle69-test-normal.log`. The earlier standalone run is clearly distinguished from final-code verification above. The final `npm run verify` stage outputs cover the corrected importer cutoff and backup inventory.

## Remaining issues

### Genuine outstanding bugs or data errors

- The latest recorded read-only `npm run report:collection-catalogue` audit (cycle 68) found five rule-membership drift errors. No catalogue-rule change was made during closeout. This needs a separate data-owner review before changing membership.

### Known technical debt and warnings

- `npm run check:structure` continues to report existing soft source/style file-size and referenced-cover size warnings.
- Catalogue validation continues to report advisory entity-type/relationship-role mismatches and some duplicate multi-role relationships. They were not source-reviewed or broadly rewritten during closeout.
- The strict discovery benchmark retains its frozen observation baseline; an earlier strict run exited 2 solely for pinned catalogue-fingerprint drift while the frozen observations remained unchanged. Do not silently refresh the baseline.
- Performance reports are bounded and partly synthetic. There is no agreed performance budget or traffic-derived concurrency model.
- Legacy importer records with unknown or mixed field origin and untrustworthy closure timestamps remain protected. Their history cannot safely be inferred from current links alone.

### Deferred improvements

- Collect and resolve the prepared blind listener relevance judgments before making relevance-quality claims or changing public ranking.
- Review the five collection rule-membership drift errors and the advisory entity relationship/source warnings with the relevant data owner.
- Any further search, similarity, or first-visit route optimization is deferred; the final evidence does not justify another campaign.
- Broader metadata enrichment, repository structure cleanup, and performance-budget work remain future backlog items, not Cathedral closeout work.

### Owner decisions required

- Approve any historical importer-copy cleanup and any change to `IMPORT_SUBMISSION_COPY_RETENTION_ENABLED`; this report does not authorize either.
- Decide whether and when to activate root-owned off-site backup retention or timers after reviewing the authorization file, installation state, and restore evidence.
- Review the integration boundary and choose a future merge/deploy plan. No commit, push, merge, or deployment is included here.
- Preserve source submission IDs only for a documented operational need and only when their retention remains privacy-safe.

### Physical or privileged operational checks

- Run a real host backup/restore rehearsal against the owner-selected environment and repository, including restart/recovery behavior, permissions, and failure alerts.
- Confirm installed root-owned configuration, service/timer state, backup destination, repository policy, and host-level recovery access. These were not inspected or changed here.
- Validate production traffic, browser behavior, TLS/proxy/CDN path, sustained concurrency, and live service health before making any production-readiness claim.

## Integration and deployment readiness

**Not production-ready or integrated.** Local isolated verification supports handoff of the code for future review only. The repository is on `main` with a large dirty working tree, and there is no file-level baseline manifest showing which paths were dirty before Cathedral. Therefore the current path set cannot be safely labelled as Cathedral-only, and no clean integration patch was produced.

Before a future integration, the owner should first preserve the existing WIP and establish the intended baseline, separate the approved Cathedral changes into a dedicated branch/worktree, review that exact diff, rerun `npm run verify` there with an observable exit code, and make any staging/deployment decision separately. Generated catalogue/page artifacts must be built and checked in that isolated candidate. Production retention, backup pruning, service/timer activation, and deployment each require their own owner decision and operational validation.

No reset, clean, stash, commit, push, merge, deployment, production mutation, or live cleanup occurred. The complete final `git status --short --untracked-files=all` path inventory follows. It records the current dirty tree only; it does not assert that every listed path originated in Cathedral.

### Final worktree inventory

```text
 M backend/README.md
 M backend/lib/config.js
 M backend/lib/entity-page-render.js
 M backend/lib/public-page-render.js
 M backend/lib/routes/maintainer-routes.js
 M backend/lib/routes/submission-routes.js
 M backend/lib/services/collection-service.js
 M backend/lib/services/data-retention-service.js
 M backend/lib/services/echo-publisher.js
 M backend/lib/services/import-service.js
 M backend/lib/services/published-listener-review-service.js
 M backend/lib/services/submission-service.js
 M backend/lib/show-page-render.js
 M backend/lib/store/database.js
 M backend/lib/store/import-store.js
 M backend/lib/store/published-listener-review-store.js
 M backend/lib/store/submission-store.js
 M backend/package.json
 M backend/server.js
 M backend/test/accessibility.smoke.js
 M backend/test/browser.smoke.js
 M backend/test/catalog-tooling.test.js
 M backend/test/chat-submit-flow.smoke.js
 M backend/test/collection-service.test.js
 M backend/test/community-rating-flow.smoke.js
 M backend/test/community-routes.test.js
 M backend/test/creator-flow.smoke.js
 M backend/test/data-retention.test.js
 M backend/test/database-migration-recovery.test.js
 M backend/test/discovery-stability.smoke.js
 M backend/test/echo-publisher.test.js
 M backend/test/entities.test.js
 M backend/test/entity-directory.smoke.js
 M backend/test/entity-graph-report.test.js
 M backend/test/home-browse.smoke.js
 M backend/test/import-service.test.js
 M backend/test/import-store-v2.test.js
 M backend/test/listener-library-product.smoke.js
 M backend/test/maintainer-queue.smoke.js
 M backend/test/maintainer.test.js
 M backend/test/mobile-launch.smoke.js
 M backend/test/public-routes.test.js
 M backend/test/published-listener-review.test.js
 M backend/test/scraping-mitigation.test.js
 M backend/test/show-page-render.test.js
 M backend/test/similarity.test.js
 M backend/test/submissions.test.js
 M catalog-src/entities.json
 M catalog-src/shows/a-voice-from-darkness.json
 M catalog-src/shows/afflicted.json
 M catalog-src/shows/badlands-cola.json
 M catalog-src/shows/captain-kayato-and-the-catsairs.json
 M catalog-src/shows/desert-skies.json
 M catalog-src/shows/edict-zero-fis.json
 M catalog-src/shows/frequency-a-sci-fi-horror-audio-drama.json
 M catalog-src/shows/hannahpocalypse.json
 M catalog-src/shows/hi-nay.json
 M catalog-src/shows/malevolent.json
 M catalog-src/shows/the-sherwood-society.json
 M chat.css
 M collections.css
 M creators.css
 M data/archive-stats.json
 M data/collections.json
 M data/entities.json
 M data/entity-graph.json
 M data/runtime-evidence.json
 M data/search-index.json
 M data/shows.json
 M deploy/COMPLETE_LAUNCH_MAINTENANCE.md
 M deploy/DISASTER_RECOVERY.md
 M deploy/MONITORING_PLAN.md
 M deploy/OFF_HOST_BACKUP_PLAN.md
 M deploy/bootstrap-echo-archives.sh
 M deploy/check-echo-archives-production.sh
 M deploy/complete-launch-maintenance.sh
 M deploy/complete-pi-backup-setup.sh
 M deploy/echo-archives-offsite-backup.service
 M deploy/echo-archives-offsite-backup.sh
 M detail.css
 M docs/2.0/discovery-benchmark/README.md
 M docs/ARCHITECTURE.md
 M docs/CREATORS.md
 M docs/CURRENT_STATE.md
 M docs/OPERATIONS.md
 M docs/ROADMAP.md
 M docs/generated/catalog-status.md
 M docs/qa/2026-09-29-catalogue-scale.md
 M home.css
 M info.css
 M maintainer.css
 M package.json
 M script.js
 M shared/app/app.js
 M shared/app/community/detail-widget.js
 M shared/app/community/turnstile.js
 M shared/app/data.js
 M shared/app/library/integration.js
 M shared/app/maintainer-import/page-helpers.js
 M shared/app/maintainer-import/workflow.js
 M shared/app/maintainer/page-helpers.js
 M shared/app/maintainer/render.js
 M shared/app/pages/collections.js
 M shared/app/pages/creators.js
 M shared/app/pages/home.js
 M shared/app/pages/home/data-load.js
 M shared/app/pages/home/discovery.js
 M shared/app/pages/home/results.js
 M shared/app/pages/home/search-cache.js
 M shared/app/pages/maintainer-imports.js
 M shared/app/pages/maintainer.js
 M shared/app/pages/show.js
 M shared/app/pages/submit.js
 M shared/app/pages/submit/ui.js
 M shared/app/render-show/hero.js
 M shared/app/submit/api.js
 M shared/app/submit/config/modes/creator-verification.js
 M shared/app/submit/config/modes/show.js
 M shared/app/submit/config/options.js
 M shared/app/submit/render/choice-fields.js
 M shared/app/submit/render/modes/correction.js
 M shared/app/submit/search.js
 M shared/app/submit/state.js
 M shared/archive-entities.js
 M shared/archive-similarity.js
 M shared/styles/base/responsive-robustness.css
 M shared/styles/show/sections/03-layout-links.css
 M shared/styles/show/sections/04-community.css
 M shared/styles/show/sections/05-responsive.css
 M shared/styles/show/sections/06-launch-polish.css
 M site-src/page-manifest.json
 M site-src/pages/creator-standards.html
 M site-src/pages/for-creators.html
 M site-src/pages/index.html
 M sitemap.xml
 M style.css
 M submit.css
 M sw.js
 M tools/backup-database.js
 M tools/benchmark-catalog-scale.js
 M tools/benchmark-public-load.js
 M tools/build-pages.js
 M tools/lib/catalog-artifacts.js
 M tools/lib/catalog-publication-transaction.js
 M tools/lib/discovery-golden-benchmark.js
 M tools/lib/metadata-quality-report.js
 M tools/report-discovery-benchmark.js
 M tools/test/better-stack-monitoring.test.js
 M tools/test/catalog-scale.test.js
 M tools/test/complete-launch-maintenance.test.js
 M tools/test/discovery-golden-benchmark.test.js
 M tools/test/home-search-cache-portability.test.js
 M tools/test/metadata-quality-report.test.js
 M tools/test/monitoring.test.js
 M tools/test/operations.test.js
?? backend/lib/import-retention-audit-common.js
?? backend/lib/import-retention-audit-database.js
?? backend/lib/import-retention-audit-runtime.js
?? backend/lib/import-submission-copy-artifact-redaction.js
?? backend/lib/maintainer-request-origin.js
?? backend/lib/routes/public-catalog-routes.js
?? backend/lib/runtime-roots.js
?? backend/lib/store/submission-event-store.js
?? backend/scripts/import-retention-audit.js
?? backend/test/creator-experience.test.js
?? backend/test/import-retention-audit.test.js
?? backend/test/import-submission-copy-retention.test.js
?? backend/test/maintainer-request-origin.test.js
?? backend/test/public-catalog-router.test.js
?? backend/test/runtime-roots.test.js
?? backend/test/submission-idempotency.test.js
?? deploy/echo-archives-offsite-backup-retention.conf
?? deploy/offsite-backup-workflow.js
?? deploy/rollback-pi-backup-install.sh
?? deploy/verify-echo-archives-offsite-restore.sh
?? docs/2.0/discovery-benchmark/relevance-annotation-v1.md
?? docs/2.0/discovery-benchmark/relevance-judgments.v1.schema.json
?? docs/2.0/discovery-benchmark/relevance-review-responses.v1.schema.json
?? docs/qa/operation-cathedral/FINAL-REPORT.md
?? docs/qa/operation-cathedral/PROGRESS.md
?? docs/qa/operation-cathedral/authored-delivery-benchmark-2026-12-02.md
?? docs/qa/operation-cathedral/backend-heap-gc-benchmark-2026-12-02.md
?? docs/qa/operation-cathedral/catalog-scale-baseline-2026-12-02.md
?? docs/qa/operation-cathedral/show-route-benchmark-2026-12-02.md
?? docs/qa/operations/2026-11-29-operation-ironclad-backup-recovery.md
?? docs/qa/operations/2026-11-29-operation-ironclad-host-audit.md
?? docs/qa/operations/2026-11-29-operation-ironclad-remediation-plan.md
?? docs/research/assets/booki-competitive-teardown/booki-audiobook-services-desktop-1440x900.png
?? docs/research/assets/booki-competitive-teardown/booki-book-detail-harry-potter-1440x900.png
?? docs/research/assets/booki-competitive-teardown/booki-home-desktop-1440x900.png
?? docs/research/assets/booki-competitive-teardown/booki-home-mobile-390x844.png
?? docs/research/assets/booki-competitive-teardown/booki-search-dune-desktop-1440x900.png
?? docs/research/assets/booki-competitive-teardown/echo-home-desktop-1440x900.png
?? docs/research/assets/booki-competitive-teardown/echo-home-mobile-390x844.png
?? docs/research/booki-competitive-teardown-2026-12-02.md
?? shared/app/community/detail-summary.js
?? shared/app/community/rating-writer-state.js
?? shared/app/pages/home/empty-state.js
?? shared/app/submit/idempotency.js
?? tools/benchmark-backend-memory.js
?? tools/benchmark-show-detail.js
?? tools/benchmark-show-route.js
?? tools/lib/discovery-relevance-packets.js
?? tools/prepare-discovery-relevance.js
?? tools/resolve-discovery-relevance-responses.js
?? tools/test/benchmark-backend-memory.test.js
?? tools/test/benchmark-show-detail.test.js
?? tools/test/discovery-relevance-packets.test.js
?? tools/test/offsite-backup-workflow.test.js
?? tools/test/show-route-benchmark.test.js
```

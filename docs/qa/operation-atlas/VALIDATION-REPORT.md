# Operation Atlas Validation Report

**Date:** 2026-12-03
**Baseline:** `4656c17f8af5c018b36124af4d4d497db5215eac`
**Candidate:** `codex/echo-production-readiness-20261202` in `/tmp/echo-archives-operation-atlas-20261202`
**Validated candidate head:** `d171b20141225b641754b131f731ec005e0e07e3`
**Integration merge:** `2de048f5d382a2f566fe927e645f578f6d678b29` (PR #11)
**Earlier source-fix commit:** `86470566` (`fix: close Atlas validation gaps`), followed by the hermetic browser-capture and back-to-top wait fixes in the final PR head.
**Production status:** Not deployed.

## Validation environment and scope

Validation ran on Linux x64 with Node `v22.23.4`, an Intel Core i5-9400F (6 logical CPUs), and 15.5 GiB system memory. Candidate checks used the isolated integration worktree, disposable SQLite databases, loopback-only servers, synthetic fixtures, and Chromium at a 390×844 mobile viewport. No production service, database, environment file, network configuration, or analytics/community dataset was accessed or changed. External staging isolation was not established.

## Full candidate verification

`npm run verify` completed successfully on the final source and generated candidate tree (exit 0). The command ran catalog/page builds, structure and generated-output checks, release-artifact validation, all tool and backend tests, build determinism, link checks, and required browser smoke suites.

| Check | Result |
| --- | --- |
| Build and generated artifacts | Passed; `build:pages` reused all 939 social cards. |
| Structure | Passed with nonblocking soft-limit warnings for long source/CSS files and referenced cover images above 500 KB. |
| Release artifact | Passed: 752 published shows, 54 collections, 752 search records, 132 entities, 72 indexable entities, no unlinked shows, zero artifact warnings. |
| Data validation | 0 content integrity errors; 9 review companions. The validator reported 54 source-backed entity-role review warnings and these remain editorial follow-up items. |
| Public link checks | Passed across 18 public pages, 752 shows, and 54 collections. |
| Tool tests | 267 total: 266 passed, 1 skipped, 0 failed. |
| Backend serial tests | 731 total: 730 passed, 1 skipped, 0 failed. |
| Required browser suites | 17 suites, 125 tests: 125 passed, 0 failed, 0 skipped. |
| Build determinism | Passed for 2,501 generated files; SHA-256 `712eb4068654bac1a0fca31226894cd3f27a2ea4b7b0c0544582c4da48cbf8a2`. |

The final required browser runs covered accessibility, creator flow, responsive cards/navigation, public pages, show pages, collection pages, Library/My Shows, route smoke, and submission flows. The focused accessibility/creator/browser regression rerun passed 37/37. A separate Library product check passed 5/5; targeted render, SEO, sitemap, analytics, and browse-state tests passed 40/40.

The first full browser pass found four integration mismatches. They were resolved by making developer code samples keyboard-focusable, removing a duplicated creator FAQ block, asserting creator-specific trust text and page metrics, and matching the mobile hero assertion to the existing compact full-page layout. The final full verification passed after those changes.

GitHub's first clean-check run found that the growth browser test rewrote the tracked press screenshot, even though its assertions passed. The test now saves the verification capture under its disposable test directory and separately checks that the packaged press image exists. A subsequent PR-triggered run also exposed a timing race in the back-to-top smoke test: it waited for `scrollY` to change before checking computed opacity, but the scroll handler had not updated the desktop control yet. The test now waits for the control's visible opacity on desktop, as it already does for the mobile state. Both focused browser tests passed (1/1 each), and a second full local `npm run verify` passed after both test-harness fixes. The final candidate head passed both GitHub verification runs: push run `47012153377` and PR run `47012160643`. Each completed the full verification step and clean-checkout reproduction successfully. The PR run reported one nonblocking warning: `actions/checkout@v4` and `actions/setup-node@v4` declare Node 20 metadata while the GitHub runner forced Node 24. No test or check failed.

## Mixed public-route load: baseline and candidate

The same built-tree command, `npm run test:load` (`mixed`, 32 concurrent requests, 500 total requests), ran twice on each tree. Baseline generated pages were built first; an initial unbuilt baseline attempt was excluded because the generated `show.html` route template was absent. All measured requests returned HTTP 200 with no SEO or broken-route failures.

| Tree | Startup (ms) | Throughput (req/s) | p50 (ms) | p95 (ms) | p99 (ms) | Final server RSS (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline run 1 | 1,558.2 | 78.6 | 125.3 | 992.8 | 5,577.1 | 472.9 |
| Baseline run 2 | 1,558.7 | 77.7 | 128.6 | 1,057.0 | 5,607.8 | 538.2 |
| Candidate run 1 | 1,655.5 | 119.0 | 84.1 | 636.1 | 3,763.9 | 352.8 |
| Candidate run 2 | 1,758.1 | 118.0 | 100.4 | 690.6 | 1,434.5 | 346.4 |
| Two-run average | Baseline 1,558.5 / candidate 1,706.8 | Baseline 78.2 / candidate 118.5 | Baseline 127.0 / candidate 92.3 | Baseline 1,024.9 / candidate 663.4 | Baseline 5,592.5 / candidate 2,599.2 | Baseline 505.6 / candidate 349.6 |

The candidate sitemap exposes three more routes than the baseline (887 versus 884), and the workload samples against each tree's own built sitemap. Local timings are directional measurements rather than production SLO evidence. Candidate startup was slower in both runs; the first uncached show-page requests also had multi-second tails under concurrent cold load, while repeat visits were much faster. Keep cold page generation and startup in view when planning capacity or warm-up behavior.

## Synthetic 25,000-show scale and mobile profile

`npm run benchmark:catalog-scale -- --sizes=25000 --page-samples=30 --browser --json` ran once on each tree with the same deterministic, invented cohort fixture. The benchmark confirmed `authoredCatalogueModified: false`; generated temporary fixture files were removed after each run.

| Metric | Baseline | Candidate |
| --- | ---: | ---: |
| Catalog load | 5,070 ms | 5,040 ms |
| Backend state-build components total | 7,943 ms | 7,902 ms |
| Repeated reference-query search average / p95 | 81.0 / 152.9 ms | 60.8 / 61.5 ms |
| All four benchmark search queries average / p95 | 436.4 / 1,466.8 ms | 427.3 / 1,455.2 ms |
| Reference indexed-search speedup over exhaustive scan | 24.38× | 24.74× |
| Peak RSS after all scale operations | 1,997 MiB | 1,974 MiB |
| Peak JS heap after all scale operations | 1,741 MiB | 1,735 MiB |
| Browser JSON parse / hydrate / search | 112.5 / 2,628.5 / 83.4 ms | 101.1 / 2,609.8 / 85.0 ms |
| Browser heap / 24-card DOM render | 212 / 10.5 ms | 199 / 10.5 ms |

The synthetic 25k profile is intentionally much larger than the 752-show release catalog and peaks near 2 GiB RSS because it builds multiple indexes and reports in one process. Its mobile browser run stayed at 390 px document width for a 390 px viewport with no horizontal overflow; the 24-card grid used 167 px cards. The results are close between trees and do not establish 25k-show production capacity.

The candidate-only 25k show-route profile (`npm run benchmark:show-route -- --size=25000 --requests=20 --warmup-requests=3 --json`) returned HTTP 200 for all measured requests. After 8,504 ms startup, sampled server RSS was 827–838 MiB. For 20 serial requests, time to headers averaged 2.35 ms (median 2.24, p95 2.74); complete 54,643-byte responses averaged 2.55 ms (median 2.43, p95 3.02). The standalone command is not registered in the baseline `package.json`, so cross-tree route comparison uses the mixed-load benchmark above.

## Candidate memory and GC profile

`npm run benchmark:backend-memory -- mixed 16 300 10` returned HTTP 200 for all 300 requests at concurrency 16. Startup was 1,765.9 ms and the request window was 3,756.2 ms. The local backend sampled at 276 MiB RSS / 164 MiB heap before load and 364 MiB RSS / 215 MiB heap after load. After explicit GC, it settled at 307 MiB RSS / 94 MiB heap; samples remained stable across the 10-second post-GC idle window. Observed GC duration through the load was 263.5 ms, rising to 290.4 ms after forced collection. This is a candidate-only profile; the benchmark script is not part of the baseline scripts.

## Data, privacy, and remaining limits

- The only migration execution in validation used disposable local databases. No production migration or retention cleanup ran.
- Legacy Library-derived analytics rows and daily aggregates were not read or modified. Existing aggregate events can still influence lifetime Popular ranking; a data-owner decision is required before changing that behavior.
- The production `ANALYTICS_RETENTION_DAYS` override and live analytics-retention table were not inspected.
- The 54 entity-role warnings are source-backed relationship review items; integrity validation reported no errors. They remain visible follow-up work rather than facts that this release claims to resolve.
- No live penetration test, external staging rehearsal, physical-device run, or production performance test was performed.
- The retention/cache-owner migration was exercised only against disposable databases. Its production duration and restart behavior remain deployment checks.

See [DATA-AND-PRIVACY.md](./DATA-AND-PRIVACY.md), [SECURITY-REVIEW.md](./SECURITY-REVIEW.md), and [RELEASE-CHECKLIST.md](./RELEASE-CHECKLIST.md) for the corresponding control reviews and owner actions.

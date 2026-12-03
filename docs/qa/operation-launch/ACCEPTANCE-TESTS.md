# Operation Launch acceptance tests

**Date:** 2026-12-03. All application-level writes described here used disposable local SQLite data and synthetic values. No candidate was deployed to the host's staging or production service.

## Release and full verification

The exact hosted `main` baseline `0f40f8020dc3c97a2cd3161140ff42d6a86a4d24` was built in a clean detached worktree. The Operation Launch branch adds only workflow action versions, the staging systemd template, and regression assertions; it does not change application/catalogue code. After those source changes, `npm run verify` exited 0.

| Check | Result |
| --- | --- |
| Build and generated artifacts | Passed; 752 shows, 54 collections, 9 review companions; 939 social cards reused |
| Structure / release-artifact | Passed; documented soft warnings for long source/CSS files and several cover files over 500 KB |
| Data integrity | 0 content integrity errors; 54 source-backed entity-role review warnings remain |
| Tool tests | 267 total: 266 passed, 1 skipped, 0 failed |
| Backend serial tests | 731 total: 730 passed, 1 skipped, 0 failed |
| Build determinism | Passed for 2,501 generated files; SHA-256 `712eb4068654bac1a0fca31226894cd3f27a2ea4b7b0c0544582c4da48cbf8a2` |
| Required Chromium smoke | Required browser run completed, exit 0; responsive, accessibility, browse/search/filter, show, creator, collection, submission, review, maintainer, and Library suites passed |
| Focused operations regression | Passed, including staging path/process-fence assertions |
| Systemd syntax | `systemd-analyze verify deploy/echo-archives-staging.service` passed |
| Security suite | 56/56 passed on repeat |
| Dependency audit | `npm audit` and `npm audit --omit=dev`: 0 vulnerabilities |

Two skips were inspected. The tooling test requiring a root-owned sticky-directory fixture skips for this non-root operator; it was not treated as a pass. The backend skip is an optional historical submission-package test gated on absent file `tmp/submission-preparation-2026-11-01/publication-package.json`. It is not a failure and the fixture is not part of this release. Required Chromium runs had no skip. Soft structural and relationship warnings are not hidden by the passing exit status.

The first hosted push-triggered run for PR #13 had one failure in `maintainer-import.smoke.js`: it registered a response waiter after clicking the failed-candidate row, so the detail request could arrive before the waiter. The PR-triggered run passed, but the test order was corrected rather than treating that discrepancy as green. The waiter now starts before the click; the focused maintainer import smoke passed 3/3 and a fresh full local `npm run verify` passed after the correction. A subsequent hosted push run exposed another test-only timing issue: maintainer authentication used a 150 ms throttle window, which elapsed before the third sequential request and correctly produced 401 instead of the test's expected 429. The local security suite passed 56/56; the fixture window is now 10 seconds and its expiry wait is 10.1 seconds. Fresh hosted verification of the updated PR head is required before merge.

## Disposable local stage

A temporary runtime was assembled from the exact 752-show release tree with locked production dependencies. It used a separate DB, local import-staging directory, synthetic voter and maintainer credentials, and loopback-only ports. `NODE_ENV=production` exercised production app behavior, while `DEPLOYMENT_ENV=staging` kept staging safety rules. Configured `SITE_URL` remained the required private logical staging origin on port 3011; because the host's existing stage already owned that port, the disposable process actually listened on 13111 (health on 14111). A restored-database instance later used 13112/14112. This is a local production-like environment, not the actual host staging service.

`node deploy/staging-smoke.js http://127.0.0.1:13111 --json` passed 272 checks before and after a clean SIGINT/restart. Three warnings only say the script caps internal-reference checks at 80 on pages with more links. Startup and detailed health passed; runtime show, collection, and search data aligned at 752/54; HTML, static assets, 404 behavior, public community and review APIs, and filtered submission safety passed. An earlier optional `--write-tests` invocation had its output truncated before its exit status was recorded; any possible row was confined to the disposable temp DB, which has since been removed. The passing smoke command used the default filtered-write path. Rating writes exercised by the smoke were removed.

Additional exact candidate routes returned HTTP 200: four RSS feeds, both OPML forms, `/api/v1`, OpenAPI JSON, show/collection pages, stats, and recent/show/collection/similar embeds. A stateless MCP `initialize`, `tools/list` (8 bounded read-only tools), and `tools/call` of `get_archive_overview` all returned 200. Maintainer page/auth flow passed: unauthenticated queue API 401, synthetic local login 204, authenticated queue API 200. No production credential was used.

The disposable DB was backed up using `tools/backup-database.js`, restored to a different temp path, and verified (`integrity_check=ok`, 0 foreign-key violations). The app then started against the restored DB and returned HTTP 200 for health, API stats, and homepage. Temporary files are removed at closeout.

## Browser and operational coverage

The required Chromium suite covers responsive widths from 320 px through desktop sizes, keyboard and accessibility states, homepage/browse/search/filter, show details, creators, collections, reviews, public pages, Library/My Shows persistence and backup/import, storage denial, maintainer flows, and submissions. Browser tests include no Library analytics/network/write side effects. These are automated Chromium checks in a local environment; no physical phone, external browser matrix, production CDN, or actual host session was tested.

Backend tests also exercised database read failures: readiness degrades without leaking internals while static reads remain available. Database migration/recovery tests cover transaction rollback, retry/restart, synthetic backup restore, and foreign-key refusals. These are application-level fixtures; the systemd restart policy itself was not tested by killing a host service or rebooting the machine.

## Performance and limits

On the 752-show local release, `npm run test:load` (built tree, 32 concurrent, 500 mixed requests) returned HTTP 200 for all requests, no broken routes or SEO failures, and 116.9 requests/sec. Aggregate p50/p95/p99 were 79 / 1,075.2 / 3,602.2 ms; final RSS was 351.8 MiB. First-visit show pages (129 requests) measured p50 323.9 ms, p95 3,517.4 ms, max 3,908.6 ms. Repeat visits (371) measured p50 60.1 ms, p95 169.1 ms, max 1,236.7 ms. The multi-second cold first-render tail seen during Atlas persists and should be considered in launch capacity and warm-up expectations.

`npm run benchmark:show-detail -- --iterations=3` measured 30 local cold samples: first similarity p50/p95 24.85/41.62 ms; first detail markup 25.72/39.68 ms; page composition 1.60/3.54 ms; repeated markup p50 0.82 ms. This synchronous renderer excludes database, middleware, HTTP and network transfer.

The previous 25k-show synthetic benchmark was not repeated because it peaked near 2 GiB and is not representative of the 752-show release. Do not treat either synthetic load test as production SLO or capacity evidence. No external load test was run.

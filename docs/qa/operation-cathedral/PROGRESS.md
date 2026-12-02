# Operation Cathedral progress log

## 2026-12-01 — cycle 1

### Scope and constraints

- Began the repo-wide reliability and product audit from the Cathedral brief.
- Preserved the existing dirty `main` worktree. No branch switch, commit, push, deployment, host command, source-worktree or production database mutation, or live backup operation was performed. Tests used disposable local databases only.
- Ran full verification in `/tmp/echo-archives-cathedral.ADw3nM`, a disposable source copy, to keep generated builds away from the working tree. The copy omitted environment secrets and live backend state.
- Catalog baseline validated at 752 shows and 54 collections, with no integrity errors. Relationship-type warnings remain informational.

### Findings addressed

1. **Submission retry duplication:** Public submission POSTs could create duplicate queue entries when clients retried after a lost response. Added a client UUID idempotency key, payload fingerprinting, atomic database-side deduplication, conflict responses for changed payloads, and 30-day cleanup. Duplicate analytics are suppressed on replay; the Discord outbox can retry with a stable event ID. Browser fingerprints are pruned on load/access and by a scheduled expiry timer. Invalid explicit submission types now fail closed; omitted or blank legacy types retain the existing show-submission behavior.
2. **Off-site backup concurrency:** The Restic repository probe ran before the shared backup/restore lock. Moved it under the lock after protected recovery staging, and updated the shell safety test to enforce the order.
3. **Submission package rehearsal drift:** A dated fixture expected nine reference-only covers to publish using an Echo placeholder. The publisher correctly blocks these covers. Updated the rehearsal to require all nine new listings to remain blocked until publishable cover artwork is available; the existing Polybius Protocol update remains allowed.
4. **Maintenance runbook claim:** Corrected `deploy/MONITORING_PLAN.md` so it no longer claims the final maintenance script enables the off-site timer.

### Verification

- `npm --prefix backend run validate:data` — passed; 752 shows and 54 collections, 0 integrity errors.
- `npm run check:generated` — passed.
- `npm run check:release-artifact` — passed.
- `npm run check:structure` — passed with existing soft code-size and image-size warnings.
- The initial full run found an off-site backup ordering gap; the repository preflight now follows the lock, complete protected staging, and recovery manifest. The test checks that full order.
- The dated submission package rehearsal initially failed because it expected reference-only covers to publish. Its corrected safety assertion passed in isolation.
- `node --test backend/test/submission-idempotency.test.js` — passed, 8/8, including idle-tab fingerprint expiry.
- Focused submission, retention, and Discord tests — passed in the retry/retention run.
- `node --test tools/test/operations.test.js` — passed, 17/17, including the strengthened complete-staging order check.
- `node --test --test-name-pattern='Nov. 1 submission package rehearsal' backend/test/echo-publisher.test.js` — passed, 1/1.
- Focused browser checks for mobile navigation and back-to-top — passed, 1/1 each.
- `npm --prefix backend run test:smoke:required` — passed, 120/120 across 17 smoke files after refreshing two stale assertions.
- `git diff --check` — passed.
- `npm run verify` in the disposable copy passed catalog and page generation, structure, generated-artifact, release-artifact, tools, build-determinism, data validation, link checks, and backend serial tests (619/619). It stopped in the required smoke stage on the stale nav-label assertion and scroll-event timing race. After correcting those assertions, the separate complete required smoke run passed 120/120.

### Independent review and remaining work

- The idempotency review found and verified an idle-tab expiry gap; the final implementation prunes on manager initialization and schedules expiry cleanup. The data review found no remaining concrete concern in the reviewed idempotency paths.
- The operations review confirmed a runbook/script mismatch and several stale pinned source hashes. The timer state remains unchanged; hash pins were not refreshed without owner review. At this point, executable coverage of every retention authorization-file state remained open; see cycle 4 for the local workflow coverage.
- The discovery review found no immediate ranking defect in the reviewed paths. Synthetic hydration at 25,000 records measured about 1.3 seconds; at this point, a measured budget and full-catalogue-scale build baseline remained open. Cycle 33 adds a larger 25,000-show synthetic measurement; a versioned budget and authored-catalogue production baseline remain open.
- Production counts, live Pi/Restic access, timer activation, retention, and a full-host restore rehearsal were not checked or changed. These remain separate owner-run operational work.

Operation Cathedral remains in progress. This log records the first local engineering cycle, not release approval or production readiness.

## 2026-12-01 — cycle 2

### Findings addressed

1. **Homepage partial data failure:** A collection-data request failure previously disabled core show search and filters because both requests shared one `Promise.all`. The homepage now keeps the show search active, hides collection rails, preserves the prerendered collection count and update date, and displays an accessible notice that curated collection results are unavailable. A browser regression simulates `collections.json` returning 503 and verifies show search still works.
2. **Runtime evidence in public similarity:** The home search cache previously built separate public and personal similarity indexes, then refreshed only the personal index when runtime lengths arrived. It now shares one initial index and rebuilds once with the runtime projection, updating the public discovery adapter as well. A regression verifies initial and evidence-complete dimensions and the two-build lifecycle.
3. **Discovery benchmark route assertions:** Route checks compared declared fixture surfaces instead of actual execution fields. They now inspect the intent surface and require a recognized retrieval mode. Re-review caught that an earlier denylist still accepted missing or unknown public modes; the final allowlist accepts the four current public modes and exact collection/local-library modes. Tests cover each public mode plus missing, unknown, and mismatched routes.
4. **Stale catalog counts in active docs:** `docs/OPERATIONS.md`, `docs/CURRENT_STATE.md`, `docs/ROADMAP.md`, and `docs/ARCHITECTURE.md` now identify the canonical generated repository snapshot authored 2026-10-04: 752 published, 517 imported, 227 indexed-only, 8 full reviews, 54 runtime collections, 8 review companions, and 30 research-gap records. These local generated figures are not production-count evidence.
5. **Homepage search-index failure timing:** Independent review found that waiting for both data requests could delay the archive error state behind a slow collections response. The loader now races the two outcomes and renders the search-index failure as soon as it arrives, while retaining handlers for the pending request. A browser regression holds collections pending while the search index returns 503.
6. **Import and discovery queue lease recovery:** Reclaimed workers are now fenced from candidate, source-cache, discovery-item, run/source, completion, and failure writes. Expired jobs at their attempt limit are terminalized and related candidate/run/source state is refreshed. Per-claim cover staging prevents an older worker from deleting a newer worker's staged image. A delayed-worker regression covers that filesystem race.

### Measurement and verification

- `npm run benchmark:discovery:integrated-scale` — passed against a synthetic 10× dataset (7,520 shows, 376 collections, 376 entities; no authored-catalog reads or writes). On Node 22.23.4 / Linux x64 / Chromium 1.65.1: discovery engine construction median 1,203.607 ms, p95 1,275.035 ms; exact-title p95 33.986 ms; broad text p95 350.640 ms; similarity-plus-modifier p95 413.861 ms; structured multi-criterion p95 26.506 ms. Browser search-index hydration was 891.6 ms for 7,520 records (11.10 MB JSON / 211.8 KB gzip). Rendering 24 cards took 1.8 ms at 390×844, with no horizontal overflow. These are local synthetic measurements, not CI limits.
- `npm run benchmark:discovery -- --strict` — all 160 target checks and 84 Discovery 2.0 assertions passed; all 57 frozen baseline observations were unchanged. Exit status 2 remains due only to the pinned 2026-09-28 catalogue fingerprint drift; the baseline was not recaptured.
- `npm --prefix backend run test:home-browse` — passed, 19/19, including the collection-outage regression.
- After independent review fixes, `npm run test:discovery-benchmark` — passed, 32/32, including null/unknown retrieval-mode regressions for both benchmark evaluators.
- Final `npm --prefix backend run test:home-browse` — passed, 20/20, including a fast search-index failure with collections held pending.
- `npm --prefix backend run test:import-preparation` — passed, 121/121; `npm --prefix backend run test:importer` — passed, 75/75. These include stale worker fencing, exhausted-lease state, and delayed cover staging.
- `npm run test:offsite-backup-workflow` — passed, 14/14 before the independent bootstrap/authorization-timing follow-up now in progress.
- `npm run test:tools` — passed, 224/224, including runtime-evidence and benchmark-route regressions.
- `git diff --check` — passed.

### Independent review and remaining work

- Architecture review found no basis for a blanket rewrite. It flagged the large server composition root and an undocumented `tools/lib` runtime dependency as future characterization/documentation work.
- Security review found no confirmed high- or medium-severity issue in importer URL safety, maintainer access, or privacy retention.
- Submission/moderation review found no separate high- or medium-severity defect. Reviewer names are currently request-supplied, so their audit attribution is self-reported.
- Discovery review also identified duplicate similarity-index construction and tautological route assertions; both were fixed and tested this cycle.
- Operations review expanded the retention gap to bootstrap preserving a pre-existing authorization drop-in, shell/helper authorization timing, and a missing local-prune failure case. The bootstrap guard and shared authorization decision are being fixed and independently re-reviewed.
- Backend review identified stale import/discovery job leases and crash retries that can exceed limits. Fencing and bounded terminalization are implemented and pass focused package suites; independent review is pending. Repeated successful candidate preparations can leave per-claim cover directories behind, so cleanup/storage behavior remains a follow-up.
- No production, host, timer, database, backup repository, deploy, or live-service operations were performed.

Operation Cathedral remains in progress. This cycle does not establish release approval or production readiness.

## 2026-12-01 — cycle 3

### Findings addressed

1. **Orphaned cover stages after aborted publication:** Import publication now sweeps only owned, unreferenced per-lease cover stages while still holding the publication lock. Cleanup retains the same live-worker, database-reference, path-canonicalization, and ownership checks as direct stage cleanup. This covers stale publication plans that abort before catalog transaction setup.
2. **Runtime release path could move under a running server:** Added a shared runtime-root resolver. The import service and server resolve and pin the selected static and staging directories at startup, including the supported `current` symlink layout. In-release staging directories are created one component at a time and intermediate symlinks are rejected before creating through them. A release switch therefore does not redirect an existing process.
3. **Publisher target checks lost their configured alias:** The server now keeps the original startup configuration for Echo Publisher's exact production-target checks while other runtime services use pinned canonical roots. A regression confirms publication remains attached to the selected runtime after the `current` symlink changes.
4. **Runtime release contract documentation:** `docs/ARCHITECTURE.md` now explains that switching `current` does not retarget a running backend and that the backend must restart on the matching application release.

### Verification and review

- `npm --prefix backend run test:importer` — passed, 90/90 after the importer/runtime-root changes.
- `node --test backend/test/runtime-roots.test.js` — passed, 2/2.
- `npm run verify` in disposable source copy `/tmp/echo-archives-cathedral.ikQBBK` — passed; backend serial suite 640/640, required browser smoke 762/762 across 18 groups, and the complete command exited 0. The suite's Restic restoration tests used isolated temporary repositories; no production/host repository or backup state was accessed.
- `git diff --check` — passed.
- Independent data and security reviews found no remaining actionable concern in root pinning, path creation, or publisher targeting. Architecture review confirmed that orphan-stage reclamation is implemented and identified public catalog route isolation as a future maintainability opportunity.
- No deployment, push, live database, timer, service, or production/host operation occurred.

The next local reliability gap was the executable connection between checked retention authorization and the workflow that runs remote and local pruning. Cycle 4 addresses it with a fail-closed revalidation helper and temporary-file-state workflow tests; no live backup or Restic repository is involved.

## 2026-12-01 — cycle 4

### Findings addressed

1. **Retention authorization-to-pruning handoff:** The shell now passes the requested mode, its checked mode, and the authorization path into the workflow process. The workflow re-reads the exact authorization state before the first backup operation and aborts if it no longer matches the shell's checked mode. Only the revalidated result controls remote `forget --prune` and local backup pruning.
2. **Executable regression coverage:** Added a testable authorization-gated workflow helper and fixture tests for default no-prune, missing and malformed authorization, exact approved state, and a checked-mode mismatch. A mismatch fails before backup, snapshot mutation, or marker publication. Added `npm run test:offsite-retention-gate` as a safe focused suite that uses injected state and Restic/prune handlers without invoking Restic.
3. **Revocation boundary documentation:** `docs/OPERATIONS.md` now states that authorization is rechecked before a run and then fixed for that invocation. Removing the drop-in disables later invocations but does not interrupt an already authorized run.

### Verification and review

- `npm run test:offsite-retention-gate` — passed, 5/5; it exercises authorization validation, the checked-mode comparison, pruning behavior with fake handlers, and shell-to-workflow argument wiring.
- `git diff --check` — passed.
- Independent security review found no actionable issue. Data review confirmed invalid startup authorization cannot enable pruning and noted that in-flight revocation depends on policy; the documentation now makes the invocation boundary explicit.
- The cycle 3 full `npm run verify` remains the latest full-suite run; cycle 4 changed only the backup workflow gate/tests and received the focused gate run. No host, production, backup, timer, service, live database, or live Restic operations were performed.

Operation Cathedral remained in progress; the next local opportunities identified at this point were metadata count-scope accuracy and public-route isolation.

## 2026-12-01 — cycle 5

### Findings addressed

1. **Episode-count audit compared different scopes:** The metadata quality report now selects the comparable count from explicit scope evidence: numbered-story labels use `episodeCounts.story`; explicit total-feed labels use `totalObserved` or the full+bonus+trailer total; labels that count only full feed entries continue to use `episodeCounts.full`. Unscoped records retain the original full-count comparison. No catalogue records were edited.
2. **Focused metadata report coverage:** Added fixtures covering matching story, total-feed, and full-feed counts; declared story and total-feed mismatches; and a genuine unscoped mismatch. Added `npm run test:metadata-quality` for the focused report suite.

### Measurement, verification, and review

- `npm run report:metadata-quality -- --limit 5` — the published-catalogue report changed from 853 actionable findings in 21 queues (91 high-severity) to 849 in 20 queues (87 high-severity). The episode-count discrepancy queue changed from four flags to none. These are report findings only; source data was not changed.
- `npm run test:metadata-quality` — passed, 9/9.
- `git diff --check` — passed.
- Independent data review confirmed the four removed flags used different count scopes, that Malevolent remains compared to its 81 full entries despite 87 total observations, and that true story/feed/unscoped mismatches remain findings.
- No production, host, or catalogue-data operations occurred.

Operation Cathedral remains in progress. The latest full verification is cycle 3; later cycles have focused tests and report measurements appropriate to their narrow code changes.

## 2026-12-01 — cycle 6

### Findings addressed

1. **Public catalog routes coupled to server startup:** Moved sitemap, robots, and public `/data/*.json` registrations into `createPublicCatalogRouter`. The server mounts it at the former route block position. State, config, hashing, and cache-header behavior are explicit factory dependencies; unmatched requests continue to later API, static, and 404 handlers.
2. **Route-level verification gaps:** Added direct factory tests for dependency requirements, root and numbered sitemaps, missing sitemap handling, robots output, versioned show/review/stats responses, entity data, noindex headers, and review gating. `npm --prefix backend run test:entity-routes` now includes the direct tests plus existing server integration coverage.

### Verification and review

- `npm --prefix backend run test:entity-routes` in the built disposable source copy — passed, 30/30. The canonical worktree lacks generated `index.html`; its first direct invocation therefore failed one homepage artifact assertion, while the same suite passed after running in the already-built disposable copy.
- `npm run check:structure` — passed with existing soft code-size and image-size warnings; no new warning for the extracted router.
- `git diff --check` — passed.
- Independent architecture and security reviews found no route-order, response-projection, cache, review-gating, noindex, or fallthrough regression. Review also confirmed `/data/entities.json` lacked a direct assertion; cycle 6 added one. A narrower route-specific state dependency remains a future cleanup opportunity.
- No production, host, or live-service operations occurred.

Operation Cathedral remains in progress. The latest full `npm run verify` is cycle 3; cycles 4–6 have focused workflow, report, and route integration checks matching their change scope.

## 2026-12-01 — cycle 7

### Findings addressed

1. **Public catalog router still depended on all mutable server state:** Replaced the router's `state` and full `config` inputs with named catalog getters, the two robots settings it uses, and the cache/hash helpers. The server adapter retains live reads from refreshed runtime state; route handlers no longer receive unrelated server state or configuration.
2. **Runtime refresh behavior at the new boundary:** Added a direct assertion that a later request returns newly refreshed shows and the matching version after the underlying runtime values change. Added `npm --prefix backend run test:public-catalog-router` as a narrow package-defined test command and documented the route boundary in `docs/ARCHITECTURE.md`.

### Verification and review

- `npm --prefix backend run test:public-catalog-router` — passed, 2/2.
- `npm --prefix backend run test:entity-routes` in the built disposable source copy, synchronized with the current router changes — passed, 30/30.
- `npm run check:structure` — passed with existing soft code-size and image-size warnings.
- `git diff --check` — passed.
- Independent architecture review found no route regression, cache/version handling issue, or missing assertion in the focused change.
- Full `npm run verify` in a fresh disposable copy of the current worktree — passed, exit 0. It rebuilt 752 shows and 54 collections; passed tools tests (231/231), deterministic build comparison (2,493 generated files), backend data validation (0 content-integrity errors), backend serial tests (642/642), and all required browser smoke suites. `validate:data` still reports entity type/relationship-role consistency warnings; no catalogue facts were changed.
- No production, host, or live-service operations occurred.

Operation Cathedral remains in progress. The previous full verify was cycle 3; this run closes that verification gap for cycles 4–7. Cycle 8 investigates the entity type/relationship-role warnings without bulk-editing source data.

## 2026-12-01 — cycle 8

### Findings addressed

1. **Discovery benchmark could not provide a clean strict gate on reviewed catalogue drift:** The frozen 2026-09-28 corpus still matches all 57 recorded observations, while catalogue fingerprint drift causes the normal `--strict` command to exit 2 before it can serve as a passing gate. Added `--allow-catalogue-drift`, which requires `--strict`, retains the drift report and immutable baseline, returns 1 for supported assertion failures, and returns 0 only when the reviewed-drift run has no supported failures. The default drift exit remains 2; baseline capture still rejects incompatible flags.
2. **Integrity warnings needed source-backed classification before data edits:** Independent data review found 0 integrity errors, 0 duplicate relationship triples, 43 allowed entity-type/relationship-role differences, and 12 multi-role show/entity pairs. The model explicitly permits an entity type to differ from its show-specific role. No broad normalization or catalogue edit was justified. The `super-suits` record has source evidence of an original Faustian Nonsense production as well as a network credit, so its two roles remain unchanged. Official source review confirmed both production and network roles for nine iHeartPodcasts records; `mordeo` and `the-second-oil-age` remain unresolved because the available official pages do not expose production credits. No catalogue relationship was changed.

### Verification and review

- `npm run test:discovery-benchmark` — passed, 33/33.
- `npm run benchmark:discovery -- --strict` — retained exit 2 for the recorded catalogue fingerprint drift; all 57 baseline observations, 160 supported target checks, and 84 Discovery 2.0 assertions passed.
- `npm run benchmark:discovery -- --strict --allow-catalogue-drift` — passed, exit 0 with drift still reported and zero supported assertion failures.
- Independent benchmark review found no functional issue and requested two additional capture-flag assertions; those tests were added and the 33-test suite rerun successfully.
- Independent entity review used repository provenance and official sources. The role/type distinction is consistent with `docs/CREATORS.md`; the source review found no confirmed factual error and did not justify bulk role removal.
- `git diff --check` — passed. No production, host, or live-service operations occurred.

Operation Cathedral remains in progress. The source review left only two iHeartPodcasts production credits unresolved; leave those links unchanged until explicit evidence is available.

## 2026-12-01 — cycle 9

### Findings addressed

1. **Closed import candidates retained private staged cover files:** A rejected candidate could keep its stage path in SQLite, preventing the existing safe cleanup helper from reclaiming the file. Closing a candidate now removes the private path while retaining the cover evidence fields; cleanup still refuses shared references, active worker use, and unsafe paths.
2. **A running preparation could overwrite a maintainer's closure:** Closing now atomically terminalizes queued, retrying, and processing jobs, clears their leases, records the cancelled job IDs, and advances the candidate revision when work was cancelled. A delayed worker is fenced and removes its own unreferenced output.
3. **Candidate queue operations could race a closure across processes:** Manual enqueue, seed/reseed, batch reprepare, retry-run scheduling, and close/review now serialize their related database writes in immediate transactions. Retry-run only queues candidates that remain failed and open.
4. **Maintainer attribution semantics:** The protected workspace uses a shared passphrase and does not establish a named account identity. The “Reviewed by” value is an intentional manually entered label, so no code changed it or represented it as a verified identity.

### Verification and review

- `npm --prefix backend run test:import-preparation` — passed, 138/138, including queued-job cancellation, delayed-worker fencing, and preserving a cover referenced by another candidate.
- Targeted close/reopen and discovery regressions — passed, 5/5.
- `npm run check:structure` — passed with existing soft code-size and image-size warnings.
- `git diff --check` — passed.
- Independent review confirmed the cleanup helper preserves cross-candidate references and existing path-safety checks, and found no remaining queue/closure race. Its one non-blocking concern about optional cancellation dispatch was fixed by making the store operation required.
- Full `npm run verify` in disposable copy `/tmp/echo-archives-cathedral-verify.hU8gRW` — passed, exit 0. Tools tests passed 232/232; deterministic build comparison passed for 2,493 generated files with SHA-256 `f888e24dda4dfa2e0d56ab60f73828a58516e4ead5a08044b0c8143b09884c31`; backend data validation found 0 integrity errors; backend serial tests passed 646/646; all 17 required browser smoke groups passed 122/122. Validation still reports the documented entity type/relationship-role warnings.
- No production, host, timer, service, live database, backup, or deployment operations occurred.

Operation Cathedral remains in progress. Cycle 9 closes the full-verification gap for cycles 8–9; further work should continue from the remaining source-backed data, operational, and product-quality opportunities rather than treating this pass as release approval.

## 2026-12-01 — cycle 10

### Findings addressed

1. **Runtime audit treated median as an average:** The quality report previously fell back to `medianEpisodeMinutes` when `avgEpisodeMinutes` was absent, then compared the median-derived estimate with total runtime. It no longer makes that comparison without an explicit average. A fixture preserves detection of a genuine mismatch when an average is present.
2. **Desert Skies runtime and release snapshot was stale:** The publisher RSS now reports 40 full feed episodes, 7 bonus entries, 47 observed feed entries, all full durations present, 33-minute average, 34-minute median, and 22.1 observed full-episode hours. It lists Chapter 31 on 2026-07-07 as the latest story episode. Updated the length/count scope and latest release fields from that feed; editorial ratings and recommendations were untouched.
3. **Remaining format queue narrowed:** First-party Edict Zero material confirms its full cast and serialized audio-drama format. Captain Kayato's publisher description confirms an audio-theatrical play series, but the available first-party material does not yet establish the archive's more specific `full-cast` tag. The Sherwood Society has no sufficiently specific format evidence in the checked source fields. No format labels were changed in this cycle.

### Verification and review

- `npm run test:metadata-quality` — passed, 10/10, including the median-versus-average regression.
- `npm run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; the existing entity type/relationship-role warnings remain.
- Read-only metadata-quality report — 851 findings, 847 actionable, 85 high severity across 19 actionable groups. The runtime discrepancy queue is gone; 3 missing-format candidates remain.
- Official Desert Skies RSS parsed with the repository's RSS adapter; the observed full/bonus counts, duration statistics, and latest publication date match the updated fields.
- `git diff --check` — passed. No deployment, push, production, host, service, timer, database, or backup operations occurred.

Operation Cathedral remains in progress. The next data review should resolve the well-supported Edict Zero format candidate and verify whether remaining missing-format flags have primary-source evidence, without turning review leads into automatic edits.

## 2026-12-01 — cycle 11

### Findings addressed

1. **Edict Zero FIS count and lifecycle used an umbrella-feed scope:** The official publisher feed contains 72 current items, but only 52 are Edict Zero FIS episodes; the other 20 belong to Captain Afterland and Afterlore. The official series page states the 52-episode run ended in summer 2024, and the FIS season-6 listing plus RSS date EP612 to 2024-06-15. Replaced the mixed 60-item count and 2026 feed date with the show-specific exact count, completed/finished status, and final FIS release date. Removed the misleading feed-wide `latestFeedItem` and documented the shared-feed boundary in provenance.
2. **Supported format evidence was missing:** Added `full-cast` and `serialized` for Edict Zero FIS from its official series page; `full-cast` and `serialized` for Captain Kayato from its publisher RSS credits and consecutive story parts; and `full-cast` for The Sherwood Society from its publisher RSS cast credits. Captain Kayato and The Sherwood Society remain at `reviewStatus: imported`; verifying these individual source fields does not elevate either entire record to a human-reviewed tier.
3. **Source review attribution:** Edict Zero FIS is marked `delegated-source-reviewed`, with a factual-only note. The check does not claim maintainer or creator identity and did not touch ratings, reviews, or recommendations.

### Verification and review

- `npm run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; the existing entity type/relationship-role warnings remain.
- Read-only metadata-quality report — 845 findings, 841 actionable, 79 high severity across 17 actionable groups. The runtime and missing-format queues are gone; genre evidence remains a manual review queue.
- Managed fingerprints recomputed and checked for the three import-managed show records changed this cycle. Desert Skies is a manually curated record without import fingerprints.
- `git diff --check` — passed. No deployment, push, production, host, service, timer, database, or backup operations occurred.

Operation Cathedral remains in progress. Next, inspect the remaining genre-evidence queue for taxonomy or inference errors before making any more genre edits.

## 2026-12-01 — cycle 12

### Findings addressed

1. **Official genre evidence was not reflected in two records:** Added `horror` and `supernatural` to A Voice From Darkness based on its publisher-hosted description and the existing controlled `Supernatural` tag. Added `drama` to Malevolent because its retained source category is Drama and its official about page describes it as an audio drama. These are selective source-backed catalogue edits; no other genre candidates were changed.
2. **The genre queue is still a review lead:** The report now has 60 affected shows, down from 62. The remaining candidates include source tags and taxonomy labels whose genre meaning needs individual review; no blanket tag-to-genre promotion was made.

### Verification and review

- `npm run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; the existing entity type/relationship-role warnings remain.
- Read-only metadata-quality report — 844 findings, 840 actionable, 77 high severity. The runtime and format queues remain cleared; 60 genre-evidence candidates remain.
- `git diff --check` — passed. No deployment, push, production, host, service, timer, database, or backup operations occurred.

Operation Cathedral remains in progress. Further genre edits should follow the same record-level source check, preserving the current taxonomy and editorial boundaries.

## 2026-12-01 — cycle 13

### Findings addressed

1. **A broad `Science` category obscured Frequency's stated genre:** The report now interprets that category as `sci-fi` only when the show's title or description explicitly says science fiction or sci-fi. A generic “Science Weekly” fixture still maps to `science`. The official Frequency episode page names the show “A Sci-Fi Horror Audio Drama” and describes it as a sci-fi horror audio drama; added `sci-fi` and `horror` to the Frequency record with field-level source provenance. The record remains `reviewStatus: imported`, and editorial fields were untouched.

### Verification and review

- `npm run test:metadata-quality` — passed, 11/11, including explicit sci-fi versus generic Science coverage.
- `npm run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; the existing entity type/relationship-role warnings remain.
- Read-only metadata-quality report — 843 findings, 839 actionable, 76 high severity. The Frequency genre evidence is no longer flagged.
- Frequency's managed fingerprints were recomputed and checked; no field mismatches remain.
- `git diff --check` — passed. No deployment, push, production, host, service, timer, database, or backup operations occurred.

Operation Cathedral remains in progress. Continue with record-level genre evidence review; do not infer genres from broad directory categories without confirming show-specific text.

## 2026-12-01 — cycle 14

### Findings addressed

1. **Afflicted's supernatural premise was missing from its genres:** Its show-hosted listing labels supernatural horror in the content warnings and describes supernatural disasters in the series premise. Added `supernatural` with field-level provenance to the existing genre list. The record's existing review status and editorial fields remain unchanged.

### Verification and review

- `npm run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; the existing entity type/relationship-role warnings remain.
- Read-only metadata-quality report — 842 findings, 838 actionable, 75 high severity. The Afflicted genre evidence is no longer flagged; 58 shows still have genre evidence findings.
- Afflicted's managed fingerprints were recomputed and checked; no field mismatches remain.
- `git diff --check` — passed. No deployment, push, production, host, service, timer, database, or backup operations occurred.

Operation Cathedral remains in progress. Continue checking publisher and creator sources for genre evidence; broad directory taxonomies alone are not sufficient to change a show record.

## 2026-12-01 — cycle 15

### Findings addressed

1. **Hannahpocalypse's horror genre was missing:** Its publisher-hosted page describes it as a comedy/horror audio drama. Added `horror` with field-level provenance while preserving its existing review status and tags, including the more specific zombie and post-apocalyptic discovery tags.

### Verification and review

- `npm run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; the existing entity type/relationship-role warnings remain.
- Read-only metadata-quality report — 841 findings, 837 actionable, 74 high severity. Hannahpocalypse is no longer in the genre-evidence queue; 57 shows still have genre evidence findings.
- Hannahpocalypse's managed fingerprints were recomputed and checked; no field mismatches remain.
- The low-severity tag/genre overlap queue records its Comedy and Horror tags. Those existing tags were preserved; no catalog entries were removed.
- `git diff --check` — passed. No deployment, push, production, host, service, timer, database, or backup operations occurred.

Operation Cathedral remains in progress. Keep genre changes tied to explicit show or publisher descriptions and preserve existing catalogue entries.

## 2026-12-01 — cycle 16

### Findings addressed

1. **Hi Nay's explicitly stated supernatural horror genres were missing:** The creator's site describes the show as a “supernatural folklore horror podcast.” Added `supernatural` and `horror` with field-level provenance while preserving the existing review status and tags. Its remaining genre-evidence lead is `mystery`, which was not added because the source describes a mysterious character but does not state that the show is a mystery genre.

### Verification and review

- `npm run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; the existing entity type/relationship-role warnings remain.
- Read-only metadata-quality report — 839 findings, 835 actionable, 72 high severity. The report's genre-evidence findings fell from 74 to 72; 57 shows still have candidates. Hi Nay remains only for the unconfirmed `mystery` candidate.
- Hi Nay's managed fingerprints were recomputed and checked; no field mismatches remain.
- The low-severity tag/genre overlap queue now records its Horror and Supernatural tags. They were preserved; no catalogue entries were removed.
- `git diff --check` — passed. No deployment, push, production, host, service, timer, database, or backup operations occurred.

Operation Cathedral remains in progress. Continue prioritizing source-explicit genre labels and leave weaker mystery leads for separate review.

## 2026-12-01 — cycle 17

### Findings addressed

1. **Badlands Cola's stated mystery/horror genres were missing:** Its official site calls it a “cinematic mystery/horror audio drama.” Added `mystery` and `horror` with field-level provenance while preserving the existing review status and descriptive tags.

### Verification and review

- `npm run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; the existing entity type/relationship-role warnings remain.
- Read-only metadata-quality report — 837 findings, 833 actionable, 70 high severity. Badlands Cola is no longer in the genre-evidence queue; 56 shows still have candidates.
- Badlands Cola's managed fingerprints were recomputed and checked; no field mismatches remain.
- The low-severity tag/genre overlap queue records its Horror and Mystery tags. They were preserved; no catalogue entries were removed.
- `git diff --check` — passed. No deployment, push, production, host, service, timer, database, or backup operations occurred.

Operation Cathedral remains in progress. Continue with primary-source checks and keep the distinction between genre labels and more specific descriptive tags visible in future cleanup work.

## 2026-12-02 — cycle 18

### Findings addressed

1. **The broad verification boundary now passes with the current catalogue and application state:** The first full run exposed an over-broad discovery golden test that treated every catalogue baseline drift as a failure, even though the frozen White Vault observation itself remained unchanged. Scoped the assertion to that frozen observation; `the-harrowing` remains in the v1 baseline and absent from Discovery 2 results. No baseline observations were refreshed.
2. **Rebuilt and re-audited the authored catalogue outputs:** `npm run build:catalog` materialized Cycles 10–17. The post-build discovery report still has 752 published shows, 235 enrichment-eligible profiles, 266 shows with explicit entity relationships, and 371 shows in at least one collection. It reports 0 invalid/unpublished collection references and 0 invalid or unresolved entity links. Imported/factual-only entries remain outside the editorial enrichment queue.

### Verification and review

- `npm run test:discovery-benchmark` — passed, 33/33. A read-only independent review confirmed the changed assertion remains scoped to the frozen White Vault invariant and preserves the `the-harrowing` regression check.
- Full `npm run verify` — passed. Catalogue/page builds, structure/generated/release-artifact checks, all 234 tool tests, deterministic-build verification across 2,493 generated files, data validation (752 shows, 54 collections, 0 content-integrity errors), all 646 backend serial tests, and all required browser smoke suites completed successfully. The known entity type/role warnings remain; there were no test failures.
- `node tools/report-discovery-quality.js` — 752 shows; 235 enrichment-eligible; 266 explicit entity links (35.4%); 371 shows with collection membership (49.3%); 381 without a collection; 486 without a typed entity relationship. These are prioritization leads only: add editorial routes only where useful and entity credits only where primary sources establish the relationship.
- `git diff --check` — passed. The worktree remains intentionally dirty with existing project work; no commit, push, deployment, production/host operation, service/timer change, database mutation, or backup operation occurred.
- Hi Nay's new genre provenance points to the creator's official site, but this edit did not create a formal factual-review receipt or publication record. The genre claim was source-checked; its broader imported-record workflow status remains unchanged.

Operation Cathedral remains in progress. Next, inspect the highest-value source-backed entity and collection gaps among the enrichment-eligible records; do not infer credits from raw names or add generic collections to imported entries.

## 2026-12-02 — cycle 19

### Findings addressed

1. **Tal Minear's existing creator profile lacked its official site and a factual lede:** Added the official website and the concise source-supported description “Voice actor, sound designer, and audio drama producer.” Added the official site to the entity's source trail and updated `reviewedAt`. The entity remains public, indexable, and hidden from the top-level directory as before.
2. **A proposed Hubris creator link would have hidden co-creators:** The Apple listing credits Caroline Mincks, Anne Baird, and Tal Minear. An independent review confirmed a Tal link is factually supported, but current show rendering suppresses the complete legacy creator string when any creator entity is linked; adding only Tal would remove the other two names from visible and structured output. Deferred that relationship and made no renderer change because the current catalog has no other partially linked compound creator cases.

### Verification and review

- `npm run report:entity-graph` — Tal's profile was one of six thin high-value pages; the report found 132 entities, 330 relationship records, and 266 linked shows. The profile update reduced that thin-page queue to five without changing graph relationships.
- `npm run build:catalog` and `npm run build:pages` — passed; the generated Tal page includes the official-site link, factual lede, and source-review date.
- `npm --prefix backend run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; existing type/role and multiple-role review warnings remain.
- `npm --prefix backend run test:entity-pages` — passed, 13/13. `npm --prefix backend run test:entity-graph` — passed, 6/6 after updating the report snapshot from six thin pages to five.
- `npm run check:structure` and `git diff --check` — passed; the structure check still reports existing soft file-size and cover-size warnings.
- The independent data review confirmed the profile update is useful and source-backed. The separate Hubris link review identified the co-credit suppression risk; no source relationship was added.

Operation Cathedral remains in progress. Continue with primary-source profile improvements and investigate partial compound-credit rendering before migrating any single creator from a grouped credit.

## 2026-12-02 — cycle 20

### Findings addressed

1. **Long Story Short Productions' profile lacked a website and description despite three linked shows:** Added its official website and the source-supported description “Production company co-founded by the creative team behind WOLF 359, making old-school stories with characters that make you care.” Added the official site to its source trail and updated `reviewedAt`; existing aliases, publication, and indexability were preserved.
2. **The entity-page priority queue narrowed again:** The updated report now flags four thin high-value profiles: Eira Major, Joseph Fink, Mark R. Healy, and ZoomDoom Stories. Existing relationship counts, collection assignments, and show review statuses did not change.

### Verification and review

- An independent read-only review confirmed the Long Story Short description and website are supported by the company's official site and fit the entity schema.
- `npm run build:catalog` and `npm run build:pages` — passed; the generated profile shows the description, official-site link, and updated review date.
- `npm --prefix backend run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; existing relationship-role warnings remain.
- `npm --prefix backend run test:entity-graph` — passed, 6/6. `npm --prefix backend run test:entity-pages` — passed, 13/13. The graph-report test now expects four thin high-value profiles.
- `npm run check:generated`, `npm run check:release-artifact`, and `git diff --check` — passed. Release artifact check reported 752 shows, 54 collections, 132 entities, 72 indexable entities, and no warnings.
- No entity relationships, show metadata, ratings, or review tiers changed. No commit, push, deployment, production/host operation, service/timer change, database mutation, or backup operation occurred.

Operation Cathedral remains in progress. Next, review the four remaining profile gaps and only make changes backed by each entity's own source. Keep Hubris's grouped creator credit intact until partial entity links can preserve every credited creator in the public page and structured data.

## 2026-12-02 — cycle 21

### Findings addressed

1. **Joseph Fink's existing profile lacked a factual lede:** Added the source-supported description “Writer of novels and creator or co-creator of Welcome to Night Vale, Alice Isn't Dead, and Unlicensed; co-founder of Night Vale Presents.” Added Night Vale Presents' About page to the source trail and updated `reviewedAt`. The About page is an official network biography, not Joseph's personal website, so the profile's `website` field remains empty.
2. **The high-value thin-profile queue narrowed:** Three profiles still lack both a description and website: Eira Major, Mark R. Healy, and ZoomDoom Stories. No show relationships or show metadata changed.

### Verification and review

- An independent read-only review confirmed the description and source URL are supported by [Night Vale Presents' About page](https://www.nightvalepresents.com/about), and confirmed it should not be labeled Joseph's personal website.
- `npm run build:catalog` and `npm run build:pages` — passed; the generated Joseph Fink profile includes the description, source-backed review date, and source trail.
- `npm --prefix backend run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; familiar relationship type/role warnings remain.
- `npm --prefix backend run test:entity-graph` — passed, 6/6. `npm --prefix backend run test:entity-pages` — passed, 13/13. The graph-report snapshot now expects three thin high-value profiles.
- `npm run report:entity-graph` — 132 entities, 330 relationships, 266 linked shows, and three profiles still missing both description and website.
- `npm run check:generated`, `npm run check:release-artifact`, and `git diff --check` — passed. The release artifact reports 752 shows, 54 collections, 132 entities, 72 indexable entities, and no warnings.
- No entity relationships, show metadata, ratings, or review tiers changed. No commit, push, deployment, production/host operation, service/timer change, database mutation, or backup operation occurred.

Operation Cathedral remains in progress. Continue with primary-source profile improvements and keep personal websites distinct from official organization biographies.

## 2026-12-02 — cycle 22

### Findings addressed

1. **Mark R. Healy's profile lacked a bio and creator site:** Added the official `markrhealy.com` URL, which redirects to his personal author page and is linked from his official Road of Shadows site. Added the source-supported description “Author and musician who creates audio drama podcasts and the Hibernal music project,” added the direct About page to the source trail, and updated `reviewedAt`.
2. **The high-value thin-profile queue narrowed:** Eira Major and ZoomDoom Stories remained without both a description and website. Existing Mark show links were not changed.

### Verification and review

- An independent read-only review confirmed the About page supports the description and that the custom domain is a valid personal-site URL.
- `npm run build:catalog` and `npm run build:pages` — passed; the generated Mark R. Healy page includes the description and official-site link.
- `npm --prefix backend run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; existing relationship type/role warnings remain.
- `npm --prefix backend run test:entity-graph` — passed, 6/6. `npm --prefix backend run test:entity-pages` — passed, 13/13; report snapshot expects two thin high-value profiles.
- `npm run check:generated`, `npm run check:release-artifact`, and `git diff --check` — passed. The release artifact reports 752 shows, 54 collections, 132 entities, 72 indexable entities, and no warnings.
- No entity relationships, show metadata, ratings, or review tiers changed. No commit, push, deployment, production/host operation, service/timer change, database mutation, or backup operation occurred.

Operation Cathedral remains in progress. Continue with first-party entity biographies and do not treat a company page as a person's personal website.

## 2026-12-02 — cycle 23

### Findings addressed

1. **Eira Major's profile lacked a factual lede:** Added “Writer and audio drama creator based in Manchester,” directly supported by the official Hanging Sloth About page, and updated `reviewedAt`. Kept `website` empty because the source is the production company's site and no verified personal site was established.
2. **The report's thin high-value queue narrowed to ZoomDoom Stories:** The report flags profiles missing both a description and website; it no longer flags Eira after the description was added. The missing personal-site URL is intentionally unresolved.

### Verification and review

- An independent read-only review confirmed the lede and that the company website should not be placed in Eira's person-level `website` field. The official About URL was already in the source trail.
- `npm run build:catalog` and `npm run build:pages` — passed; the generated Eira page renders the new description.
- `npm --prefix backend run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; existing relationship type/role warnings remain.
- `npm --prefix backend run test:entity-graph` — passed, 6/6. `npm --prefix backend run test:entity-pages` — passed, 13/13; report snapshot expects one profile missing both fields.
- `npm run check:generated`, `npm run check:release-artifact`, and `git diff --check` — passed. The release artifact reports 752 shows, 54 collections, 132 entities, 72 indexable entities, and no warnings.
- No entity relationships, show metadata, ratings, or review tiers changed. No commit, push, deployment, production/host operation, service/timer change, database mutation, or backup operation occurred.

Operation Cathedral remains in progress. Continue with first-party sources and keep creator identity fields separate from company links.

## 2026-12-02 — cycle 24

### Findings addressed

1. **ZoomDoom Stories' profile lacked a factual lede:** Added “Production company behind the fiction podcasts Mirrors, SPINES, and The Six Disappearances of Ella McCray,” supported by the official show pages already in its source trail, and updated `reviewedAt`. Kept `website` empty because the available URLs are show-specific, not a company site.
2. **The thin high-value queue is now empty:** All four profiles previously missing both a description and website now have source-backed descriptions. Eira Major and ZoomDoom Stories still have no verified personal/company site; the report's zero count means no profile is missing both fields, not that every entity has a website.

### Verification and review

- An independent read-only review confirmed the two official show pages support the production-company attribution and recommended “fiction podcasts” to avoid labeling SPINES as an audio drama. The record's existing source trail already includes both pages.
- `npm run build:catalog` and `npm run build:pages` — passed; the generated ZoomDoom Stories profile renders the description.
- `npm --prefix backend run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; existing relationship type/role warnings remain.
- `npm --prefix backend run test:entity-graph` — passed, 6/6. `npm --prefix backend run test:entity-pages` — passed, 13/13; report snapshot expects zero profiles missing both fields.
- `npm run check:generated`, `npm run check:release-artifact`, and `git diff --check` — passed. The release artifact reports 752 shows, 54 collections, 132 entities, 72 indexable entities, and no warnings.
- No entity relationships, show metadata, ratings, or review tiers changed. No commit, push, deployment, production/host operation, service/timer change, database mutation, or backup operation occurred.

Operation Cathedral remains in progress. The entity-page completeness pass is complete for the four high-value profiles; continue with other evidence-led catalogue, discovery, submission, and operations findings.

## 2026-12-02 — cycle 25

### Findings addressed

1. **Partial creator links no longer erase grouped legacy credits:** Updated the display and structured-data projection to split grouped creator strings only when a complete normalized name matches a linked creator entity. The page now keeps other credited names as text, in source order, alongside linked creator profiles. This remains a presentation-only operation; it does not rewrite catalogue source fields or create relationships. Added regression coverage for comma/“and”, pipe, and slash separators, and documented the behavior in `docs/CREATORS.md`.
2. **Kept the Hubris relationship deferred after reconciling source evidence:** The current Apple show page identifies `Mr. Hubris` as the show-level Creator; Caroline Mincks, Anne Baird, and Tal Minear appear in episode/trailer credits. The redirected RSS feed was not available for verification, and the historical factual-entity review had treated Tal's Hubris evidence as low confidence. No Tal relationship was added. The show remains unlinked, with its source credit and imported review status unchanged.

### Verification and review

- An independent read-only review confirmed the renderer's grouped-credit behavior and flagged the mismatch between the local grouped credit and the current Apple show-level Creator field. That mismatch was resolved conservatively by removing the proposed Hubris link.
- `npm run build:catalog` and `npm run build:pages` — passed.
- `npm --prefix backend run validate:data` — passed for 752 shows and 54 collections with 0 content-integrity errors; familiar relationship type/role warnings remain.
- `npm --prefix backend run test:entity-graph` — passed, 6/6. `npm --prefix backend run test:entity-pages` — passed, 14/14. `npm --prefix backend run test:show-render` — passed, 18/18.
- `npm run check:generated` and `npm run check:release-artifact` — passed; release artifact reports 752 shows, 54 collections, 132 entities, 72 indexable entities, and no warnings. `git diff --check` — passed.
- `npm run report:entity-graph` — 752 shows, 132 entities, 330 relationship records, 266 linked shows, and 61 shows with a creator relationship. The renderer change did not alter graph counts.
- No entity relationships, show metadata, ratings, or review tiers changed. No commit, push, deployment, production/host operation, service/timer change, database mutation, or backup operation occurred.

Operation Cathedral remains in progress. Next, reconcile source conflicts in the attribution review queue and continue with the highest-value discovery, submission, and operational findings.

## 2026-12-02 — cycle 26

### Findings addressed

1. **Off-site backup freshness used a rounded-down hour count:** The local monitor divided elapsed seconds by 3,600 before applying its 30-hour limit, so markers nearly 31 hours old could pass. It now compares elapsed seconds directly with the configured threshold and reports the measured age and limit in seconds.
2. **The boundary regression is deterministic:** The extracted-function fixture now fixes its clock and tests a marker exactly 30 hours old and one second over the limit, in addition to fresh, 31-hour-old, missing-marker, and disabled-timer cases.

### Verification and review

- `npm run test:tools -- --test-name-pattern='enabled offsite freshness'` — passed, all 234 tool tests. The repository script ran the complete tool suite; the exact-threshold and one-second-over checks passed within it.
- An independent read-only review confirmed the fixed clock and marker timestamp make the 30-hour and 30-hours-plus-one-second boundary assertions deterministic.
- `git diff --check` — passed. No production host, systemd service/timer, backup marker, repository, or database was accessed or changed.
- `npm run benchmark:discovery -- --strict` — returned exit 2 because six frozen v1 catalogue observations have drifted. Review mapped the changes to current genre additions, full-cast format updates, and Edict Zero FIS's move to completed. The changed cases are `identity-taxonomy-horror`, `identity-taxonomy-sci-fi`, `identity-taxonomy-full-cast`, `facet-finished-sci-fi`, `context-late-night-horror`, and `lifecycle-finished-catalogue`; no Discovery 2.0 assertion failed. The independent reviewer found no result removals or relevance regression. Source review remains incomplete for A Voice From Darkness' added genre (no field-level provenance) and two feed-derived format updates whose feeds were not retrievable. Catalogue metadata and the historical baseline remain unchanged. `npm run benchmark:discovery -- --strict --allow-catalogue-drift` passed with 160 supported checks and all 84 Discovery 2.0 assertions passing; this reports reviewed drift without changing the baseline.
- Independent read-only review identified a submission observability gap: maintainer actions overwrite the current review snapshot, with no persistent action history. A lifecycle map now covers creation, review, importer handoff, publication/recovery, listener reviews, retention, and deletion. Any implementation must record only minimal transition data and expire history when the parent submission is redacted or deleted.

Operation Cathedral remains in progress. Next, decide and implement the smallest privacy-safe submission-history improvement, then re-run focused lifecycle and retention validation.

## 2026-12-02 — cycle 27

### Findings addressed

1. **Submission moderation now has a typed private action history:** Added a constrained `submission_events` table and records for intake, moderation changes, committed importer links/resolution, publication recovery, and listener-review save/publish/unpublish actions. Event writes are atomic with the state changes they describe. Transient importer handoff claims/releases are not recorded.
2. **History keeps only lifecycle metadata:** Events contain allow-listed event/actor kinds, status and priority deltas, optional candidate/show IDs, and a server timestamp. Maintainer-session events never copy the reviewer label from the submission row; system recovery events may keep a static action label. Events do not copy submission text, internal notes, contact information, request metadata, or listener-review content. The history is returned only with authenticated maintainer detail responses, which are no-store, and the UI shows the newest 50 rows while explaining that older actions are unavailable.
3. **History follows submission retention:** Cleanup deletes event rows at the configured 180-day personal-data cutoff before deleting a submission or redacting a published listener-review submission that must remain for public display. The separate importer candidate/source retention path was not changed or represented as covered by this event cleanup.

### Verification and review

- `npm run test:submission-history` — passed, 91/91. It covers schema migration and recovery, idempotent creation, event privacy, maintainer authorization/rendering, importer resolution/recovery, listener-review moderation, and retention cleanup.
- `git diff --check` — passed. No catalog data, live database, production host, service/timer, backup repository, commit, push, or deployment was changed.
- `backend/README.md` documents the event scope, shared-session identity semantics, retention boundary, and lack of historical backfill.

Operation Cathedral remains in progress. Next, audit the separate importer records that can retain submission-derived material, then continue with the remaining evidence-led discovery and operational findings.

## 2026-12-02 — cycle 28

### Findings addressed

1. **The submission cutoff does not cover importer handoff copies:** A read-only trace confirmed `seedSubmissionForMaintainer()` copies title, creator, short description, selected tags, suggested descriptors, and official/RSS URLs into the candidate objective and `catalog_import_runs.input_json`. Candidate metadata/events retain the submission ID. The normal submission cleanup deletes or redacts the intake row and its submission events but does not scrub those separate import records. The intake path does not copy contact email, source IP, or user agent into the handoff seed.
2. **Importer retention has a narrower existing rule:** Published candidates have raw fetched source bodies compacted after 90 days on importer startup; normalized source data remains, and unpublished candidate/run records have no age cutoff. No candidate or import-run data was deleted or rewritten: a shared or active candidate may contain non-submission evidence needed for review, and the repository instructions prohibit deleting data without an explicit request.
3. **Documented the actual retention boundary:** The backend README now states what the submission setting deletes/redacts, what the handoff copies, and that importer records need a separate source-aware retention policy that preserves active shared candidates and published records.

### Verification and review

- Read-only source trace covered `seedSubmissionForMaintainer()`, `seedCandidates()`, candidate/run persistence, and `compactPublishedSnapshots()`; no live SQLite database was opened.
- `git diff --check` — passed.
- The importer-copy retention gap remains open for a dedicated policy and implementation decision. This cycle does not claim that deleting/redacting a submission erases all submission-derived importer data.

Operation Cathedral remains in progress. Next, design a source-aware importer retention policy that can distinguish submitted-only material from independent evidence and preserve active or published candidate history, then continue the remaining mission findings.

## 2026-12-02 — cycle 29

### Findings addressed

1. **Closed two reviewer-label retention leaks:** Submission lifecycle events now store a blank label for maintainer-session actions, even when a request supplies an email in `reviewedBy`; the static system label remains allowed. Submission-to-import handoff now uses the fixed actor `authenticated-maintainer` for candidate events and jobs instead of persisting the self-entered reviewer label.
2. **Expanded the retention map beyond submission handoff rows:** Echo Publisher writes immutable plans, approvals, receipts, review decisions, and public-verification records below runtime `import-staging/echo-publisher/`, with no age-based cleanup in the service. Plans may retain package input and submission IDs; approvals/reviews may retain operator labels and decisions. The app's static mounts exclude `import-staging`.
3. **Confirmed source-cache bodies lack an effective expiry:** `catalog_import_source_cache` stores compressed fetched bodies; although the table has `expires_at`, the importer writes it as null and the getter ignores it. The 24-hour Apple freshness check only governs reuse. Cache rows remain until a later fetch replaces them; the general data-retention job does not compact them.
4. **Documented the operational boundary without purging evidence:** Updated `backend/README.md` to distinguish submission cleanup, importer handoff copies, Echo Publisher files, and source-cache bodies. No candidate, cache, publication, or recovery record was deleted or rewritten. A future source-aware policy must preserve active shared/published candidate evidence and unfinished publication/recovery state while defining safe compaction for raw fetch bodies and closed publisher artifacts.

### Verification and review

- The independent importer-retention audit was checked against `echo-publisher.js`, `import-store.js`, `import-service.js`, and `server.js`; no cleanup implementation or application static mount for `import-staging` was found.
- `npm run test:submission-history` — passed, 91/91, including regressions that reject an email in lifecycle event JSON and importer handoff events/jobs.
- `git diff --check` — passed for the documentation update. No live SQLite database, production host, service/timer, backup repository, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. Next, select a bounded source-cache compaction policy with explicit recovery and active-candidate protections, then continue the independent discovery and operational workstreams.

## 2026-12-02 — cycle 30

### Findings addressed

1. **Applied a bounded source-cache body policy:** New importer cache rows receive a 90-day expiry. On importer startup, expired cache rows have only their compressed raw bodies cleared; row identity, fetch status/time, payload hash, normalized data, and truncation marker remain. Legacy rows without `expires_at` use their fetch time and the same cutoff.
2. **Kept RSS refreshes compatible with compaction:** Compaction clears ETag and Last-Modified at the same time as the body so an expired feed cache cannot send a conditional request that requires the removed body. It therefore falls through to a full fetch. Candidate source snapshots and Echo Publisher review/recovery records are outside this operation.
3. **Added regression coverage and documented the policy:** The store test checks old-vs-fresh cache behavior, body removal, validator reset, and preservation of normalized evidence and content hash. `backend/README.md` now describes the 90-day source-cache policy separately from published candidate snapshot compaction.

### Verification and review

- `npm run test:importer` — passed, 95/95. It covers importer stores, adapters, and service startup compaction, including legacy cache rows without expiry.
- `git diff --check` — passed after the source-cache implementation.
- The compaction function is source-cache scoped and does not delete SQLite rows or candidate, submission, publisher, or recovery data. No live database, production host, service/timer, backup repository, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. Next, review discovery relevance evidence and address a narrow query-semantics issue without changing catalog data or weakening public result gates.

## 2026-12-02 — cycle 31

### Findings addressed

1. **Collection search now treats the query as independent terms:** A collection matches when every normalized query term appears somewhere in its title, description, tags, or included-show metadata. Term order no longer matters, and terms can match different fields. Empty queries still match all collections; mood filtering and collection ordering are unchanged.
2. **Added a browser regression for cross-field and reversed terms:** The smoke case searches `impact walks` and `walks impact`, confirming that “Best for long walks” is discoverable through its title plus the included show “Impact Winter.” No collection or show metadata changed.

### Verification and review

- `npm run test:smoke:compat -- --suite=discovery --browser=chromium` — passed; the runner completed its Library/Personal Discovery and Discovery, URL state, and navigation history suites, 20/20 total tests. The new collection-search regression passed in Chromium.
- `git diff --check` — passed. No generated catalog files, public result gates, or collection records changed.

Operation Cathedral remains in progress. Continue with the human-judged discovery relevance benchmark gap, then return to the remaining architecture, privacy, reliability, accessibility, and operational findings.

## 2026-12-02 — cycle 32

### Findings addressed

1. **Maintainer API events no longer take actor identity from request labels:** Import and collection route actions now persist the fixed `authenticated-maintainer` actor class rather than a self-entered `reviewedBy` string. Explicit candidate/submission `reviewedBy` fields remain as separate editable metadata and do not authenticate an individual.
2. **Importer review history no longer copies notes or reviewer labels:** `reviewForMaintainer()` records an allow-listed lifecycle payload (status/scope, duplicate IDs, edited field names, and cancelled job IDs), rather than spreading free-text review notes and labels into an event. The current candidate fields still hold their existing values; no historical rows were rewritten.
3. **Documented the identity and retention boundary:** The backend README now distinguishes fixed action actors and minimized event history from the existing current review fields, which are outside the submission-event cutoff.

### Verification and review

- `npm run test:submission-history` — passed, 92/92. Regression coverage verifies importer review events omit a supplied email and private note while retaining lifecycle state; the protected maintainer route also records the shared-session actor class.
- `git diff --check` — passed after this privacy update.
- No live SQLite database, production host, service/timer, backup repository, commit, push, deployment, or historical row was changed.

**Remaining boundary:** Current candidate `reviewedBy` and `reviewNotes` values, plus closed candidate/job/event/run records, still have no general age-based cleanup. These fields are kept separate from minimized action events; no blanket purge was introduced because active/shared candidates and publication evidence need a source-aware lifecycle.

Operation Cathedral remains in progress. Next, design candidate and handoff retention around submitted-only copies versus independent evidence, then continue with the human-judged discovery relevance benchmark gap.

## 2026-12-02 — cycle 33

### Findings addressed

1. **Closed a residual importer review-event privacy leak:** Independent review found that arbitrary detail property names and duplicate-target strings could enter retained event JSON. Event detail names now come from the editable-field allowlist, and duplicate references are represented only by fixed update flags. A regression checks an email-shaped unknown detail key and both duplicate target fields; current candidate values retain their pre-existing behavior.
2. **Completed the source-aware retention audit without purging data:** New submission handoffs copy submitted values into run input and candidate objective fields without recording field-level origin evidence. Existing candidates may mix submitted and independently verified values, so primary-source IDs and handoff links cannot safely authorize field deletion. The audit recommends per-field origin tracking for new handoffs, terminal-job-aware run-input compaction, protection for active/shared/published candidates, and preserving publisher recovery artifacts until terminal verification. Legacy mixed-origin fields remain unknown and must be preserved pending a policy and better evidence.
3. **Measured a synthetic catalog-scale baseline:** An independent benchmark run at 25,000 synthetic shows measured 4,970.78 ms catalog loading, 1,595.94 ms artifact generation, 1,525.27 ms search P95, 3,949.15 ms discovery startup, and 3,584.37 ms to generate a 250-page sample (358.4 seconds projected for all show pages). The temporary fixture was removed. These results identify a scale-growth lead, not current production slowness; a versioned performance budget and profiling remain open.

### Verification and review

- `npm run test:importer` — passed, 97/97. The focused privacy-event regression also passed after adding both duplicate-target branches.
- Independent follow-up confirmed that unknown detail keys and duplicate-target values no longer enter review-event JSON. Candidate `reviewedBy` and `reviewNotes` remain separate, current-row retention gaps.
- `git diff --check` — passed. No catalog data, historical rows, live database, production host, service/timer, backup repository, commit, push, or deployment was changed.

Operation Cathedral remains in progress. Next, establish a reproducible performance budget from the synthetic baseline, continue the human-judged discovery relevance investigation, and implement source-origin tracking only with a retention lifecycle that protects active work and publisher recovery.

## 2026-12-02 — cycle 34

### Findings addressed

1. **Maintainer selection now preserves keyboard focus at desktop widths:** Queue selection replaces the selected queue button, then moves focus to the detail heading at every viewport. Compact layouts still scroll the detail panel into view. The shared helper covers both submission and catalog-import queues.
2. **Submission listboxes no longer add every option to the Tab order:** Show-search results, tag suggestions, and the custom-tag option now use `tabindex="-1"`; their existing combobox inputs retain arrow-key navigation through `aria-activedescendant`. Browser coverage presses Tab from both open popups and confirms focus moves outside their options.
3. **Defined a human relevance annotation protocol without inventing labels:** Added a blinded, versioned protocol and JSON Schema for graded listener or editorial judgments. It keeps rank/model output out of annotation records, preserves hard-constraint checks as separate gates, and labels authored collections as an editorial proxy only. No human judgments have been fabricated or added.
4. **Reconciled the progress-log snapshot:** Cycle 1's open retention-test note is now explicitly dated to that cycle and points to cycle 4. Its open scale-baseline note points to cycle 33's measured synthetic baseline; authored-catalogue production baselines and a versioned performance budget remain open.

### Verification and review

- `npm run test:smoke:required` — passed with exit status 0. The suite includes the desktop maintainer-focus regression, keyboard checks for the open tag/show listboxes, and the protected maintainer workspace smoke. The first attempt exposed a missing import-page helper re-export; it was added before the successful complete rerun.
- `npm run test:discovery-benchmark` — passed, 34/34, including the new blind-annotation schema contract check.
- `npm run test:importer` — passed, 97/97.
- `npm run test:offsite-backup-workflow` — passed, 18/18, including authorization states, mismatch-before-side-effects, marker behavior on local-prune failure, and selected restore verification in a temporary local Restic repository.
- `git diff --check` — passed. No catalog data, human labels, historical rows, live database, production host, service/timer, backup repository, commit, push, or deployment was changed.

Operation Cathedral remains in progress. Next, profile the 25,000-record page-generation and search paths under a reproducible environment, continue source-aware importer-retention implementation planning, and obtain qualified blinded relevance judgments before making ranking-quality claims.

## 2026-12-02 — cycle 35

### Findings addressed

1. **Captured a reproducible 25,000-show scale run with its environment:** Re-ran the synthetic benchmark on Linux x64 / Node 22.23.4 / Intel i5-9400F, recording 5,002.40 ms catalogue load, 1,706.15 ms artifact generation, 4,053.26 ms Discovery startup, and 2.66 GB peak RSS. The full selected measurements and fixture details are in [the dated scale report](catalog-scale-baseline-2026-12-02.md).
2. **Made the benchmark interpretation explicit:** The 20 search samples are five measurements per query across four queries, with no separate warm-up phase; per-query reported p95 is only the max of five values. The reported broad query returns all 25,000 synthetic shows. The 250-page sample took 3,701.88 ms, but the 370,188 ms all-page figure is a linear batch projection; production show pages render on demand. The 2026-09-29 report used a different host, so the timing difference is not evidence of a regression.
3. **Kept budget and optimization claims evidence-bound:** No latency threshold or architecture change was inferred from one synthetic run. A stable budget still needs configurable warm-up/measurement counts, repeated runs on a controlled host, per-query distributions, and browser transfer/hydration measurements. Any scorer change remains gated on complete ordered-result parity and preserved evidence rules.

### Verification and review

- `npm run benchmark:catalog-scale -- --sizes 25000 --coverage-samples 12 --page-samples 250 --json` — passed; the synthetic temporary fixture was removed and authored catalogue files remained untouched.
- `npm run test:discovery-benchmark` — passed, 34/34, including the versioned relevance schema check.
- `git diff --check` — passed. No catalog data, human judgments, live database, production host, service/timer, backup repository, commit, push, or deployment was changed.

Operation Cathedral remains in progress. Next, improve benchmark sample controls and run distributions, then profile the broad search and per-request show renderer with the relevance gates preserved.

## 2026-12-02 — cycle 36

### Findings addressed

1. **Repeated the 25k synthetic run on one host:** Three same-host runs produced median catalogue loading of 5,049.65 ms, artifact generation of 1,706.15 ms, Discovery startup of 4,030.24 ms, and 250-page markup generation of 3,727.73 ms. Median broad-query average was 1,483.90 ms across run averages, with observed run averages from 1,482.67 to 1,512.96 ms. Median peak RSS was 2.63 GB. Full per-query figures and run ranges are recorded in the dated baseline report.
2. **Kept search tails and page projection properly scoped:** Each per-query `p95` is a five-sample maximum; the mixed 20-sample aggregate combines four query classes. The 250-call sample measures `createShowPageMarkup()` only; it omits route/service and response work. The linear all-pages projection is not a build or startup measurement. The 2026-09-29 report now also identifies its five-sample p95 as a maximum.
3. **Confirmed the broad query is the scale-sensitive path:** `synthetic creator` returns all 25,000 synthetic shows and remains roughly 1.48–1.51 seconds across the three runs. No ranking or evidence-gate changes were made.

### Verification and review

- `npm run benchmark:catalog-scale -- --sizes 25000 --coverage-samples 12 --page-samples 250 --json` — passed three times. Each synthetic fixture was removed; authored catalogue files remained untouched.
- `git diff --check` — passed.
- No production/host changes, live database access, service/timer changes, backup operations, commit, push, or deployment occurred.

Operation Cathedral remains in progress. Next, add explicit benchmark warm-up/sample controls and measure the actual show route separately before setting a performance budget or changing broad-query ranking.

## 2026-12-02 — cycle 37

### Findings addressed

1. **Added configurable search warm-ups and sample counts to the synthetic scale benchmark:** The runner defaults to two warm-ups and five measured iterations per query; both counts can be configured from the CLI. Warm-up calls are excluded from output samples, and JSON includes the configured counts. Console output now reports per-query averages, sample p95 values, and result counts rather than one mixed-query summary. Argument parsing rejects negative warm-ups and zero measured iterations.
2. **Captured a warmed 25,000-show follow-up:** Three warm-ups and 20 measured samples per query on the same Linux / Node host gave a broad `synthetic creator` query average of 1,486.76 ms, nearest-rank p95 of 1,525.13 ms, and max of 1,536.70 ms. An exact-title query had one 347.62 ms transient; reporting its maximum beside p95 makes the small-sample tail visible. Full results are in [the dated scale report](catalog-scale-baseline-2026-12-02.md).
3. **Kept route and budget conclusions open:** The run still measures direct show-markup generation, not an HTTP request through the public route. One warmed process is insufficient for a performance budget; repeat the per-query distributions on the same host and benchmark route latency, transfer, and concurrent-request memory separately.

### Verification and review

- `npm run test:fast` — passed, 12/12, including defaults, custom warm-up/sample arguments, invalid-count rejection, and nearest-rank percentile behavior.
- `npm run benchmark:catalog-scale -- --sizes 25000 --coverage-samples 12 --page-samples 250 --search-warmup-iterations 3 --search-iterations 20 --json` — passed. The synthetic fixture was removed; authored catalogue files remained untouched.
- `git diff --check` — passed after the benchmark and report updates.
- No production/host changes, live database access, service/timer changes, backup operations, commit, push, or deployment occurred.

Operation Cathedral remains in progress. Next, measure the actual on-demand show route and browser transfer/hydration separately, then repeat the warmed query run before selecting any latency budget. Continue source-aware retention planning and obtain qualified blinded relevance judgments before making ranking-quality claims.

## 2026-12-02 — cycle 38

### Findings addressed

1. **Added an isolated on-demand show-route benchmark:** `npm run benchmark:show-route` starts the actual backend against a deterministic temporary catalogue and temporary SQLite database, samples `/shows/:showId` over loopback HTTP, and removes the fixture on exit. The tool supports warm-ups, request count, concurrency, and JSON output. It does not read or modify authored catalogue records.
2. **Measured the 25k route across three serial processes:** Each run used three warm-ups and 20 measured requests. Median full-response medians were 4.27–4.41 ms, per-run nearest-rank p95 values were 5.62–5.70 ms, the HTML response was 53,791 bytes, and startup-to-health ranged from 8.31–8.40 seconds. Sampled backend RSS peaks were 796.96–805.24 MB. A separate three-batch burst of eight concurrent requests measured 18.17 ms full-response median, 30.65 ms p95, and 798.71 MB sampled RSS peak. Full methodology and limitations are in [the route report](show-route-benchmark-2026-12-02.md).
3. **Kept operational limits explicit:** Route timings use local HTTP and a synthetic record, exclude TLS/proxy compression and browser work, and do not establish production latency or sustained-concurrency budgets. The page-render loop from the scale runner remains a direct in-memory benchmark; route measurements are now separately available.

### Verification and review

- `npm run test:fast` — passed, 15/15, including route-benchmark argument validation, nearest-rank summary behavior, and explicit byte units.
- `npm run benchmark:show-route -- --size 100 --warmup-requests 1 --requests 2 --concurrency 1 --json` — passed as an integration smoke against the real backend and actual route.
- `npm run --silent benchmark:show-route -- --size 25000 --warmup-requests 3 --requests 20 --concurrency 1 --json` — passed three times on the same host.
- `npm run --silent benchmark:show-route -- --size 25000 --warmup-requests 3 --requests 24 --concurrency 8 --json` — passed; all 24 responses returned HTTP 200.
- Synthetic files and SQLite databases were removed after each run; no authored catalogue records, production host, live database, service/timer, commit, push, or deployment were accessed or changed.

Operation Cathedral remains in progress. Next, repeat the warmed search measurements on this host, capture browser parse/hydration and production-equivalent transfer behavior, and continue the independent retention, relevance, privacy, reliability, accessibility, and operational workstreams.

## 2026-12-02 — cycle 39

### Findings addressed

1. **Repeated the warmed 25k search benchmark three times:** Each process used three warm-ups and 20 measurements per query. The broad `synthetic creator` query averaged 1,486.76–1,514.87 ms with per-run nearest-rank p95 values of 1,525.13–1,584.64 ms. One exact-title sample had a 347.62 ms transient; the other two processes peaked at 67–70 ms. Full per-query distributions are in the [scale baseline report](catalog-scale-baseline-2026-12-02.md).
2. **Made browser transfer a real local HTTP fetch:** The browser benchmark now serves compact synthetic search-index JSON from a temporary loopback HTTP endpoint, then measures body receipt, JSON parse, hydration, query, and card render in Chromium. A 390 × 844 sample measured a 33,464,781-byte response, 136.60 ms request, 89.40 ms parse, 2,616.60 ms hydration, 93.40 ms search, and 15.60 ms render. The disk artifact is 44,677,283 bytes because it is pretty-printed; it is distinct from the compact response. No internet/CDN/compressed delivery was measured.
3. **Kept these values separate from production budgets:** Search runs use a deterministic fixture and a small fixed query mix. Browser measurements are one local sample. The actual show route has its own three-run synthetic baseline; authored-record complexity, production proxy behavior, and sustained user traffic remain unmeasured.

### Verification and review

- `npm run test:fast` — passed, 15/15 after the benchmark changes.
- `npm run --silent benchmark:catalog-scale -- --sizes 25000 --coverage-samples 12 --page-samples 250 --search-warmup-iterations 3 --search-iterations 20 --json` — passed three times on the same host; temporary fixtures were removed.
- `npm run --silent benchmark:catalog-scale -- --sizes 25000 --coverage-samples 12 --page-samples 250 --search-warmup-iterations 1 --search-iterations 1 --browser --json` — passed with a headless 390 × 844 Chromium browser and a temporary local HTTP transfer fixture.
- `node --check tools/benchmark-catalog-scale.js` and `node --check tools/benchmark-show-route.js` — passed.
- `git diff --check` and whitespace/final-newline scan of the new route benchmark files and touched reports — passed.
- No authored catalogue data, production host, live database, service/timer, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. Next, profile any proposed broad-query optimization only with complete ordered-result and evidence-gate parity, and continue the remaining source-aware retention, human relevance, privacy, reliability, accessibility, and operational workstreams.

## 2026-12-02 — cycle 40

### Findings addressed

1. **New submission handoffs now record field origin:** Title, creator, description, RSS/official URLs, selected tags, and suggested descriptors receive field-evidence entries marked `sourceType: submission`, `method: listener-submission`, confidence zero, and unselected. These entries preserve where a candidate value came from without presenting it as verified metadata. Existing automatic-source evidence and reviewer selection behavior are unchanged.
2. **Removed duplicate copies from new handoff run/event records:** New submission seed runs store only a source label and seed count, not the submitted values. The `submission-handed-off` importer event no longer repeats the submission ID. The candidate objective and its source-submission IDs remain for the working copy and relational trace.
3. **Preserved legacy and active records:** Existing candidate, event, and run rows were not rewritten or purged. The candidate objective still holds the submitted values, and no new age-based candidate deletion was introduced; safe candidate and legacy-run retention policy remains open.

### Verification and review

- `npm run test:importer` — passed, 97/97, including a full rerun after adding an assertion that field-origin evidence and source-submission IDs survive preparation. The handoff regression also checks metadata-only run input, the empty handoff event payload, stable submission linkage, and no reviewer identity leakage.
- `npm run test:submission-history` — passed, 93/93, including submission retention behavior, historical schema migrations, handoff flows, and public review privacy.
- `git diff --check` — passed.
- No live SQLite database, production host, service/timer, backup repository, authored catalogue data, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. Next, determine a source-aware retention policy for existing closed records without compromising active/shared candidates or publisher recovery; continue the independently reviewed discovery, reliability, privacy, accessibility, and operational workstreams.

## 2026-12-02 — cycle 41

### Findings addressed

1. **Made new submission field evidence attributable to one source record:** Added `source_submission_id` to importer field evidence. New handoffs store that ID with each submitted field value, and evidence deduplication now distinguishes two submissions that supplied the same value. Existing rows migrate with an empty source ID and keep their original values unchanged.
2. **Kept published candidate handoffs value-minimal:** A new submission linked to an already published candidate adds its ID to the candidate trace and keeps the relational submission link, but does not copy its field values into the published candidate's evidence. This was changed after independent review flagged the added persistence as a retention regression.
3. **Kept the larger retention gap explicit:** This provenance enables future source-aware cleanup; it does not erase submitted values already stored in candidate objectives, legacy run inputs, or publisher records. No retention period or purge policy was introduced, and no existing data was deleted or redacted.
4. **Completed a public API/privacy pass:** Reviewed public catalogue projections, review gating, static review-file access, submission context, response payloads, notifications, and reviewer identity serialization. No exploitable leak or authorization defect was found. One low-priority test-coverage opportunity remains for combined projection sentinels covering draft entities, unpublished shows, and private importer identity fields.

### Verification and review

- `npm run test:importer` — passed, 97/97 after the published-candidate retention adjustment.
- `npm run test:submission-history` — passed, 94/94, including migration of existing evidence rows with their prior values intact.
- Independent retention-provenance review caught the published-candidate value-copy risk; the path was narrowed and re-reviewed with no remaining actionable finding.
- Independent public API/privacy review found no exploitable defect; only a regression-test coverage opportunity was reported.
- `git diff --check` — passed before the final test adjustment; rerun after this log update.
- No live SQLite database, production host, service/timer, backup repository, authored catalogue data, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. Next, build a read-only importer retention inventory over an explicitly supplied isolated database snapshot, including candidate/run ages, source-specific evidence, active jobs, submission links, published records, and recovery references. Keep the report non-destructive and do not infer a purge policy from its counts.

## 2026-12-02 — cycle 42

### Findings addressed

1. **Added a read-only importer retention inventory:** The new `import:retention-audit` command requires explicit absolute SQLite and runtime snapshot paths, emits aggregate status/age/dependency and recovery counts, and keeps `policyDecision` at `not-evaluated`. It never marks records for deletion and emits no record IDs, payloads, actor labels, URLs, filenames, or paths.
2. **Made snapshot reads fail closed:** SQLite bytes are loaded into a read-only in-memory database; the tool rejects `-wal`, `-shm`, and `-journal` sidecars instead of opening the supplied file in WAL mode. Legacy snapshots without source-submission provenance, invalid dates, malformed publisher artifacts, unknown artifact schemas, invalid recovery data, unsafe recovery paths, and untrusted symlinks are reported incomplete.
3. **Bounded and simplified artifact scanning:** JSON reference traversal is iterative with depth, node, and reference-item budgets; excess nesting or large arrays make the report incomplete rather than crashing or implying full coverage. Duplicate helper definitions found in the initial review were removed, and the publication journal uses the canonical read-only manifest validator for contained paths and symlink backup checks.
4. **Kept retention policy unresolved:** The inventory is an evidence-gathering tool, not a deletion decision. Existing candidate, submission, publisher, and recovery data was not modified or removed. Snapshot counts alone do not establish purge eligibility.

### Verification and review

- `npm run test:import-retention-audit` — passed, 12/12, covering privacy-safe output, unchanged SQLite bytes, no generated sidecars, malformed and unknown artifact shapes, deep/large JSON, old provenance schema, malformed recovery data, unsafe paths/symlinks, and strict arguments/timestamps.
- `node --check` — passed for the inventory common/runtime modules, CLI, regression test, and shared publication journal validator.
- `git diff --check` and trailing-whitespace/final-newline scan of new audit files — passed.
- Independent review caught a duplicate recovery reference count, timestamp normalization, weak metadata-only run classification, monolithic CLI structure, unexpected JSON shape/depth, WAL sidecar risk, unbounded queued references, and incomplete journal path/symlink validation. Each finding was corrected and re-reviewed; no actionable issue remains.
- No production/live database, runtime service, backup repository, authored catalogue data, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. Next, strengthen response-level privacy regressions for published catalogue projections and investigate whether importer metadata serialization accepts arbitrary identifier keys; do not infer a live data leak without reproducing it against isolated fixtures.

## 2026-12-02 — cycle 43

### Findings addressed

1. **Closed an overbroad public metadata projection:** `serializeRuntimeShow` previously passed `metadata.import.identifiers` through as an arbitrary object. Current source catalogue keys matched known provider identifiers, so this review did not establish a current live data leak; however, an unexpected candidate ID, source-submission ID, or contact field would have been serialized. The public projection now allowlists the six importer fields plus the legacy `podcastIndexGuid` alias and string-only `feedRedirects`.
2. **Fail closed on malformed identifier values:** Primitive and array values for `metadata.import.identifiers` are omitted. Unit coverage verifies both cases and confirms that sentinels do not appear in serialized output.
3. **Added an isolated response-level privacy regression:** A temporary catalogue fixture adds private importer-key sentinels to a published show and a draft entity linked to an unpublished show. Public shows JSON, entity JSON, entity graph, and the published show HTML exclude private sentinels; draft show/entity routes return 404, while established public identifiers remain intact.

### Verification and review

- `npm run test:entity-routes` — passed, 31/31, including the response-level fixture.
- `npm run test:public-projection` — passed, 1/1 after the final malformed-value and HTML-route assertions.
- `npm run test:entity-tooling` — passed, 5/5 after the final primitive/array identifier cases.
- `git diff --check` — passed.
- Independent review confirmed the allowlist preserves current importer fields and the legacy alias, and caught the malformed primitive/array pass-through edge case; both were fixed and re-reviewed with no remaining actionable finding.
- The tests used temporary fixture copies only. No authored catalogue data, production host, live database, service/timer, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. Next, reassess reliability and accessibility coverage against the current worktree, then choose the next evidence-backed improvement without changing the product’s established archive identity.

## 2026-12-02 — cycle 44

### Findings addressed

1. **Fixed focus loss when a mobile show disclosure is hidden at the desktop breakpoint:** An independent accessibility smoke reproduction focused the imported-source disclosure button at 375px, resized to 1024px, and found focus fell to `body` when the button became hidden. Breakpoint synchronization now moves focus to the disclosure’s nearby accessible label or heading before hiding a focused control. It also moves focus to the newly visible toggle if a responsive collapse hides content that currently owns focus, and preserves a visible focus outline on the destination.
2. **Added focused mobile disclosure regression coverage:** The accessibility smoke test opens and closes the source-check disclosure with Enter and Space, runs axe in both states, verifies focus moves to the labelled disclosure when resizing to desktop, and verifies focus remains meaningful when returning to mobile. It uses the local read-only smoke context and asserts there were no mutation attempts.
3. **Kept the finding bounded:** The independent mobile review initially identified missing disclosure interaction coverage but no runtime defect; the accessibility review then reproduced the breakpoint focus loss. No site redesign or catalogue-data change was needed.

### Verification and review

- `npm --prefix backend run test:smoke:detail-disclosures` — passed, 1/1 with keyboard state checks, axe checks, and 375px/1024px responsive focus handoff.
- Independent mobile and public-flow accessibility reviews checked responsive discovery, semantic controls, keyboard behavior, form errors, and reduced-motion coverage. The reproduced focus-loss issue was fixed; no additional confirmed defect was reported.
- No authored catalogue data, production host, live database, service/timer, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. Next, continue the reliability and data-governance review while keeping the open retention-policy decision, live-equivalent performance measurements, and full verification as explicit remaining work.

## 2026-12-02 — cycle 45

### Findings addressed

1. **Made cleanup reject invalid timestamps before touching purge stores:** An invalid `now` value previously reached stores that substituted the actual current time when parsing failed, which could turn a malformed request into real age-based deletion or redaction. The retention service now validates and clones the timestamp before any pruning call. A regression checks invalid strings and invalid `Date` objects and confirms no store method runs.
2. **Kept the published 180-day submission rule intact:** Independent retention review confirmed that old source submission rows can expire while an importer candidate retains copied values and source IDs. This is the documented boundary between intake-row retention and the separate importer-candidate lifecycle. Changing it would require an owner-approved rule; the existing behavior and retention inventory are unchanged, and the inventory reports missing source references as incomplete rather than treating them as purge authorization.
3. **Avoided broadening the cleanup scope:** No candidate, run, field-evidence, publisher, or recovery records were deleted, rewritten, or exempted from their own retention decision.

### Verification and review

- `npm --prefix backend run test:data-retention` — passed, 3/3, including the new fail-closed timestamp case and the existing published-policy cleanup behavior.
- Independent read-only review found the submission-to-importer lifecycle boundary and confirmed that changing cleanup behavior requires an owner-approved retention rule. No unrelated actionable retention-service defect was reported.
- No production/live database, runtime service, backup repository, authored catalogue data, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. Next, continue reliability and privacy review without changing the existing submission or importer retention policy until its cross-system rule is approved; live-equivalent performance and comprehensive verification also remain open.

## 2026-12-02 — cycle 46

### Findings addressed

1. **Added opt-in CPU profiling for broad catalog search:** The synthetic scale benchmark accepts `--profile-query` and `--profile-iterations`. Profiling runs direct scorer calls separately from the normal timing samples, so profiler overhead does not contaminate the reported query latency.
2. **Captured a profiling lead without changing ranking:** A 5,000-show smoke profile measured a broad synthetic-query average of 279.58 ms across two timing samples. In eight profiled scorer calls, accumulated self time was concentrated in the result mapper (`archive-search.js:1356`, 908.94 ms), `normalizeText` (585.59 ms), `tokenizeQuery` (186.81 ms), `toDisplayTag` (113.81 ms), and `hasTokenCoverage` (61.83 ms). This is direct synthetic scorer work, not a full browse-route or production measurement.
3. **Kept optimization gated on behavioral parity:** No scorer changes or latency budget were introduced. Any optimization still needs ordered-result parity and preserved evidence gates.

### Verification and review

- `npm run test:fast` — passed, 17/17, including the profiling CLI contract.
- The 5,000-show profile smoke completed with two ordinary timing samples and eight profiler iterations; this sample is diagnostic only.
- `git diff --check` — passed.
- No authored catalog data, live database, production host, service/timer, backup repository, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. Next, complete the owner-approved importer-copy retention lifecycle and close the maintainer request-origin review.

## 2026-12-02 — cycle 47

### Findings addressed

1. **Set the importer-copy rule from the owner's decision:** Unnecessary listener-submission copies become eligible for redaction 180 days after a candidate closes. Active or shared candidates, published metadata, unresolved accepted submissions, and unfinished or unknown publisher recovery remain protected. Cleanup requires a complete runtime artifact inventory and stays disabled by default; enabling it requires separate owner approval.
2. **Made redaction source-aware and fail-closed:** Rejected/duplicate candidates receive a closure timestamp that survives edits and clears on reopen. The cleanup removes copied values while preserving independently supported values, maintainer attribution, and notes that do not contain high-specificity copied text. It retains one evidence-linked UUIDv4 per source submission; non-UUID IDs are cleared, and missing evidence for a candidate source ID blocks cleanup.
3. **Covered source-cache copies and sharing:** Unshared RSS and Apple-search cache entries are removed when they carry values being redacted. A cache entry remains while any active or unredacted candidate, published identity, or unbound identity still references it. When multiple closed candidates share an entry, the cache is removed only after every relevant owner has been redacted.
4. **Kept legacy unknowns out of the eligible set:** Records without a reliable closure timestamp or attributable submission evidence, malformed candidate/run data, shared run inputs, active jobs/handoffs, duplicate-target references, published show references, and pending or incomplete recovery inventories remain untouched. No production cleanup was run.

### Verification and review

- `npm --prefix backend run test:data-retention` — passed, 12/12, including the 180-day boundary, URL-variant redaction, UUID provenance, accepted-unresolved protection, independently supported common metadata, active/shared RSS-cache references, Apple-search cache removal, and pending publisher recovery.
- `npm --prefix backend run test:importer` — passed, 118/118.
- `npm --prefix backend run test:import-retention-audit` — passed, 12/12.
- `npm --prefix backend run test:database-migrations` — passed, 6/6.
- Independent retention review identified URL variants, Apple-search cache keys, same-pass shared cache ownership, accepted unresolved submissions, broad replacement of common text, and objective-only source IDs. The implementation and regression suite now address those cases; a final read-only follow-up is pending.
- `git diff --check` — passed. No live SQLite database, production host, service/timer, backup repository, authored catalog data, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. The cleanup remains opt-in and must not be enabled against production without the separate owner approval specified in the policy.

## 2026-12-02 — cycle 48

### Findings addressed

1. **Blocked cross-origin maintainer requests:** Added exact-origin/Referer and Fetch Metadata validation for maintainer mutations, login, and logout. Requests with hostile `same-site`, `cross-site`, `none`, opaque, malformed, or sibling origins are rejected; non-browser requests without origin metadata remain compatible.
2. **Guarded the upstream-search GET:** `GET /api/maintainer/imports/search` can issue Apple or Podcast Index requests and consume quota. It now also requires same-origin metadata even though it does not mutate archive state.
3. **Guarded the only other side-effecting GET:** Collection detail lazily initializes operational membership rows when empty. It now requires same-origin metadata before the service handler, with a sibling-origin regression.
4. **Covered browser-origin regressions:** Unit and integration tests verify origin parsing and reject a hostile same-site bodyless mutation, a cross-origin external-search GET, and a cross-origin collection-detail GET before route handling.

### Verification and review

- `npm --prefix backend run test:maintainer-csrf` — passed, 7/7; the existing collection-detail flow also passed separately, 1/1.
- Independent security review found no write-route bypass, Host/proxy spoofing issue, remaining outbound-search trigger, or other side-effecting maintainer GET after both GET guards were added.
- `git diff --check` — passed. No production, host, or live-service operation occurred.

Operation Cathedral remains in progress. Continue with the remaining performance parity work, full verification after the current local changes stabilize, and owner-run operational recovery work; this cycle does not authorize deployment or production cleanup.

## 2026-12-02 — cycle 49

### Findings addressed

1. **Scoped independent-value preservation to the field that supports it:** A value in RSS `categories` no longer preserves an equal submission-only `tagHints` value. The candidate scrub now carries field context through nested importer JSON, source snapshots, run payloads, and other copies, while retaining independently supported fields and readable maintainer notes.
2. **Required the shared publisher lock for importer-copy cleanup:** If the lock is absent or unavailable, retention reports `publisher-lock-unavailable` and skips redaction. Echo Publisher planning now uses the same lock around source-ID checks, candidate seeding, and plan creation, so the inventory scan and redaction cannot race a plan handoff. Cleanup still requires a complete runtime inventory, remains disabled by default, and has not run against production.
3. **Kept the lifecycle bounded:** The 180-day clock begins at explicit candidate closure. Active/shared candidates, published metadata, unresolved accepted submissions, and unfinished or unknown recovery remain protected. Only evidence-linked UUIDv4 source IDs are retained after redaction.

### Verification and review

- `npm --prefix backend run test:data-retention` — passed, 15/15, including field-scoped independence and lock-unavailable fail-closed behavior.
- `npm --prefix backend run test:importer` — passed, 121/121.
- `npm --prefix backend run test:import-retention-audit` — passed, 12/12; `npm --prefix backend run test:database-migrations` — passed, 6/6; `npm --prefix backend run test:maintainer-csrf` — passed, 7/7.
- `npm run verify` ran in an isolated copy of the complete dirty tree. Catalog/page builds, structure/generated/release checks, tooling tests, build determinism, backend data validation, link checks, and the backend serial suite passed (686 passed, one skipped). The outer command exited 143 while running required browser smoke; the interrupted browser file and all remaining configured smoke files were rerun individually and passed.
- `git diff --check` and syntax checks for the retention, importer, publisher, and server changes passed. The full verification copy was kept separate from the shared worktree.
- No production cleanup, live database, production host, service/timer, backup repository, authored catalog change, commit, push, or deployment was performed.

Operation Cathedral remains in progress. Live-equivalent performance parity and owner-run operational recovery work remain open; the completed local verification does not authorize production cleanup or deployment.

## 2026-12-02 — cycle 50

### Findings addressed

1. **Measured the authored catalogue through the local production delivery path:** Used an isolated 752-show/54-collection copy, the real backend show route, and Caddy's production `encode zstd gzip` and `reverse_proxy` directives. Four record-size/review representatives received three warm-ups and 20 serial samples each; a separate 24-request, concurrency-eight burst exercised the largest full-review page.
2. **Measured browser readiness and compressed transfer:** At 390 × 844, exact-title search returned one card, updated its summary in 213 ms, and had no horizontal overflow. The authored search-index payload compressed from 1,540,907 to 358,968 bytes. Full methods, route samples, browser timings, and limits are in the [authored delivery benchmark](authored-delivery-benchmark-2026-12-02.md).
3. **Kept claims local and bounded:** Caddy compression and reverse proxy behavior were exercised locally. TLS, Cloudflare, internet latency, and sustained production traffic were not measured; no production latency budget or search-ranking change was inferred.

### Verification and review

- Backend-to-health startup was 1,639 ms; local Caddy readiness was 104 ms. The four authored show routes returned HTTP 200 with gzip, with full-response medians from 3.76 to 7.91 ms and p95s from 4.40 to 11.23 ms.
- The eight-concurrent local burst returned 24/24 HTTP 200 responses; full-response p95 was 53.86 ms. This is diagnostic only and does not establish a sustained-load limit.
- The browser smoke flows and full verification components recorded in cycle 49 passed. The one-off measurement used a temporary database and local proxy and did not invoke cleanup.
- No production cleanup, live database, production host, service/timer, backup repository, authored catalog edit, commit, push, or deployment was performed.

Operation Cathedral remains in progress. Traffic-derived sustained-load testing and owner-run operational recovery remain open; local route and browser samples do not authorize deployment or production cleanup.

## 2026-12-02 — cycle 51

### Findings addressed

1. **Aligned importer-retention operator notes with the owner rule:** The README now identifies the 180-day default as configurable, states that only evidence-linked UUIDv4 submission IDs remain on field-evidence rows, and names the accepted-unresolved and publisher-lock protections. Redaction remains opt-in and production cleanup remains separately approval-gated.
2. **Made local backup publication atomic:** `backup-database.js` now builds and checks the SQLite copy in a private same-filesystem staging directory, then publishes its final `.sqlite` name with a no-overwrite hard link. Failed backups leave no final file; the off-site selector cannot select an in-progress copy. The operations runbook records this boundary.
3. **Made the homepage collections outage accessible:** The dynamically inserted outage note now uses a polite status role and explicit live-region setting. The existing browser regression checks both attributes.
4. **Extended local delivery measurements:** Three isolated mixed-route batches all returned HTTP 200 without SEO/link failures. At concurrency 8 versus 32, 500-request throughput stayed near 74 requests/second while p95 rose from 476 ms to 1,170 ms. A 2,000-request, concurrency-32 batch reached 609 MB backend RSS from 242 MB; heap/GC and post-idle behavior were not measured, so this remains a bounded stress signal rather than evidence of a leak or production capacity.
5. **Recorded independent review gaps without fabricating evidence:** Discovery ranking still lacks blinded listener relevance judgments for visible “Related shows” ordering. Full-host recovery and an end-to-end privileged installer/rollback simulation remain owner-run or isolated-validation opportunities; no host or production system was touched.

### Verification and review

- `npm run test:tools` — passed, 241/241, including successful atomic backup publication, refusal to overwrite, and cleanup after invalid-source failure.
- `npm --prefix backend run test:database-migrations` — passed, 6/6; includes online backup/restore and integrity checks.
- `npm --prefix backend run test:home-browse` — passed, 20/20, including the new status/live-region assertion.
- `npm run test:load` (500 requests, concurrency 32), `node tools/benchmark-public-load.js mixed 8 500`, and `node tools/benchmark-public-load.js mixed 32 2000` — all returned HTTP 200 with no SEO or broken-link reports. Full timings and RSS samples are in the [authored delivery benchmark](authored-delivery-benchmark-2026-12-02.md).
- No production cleanup, live database, production host, service/timer, backup repository, commit, push, or deployment was performed.

Operation Cathedral remains in progress. Next, measure backend heap/GC and idle recovery under a bounded repeatable load, gather blinded relevance judgments before changing recommendation ranking, and continue safe recovery-tool simulations. Full-host restore rehearsal and production operations still require the owner-run boundary already documented.

## 2026-12-02 — cycle 52

### Findings addressed

1. **Extended importer-copy cleanup to known publisher artifacts:** Closed candidates can have submission-origin copies in plans, receipts, review decisions, existing-show update notes, and linked public-verification diagnostics. Those copied values and errors are now redacted with hash-bearing records while public show IDs, public titles, and original approval digests remain available. Redacted plans remain unusable for publication or review.
2. **Protected mixed and partially rewritten workflows:** A publisher plan is redacted only when every remaining candidate and source reference is eligible in the same pass. Active, shared, published, or unknown siblings hold the entire plan. Artifact files are replaced atomically before the SQLite transaction; an interruption leaves database copies intact and the next pass can resume from already-redacted artifacts.
3. **Kept unmodeled content fail-closed:** Publisher artifact schemas allow only reviewed fields. Unknown plan or receipt fields, nonempty unmodeled `publicationPolicy` data, malformed references, and orphan public-verification records make the inventory incomplete. A raw-source-ID scan also prevents a redacted artifact from retaining a submission ID in unexpected metadata.

### Verification and review

- `npm --prefix backend run test:data-retention` — passed, 19/19.
- `npm --prefix backend run test:importer` — passed, 127/127 before the additional audit-only regression; `npm --prefix backend run test:import-retention-audit` — passed, 15/15; `npm --prefix backend run test:echo-publisher` — passed, 18/18.
- `npm --prefix backend run test:serial` — passed, 694/694 before the audit-only regression. The final isolated `npm run verify` also passed after that regression was added, including the serial backend suite and required browser smoke suite.
- `git diff --check` and `node --check` for the modified retention audit test — passed. The final complete-tree verification ran in `/tmp/echo-cathedral-verify-cycle53`; its first prepared copy omitted whitelisted `.env.example` files, so that isolated copy was corrected before the successful run. Existing structure soft-limit warnings remain informational.
- Retention remains disabled by default. No production cleanup, live database, production host, service/timer, backup repository, authored catalogue data, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. Continue with bounded backend heap/GC and idle-recovery measurements and blinded relevance evidence before changing recommendation ranking; production cleanup and host recovery remain owner-run actions.

## 2026-12-02 — cycle 53

### Findings addressed

1. **Rehearsed the backup installer and rollback end to end in an isolated namespace:** The actual install-only and rollback scripts ran under an unprivileged user namespace whose mount namespace exposed only temporary writable targets for the protected configuration, systemd units, `/usr/local`, backup manifests, and lock file. The installer created the five-target preinstall manifest and hashes while leaving the timer disabled.
2. **Verified rollback safeguards and restoration:** The rehearsal deliberately changed an installed workflow file; rollback refused before replacing any target. After restoring the verified staged bytes, rollback restored the prior files byte-for-byte and removed the restore command and timer that were absent before installation. Mock `systemctl` reported the service inactive and timer disabled; it recorded only the expected daemon-reload calls.
3. **Kept external recovery boundaries intact:** The rehearsal ran no Restic command, backup, restore, pruning, service start, timer activation, or host operation. The real `systemd-analyze verify deploy/echo-archives-offsite-backup.service deploy/echo-archives-offsite-backup.timer` check passed separately; the namespace used a verifier shim because the real verifier cannot set up the unit's working directory under the read-only root mount.

### Verification and review

- The isolated install/rollback rehearsal passed, including install file staging, rollback refusal on a changed installed hash, exact prior-file restoration, and removal of originally absent targets.
- `systemd-analyze verify deploy/echo-archives-offsite-backup.service deploy/echo-archives-offsite-backup.timer` — passed.
- The full isolated `npm run verify` workflow — passed, including build, generated-artifact and release checks, tooling tests, build determinism, backend validation and serial tests, and required browser smoke.
- Host installation paths remained untouched; no live service state, Restic repository, or production database was accessed or changed. No commit, push, or deployment occurred.

Operation Cathedral remains in progress. Bounded heap/GC and idle-recovery measurements and blinded listener relevance judgments remain open; the successful local verification and namespace rehearsal do not authorize production cleanup, deployment, or host recovery.

## 2026-12-02 — cycle 54

### Findings addressed

1. **Added an opt-in bounded backend heap/GC profiler:** `tools/benchmark-backend-memory.js` runs the disposable local backend and SQLite database with loopback-only HTTP/inspector access, samples memory and GC during load and idle, then records an explicit-GC recovery window. It uses read-only GET routes and does not touch the production database.
2. **Captured a repeatable local recovery sample:** A concurrency-32 mixed batch returned 2,000/2,000 HTTP 200 responses at about 159 requests/second. RSS peaked at 715.4 MB immediately after load and was unchanged during the first 30-second idle window, where no GC events occurred. After explicit GC, heap used fell from 165.9 MB to 74.0 MB; by the end of the next 30-second idle window, RSS had fallen to 323.3 MB, about 42 MB above startup. Maximum sampled heap used during load was 354.1 MB in a different sample from maximum RSS.
3. **Kept the result diagnostic:** The inspector and GC observer were enabled for one synthetic local batch. This does not establish a leak, production memory budget, or capacity limit. No ranking or runtime behavior was changed from the measurement.

### Verification and review

- `npm run test:tools` — passed, 244/244, including the benchmark argument tests.
- `npm run test:backend-memory-benchmark` — passed, 3/3; `node --check tools/benchmark-backend-memory.js` and `git diff --check` — passed.
- `npm run benchmark:backend-memory -- mixed 32 2000 30` — passed, 2,000/2,000 HTTP 200. Method, samples, and limits are in [the heap/GC benchmark report](backend-heap-gc-benchmark-2026-12-02.md).
- The profiler used a disposable local database/process and read-only routes. No production cleanup, live database, production host, service/timer, backup repository, authored catalogue data, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. Blinded listener relevance judgments remain open before any recommendation-ranking changes; production cleanup and full-host recovery remain owner-run actions.

## 2026-12-02 — cycle 55

### Findings addressed

1. **Applied the owner-confirmed importer-copy lifecycle:** Unnecessary submission-origin copies become eligible for redaction 180 days after explicit closure. Active, shared, published, and unfinished publisher-recovery candidates remain protected. Only evidence-linked UUIDv4 source IDs are retained for privacy-safe provenance. Cleanup remains opt-in and no production cleanup was run.
2. **Reduced SQLite writer contention in the scheduled cleanup path:** A read-only synthetic benchmark with 1,000 candidates and receipts found that the previous five-candidate batch held the immediate transaction for 101.5 ms and a concurrent writer hit `SQLITE_BUSY` at the 100 ms timeout. Repeating with batches of one, two, and three measured immediate transactions of 40.2, 64.4, and 86.0 ms; the second writer succeeded at 60.7 ms, 94.1 ms, and 118.4 ms respectively. The default batch is now one, with regression coverage for repeated passes and shared cache/publisher artifacts.
3. **Fixed a private-query cache collision found by the full browser suite:** ASCII and curly-apostrophe variants of “shows I’ve finished” share a normalized key. Reusing the first local-only intent for the second made the URL fall back to a public `q=` parameter. Local-only intents are no longer retained in that cache; the existing browser regression now passes for both forms.

### Verification and review

- `npm --prefix backend run test:data-retention` — passed, 21/21. `npm --prefix backend run test:importer` — passed, 131/131 before the default-batch adjustment; the final serial suite below includes that adjustment. `npm --prefix backend run test:import-retention-audit` — passed, 17/17.
- The first isolated full `npm run verify` run exposed the private-query cache collision. After the fix, a fresh isolated copy completed `npm run verify` with exit 0: catalog build (752 shows, 54 collections, 8 review companions), tooling tests (246/246), deterministic build check (2,493 outputs), data validation (0 content-integrity errors; existing entity type/role warnings remain), backend serial tests (699/699), and all required browser smoke suites, including Discovery integration (16/16) and accessibility checks (14/14).
- The synthetic batch benchmark is diagnostic only. At batch one, the full scan still delayed the event loop by 292.9 ms for the 1,000-record fixture; planner work and publisher artifact inventory remain unbounded by the mutation cap. These measurements do not establish host performance or an SLO.
- All builds and full verification ran in disposable copies. No production cleanup, live database, production host, service/timer, backup repository, commit, push, or deployment was accessed or changed; no catalog data was changed in this cycle.

Operation Cathedral remains in progress. The next retention work should bound planning without allowing protected early rows or publisher-plan groups to starve eligible candidates, then remeasure with realistic artifact distributions. Existing Restic snapshots are not rewritten by live-row redaction; snapshot expiry/recovery policy remains owner-controlled. Blinded listener relevance judgments and owner-run recovery work are still open.

## 2026-12-02 — cycle 56

### Findings addressed

1. **Bounded importer-retention planning while preserving the owner-confirmed lifecycle:** A durable cyclic candidate cursor scans at most 50 due candidates per pass and defaults to one mutation candidate. Indexed source/cache ownership and targeted run, job, identity, and submission lookups replace global in-memory ownership maps. The 180-day clock still starts at explicit closure; active, shared, published, and unfinished publisher-recovery records remain protected.
2. **Prevented cursor starvation across publisher artifact groups:** Planning expands candidate and submission references from affected plans, receipts, and review artifacts, then rechecks sibling eligibility. Groups beyond the documented planning cap fail closed. Cache deletion rechecks current owners inside the immediate transaction, and a failed write rolls back cursor progress. Offset timestamps compare consistently.
3. **Made schema rollout and ownership indexes safe under concurrency:** A transactional migration builds queue and provenance ownership state and guards malformed candidate/evidence records. Cache-owner backfill is one-time and its marker is rechecked after acquiring the write transaction, avoiding duplicate startup backfills. Only evidence-linked privacy-safe UUIDv4 source IDs survive redaction.
4. **Kept the remaining inventory boundary explicit:** Candidate scans and database planning are bounded, but the complete runtime publisher-artifact inventory still performs a full-tree scan before cleanup; this is documented as separate work and the full retention operation is not claimed to be bounded.

### Verification and review

- `npm --prefix backend run test:data-retention` — passed, 26/26; `npm --prefix backend run test:database-migrations` — passed, 6/6; `npm --prefix backend run test:import-retention-audit` — passed, 17/17. `npm --prefix backend run test:importer` passed 133/133 before the last cursor, offset, cache-owner, and artifact-group regressions; those additions are included in the full serial suite below.
- `npm run verify` — passed with exit 0: catalog build (752 shows, 54 collections), structure/generated/release checks, tooling tests (246/246), deterministic build check (2,493 outputs), data validation (0 content-integrity errors; informational entity relationship warnings remain), link checks, backend serial tests (704/704), and all required browser smoke suites.
- `git diff --check` — passed. Independent adversarial re-review found no concrete remaining defect in cursor progression, sibling eligibility, transactional cache-owner rechecks, startup backfill, or offset-aware cutoff behavior.
- Tests used local fixtures. Retention remains opt-in; no production cleanup, live database, production host, service/timer, backup repository, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. Next, remove or bound the remaining full-tree publisher-artifact inventory without weakening fail-closed recovery protection, then measure it against realistic artifact distributions. Blinded listener relevance judgments and owner-run recovery work remain open; production cleanup and host recovery are still separately owner-controlled.

## 2026-12-02 — cycle 57

### Findings addressed

1. **Bounded runtime publisher inventory work:** Directory entries are streamed with `opendir` instead of loading each directory listing into memory. One shared budget limits a scan to 50,000 filesystem entries, 10,000 JSON files, 64 MiB of JSON, and 500,000 reference-traversal nodes. Normal audit output reports aggregate usage and the first reached limit without exposing names or IDs.
2. **Kept over-budget scans fail-closed:** Any exhausted budget marks the snapshot inventory incomplete. The retention service checks that state before building an artifact redactor and leaves importer copies unchanged when the limit is reached. The configured ceilings are hard limits; they do not truncate a report and then treat partial coverage as complete.
3. **Avoided retaining unnecessary file metadata:** The read-only audit keeps only receipt-link sets needed for integrity checks. It builds per-file path/reference records only for the locked redaction pass, where the complete inventory is required.
4. **Measured a schema-shaped local fixture:** A synthetic tree with 1,000 recognized publisher artifacts (250 per category), including nested receipt directories, completed in 49.28 ms. It inspected 1,254 filesystem entries, 132,150 JSON bytes, and 9,750 reference nodes with no quality errors or limit hit. This is one local fixture sample, not a production workload or latency claim.

### Verification and review

- `npm --prefix backend run test:data-retention` — passed, 27/27; `npm --prefix backend run test:import-retention-audit` — passed, 18/18, including entry, file, byte, and reference-node budget exhaustion plus the no-redaction assertion.
- `npm run verify` — passed with exit 0: catalog build (752 shows, 54 collections, 8 review companions), tooling tests (246/246), deterministic build check (2,493 outputs), backend data validation (0 content-integrity errors; informational entity relationship warnings remain), link checks, backend serial tests (706/706), and all required browser smoke suites.
- `git diff --check` — passed. Structure soft-limit and catalog relationship warnings remain informational.
- The benchmark and tests used synthetic/local data. Retention remains opt-in; no production cleanup, live database, production host, service/timer, backup repository, commit, push, or deployment was accessed or changed.

Operation Cathedral remains in progress. Before any owner-authorized production cleanup, compare the hard scan ceilings against an isolated, approved runtime snapshot and confirm the audit fits without hitting a limit. Blinded listener relevance judgments and owner-run recovery work remain open.

## 2026-12-02 — cycle 58

### Findings addressed

1. **Closed importer-provenance privacy gaps under the owner-confirmed 180-day lifecycle:** The 180-day retention period is fixed in code and cannot be changed through configuration. A source UUID is retained only when it is canonical and necessary for provenance, its source row is absent or demonstrably free of personal data, and no linked or orphan idempotency or identified event record remains. Case-variant UUIDs and uncertain source state fail closed. Active, shared, published, and unfinished publisher-recovery candidates remain protected; eligibility starts after explicit closure and redaction runs on a later successful scheduled pass.
2. **Prepared a blind relevance review set without changing recommendation ranking:** The local workflow produces randomized reviewer-specific HTML and JSON packets from the current benchmark and Discovery v2 results, with opaque HMAC codes and a private owner-only mapping manifest. The generated set covers 57 query cases, 251 pooled candidates, and three reviewers. Public packets omit candidate IDs, scores, ranks, algorithm reasons, ratings, and curated membership. Responses can be resolved against the private manifest only after review.
3. **Kept the evidence boundary clear:** Packets and local catalog artwork were generated under `/tmp/echo-archives-cathedral-discovery-review-01a23284-20261202-cycle58`. No reviewers were contacted, no judgments were collected, and no ranking changes were made. Browser preview of the local HTML was unavailable because the app rejected `file:` URLs; static tests and packet/permission audits were used instead.

### Verification and review

- `npm --prefix backend run test:data-retention` — passed, 33/33; `npm --prefix backend run test:database-migrations` — passed, 6/6.
- `npm run test:discovery-relevance-packets` — passed, 7/7; `npm run test:discovery-benchmark` — passed, 34/34; `npm run test:tools` — passed, 253/253.
- `npm --prefix backend run test:serial` — passed, 712/712. `node --check` on the changed retention and packet tooling, schema/package parsing, and `git diff --check` passed. Full `npm run verify` was not run in this cycle.
- Independent adversarial retention review found no concrete remaining defect in fixed cutoff enforcement, source-row privacy checks, case-variant UUID handling, or linked/orphan auxiliary-record checks. The packet set used local benchmark and catalog data; reviewer judgments remain outstanding.
- No production cleanup, live database, production host, service/timer, backup repository, commit, push, deployment, or external reviewer contact occurred.

Operation Cathedral remains in progress. Next, have the owner distribute the prepared packets through an approved review process, collect blinded judgments, and resolve them into the private annotation schema before making any recommendation-ranking changes. Production cleanup and host recovery remain separately owner-controlled.

## 2026-12-02 — cycle 59

### Findings addressed

1. **Closed a private-output path escape in the relevance packet tools:** An independent review showed that a symlinked parent could make a lexically external output path point back inside the repository. Both packet and judgment writers now canonicalize destinations, reject symlinked path components and symlink targets, create missing parent directories one component at a time with mode `0700`, and require parent ownership by root or the current user. Shared-writable parents without sticky protection and foreign-owned parent components fail closed. Runtimes without POSIX UID support also fail closed; this requirement is documented.
2. **Aligned canonical judgments with the resolver’s actual surfaces:** The v1 schema now accepts `show-search` and `collections-search`. A resolved-record regression checks the declared fields and constraints and confirms both surfaces occur in the canonical output.
3. **Added output-path regressions:** Tests cover symlink aliases into the repo, unprotected shared-writable parents, overwrite protections, and schema conformance. The foreign-owned sticky-directory regression is root-only and was skipped in this UID 1000 environment.

### Verification and review

- `npm run test:discovery-relevance-packets` — passed, 10 tests; one root-only foreign-owner test skipped. `npm run test:tools` — passed, 256 tests; one environment-dependent test skipped.
- `node --check` for the packet builder, resolver, and packet tests, plus `git diff --check` — passed.
- The full `npm run verify` was attempted in an isolated worktree so generated builds could not overwrite the dirty main checkout. It reached catalog/page generation, root checks, tooling tests, backend serial tests (711 pass, one skip), and the required browser smoke suites. The exec session disappeared before its final exit code was captured; this run is not counted as a pass. The final parent-owner hardening was tested afterward by the current-checkout tools suite.
- The packet security reviewer identified the symlink path escape and schema mismatch; both were fixed. A concern about attacker-owned sticky parents led to the owner check and a root-only regression. The portability caveat was closed by requiring POSIX UID support and documenting it. No production cleanup, reviewer contact, ranking change, commit, push, or deployment occurred.

Operation Cathedral remains in progress. Blinded relevance judgments still require an owner-approved reviewer distribution and collection step. Continue using the prepared packets only after that step; do not change recommendation ranking before the canonical judgments are validated.

## 2026-12-02 — cycle 60

### Findings addressed

1. **Closed the full-verification evidence gap from cycle 59:** Recreated the exact current tracked and untracked worktree state in a detached temporary worktree, linked the existing dependencies at the paths expected by the tests, and ran the repository's full `npm run verify` command with a persisted exit-status file.
2. **Confirmed release and generated-artifact checks:** Catalog generation produced 752 shows, 54 collections, and 8 review companions. Generated-page boundary validation preserved 32 authored HTML files and recognized 170 generated pages. Catalog sanity reported no warnings; data validation found 0 content-integrity errors. The deterministic-build check passed for 2,493 outputs with SHA-256 `ddd254266f40be831ed23d64d0ab613e92101d8510826048e7e78d307fc1b6b4`.
3. **Confirmed test and browser gates:** Tool tests passed 256 with one environment skip; backend serial tests passed 711 with one environment skip; all required browser smoke suites passed, totaling 124 cases. Existing structure soft-limit and entity relationship advisories remain informational.

### Verification and review

- `npm run verify` — passed with exit 0 in the isolated worktree. The complete log and status are retained at `/tmp/echo-cathedral-verify-cycle60.log` and `/tmp/echo-cathedral-verify-cycle60.exit`.
- On the current checkout after the POSIX ownership guard, `npm run test:tools` passed 256 tests with one skip; the focused relevance packet suite passed 10 tests with the root-only foreign-owner case skipped. Syntax checks, schema JSON parsing, and `git diff --check` passed.
- The temporary verification worktree was removed after completion. No deployment, push, production cleanup, live database/service change, backup configuration change, or reviewer contact occurred.

Operation Cathedral remains in progress. Blinded relevance judgments still require an owner-approved reviewer distribution and collection step; production cleanup and host recovery remain separately owner-controlled.

## 2026-12-02 — cycle 61

### Findings addressed

1. **Reconfirmed the importer-copy lifecycle with the owner:** Redact unnecessary copied values 180 days after explicit closure. Active/shared candidates, published metadata, and unfinished publisher recovery remain protected. Keep source IDs only where necessary and privacy-safe. Production cleanup still requires separate approval; the existing opt-in gate remains disabled.
2. **Removed side effects from maintainer detail reads:** Automated collection memberships missing from SQLite are calculated for the response and are no longer persisted by the authenticated GET. The external-source search GET now requires same-origin browser metadata, including when a request omits all origin headers.
3. **Bounded submission idempotency hashing:** Deeply nested request JSON now returns a controlled 400 at the configured structural depth limit instead of overflowing recursive canonicalization before rate limiting. Normal property-order-independent retries still resolve to one submission.
4. **Enforced the Restic summary-output cap:** Restic stdout is now piped through the workflow, counted before writing, and rejected above the 8 MiB limit. Summary parsing checks file type and size before reading and retains only the latest summary line. The privileged installer now invokes `bash -n` separately for the backup and restore scripts.

### Verification and review

- `npm --prefix backend run test:security` — passed, 56/56 after the browser-origin guard change. `npm --prefix backend run test:submission-history` — passed, 101/101, including deep-JSON rejection and idempotency equivalence regressions.
- `npm run test:offsite-backup-workflow` — passed, 21/21, including streamed output-limit, oversized parser-input, and installer preflight regressions. `bash -n` passed separately for the installer, backup script, and restore script; `node --check` and `git diff --check` passed.
- Read-only API and backup reviews identified the issues addressed in this cycle. Full `npm run verify` was not rerun after these targeted changes; the previous isolated full verification remains recorded in cycle 60.
- Tests used local fixtures, including an isolated temporary Restic repository. No production cleanup, live database/service change, host service action, production Restic repository access, backup configuration change, reviewer contact, ranking change, commit, push, or deployment occurred.

Operation Cathedral remains in progress. Blinded listener relevance judgments and owner-run recovery work are open; production cleanup remains separately approval-gated.

## 2026-12-02 — cycle 62

### Findings addressed

1. **Closed the full-verification gap after cycle 61:** Copied the exact dirty checkout, including tracked and untracked work, into an isolated temporary directory and linked the existing backend dependencies. Catalog/page generation and browser tests ran only in that copy, which was removed after verification.
2. **Confirmed release and data checks:** Generation produced 752 shows, 54 collections, and 8 review companions. Data validation reported zero content-integrity errors; link validation covered 18 public pages, all shows, and collections. Build determinism passed for 2,493 outputs with SHA-256 `ddd254266f40be831ed23d64d0ab613e92101d8510826048e7e78d307fc1b6b4`.
3. **Confirmed tests and browser gates:** Tool tests passed 258 with one environment-dependent skip. Backend serial tests passed 717/717. Required browser smoke passed 17 suites across 124 cases, including accessibility, responsive layouts, discovery, creator pages, maintainer flows, submit flows, community ratings, and offline behavior.
4. **Kept existing advisories visible:** Catalog relationship role/type warnings, structure soft-limit notices, and oversized referenced-cover advisories remain warnings; verification exited successfully.

### Verification and review

- `npm run verify` — passed with exit 0 in the isolated copy. The full log and exit status are retained at `/tmp/echo-cathedral-verify-cycle62.log` and `/tmp/echo-cathedral-verify-cycle62.exit`.
- The temporary 1 GiB verification copy was removed after completion. The shared checkout was not used for generated output. No production cleanup, live database/service change, host service action, production Restic repository access, backup configuration change, reviewer contact, ranking change, commit, push, or deployment occurred.

Operation Cathedral remains in progress. Blinded listener relevance judgments and owner-run recovery work remain open; production cleanup remains separately approval-gated.

## 2026-12-02 — cycle 63

### Findings addressed

1. **Made local load-test tail latency diagnosable:** The public-load runner now reports the ten slowest route requests and first-visit versus repeat-visit latency summaries. Added `benchmark:public-load` so browse, search, and other existing profiles can be selected through a package script.
2. **Expanded reliability evidence:** The chaos workflow passed its route-failure, import-limit, interrupted-publication recovery, and 130,000-item RSS cases. No implementation failures were found.
3. **Isolated the load-test cold-route effect:** In the mixed 500-request, concurrency-32 run, all requests returned HTTP 200 with no SEO or broken-link findings. The 129 first route visits measured 451.8 ms p50, 5,470.7 ms p95, and 6,143.9 ms max; 371 repeat visits measured 103.5 ms p50, 325.3 ms p95, and 1,304.9 ms max. The ten slowest requests were first visits to show pages.
4. **Compared route groups:** A 500-request browse profile returned all HTTP 200 at 34.8 requests/second with 1,308.4 ms p95 and 10,259.1 ms p99. A 500-request search profile returned all HTTP 200 at 114.5 requests/second with 466.6 ms p95 and 3,016.5 ms p99. These bounded samples suggest initial route work affects tails; they do not establish production latency or capacity.
5. **Measured the concurrency effect and inspected the likely path:** A 32-request browse sample had first-visit p95 of 63.8 ms at concurrency 1, 794.5 ms at concurrency 8, and 1,371.5 ms at concurrency 32. A serial 806-request browse sweep returned all 200; its 800 first visits measured p95 43.5 ms and max 103.3 ms, with aggregate p99 at 50.3 ms. Show-page rendering requests public similarity matches; the similarity index computes and caches them on first use per source show. This lazy work aligns with the first-visit pattern, but needs function-level profiling before attributing the full concurrent tail. No scoring or ranking behavior changed.

### Verification and review

- `npm run test:chaos` — passed, 41/41 across six route-failure cases, 11 import/server cases, 23 publication-recovery cases, and one 130,000-item RSS stress case.
- `npm run test:tools` — passed, 258 tests with one environment-dependent skip.
- `npm run test:load` — passed, 500/500 HTTP 200 with no SEO or broken-link findings. Final sample: 78.8 requests/second, p50 129 ms, p95 971 ms, p99 5,567.8 ms, and 473.9 MB backend RSS. It used the disposable local server and SQLite database defined by the runner.
- `npm run benchmark:public-load -- browse 32 500`, `... search 32 500`, `... browse 1 32`, `... browse 8 32`, `... browse 32 32`, and `... browse 1 806` — each completed with HTTP 200 responses and no broken-route findings. Full samples are retained at `/tmp/echo-cathedral-load-browse-cycle63.log`, `/tmp/echo-cathedral-load-search-cycle63.log`, `/tmp/echo-cathedral-load-browse-serial-cycle63.log`, `/tmp/echo-cathedral-load-browse-concurrency8-cycle63.log`, `/tmp/echo-cathedral-load-browse-burst-cycle63.log`, and `/tmp/echo-cathedral-load-browse-all-serial-cycle63.log`; chaos and mixed diagnostics are at `/tmp/echo-cathedral-test-chaos-cycle63.log` and `/tmp/echo-cathedral-test-load-cycle63-final.log`.
- `git diff --check` — passed after the progress update. Full `npm run verify` remains the isolated cycle 62 result because this cycle changed only benchmark reporting and package scripts.
- No production cleanup, live database/service change, host service action, production Restic repository access, backup configuration change, reviewer contact, ranking change, commit, push, or deployment occurred.

Operation Cathedral remains in progress. Investigate first-visit show rendering with a controlled warm/cold route profile before changing server behavior. Blinded listener relevance judgments, production cleanup, and owner-run host recovery remain open.

## 2026-12-02 — cycle 64

### Findings addressed

1. **Added function-level CPU diagnostics for local backend load runs:** `benchmark:backend-memory` accepts an opt-in `--cpu-profile` flag, samples the local Node inspector, and reports sampled self-time by function and source location. The profiler stays disabled by default.
2. **Reduced repeated similarity formatting work with bounded per-index caches:** Display formatting is capped at 4,096 entries and normalized strings at 8,192 entries. The caches belong to one immutable similarity-index context and preserve the existing score, tie-break, reason, and display calculations. An independent review found no output or lifetime defect and identified one missed call site, which now uses the same normalization cache.
3. **Made capped Restic output handling drain safely and terminate boundedly:** The workflow keeps draining and discarding stdout after an output-limit or file-write failure, sends `SIGTERM`, and escalates to `SIGKILL` after a one-second grace period. A child-process regression ignores `SIGTERM` and continues writing; the workflow still rejects promptly and keeps the result file under its byte cap.
4. **Removed a checkout-path assumption from the profiler test:** The profile fixture now builds its source URL from the current checkout, so its expected repository-relative path works in detached worktrees.
5. **Made the analytics crawl integration precondition explicit:** One serial run observed 83 normal events where the test expected 4. A focused rerun passed, and no classifier defect was established. Because the guard uses fixed wall-clock minute buckets, the integration test now waits when a boundary is near and asserts that its 240-event sweep stayed in one bucket. Production classifier behavior was not changed.

### Measurements

- Final local mixed load run: 500/500 HTTP 200, no SEO or broken-route findings, 94.8 requests/second, p50 119.9 ms, p95 784.9 ms, p99 4,486.6 ms, and 511.7 MB sampled backend RSS. First-visit show pages (129 requests) measured 352.2 ms p50, 4,384.5 ms p95, and 5,032.8 ms max; repeat visits (371 requests) measured 101 ms p50, 294.5 ms p95, and 1,239 ms max.
- The sampled 500-request CPU profile measured `normalizeValue` at 105.68 ms self-time and `displayValue` at 227.34 ms. The pre-cache diagnostic profile measured these at 458.08 ms and 445.13 ms respectively. These are sampled local runs with profiler overhead and are directional diagnostics, not production latency or capacity claims. `compareShows` (494.8 ms) and garbage collection (429.73 ms) now lead the final profile; first-visit detail latency remains open for investigation.

### Verification and review

- `npm run test:offsite-backup-workflow` — passed 21/21, including the ignored-`SIGTERM` child regression. `npm run test:backend-memory-benchmark` — passed 5/5. `npm run test:tools` — passed 260 with one environment-dependent skip. `npm --prefix backend run test:scraping-mitigation` — passed 12/12 after the explicit minute-window precondition. A direct `npm --prefix backend run test:serial` — passed 717/717.
- `npm run test:load` — final sample described above. `npm run benchmark:backend-memory -- mixed 32 500 0 --cpu-profile` — 500/500 HTTP 200; final profile recorded at `/tmp/echo-cathedral-cpu-profile-cycle64-final2.log`.
- `npm run verify` — passed with exit 0 in a detached worktree containing the exact tracked and untracked checkout state. It built 752 shows, 54 collections, and 8 review companions; passed structure, release, and link checks; passed tools tests (260 and one environment skip); passed deterministic generation for 2,493 outputs (SHA-256 `d2e4d11c6ebbc53313d85c615511394c7f2e635bb091919b7de09fde053966a0`); passed backend serial tests (716 and one environment skip); and passed 124 required browser smoke cases. The full log is at `/tmp/echo-cathedral-verify-cycle64.log`.
- `git diff --check` — passed. Two initial isolated verification attempts exposed setup/test portability issues (a missing temporary dependency link and a hard-coded source URL); both were corrected before the successful full run.
- No production cleanup, live database/service change, host service action, production Restic repository access, backup configuration change, reviewer contact, ranking change, commit, push, or deployment occurred. The owner-confirmed 180-day importer-copy lifecycle and separate production-cleanup approval boundary remain unchanged.

Operation Cathedral remains in progress. Next, isolate the cold first-visit show-page cost with a controlled route profile and separate similarity comparison from HTML rendering/bootstrap work before changing server behavior. Blinded listener relevance judgments, production cleanup, and owner-run host recovery remain open.

## 2026-12-02 — cycle 65

### Findings addressed

1. **Separated cold similarity from show-page rendering and composition:** Added `benchmark:show-detail` against the authored local catalogue. It performs a separate JIT warmup, takes three cold observations per route using independent similarity indexes, and reports index construction, first-use similarity, immediate cached similarity, first-use markup, repeat markup, and metadata/structured-data/bootstrap composition separately.
2. **Confirmed the first-hit bottleneck:** On the 752-show, 54-collection authored catalogue, cold public similarity closely tracked cold detail markup, while repeated similarity was about 0.01 ms, repeated markup was under 1 ms, and page composition was about 1.5 ms median. The route-level tail is therefore concentrated in first-use comparison work, not metadata/bootstrap assembly. These are local synchronous renderer timings; the probe excludes review-store lookups, HTTP, middleware, and network transfer.
3. **Reused normalized dimension maps already created during index construction:** Candidate posting maps now also seed the index’s per-record normalized-value cache. First-use comparisons reuse those maps instead of rebuilding them. Candidate traversal keeps the same key order and first display value; scores, thresholds, tie breaks, explanations, and public ranking were not changed.
4. **Kept the benchmark’s warmup out of measured memory:** The temporary warmup index is released before collecting samples, so repeated cold observations do not retain an extra index.

### Measurements

- Final `npm run benchmark:show-detail -- --iterations=3` sample: cold similarity p50 28.31 ms / p95 45.93 ms across 30 observations; immediate cached similarity p50 0.01 ms; cold detail markup p50 29.03 ms / p95 45.29 ms; repeat markup p50 0.74 ms; metadata/structured-data/bootstrap composition p50 1.50 ms. Similarity index construction p50 was 19.41 ms. The comparable pre-optimization sample measured cold similarity p50 31.54 ms / p95 49.61 ms and cold markup p50 32.09 ms / p95 50.75 ms. The focused renderer sample improved by roughly 10% at the median; the small sample remains directional rather than a production-latency claim.
- Final `npm run test:load`: 500/500 local HTTP 200 responses, with no broken routes or SEO failures; 95.2 requests/second, p50 124.2 ms, p95 775.9 ms, p99 4,444.7 ms. The 129 first show visits measured p50 343.8 ms / p95 4,342 ms / max 4,974.2 ms; 371 repeats measured p50 96.1 ms / p95 297.7 ms / max 1,220.4 ms. Cycle 64’s corresponding first-visit figures were 352.2 / 4,384.5 / 5,032.8 ms, so the concurrent HTTP change is modest and within single-run variability.
- A serial 32-route CPU profile returned 32/32 HTTP 200 in 1,197.6 ms, versus 1,214.8 ms in the pre-change sample. Sampled self-time for `getNormalizedDimensionValues` moved from 32.78 ms to 17.07 ms and `normalizeExperienceTokens` from 45.43 ms to 25.04 ms; `compareShows` remains the leading application hotspot. Forced-GC heap was 71.3 MB after the change versus 72.0 MB before. These profiles are directional, with profiler and run-to-run noise; they do not establish production capacity or a memory guarantee.

### Verification and review

- `npm run test:normal` — passed; tool tests passed 264 with one environment-dependent skip, and backend serial tests passed 717/717. A final `npm run test:tools` after the benchmark cleanup also passed 264 with one skip.
- `npm --prefix backend run test:smoke:required` — passed 124/124 browser cases with zero skips. The full verify below also ran the required browser batch successfully.
- `npm run verify` — passed with exit 0 in a temporary copy of the exact dirty checkout so catalog/page generation could not overwrite the shared worktree. It built 752 shows, 54 collections, and 8 review companions; validated content with zero integrity errors; checked local links for 18 public pages, all shows, and collections; passed tools tests (264 and one environment skip), backend serial tests (717/717), and the required browser batch; and confirmed deterministic output for 2,493 generated files with SHA-256 `d995fd259d8230eb6a52411054a722cd5f32f9bc8ead8fcf30cf6e8be8ab3cfb`. The log is at `/tmp/echo-cathedral-verify-cycle65.log`.
- Structure soft-limit notices, referenced-cover size notices, and entity multi-role advisories remain non-failing warnings. `git diff --check` passed. The independent similarity and benchmark reviews found no blocker; retained index memory was checked with the local profile.
- No production cleanup, live database/service change, host service action, production Restic repository access, backup configuration change, external reviewer contact, ranking change, commit, push, or deployment occurred. The owner-confirmed importer-copy lifecycle and separate production-cleanup approval boundary remain unchanged.

Operation Cathedral remains in progress. Next, investigate allocations and repeated derivation inside `compareShows` and the full-candidate public-match path. Any staged evaluator must be proven against full-catalogue recommendation outputs before changing candidate semantics or ranking. Blinded relevance judgments, production cleanup, and owner-run host recovery remain open.

## 2026-12-02 — cycle 66

### Findings addressed

1. **Removed a per-candidate comparison-context copy for indexed similarity:** `compareShows` recognizes contexts created by `createSimilarityIndex`, uses those contexts directly, and passes pair-specific discovery cohesion as a local scalar to set-dimension calculation. Caller-owned contexts retain the copy-before-write behavior. Index caches remain shared as before; score, ordering, reasons, explanations, and public matches did not change.
2. **Added an indexed-pair order regression:** Independent review found that the warm-result test only repeated one pair. A new test compares a high-cohesion pair and a zero-cohesion pair through one index, then confirms the first pair's complete result is unchanged.
3. **Compared full public match output:** Across 752 published shows, the 404 public matches retain the same projected target IDs, similarity objects, ranking scores, reasons, explanations, and confidence. The SHA-256 digest remains `210490e90803414928bad38eefb60f89a40cc7f0197785bd5dacb6c7e0d288d7`.

### Measurements

- The sampled local 32-request browse CPU profile returned 32/32 HTTP 200. `compareShows` sampled self-time was 125.30 ms, compared with 160.77 ms before this cycle's context change; garbage collection was 94.02 ms versus 100.55 ms, and forced-GC heap was 71.34 MB versus 71.37 MB. This is a sampled diagnostic with run-to-run and profiler noise, not a production latency or capacity claim.
- An alternating same-process A/B test over 30 measured cold observations after three warmups reported spread-copy p50/p95 of 24.39/32.82 ms and local-scalar p50/p95 of 24.04/32.34 ms. The roughly 1.4% median change is small and within likely noise. Separate renderer samples were also noisy, so no detail-route latency improvement is claimed.

### Verification and review

- `npm run test:normal` — passed; tool tests passed 264 with one environment-dependent skip, and backend serial tests passed 719/719.
- `npm run verify` — passed with exit 0 in an isolated copy of the exact dirty checkout. It built 752 shows, 54 collections, and 8 review companions; validated content with zero integrity errors; passed tool tests (264 with one environment-dependent skip), backend serial tests (719/719), and required browser smoke (124/124, no skips); and confirmed deterministic output for 2,493 generated files with SHA-256 `858cc0dc63ddcaacdacfa0eb012ac783e9a284b0c172aa9b9f3cc9afdbf89e9b`. The log is at `/tmp/echo-cathedral-verify-cycle66.log`. Existing entity relationship type/role warnings remain advisory.
- Independent review found no scoring or output regression and identified the order-independence test gap above. `git diff --check` passed.
- No production cleanup, live database/service change, host service action, production Restic repository access, backup configuration change, external reviewer contact, ranking change, commit, push, or deployment occurred. The owner-confirmed importer-copy lifecycle and separate production-cleanup approval boundary remain unchanged.

Operation Cathedral remains in progress. Next, inspect the remaining full-candidate public-match allocations using full-catalogue output comparisons as the gate. Blinded relevance judgments, production cleanup, and owner-run host recovery remain open.

## 2026-12-02 — cycle 67

### Findings addressed

1. **Removed duplicate ordering and intermediate arrays from public similarity matching:** `getSimilarShows` retains its score, coverage, title, and ID ordering. The public-match path now skips that earlier generic sort because it applies its own ranking/diversity order after its additional gates. Threshold and public-specific gate checks use counters instead of allocating filtered arrays.
2. **Reduced full-candidate materialization:** Indexed candidate eligibility is collected in Map insertion order without copying Map entries or creating per-candidate filter arrays. Internally generated public candidate wrappers are compacted in place; caller-supplied precomputed arrays remain untouched. Added a frozen sparse-array regression test for that boundary.
3. **Kept indexed and exhaustive candidate results aligned:** The existing catalog-scale tests passed for indexed-vs-exhaustive similarity ranking and public recommendations across the full synthetic fixtures. A fresh 752-show public-match digest was not computed this cycle.

### Measurements

- `npm run benchmark:show-detail -- --iterations=3` baseline: 30 cold observations on the 752-show catalogue measured first-use similarity p50 29 ms / p95 46.07 ms and first-use markup p50 28.71 ms / p95 42.57 ms. The final 100-observation run measured similarity p50 26.39 ms / p95 41.74 ms and markup p50 25.49 ms / p95 35.59 ms. The sample sizes differ and the runs are local; treat these as directional, not a production-latency claim.
- The local 32-request browse CPU profile returned 32/32 HTTP 200. Sampled `compareShows` self-time moved from 123.59 ms before the change to 104.16 ms after; sampled garbage-collector self-time moved from 84.51 ms to 43.28 ms. Forced-GC heap stayed about 71.3 MB. These are bounded profiler samples with run-to-run noise, not capacity or retained-memory guarantees. Baseline and final logs are `/tmp/echo-cathedral-cpu-profile-cycle67-baseline.log` and `/tmp/echo-cathedral-cpu-profile-cycle67-final2.log`; renderer logs are `/tmp/echo-cathedral-show-detail-cycle67-baseline.log` and `/tmp/echo-cathedral-show-detail-cycle67-final2.log`.

### Verification and review

- `npm run test:normal` — passed; tool tests passed 264 with one environment-dependent skip, and backend serial tests passed 720/720.
- `npm run verify` — passed with exit 0 in an isolated copy of the exact dirty checkout. It built 752 shows, 54 collections, and 8 review companions; validated content with zero integrity errors; passed tool tests (264 with one environment-dependent skip), backend serial tests (720/720), and required browser smoke (124/124, no skips); and confirmed deterministic output for 2,493 generated files with SHA-256 `f18e08eaf3f0eb1df51ec540a7584c2e49f9144c9ce70c7e9a25ef241227ab65`. The log is at `/tmp/echo-cathedral-verify-cycle67-final.log`. Existing entity relationship type/role warnings remain advisory.
- Independent review found no correctness issue. It confirmed the private-array compaction, read-only precomputed inputs, and final re-ranking; `git diff --check` passed.
- No production cleanup, live database/service change, host service action, production Restic repository access, backup configuration change, external reviewer contact, ranking change, commit, push, or deployment occurred. The owner-confirmed importer-copy lifecycle and separate production-cleanup approval boundary remain unchanged.

Operation Cathedral remains in progress. The next selection investigation should cover the full published catalogue only if new evidence makes long-tail candidate pools relevant; the current sample does not justify changing the selector. Blinded relevance judgments, production cleanup, and owner-run host recovery remain open.

## 2026-12-02 — cycle 68

### Findings addressed

1. **Measured the public diversity-selector workload before changing its loop:** The default public match limit is four. The all-candidate Shows Like path explicitly disables diversity; authored Shows Like routes have at most 10 members in the current collection audit (generated routes have four). The reported 34-median / 205-maximum similarity candidate counts are broader diagnostic candidates, not candidates that survive the public recommendation gates.
2. **Added selector diagnostics to the local show-detail benchmark:** It now counts all returned public-eligible matches for a representative show sample, estimates the exact number of remaining-candidate loop visits at the default limit, and compares diversified selection with rank-only selection over the same precomputed candidates. Recommendation code and ranking behavior were not changed.
3. **Found no material reason to optimize selection yet:** Across 10 representative shows, the benchmark returned 36 eligible public match candidates in total (median 2; maximum 10) and estimated 103 default-limit candidate visits across the sample. Paired median added time for diversification was 0.02 ms per call. The per-call timings include public gates and reason/explanation assembly, so they bound the selector comparison rather than isolating its function body. The sample is not a full-catalogue candidate-pool distribution.

### Verification and review

- `npm run report:similarity` — read-only audit of 752 published shows; generic candidates were 0 min / 34 median / 205 max / 62.3 average. This broad diagnostic set is not the public selector input.
- `npm run report:recommendation-coverage` — read-only audit found public computed matches for 159 shows and 24 Shows Like anchors. Imported-record coverage remains policy-limited.
- `npm run report:collection-catalogue` — read-only audit confirmed 24 similarity routes; it also reported five existing rule-membership drift errors, which this cycle did not change.
- `npm run benchmark:show-detail -- --iterations=10` — on the 752-show local catalogue, 100 first-visit similarity samples measured p50 29.22 ms / p95 56.04 ms. The same 10-show sample's diversified and rank-only candidate-processing calls measured p50 0.30 ms and 0.15 ms respectively; paired median overhead was 0.02 ms. These are local synchronous measurements and not production latency claims.
- `npm run test:tools` — passed 265 tests with one environment-dependent skip; includes the added candidate-visit estimate checks. `npm run verify` and backend tests were not run in this measurement-only cycle.
- No production cleanup, live database/service change, host service action, production Restic repository access, backup configuration change, external reviewer contact, ranking change, commit, push, or deployment occurred. The owner-confirmed importer-copy lifecycle and separate production-cleanup approval boundary remain unchanged.

Operation Cathedral remains in progress. Next, audit the importer-copy redaction implementation and its tests against the owner-confirmed 180-day closure rule and protections for active/shared/published candidates and unfinished publisher recovery. Blinded relevance judgments, production cleanup, and owner-run host recovery remain open.

## 2026-12-02 — cycle 69

### Findings addressed

1. **Applied the owner-confirmed importer-copy lifecycle:** Unnecessary submission-origin copies become eligible 180 days after explicit closure. Active, shared, published, and unfinished publisher-recovery dependencies remain protected. Source IDs are retained only when necessary and privacy-safe; otherwise their copies are cleared. Production cleanup remains separately approval-gated.
2. **Preserved continuous closure across status reclassification:** Independent review found that changing a candidate from `duplicate` to `rejected`, or vice versa, reset `closed_at` and restarted the 180-day clock. The store now preserves the original timestamp across those closed-to-closed changes. Opening a candidate clears it; closing again starts a new timestamp. Legacy closed rows without a trustworthy timestamp remain ineligible. Candidate creation also ignores caller-supplied closure dates, preventing backdated eligibility.
3. **Kept the redaction marker internal:** Candidate creation no longer accepts a caller-supplied `submissionCopiesRedactedAt`, so importer content cannot be marked as already redacted before the retention operation actually processes it.

### Verification and review

- `npm --prefix backend run test:data-retention` — passed 33/33, including explicit closure-clock, 180-day cutoff, privacy-safe ID, shared/published/active dependency, and unfinished publisher-recovery cases.
- `npm --prefix backend run test:import-retention-audit` — passed 18/18 read-only inventory tests.
- `npm run test:normal` — passed; tool tests passed 265/266 with one environment-dependent skip, and backend serial tests passed 720/720.
- `git diff --check` — passed. A repository-wide configuration search found no checked-in setting enabling importer-copy cleanup; the runtime default remains false.
- Independent read-only review found the closed-to-closed clock reset, then confirmed the correction and found no further issue in the focused patch. No production cleanup, production database or service action, host operation, commit, push, or deployment occurred.

Operation Cathedral remains in progress. Next, exercise the read-only importer-retention audit with an isolated generated SQLite and publisher-artifact fixture, focusing on aggregate hold reasons and privacy-safe reporting for mixed active, published, and pending-recovery dependencies. Blinded relevance judgments, separately approved production cleanup, and owner-run host recovery remain open.

## 2026-12-02 — final closeout

### Scope and retention policy

- The owner closed the improvement phase. No Cycle 70 or new implementation campaign was started; remaining work is recorded for handoff.
- The final owner directive supersedes the Cycle 69 assumption above. Importer-copy cleanup uses a fixed **90-day** period after valid explicit terminal closure. The independent listener-intake personal-data policy remains **180 days**. These clocks govern different records.
- Importer cleanup stays disabled by default, and neither historical cleanup nor a production cleanup run was performed. The dry-run inventory and bounded cleanup mechanisms remain available for a future, separately approved owner review.

### Final review and fixes

- Independent read-only reviews covered backend/lifecycle/retention/publisher behavior, discovery/similarity/performance, and operations/security. They found no additional correctness blocker after closeout fixes.
- Corrected the importer-copy cutoff from 180 to 90 days in the implementation, fixed-period guard, regression fixtures, and backend documentation. The listener intake fixture and documentation remain at 180 days.
- The operations review found three generated catalogue artifacts missing from the off-site backup staging inventory: `data/entities.json`, `data/entity-graph.json`, and `data/runtime-evidence.json`. Added all three to the staged-file list, regression assertions, and backup plan. The reviewer rechecked the complete generated-output inventory and found no further omission.
- No production, live database, backup repository, host service, timer, deployment, commit, push, or merge operation occurred. The existing dirty worktree was preserved.

### Final verification

- The latest standalone `npm run test:normal` finished before the final 90-day constant change and returned exit 0: tools 265 passed with one environment-dependent skip; backend serial 720/720 passed. It is not treated as final-code evidence by itself.
- Against the corrected final code, focused suites passed: `npm --prefix backend run test:data-retention` (33/33), `npm --prefix backend run test:import-retention-audit` (18/18), `npm --prefix backend run test:submission-history` (101/101), and `node --test tools/test/operations.test.js` (18/18). `npm run validate:data` passed for 752 shows and 54 collections with zero integrity errors; relationship type/role notices remain warnings.
- `npm run verify` ran in an isolated copy containing the final code and backup inventory. Its complete log shows catalogue/page generation, structure/generated/release-artifact checks, tools tests (265 passed, one environment skip, zero failures), deterministic output for 2,493 files (SHA-256 `f18e08eaf3f0eb1df51ec540a7584c2e49f9144c9ce70c7e9a25ef241227ab65`), data validation, local link checks, backend serial tests (720/720), and required browser smoke groups (124/124) all passing. The process session expired before the parent shell returned its final exit code; the log contains no failed stage, and no verification process remains. No full-suite rerun was made solely to recover that missing shell status.
- Final `git diff --check` is recorded after this closeout documentation and report are written.

### Handoff state

- The latest collection-catalogue audit recorded five rule-membership drift errors. No catalogue-rule change was included in closeout.
- Listener relevance judgments are still outstanding for the prepared blind review packets (57 query cases, 251 candidates, three reviewers). No ranking-quality claim is made.
- Production retention cleanup, automatic cleanup activation, live Restic retention, privileged backup installation, and host restore rehearsal remain owner-controlled work.
- No file-level pre-Cathedral baseline manifest exists. The exact final worktree path inventory is included in `FINAL-REPORT.md`; the complete pre-existing-versus-Cathedral attribution cannot be reconstructed with certainty from the current status alone.

**Operation Cathedral closeout: complete. No new engineering cycle is authorized or planned by this handoff.**

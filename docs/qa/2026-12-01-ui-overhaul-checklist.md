# Echo UI Overhaul — 2026-12-01

## Isolation

- [x] Create a dedicated worktree outside the active checkout.
- [x] Use a dedicated branch and clean baseline from the primary integration branch.
- [x] Leave the existing checkout and other registered worktrees untouched.
- [x] Do not deploy or merge.

## Initial audit

- [x] Map frontend architecture, design system, shared components, and page generation.
- [x] Inspect browse/discovery, show detail, creator profiles, For Creators, and collections.
- [x] Trace favorites through UI, state, persistence, synchronization, and navigation.
- [x] Inspect maintainer routes, data sources, current navigation, and responsive behavior.
- [x] Inspect footer/trust-bar implementations and authoritative version/contact configuration.
- [x] Establish a reproducible performance baseline before optimizations.
- [x] Review existing automated and browser test infrastructure.

## Phase One — visual design and user experience

- [x] Footer: add a deliberate business contact presentation; use a configured address or document the missing configuration without inventing one.
- [x] Footer: use the authoritative public version source and keep the footer shared across pages.
- [x] For Creators: remove the bottom FAQ; improve layout, hierarchy, typography, and spacing.
- [x] For Creators: replace generic or repetitive copy with accurate, human language grounded in current features.
- [x] Show detail: remove the official-description “View source” action while preserving provenance where it remains useful.
- [x] Show detail: improve Facts and Links density, incomplete-data handling, and contextual empty states.
- [x] Show detail: add contextual, non-intrusive contribution prompts wired to existing submission/correction workflows.
- [x] Creator profiles: use existing catalogue relationships to improve credits, productions, organizations, related creators, and navigation without inventing facts.
- [x] Browse: compact Popular in the Archive cards and verify responsive layout.
- [x] Browse: make Continue exploring honest and useful for sparse records; cover Parson’s Nose Radio Theater and other minimal records without special-casing.
- [x] Collections: remove the “Open collection” button while preserving accessible, intuitive card navigation.
- [x] Trust bars: use one shared implementation and verify visual/behavioral consistency on Browse and For Creators.
- [x] Mobile hero: deliberately refine composition, copy, controls, spacing, and background treatment for mobile.

## Phase Two — functionality, maintainers, and performance

- [x] Favorites: identify and repair actual defects across toggling, state, persistence, synchronization, reload/navigation, user context, and errors.
- [x] Favorites: fix parent-card hover interruption while keeping the favorite control independent from card navigation and usable by keyboard/touch.
- [x] Maintainer: improve navigation, hierarchy, section discovery, active state, information density, overview, and responsive behavior.
- [x] Maintainer: add actionable statistics sourced from authoritative existing data and avoid misleading or expensive metrics.
- [x] Performance: measure before and after; improve evidenced loading, navigation, browse, show, creator, and maintainer bottlenecks without speculative dependencies.

## Additional polish and quality assurance

- [x] Review affected surfaces for spacing, type, buttons, cards, headings, empty/loading states, responsive finish, focus/hover, and accessibility.
- [x] Review sparse catalogue entries so they are concise and intentionally presented.
- [x] Responsive review at 320–375px, 390–430px, tablet, 1280–1440px, and larger desktop.
- [x] Functional verification: favorites persistence and event behavior, collection navigation, trust-bar parity, contribution workflows, maintainer navigation, show/creator discovery.
- [x] Add or update focused tests for critical behavior; run relevant unit/integration/browser tests, lint/type checks, and builds available in package scripts.
- [x] Inspect rendered pages where browser tooling is available, iterate on visual defects, and repeat affected checks.
- [x] Record exact commands, outcomes, skips, measurements, configuration gaps, and remaining issues in the final report.

## Audit notes

The repository is a static HTML/CSS/JavaScript frontend with generated pages and a Node/Express backend. `tools/build-pages.js` builds the common page shell and prerenders social cards; browse and collection card markup is generated in `tools/lib/home-page-prerender.js`, while show details have both a server renderer (`backend/lib/show-page-render.js`) and browser renderer (`shared/app/render-show/`). Creator directory/profile pages are rendered by `backend/lib/entity-page-render.js`. CSS sources are bundled into root stylesheets from `shared/styles/`.

The working checkout at `/home/charlie/echo-archives` was already heavily modified by another session, so this campaign uses a clean worktree based on `main` commit `4656c17f8af5c018b36124af4d4d497db5215eac`.

Findings before changes:

- The footer version is generated from `backend/package.json` (`2.0.0`); no general Echo business email is present. `privacy@echoarchives.net` is explicitly limited to privacy matters, and the footer already links to Continental's public contact route.
- `/for-creators` contains a large FAQ block and repeated explanatory copy. `/creators` is a separate, source-backed organization directory; its profiles already show actual connected productions, per-show roles, source trails, related collections, and co-credited entities.
- Both server and browser show renderers expose a “View source” link below the official description. Facts & Links disappears entirely when there are no rows. Existing correction workflow is `/submit?submissionType=correction&showId=…`.
- Popular cards render cover art, status, title, subtitle, metadata, Archive and Community ratings, and an archive/description excerpt. The large-card hover treatment is attached to the anchor, while the quick-save button is a sibling overlay; entering the button therefore removes the anchor hover state. Quick save is a local IndexedDB Library save, not a server-side favorite. The existing Library product smoke test passed, including repeated-card synchronization and reload persistence.
- “Continue exploring” currently generates tag/category routes without checking whether another published show actually shares the field value. Its disclaimer is accurate but wordy. “Parson’s Nose Radio Theater” is not in this selected baseline catalog, so the generic behavior must be tested with sparse records rather than a baseline-specific edit.
- Collection directory cards are already whole-card anchors but add a redundant “Open collection” span. Browse and Creators directory use the same trust-bar class names, with separate entity-specific CSS overrides.
- Maintainer tools live on submissions, imports, collections, analytics, and report routes. They have no shared section navigation. The submission queue has real status counts; `data/archive-stats.json` provides catalog counts and defines source-checked metadata as records with verification/objective-verification evidence.

Performance baseline (after a local `npm run build:pages`, which generated 939 social cards in 190 seconds on a cold worktree):

- `npm run test:load` — mixed profile, 32 concurrent requests, 500 total, 884 sitemap routes: all 500 responses returned 200; startup 1,558.1 ms; elapsed 6,473.4 ms; 77.2 requests/s; p50 125.6 ms, p95 943.1 ms, p99 5,709.4 ms; final RSS 552.9 MiB.
- An initial run before page generation was invalid: show-page requests returned 500 because `show.html` had not yet been generated. No application request timing from that run is used as baseline evidence.
- `npm --prefix backend run test:library:product` passed all four existing tests. The suite does not assert that a Popular card retains its visual hover state while the pointer is over the sibling quick-save button.

## Completion notes

- The footer uses `ECHO_BUSINESS_CONTACT_EMAIL` when configured; no Echo-specific business email exists in this checkout, so the existing official Continental contact page remains the fallback. The footer version is generated from `backend/package.json`.
- Creator profiles now expose roles sourced from structured show-credit fields and exact-name/alias matches in credit fields. Unverified or ambiguous strings are not turned into relationships.
- Sparse show-page continuation routes require another published record sharing the catalogued field; otherwise they fall back to the wider archive and collections. The copy explicitly distinguishes these navigation routes from recommendations. Parson’s Nose Radio Theater is absent from the baseline catalogue; generic sparse-record fixtures cover the behavior.
- Quick save is the existing device-local Listener Library feature, not a server-side authenticated favorite. The work preserves that model; browser tests cover persistence, synchronization, navigation safety, and the repaired card hover state.
- Maintainer navigation is shared across its generated workspaces. Queue actions and the published archive snapshot use existing queue/catalogue aggregates.
- A local mixed-load profile cycles through 120 show/collection routes plus search, home, sitemap, and search-index routes. The initial 96-entry render cache could not retain that working set, while the 120 sampled show responses totaled 7.73 MiB. The cache now allows 160 entries while retaining its 16 MiB byte ceiling.

## Final verification and performance

- `npm run verify` passed after implementation: catalog/page builds, structure/generated/release checks, build determinism across 2,493 generated files, data/link checks, 211 tool tests, 607 backend serial tests (606 passed, one skipped), and all required Chromium smoke groups.
- The skipped test is the repository's optional Nov. 1 submission-package rehearsal; its skip condition is the absence of `tmp/submission-preparation-2026-11-01/publication-package.json` in this checkout. This is a local archival fixture, not a product test failure.
- After increasing cache capacity, two additional `npm run test:load` runs (mixed, 32 concurrent, 500 requests) returned HTTP 200 for every request. Results were 88.6 and 88.0 requests/s; p50 was 80.3 and 70.5 ms; p95 was 923.1 and 940.5 ms; p99 was 5,203.1 and 5,233.8 ms; final RSS was 477.4 and 559.8 MiB.
- Compared with baseline, the two-run mean was 88.3 requests/s (+14.4%), 5,662.7 ms elapsed (-12.5%), p50 75.4 ms (-40.0%), p95 931.8 ms (-1.2%, effectively unchanged), and p99 5,218.5 ms (-8.6%). Startup time stayed at about 1,555 ms. Final RSS varied around the baseline; no memory reduction is claimed.
- `npm run verify` reported only existing soft structure/image-size warnings; no hard structure-budget failure remained. No separate lint or typecheck scripts are defined in the package scripts.
- Visual/browser checks covered mobile 320/390/430 widths, tablet, desktop 1280/1440, larger desktop, creator/show/collection/maintainer surfaces, keyboard and touch flows, reduced motion, accessibility semantics, and mobile image/CLS budgets.
- Business email configuration remains open: an owner can set `ECHO_BUSINESS_CONTACT_EMAIL` to publish an Echo business address. No user input is required to keep using the official fallback.
- The mixed-load p95 tail remains near 0.93–0.94 seconds, and p99 near 5.2 seconds under 32 concurrent requests. This run does not identify a single remaining CPU/database hotspot; further profiling would be needed before making broader optimization claims.


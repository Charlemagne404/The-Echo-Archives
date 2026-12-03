# Operation Canopy — Echo growth platform

## Baseline and isolation

- **Base commit:** `4656c17f8af5c018b36124af4d4d497db5215eac` — `docs: record stability closeout and maintenance items [skip ci]`.
- **Branch:** `codex/echo-growth-platform-20261201`.
- **Worktree:** `/tmp/echo-archives-growth-platform-20261201`.
- **Original checkout:** `/home/charlie/echo-archives` remained on `main`; its existing uncommitted work was not copied into this worktree.
- **Baseline evidence:** `docs/generated/catalog-status.md` in this commit is authored 2026-10-04. It records 752 published shows, 54 collections, 132 public entities, 8 full reviews, 746 shows with RSS, and 0 creator-verified shows. These are repository snapshot figures, not production counts.

## Existing functionality

The baseline already has normalized public data at `/data/shows.json`, `/data/collections.json`, `/data/entities.json`, `/data/entity-graph.json`, `/data/search-index.json`, `/data/archive-stats.json`, `/data/runtime-evidence.json`, and `/data/archive.json`. Public show and collection records use stable IDs and canonical routes; the archive reference document defines their relationships and rights boundary. Existing Markdown negotiation, sitemap and robots generation, structured data, social cards, share actions, creator/entity profiles, collection pages, search, similarity, and related-show routes remain the sources of truth.

The backend is an Express composition root in `backend/server.js`. It loads a published catalog and collections, derives public runtime/search projections, entity graph, archive statistics, sitemap/reference data, and one similarity index on refresh. Existing private `/api` middleware applies `noindex` and `no-store`; any public API route must deliberately override caching only within `/api/v1` and leave private routes unchanged. Global security headers deny framing; embed responses need a route-scoped policy.

Authored static pages live in `site-src/pages/`, use `site-src/page-manifest.json`, and are emitted by `tools/build-pages.js`. Runtime public page routing and the sitemap are also assembled in `backend/server.js` and `backend/lib/sitemap.js`. Existing search and similarity logic is in `shared/archive-search.js` and `shared/archive-similarity.js`; public graph semantics are defined in `backend/lib/entity-graph.js` and `docs/PUBLIC-REFERENCE.md`.

## Missing campaign functionality

At this baseline there is no versioned `/api/v1` contract or OpenAPI document, no Echo catalogue/editorial RSS or OPML export, no dedicated iframe embed routes or generator, and no MCP endpoint. There are also no developer portal, research/data page, press resource page, public relationship explorer, or practical external growth handoff. Existing `/data/*.json` resources are useful public references but do not provide the requested versioned API contract.

The generated catalog status documents dates for every show, update dates for every show, and review publication dates for all 8 full reviews. These authored dates support RSS feeds without substituting build time. `listenLinks.rss` is the canonical podcast feed field; collection records expose authored `updatedAt` values.

## Concurrent work and overlap

The shared checkout is dirty with 112 changed or untracked paths. Its active Operation Cathedral work includes `backend/server.js`, `site-src/page-manifest.json`, `tools/build-pages.js`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, catalog/runtime files, submission and import services, operational scripts, and shared UI files. `docs/qa/operation-cathedral/PROGRESS.md` records that this work is ongoing. The clean UI-overhaul worktree is based on the same commit and currently contains a new checklist; its planned scope includes footer, creator pages, show pages, browse cards, and shared responsive behavior. Separate submission worktrees are registered but clean at their current branch tips.

This campaign uses only new modules/styles/tests where practical. Necessary server, sitemap, page-manifest, build, and roadmap integration points are implemented against this clean baseline and kept narrowly scoped. The resulting branch will require an explicit integration review against the active Cathedral/UI work; no concurrent dirty changes are incorporated here.

## Priorities

1. Build a reusable public discovery service and the read-only, cached, bounded `/api/v1` interface with OpenAPI and developer documentation.
2. Add dated RSS feeds and catalogue-backed OPML exports, then test XML and feed eligibility.
3. Add self-contained, no-tracking iframe widgets with route-scoped framing policy and a copyable generator.
4. Add a read-only MCP Streamable HTTP endpoint using the official current TypeScript SDK and the shared discovery service.
5. Add the research snapshot/relationship explorer, developer portal, press resources, and creator sharing guidance.
6. Integrate authored pages, sitemap/SEO metadata, and the practical handoff; run focused tests and an adversarial review.

## Risks and dependencies

- Public routes share the server composition root with active platform work; integration must preserve the existing `/api` middleware and runtime refresh behavior.
- The static build and runtime sitemap have separate entry points and need parity for human-facing pages.
- Current public entities and show relationships are source-backed, while shared-show co-occurrence is derived and must not be presented as affiliation.
- Some shows lack podcast RSS URLs; OPML must count and explain exclusions without substituting website or listening-platform URLs.
- MCP is anonymous and read-only by design; Host and supplied Origin values need validation, request bodies need bounds, and the SDK must create a fresh server per request.
- The current license is all rights reserved. API/MCP access does not grant redistribution rights; no bulk export or license change is in scope.
- The repository's full `npm run verify` begins with a write-capable catalog build. It will not be run blindly; focused tests/builds will be used first and any broader run will be evaluated against its side effects.

## Milestone status

| Milestone | Status | Notes |
| --- | --- | --- |
| 0 — reconnaissance, isolation, baseline | DONE | Clean worktree created from `4656c17`; report written before implementation. |
| 1 — public API and documentation | DONE | Read-only `/api/v1` uses the public runtime show projection, bounded filters and pagination, ETags, CORS, versioned errors, and a per-process request limit. OpenAPI 3.1 and API/data references are included. |
| 2 — RSS and OPML | DONE | Four RSS feeds use authored dates; OPML includes only valid RSS URLs and tracks excluded/duplicate feed counts. |
| 3 — embeds | DONE | Four standalone no-script widgets and a generator use route-scoped framing policy, safe same-origin links, and optional attribution. |
| 4 — MCP | DONE | The official TypeScript SDK provides eight read-only tools over stateless Streamable HTTP. Host/Origin, request size, and per-process limits are enforced. |
| 5 — Research/Data Lab | DONE | Catalog counts and supported field distributions are sourced from public state; the credit explorer distinguishes authored edges from derived co-occurrence. |
| 6 — developer portal and press kit | DONE | Developer, research, and press pages are in the page manifest. Existing wordmarks and the generated browse screenshot are linked from the press page. |
| 7 — site integration and QA | DONE | Runtime/static page routing, sitemap, public reference, RSS discovery links, generator styles, and creator sharing entry point are integrated. |
| 8 — adversarial review and final verification | DONE | Focused route/protocol/browser regressions and catalog/route/home tests passed. The full root `verify` pipeline was not run because it begins with the write-capable catalog build. |

## Candidate implementation and validation

- The developer portal exposes the API, RSS, OPML, MCP, and embed interfaces. The research page reports archive-only counts and shows field coverage without presenting it as industry data. The press page contains the current public count snapshot, existing wordmarks, and `images/press/echo-browse-desktop.png` (captured at 1440 × 1000 from the isolated local server).
- The public API returns records from the existing runtime serializer; API, RSS, OPML, embed, and MCP routes do not write catalog or community state. The MCP client check uses the official SDK and protocol version `2026-07-28`.
- Successful validation commands:
  - `npm run build:pages`
  - `npm run check:structure` (exit 0; reports soft line-count and cover-size warnings)
  - `npm run check:generated` (after staging authored pages for its tracked-template check)
  - `npm --prefix backend run test:growth-platform` (6 tests)
  - `npm --prefix backend run test:growth-browser` (desktop and 390px mobile checks; API, feed, OPML, embed preview, MCP, and press screenshot)
  - `npm --prefix backend run test:entities` (20 tests)
  - `npm --prefix backend run test:entity-routes` (28 tests)
  - `npm --prefix backend run test:entity-graph` (6 tests)
  - `npm --prefix backend run test:home-browse` (16 tests)
  - `git diff --check`
- The browser test started an isolated local backend with its own temporary SQLite database; the database was removed at test completion. The generated social-card directory is ignored build output.
- The report's baseline values remain repository snapshot data: 752 published shows, 54 collections, 132 public entities, 8 full reviews, 746 shows with RSS, and zero creator-verified shows. They are not verified production counts.

## Remaining integration boundary

The candidate is local on `codex/echo-growth-platform-20261201`; it has not been pushed, merged, or deployed. Review the shared server composition, page manifest, sitemap, renderer, build script, docs, and creator-page link against the active Operation Cathedral and UI work before integrating. The authored catalog and legal pages/project license were not changed.

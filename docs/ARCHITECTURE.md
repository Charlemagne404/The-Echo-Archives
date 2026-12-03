# Architecture

## Purpose

This is the active architecture reference for the current Echo Archives 2.0
candidate. Earlier release snapshots remain historical evidence.

Use it as the source of truth for:

- the current system shape
- the data and rendering model
- route and API boundaries
- moderation and community storage boundaries
- maintainability rules

Detailed field-level schema lives in `data/schema.md`.
Historical architecture and migration docs live in `docs/archive/`.

## Summary

The Echo Archives is a structured, static-first archive with a small Node and Express backend in `backend/`.

It has five main layers:

- authored catalog source in `catalog-src/`
- authored page source in `site-src/`
- committed public page output in the repo root
- generated runtime/public catalog data in `data/`
- shared runtime modules and backend services in `shared/` and `backend/`

The main architecture problem is no longer migration away from handwritten
pages. The current problem is how to operate a broad catalog, protected
import/elevation workflows, and automated collection membership without
weakening trust or overbuilding.

## Repo Boundaries

These boundaries are intentional and should be preserved:

- `site-src/`: authored page sources, page manifest, and reusable HTML partials
- `catalog-src/`: authored catalog source files and order manifests
- repo root `*.html`, route CSS bundles, and `script.js`: generated public output and stable browser entry assets; generated HTML is produced at build time and is not committed
- `shared/`: browser modules, rendering helpers, search logic, shared CSS partials, and compatibility manifests
- `data/`: generated runtime/public catalog data only
- `backend/`: backend services, tests, validation scripts, and SQLite-backed workflow storage
- `tools/`: build, reporting, and operational commands plus shared catalog modules imported by backend runtime code
- `docs/`: product, architecture, operations, research, QA, and historical material only; never runtime inputs

`tools/` is part of the production runtime tree, not a build-only directory.
Backend services import catalog source/schema/provenance, publication, artifact,
and page-rendering helpers from `tools/`; the catalog build also imports backend
catalog validation. The release workflow extracts the full repository archive,
and the backend start command uses the repo-root runner, so this dependency
layout is supported by the current deployment contract. Do not package or ship
`backend/` by itself unless these shared modules and the runner are first moved
to an explicit runtime library and the dependency boundary is covered by tests.

The repo-root command surface is intentionally small:

- `npm run dev`
- `npm run build:catalog`
- `npm run report:catalog`
- `npm run report:entity-graph`
- `npm run build:pages`
- `npm run check:generated`
- `npm run check:structure`
- `npm run verify`

## Generated Page Model

Pages are authored in `site-src/pages/`, routed through `site-src/page-manifest.json`, and emitted into build output by `tools/build-pages.js`. The generated HTML is intentionally ignored by Git so a clean checkout can reproduce it from the authored source and catalog data.

The current generated page set includes:

- `index.html`
- `about.html`
- `creators.html`
- `for-creators.html`
- `creator-standards.html`
- `supporters.html`
- `help-center.html`
- `collections.html`
- `collection.html`
- `show.html`
- `submit.html`
- `privacy.html`
- `terms.html`
- `cookies.html`
- `copyright.html`
- `404.html`
- `500.html`
- `offline.html`
- `maintainer/submissions.html`
- `maintainer/analytics.html`
- `maintainer/submissions/report.html`
- `maintainer/imports.html`
- `maintainer/imports/report.html`
- `maintainer/collections.html`

The page build also emits the clean-route `index.html` aliases and one public
creator page for each catalog entity that is eligible for publication.

Do not hand-edit generated root HTML when the corresponding source exists in `site-src/`. `npm run check:structure` verifies that every manifest page, clean-route alias, and generated creator page exists after the build; `npm run check:generated` verifies the generated HTML is ignored and untracked without ignoring authored HTML.

## Public Routes

Primary public routes:

- `/`
- `/about`
- `/for-creators`
- `/creator-standards`
- `/supporters`
- `/help-center`
- `/collections`
- `/collections/<collection-id>`
- `/creators`
- `/creators/<stable-entity-id>`
- `/shows/<show-id>`
- `/submit`
- `/privacy`
- `/terms`
- `/cookies`
- `/copyright`
- `/developers`
- `/research`
- `/press`

Operational routes:

- `/sitemap.xml`
- `/robots.txt`
- `/data/archive.json`
- `/data/entity-graph.json`
- `/api/v1` and `/api/v1/*` (public read-only API)
- `/feeds/*.xml` and `/exports/opml/*` (public distribution)
- `/embed/*` (standalone no-script creator widgets)
- `/mcp` (public read-only MCP tools)
- `/404.html`

`backend/lib/routes/public-catalog-routes.js` owns sitemap, robots, and public
catalog data handlers. It receives named catalog getters and the public site
settings it needs, keeping request handlers independent of the server's full
mutable runtime state while still reading refreshed catalog values.

Maintainer-only routes when configured:

- `/maintainer/submissions.html`
- `/maintainer/submissions/report.html`
- `/maintainer/imports.html`
- `/maintainer/imports/report.html`
- `/maintainer/collections.html`

Legacy detail HTML and `/show?id=...` or `/collection?id=...` aliases are compatibility routes only. The backend permanently redirects them to the clean canonical routes, which are the only detail URLs emitted by internal links and the sitemap.

Public content negotiation

The Express public-route layer also serves a negotiated Markdown representation
when a client gives `text/markdown` a higher `Accept` quality than
`text/html`. HTML remains the default and the existing HTML templates and
browser behavior are unchanged. `Vary: Accept` is set on every route that can
serve both representations; public pages already use `Cache-Control: no-cache`,
so the representation cannot be reused as a long-lived CDN/browser cache
variant. Markdown is rendered from the same normalized catalog, review,
collection, entity, and page-source inputs as the HTML route. It excludes
navigation, controls, scripts, styles, decorative media, form pages, API/data
endpoints, maintainer routes, redirects, and error/offline pages.

## Frontend Role

The frontend should:

- render browse and detail state from structured catalog data
- use `/data/search-index.json` for homepage browse/search/filtering
- keep `script.js` as the single browser entry while `shared/app/` owns the implementation
- derive search, filters, cards, and detail views from shared metadata rather than duplicated markup
- preserve the current visual identity
- keep root HTML generated from `site-src/` at build time rather than treating it as source
- keep public CSS URLs stable while `shared/styles/` owns imported partials; `style.css` is the common shell, while `home.css`, `info.css`, `collections.css`, `creators.css`, `submit.css`, `maintainer.css`, and `detail.css` are route-owned bundles
- load `chat.css` only when the shared chat launcher is used

The homepage currently supports:

- structured filtering
- quick filters
- text search
- recently updated sort mode
- featured collections
- a most-popular band informed by community summaries and fallback popularity metadata
- inline-expanding show-card preview behavior
- no-results recovery

This is enough surface area that future UI work should start from the existing data and rendering model rather than from a rewrite impulse.

The service worker installs only the offline fallback shell, icons, common/info CSS, the browser entry, and its small static dependency graph. Public HTML, catalog/search data, responsive images, route modules, maintainer code, submit code, and chat code enter the cache only after a successful runtime request. This prevents installation from downloading the entire application while preserving offline access to previously visited routes.

## Creator discovery (1.1.0)

`catalog-src/entities.json` is the authored unified registry. Explicit show
`entityLinks` connect people, companies, studios and networks without legacy
string inference. `backend/lib/entities.js` validates before catalog processing;
`shared/archive-entities.js` shares publication, relationship, search and SEO
behavior with the browser. Public projections are generated into
`data/entities.json` and `resolvedEntities` on runtime/search show records.

`backend/lib/entity-page-render.js` reuses existing show and collection cards for
both the static build and direct Node routes. The build emits `creators.html`,
its directory alias and the curated entity detail files. Draft entities never
produce public pages; indexing additionally requires explicit opt-in and at
least two published shows. See [Creators authoring](CREATORS.md) for roles,
publication rules, migration evidence, fallback behavior and checks.

`backend/lib/entity-graph.js` derives `data/entity-graph.json` and the
`/data/entity-graph.json` route from the same authored show-to-entity edges.
The graph includes typed forward edges, reverse entity-to-show membership and
shared-show co-occurrence connections; the latter are explicitly not direct
entity affiliations. `backend/lib/entity-graph-report.js` checks reciprocal
projection consistency and emits review-only queues for malformed edges,
possible duplicate identities, missing attribution and thin high-connection
entity pages. It never creates a relationship from legacy strings.

## Canonical Editorial Data

The editorial source of truth lives in:

- `catalog-src/shows/`
- `catalog-src/collections/`
- `catalog-src/reviews/`
- `data/schema.md`

Generated runtime/public output lives in:

- `data/shows.json`
- `data/collections.json`
- `data/reviews/*.json`
- `data/search-index.json`

`npm run build:catalog` also creates deterministic 320px and 640px WebP files under `images/generated/covers/`. Generated show and search-index records may expose these as the optional runtime-only `coverVariants` array; authored show records keep the original `cover` field unchanged, and renderers always retain that original as fallback.

`npm run build:pages` creates 480px and 960px AVIF/WebP variants for the large About/Supporters illustrations under `images/generated/info/`, then emits the route CSS bundles. Do not hand-edit either generated image directory.

The frontend, Ask the Archivist, sitemap generation, and related public surfaces should read from these structured datasets instead of scraping or inferring from HTML.

The documented `/data/archive.json` reference index points automated tools to
the public JSON resources, stable IDs, canonical route templates, and typed
relationship fields. See [`PUBLIC-REFERENCE.md`](PUBLIC-REFERENCE.md). It is a
discovery contract for existing public data, not a second editorial or
recommendation source.

The public API, RSS/OPML exports, embeds, and MCP tools read the same published
runtime state. They do not expose submission, maintainer, private analytics,
community write, or Listener Library operations. Recommendation results keep
authored similarity separate from computed catalog matches. See
[`developers/`](developers/) and [`growth/EXTERNAL_HANDOFF.md`](growth/EXTERNAL_HANDOFF.md)
for the candidate integration notes.

Key editorial principles:

- one canonical show record per show
- one canonical collection record per collection
- optional long-form review data can live in companion review JSON
- objective metadata stays separate from archive editorial opinion
- operational and community storage must not become the editorial source of truth

Manual listener-facing discovery curation is kept in the developer-only
[`Discovery Enrichment Workflow`](DISCOVERY-ENRICHMENT.md). It consumes the
existing discovery-quality priority order and writes one authored show record
at a time; generated runtime/public data remains a separate build step.

Automated collection definitions remain in `catalog-src/collections/` alongside editorial routes. SQLite holds the operational side of the collection engine: private candidate proposals, AI confidence and rationale per membership, manual add/pin/remove overrides, audit events, and regeneration runs. A successful regeneration writes only the affected collection's resolved `showIds` and reasons back to the authored source before regenerating public artifacts. This preserves static-site delivery while ensuring that a manual removal cannot be reintroduced by automation.

## Current Catalog Baseline

The latest generated repository snapshot for catalog counts and metadata
coverage, authored **2026-10-04**, lives in
[`docs/generated/catalog-status.md`](generated/catalog-status.md). It contains
132 public entities, 266 shows with explicit public entity links, 752 published
shows, 517 automation-checked `imported` records, 227 maintainer fact-checked
`indexed-only` records, 8 `full-review` records, 54 runtime collections (47
authored plus 7 generated similarity companions), and 8 review companions. The
report marks Gate B complete with zero blockers, six documented missing RSS
links, eight documented runtime unknowns, and 30 explicit research-gap
records. These are repository and generated-local facts, not a production
catalog check; deployment, provider, recovery, and live-browser evidence remain
separate gates.

The archive supports three public catalogue confidence levels:
automation-checked `imported`, maintainer fact-checked `indexed-only`, and
editorial `full-review` (with `planned` and `spotlight` retained for the
existing review workflow).

## Backend Role

`backend/server.js` currently serves:

- `GET /api/health`
- `POST /api/analytics/events` (allow-listed first-party collector; no raw IP or user-agent storage)
- `GET /sitemap.xml`
- `GET /robots.txt`
- `GET /data/shows.json`
- `GET /data/collections.json`
- `GET /data/entities.json`
- `GET /data/entity-graph.json`
- `GET /data/search-index.json`
- `POST /api/chat`
- `GET /api/chat/health`
- `POST /api/community/profiles/anonymous`
- `GET /api/community/config`
- `GET /api/community/ratings/summary`
- `PUT /api/community/podcasts/:podcastId/rating`
- `DELETE /api/community/podcasts/:podcastId/rating`
- `GET /api/reviews/shows/:showId`
- `GET /api/reviews/scores/summary`
- `PUT /api/reviews/:reviewId/helpful`
- `DELETE /api/reviews/:reviewId/helpful`
- `GET /api/submissions/shows/:showId/context`
- `POST /api/submissions/shows`
- protected maintainer session and submission queue APIs
- protected maintainer analytics dashboard API
- protected asynchronous import runs, factual preparation, evidence review, and explicit publication APIs
- protected collection candidate, membership override, regeneration, and audit APIs
- optional static file serving from the repo root

The backend owns:

- chat orchestration and site-help responses
- catalog loading and validation
- submission intake
- community ratings
- moderation-supporting workflow data
- sitemap generation
- protected collection candidate and membership review
- rule-based and semantic collection calculation with durable provenance, manual overrides, and audit events
- startup validation for optional archive datasets

Within `backend/`, assistant-specific logic now lives under `lib/ai/`, while the rest of the service remains organized by routes, services, stores, and general backend utilities.

## Catalog Loading And Validation

`backend/lib/catalog.js` loads authored catalog source from `catalog-src/` when present, falls back to `data/` in temporary/test contexts, merges companion review JSON into the matching show record, normalizes search data, and validates both shows and collections.

Validation covers:

- unique ids
- known enum values
- valid URLs
- duplicate normalized taxonomy values
- required rating and update fields
- `similarTo` and `similarReasons` references
- collection references
- optional creator and network ids
- date field validity

The system should fail fast on malformed structured data rather than silently degrading.

## Explicit Cover Synchronization

Normal catalog loading is side-effect-free. Server startup and reloads, reports,
validation, link checks, tests, and smoke setup do not contact cover providers or
write authored catalog sources or cover assets. Validation may still rebuild
derived artifacts where its existing contract requires them.

The explicit `npm run build:catalog` workflow runs cover recovery before loading
the catalog for artifact generation. Import/publication and other write-capable
workflows reach this same build path after changing authored records.
Validation rebuilds opt out of cover recovery by default; review/import
publication callers opt in only when the surrounding operation is already
write-capable.

Source order:

- `listenLinks.rss`
- `listenLinks.apple`
- `officialLinks.website`
- `listenLinks.website`

Successful fetches are stored as managed local files in `images/covers/` and
written back into the authored show source record, then exposed through the
generated runtime catalog. A normal `loadCatalog()` call never performs this
step; the explicit `syncCatalogCovers()` boundary is used by the build workflow.

If no cover can be resolved during an explicit sync, the process logs a warning
and falls back to a shared local placeholder for that build instead of aborting
the build.

## Archive Assistant And Site Help

Ask the Archivist is an optional current-release integration, disabled by default, not just
a raw LLM endpoint.

The chat layer combines:

- structured show and collection data
- archive-context loaders
- site-help responses for privacy, terms, help-center, supporter, contact, and creator workflow questions
- rate limiting
- optional Ollama model calls
- deterministic catalog-grounded fallbacks when model output is unavailable or unsuitable

This grounding model is a core product boundary. The assistant should keep answering from archive data and route knowledge, not freeform invention.

## Community And Contribution Layer

Community and contribution features are a workflow layer, not editorial truth.

Current participation features include:

- anonymous profile bootstrap for ratings
- rating submission and removal
- rating summary fetches
- show submissions
- correction intake
- listener-review intake
- creator-verification intake
- maintainer queue and report surfaces
- internal catalog import queue, report, and CLI automation

All intake remains moderation-first. Nothing auto-publishes into the editorial catalog.

## Browser-local Listener Library

The Listener Library stores explicit show states, optional private ratings, and
the separate Personal Discovery setting in the origin-scoped
`echo-archives-listener-library` IndexedDB database. It has no server API,
SQLite table, account sync, or public management page. The page layer passes
Discovery only a sanitized snapshot; turning Personal Discovery off preserves
the entries. The service worker caches code and static assets, never Library
records.

## Storage Model

Operational storage uses SQLite through `better-sqlite3`.

Current workflow storage supports:

- community profile and rating state
- abuse-signal and rate-limit support
- submission queue entries
- catalog import candidates, source snapshots, event history, and run records
- typed payload JSON
- provenance JSON
- moderation metadata such as status, priority, review notes, reviewer, and review time

This storage layer exists to support workflow without replacing the structured editorial catalog.

## Catalog Import Lane

The catalog import lane is intentionally separate from both the public submission surface and the authored catalog files. Its full source, confidence, readiness, retry, and publication contract is documented in `docs/IMPORTER.md`.

Boundaries:

- public show intake still lives in the submission queue
- machine-found show candidates, leased jobs, source cache/snapshots, field evidence, conflicts, staged-cover metadata, and prepared records live in SQLite
- source-rich candidates expose separate Imported and indexed-only eligibility; authenticated approval atomically writes the chosen factual tier and rebuilds generated data once
- Imported publication requires strict structured-source confidence and can be approved safely in batches without per-entry review; indexed-only publication requires a factual-review stamp tied to the current input revision
- re-preparation invalidates stale factual review; promotion from Imported to indexed-only reuses the same atomic write/build/rollback path
- editorial discovery requirements apply to richer review states, not to factual indexed publication
- only eligible, explicitly approved records are promoted to `published`; nothing auto-publishes

Source strategy:

- RSS is the primary objective metadata source
- Apple Search and lookup are the primary discovery helpers and `feedUrl` recovery path
- Podcast Index is optional authenticated enrichment when credentials are configured
- structured official-site data provides exact links and credits; unstructured extraction remains reviewer assistance only
- subjective AI suggestions are outside the prepared record and never auto-populate catalogue fields

## Trust Boundaries

Creator verification exists to improve factual metadata quality.

It must not imply:

- creator approval of archive ratings
- creator control over archive reviews
- editorial endorsement tied to creator status

Community ratings are also distinct from editorial ratings and stay behind a minimum-public-threshold rule before averages display publicly.

## Testing And Quality

The current safety net includes:

- unit and integration tests for catalog loading, import adapters and service flow, archive context, chat routes, community flows, rate limits, review workflow, sitemap generation, site-help behavior, and maintainer auth
- browser smoke coverage for main routes, homepage browse behavior, card interactions, show-detail navigation, submit flows, creator flows, and rating flows
- repo-level structure checks and page generation verification

Key verification commands:

- `npm run build:pages`
- `npm run check:generated`
- `npm run check:structure`
- `npm --prefix backend run validate:data`
- `npm --prefix backend run report:entity-graph`
- `npm --prefix backend run check:links`
- `npm --prefix backend test`
- `npm --prefix backend run test:smoke`
- `npm --prefix backend run test:smoke:required`
- `npm run verify`

Portable repository checks are distinct from Linux production-host checks.
GNU coreutils such as `stat -c`, `systemd`, `flock`, and `/usr/bin/node` remain
intentional host contracts and may be unavailable or explicitly skipped on
macOS. The ordinary smoke command is intentionally portable and may report a
successful `SKIP` when its Playwright browser is unavailable. The required smoke
command and full `npm run verify` path fail instead; they cannot provide release
evidence without browser execution. Restic tooling can still produce an explicit
skip in its own portable checks. See `docs/OPERATIONS.md` for the release
verification boundary.

## Deployment Assumptions

Operational deployment details live in `deploy/`.

Current assumptions:

- Node 22.14+ (CI and production currently use 22.23.1)
- Express serves API and static files
- optional Ollama service at `127.0.0.1:11434`
- SQLite database at `backend/data/community.sqlite` by default
- reverse proxy and systemd definitions in `deploy/`

At startup, the backend resolves `STATIC_ROOT` and `IMPORT_STAGING_ROOT` through
the active release path and keeps those canonical paths for the lifetime of the
process. Switching the deployment's `current` symlink does not retarget an
already-running backend; restart it with the matching application release to
serve and publish against the newly selected runtime.

## Current Gaps

The current limitations are mostly catalog-quality, editorial, and operations
related:

- the 752-show catalog is broad but uneven in depth
- full-review coverage is still sparse at 8 shows in the latest generated repository snapshot
- the generated catalog report marks Gate B complete with zero blockers; see `docs/generated/catalog-status.md` for the exact current status
- 502 shows have weak collection coverage and 671 authored similarity links are outside the preferred range; these are tracked as quality follow-up rather than invented away
- curated creator discovery currently covers 132 public entities and 266 linked published shows; most legacy credits remain unmigrated
- legacy optional creator/network datasets and the changelog dataset remain unpopulated
- moderation remains intentionally manual
- some richer filter ideas still depend on more complete metadata

## Maintainability Rules

- Keep the system boring and easy to operate.
- Preserve one canonical structured source for editorial data.
- Do not return to DOM scraping as source-of-truth logic.
- Do not add a heavy platform migration without a demonstrated bottleneck.
- Separate editorial truth from community and moderation workflow data.
- Prefer additive optional datasets over duplicated route-specific data.
- Keep the repo root as the intentional public web surface unless deployment needs materially change.
- Keep `site-src/` as the authored page-shell source and treat root HTML as ignored generated output.
- Treat public routes, query params, API shapes, storage keys, and DOM hooks as compatibility boundaries during hygiene refactors.

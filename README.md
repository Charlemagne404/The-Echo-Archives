# The Echo Archives

The Echo Archives is a curated discovery platform for audio dramas and fiction podcasts.

It exists to answer one question well: **what should I listen to next?**

This repo is not a generic podcast directory or a playback app. It is a dark, editorial, metadata-driven archive built around compact discovery, useful show pages, grounded recommendations, and clear trust signals.

## Current implementation — 2.0 candidate

The candidate integrates Discovery 2.0 rich-query routing and opt-in Personal
Discovery with a browser-local Listener Library. Personal Discovery is off by
default; its state and private ratings stay in the browser and do not sync to
the archive. There is no public Library page or navigation item. Release
verification, staging, rollback, and legal review remain separate from the
repository implementation. Current counts are in the generated
[catalog status](docs/generated/catalog-status.md).

## Release 1.1.0 — Creators (historical)

The repository now implements curated creator, studio, production-company and
network discovery, with explicit show relationships and stable creator pages.
Current repository counts and coverage evidence are maintained in the generated
[catalog status](docs/generated/catalog-status.md). See [Creators
authoring](docs/CREATORS.md) for the data model and maintenance workflow, and
[1.1.0 release notes](docs/qa/2026-09-05-release-1.1-creators.md) for the dated
validation snapshot and remaining limitations. Local implementation is separate
from deployment.

## Current State

The repo contains a working static-first site plus a small Node backend.
The generated repository catalog snapshot now lives in
[`docs/generated/catalog-status.md`](docs/generated/catalog-status.md) so counts
do not have to be hand-maintained across multiple docs. It is repository/source
evidence, not proof of the state of a deployed production site.

| Area | Current state |
| --- | --- |
| Catalog source | Split JSON authoring files under `catalog-src/` |
| Runtime catalog | Generated public data under `data/` plus a generated `/data/search-index.json` browse index |
| Main browse surface | Homepage with structured filters, quick filters, search, recently updated mode, featured collections, and a most-popular band |
| Discovery 2.0 | Rich criteria resolve to existing public results, collections, entity routes, runtime facts, and similarity paths |
| Listener Library | Compact card/detail controls use origin-scoped IndexedDB; Personal Discovery is an explicit opt-in and remains browser-local |
| Detail routes | Reusable show pages at `/shows/<show-id>` and collection pages at `/collections/<collection-id>` |
| Community layer | Publicly anonymous, pseudonymous ratings, moderated submissions, corrections, listener reviews, and creator verification intake |
| Assistant | Preserved Archivist integration, disabled by default for the current release |
| Maintainer tools | Passphrase-gated submissions, catalog imports, collection automation, analytics, report pages, and explicit publication/promotion controls |
| Delivery model | Generated static pages at repo root, authored sources in `site-src/`, shared runtime in `shared/`, backend in `backend/` |

The isolated growth-platform candidate adds a read-only public API, RSS/OPML
distribution, creator embeds, an MCP read interface, and current-catalog
research and press pages. See [`Developers`](docs/developers/API.md),
[`Public reference`](docs/PUBLIC-REFERENCE.md), and the
[`external handoff`](docs/growth/EXTERNAL_HANDOFF.md). These additions are a
local candidate and are not a production deployment claim.

The current public page set includes:

- `/`
- `/about`
- `/developers`
- `/research`
- `/press`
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

Legacy HTML and query-string detail routes remain compatibility entry points and permanently redirect to the clean canonical routes.

## How The Repo Is Organized

- `catalog-src/` holds the authored source of truth for shows, creator entities, collections, and review companions.
- `data/` holds generated runtime/public catalog data, including `search-index.json`.
- `site-src/` holds authored page sources, partials, and the page manifest.
- The repo root receives generated public output such as `index.html`, `show.html`, and `collection.html` from the build; generated HTML is ignored by Git, while stable CSS and JS entry files remain tracked.
- `shared/` holds browser modules, shared rendering helpers, search logic, and CSS partials.
- `backend/` holds the Express backend for chat, ratings, submissions, maintainer review, sitemap generation, and validation tooling.
- `tools/` holds repo-level page build and structure-check scripts.

The first-party analytics design and retention boundary are documented in
[`docs/ANALYTICS.md`](docs/ANALYTICS.md).

The Listener Library is not part of generated catalogue data, analytics, the
server database, or the public machine-readable reference. See
[`docs/2.0/ARCHITECTURE.md`](docs/2.0/ARCHITECTURE.md) for the storage and
discovery boundaries.

## Stack

- Static HTML, CSS, and vanilla JavaScript
- Shared frontend modules in `shared/app/`
- Node 22.14+ (CI and production currently use 22.23.1)
- Express
- SQLite for ratings and submission workflow storage
- Optional Ollama integration for the preserved Archivist feature

There is no planned frontend framework rewrite by default. The repo favors simple, durable pieces and generated static output over avoidable platform complexity.

## Local Development

Install backend dependencies once:

```bash
npm --prefix backend ci
```

The SQLite addon ships prebuilt binaries for macOS, Linux, and Windows x64/arm64.
If your platform needs a source build, install Python 3 and a C++20 toolchain
(plus `make` on Unix-like systems, or the MSVC C++ Build Tools on Windows), then
ensure `node-gyp` is available from your active npm/Node toolchain and run:

```bash
npm --prefix backend explore better-sqlite3 -- npm run build-release
```

Install Chromium before the required browser checks:

```bash
npm --prefix backend run test:setup:browser -- chromium
```

On Debian or Ubuntu, install Chromium's system libraries once as well:

```bash
(cd backend && sudo ./node_modules/.bin/playwright install-deps chromium)
```

Run the complete clean-clone verification with `npm run verify`.

Build the complete public site after a fresh clone (generated HTML is build
output, not committed source):

```bash
npm run build:catalog
npm run build:pages
npm run check:structure
npm run check:generated
```

`npm run build:catalog` is the explicit write-capable catalog build and may
recover missing covers. Normal server startup, reports, and validation reads do
not fetch covers or rewrite authored catalog sources; see
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and
[`docs/OPERATIONS.md`](docs/OPERATIONS.md) for the boundary.

Optionally copy `backend/.env.example` to `backend/.env` for local overrides. The root start/dev/config/backup commands load that file without replacing variables already exported by the shell.

The Archivist feature is disabled by default for the current release. Set
`ARCHIVIST_ENABLED=true` in `backend/.env` and regenerate the pages with
`npm run build:pages` when you are ready to expose the preserved feature again.

Start the local app:

```bash
npm run dev
```

This runs the backend and serves the static site together at [http://localhost:3010](http://localhost:3010).

For a routine production release from the configured deployment host, commit
and push the change, then run this single command from the source repository:

```bash
./deploy/echo deploy
```

It fetches the latest `origin/main`, validates a release in private staging,
runs the staging smoke test, and promotes the same tested artifact. Use
`./deploy/echo deploy <commit-or-ref>` to release a specific ref.

## Repo Commands

Root commands:

| Command | What it does |
| --- | --- |
| `npm start` | Starts the backend and static site without watch mode |
| `npm run dev` | Starts the local backend and static site through `backend/` |
| `npm run check:config` | Loads `backend/.env` when present and validates the effective configuration |
| `npm run backup:database` | Creates and integrity-checks a timestamped SQLite backup |
| `npm run build:catalog` | Explicitly regenerates runtime catalog data, the search index, responsive cover variants, and the generated catalog snapshot; this write-capable workflow may recover covers |
| `npm run report:catalog` | Prints solo-dev catalog gaps and generated-output drift |
| `npm run report:entity-graph` | Reports creator/entity coverage, density, orphan/weak entities, and enrichment queues |
| `npm run report:entity-attribution` | Resolves only exact type-compatible typed credits and emits a ranked source-backed review queue |
| `npm run catalog:new:show -- --id <show-id> [--title "Title"]` | Scaffolds a new show source record |
| `npm run catalog:new:collection -- --id <collection-id> --show-id <show-id> [--title "Title"]` | Scaffolds a new collection source record |
| `npm run build:pages` | Generates the ignored public HTML, route bundles, service worker, sitemap, and robots output from `site-src/` |
| `npm run check:generated` | Verifies the complete generated HTML set is present, ignored, and untracked while authored HTML remains trackable |
| `npm run check:structure` | Enforces repo structure and generated-source boundaries |
| `npm run check:release-artifact` | Checks the generated catalog and expected public route counts without deploying |
| `npm run check:build-determinism` | Builds catalog and pages twice without cover recovery and compares generated file paths and contents |
| `npm run test:tools` | Runs repository build/SEO/operations tool tests |
| `npm run verify` | Runs the full generated-site verification, including backend tests, data/link validation, and required browser smoke coverage |

Useful backend commands:

| Command | What it does |
| --- | --- |
| `npm --prefix backend test` | Runs backend tests |
| `npm --prefix backend run test:smoke` | Runs portable Playwright smoke coverage; an unavailable browser is reported as an explicit `SKIP` with success |
| `npm --prefix backend run test:smoke:required` | Runs Playwright smoke coverage in required-browser mode; missing browser tooling or browser failures return non-zero |
| `npm --prefix backend run validate:data` | Validates catalog and collection data |
| `npm --prefix backend run report:entity-graph` | Reports source-backed entity graph coverage and enrichment queues |
| `npm --prefix backend run check:links` | Checks internal and external archive links |
| `npm --prefix backend run review:new -- <show-id>` | Scaffolds a review companion and moves a show to `planned` |
| `npm --prefix backend run review:publish -- <show-id>` | Publishes a completed review companion and promotes the show to `full-review` |
| `npm --prefix backend run review:report` | Audits review coverage and metadata gaps |
| `npm --prefix backend run import:seed -- --file <path>` | Adds titles or source URLs to the protected import queue |
| `npm --prefix backend run import:report` | Reports import readiness, blockers, and publication gaps |
| `npm --prefix backend run import:publish -- <candidate-id> --tier <imported\|indexed-only>` | Explicitly publishes an eligible factual record |
| `npm --prefix backend run import:promote -- <candidate-id> --reviewer <name>` | Records factual review and promotes an Imported entry to `indexed-only` |

## Documentation

Active docs:

- [`docs/PRODUCT.md`](docs/PRODUCT.md)
- [`docs/CURRENT_STATE.md`](docs/CURRENT_STATE.md)
- [`docs/ROADMAP.md`](docs/ROADMAP.md)
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`docs/OPERATIONS.md`](docs/OPERATIONS.md)
- [`docs/IMPORTER.md`](docs/IMPORTER.md)
- [`docs/SEO.md`](docs/SEO.md)
- [`docs/PUBLIC-REFERENCE.md`](docs/PUBLIC-REFERENCE.md) — public machine-readable reference contract
- [`docs/CREATORS.md`](docs/CREATORS.md)
- [`docs/TAG_TAXONOMY.md`](docs/TAG_TAXONOMY.md)
- [`data/schema.md`](data/schema.md)
- [`backend/README.md`](backend/README.md)
- [`docs/FINAL_PRODUCT.md`](docs/FINAL_PRODUCT.md) — destination vision, not a current-release status document
- [`docs/qa/2026-09-05-release-1.1-creators.md`](docs/qa/2026-09-05-release-1.1-creators.md) — Creators implementation and validation evidence
- [`docs/qa/2026-08-18-release-1.0-readiness.md`](docs/qa/2026-08-18-release-1.0-readiness.md) — original launch evidence and gates

Working project notes:

- [`MEMORY.md`](MEMORY.md)
- [`TODO.md`](TODO.md)

Historical planning and retired guidance live in [`docs/archive/`](docs/archive/).
[`docs/DEEP_RESEARCH_REPORT.md`](docs/DEEP_RESEARCH_REPORT.md) is a historical
market-research snapshot and is not an active launch plan.

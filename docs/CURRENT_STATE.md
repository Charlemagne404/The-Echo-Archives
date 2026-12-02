# Current State

## Purpose

This document describes the actual current state of The Echo Archives as implemented in this repo.

Use it as the current-release reality check alongside:

- `docs/PRODUCT.md` for the active product brief
- `docs/FINAL_PRODUCT.md` for the destination vision
- `docs/ARCHITECTURE.md` for system structure
- `docs/ROADMAP.md` for next-phase sequencing

## Snapshot Date

This narrative snapshot reflects the repository implementation as of **2026-09-29**. The
latest catalog-authored update in the canonical generated snapshot is **2026-10-04**; for
exact counts and coverage gaps, use [`docs/generated/catalog-status.md`](generated/catalog-status.md).
The prose below is not the source of catalog counts. The 2.0 release candidate is not a
production deployment claim.

## Current Release Posture

The 1.0 product baseline and 1.1.0 Creators release are represented in the
repository. The current 2.0 candidate adds rich Discovery queries and opt-in,
browser-local Personal Discovery through compact Listener Library controls. It
is a static-first, listener-facing archive with protected maintainer workflows.
The latest generated repository catalog snapshot records 752 published shows,
8 full reviews, and 54 runtime collections (47 authored plus 7 generated
similarity companions); it does not establish production catalog counts.
Current authored collection materialization is 1,130 valid memberships across
371 shows. The Archivist remains preserved but disabled by default, and
production community rating writes remain configuration-gated.

Release status is separate from catalog-quality and production-operations
gates. The current generated catalog report marks Gate B complete with zero
blockers. It records six documented missing RSS links, eight documented runtime
gaps, and 29 explicit research gaps; production, host, provider, recovery, and
browser checks remain separate evidence requirements.

## Summary

The Echo Archives is no longer an idea-stage prototype.

It is already a working static-first discovery site with:

- a live structured show catalog
- reusable show and collection routes
- search and filter-driven browsing
- preserved catalog-grounded Archivist integration (disabled by default)
- community rating infrastructure
- moderation-first submission intake
- a protected maintainer review surface

The project has moved past migration, foundation, and public-beta work. The
current release baseline is in place. Catalog-quality follow-up, creator
verification, deeper editorial coverage, and production operations remain
separately tracked work.

## Current Product Surface

Public routes currently include:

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
- `/developers` (Operation Canopy local candidate)
- `/research` (catalog-sourced snapshot and credit graph explorer candidate)
- `/press` (current public counts and brand assets candidate)

Operational and trust-related surfaces currently include:

- `/sitemap.xml`
- `/robots.txt`
- `/404.html`
- `/maintainer/submissions.html`
- `/maintainer/submissions/report.html`
- `/maintainer/imports.html`
- `/maintainer/imports/report.html`
- `/maintainer/collections.html`

There is no public `/library` route, Library page, or Library navigation item.
The Library uses origin-scoped IndexedDB for explicit show states and private
ratings; its preference defaults off and does not create a server-side profile.

Legacy show pages and query-string detail aliases remain as permanent compatibility redirects to the clean detail routes.

Operation Canopy also defines a local candidate for `/api/v1`, RSS/OPML,
no-script embeds, and `/mcp`, all over published public state. The candidate
has not been merged or deployed; review its dated QA report before treating
these interfaces as live.

## Catalog Baseline

Current runtime counts and metadata coverage now live in
`docs/generated/catalog-status.md`. The source-backed collection inventory is 47
authored records; runtime generation adds 7 similarity companions.

Canonical authoring now lives under:

- `catalog-src/shows/`
- `catalog-src/collections/`
- `catalog-src/reviews/`

Generated runtime/public catalog output now lives under:

- `data/shows.json`
- `data/collections.json`
- `data/reviews/*.json`
- `data/search-index.json`

What that means in practice:

- the latest generated repository snapshot is broad at 752 published shows, but it is still uneven in depth
- metadata structure is stronger than review depth
- the archive already supports recommendation logic, but coverage is still narrow
- creator verification is supported by the system but not yet represented in live catalog data
- the importer supports an automation-checked `imported` tier, used by 517 generated repository records
- 227 generated repository records are `indexed-only` and 8 have full editorial reviews

The generated report records zero core metadata gaps, zero actionable RSS gaps,
six documented missing RSS links, eight documented runtime unknowns, 30 explicit
research-gap records, and no editorial, collection, taxonomy, or scope blockers.
Sparse indexed-only discovery gaps remain informational when they contain no
unsupported editorial claims.

## Current Browse Experience

The homepage is already the main discovery surface and currently supports:

- search
- structured filters
- quick filters
- recently updated browse mode
- compact show cards
- featured collections
- a most-popular band
- inline preview behavior for non-coarse-pointer interactions
- empty-state recovery paths
- a sticky compact browse bar after the hero scrolls away

This means the project already has a real discovery UI. The current challenge is making that UI smarter through better catalog depth, not replacing it with a different browsing model.

## Current Show And Collection Experience

The reusable detail pages are in place.

Show pages currently support the core archive-detail model:

- canonical `/shows/<show-id>` routing
- structured metadata rendering
- links and factual context
- collection and relationship context
- community widgets
- correction and contribution paths

Collection pages currently support:

- canonical `/collections/<collection-id>` routing
- featured and directory presentation
- motion-enhanced browsing behavior
- collection-as-discovery-route positioning rather than generic taxonomy folders

The system shape is correct. The remaining work is mostly catalog depth, editorial quality, and consistency.

## Current Community, Trust, And Submission Layer

The repo already includes a meaningful moderation-first trust layer.

Implemented now:

- anonymous community rating bootstrap
- rating submission and removal
- public rating-summary support with thresholds
- preserved Ask the Archivist chat endpoint (disabled by default)
- show submission intake
- correction intake
- listener-review intake
- creator-verification intake
- passphrase-gated maintainer queue
- passphrase-gated maintainer reporting surface
- protected collection-automation review and membership controls
- protected machine-found import queue, readiness reports, explicit Imported/indexed-only publication, and factual-review promotion

Important current boundary:

- user and creator input does not auto-publish into the editorial catalog

This is a strong foundation for trust. It also means the product is already more operationally mature than a normal early content prototype.

## Current Architecture Shape

The current system is split into five main layers:

- `catalog-src/entities.json` for the authored creator/entity registry
- `site-src/` for authored page sources and partials
- repo-root generated HTML and stable CSS/JS entry assets
- `shared/` for active frontend modules and shared styles
- `backend/` for the Node and Express backend, tests, validation, and SQLite-backed workflow storage

Editorial source of truth currently lives in:

- `catalog-src/shows/`
- `catalog-src/collections/`
- `catalog-src/reviews/`

This is now a structured-catalog product, not a pile of individually authored show pages.

## Current Command Surface

Repo-root commands:

- `npm run dev`
- `npm run build:catalog`
- `npm run report:catalog`
- `npm run catalog:new:show -- --id <show-id>`
- `npm run catalog:new:collection -- --id <collection-id>`
- `npm run build:pages`
- `npm run check:structure`
- `npm run verify`

Backend verification commands:

- `npm --prefix backend test`
- `npm --prefix backend run test:smoke`
- `npm --prefix backend run test:smoke:required`
- `npm --prefix backend run validate:data`
- `npm --prefix backend run check:links`
- `npm --prefix backend run review:new -- <show-id>`
- `npm --prefix backend run review:publish -- <show-id>`
- `npm --prefix backend run review:report`
- `npm --prefix backend run import:seed -- --file <path>`
- `npm --prefix backend run import:report`
- `npm --prefix backend run import:publish -- <candidate-id> --tier <imported|indexed-only>`
- `npm --prefix backend run import:promote -- <candidate-id> --reviewer <name>`

The ordinary smoke command is a portable developer check and may explicitly
skip when its Playwright browser is unavailable. The required smoke command and
the full root `npm run verify` path fail closed instead of claiming browser
coverage without a browser run.

This is enough process to support disciplined iteration without a large platform footprint.

## Current Strengths

- The product identity is already distinct and coherent.
- The browse surface already reflects the intended compact archive model.
- The catalog is structured enough to power reusable routes, search, filters, chat grounding, and validation.
- The project already has moderation and trust boundaries instead of pretending it can add them later.
- The repo structure is clear: authored page source, generated public output, structured data, shared frontend code, backend services.
- The site already supports several real discovery modes rather than a single landing page concept.

## Current Gaps

The remaining limitations are catalog-quality follow-up, editorial depth, and
production operations rather than missing core architecture.

Most important gaps today, from the current generated catalog report:

- 502 published shows have fewer than two collection memberships; this is informational under the tier-aware policy when records remain factual-only
- 671 authored similarity links fall outside the preferred range; current report policy keeps this separate from the editorial blocker count
- 6 published shows lack RSS links, all explicitly documented
- 8 runtime gaps remain explicitly documented
- 29 records retain explicit research-gap notes for facts that are not currently verifiable
- editorial depth still lags metadata breadth
- creator verification exists as a workflow but has no live verified records yet
- many of the strongest future recommendation routes depend on denser catalog coverage
- filter confidence can only grow as metadata vocabulary gets broader and more consistent
- the archive still needs more "serious enough to trust" volume before the final vision fully lands

This is the current release gap profile. Gate B is complete and the remaining
items are documented follow-up or separate production evidence, not catalog
blockers. Production host, provider, recovery, and browser checks are release
operations, not facts that local repository tests can establish.

## Distance From The Final Product

Compared with `docs/FINAL_PRODUCT.md`, the current project is:

- strong on visual identity
- strong on repo structure
- strong on trust boundaries
- strong on data-first architecture
- moderate on discovery mechanics
- broad on show-count breadth but uneven in depth
- above the original catalog floor but still sparse on review density
- early on creator-verified metadata adoption

In other words, the product shape is largely correct. The archive now needs more substance inside that shape.

## Current Priority Direction

If the repo keeps following its current best path, the next highest-value work is:

- add more published shows only where they add useful coverage
- preserve explicit research gaps and resolve them only when new evidence appears
- convert more entries from `indexed-only` to `full-review` and fact-check eligible Imported entries
- strengthen runtime, tone, format, and similarity metadata
- improve recommendation usefulness through denser data
- keep contribution, moderation, and trust rules clear as outside input grows

The current state does not call for a major rewrite. It calls for steady catalog and editorial expansion on top of the system that already exists.

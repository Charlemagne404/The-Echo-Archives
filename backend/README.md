# Backend — The Echo Archives

This service runs the backend for the current Echo Archives release. The
Archivist is a preserved optional integration and is disabled by default.

## What it does

- Loads the authored archive catalog from `../catalog-src/` and serves generated runtime data at `/data/*`
- Recovers missing show cover art only during explicit write-capable catalog build/import/publication workflows; normal reads preserve authored data, using an in-memory placeholder for an incomplete cover without network or file side effects
- Exposes a same-origin chat API at `/api/chat`
- Keeps the archive assistant implementation isolated under `lib/ai/`
- Persists device-scoped, publicly anonymous community ratings with pseudonymous backend state in SQLite
- Exposes community endpoints at `/api/community/*` for ratings, profile bootstrap, and summaries
- Exposes show submission intake at `/api/submissions/shows`
- Exposes a protected internal import lane for machine-found catalog candidates
- Exposes a protected collection automation workspace for candidate review, membership overrides, and regeneration
- Exposes a protected first-party analytics dashboard for aggregate public usage
- Serves a read-only public discovery API at `/api/v1`, authored RSS update feeds, all-catalog and per-collection OPML exports, no-script embeds, and public MCP read tools from the published catalog state
- Serves `/developers`, `/research`, and `/press` pages with build-time snapshots refreshed from current public state; embeds are noindex and explicitly allow framing only at their widget routes
- When Archivist is enabled, answers from the published catalogue, authored and generated collections, reviewed public creator entities, and public site pages. Recommendations use the archive scorer and still work when Ollama is unavailable

### Archivist knowledge boundary

The assistant reads the same published show and collection records as the public site. It can answer named collection membership and intent questions, factual show questions, show comparisons, creator/entity links, common help flows, and questions matched to authored public page sections. For less common show questions, it can use relevant published description or editorial prose and labels that source; when the record does not support an answer, it says so. Short follow-ups can refer to the last named collection or a displayed recommendation (including "the second one"). Page answers link to the section used. The page index is rebuilt with backend catalogue state and can read generated public HTML when `site-src` is absent from the deployed site root.

Only public pages and published catalogue records are eligible. Drafts, maintainer pages, submissions, personal Library state, and private operational data are outside chat context. Unknown facts are reported as unknown. The optional Ollama path only phrases candidate-based recommendations; responses that add an unseen title, link, or unsupported number fall back to the deterministic answer. It does not receive an unrestricted website dump. `ARCHIVIST_ENABLED` remains off by default until the public feature is deliberately enabled and verified.

## Run locally

```bash
cd backend
npm ci
npm start
```

By default the service serves the static site from the repo root as well, so you can open `http://localhost:3010`.
Public integration details are documented in [`../docs/developers/`](../docs/developers/).
Node.js 22.14 or newer is required. This is the first Node 22 release with Node-API 10, which the `better-sqlite3` 13 native binding requires. CI pins the current production runtime, Node.js 22.23.1. The start/dev/config wrappers load `backend/.env` when it exists without overriding variables already exported by the shell.

## Environment

From the repository root, copy `backend/.env.example` to `backend/.env` if you
want to override defaults. When already in `backend/`, the same files are
`.env.example` and `.env`.

- `PORT`: API and site port. Defaults to `3010` to avoid common local conflicts.
- `DEPLOYMENT_ENV`: `development`, `test`, `staging`, or `production`; staging and production enable stricter origin/database checks
- `INTERNAL_HEALTH_PORT`: optional loopback-only listener for detailed local deployment checks; leave it empty for ordinary development
- `OLLAMA_URL`: Ollama generate endpoint
- `OLLAMA_MODEL`: model name sent to Ollama
- `ARCHIVIST_ENABLED`: exposes the preserved Archivist UI and chat API. Defaults to `false`
- `STATIC_ROOT`: site root relative to `backend/`
- `SERVE_STATIC`: serve the site and assets from the same process
- `REQUEST_TIMEOUT_MS`: timeout for the model request
- `DB_PATH`: SQLite database path for community features
- `SQLITE_SYNCHRONOUS`: SQLite durability mode. Use `FULL` for staging and production
- `SITE_URL`: authoritative public origin for canonical and discovery metadata
- `TRUST_PROXY`: Express trusted-proxy setting. Defaults to `loopback`
- `PODCAST_INDEX_API_KEY`: optional Podcast Index API key for import enrichment
- `PODCAST_INDEX_API_SECRET`: optional Podcast Index API secret for import enrichment
- `PODCAST_INDEX_USER_AGENT`: user-agent string sent to Podcast Index and import fetches
- `IMPORT_SUGGESTION_PROVIDER`: optional subjective suggestion provider name. Current supported value is `ollama`
- `IMPORT_SUGGESTION_MODEL`: optional model name used by the import suggestion provider
- `COLLECTION_SUGGESTION_PROVIDER`: optional semantic collection suggestion provider
- `COLLECTION_SUGGESTION_MODEL`: optional semantic collection suggestion model
- `IMPORT_FETCH_TIMEOUT_MS`, `IMPORT_DOCUMENT_MAX_BYTES`, `IMPORT_COVER_MAX_BYTES`: bounded maintainer import fetch limits
- `COMMUNITY_RATING_WRITES_ENABLED`: controls rating mutations and defaults to disabled in production
- `COMMUNITY_TURNSTILE_SITE_KEY`: Cloudflare Turnstile site key shown by the rating widget
- `COMMUNITY_TURNSTILE_SECRET_KEY`: Cloudflare Turnstile secret key used for server-side verification
- `COMMUNITY_TURNSTILE_ENABLED`: enables Turnstile enforcement for rating writes. Defaults to enabled when a secret key is set
- `COMMUNITY_TURNSTILE_VERIFY_URL`: optional Siteverify endpoint override for tests
- `COMMUNITY_MIN_PUBLIC_RATINGS`: verified vote threshold before public averages display. Defaults to `3`
- `COMMUNITY_ABUSE_RETENTION_DAYS`: retention window for hashed rating-abuse signals. Defaults to `30`
- `COMMUNITY_PROFILE_METADATA_RETENTION_DAYS`: inactivity period before community-profile user-agent and abuse metadata are redacted. Defaults to `30` days
- `COMMUNITY_ORPHAN_PROFILE_RETENTION_DAYS`: inactivity period before an unreferenced community profile is deleted. Defaults to `90` days
- `SUBMISSION_NETWORK_DATA_RETENTION_DAYS`: retention period for submission source IP and user-agent fields. Defaults to `30` days
- `SUBMISSION_PERSONAL_DATA_RETENTION_DAYS`: retention period for unaccepted/unpublished submission content and contact details. Defaults to `180` days
- `DATA_RETENTION_CLEANUP_INTERVAL_MS`: interval for the in-process privacy cleanup job. Defaults to `300000` milliseconds
- `ANALYTICS_HMAC_SECRET`: stable random secret used to HMAC-hash first-party visitor and session tokens before SQLite storage; required in production
- `ANALYTICS_RETENTION_DAYS`: retention for aggregate analytics events. Defaults to `400` days
- `ANALYTICS_RATE_LIMIT_WINDOW_MS`, `ANALYTICS_RATE_LIMIT_MAX`: collector rate-limit policy. Defaults to `60000` milliseconds and `180`
- `COMMUNITY_VOTER_COOKIE_NAME`: HTTP-only voter cookie name. Defaults to `echo-community-voter`
- `COMMUNITY_VOTER_HASH_SECRET`: stable secret used to hash voter cookies and abuse signals
- `MAINTAINER_REVIEW_PASSPHRASE`: enables the protected maintainer review queue when set
- `MAINTAINER_REVIEW_COOKIE_SECRET`: signs the maintainer session cookie
- `MAINTAINER_REVIEW_SESSION_TTL_HOURS`: maintainer session lifetime in hours
- `MAINTAINER_LOGIN_WINDOW_MS`, `MAINTAINER_LOGIN_MAX`: maintainer login throttling policy
- `PUBLIC_ANALYTICS_ENABLED`: runtime public browser collection flag. Defaults to `true`; set to `false` for staging or isolated environments

`ENABLE_TEST_ERROR_ROUTES` and `SMOKE_BROWSER` are test-only variables and must
not be placed in a deployment environment file. Run `npm run check:config`
before local startup. Run `NODE_ENV=production npm run check:config` before
deployment. Production requirements, backup/restore, and deployment procedures
live in [`docs/OPERATIONS.md`](../docs/OPERATIONS.md).

`npm run test:smoke` is the portable browser check: if the selected Playwright
browser is unavailable, it reports an explicit `SKIP` and exits successfully.
`npm run test:smoke:required` adds `--require-browser` for release evidence and
fails when browser verification cannot run. The full repository `npm run verify`
path uses the required form.

## Maintainer review workflow

The service exposes the merged catalog at `/data/shows.json` and the generated browse/search payload at `/data/search-index.json`, so the frontend keeps working while long-form review copy lives in `catalog-src/reviews/<show-id>.json`.
Normal catalog loading is read-only with respect to external providers and the filesystem. It does not fetch missing covers, write `images/covers/`, or rewrite authored show sources. The explicit `npm run build:catalog` workflow, review commands, import publication commands, and protected maintainer elevation workflows opt into cover recovery in source order (`listenLinks.rss`, `listenLinks.apple`, `officialLinks.website`, then `listenLinks.website`) while already writing catalog state. Successful recovery persists a managed cover; failed recovery falls back to the local placeholder for that build.

`validateSiteData()` is read-only by default as well. Write-capable callers can
request artifact generation with `buildArtifacts: true`; existing publication
flows that recover covers continue to opt in explicitly with `recoverCovers: true`.

Protected maintainer submission workflow routes:

- `/maintainer/submissions.html`
- `/maintainer/submissions/report.html`
- `/maintainer/imports.html`
- `/maintainer/imports/report.html`
- `/maintainer/collections.html`
- `/maintainer/analytics.html`
- `/api/maintainer/session`
- `/api/maintainer/submissions`
- `/api/maintainer/imports`
- `/api/maintainer/analytics`

The protected `/maintainer/imports.html` workspace also contains the Elevation
desk. Use **Build a full review** for new editorial reviews and **Edit published
reviews** to revise published archive copy, ratings, or discovery metadata.

Public analytics collection uses `POST /api/analytics/events`. It records only allow-listed first-party events and fails harmlessly when storage is unavailable. See [`docs/ANALYTICS.md`](../docs/ANALYTICS.md) for collection, counting, noise-filtering, and historical-coverage details.

The maintainer queue is passphrase-gated, reads from the same SQLite submission store as public intake, and lets you update `status`, `priority`, `review_notes`, and `reviewed_by` without opening the database directly.

The import lane is a separate internal queue for machine-found shows. It stores candidate records, source snapshots, duplicate matches, provenance, factual-review revisions, and optional AI suggestions in SQLite, then atomically writes explicitly approved records into `../catalog-src/shows/` and regenerates runtime output. Nothing public auto-publishes.

Useful maintainer commands:

```bash
cd backend
npm run review:new -- <show-id>
npm run review:publish -- <show-id>
npm run review:report
npm run report:entity-graph
npm run import:seed -- --file ./tmp/import-list.txt
npm run import:hydrate -- --candidate <candidate-id>
npm run import:report
npm run import:draft -- --candidate <candidate-id>
npm run import:publish -- <candidate-id> --tier imported
npm run import:promote -- <candidate-id> --reviewer "Maintainer name"
npm run import:audit
npm run import:benchmark
npm run import:discover -- --all
```

- `review:new` creates a review companion file and moves `imported` or `indexed-only` shows to `planned`
- `review:publish` validates the companion review file and promotes the show to `full-review`
- `review:report` prints a published-show audit for review coverage and metadata gaps
- `report:entity-graph` prints source-only creator/entity coverage, density, weak/orphan entity lists, legacy evidence queues, and relationship review signals; add `--json` for complete machine-readable output or `--all` to include drafts
- `import:seed` creates internal candidates from pasted titles, Apple URLs, RSS URLs, or mixed newline lists
- `import:hydrate` fetches objective metadata snapshots from Apple, RSS, Podcast Index, and website sources when available
- `import:report` prints current import queue and gap state
- `import:draft` is a compatibility alias for preparing the SQLite candidate record
- `import:publish` requires an explicit `imported` or `indexed-only` tier; indexed-only also requires a current factual review
- `import:promote` records a factual review and promotes a published Imported entry to indexed-only
- `import:audit` queues safe refresh candidates for the current catalog without changing it
- `import:benchmark` exercises the importer against temporary synthetic workload
- `import:discover` runs enabled discovery sources and only creates internal candidates
- `import:live-smoke` runs the importer live smoke path when its required environment is configured

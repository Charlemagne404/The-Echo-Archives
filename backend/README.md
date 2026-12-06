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
- `SUBMISSION_PERSONAL_DATA_RETENTION_DAYS`: age cutoff for deleting expired nonpublished intake rows, redacting published listener-review intake rows, and removing lifecycle events. Defaults to `180` days; importer handoff copies have a separate fixed 90-day closure rule described below
- `IMPORT_SUBMISSION_COPY_RETENTION_ENABLED`: enables redaction of importer copies from closed listener submissions. Defaults to `false` and must be explicitly enabled after owner approval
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
- `LIBRARY_ANALYTICS_ENABLED`: separately controls Library save/status analytics (`Show Saved` and `Library State Changed`). Defaults to `false`; staging rejects `true`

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

Submission detail pages include a private, typed lifecycle history for intake,
moderation updates, importer handoff and resolution, publication recovery, and
listener-review save, publish, and unpublish actions. Events retain an
allow-listed event type, status and priority deltas, candidate/show identifiers,
a server timestamp, actor kind, and a static system label for recovery when
applicable. Maintainer events do not copy the reviewer label from the submission
row; maintainers share credentials, so individual identity is not authenticated. Event rows are
removed with the configured `SUBMISSION_PERSONAL_DATA_RETENTION_DAYS` cutoff,
including when a published listener-review submission is redacted but retained.
The history does not copy submission text, review content, contact details,
request metadata, or importer source records, and it does not backfill actions
that happened before event tracking was introduced.

The shared maintainer session records a static `authenticated-maintainer`
actor for API-driven import and collection actions; a request's `reviewedBy`
value is not used as event or job identity. Import review events retain only
status/scope changes, edited field names, duplicate identifiers, and cancelled
job IDs. The candidate's separate current `reviewedBy` and `reviewNotes` fields
remain editable review metadata, not authenticated personal identity, and are
outside the submission-event retention cutoff. Import candidates, their current
review fields, jobs, events, and legacy seed-run inputs do not share the
submission-row cutoff. A separate opt-in, source-aware redaction policy for
eligible closed candidates is documented below and is disabled by default.

The import lane is a separate internal queue for machine-found shows. It stores candidate records, source snapshots, duplicate matches, provenance, factual-review revisions, and optional AI suggestions in SQLite, then atomically writes explicitly approved records into `../catalog-src/shows/` and regenerates runtime output. Nothing public auto-publishes.

When a new-show submission enters the import lane, its title, creator, short
description, selected tags, suggested descriptors, and official/RSS URLs are
copied into the candidate objective and recorded as unselected field evidence
with source type `submission`, zero confidence, and method
`listener-submission`. This marks origin without presenting a submission as
verified source evidence. Each new field-evidence row records the originating
submission ID, so identical values from separate submissions retain separate
provenance on nonpublished candidates. A handoff linked to an already published
candidate retains its submission link and ID but does not copy the new
submission's field values into that candidate. Legacy evidence rows have an
empty source-submission ID and are not backfilled. New handoff seed runs retain only a source label and seed count,
and the importer handoff event does not duplicate the submission ID. Candidate
closure is recorded explicitly for rejected and duplicate candidates. When
`IMPORT_SUBMISSION_COPY_RETENTION_ENABLED=true`, the in-process retention job
marks unnecessary submission-origin copies eligible after 90 days have
elapsed from explicit candidate closure; redaction occurs on a later successful
scheduled pass after its safety checks. This fixed cutoff is separate from the
180-day listener-intake policy above and is not configurable. It retains at most one
evidence-linked UUIDv4 submission ID per
source only when the evidence provenance remains necessary and privacy-safe.
An absent source row is safe; an existing source row must have empty personal
fields, empty payload/provenance objects, no idempotency record, and no
identified lifecycle-event label. Otherwise the source ID is cleared along
with the copied values. Redaction removes redundant ID copies from candidate
JSON, events, jobs, matching identity rows, and uniquely owned run inputs. Source snapshot bodies
are compacted and matching submitted values are removed from normalized
snapshots. Each scheduled pass mutates at most one eligible candidate by
default to reduce artifact I/O and write-lock duration; remaining eligible
candidates are picked up by later passes and the batch limit is included in
cleanup logs. Planning uses a durable round-robin cursor and examines at most
50 due candidates per pass, with indexed source/cache ownership lookups. A
shared publisher-artifact group can include up to 100 related candidates and
500 submission IDs, within a 250-candidate total planning cap; larger groups
fail closed. The startup cache-owner backfill reads existing importer records once.
The runtime publisher inventory uses a shared scan budget of 50,000 filesystem
entries, 10,000 JSON files, 64 MiB of JSON, and 500,000 reference nodes. It
streams directory entries instead of materializing each directory listing. If
any budget is exhausted, the inventory records the limit and fails closed, so
the retention pass skips importer-copy redaction until a complete scan fits
within the limits. The audit report exposes aggregate budget usage and the
limit reason without filenames or record IDs.

The cleanup fails closed for active jobs or handoffs, accepted unresolved
submissions, source IDs shared by more than one candidate, candidates
referenced by another candidate, published candidates or published-show
references, incomplete retention provenance, and malformed or unclassified
publisher artifacts. Publisher artifact inventory accepts only the known
plan, approval, receipt, review, and public-verification fields; an unmodeled
field makes the inventory incomplete until its retention behavior is reviewed.
An absent or unavailable publisher lock, an unreadable
inventory, or any unfinished or unknown publication recovery journal blocks
importer-copy cleanup for that pass. Candidates without a trustworthy
`closed_at` timestamp, including legacy closed rows, remain untouched.
Malformed or shared run inputs also hold the affected candidate. A plan is
redacted only when every remaining entry belongs to a candidate eligible in
the same retention pass; mixed plans with an active, published, shared, or
unknown candidate remain intact so that candidate's workflow is not disabled.
The setting
defaults to `false`; production cleanup is not enabled by this code change and
requires separate owner approval. The read-only `import:retention-audit`
command remains the way to inventory isolated snapshots before any
owner-authorized cleanup.

Echo Publisher artifacts live under the runtime
`import-staging/echo-publisher/` directory. When an eligible candidate is
redacted, its copied package entry, receipt entry, and review decision are
replaced with hash-bearing redaction records; raw submission IDs and copied
values are removed. A redacted plan keeps its original approval digest for
audit, records a digest of its redacted form, and can no longer be applied or
reviewed. Unrelated entries, approvals, and public-verification records remain
available. Artifact files are atomically replaced one at a time before the
SQLite redaction commits. If a failure interrupts that sequence, the candidate
database remains unchanged and the next retention pass resumes from the
already-redacted artifacts. The application static mounts do not include
`import-staging`; these files remain private runtime state.

`catalog_import_source_cache` separately stores compressed fetched source
bodies. The importer sets a 90-day raw-body expiry and compacts expired bodies
on startup, including legacy rows with no expiry. It clears ETag and
Last-Modified validators at the same time so RSS refreshes fetch a full body;
the row, payload hash, and normalized data remain. The 24-hour Apple cache
freshness check controls reuse, not retention. Candidate source snapshots have
their own policy and are not changed by this cache compaction.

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
npm run import:retention-audit -- --db /path/to/isolated.sqlite --runtime-root /path/to/isolated/runtime --json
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
- `import:retention-audit` requires an explicitly supplied isolated runtime snapshot and a closed, self-contained SQLite snapshot with no `-wal`, `-shm`, or `-journal` sidecars; it loads SQLite bytes into read-only memory, runs no migrations, reports aggregate retention dependencies and candidate closure ages, and never marks records for deletion
- `import:benchmark` exercises the importer against temporary synthetic workload
- `import:discover` runs enabled discovery sources and only creates internal candidates
- `import:live-smoke` runs the importer live smoke path when its required environment is configured

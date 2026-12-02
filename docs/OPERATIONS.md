# Operations

## Purpose

This is the active operations and runbook reference for The Echo Archives.

Use it as the source of truth for:

- release validation and deployment
- production configuration and deployment
- database backup and recovery
- health checks and incident diagnostics
- manual QA expectations
- submission and moderation handling
- documentation maintenance rules
- where dated QA and historical records live

In command examples below, `ECHO_SOURCE_ROOT` means the deployment checkout
used to run the release tool and defaults to `/srv/echo-archives/source`; set it
to the actual source checkout when following the procedure. The deployment
user and group are host-specific. The service never runs from this checkout.

## Current Release Status

The product and operations narrative below is a dated 2.0 candidate record.
For current catalog counts and evidence, use the canonical generated report in
[`docs/generated/catalog-status.md`](generated/catalog-status.md), whose latest
authored update is **2026-10-04**. That report records 752 published shows, 517
imported records, 227 indexed-only records, 8 full reviews, and 54 runtime
collections (47 authored plus 7 generated similarity companions). Gate B is
complete with zero catalog blockers; six missing RSS links, eight runtime gaps,
and 30 research-gap records are documented there.

The Listener Library has no server-side table or API and is not included in
server database backups. Browser site-data clearing removes its IndexedDB data;
turning off Personal Discovery preserves entries. Do not treat the candidate
marker or local catalog checks as proof that every deployment gate has passed.
Host, provider, recovery, monitoring, and production-device/browser evidence
must still be verified separately. Use the
generated catalog report for current catalog evidence and the relevant dated
reports in `docs/qa/` for focused release, legal, creator, and linking checks.
The 2026-08-20 and 2026-08-18 reports remain historical snapshots.

## Production Runtime Contract

The supported production shape is:

- Node.js `22.14` or newer; CI and production currently pin `22.23.1`
- the Express service bound to `127.0.0.1:3010` through Caddy
- Caddy terminating HTTPS for `https://echoarchives.net`
- systemd running the app as the dedicated `echo-archives` account
- SQLite at `/var/lib/echo-archives/community.sqlite`
- release secrets and overrides in `/srv/echo-archives/shared/env/production.env`

The checked-in release service unit sets the public origin, static root,
database path, and production mode. It applies device, kernel, capability,
address-family, personality, realtime, and setuid/setgid isolation that is
compatible with the current importer and publication paths. The release
deployment installs dependencies as the deployment user, applies read/traverse
ACLs to each immutable release, and grants only the active runtime overlay's
explicit catalog/publication paths the runtime write access needed by the app.
The authored show, collection, and review source directories are carried
forward as mutable overlay data; release copies remain immutable. Deployment
and runtime ownership remain separate.

When carrying mutable content into an inactive runtime, deployment uses the
allowlisted `deploy/preserve-runtime-mutable-state.sh` helper through normal
interactive `sudo`. It reserves the active runtime's `.echo-catalog-transaction`
journal before copying, so catalogue publishers and deployment snapshots cannot
overlap. The short-lived snapshot reservation is recognized by normal journal
recovery and never rolls back catalogue files. Copies preserve source ownership,
modes, and ACLs; a publication in progress or any copy/permission error stops
runtime preparation before release selection changes.

The service runs a configuration preflight before every start. Invalid production configuration prevents startup instead of silently using a development fallback.

## Release workflow

The active staging, promotion, rollback, backup, and disaster-recovery
procedure is [`deploy/RELEASE_WORKFLOW.md`](../deploy/RELEASE_WORKFLOW.md).
Read it before changing the production host. It keeps staging on port `3011`
with its own database and promotes an already-tested SHA by switching a
symlink; normal promotion does not reload Caddy.

For incident triage and recovery branches, use the grounded
[`deploy/DISASTER_RECOVERY.md`](../deploy/DISASTER_RECOVERY.md) runbook. It
distinguishes cached public-page behavior, backend/API availability, code
rollback, and the separately approved database-restore procedure.
The first-class batch publisher is deployed in the application release and
enabled as a separate host operation. Deploy and health-check the reviewed
release, then run `sudo ./deploy/install-echo-publisher.sh` from the matching
source checkout and start a new operator login session. The installer verifies
that its runner files match the active immutable release, takes a shared
deployment lock, and grants the invoking account only the restricted local
publisher command. It does not restart production. Run `echo-publisher plan`,
inspect the exact revision-bound plan and evidence, then use one
`echo-publisher apply <plan-id> --approve <plan-sha256> --review-facts`
authorization for the reviewed ready set. When Codex performed the source
review, add `--reviewer codex` so its delegated role is recorded separately
from the OS operator who authorized the batch. Read the receipt and public check;
the application release, catalogue transaction, and public-site verification
are separate operational states. Full commands, blocked-plan resolution, and
recovery are in the [release workflow](../deploy/RELEASE_WORKFLOW.md).

## Production Environment

The release service reads `/srv/echo-archives/shared/env/production.env`.
Keep it outside Git, root-owned, mode `0600`, and replace all placeholders
before promotion. Local development may still use `backend/.env`; that file is
not a production deployment input. Do not put `NODE_ENV` in the release
environment file; systemd sets it to `production`.

The release environment file is the production source for application feature flags.
The systemd unit sets runtime location and process values but does not duplicate
feature flags. The local production monitor independently declares the expected
public state through `EXPECTED_COMMUNITY_RATING_WRITES` and
`EXPECTED_MAINTAINER_REVIEW`, and `EXPECTED_ACCESS_LOGS` in
`/etc/echo-archives/monitoring.env`; a mismatch between either local/public
health response and those expectations fails the gate.

Discord activity notifications use the optional `ECHO_DISCORD_WEBHOOK_URL` in
the same protected production environment file. Leave it unset to disable
notifications. Staging intentionally ignores this setting so staging smoke
activity cannot reach the production Discord channel.

Required launch decisions:

- `SITE_URL` must be the public HTTPS origin with no path, query, credentials, or fragment.
- `DB_PATH` must be absolute in production.
- `MAINTAINER_REVIEW_PASSPHRASE` and `MAINTAINER_REVIEW_COOKIE_SECRET` must either both be absent or both be configured. For launch they should be configured because the public site advertises moderated submissions.
- The maintainer passphrase must be at least 12 characters. The cookie secret must be distinct and at least 32 characters.
- `COMMUNITY_RATING_WRITES_ENABLED` is `false` by default in production. The
  owner-selected launch state is `true`, but only after the complete production
  flow, permissions, Turnstile, and rate limits pass verification. The
  read-only state remains the safe fallback if that gate fails.

Generate secrets with a system cryptographic tool, for example:

```bash
openssl rand -base64 48
```

Never commit generated values or print them in release logs.

To enable community rating writes, configure all of the following together and keep the voter secret stable across releases:

```dotenv
COMMUNITY_RATING_WRITES_ENABLED=true
COMMUNITY_TURNSTILE_ENABLED=true
COMMUNITY_TURNSTILE_SITE_KEY=<site-key>
COMMUNITY_TURNSTILE_SECRET_KEY=<secret-key>
COMMUNITY_VOTER_HASH_SECRET=<at-least-32-random-characters>
```

The preflight rejects writes-on production configuration without complete Turnstile keys and a strong, explicit voter secret. Test the widget from a private browser session before enabling public writes.

Launch production with bounded access observability enabled:

```dotenv
ACCESS_LOG_ENABLED=true
ACCESS_LOG_HMAC_SECRET=<at-least-32-random-characters>
```

The application emits structured request metadata without raw client IPs,
query strings, bodies, cookies, or user-agent strings. Client addresses become
16-character HMAC pseudonyms whose derived key rotates each UTC week. Keep the
master secret private and stable; changing it deliberately breaks correlation.
If those keys are not already present, the guarded helper can generate and
append them without printing the secret:

```bash
node backend/scripts/configure-access-observability.js --env backend/.env
```

Operational limits have conservative defaults and normally do not need overrides:

| Variable | Default | Purpose |
| --- | ---: | --- |
| `HOST` | `127.0.0.1` in production | Bind address for the Caddy-fronted Node service |
| `REQUEST_TIMEOUT_MS` | `30000` | Ollama chat request timeout |
| `CHAT_MESSAGE_MAX_LENGTH` | `2000` | Maximum submitted chat message length |
| `CHAT_HISTORY_ENTRY_MAX_LENGTH` | `2000` | Maximum text retained per supplied chat history entry |
| `COMMUNITY_TURNSTILE_TIMEOUT_MS` | `5000` | Turnstile verification timeout |
| `COMMUNITY_SUMMARY_MAX_IDS` | `100` | Maximum show IDs in one summary request |
| `MAINTAINER_LOGIN_WINDOW_MS` | `900000` | Maintainer login rate-limit window |
| `MAINTAINER_LOGIN_MAX` | `5` | Login attempts allowed in that window |
| `IMPORT_FETCH_TIMEOUT_MS` | `15000` | Maintainer import request timeout |
| `IMPORT_DOCUMENT_MAX_BYTES` | `5242880` | Maximum imported text/JSON document size |
| `IMPORT_COVER_MAX_BYTES` | `8388608` | Maximum imported cover response size |
| `IMPORT_WORKER_CONCURRENCY` | `4` | Concurrent candidate preparation jobs |
| `IMPORT_HOST_CONCURRENCY` | `2` | Concurrent requests to one source host |
| `IMPORT_APPLE_REQUESTS_PER_MINUTE` | `15` | Apple lookup/search rate bucket |
| `IMPORT_AUTO_WORKER` | `true` | Run queued import jobs in the backend process |
| `IMPORT_AUTO_DISCOVERY` | `false` | Optional in-process scheduler; production discovery uses the systemd timer |
| `IMPORT_DISCOVERY_CONCURRENCY` | `2` | Maximum concurrent discovery source checks |

Validate the effective local or production-style configuration from the repo root:

```bash
npm run check:config
NODE_ENV=production npm run check:config
```

These root commands load `backend/.env` when it exists. Shell environment values take precedence over the file.

## Release Preflight

Install the complete locked dependency set on the release workstation:

```bash
npm --prefix backend ci
```

Run release preflight from the repo root:

```bash
npm run check:config
npm run verify
npm --prefix backend audit
npm --prefix backend audit --omit=dev
git status --short
```

If `npm run verify` fails, do not publish.

`npm run verify` currently:

- regenerates the complete public HTML output from `site-src/`; the output is ignored by Git and checked for completeness
- runs repo structure checks
- checks generated catalog and expected public route counts for the release artifact
- runs repository build, SEO, and operations tool tests
- rebuilds catalog and pages twice with cover recovery disabled, then compares the generated output paths and contents
- runs backend data validation
- runs archive link checks
- runs backend tests
- runs required Playwright smoke coverage; missing browser tooling cannot pass

The root verify pipeline begins with explicit catalog and page builds, so it is
not a read-only catalog check. Those write-capable build steps may recover
covers. Standalone catalog reads, reports, server startup, `validate:data`, and
default validation helpers keep cover recovery disabled: they do not fetch cover
providers or rewrite authored catalog sources, although a validation/build
contract may still refresh derived artifacts.

Verification has explicit environment boundaries. Portable developer checks can
run on macOS, while Linux production-host checks intentionally require GNU
tooling such as `stat -c`, `systemd`, `flock`, and `/usr/bin/node`. A host/tool
check that is unavailable locally may be reported as `SKIP`; that is neither an
application failure nor a passing release gate. Genuine test failures remain
failures. Install Playwright browser binaries and Restic before using those
checks as release evidence on the appropriate host.

The default smoke browser is Chromium. Before a public release, install the additional Playwright engines and repeat the serial browser suite in Firefox and WebKit:

```bash
npm --prefix backend run test:setup:browser -- firefox webkit
SMOKE_BROWSER=firefox npm --prefix backend run test:smoke -- --require-browser --serial
SMOKE_BROWSER=webkit npm --prefix backend run test:smoke -- --require-browser --serial
```

The ordinary `npm --prefix backend run test:smoke` command is portable: when the
selected Playwright browser executable is not installed locally, it reports an
explicit `SKIP`, says that browser coverage did not run, and exits successfully.
Pass `--require-browser` (or use
`npm --prefix backend run test:smoke:required`) when browser verification is part
of the evidence contract. Missing browser tooling, browser setup/launch errors,
and failed browser assertions then return non-zero. The root `npm run verify`
path uses required mode, so CI and release preflight cannot silently succeed
without browser execution. Restic recovery tests use their own deliberate
skipped-check model when Restic is unavailable.

The service-worker smoke test stops the local test server after the public shell
is cached, verifies cached navigation and the uncached offline fallback, and then
restarts the server. The same real network-failure path runs in Chromium,
Firefox, and WebKit.

The working tree should stay clean after verification. Generated HTML is ignored
by Git, so review tracked catalog, CSS, JS, sitemap, and service-worker output
for drift; never hand-edit the generated public page files.

Do not install production dependencies or restart the live service until the release commit passes the complete workstation preflight, including Playwright. The production server update intentionally runs the non-browser subset after installing only production dependencies.

## Host bootstrap and Caddy

For a fresh host, use [`deploy/RELEASE_WORKFLOW.md`](../deploy/RELEASE_WORKFLOW.md)
and run `sudo ./deploy/bootstrap-echo-archives.sh`. It installs directories,
environment-file skeletons, release-backed systemd units, timers, and journal
retention, preserving replaced unit files under
`/var/backups/echo-archives/host-units/`. It does not start application
services, changes no Caddy configuration, and leaves the off-site timer
disabled until its external prerequisites and restore drill are ready. The
compatibility
`install-echo-archives-system.sh` entry point invokes the same non-disruptive
bootstrap.

## Production Caddy and DNS

The canonical public origin is `https://echoarchives.net`. The checked-in Caddy
configuration serves that host and sends `https://www.echoarchives.net` and
`https://echo.continental-hub.com` to the same path and query on the canonical
origin with permanent redirects.

Before installing the migration on the production server:

1. Point the apex `echoarchives.net` and `www.echoarchives.net` A/AAAA records
   at the Caddy host. Keep the existing `echo.continental-hub.com` records
   pointed there too; Caddy must be able to serve HTTPS before it can return
   either redirect.
2. Set `SITE_URL=https://echoarchives.net` in the protected
   `/srv/echo-archives/shared/env/production.env` file. The environment file
   owns feature flags; the unit owns fixed runtime paths and ports.
3. Validate the host Caddyfile and install/reload it only as a separate,
   explicitly reviewed host operation. Normal releases never touch Caddy.

Keep the existing `www` and legacy-origin redirects where they are part of the
host's public compatibility contract. Do not add a public staging site for a
normal release.

## Routine Server Update

Run routine updates as the deployment user, not root, through the
release workflow:

```bash
cd "${ECHO_SOURCE_ROOT:-/srv/echo-archives/source}"
./deploy/echo deploy
```

With no argument, `deploy` fetches the latest `origin/main`, builds and checks
it, deploys it to private staging, runs the staging smoke test, and promotes
the same tested artifact to production. A specific commit or ref can be passed
as `./deploy/echo deploy <commit-or-ref>`. The normal path does not require a
separate `smoke` or `promote` command. The repository-root
`./update-echo-archives.sh` and `./deploy/update-echo-archives.sh` wrappers
also default to this fast path when called without arguments.

The command does not update the source checkout, install dependencies there,
or use uncommitted files. `./deploy/echo rollback` performs the fast no-build
release rollback.

## Post-Reboot Host Boundary

`deploy/complete-local-launch-readiness.sh` is a legacy host-specific script for
unrelated Continental ID and MongoDB services. It is not part of the Echo
Archives application release workflow and must not be used as Echo setup or
recovery guidance.

After a reboot, follow [`deploy/RELEASE_WORKFLOW.md`](../deploy/RELEASE_WORKFLOW.md)
for the Echo Archives service, health, and deployment checks. Firewall, Caddy,
and other host changes remain separate reviewed host operations.

## Database Backups And Restore

Create a verified online backup from a release root or use the host service:

```bash
/usr/bin/node /srv/echo-archives/current/tools/backup-database.js \
  --source /var/lib/echo-archives/community.sqlite
```

The canonical service reads exactly `/var/lib/echo-archives/community.sqlite` and
writes mode-`0600`, timestamped SQLite files under
`/var/backups/echo-archives/`. Promotion takes an additional verified backup
immediately before switching production. No retention deletion is automatic in
the local timer; off-site retention is applied only after a verified restore.
Backups are built and integrity-checked in a private same-filesystem staging
directory, then atomically published under their final `.sqlite` name, so the
off-site selector cannot mistake an in-progress copy for a completed backup.

`tools/check-database-backup.js` selects the newest `.sqlite` by modification
time when given `--directory`; it does not search older files after validation
fails. Preserve a failed newest file, identify an exact older candidate, and
validate it with `--file <exact-path> --max-age-hours <accepted-window>` before
using it. Record the selected file's age and the resulting recovery point.
Never infer that a backup is valid because it is newest or because the local
backup timer ran; see the disaster-recovery runbook for the disposable restore
checks and production boundary.

Explicit paths are supported for one-off checks and off-host mount points. Relative paths are resolved from `backend/`:

```bash
/usr/bin/node /srv/echo-archives/current/tools/backup-database.js \
  --source /absolute/path/community.sqlite \
  --destination /absolute/path/community-backup.sqlite
```

### Daily local backup timer

The checked-in `echo-archives-backup.service` runs the same verified backup command each day at approximately 03:15 local time, with a randomized delay of up to 15 minutes. The main system installer installs and enables this timer after the application passes its local health check. Verify it on the production host:

```bash
systemctl list-timers echo-archives-backup.timer
```

The timer creates local recovery copies only. Configure an encrypted off-host destination and a retention policy separately; a backup stored only on this server does not protect against host loss.

Before trusting the backup process for launch, copy one backup to a temporary location, open it with `sqlite3`, and confirm expected table counts. Perform a restore drill on a non-production copy.

### Encrypted Raspberry Pi backup

The production off-host destination is the dedicated Restic SFTP repository on
the Raspberry Pi through Tailscale. Credentials stay outside the checkout:

- `/etc/echo-archives/pi-restic.env`
- `/etc/echo-archives/pi-restic-password`
- `/root/.ssh/echo-archives-pi-backup`
- `/usr/local/sbin/echo-archives-offsite-restore`
- `/usr/local/lib/echo-archives/offsite-backup-workflow.js`

Do not print or copy the environment, password, or SSH identity into logs,
commands, or project files.

`echo-archives-offsite-backup.timer` is the only canonical automatic Pi backup
timer. It is scheduled for about 04:00 local time, after the local SQLite timer's
03:15–03:30 window. Its oneshot service waits for network and Tailscale, proves
root SSH reachability, selects the newest completed local `.sqlite` backup, and
verifies a protected byte-for-byte staging copy. A backup older than six hours
is rejected. The staged recovery inventory includes the database copy, importer
cover staging, private runtime configuration, active unit files, and the
runtime-writable publication paths. It never opens the live database or creates
a second local database backup.

The off-site job follows this order: verify the initialized repository is
reachable, acquire a host-local lock, upload a snapshot, run `restic check`,
verify exact snapshot metadata, restore and verify representative files, then
optionally apply retention and finally update the success marker. Restore
verification selects exactly one SQLite backup plus
`publication/data/archive-stats.json`, restores them beneath a mode-0700
isolated state directory, checks SQLite integrity and foreign keys, parses the
JSON file, and removes only that temporary directory. A failed step preserves
the prior success marker and prevents all retention operations.

The backup script defaults to `ECHO_APPLY_RETENTION=0`. Without an explicit
systemd drop-in, it preserves every remote snapshot and every local backup. The
existing policy remains 7 daily, 5 weekly, 12 monthly, and 2 yearly remote
snapshots, plus 30-day local retention with at least 7 copies. Only after the
first no-prune backup and restore drill pass and the owner approves deletion
may `/etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf`
set `ECHO_APPLY_RETENTION=1`. The service then runs Restic retention and local
retention only after the new snapshot passed its check and restore verification.
The workflow rechecks that exact authorization after the shell preflight and
before backup operations, then holds the resulting mode for that invocation.
Removing the drop-in disables retention for subsequent invocations; it does not
cancel retention already authorized for an in-progress run.

`ProtectHome=read-only` is intentional. Do not add the live database or a broad
home/repository path to `ReadWritePaths`. The existing completed-backup write
path is used only by the explicit local-retention path.

`deploy/complete-pi-backup-setup.sh --install-only` backs up existing installed
files, installs tooling and unit templates, validates them, and reloads the
systemd manager. It does not run a backup or restore, apply retention, start the
service, or enable the timer. After reviewing the installed files and confirming
the timer remains disabled, the first operation is a no-prune service run:

```bash
sudo "${ECHO_SOURCE_ROOT:-/srv/echo-archives/source}/deploy/complete-pi-backup-setup.sh" --install-only
sudo systemctl start echo-archives-offsite-backup.service
sudo systemctl show echo-archives-offsite-backup.service -p Result -p ExecMainStatus
sudo sed -n '1,2p' /var/lib/echo-archives-monitoring/offsite-backup-success
```

Use the full `snapshot_id` from the marker or journal for the separate selected
restore drill:

```bash
sudo /usr/local/sbin/echo-archives-offsite-restore FULL_64_CHARACTER_SNAPSHOT_ID
```

Keep retention disabled until that command passes and the owner approves the
policy. Install the retention drop-in, run one reviewed service execution, and
enable the daily timer as separate operations:

```bash
sudo install -d -o root -g root -m 0755 /etc/systemd/system/echo-archives-offsite-backup.service.d
sudo install -o root -g root -m 0644 "${ECHO_SOURCE_ROOT:-/srv/echo-archives/source}/deploy/echo-archives-offsite-backup-retention.conf" /etc/systemd/system/echo-archives-offsite-backup.service.d/retention.conf
sudo systemctl daemon-reload
sudo systemctl start echo-archives-offsite-backup.service
sudo systemctl enable --now echo-archives-offsite-backup.timer
```

If backup, repository check, snapshot, or restore verification fails, leave the
timer disabled and do not install the retention drop-in. The prior success
marker and all recovery points remain untouched on those failures.

Routine checks:

```bash
systemctl list-timers echo-archives-offsite-backup.timer --all
systemctl status echo-archives-offsite-backup.service
journalctl -u echo-archives-offsite-backup.service --since today
```

### Scheduled show discovery

The checked-in discovery timer runs the protected `import:discover` command every 30 minutes. The main system installer installs and enables it. It does nothing until a maintainer configures and enables a focused source in **Catalog imports**; each source still observes its own configured cadence.

```bash
systemctl list-timers echo-archives-discovery.timer
```

Run all enabled sources manually for an operational check with `npm --prefix backend run import:discover -- --all`. Discovery only creates internal candidates; the existing maintainer review and explicit publication approval remain mandatory.

Restore is a manual maintenance operation. Confirm every path before running it:

1. Put the site into a maintenance window and stop `echo-archives.service`.
2. Verify the selected backup with `sqlite3 <backup> 'PRAGMA integrity_check;'`; the only result should be `ok`.
3. Move the current database and any `-wal`/`-shm` sidecars to a timestamped recovery location. Do not delete them.
4. Install the backup at the configured `DB_PATH` with owner/group
   `echo-archives:echo-archives` and mode `0640`.
5. Start the service, check `/api/health`, then inspect the maintainer queues and community summaries.
6. Retain the pre-restore database until the restored state has been reviewed.

## Health, Logs, And Failure Diagnosis

Local readiness:

```bash
curl --fail --show-error --silent http://127.0.0.1:3010/api/health
```

The public endpoint is not cached and intentionally returns only coarse
readiness: `{ "ok": true, "status": "ok" }` when SQLite and the application
are ready. Detailed feature, catalog, durability, and release checks belong on
the separate loopback-only health listener used by the release service and
local monitor; they are not proxied through Caddy.

Service status and recent logs:

```bash
sudo systemctl --no-pager --full status echo-archives.service
sudo systemctl --no-pager --full status systemd-journald@echo-archives.service
sudo journalctl --namespace=echo-archives --unit echo-archives.service --lines 100 --no-pager
sudo journalctl --namespace=echo-archives --unit echo-archives.service --since '15 minutes ago' --no-pager
```

The namespaced journal is persistent, compressed, bounded to 256 MiB while
leaving at least 1 GiB free, and expires entries after 14 days. The service uses
request IDs for backend diagnostics. When investigating a public 5xx response,
correlate its response request ID with the journal without copying submission
bodies, contact details, cookies, or secrets into tickets. The production
monitor checks the detailed loopback-only health response for the expected
access-log setting when `EXPECTED_ACCESS_LOGS=true`.

If startup fails, run the production preflight as the application user before changing the unit:

```bash
cd "${ECHO_SOURCE_ROOT:-/srv/echo-archives/source}"
NODE_ENV=production npm run check:config
```

The checked-in unit allows 15 seconds for graceful shutdown. Repeated crashes are bounded by systemd start limits instead of creating an unbounded restart loop.

## Proxy And Live-Host Verification

Caddy enables zstd/gzip compression, strips its `Server` response header, and adds HSTS. Express owns the response-aware cache policy: successful versioned `?v=` resources are immutable, unversioned images use short stale-while-revalidate caching, sitemap/robots use one-hour caching, and HTML/data/script/style/service-worker shells revalidate. Negotiated Markdown varies on `Accept` and is always `Cache-Control: private, no-store` with `CDN-Cache-Control: no-store`; private maintainer and API responses also remain controlled by the application. CDN cache rules must honor these origin directives and must not apply a fixed Edge TTL to Markdown or private responses. Keeping cache headers in the application prevents transient 404 or 5xx responses from inheriting an immutable proxy policy.

After installing or changing the proxy configuration, verify locally and publicly:

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
curl --compressed --silent --show-error --dump-header - --output /dev/null https://echoarchives.net/
curl --silent --show-error --dump-header - --output /dev/null 'https://echoarchives.net/style.css?v=<current-version>'
curl --silent --show-error --dump-header - --output /dev/null https://echoarchives.net/sw.js
curl --silent --show-error --dump-header - --output /dev/null https://echoarchives.net/api/health
curl --silent --show-error --dump-header - --output /dev/null https://echo.continental-hub.com/
```

Confirm HTTPS, HSTS, compression on eligible content, the expected cache policy, and absence of internal paths or server error detail. Caddy is not available in every development environment, so its config must also be validated on the target host before launch.

For the legacy host, confirm a permanent `301` response with a `Location` header whose
origin is `https://echoarchives.net` and whose path and query are unchanged.

## Generated Output Rule

Keep these ownership rules intact:

- `catalog-src/` is authored catalog source
- `site-src/` is authored page source
- root HTML files are generated release output, not committed source; `site-src/`
  and the page manifest are the authored inputs
- `shared/` contains active runtime code, shared styles, and active config
- `data/` contains generated runtime/public catalog output only
- `docs/`, `docs/research/`, and `docs/archive/` are never runtime inputs
- temporary outputs belong in ignored temp locations, not tracked repo folders

Catalog/page builds also own `images/generated/covers/`, `images/generated/info/`, and the root route CSS bundles. Run `npm run build:catalog` before `npm run build:pages`; review generated image, runtime catalog, stylesheet, page, and service-worker output together. Only tracked non-HTML artifacts produce Git diffs; do not copy responsive image metadata into authored catalog records or hand-edit generated variants.

The generated footer labels its product version from `backend/package.json`. Its
Business enquiries link uses `ECHO_BUSINESS_CONTACT_EMAIL` when the build
environment provides a valid address; when unset, it points to Continental's
public contact route. There is no general Echo Archives business email
configured in this repository. Do not substitute the privacy contact address.

## Catalog And Asset Checks

Normal validation and startup do not download covers or rewrite authored
sources. They may still refresh derived artifacts as part of validation. The
explicit `npm run build:catalog`, review (`review:new`/`review:publish`), import
publication (`import:publish`/`import:promote`), and protected maintainer
elevation workflows may recover a missing cover into `images/covers/` and
rewrite the authored source with the resolved local path. Validation helpers
default to recovery-off; publication callers must opt in explicitly when
recovery is part of the write workflow.

Review and commit those changes when they are legitimate.

Before publishing catalog changes, confirm:

- no broken local covers or route assets remain
- no invalid absolute URLs exist in listen or official links
- no invalid enum values or duplicate taxonomy terms exist
- no review companion merge issues exist
- entity IDs, aliases, roles and public source-review fields pass catalog validation; see [Creators authoring](CREATORS.md)
- no legacy optional dataset errors exist if `creators.json`, `networks.json`, or `changelog.json` are introduced later
- each local published cover has generated 320px/640px variants when the source is large enough, with the original retained as fallback
- generated 320px covers stay at or below 100 KiB, 640px covers at or below 220 KiB, and generated information-page illustrations at or below 350 KiB
- the service-worker install list remains an offline shell rather than including catalog JSON, the search index, route modules, maintainer code, submit code, or chat code
- each page requests only its manifest-declared route CSS; `chat.css` should not load before the launcher is used

## Manual Route QA

Verify these public routes before publishing significant catalog, route, style, or behavioral changes:

- `/`
- `/about`
- `/for-creators`
- `/creator-standards`
- `/supporters`
- `/help-center`
- `/collections`
- `/collections/<known-collection-id>`
- `/creators`
- `/creators/7-lamb-productions`
- `/creators/fool-and-scholar-productions`
- `/shows/<known-show-id>`
- `/submit`
- `/privacy`
- `/terms`
- `/cookies`
- `/copyright`
- `/404.html`
- `/500.html`
- `/offline.html`

Checks:

- page title and canonical URL match the route
- required social/meta tags exist on the public and error routes
- homepage trust stats render
- homepage search, structured filters, quick filters, and recently updated mode work
- homepage most-popular band behaves sensibly with and without community summary data
- no-results recovery actions work
- inline preview and card interactions do not produce layout breakage
- when `ARCHIVIST_ENABLED=true`, Ask the Archivist opens and closes cleanly; the current default build keeps its UI and API disabled
- show and collection missing states stay coherent
- show and collection share actions work, including copy/share feedback
- offline fallback appears after service-worker registration when the network is cut
- submit modes switch correctly across show, correction, listener review, and creator verification

If maintainer auth is enabled, also verify:

- `/maintainer/submissions.html`
- `/maintainer/submissions/report.html`
- `/maintainer/imports.html`
- `/maintainer/imports/report.html`
- `/maintainer/collections.html`
- `/maintainer/analytics.html`

## Read-only production browser verification

Production browser checks must use a fresh Playwright context created with the
repository helper `createReadOnlyBrowserContext` from
`backend/test/helpers/browser-smoke.js`. The helper must be installed before
the first page is created or navigated.

The helper:

- forces `serviceWorkers: "block"`, because Playwright routing does not cover
  requests handled by a service worker;
- installs one context-wide route for every page and popup;
- allows only `GET` and `HEAD` to reach the origin;
- aborts and records `POST`, `PUT`, `PATCH`, `DELETE`, and every other method;
- disables first-party page analytics before application scripts run; and
- fails through `assertNoMutationAttempts()` if any mutation was attempted.

Use ordinary smoke contexts for staging tests that intentionally mock or
exercise writes. The production helper is specifically for public, read-only
verification. Page-level routes are not a substitute for the context guard,
and the guard must be asserted after the browser actions and before the
production verification is reported successful.

## Launch Checks

- production must serve `/shows/:showId`, `/collections/:collectionId`, their compatibility redirects, and `/sitemap.xml` through the backend so crawlers and social scrapers receive entry-specific metadata and real status codes
- the generated `sitemap.xml` should contain show and collection URLs generated from the live catalog, not just top-level pages
- `sitemap.xml` loads
- `robots.txt` loads
- `sw.js` loads
- legacy show-detail and query-string aliases still return a permanent redirect to canonical `/shows/...` or `/collections/...` routes
- maintainer auth is enabled and tested before public promotion of submissions or corrections
- submission and correction handling is ready before promotion
- submission queue behavior is the live intake path; no public email-delivery feature is assumed
- community rating writes are either fully configured and tested with Turnstile plus voter-hash secrets, or clearly left read-only on purpose
- run a private/incognito pass on `/`, `/shows/<known-show-id>`, `/collections/<known-collection-id>`, and `/submit`
- verify the first-party analytics collector and `/maintainer/analytics.html` after `ANALYTICS_HMAC_SECRET` is configured; staging builds keep `PUBLIC_ANALYTICS_ENABLED=false`
- docs stay accurate when routes, schema, or operating assumptions change

## Submission Intake Surface

Public intake currently lives on:

- `/submit`
- `POST /api/submissions/shows`
- `GET /api/submissions/shows/:showId/context` for the public objective facts used by correction and verification forms

Supported `submissionType` values:

- `show`
- `correction`
- `listener-review`
- `creator-verification`

Everything enters the same SQLite-backed review queue. Nothing auto-publishes.
New clients send `intakeVersion: 2`; unversioned queue records remain readable through the legacy normalization and maintainer-formatting paths.

Maintainer review has protected internal surfaces:

- `/maintainer/submissions.html`
- `/maintainer/submissions/report.html`

Protected queue APIs:

- `POST /api/maintainer/session`
- `DELETE /api/maintainer/session`
- `GET /api/maintainer/submissions`
- `GET /api/maintainer/submissions/:id`
- `PATCH /api/maintainer/submissions/:id`

Maintainer routes are disabled unless `MAINTAINER_REVIEW_PASSPHRASE` is configured.

Use:

- `MAINTAINER_REVIEW_COOKIE_SECRET` to sign the session cookie
- `MAINTAINER_REVIEW_SESSION_TTL_HOURS` to control session length

## Catalog Import Lane

Machine-found show intake is separate from the public submission queue.

Protected internal import surfaces:

- `/maintainer/imports.html`
- `/maintainer/imports/report.html`

Protected import APIs:

- `GET /api/maintainer/imports`
- `POST /api/maintainer/imports`
- `GET /api/maintainer/imports/search`
- `GET /api/maintainer/imports/runs/:runId`
- `POST /api/maintainer/imports/runs/:runId/retry`
- `POST /api/maintainer/imports/audit`
- `GET /api/maintainer/imports/discovery`
- `POST /api/maintainer/imports/discovery/sources`
- `PATCH /api/maintainer/imports/discovery/sources/:sourceId`
- `POST /api/maintainer/imports/discovery/sources/:sourceId/run`
- `POST /api/maintainer/imports/batch-publish`
- `GET /api/maintainer/imports/:id`
- `POST /api/maintainer/imports/:id/hydrate`
- `PATCH /api/maintainer/imports/:id/review`
- `POST /api/maintainer/imports/:id/draft`
- `POST /api/maintainer/imports/:id/retry`
- `POST /api/maintainer/imports/:id/reopen`
- `POST /api/maintainer/imports/:id/evidence`
- `POST /api/maintainer/imports/:id/external-identity`
- `POST /api/maintainer/imports/:id/publish`
- `POST /api/maintainer/imports/:id/factual-review`
- `POST /api/maintainer/imports/:id/promote`

Useful import CLI commands:

```bash
cd backend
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

Import workflow:

1. Seed titles, Apple URLs, RSS URLs, or mixed newline lists into the internal queue.
2. Persistent workers enrich, resolve, stage covers, and prepare records automatically.
3. Inspect `ready` records; resolve only the named blockers on `needs-review` records.
4. Select Imported-eligible entries and use **Publish selected as Imported** to write one safe batch with one catalogue build. Conflicts, weak confidence, ambiguous identity, scope overrides, unsafe URLs, and human-curated core fields remain excluded.
5. To publish directly as `indexed-only`, first confirm the factual review for the current input revision. Re-preparation makes that stamp stale.

For a project without podcast RSS, a maintainer can use **Verify Amazon Music identity** from the candidate detail after opening and checking that official show page. The confirmation lists the proposed title and creator. The action records reviewer-selected title/creator evidence, the provider UUID and the maintainer's identity attestation; it does not mark other facts reviewed, create a Podcast GUID, supply a missing description, waive cover permissions, or approve publication. Generic website feeds are discovered separately and are accepted as podcast RSS only when the fetched document has podcast markers or audio episodes.
6. Promote a published Imported entry after confirming identity, official description, links/artwork, discovery metadata, lifecycle claims, and remaining gaps. Add archive-owned editorial enrichment later through `review:new` and `review:publish`.

Operational rules:

- nothing public auto-publishes
- every publication request names `publicationTier` explicitly
- objective metadata is automatically resolved from retained evidence
- AI output never populates the prepared factual record
- Podcast Index enrichment is optional and must degrade cleanly when credentials are absent
- external calls are protected by persistent retries, caching, per-host concurrency, and rate buckets

Full source policy, readiness rules, retry timing, update locks, snapshot retention, and publication recovery are in `docs/IMPORTER.md`.

Duplicate review rules:

- prefer feed URL matches over title-only matches
- treat Apple collection id, Podcast Index feed id, and Podcast Index guid matches as strong duplicate signals
- use normalized title plus creator matches as review prompts, not auto-merge rules
- mark duplicates in the queue instead of deleting history

## Queue Data Expectations

Each submission should store:

- shared identifying fields such as `show_title`, `existing_show_id`, `contact_email`, and optional link fields
- `payload_json` for type-specific structured data
- `provenance_json` for source-link data when relevant
- moderation metadata such as `status`, `priority`, `review_notes`, `reviewed_by`, and `reviewed_at`

## Recommended Moderation Statuses

Use a small predictable vocabulary:

- `new`
- `in-review`
- `accepted`
- `rejected`
- `needs-follow-up`

## Type-Specific Submission Rules

`show`:

- requires a show title and at least one typed official, RSS, or listening URL
- accepts creator/network, contact email, tags, completion status, description, and notes as optional enrichment hints
- defaults an omitted completion status to `unknown`
- derives importer handoff fields from typed link labels, then keeps importer enrichment and publication as separate protected approvals

`correction`:

- requires a known `existing_show_id`
- accepts optional contact email
- stores v2 fields in `payload.correctionDetails`
- `broken-link` requires the affected URL and a Replace/Remove action; Replace also requires a replacement URL
- `metadata` requires the metadata field, proposed value, and supporting source
- `status` requires the proposed status and supporting source; effective-date context is optional
- `credits` requires an Add/Update/Remove action, person or organization, role, and supporting source
- `artwork` requires an official artwork URL; credit is optional
- `other` requires the issue and proposed correction; a source is optional
- should not be used for editorial disagreement

`listener-review`:

- requires a known `existing_show_id`
- accepts optional contact email
- requires a 1 to 5 overall rating, spoiler level, and review text
- accepts an optional review title and zero, some, or all supported 1 to 10 category scores
- validates each supplied category independently and rejects unknown category keys
- published category aggregates continue to use each category's own qualifying ratings and visibility threshold

`creator-verification`:

- requires a known `existing_show_id`
- requires creator/network, role, requested factual updates, and a verification method
- official-domain email requires a valid contact email
- website, social-account, and press-kit methods require the corresponding official URL
- `other` requires an evidence description plus either a URL or contact email
- stores v2 method evidence in `payload.verificationEvidence` and retains source links in `provenance_json`
- treats domain matching and official-source evidence as maintainer signals, never automatic approval

## Moderation Rules

- Keep archive editorial stance separate from community and creator input.
- Do not publish raw listener or creator submissions automatically.
- Treat creator verification as factual metadata review, not editorial control.
- Preserve provenance links for accepted factual changes sourced from creators or official channels.

## Community Rating Rules

- Keep community rating clearly separate from Archive Rating.
- Do not imply creator endorsement through creator verification.
- Community rating writes default to disabled in production; a read-only launch is intentional and supported.
- Community rating writes use a server-issued HTTP-only voter cookie for one active vote per show per device.
- Enabling writes in production requires `COMMUNITY_TURNSTILE_ENABLED`, both Turnstile keys, and an explicit voter-hash secret.
- Keep `COMMUNITY_VOTER_HASH_SECRET` stable between deploys so existing voter cookies keep resolving to the same hashed profile.
- Public averages stay hidden until `COMMUNITY_MIN_PUBLIC_RATINGS` verified votes exist for a show. The default threshold is `3`.
- Rating abuse signals use salted IP and user-agent hashes and should be pruned with `COMMUNITY_ABUSE_RETENTION_DAYS`, defaulting to `30`.

## Documentation Maintenance

Active repo-wide docs:

- `README.md`
- `AGENTS.md`
- `docs/PRODUCT.md`
- `docs/CURRENT_STATE.md`
- `docs/ROADMAP.md`
- `docs/ARCHITECTURE.md`
- `docs/OPERATIONS.md`
- `docs/IMPORTER.md`
- `docs/SEO.md`
- `docs/TAG_TAXONOMY.md`
- `docs/FINAL_PRODUCT.md`
- `data/schema.md`
- `backend/README.md`

Supporting records:

- `MEMORY.md`: stable long-term repo facts worth preserving across tasks
- `TODO.md`: small discovered follow-ups that are not full roadmap items
- `docs/qa/`: dated QA reports
- `docs/research/feedback/`: design and research feedback snapshots
- `docs/archive/`: retired planning and historical material

Documentation rules:

- keep active docs current and concise
- prefer updating an existing source-of-truth doc over creating a new planning file
- use exact counts and exact dates when recording current project state
- move retired one-off plans and historical snapshots into `docs/archive/`
- keep archival datasets under `docs/archive/data/` and concept art under `docs/research/concepts/` when they are no longer active inputs
- keep dated QA as reports, not as evergreen guidance

## Current QA Record

The current dated QA records have different scopes:

- `docs/qa/2026-09-17-post-campaign-cleanup-review.md` records the 2026-09-17 catalog, graph, generated-output, and validation closeout as a dated snapshot.
- `docs/qa/creator-data-audit-2026-09-08.md` records an earlier creator/entity source audit and its local validation boundaries.
- `docs/qa/internal-linking-audit-2026-09-08.md` records an earlier generated-route and relationship audit.
- `docs/qa/2026-09-07-legal-review.md` records the latest legal-readiness and deployment-parity review.
- `docs/qa/2026-09-05-release-1.1-creators.md` records the Creators release validation snapshot.
- `docs/qa/2026-08-20-1.0-todo-evidence.md` is a historical 1.0 TODO/evidence record; it does not replace the current generated catalog status.
- `docs/qa/2026-07-28-launch-readiness-audit.md` is a historical launch-readiness audit; its **Not ready** verdict and July evidence are retained for context, not as the current catalog snapshot.
- `docs/qa/2026-07-14-show-importer-review-and-publish.md` records importer operation and automated coverage.
- `docs/qa/2026-06-07-mobile-qa.md` is the latest dedicated manual mobile pass.

Do not treat focused local checks in a documentation pass as a replacement for
the open production, external-service, recovery, and browser gates. Add a newer
dated report instead of overwriting an existing QA record.

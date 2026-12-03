# Operation Launch progress

**Started:** 2026-12-03

**Current status:** NO-GO; stopped at production authorization gate. Production remains read-only.

**Verified release baseline:** `0f40f8020dc3c97a2cd3161140ff42d6a86a4d24`.

**Authoritative isolated worktree:** `/tmp/echo-archives-operation-launch-release`, branch `codex/operation-launch-readiness-20261203`.

## Milestones completed

### Phase I — release source

- Independently queried GitHub: PR #11 merged at `2de048f5d382a2f566fe927e645f578f6d678b29`, PR #12 merged at `0f40f8020dc3c97a2cd3161140ff42d6a86a4d24`; no open PRs at the time of check.
- Hosted release verification runs for the integration and final handoff succeeded.
- Left the dirty canonical checkout at `4656c17` untouched. Created a clean detached worktree at the exact remote release SHA. Installed exact backend lock dependencies there; full local verification passed on baseline.

### Phase II — infrastructure

- Read-only inspection found active production/staging services and Caddy, loopback app ports, protected production env file, separate DB paths, enabled local/offsite backup timers, and a public health response of HTTP 200.
- Production pointer was `092faa6...`; current stage pointer was `b65d606...`; neither was `0f40...`.
- Host root filesystem was 82% used against an 80% monitor ceiling, making the local monitor red. Did not clean files, change thresholds, restart services, or use `sudo`.
- Confirmed 760 production shows vs 752 source/staging; eight production-only records. Source review confirmed active production mutable catalogue overlay carry-forward but no host promotion was run.
- Found current staging service runs under the same Unix account as production, lacks production-path and network isolation, and has no public Caddy route. Candidate deployment was not attempted there.

### Phases III–V — isolated stage, migrations, backup

- Built an ephemeral local production-like instance from `0f40...`; separate temporary SQLite/import staging, no external integrations or analytics/cleanup workers, synthetic credentials only. Actual app listeners were 13111/14111 because the host's old stage uses 3011; configured private `SITE_URL` stayed on logical port 3011.
- Startup, detailed health, static/generated routes, 272 staging-smoke checks, feeds, OPML, API/OpenAPI, embeds, MCP protocol/tools, and synthetic maintainer auth passed. Clean SIGINT/restart and repeated smoke/health passed. This does not verify external staging.
- Migration unit suite passed 6/6. Synthetic backfill/failure/retry exercises passed with integrity and foreign-key checks; metrics and limitations are in [MIGRATION-REHEARSAL.md](./MIGRATION-REHEARSAL.md). The production DB marker scan was read-only; the destructive June voting-reset marker was already present.
- Actual production backup/inventory was not altered. The protected Restic inventory/helper could not be inspected with the current account, so the host/offsite restore gate remains open.
- Exercised the repo backup tool on disposable local synthetic DB data, restored it to a new temp path, checked integrity/foreign keys, and started the app against the restore; health/API/homepage returned 200. No production backup was restored.

### Phases VI–VIII — privacy, security, acceptance

- Reviewed retention and analytics code/docs. Production override values were not visible. Historical Library signals remain in lifetime Popular; owner decision is documented without changing data/ranking.
- Reviewed auth/session, API/MCP, embed, importer-fetch, rate-limit, CORS/CSP, and dependency posture. `npm audit` and production dependency audit reported 0 vulnerabilities. Current security suite rerun passed 56/56; fetch-safety passed 10/10.
- Re-ran full `npm run verify` after source hardening: exit 0. Tools 266/267 passed with one skip; backend 730/731 passed with one skip; required browser smoke exited 0. Skips are explained in [ACCEPTANCE-TESTS.md](./ACCEPTANCE-TESTS.md).
- Repeated Atlas' local 500-request/32-concurrency mixed load and show-detail measurement. All 500 responses were 200, but cold first-visit show p95/max were 3.52/3.91 seconds; recorded as a production capacity/UX limitation, not an SLO.

### Phases IX–XI — deploy preparation and gate

- Prepared [DEPLOYMENT-RUNBOOK.md](./DEPLOYMENT-RUNBOOK.md), issue register, and final report. The existing one-command `./deploy/echo deploy <sha>` auto-promotes, so the manual stage/smoke/promote path is required only after the external staging and owner-authorization gates close.
- Added source-only branch changes: GitHub Actions checkout/setup-node v4 → v5; staging service `ProtectProc=ptraceable` and direct production DB/backup/runtime/env path fences; regression assertions. Local targeted test and `systemd-analyze verify` passed. These changes do not create a dedicated staging account or network isolation and were not applied to the host.
- Submitted PR #13 from `codex/operation-launch-readiness-20261203`. Its first PR-triggered hosted verification passed, while the separate push-triggered run hit a 30-second waiter timeout in maintainer import smoke. Review showed the test registered its response waiter after clicking the candidate row. Moved the waiter before the click; focused smoke passed 3/3 and full local verify passed again. A subsequent push run exposed a second timing-sensitive test: maintainer-auth throttling used a 150 ms window, which elapsed before the third sequential HTTP request. The application returned 401 as designed; the local security suite passed 56/56. The fixture now uses a 10-second window and waits 10.1 seconds to verify expiry. Updated PR head is awaiting fresh hosted verification. The source branch remains uninstalled on host; production deployment remains forbidden without explicit later approval.

## Open blockers

See [ISSUE-REGISTER.md](./ISSUE-REGISTER.md). The primary unresolved gates are the red disk monitor, staging identity/network isolation, a demonstrated host/offsite restore, redacted confirmation of protected production configuration, the data-owner Library/analytics decisions, and explicit deployment approval.

## Safety and cleanup

- No production services, DB, environment values, retention settings, timers, Caddy, DNS, firewall, analytics, community data, or catalogue were changed.
- No production or personal record content was copied into staging. Only aggregate counts and migration IDs were inspected.
- Synthetic database, backup, restored database, generated local runtime, and the disposable staging server are confined to `/tmp/echo-launch-local-staging.H0RjbZ` and are removed after the final local checks.
- The canonical dirty checkout and all other worktrees were left unchanged.

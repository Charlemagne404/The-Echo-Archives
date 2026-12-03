# Operation Launch deployment runbook

**Status:** Prepared, not executed. This document does not authorize production deployment.

## Current gate

**NO-GO.** The root filesystem monitor is red at 82% versus an 80% limit; actual host staging is not isolated; the candidate has not been staged on the host; the current stage catalogue is not the production catalogue; production configuration values are not all confirmed; and an actual host/offsite restore is not demonstrated. Resolve the [issue register](./ISSUE-REGISTER.md) and obtain explicit owner approval before any promotion.

The verified application source baseline is `0f40f8020dc3c97a2cd3161140ff42d6a86a4d24`. Operation Launch has a separate source-only branch with CI runtime and staging service hardening. After PR review/merge, use the exact resulting approved GitHub `main` SHA, re-run clean-source verification, and record that SHA here before staging. Do not deploy the dirty canonical checkout or a local/uncommitted branch.

## Preconditions

An authorized release operator must verify:

1. `git status --porcelain --untracked-files=all` is empty in a fresh checkout of the exact approved SHA; hosted `Verify` is green for that SHA.
2. The host monitor is green, disk headroom meets its configured threshold, and the host has enough space for release, runtime overlay, preflight, DB backup, and temporary build artifacts.
3. Candidate-specific production configuration has passed the redacted preflight under authorized privilege. Review effective retention, analytics, rating/Turnstile, maintainer, and external integration settings without displaying secrets.
4. Staging uses a separate identity and storage, cannot read production DB/secrets/backups or hit production write endpoints, has no production analytics, notifications, import automation, or cleanup, and the unit fences have been installed and independently tested. Current stage does not meet this gate.
5. A fresh, uniquely named, mode-0600 verified production backup exists and an authorized restore drill has demonstrated the offsite/local recovery path.
6. Candidate migration marker requirements and expected DB growth are understood; production's current catalogue overlay backup/preservation is protected.
7. `./deploy/echo status` and health checks identify the expected current production/staging SHAs and both services are healthy.
8. The data owner has resolved the Library-derived popularity and analytics/retention decisions identified in [PRIVACY-AND-CONFIGURATION.md](./PRIVACY-AND-CONFIGURATION.md).

## Stage and smoke the exact candidate

Run the manual path from a clean repository containing the approved commit, as the deployment account. Do **not** use the `deploy` fast path: with no argument it fetches `origin/main`, and even with an SHA it builds, tests, stages, smoke-tests, then auto-promotes. The `deploy` command crosses the production gate in one invocation.

```bash
git checkout --detach <approved-40-character-sha>
test -z "$(git status --porcelain --untracked-files=all)"
./deploy/echo status
./deploy/echo staging <approved-40-character-sha>
./deploy/echo smoke http://127.0.0.1:3011
```

If the operator uses a local SSH tunnel, bind the local side to loopback and point the smoke command at that exact forwarded URL. Confirm `/api/health` identifies staging. Verify the release metadata matches the requested SHA, migrations complete, the runtime overlay remains staging-specific, and all expected routes pass. Compare staging catalog counts to the staging artifact; do not copy production data into staging. Stop on any unknown release pointer, health mismatch, service restart loop, environment-validation failure, unexpected write, or production reachability.

Review systemd journal logs without printing environment values or personal data. Confirm automated jobs remain disabled and synthetic submissions/ratings are isolated to the staging database. The candidate must complete all GO prerequisites before promotion is even considered.

## Production backup and promotion gate

Immediately before promotion, create and validate a uniquely named online SQLite backup as described in [BACKUP-AND-RESTORE.md](./BACKUP-AND-RESTORE.md). Recheck disk and monitor state. Capture current production/staging SHA, health, catalogue counts, DB integrity, and migration markers. Confirm the deployment artifact carries the active production mutable runtime overlay forward; do not deploy the 752-show build snapshot as live catalogue.

Promotion is an explicit production mutation and requires a separate explicit authorization after the operator presents this exact commit, backup/restore evidence, expected migration effects, and rollback plan. Only then may the authorized operator run the repository's manual promotion command:

```bash
./deploy/echo promote
```

The release workflow verifies the tested staging artifact, takes its production promotion backup, switches production/runtime pointers, restarts only the Echo production service, and checks its own readiness window. It does not update Caddy. Keep the current status page and logs open. If readiness does not confirm the exact intended SHA, stop and execute the application rollback below. Do not “fix” health by reloading Caddy or editing the DB.

## Post-promotion checks

As soon as an authorized promotion succeeds, confirm:

- `./deploy/echo status`, production detailed loopback health `127.0.0.1:4010`, and public health `https://echoarchives.net/api/health` show the expected release/environment.
- Homepage, browse/search/filter, representative show/creator/collection, public API/OpenAPI, RSS, OPML, embeds, MCP, community config, maintainer sign-in, and mobile layouts work.
- Production counts include the eight pre-existing production-only shows and all 54 collections; no catalogue/community rows were lost or unexpectedly rewritten.
- Migration markers and schema match the rehearsed result; `integrity_check=ok`, foreign-key violations 0; systemd is stable without new restarts.
- Disk, memory, logs, backup freshness, monitor, importer/notification state, and error rates remain within accepted limits.

Record exact timestamps and any deviations. Do not broaden source verification into a data cleanup or retention run.

## Application rollback

The actual checked-in command is a release pointer rollback, not a database restore:

```bash
./deploy/echo status
./deploy/echo rollback [<known-good-40-character-release-sha>]
./deploy/echo status
```

The script switches the application and production runtime pointers to a verified retained release, restarts the production service, and checks readiness. It preserves current mutable production files. If the selected release fails, it attempts to restore the prior pointer and verify it. Caddy is unchanged.

The importer retention/index migrations are forward-only; code rollback does not remove schema, undo migration markers, or restore deleted rows. The migration in this candidate does not intentionally delete source rows. If the DB is corrupt or incompatible, stop and preserve DB/WAL/SHM evidence. A database restore requires a separate approved maintenance action using an exact verified backup, reviewed ownership/mode, integrity/schema/count checks, and service recovery. Never combine database restore with routine code rollback.

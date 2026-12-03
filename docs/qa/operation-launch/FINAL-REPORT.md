# Operation Launch final report

**Date:** 2026-12-03

**Recommendation:** **NO-GO — do not deploy.**

**Production status:** Untouched; no candidate deployment, migration, backup, restart, environment change, retention action, timer change, catalogue replacement, or external infrastructure change occurred.

## Release and verification

The independently confirmed GitHub release baseline was `0f40f8020dc3c97a2cd3161140ff42d6a86a4d24`. PR #11 and #12 were merged; both final hosted verification runs succeeded. A clean detached worktree at this exact SHA was used instead of the dirty canonical checkout. Full local `npm run verify` passed on the release and again after the Operation Launch source hardening edits. The latest local verification reported 266/267 tool tests passing (one skipped), 730/731 backend tests passing (one skipped), deterministic output for 2,501 generated files, and required Chromium browser smoke success. The separate current security suite passed 56/56; `npm audit` and `npm audit --omit=dev` reported zero vulnerabilities. The two skips are described in [ACCEPTANCE-TESTS.md](./ACCEPTANCE-TESTS.md).

The Operation Launch branch is based on the verified release and changes only the GitHub Actions runtime versions, staging unit hardening, tests, and these QA reports. Its systemd unit passed `systemd-analyze verify`; local full verification passed. The first push-triggered hosted run exposed a response-waiter race in the maintainer-import browser test; the waiter ordering was fixed, the focused test passed 3/3, and full local verification passed again. A later full run exposed a separate timing-sensitive maintainer-auth test using a 150 ms rate-limit window; the local security suite passed 56/56, and the test window has been widened to 10 seconds with an explicit expiry wait. The latest corrected PR head still requires hosted verification. No source changes are installed on the host. Record the PR merge SHA before selecting any production release target.

## Gate summary

| Area | Finding | Gate |
| --- | --- | --- |
| Git release | Exact baseline `0f40...` independently verified; clean isolated source used | **Pass for baseline; final post-PR SHA pending** |
| Build | Reproducible, generated output deterministic, catalog integrity has 0 errors | **Pass** |
| Automated/browser tests | Full local verification exit 0; visible skips; required Chromium suite passes | **Pass with disclosed skips** |
| Staging | Only disposable local production-like environment verified; actual stage shares production account and lacks network isolation; exact candidate not staged on host | **Fail** |
| Database | Migration tests 6/6 and synthetic interruption/retry/integrity rehearsal passed; production is intentionally not migrated | **Conditional; isolated host rehearsal still required** |
| Backup/restore | Actual synthetic backup-copy-restore-app-startup passed; host local backup is recent and monitor-validated; remote inventory/restore not demonstrated | **Fail** |
| Security | Source controls, dependency audit and security tests passed; stage isolation and protected effective settings remain unresolved | **Fail for launch** |
| Privacy | 90-day importer-copy and 180-day listener-intake rules are documented; effective env values unknown; historical Library ranking decision open | **Fail** |
| Deployment | Exact release workflow reviewed; runbook prepared; host stage path not exercised | **Prepared, not validated on host** |
| Rollback | Code-pointer rollback and forward-only DB boundary reviewed and covered by repository tests; no host rollback executed | **Prepared, not operationally demonstrated** |
| Monitoring | Services/timers active, but disk monitor fails at 82% against 80% ceiling | **Fail** |

## Verified facts

- Host runs Ubuntu 24.04.5, Node 22.23.4, npm 10.9.9 on 6 vCPU and 15 GiB RAM. Root filesystem is 82% used, above the configured 80% monitor maximum.
- Production health returned HTTP 200. Production and staging were on different old release SHAs and neither ran `0f40...`.
- Production public catalogue was 760 shows / 54 collections; source and current stage were 752 / 54. Eight shows were production-only. The deploy code carries the active production mutable catalogue overlay forward, but the control was not exercised on host.
- Production DB was only queried read-only for migration IDs and aggregate counts. The historical destructive voting-reset marker already existed; the two importer-retention migration markers did not.
- A synthetic local DB migration/restore rehearsal passed. It did not copy production personal data.
- The candidate's local APIs, feeds, OPML, embeds, MCP, maintainer auth, smoke suite, restored-database startup, and health endpoints passed.
- 32-concurrent local load returned 500/500 HTTP 200; cold first-show p95 was about 3.52 seconds and maximum about 3.91 seconds. This is local evidence only.

## Assumptions and outstanding decisions

- Production env values and live analytics/retention aggregates are not known here. Existing service preflight success is not a substitute for reviewing effective values.
- No owner choice exists for whether historical Library-derived aggregates continue influencing lifetime Popular. The recommended choice is to preserve existing aggregate history for this release, keep new Library emissions disabled, and only change ranking under a versioned reviewed decision.
- Host-side staging must be rebuilt or isolated before it is trustworthy. Source-level path fences improve it but do not prevent same-host loopback requests or establish a distinct service identity.
- Offsite backup success marker does not prove a restorable snapshot. The actual remote repository and restore helper require an authorized privileged operator.

## Deployment blockers

1. Red disk monitor (82% vs 80% threshold).
2. No verified identity and network boundary for host staging; candidate not staged there.
3. No demonstrated host/offsite restore from a selected backup.
4. Protected production config and effective retention/analytics flags not confirmed.
5. Unresolved data-owner analytics/Library ranking decision.
6. Candidate migration has not been measured on the isolated target host/catalogue; production carry-forward not exercised.
7. Explicit deployment authorization has not been provided.

## Exact procedure and rollback

Once all gates close and the owner explicitly approves a specific SHA, follow [DEPLOYMENT-RUNBOOK.md](./DEPLOYMENT-RUNBOOK.md). Use the manual stage-only command `./deploy/echo staging <approved-sha>` and smoke the private local port. Do not run `./deploy/echo deploy`: it auto-promotes after staging. Promotion is a separate explicit authorization and only then may `./deploy/echo promote` run. The code rollback is `./deploy/echo rollback [<known-good-sha>]`; it switches release/runtime pointers and verifies health but does not reverse database schema or restore SQLite. A database restore remains a separate approved incident action.

## Recommendation

**NO-GO. Stop here.** Complete the critical items in [ISSUE-REGISTER.md](./ISSUE-REGISTER.md), rerun candidate staging and backup/restore verification in an isolated host environment, confirm effective protected settings and data-owner decisions, update the exact release SHA, then request explicit authorization. This report does not authorize or perform a production deployment.

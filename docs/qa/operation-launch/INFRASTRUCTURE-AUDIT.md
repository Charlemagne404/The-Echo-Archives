# Operation Launch infrastructure audit

**Date:** 2026-12-03

**Read-only production scope:** host/service inspection, public GET requests, and aggregate-only SQLite reads. No production service, database, timer, environment file, retention policy, network configuration, or catalogue was changed.

## Release source

GitHub `main` was independently confirmed at `0f40f8020dc3c97a2cd3161140ff42d6a86a4d24`. PR #11 merged at `2de048f5d382a2f566fe927e645f578f6d678b29`; PR #12 merged at the current `main`. There were no open PRs at the time of this check. Hosted verification runs 306 and 309, including the final `main` run 47017750931, succeeded.

The canonical checkout `/home/charlie/echo-archives` was dirty on `main` at `4656c17f8af5c018b36124af4d4d497db5215eac`, behind 18 commits, with 155 modified tracked files and 55 untracked paths. It was not cleaned, reset, or used as a deployment source. A clean detached worktree at the exact `0f40...` remote commit was used for local release verification. It passed `npm run verify` and remained clean at that point. The separate Operation Launch branch is based on this release; see [PROGRESS.md](./PROGRESS.md) for its source-only hardening changes.

## Host and capacity

| Area | Observed state |
| --- | --- |
| OS / kernel | Ubuntu 24.04.5; Linux 7.0.0-44 |
| Runtime | Node 22.23.4; npm 10.9.9 |
| CPU / memory | 6 vCPU; 15 GiB RAM; about 8.8–9.1 GiB available at inspection |
| Swap | 8 GiB configured; about 4.8 GiB in use |
| Root filesystem | 468 GiB ext4; 82% used, about 81 GiB free; 10% inode use |
| Echo paths | `/srv/echo-archives/releases` about 22 GiB; runtime about 19 GiB; preflight about 4.4 GiB; `/var/lib/echo-archives` about 129 MiB |

The five-minute monitor currently fails because root filesystem use is 82%, above its configured 80% ceiling. This is a hard launch blocker even though free space remains. No files were removed and no threshold was raised. An owner should identify and authorize any storage cleanup, then restore a green monitor result.

## Services and routing

Production `echo-archives.service`, `echo-archives-staging.service`, and Caddy were active at inspection. The production app listens on loopback `127.0.0.1:3010` with detailed health on `:4010`; staging listens on `:3011` with health on `:4011`. Local backup, discovery, and monitor timers were enabled. The offsite timer was enabled and its one-shot backup service most recently exited successfully. No public staging Caddy route exists. Public `https://echoarchives.net/api/health` returned HTTP 200.

The active production release pointer was `releases/092faa604982ffd229fe0686157c4d275818e303e`; staging pointed to `releases/b65d6060deafb76cc72b6de87a55df9a3737166f`. Neither was the verified release `0f40...`, and that candidate was not deployed to the host. A source review confirmed that promotion carries the active production mutable catalogue overlay into a new production runtime. This is the intended protection for production-only catalogue rows; it was not exercised on the host during this operation.

Production public data reported 760 shows and 54 collections; staging reported 752 shows and 54 collections. Eight records existed only in production; none existed only in staging. The candidate source catalogue contains 752 shows. Do not copy the candidate build output over production data to reconcile these counts. The release overlay mechanism must be preserved and validated in the eventual staging rehearsal.

The service units use loopback listeners and systemd hardening. The observed staging unit nevertheless ran under the same `echo-archives` Unix account as production, had no production-path `InaccessiblePaths`, no separate network namespace, and no IP allow/deny rules. The Operation Launch branch adds direct filesystem and process-visibility fences, but those changes are not installed on the host, do not create a dedicated staging identity, and do not prevent loopback calls to the production listener. External staging isolation therefore remains unproven.

## Configuration and observability

The staging environment passed `deploy/validate-env.js staging`; its database path was separate and its analytics, importer workers, notifications, and Turnstile integrations were disabled. No secret values were printed. Production environment file metadata was root-owned mode `0600`, modified 2026-11-15. Its contents were not readable by the operator account and were not reported. The active production service's `ExecStartPre` validation and config checks had last exited successfully, but that does not verify candidate-specific overrides. Do not infer the effective production analytics or retention values from repository defaults.

Both app processes were healthy at audit time, with zero restarts observed in the inspected service state. Caddy was active and public HTTPS worked; this operation did not validate Cloudflare configuration, DNS ownership, firewall policy, TLS renewal, or a full host reboot cycle. Proxy and CDN security settings remain owner/infrastructure checks.

## Launch assessment

**NO-GO.** The current monitor threshold is failing; staging isolation is not demonstrated; the verified release is not staged; effective protected production settings are not independently confirmed; and a restorable host/offsite backup has not been demonstrated. See [ISSUE-REGISTER.md](./ISSUE-REGISTER.md) and [DEPLOYMENT-RUNBOOK.md](./DEPLOYMENT-RUNBOOK.md).

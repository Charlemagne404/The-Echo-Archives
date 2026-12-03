# Production Monitoring Plan

## Better Stack external checks

Better Stack is the selected external provider. The account-side checklist,
credential handling, exact monitor settings, and prepared backup-heartbeat
drop-in are documented in `deploy/BETTER_STACK_SETUP.md`.

Keep Better Stack's normal multi-location coverage enabled (`us`, `eu`, `as`,
and `au`). Its documented default checks from at least four locations and
requires a multi-location failure quorum before opening an incident.

| Check | Interval | Success condition |
| --- | ---: | --- |
| API health | 1 minute | `GET https://echoarchives.net/api/health` returns 2xx and contains `"ok":true` and `"status":"ok"` |
| Homepage identity | 5 minutes | `GET https://echoarchives.net/` returns 200 and contains `The Echo Archives` |

Route outage and automatic recovery notifications to
`alerts@echoarchives.net`, with Better Stack mobile push enabled for the actual
on-call owner where the account and device support it. Use 60-second
confirmation/recovery periods for API health and 300-second periods for the
homepage to avoid single-sample alerts.

The root-owned local monitor continues to enforce deeper checks through the
loopback-only detailed health listener when the host monitor unit is installed:
catalog counts, expected production feature flags, SQLite durability, redirect
behavior, and TLS lifetime. Better Stack is the independent observer for public
API and homepage availability.

## Host checks

Add local alerts for:

- `echo-archives.service` not active or restart count increasing;
- `caddy.service` not active;
- backup or discovery timer not enabled/active;
- newest verified local backup older than 30 hours;
- newest encrypted off-host snapshot older than 30 hours;
- root filesystem above 75% (advisory warning), above 80% (monitor check
  failure), inode use above 80%, or less than 10 GiB free;
- memory pressure, sustained swap growth, or load above the six-core host's normal range;
- certificate renewal errors;
- any failed required Echo/Caddy systemd unit (the monitor's own oneshot and the intentionally disabled off-site service are excluded);
- pending reboot older than seven days.

Netdata may carry host metrics, but its dashboard should remain firewall-restricted. Add an explicit HTTP check for the Echo health endpoint; the current Netdata alarm set has no Echo-specific check.

Credential-neutral local preparation is checked in as:

- `deploy/check-echo-archives-production.sh`;
- `deploy/echo-archives-local-monitor.service`;
- `deploy/echo-archives-local-monitor.timer`.

The monitor and off-site orchestration scripts are host tooling, not release
entrypoints. Bootstrap installs reviewed copies into
`/usr/local/lib/echo-archives`; the units execute those copies through
`/bin/bash`. They retain an explicit `APP_RELEASE_ROOT` for the
version-coupled database/recovery helper scripts they invoke, while a monitor
orchestration update does not require an application redeploy.

Better Stack-specific repository preparation is checked in as:

- `deploy/BETTER_STACK_SETUP.md`;
- `deploy/better-stack-account.env.example`;
- `deploy/better-stack-heartbeat.env.example`;
- `deploy/notify-better-stack-heartbeat.js`;
- `deploy/echo-archives-offsite-backup-heartbeat.conf`.

The check validates an explicit set of required systemd units, local and public health semantics, apex identity, the `www` redirect, public TLS lifetime, local backup freshness/integrity, and disk thresholds. Its required-unit set excludes the monitor's own previous failure and a deliberately disabled off-site service, while failed backup or discovery units remain visible. If `echo-archives-offsite-backup.timer` is enabled, the off-site service and its success-marker freshness become required; when the timer is disabled, off-site freshness is intentionally skipped. A successful inactive oneshot is not a failed unit. It warns about a pending reboot.

The root-filesystem disk warning is advisory above 75%; the one-shot monitor
continues normally until usage exceeds 80% or free space falls below 10 GiB.
The monitor reports failure at those limits but does not stop or restart the
production service.

`deploy/final-production-launch-maintenance.sh` currently pins several input hashes that do not match this checkout, so its preflight fails closed until those pins receive a separate review. Its unit-installation path enables and verifies the local-monitor timer; it installs the off-site units without enabling that timer and preserves its existing state only when the Pi Restic configuration is present. It does not run or verify an off-site backup. Local journald checks are useful evidence but do not replace an external observer or alert delivery.

## Backup-freshness signal

The signal must be emitted only after both of these succeed:

1. the local online SQLite backup passes `integrity_check`;
2. the encrypted remote snapshot completes and is visible in the remote repository.

Create the Better Stack heartbeat with a 24-hour period and six-hour grace.
Install its URL only in `/etc/echo-archives/better-stack.env`, owned by root
with mode `0600`. Never put Better Stack API tokens or heartbeat URLs in the
repository, process arguments, public health response, or routine logs.

The prepared drop-in sends:

- success from `ExecStartPost`, which can run only after the existing backup
  script has completed backup freshness/integrity verification, encrypted
  upload, snapshot visibility, `restic check`, selected-file restore
  verification, optional explicitly enabled retention, and success-marker
  publication;
- explicit failure from `ExecStopPost` via Better Stack's documented `/fail`
  endpoint whenever systemd exposes a non-successful `SERVICE_RESULT`.

Do not install or enable the drop-in until its secret environment file exists,
the account resources are configured, and a maintenance window is approved.

## Logging and retention

- Keep maintenance logs root-readable under `/var/log/echo-archives/`.
- Add bounded Caddy access logs only after deciding the privacy and retention policy.
- Cap journald disk use and retain enough history for incident review.
- Do not log cookies, authorization headers, Turnstile tokens, passphrases, or submitted private content.

## Launch acceptance

Before declaring launch-ready:

1. Trigger and receive a test failure alert.
2. Trigger and receive its recovery notification.
3. Confirm backup-freshness becomes stale when the heartbeat is withheld.
4. Confirm the remote restore drill succeeds.
5. Record the alert recipients, escalation path, and provider ownership in the private operations record.

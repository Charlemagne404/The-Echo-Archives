# Operation Ironclad — Remediation Engineering Plan

**Prepared:** 2026-11-29 02:07 UTC (03:07 CET)  
**Mode:** Read-only investigation; no host, service, package, firewall, backup, database, swap, or project changes were made.  
**Source audit:** [2026-11-29-operation-ironclad-host-audit.md](2026-11-29-operation-ironclad-host-audit.md)

## Executive summary

The machine is **not ready to call resilient**. The immediate issues are a potentially overexposed Jarvis listener, an unproven offsite recovery path, severe historical memory pressure with almost all configured swap in use, overdue security/runtime updates, and unresolved live firewall/service state. These conclusions do not depend on the excluded drive or on Midas; Midas was not investigated for this plan.

The five actions to take first, in order:

1. **Verify and narrow Jarvis ingress.** Its configuration binds `0.0.0.0:8081`, while Caddy already proxies the intended public API/WebSocket routes to loopback. After a host-side listener check, change Jarvis to `127.0.0.1`, restart only `cordyceps.service` in an approved window, and confirm Caddy still serves the public routes. Do not remove firewall rules until their exact purpose is established.
2. **Re-establish a safe Echo offsite recovery point.** The local daily backup was historically healthy, but the offsite success marker is from 2026-08-31 and the timer is disabled. Review and correct the installed workflow so `restic check` completes before any `forget --prune`; confirm Pi independence and credential escrow; then run a controlled, human-observed recovery job before enabling its timer.
3. **Get a host-side resource breakdown and contain development concurrency.** At this snapshot, `user@1000.service` accounts for 10.45 GB (9.73 GiB) memory, peaked at 13.03 GiB, has 5.65 GiB swap charged and 1,670 tasks. Swap overall is 98.9% used. Current process attribution is unavailable here. Do not impose a hard memory cap until the processes, working set, and production headroom are measured.
4. **Review security updates and the reboot in a maintenance window.** Cached metadata showed 70 upgrades, including a Chrome release with a critical security fix and a Node.js 22 LTS security release, plus an installed newer kernel and reboot-required marker. Refresh metadata and simulate first. Hold MongoDB packages until the Jammy-on-Noble repository/support mismatch is resolved.
5. **Reconcile public listeners, UFW, and Tailscale before changing rules.** Root-side UFW/nftables/Tailscale state was unavailable. In particular, do not blindly open or remove 8080, 25565, 3478/udp, or 41641/udp. Jarvis should be reachable through Caddy; RoadReach should remain loopback; Netdata should be local or explicitly tailnet-only.

No cleanup candidate is confirmed safe today. A prior low-priority inventory measured about **11.97 GB** across cache candidates before use/offline checks; this is only a theoretical ceiling. Preserve application data, release/rollback assets, backups, and all user archives.

## 1. Scope, evidence and limitations

### Evidence basis

- The preceding host audit is the baseline for broad hardware, storage, backup, Echo isolation, systemd, and project findings. It is linked above and should be read alongside this plan.
- This plan adds a fresh unprivileged snapshot at about 03:07 CET and read-only inspection of the requested service configurations, Caddy route, SSH unit files, package metadata/simulation, and available firewall configuration metadata.
- The requested **latest Group 3 network audit output** and **latest final-check output** were not found in `docs/qa/operations/` or the accessible top-level `/tmp` artifacts. They are therefore not treated as evidence. The new observations below are not substitutes for those missing outputs.
- The audit shell is namespaced. System and user systemd buses, host netlink/listener visibility, protected UFW rules, Tailscale daemon state, and some root-owned files are inaccessible. An empty result from a filtered `ss` query in this sandbox is **not** evidence that a host port is closed.
- The system service bus is inaccessible, so active/enabled state, live firewall rules, and host-side health endpoints remain unknown where explicitly stated. No broad kernel journal scan was run for this plan.
- Midas and the excluded drive are outside scope and have not been investigated here. No attribution of the current user cgroup footprint to Midas is made.

Evidence labels: **Observed** means current command/file/cgroup evidence; **Historical** means evidence recorded in the preceding audit; **Static** means configuration was inspected but runtime state was not proven; **Inference** means a conclusion supported by evidence but requiring confirmation; **Unknown** means this session could not establish the fact.

## 2. Updated findings and severity

| ID | Severity | Finding | State |
|---|---|---|---|
| R-01 | **P1** | Echo offsite recovery is stale/unproven; destructive retention runs before repository integrity check. | Historical + static; current remote state unknown |
| R-02 | **P1** | Jarvis is configured to bind all interfaces on 8081 despite Caddy’s loopback upstream. | Static, current bind/runtime listener not host-verified |
| R-03 | **P1** | User-session resource pressure is substantial; 5.65 GiB swap is charged to `user@1000.service`, and overall swap is 98.9% used. | Current cgroup/meminfo observed; workload attribution unknown |
| R-04 | **P1** | Cached update set contains time-sensitive Chrome and Node.js security releases. | Cached apt metadata + official vendor release notes; installed/runtime version needs refresh check |
| R-05 | **P2** | Firewall rules and Tailscale acceptance behavior cannot be reconciled with actual host listeners from this session. | Unknown; do not change rules until root-side snapshot |
| R-06 | **P2** | Root filesystem remains at 85%, 69 GiB available; cleanup candidates remain unverified. | Current `df` sample + historical detailed inventory |
| R-07 | **P2** | Netdata may listen on all interfaces by default; current authentication, live listener, and firewall path are not established. | Static default documentation + minimal local config |
| R-08 | **P2** | MongoDB 7 apt source targets Jammy while host is Noble; do not accept its candidate update without a compatibility/migration decision. | Static source and vendor support documentation |
| R-09 | **P2** | Daymark Caddy upstream points to 127.0.0.1:3005 but was unreachable in the sandbox; service enablement/state is unresolved. | Static configuration; sandbox health check inconclusive |
| R-10 | **P2** | SSH socket activation plausibly explains an absent `/run/sshd` while `ssh.service` is idle; effective SSH configuration and socket state are unverified. | Static units; runtime unknown |
| R-11 | **P2** | Monitoring fails at its 80% disk threshold and does not yet prove memory/offsite/alert delivery coverage. | Historical audit evidence; installed monitor is partly protected |
| R-12 | **P2** | The installed Netdata channel is Edge/nightly; this is a release-channel decision, not necessarily a repository error. | Static package/source metadata |
| R-13 | **P2** | The package backlog and reboot-required state need a controlled maintenance window. | Historical cached apt/kernel evidence; must refresh |
| R-14 | **P2** | Echo production and staging share the `echo-archives` identity; an isolation candidate is not installed. | Historical audit/static candidate; live identity needs root verification |
| R-15 | **P3** | Local cache cleanup could reclaim space after ownership/use checks. | Historical size snapshot; zero bytes confirmed reclaimable |
| R-16 | **Informational** | `cordyceps.service` and `roadreach.service` are intentionally enabled with restart policies; their small current cgroups do not explain the large user cgroup. | Static enable links + current cgroup metrics |
| R-17 | **Informational** | Netdata has 217 cgroup tasks (threads), 342 MiB current memory, and 59.5 MiB swap in this sample. | Current cgroup counters; task/process mapping unavailable |

### R-01 — Offsite backup is not a proven recovery path (P1)

**Evidence.** The Echo local daily timer was enabled and had successful journal records through 2026-11-28 03:25 CET. The last inspected local SQLite backup was 128,753,664 bytes, used SQLite’s online backup API, and passed integrity/foreign-key checks; historical verification found 760 podcast records. These checks were performed in the prior audit, not repeated in this plan. The backup lives under `/var/backups/echo-archives` on the host. The offsite timer exists but has no enable link; its last success marker was 2026-08-31 02:10:32Z, with no later service journal evidence. The intended remote is encrypted Restic over SFTP to `echo-backup-pi:/home/echo-backup/echo-archives-restic` through Tailscale. Pi reachability, current snapshots/repository health, physical independence, and separate recovery-credential escrow remain unknown. The Continental archive is on the same host and does not qualify as offsite.

The checked-in workflow at `deploy/echo-archives-offsite-backup.sh` executes `restic forget --prune` at approximately lines 354–362 and only then `restic check` at lines 364–365. It subsequently applies local 30-day retention with a seven-copy minimum. A repository failure discovered after pruning can leave fewer recovery points. The script also writes staging/marker files and executes the retention path; simply starting its service is not a read-only verification.

**Root cause established:** schedule disabled and verification/prune order is unsafe. **Not established:** whether the remote repository still contains usable snapshots or whether credentials are escrowed elsewhere.

### R-02 — Jarvis ingress is broader than required by the proxy design (P1)

**Evidence.** User unit `~/.config/systemd/user/cordyceps.service` runs from `/home/charlie/Jarvis/server`, loads its private `.env`, restarts always, and is enabled under the user default target. The `.env` metadata is mode 0600; allowlisted inspection found `HOST=0.0.0.0`, `PORT=8081`, a token-present flag, and `PUBLIC_WS_URL=wss://mpmc.ddns.net/ws/agent`. Secret values were not read. The application defaults to `0.0.0.0:8081`. Caddy’s `mpmc.ddns.net` site routes the API and WebSocket paths to `127.0.0.1:8081`. The application has bearer/scoped API authorization, device-token WebSocket authentication, and rate limits on its API routes, but the direct all-interface socket bypasses Caddy’s TLS/proxy boundary if reachable through host or Tailscale firewall rules.

**Recommended state:** bind Jarvis to `127.0.0.1`; retain the intended public Caddy routes. Do not remove any firewall rule until the live rule is matched to a documented consumer.

### R-03 — User-session memory/swap pressure needs attribution before limits (P1)

**Fresh observed snapshot (~03:07 CET):**

| Resource | Current evidence |
|---|---:|
| `user@1000.service` memory | 10,445,029,376 bytes = 10.45 GB / 9.73 GiB |
| `user@1000.service` memory peak | 13,992,292,352 bytes = 13.03 GiB |
| `user@1000.service` swap | 6,065,098,752 bytes = 6.06 GB / 5.65 GiB |
| `user@1000.service` tasks | 1,670 (`pids.current`; tasks/threads, not process count) |
| User cgroup limits | `memory.max`, `memory.high`, `memory.swap.max`, and `pids.max` read as `max` |
| User cgroup event counters | `high=20,822,196`, `max=1,240,222`, `oom=253`, `oom_kill=246`, `oom_group_kill=0` |
| Host memory | 16,274,968 KiB total; 8,469,444 KiB available in this sample |
| Host swap | 8,388,600 KiB total, 90,192 KiB free: approximately 98.9% used |
| Current memory PSI | averages read as 0.00 at this instant; this does not erase cumulative or historical events |

The two active 4 GiB swap files (`/swapfile`, `/swap.img`) account for configured swap. No change is proposed. The cgroup counters are cumulative and do not provide timestamps or identify a process. In this namespace, `cgroup.procs` PIDs mapped to zero and host `/proc`/systemd user-bus access was unavailable; therefore the requested full per-process/per-service breakdown cannot be truthfully completed from this session.

`cordyceps.service` cgroup: 15.2 MB current, 44.7 MB peak, 16.2 MB swap, 7 tasks. `roadreach.service`: 19.4 MB current, 32.0 MB peak, 11 tasks. These are small at the sample and do not account for the aggregate. Netdata: 358.7 MB current, 743.6 MB peak, 62.4 MB swap, 217 tasks. Its high task count is notable but is not by itself proof of a fault; threads are counted as tasks. Process-name mapping was unavailable.

The prior audit found the user session had been the dominant resource domain and recorded historical OOM activity, including desktop/development applications. This is not proof of the current process mix. The present report does **not** attribute current use or the OOM counter to Midas. The user-slice cgroup has no hard memory/swap/task cap in the visible counters; systemd-oomd policies in the prior audit included pressure-based killing. Current OOMD decisions and effective policies need root-side confirmation.

**Assessment.** Nearly full swap and 246 cumulative cgroup OOM-kill events indicate material past risk. Yet current available RAM and zero instantaneous PSI averages mean this snapshot alone does not establish active thrashing. Likely contributors to measure include browser/desktop processes, parallel builds, development tools, AI/model jobs, and user services. Do not set an arbitrary `MemoryMax`: it could cause earlier service failure or simply transfer OOM kills to a capped scope. First identify top per-unit RSS/swap, swap-in/out trend, pressure, and production peaks; then isolate development work in a separate user/systemd slice and cap concurrency. Set `MemoryHigh` before considering `MemoryMax`; reserve explicit headroom for host and production services.

### R-04 / R-13 — Security updates and reboot state (P1/P2)

Cached apt metadata showed 70 candidates and a read-only `apt-get -s upgrade` simulation with 70 upgrades, zero new packages, zero removals, and zero held packages. The set included Ubuntu Noble systemd/udev, SQLite, network, SSSD, snapd and other maintenance packages; Google Chrome; Node.js 22; MongoDB 7.0; Netdata Edge/nightly; Tailscale; and desktop packages. Cached metadata can be stale and must be refreshed before approval.

- **Chrome:** cached candidate moved from 156.0.8078.79 to 158.0.8127.88. Google’s 2026-11-23 desktop stable-channel notice identifies a critical security fix, including CVE-2026-134401. Confirm current installed/candidate versions before scheduling. [Google Chrome stable-channel update](https://chromereleases.googleblog.com/2026/11/stable-channel-update-for-desktop_01734282054.html)
- **Node.js:** cached candidate 22.23.5 is an LTS security release with multiple High-severity fixes, relevant to Node-hosted apps such as Jarvis and RoadReach. Confirm the running binary versions and package origin. [Node.js v22.23.5 release](https://nodejs.org/en/blog/release/v22.23.5/)
- **MongoDB:** `mongodb-org-7.0` source points at `jammy`, while this host is Ubuntu Noble. MongoDB 7.0’s Ubuntu guide lists Jammy/Focal support, not Noble; MongoDB 8.0 docs list Noble. Do not merely replace `jammy` with `noble`, or accept the MongoDB package candidate, without a supported version/upgrade/backup plan. [MongoDB 7.0 Ubuntu support](https://www.mongodb.com/docs/v7.0/tutorial/install-mongodb-on-ubuntu/), [MongoDB 8.0 Ubuntu support](https://www.mongodb.com/docs/v8.0/tutorial/install-mongodb-on-ubuntu/)
- **Netdata:** installed package metadata identifies Edge/nightly builds, with the official Edge and repoconfig source entries enabled. This is an intentional-looking channel configuration, not proven repository corruption. Netdata documents Edge as its nightly channel; stable is the more conservative production channel. Decide explicitly whether the owner wants Edge or stable. Channel changes require planned downtime and backup of config/data. [Netdata release channels](https://learn.netdata.cloud/docs/netdata-agent/installation/linux/switch-install-types-and-release-channels)
- **Tailscale:** candidate 1.104.7 vs 1.104.5 in cached metadata. Updating may restart/reapply netfilter rules and briefly interrupt tailnet access.
- **Kernel:** prior audit observed running `7.0.0-38-generic`, installed `7.0.0-44-generic`, and a reboot-required marker (mtime 2026-11-27). This plan did not re-query the marker. A reviewed update/reboot needs a maintenance window and independent backup confirmation.

### R-05 / R-07 — Network exposure and firewall reconciliation (P1/P2)

| Service/port | Static configuration/current evidence | Recommended intent and action |
|---|---|---|
| Jarvis, TCP 8081 | `cordyceps.service`, `.env` sets `0.0.0.0`; Caddy proxies to loopback. Host listener and UFW rules unavailable. | Bind loopback; public clients use Caddy TLS. No direct public or tailnet port rule unless a separate documented client requires it. |
| RoadReach, TCP 8788 | `roadreach.service` enabled, Node server; app defaults to `127.0.0.1`; no Caddy site found. App has no auth middleware found; `.env` contains an OpenRouteService key (value not read). | Localhost only until owner approves product access and adds authentication/rate/quota safeguards. No public or broad tailnet ingress. |
| Netdata, TCP 19999 | `/etc/netdata/netdata.conf` is boilerplate comments with no bind override. Netdata docs describe default bind `*`; actual config snippets/listener/firewall not fully readable. | Localhost only by default. Choose tailnet-only only after confirming the tailnet interface/IP and packet-filter path. Never expose unauthenticated dashboard publicly. |
| 8080/tcp | No listener ownership established in accessible snapshot. | Unknown; retain until mapped, then remove only if owner confirms obsolete. |
| 25565/tcp | No host listener could be established. May be game-server-related. | Default to tailnet/private access. Public access requires explicit owner decision and a confirmed server/service. |
| 3478/udp | Listener/consumer unknown. Tailscale’s documented STUN use is outbound UDP to `*:3478`. | Inbound allow is not required for Tailscale STUN. First establish whether a local TURN/STUN service owns it; otherwise consider removing the inbound rule after confirming no other user. |
| 41641/udp | Tailscale commonly uses a UDP listening port for direct connectivity; actual configured port and netfilter mode unavailable. | Direct UDP can improve peer connectivity but is optional; DERP relay works when blocked. A public UFW rule is a deliberate exposure/availability tradeoff, not a universal requirement. |

UFW status/rules were not readable. `/etc/default/ufw` says IPv6 filtering is enabled and default input/forward policies are DROP. Live nftables/iptables state is unknown. Tailscale `netfilterMode=on` can install rules accepting traffic arriving on `tailscale0` and can interact with UFW rule ordering; current mode is unknown. Do not conclude “UFW blocks it” until the live ruleset and Tailscale chains are reviewed. [Tailscale netfilter modes](https://tailscale.com/docs/reference/netfilter-modes), [Tailscale firewall ports](https://tailscale.com/docs/reference/faq/firewall-ports), [Tailscale private game server guidance](https://tailscale.com/docs/use-cases/personal-or-at-home-use/share-private-game-server)

### R-09 — Caddy upstream at 127.0.0.1:3005 (P2)

The current Caddyfile has a `daymark.continental-hub.com` site, labelled as installed by `deploy/activate-host.sh`, that proxies to `127.0.0.1:3005` and checks `/api/health` every 30 seconds. The corresponding `/etc/systemd/system/daymark-web.service` file runs the Next standalone server from `/home/charlie/daymark`, uses `User=charlie`, requires `daymark-db.service`, and has restart-on-failure. No enable symlink was observed. A sandbox curl to port 3005 was refused, but the sandbox does not share the host network namespace. Therefore this is **not** proof that the production backend is broken. The site/unit could represent an intentionally stopped private app, an enabled-by-dependency/manual service, or an obsolete proxy route.

**Required human decision:** should Daymark be externally available? Before touching Caddy, check host unit state/logs and the health endpoint. If intentionally retired, owner should approve removal of the site block and a Caddy reload; if expected online, diagnose the DB/app service dependency first. The hostname is publicly routed by static config, so privacy/auth expectations matter.

### R-10 — SSH socket activation and `/run/sshd` (P2, likely informational)

Static `/usr/lib/systemd/system/ssh.socket` listens on IPv4 and IPv6 port 22 with `Accept=no`; it is installed for `sockets.target`. `ssh.service` has `RuntimeDirectory=sshd` with mode 0755 and validates configuration before launching `sshd -D`. The directory `/run/sshd` was absent in the sandbox view, and no targeted sshd tmpfiles drop-in was found. Under socket activation, `/run/sshd` can be absent while only the socket is active and is created when systemd starts `ssh.service`; that is an expected consequence, not by itself a fault. Confirm both units’ host state and `RuntimeDirectory` at root. Do not manually create the directory or modify SSH.

Static base config says `PermitRootLogin no`, `PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `PubkeyAuthentication yes`, `AllowUsers charlie`, `X11Forwarding yes`, and includes `/etc/ssh/sshd_config.d/*.conf`. The effective configuration was not established: `sshd -T` in this sandbox exited with “no hostkeys available.” Review snippets, host keys, and effective config before drawing conclusions. Keep IPv4/IPv6 socket exposure consistent with the intended remote-admin path.

### R-06 / R-15 — Storage pressure and cleanup candidates (P2/P3)

Fresh `df -hT /` sample: 468 GB filesystem, 376 GB used, 69 GB available, 85%. A prior low-priority directory inventory found large application/release/runtime trees, logs, model/tooling data and temporary files. The current plan did not repeat a full scan. `/tmp` is on the same root filesystem; it is not separate capacity. No candidate is confirmed removable and confirmed recoverable space is **0** until individually verified and approved.

**Candidate inventory from the prior audit (historical sizes; not a current promise of reclaimed bytes):**

| Candidate | Measured allocation / apparent size | Mtime/owner evidence | Class and safeguards | Exact proposed command (not run) |
|---|---:|---|---|---|
| `/var/cache/apt/archives` | 283,975,680 B (~270.7 MiB) | Directory mtime Nov 28; root-owned | **Cleanup after verification.** Ensure apt/dpkg idle and no offline `.deb` retention need. Downloadable again; no exact cache rollback. | `sudo apt-get clean` |
| `/home/charlie/.cache/ms-playwright` | 6,375,727,104 B | Nov 17; `charlie:charlie`, 0775 | **Cleanup after verification.** No Playwright/browser job; pinned browsers can be reinstalled and packages/network available. Loses browser binaries. | `rm -rf -- /home/charlie/.cache/ms-playwright` |
| `/home/charlie/.npm` | 2,968,797,184 B allocated / 2,860,763,237 B apparent | Jul 16; `charlie:charlie`, 0775 | **Cleanup after verification.** Check npm/npx activity and offline need. Includes cache state that may not all be reclaimable. | `npm cache clean --force --cache /home/charlie/.npm` |
| `/home/charlie/.cache/pip` | 489,635,840 B | Oct 15 2025; `charlie:charlie`, 0775 | **Cleanup after verification.** Check pip activity/offline wheels. | `python3 -m pip cache purge` |
| `/home/charlie/.cache/go-build` | 287,576,064 B | Oct 20; `charlie:charlie`, 0775 | **Cleanup after verification.** Check Go build activity and rebuild time. | `go clean -cache` |
| `/tmp/node-compile-cache` | 945,688,576 B allocated / 656,658,980 B apparent | Nov 27; `charlie:charlie`, 0755 | **Cleanup after verification.** Confirm no Node process references it and it is only compile cache. | `rm -rf -- /tmp/node-compile-cache` |
| `/tmp/pytest-of-charlie` | 618,094,592 B allocated / 610,397,430 B apparent | Nov 17; `charlie:charlie`, 0700 | **Cleanup after verification.** Confirm no pytest process and preserve any output needed for reproduction/review. | `rm -rf -- /tmp/pytest-of-charlie` |
| `/home/charlie/.cache/uv` | 1,516,732,416 B | Oct 30 | **Unknown ownership/tool use.** `uv` was unavailable in the audit shell; do not raw-delete. | None until tool is identified |

These measured cache candidates total roughly 11.97 GB allocated before checks. Treat that as an upper bound, not guaranteed `df` recovery. Filesystems, hard links, concurrent churn, and cache subdirectories can reduce realized space.

**Preserve:** Echo production/staging releases, runtime snapshots, local and remote backup material, databases, user project files, Codex history/runtime data, Ollama model data, and existing rollback assets. The prior audit measured visible Echo release and runtime trees at about 22.82 GB and 19.99 GB, respectively; these are operational assets, not cleanup targets. Do not run Docker prune, broad `/tmp` cleanup, journal vacuum, package revision removal, or backup pruning based on this inventory.

### R-11 — Monitoring cannot yet be treated as a reliable recovery control (P2)

The prior audit found the installed local monitor runs about every five minutes and exits nonzero above 80% disk use; current root use is 85%, so failures are expected. It verifies Echo routes and local backup integrity, but the disabled-offsite path warns and returns, potentially allowing an overall PASS. It does not establish host PSI/swap/OOM trend, all required mounts, or independent offsite health. Notification delivery to a human was not proven. The inode check exists only in a candidate implementation in an isolated checkout and is not installed. No monitor version or alert path was changed here.

Recommended state model: **healthy / warning / critical / unknown**. Unknown for required disk/mount/backup/network checks must not report healthy. A reasonable initial policy is warning at 80% disk or inode use; critical at 90% or <25 GiB free; memory warning after sustained PSI or <15% available for five minutes; critical on an OOM-counter increase, sustained severe PSI, or <8% available; swap warning above 75% sustained and critical above 90% or continuing swap-in/out; local backup warning after 30 hours and critical after 48; offsite warning after 36 hours and critical after 72 (subject to the accepted RPO). Warnings should page/log and exit success if the service’s intended contract is “check completed”; critical/unknown required state should alert and exit nonzero. Deduplicate alerts and perform a user-approved test notification before relying on it.

### R-14 — Echo staging still shares a service identity (P2)

The prior audit observed production and staging using the same `echo-archives` UID/GID. A prepared staging namespace drop-in at `/tmp/echo-archives-autonomous-mission/deploy/echo-archives-staging-isolation.conf` is uninstalled; it is interim defense-in-depth and does not prevent all same-UID process/environment access. The durable change is a dedicated staging account, reviewed path ownership, secret separation, and service sandbox design. Do not install the prepared drop-in under this read-only assignment. Any staging restart is a brief staging outage; production should remain untouched. Review the isolated candidate and test its filesystem restrictions against the actual app before activation.

## 3. Application exposure and service disposition

| Workload | Evidence and current disposition | Risk / proposed target |
|---|---|---|
| Jarvis / Cordyceps | Enabled user service, `Restart=always`, 7 tasks, <50 MB peak; `.env` binds all interfaces; Caddy routes public API/WebSocket traffic to loopback. | Intended persistent service, not orphaned. Bind loopback and keep only Caddy public. Preserve token and device authentication; never print the token. |
| RoadReach | Enabled user service, `Restart=always`, 11 tasks, ~32 MB peak; code defaults to loopback:8788; no Caddy route found; API key exists in private `.env`. | Intended persistent service, not orphaned. Keep local-only until auth and intended consumer are confirmed. Protect the provider key. |
| Netdata | System service, root with package capabilities, 217 tasks, ~342 MB current; minimal config does not show bind override. | Not proven orphaned; monitoring dependency. Bind local or approved tailnet interface, then verify firewall and auth. Avoid arbitrary hardening that removes required collectors/capabilities. |
| Daymark | Caddy site and system unit file for port 3005 exist; unit not found in the enable-link directory; host runtime is unknown. | Not enough evidence to call broken or obsolete. Owner must choose online vs retired before any Caddy change. |
| Echo | Prior audit found production and staging service cgroups and Caddy proxy; production/release state is in the source report. | Preserve current/rollback releases; address staging UID isolation as a separately reviewed configuration change. |
| Other host projects | Prior inventory identified Maproom, Continental, Sentinel, Spectre, Midas, Ollama and other apps. This turn did not rescan project trees or inspect protected data. | Keep existing data. Define per-project owner, resource budget, backup/RPO, and exposure. Midas is intentionally dormant and excluded from this plan’s investigation. |

Prior-audit inventory for the other named workloads (historical, not remeasured this turn): Maproom source/worktrees were about 6.1 GB combined plus at least 1.05 GB under `/srv`; Continental storage showed 100 GB used on the same host, with daily cleanup but no verified independent backup; Sentinel source was 1.87 GB with a roughly 72 MiB current / 125 MiB peak service cgroup; Spectre source/artifacts were 6.63 GB without an active service cgroup observed; Ollama’s model store was 4.11 GB with only about 12 MiB service memory at the sampled instant; MongoDB’s visible data was about 2 MB and log about 47.5 MB, with a roughly 63 MiB service cgroup; Docker storage size was inaccessible though the daemon/container used modest memory; Headscale and Pulse had recent local backups but no verified independent restore. These numbers are context only; use the root-side preflight and owner-approved project backup scope before remediation.

## 4. Prioritized remediation sequence

The sequence deliberately puts evidence gathering ahead of changes. Each step is independent unless dependencies are noted.

### Phase 0 — Capture privileged read-only state

Run the read-only checks in Section 7. Save outputs securely and redact secret-bearing data. Confirm live listeners/rules, service state, current package versions, exact backup inventory, and current resource attribution before approving changes.

### Phase 1 — Restrict Jarvis direct listener

**Exact proposed change:** in `/home/charlie/Jarvis/server/.env`, change exactly `HOST=0.0.0.0` to `HOST=127.0.0.1`; leave `PORT=8081`, tokens, and public Caddy route unchanged. This does not require root, but it restarts an application and is therefore not made in this read-only audit. Confirm `cordyceps.service` is healthy and Caddy proxy health is understood first.

**Preflight and change (owner-authorized later only):**

```bash
cd /home/charlie/Jarvis/server
set -euo pipefail
test "$(grep -Ec '^HOST=0\.0\.0\.0$' .env)" -eq 1
test "$(stat -c '%a' .env)" = 600
test ! -e .env.ironclad-20261129.bak
cp -a -- .env .env.ironclad-20261129.bak
sed -i 's/^HOST=0\.0\.0\.0$/HOST=127.0.0.1/' .env
grep -Fx 'HOST=127.0.0.1' .env
systemctl --user restart cordyceps.service
```

**Expected:** service listens on `127.0.0.1:8081`; Caddy API/WebSocket routes continue to work; direct host/tailnet access to 8081 no longer succeeds. **Verify:** `systemctl --user show cordyceps.service -p ActiveState -p SubState -p Result -p NRestarts`; `ss -lntp 'sport = :8081'`; local Caddy health/API and an external authorized WebSocket/API check. **Rollback:** `cp -a -- .env.ironclad-20261129.bak .env && systemctl --user restart cordyceps.service`; then verify prior behavior. Backup contains secrets; preserve mode and do not display it. **Downtime:** brief Jarvis restart. No root required; a separate execution approval is required because this plan is read-only.

### Phase 2 — Reconcile Netdata, Daymark, SSH and firewall

1. Decide Netdata target: localhost (recommended default) or an explicit Tailscale interface/IP. If localhost, after backing up `/etc/netdata/netdata.conf`, add a `[web]` section with `bind to = 127.0.0.1` only if no existing effective snippet overrides it. Restart Netdata only in a maintenance window. Verify local dashboard works and port 19999 is not reachable on public interfaces. If tailnet-only, specify the exact tailnet address and verify UFW/Tailscale ordering before binding.
2. For Daymark, inspect active state and narrow service logs. If intentionally retired, owner approves removing its Caddy site block and validating/reloading Caddy; if expected, restore its dependency chain and health first. Do not edit Caddy while its desired state is undecided.
3. For SSH, verify socket/service state and effective configuration. If socket is listening and service idle, absence of `/run/sshd` is expected; no manual directory creation. If service start fails, fix the actual reported unit/config cause after checking host keys and snippets.
4. Compare `ufw status numbered`, nftables, IPv4/IPv6 listeners, Caddy routes, and Tailscale `NetfilterMode`. Keep 8081 behind Caddy; keep 8788 local; keep 19999 local/tailnet. Remove a rule only by its verified numbered rule and only after the owner of that port confirms it is not used. Do not alter 8080, 25565, 3478/udp, or 41641/udp until ownership and required access are confirmed.

Firewall changes require root and exact before/after rule capture. A change can cut off SSH or Tailscale management; keep a second verified management path and use an approved maintenance window. Exact deletions cannot be responsibly specified before the live numbered rules are captured.

### Phase 3 — Restore independent Echo backup protection safely

**Human decisions:** confirm `echo-backup-pi` is physically independent and reachable through the intended tailnet; confirm the Restic password and SSH key are escrowed outside this host; approve existing Restic policy (7 daily, 5 weekly, 12 monthly, 2 yearly) and local 30-day retention with seven-copy floor; confirm the recovery inventory includes the required application state.

**Preflight:** inspect the installed service/unit and script without printing credentials; compare them with reviewed source; check local backup freshness and SQLite evidence; use the read-only Restic snapshot-list command in Section 7D; and verify free space on local staging and Pi. A repository `restic check` is another read-only integrity operation, but first check the installed Restic version/help and confirm no concurrent backup/prune on the Pi or host. Do not run the current offsite service yet because it prunes before `restic check` and its failure/retention behavior needs review.

**Exact source change:** move the existing `restic check` (currently after the `restic forget --prune` block in `deploy/echo-archives-offsite-backup.sh`) so repository integrity is checked before any prune. Review behavior on check failure and add a hard stop before all retention if it fails. Review/test the source change in a non-production checkout; then back up the installed script before installing the reviewed version. No timer should be enabled merely because the source order looks correct.

**First controlled run:** use the existing `echo-archives-offsite-backup.service` only after it is confirmed to call the reviewed script and the owner has explicitly accepted the exact remote and local retention policy. Even after moving `restic check` before pruning, a successful service run writes a new remote snapshot and then applies remote/local pruning; it is not a non-pruning verification. If the owner wants the first run to preserve every existing snapshot, first add and review an explicit no-retention mode and verify it under the same systemd sandbox. Do not invent an environment flag unless the script implements it. After upload and restored-inventory verification, the pre-prune repository check must succeed; only then may the approved policy prune and the daily timer be enabled.

**Verification:** current timestamped success marker; snapshot on independent Pi; expected inventory restored/validated; `restic check` succeeded before retention; local backup count/floor intact; notification reached a human. **Rollback:** keep the timer disabled; if service changes fail, restore versioned copies of installed script/unit and daemon-reload as required. Do not delete remote snapshots, local backups, or success markers during rollback. **Downtime:** none expected for app service; backup run consumes CPU/network/disk and may affect I/O; schedule outside builds and high-traffic jobs.

### Phase 4 — Reduce OOM risk based on measured per-workload evidence

First capture top cgroup memory/swap/tasks and process RSS/swap while explicitly omitting any Midas subtree. Correlate with PSI and `systemd-oomd` policy, and sample during typical development and peak production. Determine whether memory is leaked, browser-heavy, build-concurrency-driven, model-loaded, or genuinely insufficient RAM.

Then:

- Put development builds, browser automation, and model experiments in a separate development scope/slice so they can be throttled without killing production services.
- Limit build/browser concurrency first; these controls directly reduce simultaneous peak memory.
- Add `MemoryAccounting=yes` to permanent units where useful. Add `MemoryHigh=` only after measuring normal peak and host reserve. Add hard `MemoryMax=` only where measured and tested service requirements leave safe headroom; set `TasksMax=` only from observed task needs. Do not cap `user@1000.service` wholesale because permanent user services may share it.
- Review systemd-oomd policy and use `ManagedOOMPreference=avoid` only for explicitly critical services after confirming cgroup placement; avoid “prefer” policies that make development work kill production.
- Do not change the two active swap files or swap configuration in this plan.

**Verification:** no new OOM event during representative bounded workload; memory PSI/swap-in-out fall; service health and latency remain acceptable; production cgroups retain measured reserve. **Rollback:** remove only the reviewed drop-in, daemon-reload, and restart the affected service/scope in a window. Any hard limit can cause application OOM or service restart; no numeric limit is recommended until measured.

### Phase 5 — Package update and maintenance reboot

1. Refresh package indexes and review full proposed package versions/origins. Re-simulate; inspect Chrome/Node security versions, MongoDB origin, Netdata channel, Tailscale, service restarts, and kernel. Resolve the MongoDB support path before accepting its update.
2. Confirm current local backups and an independent offsite recovery point for critical data; confirm at least the 25 GiB free threshold and identify package rollback versions.
3. Apply the approved package set interactively with no `-y`, in a window. Exclude MongoDB or Netdata if owner decisions remain open. Plan for service restarts and brief Tailscale loss.
4. Reboot only when updates and backups are verified and an operator has an alternate recovery path. Do not reboot merely to clear the marker.

**Verification:** `uname -r`, package versions, reboot marker, failed units, timer schedule, listener/firewall state, Caddy route, databases, Echo health, and backup freshness. **Rollback:** boot the prior installed kernel from GRUB if the new kernel fails. Package downgrade is version-specific; use apt history and verified package files, not a blanket downgrade. Downtime: package maintenance can restart services; reboot interrupts all hosted apps.

### Phase 6 — Storage cleanup, only after approval

Use the candidate-specific preconditions in Section 6. Start with apt archives only after verifying no apt/dpkg job and no offline package-retention need. For each user cache, confirm no process uses the path, a rebuild/download path exists, and the owner explicitly accepts losing cache contents. Run one candidate at a time and re-check `df`; do not bundle deletes into a script. No database, archive, project, Docker, release, backup, journal, model, or broad temporary-directory cleanup is proposed.

### Phase 7 — Monitoring, backup coverage, and staging isolation

After policies and owners are agreed, implement monitor health states and human-verified alerting; check offsite freshness/repository integrity and required mounts. Define per-project backup scope, RPO/RTO, and owner for Headscale, Pulse, Continental, MongoDB, and other persistent services before expanding remote backup scope. For Echo staging, review the prepared candidate, then design a distinct `echo-archives-staging` account and path/secret ownership; install only after an access test demonstrates staging cannot read production state and still starts correctly.

## 5. Backup and disaster-recovery plan

| Scenario | What survives today (evidence-based) | Recovery plan and current limitation |
|---|---|---|
| Accidental Echo DB corruption | Local daily SQLite copies historically exist and passed integrity/FK checks; on the same root filesystem. | Stop writes only during an approved recovery. Choose the last known-good copy, validate it on an isolated copy, then restore using the [repository disaster-recovery runbook](../../../deploy/DISASTER_RECOVERY.md). Current local latest must be root-verified; no restore rehearsal was run. Independent offsite freshness is unknown. |
| Failed Echo deployment | Prior release/runtime directories and rollback procedure exist; current/previous pointers were recorded in prior audit. | Use the project’s deployment rollback to a verified prior release; preserve database and runtime snapshots. Verify health/Caddy after rollback. No production action performed. |
| Root filesystem failure | Local backups, logs, releases and user data on the root NVMe are lost together. Continental is a separate mount but on the same physical host per supplied context; it is not a host-failure copy. | Reinstall host and restore only from independent copies. No complete system image was established. |
| NVMe failure | Same-host files on that device are lost; exact Continental backing-device relation was not verified and still shares host risk. | Replace/restore root; current NVMe health is unverified from this sandbox. Verify SMART and independent backups first. |
| Complete host failure | Intended Echo Restic repository on Pi may survive if the Pi is physically independent and its repository/credentials are usable. This is unproven. | Restore Echo first from remote, then databases/projects according to owner-approved scope; reconstruct OS/systemd/Caddy/secrets from documented inventory. RTO is unmeasured. |
| Loss of machine and attached storage | Only a physically independent Pi or other approved independent copy could survive. Pi independence, last snapshot, and credential escrow are unknown. | Treat recovery as unproven until Pi location, credentials, full inventory, and restore test are demonstrated. Continental local archive does not qualify. |

**Recovery targets:** Echo local schedule implies an intended near-daily RPO when healthy; because the remote success marker is stale, actual offsite RPO is unknown. RTOs for all scenarios are unmeasured. Track restore duration and manual dependencies during the first approved rehearsal. Preserve the local backups while rebuilding offsite; do not prune until an independent restore path is accepted.

## 6. Cleanup inventory classification

| Class | Candidates / rules |
|---|---|
| **Safe cleanup** | None confirmed. No bytes should be treated as immediately reclaimable. |
| **Cleanup after explicit verification** | Apt archives, Playwright browser binaries, npm cache, pip cache, Go build cache, Node compile cache, and pytest temporary output, as listed with exact sizes/commands in Section 2/R-06. Confirm process use, offline needs, and rebuild paths one at a time. |
| **Preserve** | Echo DBs/backups/releases/runtime/rollback assets; application databases and project data; Continental archive; model files; Codex history/runtime; system logs pending retention review; active package-managed runtimes. No broad `/tmp`, Docker, journal, release, or backup pruning. |
| **Unknown ownership or purpose** | `/home/charlie/.cache/uv` and protected Docker storage. Root-side `docker system df -v` and owner/tool identification are required; do not prune. |

Apparent and allocated size are both given where the prior evidence supplied both. Do not add nested parent/child totals. Sparse-file, hard-link, active-file, and concurrent-write effects were not fully reconciled; measured directory allocation is a ceiling, not an exact filesystem reclaim prediction.

## 7. Exact read-only root-side preflight commands

These were **not run**. Run each group separately after reviewing outputs. They read configuration/status; none starts or stops a service, changes a firewall, updates packages, or writes backups. Avoid printing environment-file contents.

### A. Service, listener, Caddy and Daymark state

```bash
systemctl --user show cordyceps.service roadreach.service -p ActiveState -p SubState -p Result -p UnitFileState -p NRestarts -p MemoryCurrent -p MemoryPeak -p MemorySwapCurrent -p TasksCurrent
sudo systemctl show netdata.service caddy.service daymark-web.service daymark-db.service ssh.socket ssh.service -p ActiveState -p SubState -p Result -p UnitFileState -p NRestarts -p MemoryCurrent -p MemoryPeak -p TasksCurrent
sudo systemctl show netdata.service caddy.service daymark-web.service daymark-db.service ssh.socket ssh.service -p FragmentPath -p DropInPaths -p User -p Group -p WorkingDirectory -p RuntimeDirectory -p Restart -p Requires
sudo ss -H -lntup
curl --fail --silent --show-error --max-time 5 http://127.0.0.1:3005/api/health
sudo journalctl -u daymark-web.service -u daymark-db.service --since '24 hours ago' --no-pager
sudo caddy validate --config /etc/caddy/Caddyfile
```

`systemctl --user` is run as the logged-in `charlie` user; do not prefix it with sudo. The Daymark `curl` is a GET health check and may create routine access logs but makes no application change. If that endpoint is not safe/idempotent, skip it and use service/log status only.

### B. Firewall, interfaces, Tailscale, DNS and SSH

```bash
ip -brief address
ip route
ip -6 route
resolvectl status
sudo ufw status verbose
sudo ufw status numbered
sudo ufw show raw
sudo nft -a list ruleset
sudo iptables-save -c
sudo ip6tables-save -c
sudo tailscale status
sudo tailscale debug prefs | jq '{NetfilterMode, Port}'
sudo stat /run/sshd
sudo systemctl show ssh.socket ssh.service -p ActiveState -p SubState -p UnitFileState -p Triggers -p TriggeredBy
sudo systemctl cat ssh.socket ssh.service
sudo sshd -T -C user=charlie,host=localhost,addr=127.0.0.1 | grep -Ei '^(permitrootlogin|passwordauthentication|kbdinteractiveauthentication|pubkeyauthentication|allowusers|x11forwarding|port|listenaddress) '
```

Do not paste full `tailscale debug prefs` or secret-bearing output; the jq projection is intended to limit it to mode/port. If the installed CLI uses different field names, record that as unknown rather than dumping all preferences.

### C. Memory, swap and workload accounting

```bash
swapon --show --bytes
grep -E 'MemTotal|MemAvailable|SwapTotal|SwapFree' /proc/meminfo
cat /proc/pressure/memory
sudo systemctl show user@1000.service -p MemoryCurrent -p MemoryPeak -p MemorySwapCurrent -p MemoryHigh -p MemoryMax -p MemorySwapMax -p TasksCurrent -p TasksMax
systemctl --user show cordyceps.service roadreach.service -p MemoryCurrent -p MemoryPeak -p MemorySwapCurrent -p TasksCurrent -p MemoryHigh -p MemoryMax -p TasksMax
sudo systemctl show user@1000.service user.slice -p ManagedOOMMemoryPressure -p ManagedOOMMemoryPressureLimitPercent -p ManagedOOMSwap -p ManagedOOMPreference
sudo systemctl show systemd-oomd.service -p ActiveState -p SubState -p Result
```

For the requested per-cgroup/per-process breakdown without descending into a Midas-named cgroup, this read-only script skips those directory subtrees, reads only cgroup counters below the aggregate `user@1000.service` node, and prints process `comm`, RSS and swap for cgroups it enters. It does not print command lines or environments. Do not remove the Midas exclusion or run a broad process dump.

```bash
sudo python3 - <<'PY'
import os
from pathlib import Path

root = Path('/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service')
if not root.is_dir():
    raise SystemExit(f'expected cgroup root is absent: {root}')

def read_int(path):
    try:
        value = path.read_text().strip()
        return int(value) if value != 'max' else value
    except (OSError, ValueError):
        return None

for current, children, files in os.walk(root):
    children[:] = sorted(name for name in children if 'midas' not in name.lower())
    cg = Path(current)
    if cg == root or 'cgroup.procs' not in files:
        continue
    rel = cg.relative_to(root)
    if any('midas' in part.lower() for part in rel.parts):
        continue
    try:
        pids = [int(line) for line in (cg / 'cgroup.procs').read_text().splitlines() if line.isdigit()]
    except OSError:
        pids = []
    print(f'CGROUP {rel} memory={read_int(cg / "memory.current")} peak={read_int(cg / "memory.peak")} swap={read_int(cg / "memory.swap.current")} tasks={read_int(cg / "pids.current")} processes={len(pids)}')
    for pid in pids:
        proc = Path('/proc') / str(pid)
        try:
            comm = (proc / 'comm').read_text().strip()
            status = (proc / 'status').read_text().splitlines()
            fields = {line.split(':', 1)[0]: line.split(':', 1)[1].strip() for line in status if ':' in line}
            print(f'  PID={pid} comm={comm!r} VmRSS={fields.get("VmRSS", "unknown")} VmSwap={fields.get("VmSwap", "unknown")}')
        except (OSError, ProcessLookupError):
            continue
PY
```

The output lists nested cgroup counters; **do not add parent and child rows**, because parent counters can include descendants. It omits direct processes attached to the aggregate root and any Midas-named subtree, so compare the sum cautiously with the already-observed aggregate. It may miss a workload if its cgroup is not named by its project. The memory values are counters, not proof of a leak; correlate with a short, repeated observation and workload context.

### D. Backups, timers and package metadata

```bash
sudo systemctl show echo-archives-backup.timer echo-archives-offsite-backup.timer echo-archives-backup.service echo-archives-offsite-backup.service -p ActiveState -p SubState -p UnitFileState -p Result -p LastTriggerUSec -p NextElapseUSecRealtime
sudo systemctl list-timers --all echo-archives-backup.timer echo-archives-offsite-backup.timer
sudo journalctl -u echo-archives-backup.service -u echo-archives-offsite-backup.service --since '14 days ago' --no-pager
sudo find /var/backups/echo-archives -maxdepth 1 -type f -printf '%f %s %TY-%Tm-%TdT%TH:%TM:%TS\n' | sort
sudo -u echo-archives /usr/bin/node /srv/echo-archives/current/tools/check-database-backup.js --directory /var/backups/echo-archives
sudo stat -c '%a %U:%G %s %y %n' /var/lib/echo-archives-monitoring/offsite-backup-success /etc/echo-archives/pi-restic.env /etc/echo-archives/pi-restic-password /root/.ssh/echo-archives-pi-backup
sudo grep -nE 'restic (forget|check)|--keep-(daily|weekly|monthly|yearly)|prune-local-backups|retention-days|minimum-keep' /usr/local/lib/echo-archives/echo-archives-offsite-backup.sh
sudo systemctl is-active echo-archives-offsite-backup.service
sudo env HOME=/root RESTIC_REPOSITORY='sftp:echo-backup-pi:/home/echo-backup/echo-archives-restic' RESTIC_PASSWORD_FILE=/etc/echo-archives/pi-restic-password /usr/bin/restic --no-cache --no-lock snapshots --tag echo-archives
# Optional future read-only repository check; can use substantial remote I/O.
sudo env HOME=/root RESTIC_REPOSITORY='sftp:echo-backup-pi:/home/echo-backup/echo-archives-restic' RESTIC_PASSWORD_FILE=/etc/echo-archives/pi-restic-password /usr/bin/restic --no-cache --no-lock check
apt list --upgradable
sudo apt-get -s upgrade
apt-cache policy google-chrome-stable nodejs mongodb-org netdata tailscale
```

The file listing includes backup filenames/metadata only, not database contents. The backup checker is read-only and validates the newest copy. Restic documents `--no-lock` for read-only repository access and `--no-cache` to avoid a local cache; the command lists snapshot metadata only. Run it only when no host or Pi job is modifying the repository; do not overlap it with backup, check, or pruning. A full repository `check` can read a significant amount of remote index/pack data, so schedule it only in an approved quiet window after confirming the installed CLI options and no concurrent job. The password-file path is passed, never the password. Do not read `/etc/echo-archives/*.env`, password files, or SSH keys. `apt-cache policy` gives candidate origins without dumping source-file credentials. If the installed backup script path differs, inspect the unit file privately and record only its executable path and retention/check command order; do not paste environment assignments. [Restic command reference](https://restic.readthedocs.io/en/stable/manual_rest.html)

## 8. Exact proposed changes, preflights, verification and rollback

This section separates actions Codex could implement without root **after a later explicit implementation request** from changes requiring owner/root intervention. Nothing below was executed.

### Codex-capable changes without root (not authorized in this read-only pass)

- Change only `/home/charlie/Jarvis/server/.env` from `HOST=0.0.0.0` to `HOST=127.0.0.1`, preserving mode and all secrets; restart `cordyceps.service` as the user. Exact guarded sequence is in Phase 1.
- In the repository, move `restic check` ahead of both retention operations in `deploy/echo-archives-offsite-backup.sh`, fail closed if it fails, and optionally add a reviewed explicit no-retention first-run mode. This repository-only change does not activate the host unit or touch any backup; installing/running it still requires owner/root intervention.
- In the monitoring source, make warning/critical/unknown states explicit, include approved mount/backup freshness and resource metrics, and ensure unknown required state cannot produce healthy. Existing installed script and notification behavior must be root-verified before deployment.
- A user-owned development launch scope/concurrency wrapper can be prepared after process attribution, but numeric limits should not be committed before peak measurements and owner workload targets.

These are not “safe to apply now”: the explicit read-only constraint prevents all edits and service restarts in this pass. No privileged service, package, firewall, account, timer, backup, or cleanup action is delegated to Codex for this phase.

### Non-root change candidate (later authorized implementation)

**Jarvis `.env` bind address** as described in Phase 1. It is a user-owned file edit, but it restarts a persistent service and affects public behavior; this audit did not do it. Preflight requires exactly one current `HOST=0.0.0.0`, private mode remains 0600, Caddy’s upstream stays `127.0.0.1:8081`, and the public API/WebSocket paths are confirmed expected. Use a same-directory backup; keep the old backup private. Verify loopback bind + Caddy route; rollback by restoring that exact backup and restarting the user service. No database/data migration.

The isolated staging candidate is **not** categorized as safe for immediate installation: it requires review of the actual service filesystem access and a service restart; the separate Unix identity remains the durable fix.

### Root-required configuration actions

| Change | Preflight and exact action | Expected result / verification | Rollback / dependency / downtime |
|---|---|---|---|
| Netdata bind | First inspect `systemctl show netdata.service -p FragmentPath -p DropInPaths`, `/etc/netdata/netdata.conf` and readable snippets; decide local vs tailnet. Back up config: `sudo test ! -e /etc/netdata/netdata.conf.ironclad-20261129.bak && sudo cp -a /etc/netdata/netdata.conf /etc/netdata/netdata.conf.ironclad-20261129.bak`. Then edit with `sudoedit /etc/netdata/netdata.conf`, adding only `[web]` and `bind to = 127.0.0.1` if there is no existing effective setting. | `sudo systemctl restart netdata`; `sudo ss -lntp 'sport = :19999'`; `curl --fail --silent --show-error http://127.0.0.1:19999/api/v1/info`; confirm no wildcard/public listener. | Restore with `sudo cp -a /etc/netdata/netdata.conf.ironclad-20261129.bak /etc/netdata/netdata.conf`, restart, verify. Monitoring interruption during restart. Tailnet option requires approved interface address and firewall analysis first. |
| Daymark | No change until owner answers online/retired. If online, diagnose `daymark-db.service`/web state and logs. If retired, preflight `sudo test ! -e /etc/caddy/Caddyfile.ironclad-20261129.bak && sudo cp -a /etc/caddy/Caddyfile /etc/caddy/Caddyfile.ironclad-20261129.bak`; edit only the exact Daymark site block with `sudoedit /etc/caddy/Caddyfile`; run `sudo caddy validate --config /etc/caddy/Caddyfile`; then `sudo systemctl reload caddy` only in an approved window. | Validate no Caddy config errors; verify other sites remain routed; confirm Daymark public endpoint reflects decision. | Roll back with `sudo cp -a /etc/caddy/Caddyfile.ironclad-20261129.bak /etc/caddy/Caddyfile`, validate, then reload. Reload is usually brief but affects shared proxy; do not proceed without route diff and owner approval. If intended online, no proxy removal; resolve app dependency instead. |
| UFW rules | No exact deletion can be supplied until `sudo ufw status numbered`, raw UFW, nftables, and Tailscale mode are captured. Before an approved edit, copy both rule files after absent-target checks: `sudo test ! -e /etc/ufw/user.rules.ironclad-20261129.bak && sudo cp -a /etc/ufw/user.rules /etc/ufw/user.rules.ironclad-20261129.bak`; `sudo test ! -e /etc/ufw/user6.rules.ironclad-20261129.bak && sudo cp -a /etc/ufw/user6.rules /etc/ufw/user6.rules.ironclad-20261129.bak`. For each owner-approved exact rule only, use `sudo ufw delete <captured-rule-number>` after a second numbered listing. Do not use guessed port-wide delete syntax. | Re-list IPv4/IPv6 numbered rules; verify required SSH/Tailscale/Caddy access from a second session and check intended ports with `ss`/external probe. | Re-add only the captured exact rule using its original protocol/from/to/comment. If no intervening UFW edits occurred, restore both copied rule files and `sudo ufw reload`; check rules and remote access from a second session. Firewall edits can sever SSH/Tailscale management; use local console/alternate session. |
| SSH | No change planned. If root-side verification finds a real issue, back up the exact changed drop-in/config with `sudo cp -a`, run `sudo sshd -t`, and verify with the exact query `sudo sshd -T -C user=charlie,host=localhost,addr=127.0.0.1`. Reload/restart only through the owner-approved procedure. | Verify `ssh.socket`/service state and establish a second SSH session before closing the original. | Restore the saved config, run `sudo sshd -t`, and reload only with console/alternate access available. Never manually create `/run/sshd`, remove socket activation, or expose password auth as a workaround. |
| Echo staging isolation (interim only) | First inspect `/tmp/echo-archives-autonomous-mission/deploy/echo-archives-staging-isolation.conf` and test path restrictions against the actual app. Only after owner approval, verified backup, and absent-target checks: `sudo test -f /tmp/echo-archives-autonomous-mission/deploy/echo-archives-staging-isolation.conf`; `sudo test ! -e /etc/systemd/system/echo-archives-staging.service.d/20-ironclad-isolation.conf`; `sudo test ! -e /etc/systemd/system/echo-archives-staging.service.bak.20261129`; `sudo cp -a /etc/systemd/system/echo-archives-staging.service /etc/systemd/system/echo-archives-staging.service.bak.20261129`; `sudo install -d -o root -g root -m 0755 /etc/systemd/system/echo-archives-staging.service.d`; `sudo install -o root -g root -m 0644 /tmp/echo-archives-autonomous-mission/deploy/echo-archives-staging-isolation.conf /etc/systemd/system/echo-archives-staging.service.d/20-ironclad-isolation.conf`; `sudo systemd-analyze verify /etc/systemd/system/echo-archives-staging.service`; then run `sudo systemctl daemon-reload` and `sudo systemctl restart echo-archives-staging.service`. | Staging remains healthy and denied access to production DB/backups/runtime; production service configuration and identity remain unchanged. | After confirming no upgrade/migration depends on it: `sudo rm -f /etc/systemd/system/echo-archives-staging.service.d/20-ironclad-isolation.conf`; restore unit with `sudo cp -a /etc/systemd/system/echo-archives-staging.service.bak.20261129 /etc/systemd/system/echo-archives-staging.service`; run `sudo systemctl daemon-reload` and `sudo systemctl restart echo-archives-staging.service`. Shared UID risk remains; a dedicated staging account is the durable design. Brief staging outage; do not recursively chown by guess. |

### Package update and reboot commands (root; after review)

**Preflight:** capture `apt-cache policy` for the listed packages, resolve MongoDB repo support, choose Netdata channel, confirm offsite recovery and free space, inspect `systemctl list-jobs`, and schedule a maintenance window. Then:

```bash
sudo apt-get update
sudo apt-get -s upgrade
apt list --upgradable
```

For the highest-priority security candidates, simulate the narrow installed-package updates separately:

```bash
sudo apt-get -s install --only-upgrade google-chrome-stable nodejs
```

If the simulation contains only expected installed package updates and acceptable dependencies, apply interactively without `-y`:

```bash
sudo apt-get install --only-upgrade google-chrome-stable nodejs
```

This avoids accepting the MongoDB 7 candidate as part of a broad transaction. Node runtime consumers need a planned restart to load the new binary. After verifying each service is meant to be online and scheduling a short user-service outage, run as `charlie`:

```bash
systemctl --user is-active --quiet cordyceps.service && systemctl --user restart cordyceps.service
systemctl --user is-active --quiet roadreach.service && systemctl --user restart roadreach.service
systemctl --user show cordyceps.service roadreach.service -p ActiveState -p SubState -p Result -p NRestarts
```

Identify any additional services that actually use `/usr/bin/node` before declaring the runtime rollout complete. Review each package/version/repository. Once MongoDB support and Netdata channel decisions are resolved, the remaining approved maintenance can be applied interactively, without `-y`:

```bash
sudo apt-get upgrade
```

Do not accept MongoDB 7 candidates until its Noble support/migration choice is resolved. Do not switch Netdata channels without a separate decision and documented package procedure. Do not proceed if an unexpected removal, downgrade, repository change, or service-impacting package appears. Once upgrades finish, check `test -e /var/run/reboot-required`; reboot only in the approved window:

```bash
sudo systemctl reboot
```

**Expected:** approved updates installed, running kernel matches reviewed installed kernel, reboot marker clears if appropriate, critical services/timers/routes return healthy. **Rollback:** boot prior kernel from GRUB if needed; package rollback is package-specific using verified versions and apt history. Downtime: package maintainer scripts may restart services; reboot interrupts every hosted workload. No rollback can guarantee recovery if backups are unproven, so verify backup first.

### Backup change commands (root; do not run until retention risk corrected)

Before modifying installed script/unit, ensure target backup names do not exist and copy exact installed files:

```bash
sudo test ! -e /usr/local/lib/echo-archives/echo-archives-offsite-backup.sh.ironclad-20261129.bak
sudo cp -a /usr/local/lib/echo-archives/echo-archives-offsite-backup.sh /usr/local/lib/echo-archives/echo-archives-offsite-backup.sh.ironclad-20261129.bak
```

After a reviewed source change, syntax-check it and install only that reviewed version. The source is `/home/charlie/echo-archives/deploy/echo-archives-offsite-backup.sh`; the unit runs `/usr/local/lib/echo-archives/echo-archives-offsite-backup.sh`. Preserve owner/mode and compare hashes. Example install sequence, to use only after the source has been changed and reviewed and after confirming the installed backup name does not exist:

```bash
bash -n /home/charlie/echo-archives/deploy/echo-archives-offsite-backup.sh
sudo test ! -e /usr/local/lib/echo-archives/echo-archives-offsite-backup.sh.ironclad-20261129.bak
sudo cp -a /usr/local/lib/echo-archives/echo-archives-offsite-backup.sh /usr/local/lib/echo-archives/echo-archives-offsite-backup.sh.ironclad-20261129.bak
sudo install -o root -g root -m 0750 /home/charlie/echo-archives/deploy/echo-archives-offsite-backup.sh /usr/local/lib/echo-archives/echo-archives-offsite-backup.sh
sha256sum /home/charlie/echo-archives/deploy/echo-archives-offsite-backup.sh
sudo sha256sum /usr/local/lib/echo-archives/echo-archives-offsite-backup.sh
```

The source patch must move `restic check` before `restic forget --prune` and ensure a failed check exits before both remote and local retention. The current service does not offer a verified no-retention first-run option. Do not execute it until the retention decision is approved or a separately reviewed no-retention mode has been added. Do not invoke `complete-pi-backup-setup.sh --repair-automation`; the prior audit says it creates backups, applies retention, starts services, and enables timers.

**Do not run** `systemctl start echo-archives-offsite-backup.service` until the installed script has been corrected and reviewed: the present script writes to the remote repository, restores inventory to staging, prunes Restic snapshots, prunes local copies, and publishes a success marker. The current service has no verified no-retention mode. After the check-before-prune correction, either get explicit owner acceptance that the first run will apply the documented retention policy, or add and review a no-retention mode under the same systemd sandbox before the first service run. Verify the new remote snapshot and restored inventory, then confirm the repository check succeeded before any retention. Only after those conditions pass may the approved daily schedule be enabled:

```bash
sudo systemctl enable --now echo-archives-offsite-backup.timer
sudo systemctl list-timers --all echo-archives-offsite-backup.timer
```

If first-run or monitoring fails, stop future scheduled runs while preserving all data:

```bash
sudo systemctl disable --now echo-archives-offsite-backup.timer
sudo systemctl show echo-archives-offsite-backup.timer -p ActiveState -p UnitFileState
```

Restore the saved script only after stopping the timer and reviewing service state:

```bash
sudo cp -a /usr/local/lib/echo-archives/echo-archives-offsite-backup.sh.ironclad-20261129.bak /usr/local/lib/echo-archives/echo-archives-offsite-backup.sh
sudo sha256sum /usr/local/lib/echo-archives/echo-archives-offsite-backup.sh
```

Never remove remote snapshots/markers as a rollback. The timer enable is root-required, creates recurring remote backup and retention operations, and needs explicit owner acceptance.

### Cleanup commands (owner-approved one path at a time)

For each candidate in Section 2, first confirm no active process uses it, the owner accepts the loss, and the rebuild/offline source works. Preflight path identity/mtime/owner/size immediately before action; do not use wildcard paths or combine candidates. Then run only the exact corresponding command in the inventory. `apt-get clean` is root-required; other listed commands are user-level. There is no exact rollback for deleted cache bytes—recover by package download/rebuild. Do not attempt deletion if the path changed, candidate use is unknown, or free-space estimate is inconsistent. Confirm with `df -hT /` after each individual cleanup.

### Final verification after approved changes

Run after all changes have been separately approved. These commands inspect state and health; they do not run application test suites or alter data.

```bash
sudo systemctl --no-pager --failed
sudo systemctl list-timers --all echo-archives-backup.timer echo-archives-offsite-backup.timer
systemctl --user show cordyceps.service roadreach.service -p ActiveState -p SubState -p Result -p NRestarts -p MemoryCurrent -p MemoryPeak -p MemorySwapCurrent -p TasksCurrent
sudo systemctl show caddy.service netdata.service daymark-web.service daymark-db.service echo-archives-backup.service echo-archives-offsite-backup.service -p ActiveState -p SubState -p Result -p NRestarts
sudo ss -H -lntup
sudo ufw status numbered
sudo nft -a list ruleset
df -hT /
swapon --show --bytes
cat /proc/pressure/memory
sudo -u echo-archives /usr/bin/node /srv/echo-archives/current/tools/check-database-backup.js --directory /var/backups/echo-archives
sudo stat -c '%y %s %n' /var/lib/echo-archives-monitoring/offsite-backup-success
sudo caddy validate --config /etc/caddy/Caddyfile
curl --fail --silent --show-error --max-time 10 --head https://echoarchives.net/
```

Also verify the remote Restic snapshot and a human-received alert using the approved backup/monitoring procedures. A green service state, local SQLite check, or public HTTP response alone does not prove offsite recovery or alert delivery.

## 9. Outstanding owner decisions

1. Is Jarvis intended to be publicly reachable only through Caddy? Current config strongly supports yes; confirm before changing its bind.
2. Should RoadReach have any remote clients? Current code/config supports localhost-only; if remote, define authentication and quota protections first.
3. Should Netdata be localhost-only or accessible from a specific Tailscale address? No public exposure recommended.
4. Is Daymark intentionally stopped, or should it be serving its public hostname?
5. Is port 25565 meant for public game access or tailnet-only? What owns 8080 and UDP 3478? Is the optional 41641 inbound rule worth direct-peer connectivity?
6. Is `echo-backup-pi` physically outside the host’s location/power domain, and who holds the Restic password and SSH key escrow?
7. Accept the current Restic and local retention policy, and is inventory restore sufficient for Echo recovery?
8. Should MongoDB remain on 7.0 with a supported OS, or should its owner plan a supported Noble-compatible major-version migration? MongoDB’s upgrade path requires separate backup/FCV sequencing.
9. Keep Netdata Edge/nightly or move to stable? Choose expected monitoring stability vs early fixes.
10. Which cache removals, if any, are acceptable after each owner/use check? Is offline rebuild/download available?
11. Which projects require independent offsite backup, and what RPO/RTO/data-retention scope is authorized?
12. What development workload latency is acceptable when concurrency is bounded? Numeric memory limits require measured peaks and this decision.

## 10. First actions checklist

1. Run the read-only root preflight for current listeners/firewall/Tailscale, backup/timer state, and package versions.
2. Confirm Jarvis should remain public through Caddy, then approve the loopback bind change and verify public proxy behavior.
3. Confirm Pi independence and credential escrow; correct the offsite check-before-prune order and perform one approved recovery run only after accepting its retention behavior (or after a verified no-retention mode is added).
4. Capture a Midas-excluding per-unit memory/swap breakdown, then isolate development concurrency before setting limits.
5. Refresh/simulate package updates; prioritize Chrome and Node security candidates, defer MongoDB until support is resolved, select Netdata channel, and plan the reboot.
6. Reconcile UFW/Tailscale rules against actual listeners and human-approved exposure; then decide Daymark state.
7. Only after root capacity/use checks, individually approve cache cleanup; confirmed reclaimable capacity remains zero at present.

**Final readiness:** **RED / remediation required before declaring resilient unattended operation.** The report establishes high user-session resource consumption, near-full swap, root storage pressure, potential Jarvis direct exposure, stale/unproven offsite recovery, a security-relevant update backlog, and unresolved firewall/service state. Several items require live host/root confirmation; no proposal in this report is represented as applied or fixed.

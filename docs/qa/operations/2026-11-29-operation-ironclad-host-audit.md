# Operation Ironclad — Complete Host and Infrastructure Audit

**Audit window:** 2026-11-29 01:47–02:07 CET  
**Scope:** the host environment and hosted projects visible from this audit session, with Echo Archives receiving deeper operational review.  
**Outcome:** no host, service, package, database, backup, network, or project changes were made. No backup or restore was run. No test suite was run. Secrets and database contents were not read.

## Executive summary

1. **Offsite recovery is not current or proven.** Echo’s daily local SQLite backup was fresh and passed integrity and foreign-key checks, but the last success marker is from 2026-08-31. The offsite timer is installed but has no enable symlink. The intended encrypted Restic destination is a Tailscale-connected Pi; its current reachability, snapshot inventory, physical independence, and separate credential escrow are unverified. The Continental archive is another copy on this host, not disaster recovery.
2. **Development workloads have caused repeated OOM kills.** Kernel and cgroup evidence records 246 OOM kills in UID 1000/user workloads and none in `system.slice` or Echo service cgroups. The largest named contributors at the audit snapshot were Chromium (~5.1 GiB), GNOME Terminal child scopes (~2.0 GiB), and the ChatGPT desktop app (~1.3 GiB). Historical OOM logs specifically identify Midas source-analysis/research jobs. Both 4 GiB swap files are active and collectively about 96–98% used.
3. **Root storage is over the configured alert threshold.** `/` is 468 GiB, 375 GiB used, 69 GiB available, and `df` reports 85%. Echo’s five-minute monitor fails every run at its 80% threshold. The biggest observed trees are `/home` (~249 GB allocated), `/srv` (~48.5 GB), and a changing `/tmp` snapshot (~25.6–30.1 GB allocated). Root-only paths and protected runtime trees were not fully measurable.
4. **Staging is separated for writes but shares the production Unix identity.** Both Echo services run as UID/GID `echo-archives` (994:982). The prepared isolation drop-in blocks three production data paths and is only in an untracked isolated checkout. It is useful defense-in-depth, but the shared UID still leaves same-UID process/environment access as a plausible confidentiality path. A dedicated staging account is the durable boundary.
5. **The host needs a controlled update/reboot and root-side verification.** Ubuntu 24.04.5 has 70 packages listed as upgradeable from cached indexes and a reboot-required marker; the running kernel is `7.0.0-38`, while `7.0.0-44` is installed. Runtime systemd, socket, DNS, firewall-rule, SMART, and protected-path details were partly blocked by the audit sandbox, so the report distinguishes direct observations from unresolved host checks.

**Readiness:** **Not ready to declare resilient unattended operation.** Echo’s measured service memory is modest and its local backup is healthy, but host loss would remove local backups and the Continental data, remote recovery is stale/unproven, the monitor is failing without confirmed human notification, and memory/storage headroom is weak.

## 1. Scope, method, and evidence limits

All commands were unprivileged and observational. The audit did not use privilege escalation, edit configuration, install/remove packages, start/stop/reload services, change timers, run migrations, perform tests, write backups, restore data, clean files, or change networking. No device-specific diagnostic was issued against the user-excluded drive; it is omitted from findings. One broad kernel-journal read incidentally returned entries that may reference it; those entries were not followed up, assessed, or used in this report.

Evidence labels used below:

- **Observed:** current file metadata, kernel/cgroup counters, command output, or journal records read during the audit.
- **Static:** checked-in or installed configuration, not proof that the corresponding runtime state is active.
- **Historical:** timestamped journal or success-marker evidence.
- **Inference:** a conclusion supported by the evidence but not directly verified at runtime.
- **Unknown:** access or evidence was insufficient to establish the state.

The shell ran inside a Codex desktop sandbox. `/proc/1` was the Codex sandbox process, `ps` exposed only sandbox processes, `systemctl`/`oomctl` could not connect to the system bus, `ip`/`ss` could not open netlink, the NVMe device node was absent, and several root-owned paths appeared as `nobody:nogroup` due to namespace mapping. These limits do **not** imply the host services, network, or hardware are absent or failed. Cgroup files and host journal records were visible and provide useful host-level evidence.

The shared Echo checkout was already dirty before this audit, with many modified/untracked product files. The audit preserved that work and added only this report. The existing `2026-11-29-infrastructure-operations-readiness.md` in the separate isolated checkout was left untouched.

## 2. Hardware and operating system

### Operating system and boot state

| Item | Observed |
|---|---|
| Distribution | Ubuntu 24.04.5 LTS (Noble), x86_64 |
| Kernel running | `7.0.0-38-generic` |
| Newer installed image | `/boot/vmlinuz-7.0.0-44-generic` (dated 2026-11-10) |
| Uptime at first sample | 50 days, 19 hours, 30 minutes |
| Reboot marker | Present, mtime 2026-11-27 07:01 CET; lists kernel and desktop/runtime package updates |
| Package updates | 70 entries from cached apt indexes on 2026-11-29; includes systemd, SQLite, Chrome, Node, MongoDB, Netdata, and Tailscale packages |
| Unattended upgrades | `/etc/apt/apt.conf.d/20auto-upgrades` enables daily package-list updates and unattended upgrades; runtime execution could not be queried through systemd |

The machine is running an older installed kernel and has a reboot-required marker. This is not proof that a particular exploit is present, but it leaves the system on an older kernel/runtime until a reviewed package update and maintenance reboot occur. Do not reboot until backup freshness and a maintenance window are confirmed.

The MongoDB apt source is explicitly `jammy/mongodb-org/7.0` while the OS is Noble. This may be intentional vendor packaging, but the suite compatibility/support policy needs confirmation before upgrading MongoDB packages.

### Hardware

| Component | Observed | Assessment |
|---|---|---|
| Platform | Lenovo Legion T530-28ICB; board 3704; Intel Cannon Lake PCH | BIOS vendor Lenovo |
| BIOS | `O4BKT13A`, 2020-02-20 | Firmware update availability could not be established; `fwupdmgr` could not reach its daemon |
| CPU | Intel Core i5-9400F; 6 cores/6 threads; 2.90 GHz base, 4.10 GHz max | CPU scaling read 3.90 GHz during one sample |
| Memory | 16,274,968 KiB total (~15.5 GiB usable) | DIMM layout/type/speed not available from this unprivileged view |
| GPU | NVIDIA GeForce GTX 1660 SUPER; kernel module bound | NVIDIA module version `580.178.04` loaded; `nvidia-smi` could not communicate in the sandbox. Ubuntu driver tooling lists `595-open` as recommended, but this is not a live upgrade recommendation |
| Network controllers | Intel Wireless-AC 8265 (`iwlwifi`); Realtek RTL8111/8168 Gigabit Ethernet (`r8169`) | Interface addresses/routes could not be queried |
| Secure Boot | Disabled | Do not enable without checking NVIDIA module signing and recovery path |

Current thermal readings: CPU package 67°C (reported high 82°C, critical 100°C), NVMe composite 53.9°C (critical 84.8°C), PCH 59°C, Wi-Fi 41°C. CPU thermal-throttle counters were nonzero (core 783,218; package 2,249,858); these are cumulative counters with no earlier baseline, so they show that throttling has occurred but not whether it is currently recurring. Current temperatures were below reported limits. No NVMe/MCE/EDAC/PCIe thermal warning entries were returned by the filtered kernel-journal query for the sampled period.

### Storage devices and filesystems

The system disk visible through the root mount is a Samsung NVMe device (`SAMSUNG MZVLB512HBJQ-000L7`, firmware `5M2QEXF7`), approximately 512 GB decimal. `/dev/nvme0n1p2` backs `/`; the mounted filesystem is ext4. The NVMe SMART health page could not be read because `/dev/nvme0n1` was not visible in this audit namespace. No SMART self-test or filesystem check was run. **Drive health is unverified, not presumed healthy.**

`/`, `/home`, `/srv`, `/var`, `/usr`, `/opt`, and `/root` resolve to the same root filesystem. `/tmp` is a bind view of a directory on that same ext4 filesystem, not separate capacity. `/mnt/continental-cloud` is a separate mounted ext4 filesystem with 604 GiB total, 100 GiB used, 498 GiB available (17%); its backing-device identity was not surfaced, and it remains on the same physical host according to the supplied operational context. It is not offsite protection. The sandbox exposed read-only mount flags for root and the Continental mount; those flags describe this audit’s mount namespace and are not used to claim the host mounts are read-only.

No inode pressure was observed: root used 3,425,856 of 31,195,136 inodes (~11%). Filesystem consistency could not be checked safely on the mounted root partition.

## 3. Storage analysis

### Capacity snapshot

At the `df` sample, `/dev/nvme0n1p2` showed 468 GiB total, 375 GiB used, 69 GiB available, and **85%** use. `statvfs` reported 501,864,161,280 bytes total, 402,616,913,920 bytes occupied (~375.0 GiB), and 73,678,721,024 bytes available (~68.6 GiB). The difference between 80.2% of total blocks and `df`’s 84.5–85% reflects ext4 reserved blocks (about 25.6 GB), which are not counted as user-available space.

One low-priority `du -x` snapshot measured 366,559,952,896 allocated bytes across readable root directories, about 36 GB below `statvfs` usage. `/root` was inaccessible and several protected production/Maproom directories could not be traversed. File churn between scans was measurable, particularly under `/tmp`; the `du` result is therefore a lower bound and time-local snapshot, not a reconciled total. Do not sum parent and child rows below.

| Root path | Allocated bytes | Apparent bytes | Notes |
|---|---:|---:|---|
| `/home` | 248,929,161,216 | 244,139,784,660 | Later home-only snapshot: 248,933,900,288 / 244,143,738,091 |
| `/srv` | 48,488,243,200 | 47,520,207,869 | Lower bound; some protected Echo and Maproom trees inaccessible |
| `/tmp` | 25,580,265,472 → 30,084,866,048 | 36,765,066,326 → 41,116,299,012 | Grew between scans; preserve provenance until checked |
| `/usr` | 22,283,735,040 | 21,404,301,464 | Includes installed application/runtime files |
| `/var` | 11,741,192,192 | 12,011,531,979 | Includes logs, app state, package caches |
| `/opt` | 695,951,360 | 590,182,829 | Chrome ~468 MB; The Open Web ~228 MB |
| `/boot` | 228,564,992 | Not captured | Kernel images and boot files |
| `/root` | 4,096 visible | Unknown | The directory contents were inaccessible; visible size is only a placeholder, not the real home total |

### Significant project data

The following are allocated/apparent bytes from one-pass `du` or exact file metadata. User files and databases were not opened or read for content.

| Path | Allocated / apparent bytes | Owner/mode and age | Interpretation |
|---|---:|---|---|
| `/home/charlie/midas-reality` | 55,978,541,056 / 55,120,973,508 | `charlie:charlie`, 0775; 2026-10-14 | Midas-named workspace/data; preserve |
| `/home/charlie/midas` | 33,507,926,016 / 32,680,953,872 | `charlie:charlie`, 0775; 2026-10-27 | Midas project; preserve |
| `/home/charlie/Desktop` | 30,759,698,432 / 30,748,081,717 | `charlie:charlie`, 0755; 2026-03-05 | User files; contents not inspected; preserve |
| `/home/charlie/Recovered-from-HDD` | 23,669,202,944 / 23,648,927,073 | `charlie:charlie`, 0750; 2026-05-16 | Recovered user data; contents not inspected; preserve |
| `/home/charlie/.cache` | 17,540,796,416 allocated in later cache scan | `charlie:charlie`, 0700; 2026-11-14 | Mixed app/build/browser caches; contains data that is not safely disposable |
| `/home/charlie/midas-preservation` | 12,018,024,448 / 12,017,905,831 | `charlie:charlie`, 0700; 2026-11-04 | Explicit Midas preservation data; preserve |
| `/home/charlie/.local` | 9,192,333,312 / 8,827,694,056 | `charlie:charlie`, 0700; 2026-09-30 | User application state/data; preserve pending attribution |
| `/home/charlie/spectre` | 6,627,393,536 / 6,559,193,068 | `charlie:charlie`, 0775; 2026-11-24 | Spectre project data; preserve |
| `/home/charlie/The-Echo-Archives` | 6,364,176,384 / 6,334,495,660 | `charlie:charlie`, 0775; 2026-09-09 | Echo-named archive/checkout; preserve pending relationship review |
| `/home/charlie/.codex` | 5,780,848,640 / 5,738,535,026 | `charlie:charlie`, 0700; active 2026-11-29 | Thread/history data; preserve |
| `/home/charlie/maproom-worktrees` | 5,443,350,528 / 5,084,492,269 | `charlie:charlie`, 0775; 2026-11-23 | Maproom worktrees/WIP; preserve |
| `/usr/share/ollama/.ollama/models` | 4,113,346,560 / 4,113,302,681 | `nobody:nogroup`, 0755; 2025-05-05 | Ollama model data; preserve |
| `/home/charlie/minecraft` | 4,207,316,992 / 4,199,700,991 | `charlie:charlie`, 0775; 2026-08-06 | Project/game data; ownership known, purpose not further verified; preserve |
| `/home/charlie/minecraft-origins` | 3,294,822,400 / 3,291,179,839 | `charlie:charlie`, 0775; 2025-10-31 | Project/game data; preserve |
| `/home/charlie/.npm` | 2,968,797,184 / 2,860,763,237 | `charlie:charlie`, 0775; 2026-07-16 | Package cache and `_npx`; cleanup only after offline-use check |
| `/home/charlie/sentinel` | 1,865,076,736 / 1,823,315,329 | `charlie:charlie`, 0775; 2026-11-25 | Sentinel project; preserve |
| `/home/charlie/snap` | 1,278,660,608 / 1,204,126,296 | `charlie:charlie`, 0700; 2025-07-01 | Snap user state; manage through Snap, preserve |
| `/home/charlie/.cargo` | 1,022,992,384 / 919,335,130 | `charlie:charlie`, 0775; 2026-11-24 | Rust toolchain/cache; may be required for offline builds |
| `/home/charlie/maproom` | 680,767,488 / 639,625,227 | `charlie:charlie`, 0775; 2026-11-19 | Maproom working tree; preserve |
| `/home/charlie/echo-archives` | 1,984,393,216 / 1,956,124,836 | `charlie:charlie`, 0775; dirty checkout | `.git` ~822 MB; images ~726 MB; `tmp` ~215 MB; preserve |

Midas detail: `/home/charlie/midas/data` is 31,423,574,016 allocated bytes. `data/midas.db` is 22,471,208,960 allocated / 22,471,180,288 apparent bytes, mtime 2026-11-17 02:59 CET, `charlie:charlie` mode 0644. `data/arena` is ~3.68 GB, `data/recordings` ~3.51 GB, and `data/backups` ~11 MB. The database, recordings, backups, and all Midas preservation archives are **Preserve**. No database contents were inspected.

Ollama has one model blob at `/usr/share/ollama/.ollama/models/blobs/sha256-ff82381e2bea77d91c1b824c7afb83f6fb73e9f7de9dda631bcdbca564aa5435`, 4,113,293,312 allocated / 4,113,289,152 apparent bytes, mtime 2025-05-05, mode 0644. Preserve as model data.

### `/srv`, `/tmp`, logs, and package/runtime caches

`/srv/echo-archives` measured at least 47,434,039,296 allocated / 46,485,499,831 apparent bytes. Its visible children include releases (~22.82 GB), runtime snapshots (~19.99 GB), and preflight (~4.63 GB). Several publisher/import-staging, artwork-backup, cover, and transaction directories were permission-denied, so these are lower bounds. The current production pointer is `releases/092faa604982ffd229fe0686157c4d275818e303`; staging points to `releases/b65d6060deafb76cc72b6de87a55df9a3737166f`. Preserve current and rollback releases/runtime until the deployment owner confirms retention eligibility.

`/srv/maproom` measured ~1.054 GB allocated / 1.035 GB apparent, with its backups directory inaccessible. `/home/charlie/maproom-worktrees` adds ~5.44 GB. Preserve worktrees and backups until branch/source relationships are reviewed.

Selected `/tmp` paths (allocated / apparent bytes; all `charlie:charlie`; no contents opened):

| Path | Allocated / apparent bytes | Mtime, mode | Classification |
|---|---:|---|---|
| `/tmp/midas-reality-staging-20261020` | 4,072,345,600 / 3,927,298,466 | Oct 20, 0775 | Midas staging/provenance; preserve |
| `/tmp/echo-phase31-stage-20261125` | 3,977,039,872 / 3,928,618,196 | Nov 25, 0775 | Echo release/staging artifact; preserve |
| `/tmp/echo-creator-refinement.nOjl9U` | 1,059,717,120 / 1,046,792,728 | Nov 25, 0775 | Echo review artifact; preserve |
| `/tmp/echo-archives-maintainer-overhaul` | 975,556,608 / 954,216,331 | Nov 26, 0775 | Echo branch/review artifact; preserve |
| `/tmp/echo-scraping-release-f8789975` | 943,525,888 / 924,251,003 | Nov 13, 0700 | Echo release artifact; preserve |
| `/tmp/echo-archives-autonomous-mission` | 907,210,752 / 890,404,023 | Nov 28, 0775 | Isolated Echo checkout with uncommitted changes; preserve |
| `/tmp/node-compile-cache` | 945,688,576 / 656,658,980 | Nov 27, 0755 | Rebuildable Node cache only if no consumer/offline need is confirmed |
| `/tmp/midas-reality-fullstore-candidate-c833200` | 388,341,760 / 373,815,264 | Oct 20, 0775 | Midas candidate artifact; preserve |
| `/tmp/pytest-of-charlie` | 618,094,592 / 610,397,430 | Nov 17, 0700 | Test output; preserve until no test/result need is confirmed |
| `/tmp/midas-frontier-arena-jobs-20261028T1402Z` | 55,177,216 / 8,638,011,478 | Oct 28, 0700 | Sparse Midas historical test output; preserve |
| `/tmp/midas-phase3-20261104` | 83,292,160 / 3,326,128,045 | Nov 5, 0700 | Sparse Midas historical test output; preserve |

The Midas sparse paths include a 7,516,192,768-byte apparent file with zero allocated blocks and a 3,221,225,472-byte apparent file with zero allocated blocks. These do not represent reclaimable multi-gigabyte disk space. Preserve them as Midas test history. `/tmp` changed by ~4.5 GB between scans; do not treat the snapshot as a stable cleanup target.

`/var/log` measured 2,947,461,120 allocated bytes. `/var/log/journal` accounts for 2,686,943,232 allocated bytes; the default namespace reports 2.0G via `journalctl --disk-usage`, with Echo and Netdata journal namespaces adding roughly 168 MB and 246 MB. `/etc/systemd/journald.conf.d/60-storage-management.conf` sets `SystemMaxUse=2G`, `SystemKeepFree=5G`, `SystemMaxFileSize=128M`, `MaxRetentionSec=60day`. The main journal is near its configured cap; no blind vacuum is recommended. Other large logs include `/var/log/syslog.1` (~81 MB) and `/var/log/mongodb/mongod.log` (~47.5 MB). The current local monitor contributes repeated failure entries every five minutes.

`/var/cache` is ~511,758,336 allocated bytes; `/var/cache/apt` ~416,051,200, of which `/var/cache/apt/archives` is ~283,975,680. `/var/lib/snapd` is ~4.99 GB (snap store ~3.80 GB); `/var/lib/flatpak` ~2.15 GB, mostly installed runtimes. These are not safe to prune by raw path. The Docker Snap data path `/var/snap/docker/common/var-lib-docker` is root-owned mode 0710 and could not be traversed. `docker system df` failed because Snap’s confinement lacks a capability in this sandbox; image/build-cache consumption remains unknown.

Open-file checks via `lsof` found no rows for selected Midas DB/model/sparse files, Echo Git pack, or selected staging directories, but `lsof` warned its view was incomplete; `fuser` was unusable. No candidate is proven unused from those checks.

## 4. Memory, swap, and OOM

### Current capacity and cgroups

At the first sample, `/proc/meminfo` showed 16,274,968 KiB total RAM and 7,909,788 KiB available. A later read showed ~8.4 GiB available. Host memory PSI varied: the first sample showed memory `some avg10=0.37`, `full avg10=0.36`; a later review was near 0.02%/0.02%. Thus pressure is episodic, not proven continuously acute at the final sample.

`/proc/swaps` showed both `/swapfile` and `/swap.img` active, each 4,194,300 KiB, both priority -1. At that sample 8,239,472 of 8,388,600 KiB was used (~98.2%, ~145 MiB free). A later cgroup read showed a somewhat larger but still very small free margin. Both files are mode 0600 and fully allocated. `/etc/fstab` contains both entries. Preserve this existing swap configuration; no reset/activation change was made.

Host cgroup snapshots varied during the audit. `user.slice` held ~10.8–12.1 GiB RAM and ~6.9–7.3 GiB swap; `system.slice` held ~1.7–1.9 GiB RAM. The user app slice was the largest allocation. Largest named user workloads at the first detailed sample:

| User cgroup | Current RAM | Current swap | Observed peak |
|---|---:|---:|---:|
| Chromium | ~5.07 GiB | ~1.13 GiB | ~6.12 GiB |
| GNOME Terminal aggregate | ~2.33 GiB | ~2.08 GiB | ~9.19 GiB |
| ChatGPT desktop | ~1.30 GiB | ~0.28 GiB | ~3.01 GiB |
| Firefox | ~0.53 GiB | ~0.92 GiB | ~1.88 GiB |

The terminal cgroup has nested child scopes; parent and child counters must not be added together. Exact command attribution for those terminal children was unavailable. These are desktop/development workloads, not Echo processes.

Echo production was ~0.18–0.19 GiB current, ~0.35–0.38 GiB peak, ~32 MiB swap; staging ~0.065–0.071 GiB current, ~0.37–0.40 GiB peak, ~58–62 MiB swap. Both had zero OOM kills. Cgroup `memory.max`, `memory.high`, and swap limits were `max`; no hard memory/swap cap protects system services or user workloads.

### OOM cause and attribution

`/proc/vmstat oom_kill` and user-slice `memory.events` report **246 OOM kills**. `system.slice` reports `oom=0`, `oom_kill=0`; Echo production and staging cgroups also report zero. The current-boot kernel journal contains 246 OOM kill records, all targeting UID 1000/user workload cgroups. The parsed workload mix includes:

- 217 `midas-veritas-source-analysis.service` Python kills;
- 8 `midas-reality-capacity.service` Python kills;
- 7 `midas-reality-research.service` Python kills;
- 2 `midas-api.service` uvicorn kills;
- the remainder includes Chrome/ChatGPT app scopes.

Recent direct examples: 2026-11-26 16:33, kernel killed ChatGPT with ~2.49 GiB anonymous RSS; 2026-11-27 00:12, Chrome with ~1.40 GiB anonymous RSS; 2026-11-27 22:41, ChatGPT with ~1.40 GiB anonymous RSS. `systemd-oomd` logs on Nov 10 show it killed a ChatGPT app scope after user-service memory pressure exceeded 50% for >20 seconds, then a Midas reality service under similar pressure. The default user service drop-in sets `ManagedOOMMemoryPressure=kill` and a 50% limit; the root slice uses `ManagedOOMSwap=auto`.

**Root cause supported by evidence:** repeated high-memory Midas analysis/research workloads plus large browser/desktop workloads within an unbounded user slice. This caused both userspace `systemd-oomd` kills and kernel OOM kills. There is no evidence in these records that Echo production caused the OOM kills. Memory leaks cannot be ruled out per Midas job, but the repeated workload names and task kills make concurrent workload pressure the direct observed trigger. Additional swap can defer a kill while making the system slower; it does not correct unbounded concurrency or oversized working sets.

### Resource-management proposal

1. Keep production services in system-level service cgroups, separate from desktop/build scopes; Echo already runs in `system.slice` and currently consumes little memory.
2. Establish per-project job concurrency limits for Midas analysis, browser automation, and builds. Run the heavy Midas jobs serially and avoid overlap with large browser sessions or model inference.
3. Capture service/scope `MemoryPeak`, swap, and PSI during a representative week before setting hard limits. Start with `MemoryAccounting`, `CPUWeight`, and a measured `MemoryHigh`; do not set arbitrary `MemoryMax` values. A hard cap that is too low will simply kill jobs or move pressure to another cgroup.
4. If a dedicated user slice is introduced, size its soft/high thresholds from observed peaks and reserve headroom for the OS, databases, proxy, and production services. Keep OOM notifications and test behavior before changing the distro’s existing user-slice OOM policy.

## 5. Backup and disaster recovery

### Echo local backup

The enabled-link directory contains `echo-archives-backup.timer`. The timer is daily at 03:15 with up to 15 minutes randomized delay and `Persistent=true`. Journals show successful runs through 2026-11-28 03:25 CET. Latest logged backup: `/var/backups/echo-archives/community-2026-11-28T02-24-59-124Z.sqlite`, 128,753,664 bytes (~122.8 MiB), about 22.4 hours old at the Nov 29 monitor samples. The monitor reported `integrity=ok`, zero foreign-key violations, 760 podcasts, 9 community profiles, 153 import candidates, and 2 discovery sources.

The backup implementation uses better-sqlite3’s online backup API, refuses overwrite, applies mode 0600, and checks SQLite integrity and foreign keys. This is a sound local-copy design. The directory `/var/backups/echo-archives` is mode 0750 and unreadable to the audit user, so file count, accumulated bytes, actual owner, and retention state were not enumerated. At ~123 MiB/day, retaining all copies could grow ~3.6 GiB per 30 days. Local retention is only invoked after verified offsite completion; the local timer does not prune.

### Echo offsite backup

Installed service/timer files match the checked-in sources. The timer is scheduled daily at 04:00 with 10 minutes randomized delay but has **no** symlink under `timers.target.wants`; the offsite unit has no journal entries since July. `/var/lib/echo-archives-monitoring/offsite-backup-success` records the last success at 2026-08-31 02:10:32Z. An Aug 11 readiness marker records a historical isolated restore/Restic check; it is not a current recovery point. Current SSH/Tailscale reachability, Restic snapshots, repository integrity, and retention contents are unverified.

The intended existing destination is encrypted Restic over SFTP to `echo-backup-pi:/home/echo-backup/echo-archives-restic` via Tailscale, using `/etc/echo-archives/pi-restic.env`, `/etc/echo-archives/pi-restic-password`, and `/root/.ssh/echo-archives-pi-backup`. Only paths and 0600 metadata were inspected; no secrets were read. The script does not back up its SSH key or Restic password. Separate escrow/custodian access has no evidence and is a full-host recovery blocker unless those credentials exist elsewhere.

The script performs SQLite checks, stages publication/runtime/config inventories, uploads an encrypted snapshot, restores and verifies the exact new snapshot inventory, then applies Restic retention, runs `restic check`, prunes local backups to 30 days with a 7-copy floor, and publishes a success marker. One ordering risk remains: `restic forget --prune` occurs **before** `restic check` (`deploy/echo-archives-offsite-backup.sh`, around lines 354–365). The new snapshot is verified before retention, but repository integrity should be checked before destructive pruning. Review/fix this ordering and its guard tests before re-enabling the schedule.

The existing setup script’s repair mode is mutating: it runs a backup, applies Restic retention/pruning, starts services, and enables the timer. Do not run it blindly. The separate Continental archive is on the same host. No whole-host or all-project offsite image was demonstrated.

### Other backup/retention services

- **Headscale:** daily timer enable link present; journal shows successful local tar backups through 2026-11-28 under `/var/backups/headscale`. No offsite copy was established.
- **Pulse:** daily timer enable link present; last logged SQLite backup succeeded 2026-11-28 under `/var/backups/pulse`. Five-minute health checks returned `status=ok` through 2026-11-29 02:05 CET. No offsite copy or restore test was established.
- **Continental Cloud:** `continental-cloud-cleanup.timer` runs daily at 03:30 and the Nov 27/28 jobs succeeded. Static code shows it deletes abandoned uploads older than 24 hours and Trash items past configured retention (default 30 days; runtime settings may override). This is intended retention, not a backup. Data is stored on `/mnt/continental-cloud`; no independent backup was verified.
- **Midas:** a `data/backups` directory (~11 MB) exists, but no current backup unit/verification/restore evidence was established. Preserve all Midas databases and preservation archives.
- Other project backup coverage is unverified; local folders are not counted as independent backups.

### Recovery scenarios and recovery-point limits

No current end-to-end recovery time has been measured. Times below are not claimed as tested.

| Scenario | What survives on current evidence | RPO/RTO limitation |
|---|---|---|
| Accidental Echo DB corruption | Latest verified local backup, if corruption is caught before later daily copies replace the useful point; older copies may exist but were not enumerated | Best demonstrated point is ~22.4h old; nominal daily RPO <24h. Restore time is unmeasured and requires a healthy host and operator action |
| Failed Echo deployment | Current/previous release trees and symlink-based deployment/rollback runbook are local; current prod pointer and separate staging pointer were observed | Likely minutes if release/runtime remain intact, but no measured rollback drill in this audit |
| Root filesystem failure | `/mnt/continental-cloud` is a separate mounted filesystem; Echo database/backups, projects, Docker data, and OS are on root | Local Echo backups fail with root. Separate mount may survive root-partition-only failure, but its device/independence was not identified |
| NVMe failure | Possible Continental mount only if it is physically on another device, which was not established; remote Echo destination may have older snapshots | SMART/health and same-device backup risk unresolved; no demonstrated current RPO beyond local copy |
| Complete host failure | Potential Restic Echo data on the Pi, last verified marker Aug 31; no full host image | Remote freshness ~90 days since last proof; credential escrow and Pi availability unknown; RTO unmeasured |
| Loss of machine and locally attached storage | Same possible Pi Echo copy only; Continental, Midas, Maproom, Sentinel, Spectre, and local Codex/project data have no proven independent copy in this audit | Recovery for non-Echo projects is unproven; likely manual rebuild/data loss; no honest RTO/RPO can be stated |

## 6. Monitoring and alerting

The enabled local monitor timer runs every five minutes. The latest logs at 01:46:52 CET show certificate checks passing and the local DB backup fresh/integrity-valid, followed by `FAIL: Production filesystem usage is 85%`. The corresponding oneshot exits 1, so systemd records a failed service. The source uses `MAX_DISK_PERCENT=80` and a low free-space critical floor. This is a real threshold breach, not a service outage.

The monitor checks production/Caddy/discovery state, local/public routes, TLS, backup freshness/integrity, and disk use. It does not check host memory/PSI/swap, expected mounts, general OOM trends, all projects, or meaningful offsite recovery. If the offsite timer is disabled, `check_offsite_backup_freshness` logs a warning and returns; this can allow a later overall PASS with no current offsite backup. The installed monitor file was inaccessible to this user, so installed inode behavior is unverified. The isolated candidate adds an 80% inode check; it is not installed and keeps the 80% disk failure behavior.

The local monitor logs to journald. No local service drop-in for external heartbeat/notification was found. `deploy/MONITORING_PLAN.md` describes Better Stack checks/heartbeat and intended notification ownership, but account configuration and a received human alert were not verified. A failed journal entry is not evidence that a person was paged.

Recommended state model:

- **Healthy:** checks run and data is available within freshness bounds.
- **Warning:** disk >80%, inode >80%, swap >80%, low free RAM sustained, or a noncritical job is late. Log and send a deduplicated human notification, but do not mark the oneshot failed solely for warning.
- **Critical:** disk >90% or <25 GiB free, missing required mount, failed health endpoint, failed DB integrity, backup beyond critical freshness, or sustained severe memory PSI/OOM increase. Alert and exit nonzero.
- **Unknown/unavailable:** probe failed or state cannot be read. Never treat unavailable monitoring as healthy.

Starting thresholds should be tuned against observed growth and production headroom. Alert delivery needs an explicit owner, deduplication/cooldown, and a failure-notification test. Repeated five-minute threshold failures currently add noise without confirmed escalation.

## 7. Echo production and staging

Production unit `/etc/systemd/system/echo-archives.service` and staging unit `/etc/systemd/system/echo-archives-staging.service` match their checked-in deploy sources. Both run as `echo-archives:echo-archives` (UID/GID 994:982), use `ProtectSystem=strict`, `ProtectHome=read-only`, `PrivateTmp`, `PrivateDevices`, `NoNewPrivileges`, an empty capability set, `ProtectProc=invisible`, and explicit write allowlists. They have restart-on-failure and start-limit controls. These are solid baseline controls.

Production uses `/srv/echo-archives/shared/env/production.env`, DB `/var/lib/echo-archives/community.sqlite`, loopback port 3010 and health port 4010. Staging uses `/srv/echo-archives/shared/env/staging.env`, DB `/var/lib/echo-archives-staging/community.sqlite`, loopback port 3011 and health port 4011. Staging disables discovery/public analytics/Archivist work and has its own runtime paths. The production database metadata is mode 0640; environment files are mode 0600. Their owner IDs are remapped in this view, so actual host ownership must be checked by root. No secret values were read.

Same UID means the staging process shares filesystem identity with production. `ProtectSystem=strict` restricts writes but does not make other files unreadable. The candidate `/tmp/echo-archives-autonomous-mission/deploy/echo-archives-staging-isolation.conf` masks the production DB directory, backup directory, and production runtime, then adds unreadability assertions. It is not installed and is outside the registered git worktree list. It materially blocks those three paths when applied, but it does not mask the production environment path or same-UID `/proc/<pid>/environ` access. Treat it as defense-in-depth, not complete isolation. Durable fix: a distinct staging service account/group, reviewed DAC/ACL ownership for staging state, and a verification that sibling process environments are not visible.

Caddy’s current config validates (`Valid configuration`) with a formatting warning at line 249. Echo canonical host `echoarchives.net` proxies to `127.0.0.1:3010`, permits Cloudflare peer ranges, applies HSTS, and removes `Server`; `www` redirects and the legacy Continental Echo host redirects to canonical. No staging hostname is configured. Actual listeners/routes could not be checked. Caddy’s validate attempted an active health check to another configured local backend at `127.0.0.1:3005`, which the sandbox blocked; this is not a host-side failure result.

The Caddyfile also contains routes for Continental, Grimoire, Vanguard, Blueprint, Contact, Pulse, Status, Aegis, Daymark, Open Web, Maproom, and other hosts. The Echo Caddy blocks do not themselves configure access logs or request-body limits; whether application-level headers/limits cover them was not verified here. Add bounded access logs only after privacy/retention ownership is decided.

Continental’s Compose configuration maps host loopback `127.0.0.1:8790` to container port 8787 and mounts `/mnt/continental-cloud` as `/storage`; the container listens on `0.0.0.0` internally but is host-loopback published. `.env` metadata is 0600; values were not read. A separate Caddy route uses host port 8787 for a Grimoire-named host; the relationship between that upstream and this Compose service is not proven and should be checked against root-side listeners before any route change.

## 8. Systemd, timers, and background workloads

`systemctl` list/status queries were blocked by the sandbox, so current active/failed/enabled state is not claimed solely from unit files. Host cgroup counters and timestamped journals provide partial runtime evidence. The observed active system cgroups included Echo production/staging, Caddy, Netdata, RustDesk, MongoDB, Ollama, Docker, Blueprint, Vanguard bot, Headscale, Pulse Collector, Contact, Grimoire, Status, Tailscale, and standard system services. User-session cgroups included Sentinel and Continental ID auth. No Maproom, Spectre, or Midas-reality service cgroup was present in the sampled active list; this is not proof of absence because the audit’s systemd view was blocked. Journals show historical Midas analysis services and recent Midas OOM kills.

Notable unit-file/timer evidence:

| Unit/task | File-level state/evidence |
|---|---|
| Echo production and staging | Unit files installed; cgroups currently have small memory footprints; latest service health not directly queried through systemd |
| Echo local DB backup | Timer enable link present; daily success through Nov 28 |
| Echo local monitor | Timer enable link present; repeated five-minute exit-1 due disk threshold |
| Echo discovery | Timer link present; latest run Nov 29 02:04 reports no sources due |
| Echo offsite backup | Unit/timer installed; no enable link; no recent journal run |
| Continental cleanup | Daily 03:30 timer link present; Nov 27/28 success; intended retention deletion described above |
| Headscale backup | Daily timer link present; Nov 28 local tar success |
| Pulse backup/healthcheck | Daily backup timer link present; Nov 28 backup success; 5-minute healthcheck returned OK through 02:05 Nov 29 |
| MongoDB log archive | Timer link present; actual last run not verified |
| apt timers | Daily update/upgrade timer enable links present; reboot marker remains |
| systemd-oomd | Installed and cgroup present; journal confirms historic kills; its default user pressure policy is active in config |

System cron includes certbot, e2scrub, sysstat, apt compatibility, logrotate, and standard maintenance tasks. User crontab access was denied. Failed-unit list, duplicate schedules, exact restart counts, and root-owned cron entries need the privileged read-only pass below.

Other resource samples: Netdata ~0.31 GiB, RustDesk ~0.26 GiB, Status ~0.18 GiB, Docker daemon ~0.07 GiB plus one container scope ~0.05 GiB, MongoDB ~0.06 GiB, Ollama ~0.012 GiB, Sentinel ~0.072 GiB, and Continental ID auth ~0.058 GiB. These are point-in-time cgroup charges, not lifetime averages. The Ollama model was on disk but the service was not holding a large model in RAM at the sample. Pulse health was green. The daily Continental cleanup can permanently delete expired user Trash after its retention window; verify that its effective policy is understood.

## 9. Security assessment

### Confirmed controls

- SSH config sets `PermitRootLogin no`, `PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `PubkeyAuthentication yes`, and `AllowUsers charlie`. `~charlie/.ssh` is 0700 and `authorized_keys` 0600. X11 forwarding is enabled. Effective `sshd -T` could not complete in the sandbox because host keys were unavailable there.
- UFW config says `ENABLED=yes`, IPv6 enabled, default INPUT/FORWARD DROP and OUTPUT ACCEPT. Kernel journal has UFW block entries. Actual allow rules/runtime nftables state were inaccessible.
- AppArmor kernel support reports enabled. Secure Boot is disabled.
- Echo units have strong systemd sandboxing. Production env/backup credentials were not read. Echo secret files under `/etc/echo-archives` report mode 0600 in the namespace; actual owner mapping needs root confirmation.
- Caddy trusts explicit Cloudflare proxy ranges, enables strict SNI, gates Echo traffic to Cloudflare peers, applies HSTS, and strips the Server header.

### Risks and unknowns

- `charlie` is in `sudo` and `adm`. Some unrelated hosted services run as `charlie` (including Continental Dashboard auth and Pulse), so compromise of those services may inherit access to the interactive user’s files and sudo capability. Dedicated service users are preferable. Exact sudoers grants, including `/etc/sudoers.d/echo-publisher`, were unreadable; root must run `visudo -c` and inspect policy without copying secrets into a shared report.
- Caddy, MongoDB, Ollama, Netdata, sshd, and backup units receive high static exposure scores from `systemd-analyze security --offline`; these are unit-hardening heuristics, not proof of vulnerability. Review service-specific tradeoffs and sandboxing rather than blindly applying generated recommendations.
- The Caddyfile exposes multiple public vhosts. Host firewall allow rules and actual listening sockets were not visible, so public exposure cannot be fully enumerated.
- MongoDB package metadata comes from the Jammy vendor suite on Noble; confirm support and pinning intent.
- No dependency advisory scan or application penetration test was run as part of this host audit.

## 10. Network, DNS, and connectivity

`/etc/resolv.conf` points to systemd-resolved’s local stub at `127.0.0.53`; the resolved service cgroup is present. `resolvectl`, `ip`, and `ss` failed in the sandbox, and `getent` returned no address records from this execution context. This could be sandbox network isolation or a host resolver issue; the host’s uplink DNS and routing are **unknown**.

UFW configuration and Caddy virtual-host policy are described above. Echo’s public host is intended to be Cloudflare-only at the reverse proxy. The staging backend is statically configured for loopback ports 3011/4011, with no staging Caddy hostname. Tailscale/Headscale services are present in cgroups, but Pi backup connectivity was not tested. Do not infer a route, DNS, firewall, or certificate failure from this sandbox’s blocked netlink/system bus.

## 11. Project resource and hosting inventory

| Project | Disk footprint observed | Runtime/backup/dependency evidence |
|---|---|---|
| Echo Archives | `/srv/echo-archives` ≥47.43 GB allocated; checkout 1.98 GB; local DB 128.8 MB | Production/staging active cgroups ~0.18/0.065 GiB; local DB backup verified; offsite stale/unproven; Caddy loopback proxy |
| Maproom | `/home/charlie/maproom` 0.68 GB; worktrees 5.44 GB; `/srv/maproom` ≥1.05 GB | No Maproom service cgroup identified; Caddy host configured; server backup directory inaccessible |
| Continental Cloud/archive | `/mnt/continental-cloud` 100 GB used of 604 GB; app source ~125 MB | Same-host storage; Docker container/service and daily cleanup; no independent data backup evidence |
| Sentinel | `/home/charlie/sentinel` 1.87 GB | User service cgroup ~72 MiB current / 125 MiB peak; no project backup evidence found |
| Spectre | `/home/charlie/spectre` 6.63 GB | No active service cgroup observed; local project artifacts; no independent backup evidence found |
| Midas | `/home/charlie/midas` 33.51 GB; `midas-reality` 55.98 GB; `midas-preservation` 12.02 GB; additional Midas-named workspaces and caches | Historic OOM concentration is in Midas analysis services; DB/preservation are explicit preserve data; backup/restore freshness unverified |
| Ollama | Model store 4.11 GB | Service cgroup ~12 MiB at sample; one model blob. No current inference-sized RAM allocation observed |
| MongoDB | `/var/lib/mongodb` ~2 MB visible; log ~47.5 MB | Service cgroup ~63 MiB; Jammy apt source on Noble requires verification; local data backup not verified |
| Docker | Snap data path inaccessible at mode 0710; exact image/cache size unknown | Docker daemon ~74 MiB and one container ~54 MiB; no prune/df could be performed |
| Headscale | Backup files under `/var/backups/headscale` | Daily local tar success Nov 28; offsite/restore unverified |
| Pulse | project under `/home/charlie/pulse`; backup under `/var/backups/pulse` | Daily backup success Nov 28 and periodic health OK Nov 29; offsite/restore unverified |
| Additional services | Daymark, Blueprint, Contact, Grimoire, Status, Vanguard bot, Open Web, Dashboard auth, Aegis, Netdata, RustDesk | Unit files/Caddy routes exist; per-project backup coverage and live public listeners need root-side reconciliation |

The largest resource conflict is not production Echo: user-session workloads occupy most measured RAM and nearly all swap; `/home`, temporary artifacts, release/runtime trees, Midas data, and local model/browser/package caches occupy most storage. Continental’s host-mounted archive and local backups share the host failure domain.

## 12. Operational files and script review

- `deploy/echo-archives-backup.service` uses a dedicated user, read-only source paths, and a specific writable backup directory. `tools/backup-database.js` uses online SQLite backup and refuses overwrite; `tools/check-database-backup.js` checks integrity/FKs/freshness/mode.
- `tools/prune-local-backups.js` is dry-run by default; apply requires `--offsite-verified`, defaults to 30 days, and keeps at least seven copies. No pruning was run.
- `deploy/echo-archives-offsite-backup.sh` includes freshness, copy comparison, encrypted Restic, inventory restore/verification, retention, repo check, and atomic success-marker gates. Review the `forget --prune` versus `restic check` order before reactivation.
- `deploy/check-echo-archives-production.sh` fails nonzero above 80% disk. Its disabled-offsite path is warning-only. The inode-enabled version is only in the isolated untracked candidate checkout and is not installed.
- `deploy/echo-archives-staging-isolation.conf` is present only in `/tmp/echo-archives-autonomous-mission`; its three path masks are valid defense-in-depth but incomplete for same-UID process/env separation.
- `deploy/MONITORING_PLAN.md` describes Better Stack and local alerts but is a plan, not proof that account checks or notifications are configured.
- `/etc/systemd/journald.conf.d/60-storage-management.conf` sets bounded size/age settings; current namespace totals need periodic review, not blind vacuum.
- `continental-cloud-cleanup.service` invokes `node dist/cli.js cleanup`; source shows abandoned-upload cleanup (default 24h) and expired Trash cleanup (default 30 days, possibly runtime-configured). It is a scheduled data deletion path. No command was run.
- No tests, benchmarks, database integrity command against live DB, backup creation, full restore, filesystem check, SMART self-test, or service restart was performed.

## 13. Prioritized findings

There are no confirmed P0 findings. P1 findings represent serious recovery, availability, or isolation risks; P2 findings need planned remediation; P3 findings are maintenance/optimization.

### P1 — F-01: Echo offsite recovery is disabled/unproven

- **Description/evidence:** Offsite timer enable symlink missing; last success marker 2026-08-31; no recent offsite journal entries. Current Pi/Restic snapshots, connectivity, repo check, physical independence, and credential escrow unverified.
- **Root cause:** The intended timer is installed but not enabled; recovery credentials are not included in Restic and no separate escrow evidence exists.
- **Impact:** Root/NVMe/host loss removes the verified local database copy. Full Echo recovery may depend on a ~90-day-old last proof and credentials that may be on the failed host.
- **Recommended solution:** Verify Pi identity/physical independence, credential escrow, target reachability and latest snapshots; move `restic check` before `forget --prune`; run the existing gated service once, verify the restored inventory, then enable the existing timer. Rehearse a full isolated restore quarterly.
- **Root required:** Yes for installed service/script, credentials, Restic repository, and timer; source-order fix requires a reviewed code change.
- **Dependencies:** Independent credential escrow, current local backup, Pi reachable, retention/order review, and restore acceptance.
- **Risk:** Pruning can remove older snapshots; timer activation can start a due persistent job. Do not enable before the manual run and integrity checks pass.
- **Verification:** Success marker timestamp, service `Result=success`, snapshot visible, `restic check`, inventory compare, and a documented isolated restore.
- **Rollback:** Disable the timer and leave remote snapshots intact. Restore the backed-up script/unit if a configuration change is rejected; do not delete the last known remote snapshot.

### P1 — F-02: User-slice OOM kills and nearly exhausted swap

- **Description/evidence:** 246 kernel OOM kills in UID 1000/user workloads; 0 in system.slice/Echo cgroups. 217 kills from Midas source-analysis, plus Midas capacity/research and Midas API jobs. Swap was 96–98% used. Large GUI app scopes held multiple GiB.
- **Root cause:** Repeated high-memory analysis jobs and concurrent desktop/browser/development workloads in cgroups without hard memory or swap limits. OOMD’s default user-slice pressure policy also kills user apps.
- **Impact:** Development tasks and desktop applications are killed; swap pressure may cause severe latency. Future workload spikes can affect service headroom even though Echo has not been an OOM victim in the sampled records.
- **Recommended solution:** Limit Midas analysis concurrency first, schedule heavy builds sequentially, keep inference/browser automation from overlapping peak work, then collect representative peaks and add a measured soft `MemoryHigh`/resource policy to development scopes. Do not add arbitrary hard caps or assume more swap solves this.
- **Root required:** No for concurrency/scheduling; yes for persistent systemd slice/policy changes.
- **Dependencies:** Representative workload profiling and a reserve budget for OS/database/proxy.
- **Risk:** A low limit may throttle or kill jobs; changing OOMD policy could move kills to production/other services.
- **Verification:** Compare cgroup peak/swap/PSI and OOM counters over a representative week; confirm no new system.slice OOMs.
- **Rollback:** Remove only the new reviewed slice/drop-in and reload systemd; return jobs to the prior schedule. Keep the existing swap files untouched.

### P1 — F-03: Root storage threshold is failing, with no confirmed human alert

- **Description/evidence:** Root `df` 85%, 69 GiB available; monitor threshold 80%, repeated five-minute service exit 1. The monitor logs to journal; external notification delivery is not proven. `/tmp` changed by ~4.5 GB across scans.
- **Root cause:** Growth in user/project data, Echo release/runtime history, logs, and generated artifacts exceeds the monitor’s configured warning/failure line; cleanup ownership/retention is unresolved.
- **Impact:** Less deployment/rollback headroom and risk of ENOSPC during backup, build, or update. Repeated failures can become noisy without an actionable alert.
- **Recommended solution:** Root-side one-pass size reconciliation, owner review of the cache candidates in Section 14, then reclaim only verified generated caches. Keep Midas, databases, backups, Continental data, Codex history, and rollback assets. Make disk warning successful-but-alerting; reserve critical failure for materially lower free space.
- **Root required:** Root for protected directories and apt cache; user-level cache cleanup does not require root.
- **Dependencies:** Open-file/process checks, backup freshness, project owner verification, alert recipient/provider verification.
- **Risk:** Blind cleanup can destroy project or recovery history; raising the threshold without alerting hides capacity risk.
- **Verification:** Recheck `df`, directory totals, backup service, and alert receipt after individually approved actions.
- **Rollback:** Removed package/browser/build caches can be downloaded/rebuilt but are not file-restorable; never remove backup or release directories as a rollback shortcut.

### P1 — F-04: Production and staging share a Unix identity

- **Description/evidence:** Both units use `echo-archives` UID/GID 994:982. Write allowlists are distinct, but `ProtectSystem=strict` is not a confidentiality boundary. Candidate masks DB/backups/production runtime only. Same-UID `/proc/<pid>/environ` remains plausible.
- **Root cause:** Staging was given separate DB/runtime paths but reuses production’s service account.
- **Impact:** Staging compromise could plausibly read production files or secrets/process environment and pivot into production data.
- **Recommended solution:** Create a dedicated staging user/group; set ownership/ACLs for staging state and secret file; retain the candidate path masks as defense-in-depth; test sibling-process environment visibility and staging smoke after the change.
- **Root required:** Yes.
- **Dependencies:** Inventory current production/staging ACLs, account creation, deployment service/secret ownership, and a maintenance window.
- **Risk:** Incorrect ownership can prevent staging startup or publication. The candidate alone does not close the same-UID gap.
- **Verification:** `systemd-analyze verify`, staging starts/health passes, staging cannot read production DB/backups/runtime/env, production remains healthy.
- **Rollback:** Restore the saved staging unit/drop-in and original ACLs/account mapping; restart staging only after `daemon-reload`.

### P1 — F-05: Pending reboot and unapplied package updates

- **Description/evidence:** Reboot-required marker from Nov 27, running kernel `7.0.0-38`, installed `7.0.0-44`; 70 cached apt-index upgrades, unattended upgrades configured.
- **Root cause:** Newer kernel and system/runtime packages are installed or available but the host has not rebooted/reconciled the update queue.
- **Impact:** New kernel fixes are not active; service/runtime security and reliability may lag. A reboot without backup/capacity checks could interrupt hosted projects.
- **Recommended solution:** Refresh package metadata, simulate the upgrade, resolve the MongoDB suite compatibility question, review apt changes, ensure local+offsite backup state, then apply updates in a maintenance window and reboot.
- **Root required:** Yes.
- **Dependencies:** Backup verification, package source review, disk headroom, service-owner maintenance window.
- **Risk:** Package changes may restart services or require rollback; reboot disrupts every hosted app.
- **Verification:** `uname -r`, reboot marker absent, apt queue reviewed, all units/timers/health checks pass.
- **Rollback:** Select the previous installed kernel at boot if the new kernel fails. Package rollback is not automatic; use the reviewed apt/dpkg history and known-good package versions.

### P1 — F-06: Host-wide and Continental/Midas recovery is not demonstrated

- **Description/evidence:** Local backups (Echo, Pulse, Headscale) are on this host; Continental’s 100 GB archive is on a same-host mount; Midas databases/preservation data are on local storage; no complete system/project offsite image was established.
- **Root cause:** Recovery architecture is mostly project-local and local-disk based; only Echo has an intended remote Restic path, whose freshness is unverified.
- **Impact:** Full host or machine loss can remove the OS, project data, Continental archive, local backups, and development history together.
- **Recommended solution:** Extend the existing approved offsite architecture only after identifying each project’s explicitly authorized destination and encryption/restore method; keep the Continental same-host mount separate from the definition of offsite. Add one restore rehearsal and recovery dependencies per project.
- **Root required:** Yes for protected data and root service state; project owners must decide backup scope and retention.
- **Dependencies:** User decision on which project data must be recoverable and whether external destinations already exist. Do not invent a new provider.
- **Risk:** Backup can expose private data or retention can prune valuable archives if scope is wrong.
- **Verification:** Per-project snapshot inventory, integrity checks, and successful isolated restore.
- **Rollback:** Disable only the new schedule; retain all existing local and remote copies. Do not prune a source before restore acceptance.

### P2 — F-07: NVMe and filesystem health are unverified

- **Description/evidence:** NVMe model/firmware visible through sysfs, but SMART access failed because the device node was not visible. No filesystem check was run on mounted root. Temperatures were below thresholds; thermal-throttle counters are nonzero without baseline.
- **Root cause:** Audit sandbox restrictions prevent block-device health reads; existing monitoring does not prove SSD wear/media health.
- **Impact:** Latent SSD failure could invalidate root and all same-disk backups.
- **Recommended solution:** Root reads SMART data for the known root NVMe only; schedule filesystem check from rescue/live environment if needed. Add trend-based temperature/media-error monitoring after establishing a baseline.
- **Root required:** Yes; offline filesystem check also requires the partition unmounted.
- **Dependencies:** Verified independent backup before device maintenance.
- **Risk:** Do not run fsck on mounted root or start a destructive hardware test.
- **Verification:** SMART health/error log, kernel NVMe log, and offline ext4 check result.
- **Rollback:** No configuration rollback for read-only diagnostics; stop if the device reports errors and follow a separately approved recovery plan.

### P2 — F-08: Runtime firewall, sockets, failed units, and DNS remain unverified

- **Description/evidence:** UFW config says enabled/default DROP; Caddy config validates and gates Echo to Cloudflare ranges. `ip`, `ss`, `resolvectl`, systemctl bus calls, and UFW/nft runtime access failed in the sandbox.
- **Root cause:** The audit process is namespaced and lacks required bus/netlink privileges.
- **Impact:** Actual public listeners, firewall allow rules, failed services, DNS uplink, and staging exposure are not proven.
- **Recommended solution:** Run Section 15A root-side diagnostic bundle; compare actual listeners with Caddy upstreams and expected routes; investigate MongoDB/other databases for non-loopback listeners.
- **Root required:** Yes for full process/listener/rule visibility.
- **Dependencies:** None beyond authorized root shell.
- **Risk:** Diagnostic only. Do not edit UFW/DNS/routes from a guessed listener list.
- **Verification:** Reconcile `ss -lntup`, `ufw status verbose`, `nft list ruleset`, `ip route`, and `resolvectl status` against approved service map.
- **Rollback:** None for diagnostics.

### P2 — F-09: MongoDB apt suite and non-Echo service accounts need review

- **Description/evidence:** MongoDB packages use Jammy repo metadata on Noble; some hosted app services run as `charlie`, who is in sudo group. Static systemd security scores are high for several daemons.
- **Root cause:** Vendor-suite and service-account choices have not been reconciled against the current host design.
- **Impact:** Cross-suite packages may create compatibility/support risk; a service compromise under the interactive sudo-capable user has broader reach than a dedicated service identity.
- **Recommended solution:** Confirm vendor support before MongoDB update; migrate long-running apps from `charlie` to dedicated users in separately reviewed changes; audit actual sudoers and required capabilities.
- **Root required:** Yes for account/unit/package configuration.
- **Dependencies:** Application-specific file permissions and secret ownership inventory.
- **Risk:** Account changes can break services; package replacement can change data format/runtime.
- **Verification:** Supported repository suite, service starts under least privilege, expected paths only, no new listener.
- **Rollback:** Save units/ACLs and package versions before each change; revert only the affected service.

### P2 — F-10: Monitor lacks severity/unknown semantics and confirmed alert path

- **Description/evidence:** 80% disk threshold exits 1; disabled offsite timer warns and can still pass; no memory/PSI/swap/mount checks; no verified human alert receipt.
- **Root cause:** The installed local monitor is primarily a journal health script and its external monitoring setup remains a plan.
- **Impact:** Warning conditions look like failed services, disabled monitoring can be treated as healthy, and operators may not see a real failure.
- **Recommended solution:** Implement severity/unknown states, add memory pressure/swap/OOM/mount/offsite checks, deduplicate warning/critical notifications, verify a human receives a test alert, and make unknown critical dependencies fail closed.
- **Root required:** Root to install the script/units/credentials; source changes require a reviewed code change.
- **Dependencies:** Alert owner/provider, thresholds, secret handling, and integration test.
- **Risk:** Bad thresholds can spam or hide events; do not create a timer until a delivery test passes.
- **Verification:** Simulated warning/critical/unavailable conditions and receipt evidence.
- **Rollback:** Restore the backed-up monitor script/unit/drop-in and disable only the new integration if it creates noise.

### P2 — F-11: Several project data paths have scheduled retention deletion without independent backup evidence

- **Description/evidence:** Continental cleanup runs daily and permanently deletes abandoned uploads and Trash beyond policy; Continental storage is ~100 GB on this host. Midas backup evidence is only a local directory; Maproom backups are unreadable; no complete independent restore proof exists.
- **Root cause:** Retention automation is active while off-host recovery for those projects is not demonstrated.
- **Impact:** A user mistake or policy/configuration error may become unrecoverable once retention expires.
- **Recommended solution:** Verify each project’s retention settings and backup/restore coverage before changing retention; document owner, RPO, and restore process.
- **Root required:** Root for protected files/system units; project owners for scope/policy decisions.
- **Dependencies:** Project-level backup inventories and restore acceptance.
- **Risk:** Turning off cleanup may grow storage; changing retention may permanently delete user data.
- **Verification:** Dry-run/doctor/report of expired items and a successful restore rehearsal.
- **Rollback:** Restore only the prior config if changed; expired/deleted user data cannot be restored without a backup.

### P3 — F-12: Rebuildable caches can be reviewed for modest cleanup after verification

- **Description/evidence:** Candidate caches include Playwright, npm, pip, Go build, Node compile, and apt archives. No candidate was proven unused. Midas/Codex/runtime/model/release data is excluded.
- **Root cause:** Build/browser artifacts and package caches accumulate across projects.
- **Impact:** Potentially ~12 GB of candidate cache footprint is present, but actual reclaim is unconfirmed and offline rebuild may be costly.
- **Recommended solution:** Use Section 14 preconditions and remove only individually confirmed, regenerable caches. Never add a bulk temp-directory prune.
- **Root required:** Only apt archives; user-owned cache paths do not require root.
- **Dependencies:** No active consumer, rebuild/re-download path, and no offline retention need.
- **Risk:** Cache deletion slows/fails offline builds; some directories named “cache” contain project artifacts and must be preserved.
- **Verification:** Recheck exact path sizes and run a normal dependent build only after the owner authorizes it.
- **Rollback:** Re-download/rebuild where possible; there is no exact rollback for deleted cache bytes.

## 14. Cleanup inventory and recoverable storage

**Confirmed safe-to-remove now: none.** All candidates below need an owner/use/offline check. The measured candidate sizes are theoretical ceilings, not confirmed free space. No cleanup was performed.

| Candidate | Measured allocation; mtime/owner/mode | Class | Exact proposed command | Preconditions, loss, recovery |
|---|---|---|---|---|
| `/var/cache/apt/archives` | 283,975,680 B (~270.7 MiB); directory mtime Nov 28; root-owned namespace, 0755 | Cleanup after verification | `sudo apt-get clean` | Confirm no apt/dpkg operation active and no offline `.deb` retention need. Removes downloaded package archives only, not installed packages. Cache can be downloaded again; no exact cache rollback. |
| `/home/charlie/.cache/ms-playwright` | 6,375,727,104 B; mtime Nov 17; `charlie:charlie` 0775 | Cleanup after verification | `rm -rf -- /home/charlie/.cache/ms-playwright` | Confirm no active Playwright/browser job and each project can reinstall its pinned browser. Loss: browser binaries; recovery through the relevant project’s locked Playwright `npx playwright install`. No local rollback. |
| `/home/charlie/.npm` | 2,968,797,184 allocated / 2,860,763,237 apparent; mtime Jul 16; `charlie:charlie` 0775 | Cleanup after verification | `npm cache clean --force --cache /home/charlie/.npm` | Confirm no npm/npx work and package downloads are available; preserve if offline. Loss: package download cache; redownload via project install. Actual reclaim may be less than total due `_npx` state. |
| `/home/charlie/.cache/pip` | 489,635,840 B; mtime Oct 15 2025; `charlie:charlie` 0775 | Cleanup after verification | `python3 -m pip cache purge` | Confirm no pip operation/offline wheel need. Recreate by downloading packages. |
| `/home/charlie/.cache/go-build` | 287,576,064 B; mtime Oct 20; `charlie:charlie` 0775 | Cleanup after verification | `go clean -cache` | Confirm no Go build and rebuild time acceptable. Cache regenerates from source. |
| `/tmp/node-compile-cache` | 945,688,576 allocated / 656,658,980 apparent; mtime Nov 27; `charlie:charlie` 0755 | Cleanup after verification | `rm -rf -- /tmp/node-compile-cache` | Confirm no Node process references it (`lsof`/process environment) and it is only a compile cache. Regenerates, but may slow first builds. |
| `/tmp/pytest-of-charlie` | 618,094,592 allocated / 610,397,430 apparent; mtime Nov 17; `charlie:charlie` 0700 | Cleanup after verification | `rm -rf -- /tmp/pytest-of-charlie` | Confirm no active pytest and no test output needed for review/reproduction. Results are not recoverable after deletion. |
| `/home/charlie/.cache/uv` | 1,516,732,416 B (current measured allocation); mtime Oct 30 | Unknown/rebuildable cache | No cleanup command recommended: `uv` is not installed in the audit shell | Do not raw-delete until the owning tool/version and offline use are confirmed. |
| `/home/charlie/.cargo/registry` | 1,001,492,480 B; mtime Nov 24; `charlie:charlie` 0775 | Preserve pending verification | None | Rust crates/toolchain may be required offline; no exact purge utility was verified. |
| `/home/charlie/.cache/midas-reliability` | 5,600,821,248 B | Preserve | None | Midas-named data/cache; user explicitly requires Midas preservation. |
| `/home/charlie/.cache/codex-runtimes` | 1,962,360,832 B | Preserve | None | Tool runtimes/history; no safe ownership/retention policy established. |
| `/var/log/journal` | 2,686,943,232 B allocated | Preserve pending retention review | None recommended now | 60-day retention is configured and logs are evidence. Reconcile namespaces/root policy before any vacuum. |
| `/var/lib/snapd`, `/var/lib/flatpak` | ~4.99 GB / ~2.15 GB | Preserve/manage by package manager | None | Active revisions/runtimes; no disabled revisions or unused Flatpaks were validated. |
| Docker Snap root `/var/snap/docker/common/var-lib-docker` | Unknown; unreadable mode 0710 | Unknown | No prune command | Root must inspect `docker system df -v`; never run `docker system prune` based on this audit. |
| `/srv/echo-archives/releases`, `/srv/echo-archives/runtime` | ~22.82 GB / ~19.99 GB visible lower bounds | Preserve | None | Current/rollback releases, runtime publication and recovery state. Use the project’s reviewed retention plan only after root owner verification. |
| Midas DB, preservation archives, Echo backups, Continental archive, Codex history, Ollama model, Maproom backups/worktrees | Sizes above | Preserve | None | User data, databases, archives, or recovery assets. No delete/move/rename command proposed. |

The measured candidate cache paths (Playwright, npm, pip, Go, Node compile, pytest, apt archives) occupy roughly 11.97 GB allocated before checking use; this is **not confirmed reclaimable space**. If all independent preconditions pass, it is a theoretical ceiling. It excludes the much larger Midas reliability cache, Codex runtimes, project data, releases, and protected directories. Present confirmed recoverable space is 0 until an owner approves a specific cache removal; apt archives are the lowest-risk candidate after package/offline checks.

## 15. Consolidated privileged handoff

Run each group separately. These commands were not executed. Do not copy secret-bearing environment contents into logs or reports.

### A. Read-only privileged diagnostics

**Filesystem, root-only storage, and backup inventory**

```bash
sudo df -hT /
sudo df -i /
sudo findmnt -T /mnt/continental-cloud -no TARGET,FSTYPE,OPTIONS
sudo df -hT /mnt/continental-cloud | awk 'NR==1 {print; next} {print $2, $3, $4, $5, $6}'
sudo ionice -c3 nice -n19 du -x -B1 --max-depth=1 /home /srv /tmp /var /usr /opt /root
sudo du -x -B1 --max-depth=1 /var/snap/docker /var/backups/echo-archives /var/backups/headscale /var/backups/pulse
sudo find /var/backups/echo-archives -maxdepth 1 -type f -printf '%f %s %TY-%Tm-%TdT%TH:%TM:%TS\n' | sort
sudo stat -c '%a %U:%G %s %y %n' /etc/echo-archives/monitoring.env /etc/echo-archives/pi-restic.env /etc/echo-archives/pi-restic-password /root/.ssh/echo-archives-pi-backup
# Dry run only: without --apply, this prints a would-remove count and changes no backups.
sudo -u echo-archives /usr/bin/node /srv/echo-archives/current/tools/prune-local-backups.js --directory /var/backups/echo-archives
sudo lsof -nP +D /tmp/node-compile-cache
sudo lsof -nP +D /home/charlie/.cache/ms-playwright
sudo smartctl -a /dev/nvme0n1
sudo journalctl -k --since '90 days ago' --grep='nvme|mce|edac|thermal thrott|PCIe Bus Error' --no-pager
sudo dmidecode --type memory | sed -E '/Serial Number:/d; /Asset Tag:/d'
```

Expected result: root-side size reconciliation and exact backup/cache/device metadata only. `du -x` keeps the scan on the selected filesystem; totals from parent/child paths must not be added. Do not use global block enumeration or a SMART scan; inspect only the known root NVMe named above. Do not run `e2fsck` against mounted `/dev/nvme0n1p2`; if needed, use rescue media with it unmounted and a non-writing check.

**Memory, OOM, and systemd state**

```bash
swapon --show --bytes
grep -E 'MemTotal|MemAvailable|SwapTotal|SwapFree|Slab|SReclaimable|SUnreclaim' /proc/meminfo
cat /proc/pressure/memory /proc/pressure/io
sudo systemd-cgtop --batch --iterations=1 --depth=4 --order=memory
sudo systemctl --no-pager --failed
sudo systemctl --no-pager list-units --type=service --state=running
sudo systemctl --no-pager list-timers --all
sudo systemctl --no-pager list-unit-files --state=enabled
sudo oomctl dump
sudo journalctl -k --since '90 days ago' --grep='oom-killer|Out of memory|Killed process' --no-pager
sudo journalctl -u systemd-oomd --since '90 days ago' --no-pager
sudo systemctl show echo-archives.service echo-archives-staging.service echo-archives-local-monitor.service echo-archives-offsite-backup.service -p ActiveState -p UnitFileState -p Result -p NRestarts -p MemoryCurrent -p MemoryPeak -p MemoryMax -p MemoryHigh
```

Expected result: actual active/failed unit state, timer next/last triggers, OOMD state, and per-service memory limits/peaks without printing environment variables.

**Network, firewall, SSH, Caddy, Docker, and package source checks**

```bash
sudo ip -brief address
sudo ip route
sudo ip -6 route
sudo resolvectl status
sudo ss -lntup
sudo ufw status verbose
sudo nft list ruleset
sudo sshd -T | grep -Ei '^(permitrootlogin|passwordauthentication|kbdinteractiveauthentication|pubkeyauthentication|allowusers|x11forwarding) '
sudo visudo -c
sudo caddy validate --config /etc/caddy/Caddyfile
sudo docker ps --format '{{.Names}} {{.Image}} {{.Status}} {{.Ports}}'
sudo docker system df -v
sudo du -x -B1 --max-depth=2 /var/snap/docker
apt list --upgradable
sudo apt-get -s upgrade
sudo apt-cache policy mongodb-org
sed -n '1p' /etc/apt/sources.list.d/mongodb-org-7.0.list
```

Expected result: listener/rule/DNS route reconciliation, Docker image/cache sizes, and a package-upgrade simulation. These are read-only apart from normal Caddy validation/provisioner logging; no firewall, route, apt source, or package change should be made from this block.

### B. Configuration changes

**Package update and reboot, after review**

1. Run `sudo apt-get update`, then `sudo apt-get -s upgrade` and inspect all proposed changes. Resolve the MongoDB Jammy-on-Noble support question before accepting MongoDB packages.
2. With backup freshness, disk headroom, and a maintenance window confirmed, run `sudo apt-get upgrade` interactively (no `-y`).
3. If `/var/run/reboot-required` remains, reboot only in the approved window with `sudo systemctl reboot`.

Expected result: reviewed package state and, after reboot, the newest installed kernel active. Risk: all hosted services stop during reboot; package changes may restart services. Rollback: select the prior installed kernel from the boot menu if needed; apt downgrade is package-specific and must use verified versions.

**Optional staging path-isolation drop-in (interim defense-in-depth only)**

The prepared candidate is `/tmp/echo-archives-autonomous-mission/deploy/echo-archives-staging-isolation.conf`. Review it first and keep the separate-UID change as the full fix. The target drop-in must not already exist.

```bash
sudo test -f /tmp/echo-archives-autonomous-mission/deploy/echo-archives-staging-isolation.conf
sudo test ! -e /etc/systemd/system/echo-archives-staging.service.d/20-ironclad-isolation.conf
sudo cp -a /etc/systemd/system/echo-archives-staging.service /etc/systemd/system/echo-archives-staging.service.bak.20261129
sudo install -d -m 0755 /etc/systemd/system/echo-archives-staging.service.d
sudo install -o root -g root -m 0644 /tmp/echo-archives-autonomous-mission/deploy/echo-archives-staging-isolation.conf /etc/systemd/system/echo-archives-staging.service.d/20-ironclad-isolation.conf
sudo systemd-analyze verify /etc/systemd/system/echo-archives-staging.service
sudo systemctl daemon-reload
sudo systemctl restart echo-archives-staging.service
```

Expected result: staging cannot read the three canonical production DB/backup/runtime paths. It does **not** close same-UID process-environment exposure. Review a separate `echo-archives-staging` service account and ownership design before declaring isolation complete. The restart interrupts staging only. Rollback is in Section 16.

No firewall, DNS, Caddy route, OOM policy, memory hard limit, package repository, or host-wide backup-scope change is prescribed without the root-side evidence and human scope decisions above.

### C. Storage cleanup

Use the per-path commands and preconditions in Section 14. The only low-risk privileged candidate is `sudo apt-get clean` after confirming APT/dpkg are idle and offline package archives are not needed. Cache deletions are not reversible; do not run `docker system prune`, broad `/tmp` cleanup, release deletion, backup pruning, or journal vacuum from this report.

### D. Restore safe offsite scheduling and retention

Human decisions first: confirm the Pi is physically independent, current credentials are separately escrowed, and an owner accepts the existing 30-day Restic/30-day local retention with seven local copies. Before the first run, update/review the offsite script so repository `restic check` precedes destructive `restic forget --prune`; verify the installed `/usr/local/lib/echo-archives/echo-archives-offsite-backup.sh` matches the reviewed source. Back up that installed script before any change.

After those preconditions pass, run one controlled offsite service execution while the timer remains disabled:

```bash
sudo systemctl start echo-archives-offsite-backup.service
sudo systemctl show echo-archives-offsite-backup.service -p Result -p ExecMainStatus -p ExecMainStartTimestamp
sudo journalctl -u echo-archives-offsite-backup.service -n 160 --no-pager
sudo test -s /var/lib/echo-archives-monitoring/offsite-backup-success
sudo sed -n '1,12p' /var/lib/echo-archives-monitoring/offsite-backup-success
```

Expected result: current encrypted snapshot, restored-inventory verification, repository check before pruning, and atomic current success marker. This one service run **does write a remote backup and may apply remote/local retention**; do not run it until the script order, destination, and restore inventory have been reviewed. If it succeeds and owner verifies the remote recovery point, enable the existing daily schedule:

```bash
sudo systemctl enable --now echo-archives-offsite-backup.timer
sudo systemctl list-timers --all echo-archives-offsite-backup.timer
```

Expected result: daily 04:00 timer active with persistent catch-up behavior. Keep a first-run human review until alerting is proven. Do not invoke `complete-pi-backup-setup.sh --repair-automation` blindly; it runs retention/pruning and service/timer changes.

### E. Final verification

```bash
sudo systemctl --no-pager --failed
sudo systemctl list-timers --all echo-archives-backup.timer echo-archives-offsite-backup.timer echo-archives-local-monitor.timer
sudo systemctl show echo-archives.service echo-archives-staging.service echo-archives-local-monitor.service echo-archives-offsite-backup.service -p ActiveState -p UnitFileState -p Result -p NRestarts -p MemoryCurrent -p MemoryPeak -p MemoryMax -p MemoryHigh
sudo systemctl start echo-archives-local-monitor.service
sudo journalctl -u echo-archives-local-monitor.service -n 100 --no-pager
sudo df -hT /
sudo findmnt -T /mnt/continental-cloud -no TARGET,FSTYPE,OPTIONS
sudo df -hT /mnt/continental-cloud | awk 'NR==1 {print; next} {print $2, $3, $4, $5, $6}'
sudo swapon --show --bytes
sudo systemd-cgtop --batch --iterations=1 --depth=4 --order=memory
sudo caddy validate --config /etc/caddy/Caddyfile
curl --fail --silent --show-error --max-time 10 --head https://echoarchives.net/
```

Expected result: no unexplained failed units; current backup/offsite timestamps; monitor state classifies warnings separately from criticals; storage and swap show stable headroom; public Echo TLS/route works. A successful `curl` from the host does not replace a test notification or restore rehearsal.

### F. Rollback

For the optional staging drop-in, after confirming no upgrade/migration depends on it:

```bash
sudo rm -f /etc/systemd/system/echo-archives-staging.service.d/20-ironclad-isolation.conf
sudo cp -a /etc/systemd/system/echo-archives-staging.service.bak.20261129 /etc/systemd/system/echo-archives-staging.service
sudo systemctl daemon-reload
sudo systemctl restart echo-archives-staging.service
```

For offsite scheduling, stop future runs while preserving backups:

```bash
sudo systemctl disable --now echo-archives-offsite-backup.timer
sudo systemctl show echo-archives-offsite-backup.timer -p ActiveState -p UnitFileState
```

Restore the backed-up offsite script/unit only if the reviewed installation fails. Do not delete remote snapshots or the success marker during rollback; those are recovery evidence. Cache removals in Section 14 can only be rebuilt/redownloaded, not restored exactly. Package rollback/reboot recovery must use the verified package history and prior installed kernel; no blanket downgrade command is safe.

## 16. Final readiness assessment

**Status: RED / remediation required before calling the host resilient.**

The host is operational enough to serve multiple applications: Caddy config validates, Echo production/staging have small measured cgroup footprints, local Echo SQLite backups pass integrity checks, Pulse health is currently OK, and Continental/Headscale/Pulse scheduled jobs have recent success logs. Those positives do not offset the lack of recent independent Echo backup proof, no demonstrated whole-host/project recovery, repeated development-side OOM kills, near-full swap, root usage above the monitor threshold, and incomplete staging confidentiality isolation.

The immediate order is: (1) verify/restore an independent Echo recovery point and credential escrow; (2) root-reconcile storage and configure real alert delivery before any cleanup; (3) reduce Midas analysis concurrency and profile memory; (4) review packages/MongoDB source and reboot into the installed kernel in a maintenance window; (5) complete staging account isolation; (6) verify live firewall/listeners/DNS and add backup/restore coverage for the other projects by owner-approved scope. Keep the named preservation databases, user archives, project worktrees, production backups, model files, and rollback assets intact throughout.

### Audit commands executed (summary)

Read-only commands included `uname`, `/etc/os-release`, `lscpu`, `getconf`, `findmnt`, `df`, `statvfs`, low-priority `du -x`, `stat`, selected `lsof`, `swapon`, `/proc/meminfo`, `/proc/swaps`, `/proc/vmstat`, `/proc/pressure`, cgroup memory files, `lscpu`, `lspci`, sysfs thermal/DMI/controller metadata, `sensors`, filtered `journalctl`, apt cached `list --upgradable`, `fwupdmgr get-devices`, `ubuntu-drivers devices`, `nvidia-smi`, `smartctl` on the root NVMe only, `systemctl` read attempts, `oomctl`, `ip`, `ss`, `resolvectl`, `getent`, `caddy validate`, configuration metadata and static file review. Some commands returned explicit sandbox permission errors; those are recorded as limitations, not host failures.

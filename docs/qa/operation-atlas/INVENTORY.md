# Operation Atlas Repository Inventory

**Recorded:** 2026-12-02

**Updated:** 2026-12-03

**Canonical repository:** `/home/charlie/echo-archives`

**Verified release baseline:** `4656c17f8af5c018b36124af4d4d497db5215eac` (`origin/main`)

**Integration worktree:** `/tmp/echo-archives-operation-atlas-20261202` on `codex/echo-production-readiness-20261202`

**Final release:** PR #11 merged to `main` as `2de048f5d382a2f566fe927e645f578f6d678b29`; validated candidate head `d171b20141225b641754b131f731ec005e0e07e3`.

This inventory records the Git and filesystem state found before integration, followed by the final workstream dispositions. The tables of original branches, stashes, and worktrees are historical discovery snapshots; their preservation remains intact unless a final release-status note below says otherwise. Dirty worktree content was not assumed to belong to the workstream named by a directory or report.

## Canonical repository and recovery checkpoint

The canonical Git checkout is `/home/charlie/echo-archives`, with remote `origin` at `https://github.com/Charlemagne404/The-Echo-Archives.git`. `git fetch origin` and an explicit all-heads fetch were run before branch classification. `git ls-remote --heads origin` confirmed the live remote heads. `origin/main` remained at the known baseline `4656c17f...`; the branch was neither ahead nor behind.

At discovery, canonical `main` had **155 tracked paths modified, 55 untracked paths, and no staged changes**. The tracked diff was about 9,370 insertions and 3,287 deletions. The mixed work spans importer/submission/publisher behavior, retention and backup operations, public routes, catalogue and generated artifacts, browse/show/maintainer UI, tests, research tooling, and documentation. No source was changed in this checkout during inventory. Ignored local state includes `backend/data/community.sqlite` plus WAL/SHM files, installed `backend/node_modules`, and generated root-level page outputs. The database and generated outputs were not copied, queried, or modified; dependencies were not used for verification in the shared checkout.

Content comparison confirms the dirty canonical checkout is not simply a duplicate of the separately named Editorial/UI/Booki worktrees: their overlapping changed files all have different bytes. Editorial overlaps 9 paths, UI 20, and Booki 13; these require semantic reconciliation rather than copying one tree over another.

Before writing project files, a recovery snapshot was created at `/tmp/operation-atlas-recovery-20261202/`. It contains separate staged/unstaged patches, status records, untracked path lists, and archives for the safe untracked files in the canonical, Editorial, UI, Booki, and legacy-clone checkouts. The two untracked `deploy/env/*.env.example` paths from the legacy clone were listed but excluded; no database, environment directory, or secret-like file was archived. The canonical Git refs bundle is accompanied by a second bundle that includes eight previously unreachable commits attached to `refs/codex-recovery/operation-atlas-20261202/unreachable/<commit>`. These recovery refs do not alter any checked-out branch.

## Registered worktrees and separate project checkouts

| Path | Branch / HEAD | State at discovery | Workstream and disposition |
| --- | --- | --- | --- |
| `/home/charlie/echo-archives` | `main` / `4656c17f` | 155 modified tracked, 55 untracked; no staged changes | Mixed uncommitted WIP. Preserve, then select changes by behavior and provenance; do not treat as a single Cathedral patch. |
| `/home/charlie/The-Echo-Archives-editorial-review-update` | `codex/echo-editorial-review-update-20261201` / `4656c17f` | 19 tracked changes, 6 untracked; no unique commits | Editorial reviews, show metadata, generated catalogue artifacts, sitemap and benchmark test. Production-intended data candidate; verify removed review companions and every claim/relationship before publication. |
| `/tmp/echo-archives-ui-overhaul-20261201` | `codex/echo-ui-overhaul-20261201` / `4656c17f` | 43 tracked changes, 7 untracked; no unique commits | Browse/show/entity/creator/maintainer polish, trust bar, runtime render cache and tests. Production-intended candidate; overlaps Booki, Canopy, and canonical WIP. |
| `/tmp/echo-archives-booki-improvements-20261202` | `codex/booki-inspired-echo-improvements-20261202` / `4656c17f` | 39 tracked changes, 5 untracked; no unique commits | Private My Shows and Library backup/restore/discovery behavior. Production-intended candidate; reconcile Merge semantics and historical analytics handling with UI and current code. |
| `/tmp/echo-archives-growth-platform-20261201` | `codex/echo-growth-platform-20261201` / `e71d357b` | Clean; one commit ahead | Operation Canopy: public API/OpenAPI, RSS/OPML, embeds, MCP, research explorer, developer/press pages. Production-intended candidate, subject to route/cache/security reconciliation. |
| `/home/charlie/echo-archives-phase3-final` | `codex/echo-submission-phase3-final-20261125` / `222f9f86` | Clean; six commits ahead and matches remote branch | Submission queue modernization plus privacy/release-readiness follow-ups. Production-intended code candidate; reconcile retention defaults with Cathedral policies. Its committed production-reconciliation and redaction dry-run JSON reports contain record identifiers and one IP-like value; preserve the branch, but do not copy those generated reports into the release tree without sanitization. |
| `/home/charlie/echo-archives-submission-modernization` | `codex/submission-queue-modernization-20261125` / `c2afbc9d` | Clean; three commits ahead, reachable through Phase 3 branch | Earlier submission modernization history. Preserve for attribution; Phase 3 is the fuller candidate. |
| `/tmp/echo-archives-operation-atlas-20261202` | `codex/echo-production-readiness-20261202` / `4656c17f` | New clean integration worktree | Isolated integration and reports, based on the verified latest `origin/main`. |

The three dirty feature worktrees and canonical WIP have external recovery snapshots. No worktree was removed or overwritten.

## Other Echo Archives copies and temporary validation snapshots

| Path | State and evidence | Classification |
| --- | --- | --- |
| `/home/charlie/The-Echo-Archives` | Separate clone; local `main` at `141a785e`, 176 commits behind fetched `origin/main=4656c17f`; 74 tracked paths changed, 22 untracked, three stashes. Dirty work is concentrated in staging/release/deployment scripts and generated page mirrors. Two environment-example files were excluded from the external archive. | Preserve. Review deploy changes individually; they overlap newer operations work. Do not fast-forward or clean this checkout while dirty. |
| Legacy `stash@{0}` | Nine untracked paths; eight generated covers match canonical bytes. Its unique collection-control stylesheet duplicates canonical `01b-directory-toolbar.css`, which includes an additional 44px control-height rule. Tracked content mostly refreshes generated pages/catalog assets. | Preserve stash; likely superseded after final visual comparison. |
| Legacy `stash@{1}` | 43 untracked paths: three collection records, 20 show records, 20 cover assets. All paths exist in current canonical checkout; only five cover files are byte-identical. The 20 show records are dated `source-import-draft` and explicitly require archive review; canonical versions are richer/different. | Preserve for provenance; do not publish draft records or replace current metadata wholesale. |
| Legacy `stash@{2}` | `HANDOFF.md` only. | Preserve as handoff history. |
| Legacy `agent/add-20-verified-shows` and `agent/production-readiness` | Local tips `ec9eaadd` and `6c93b99d`; both are ancestors of fetched `origin/main`. | Already integrated in current history; no additional patch needed. |
| Legacy `agent/sync-device-changes` | Tip `b0297a11`, one unique commit, no longer listed by live `ls-remote`. It changes 542 paths on an older base; 295 current-tree paths match exactly, 231 are obsolete generated paths absent from current main, and 16 differ (including two generated catalogue JSON files plus tests/UI/service worker). | Preserve locally. Treat as a stale broad generated refresh; compare the 16 remaining differences before deciding whether any small fix is still useful. |
| Legacy stale remote-tracking refs | `origin/codex/add-magnus-leviathan-shows` (`c6f44a03`) and `origin/codex/catalogue-expansion-p0-p1` (`142c6bb1`) are absent from live `ls-remote` and are ancestors of current main. `origin/agent/sync-device-changes` (`b0297a11`) is also absent live and retains the one unique commit above. | Keep these local refs for provenance. They were not pruned from the legacy clone. |
| `/tmp/echo-cathedral-verify-cycle52`, `cycle53`, `cycle55.hwCo5H` | No unique commits or extra safe file paths; dirty intermediate snapshots with roughly 182 status entries each. They differ from canonical WIP on 216–220 common paths. | Preserve until the canonical Cathedral variant is independently validated; these are intermediate validation copies, not integration branches. |
| `/tmp/echo-cathedral-verify.9ZckVn/repo` | Baseline commit with 3,924 tracked deletions and no unique files; appears to be a destructive validation fixture. | Preserve as evidence; never use as a source candidate or clean it. |
| `/tmp/echo-archives-cathedral.ikQBBK` | No commit or remote; roughly 3,942 staged additions, 11 unstaged paths, and 2 untracked files. A broad source snapshot with 278 common-file differences from current canonical WIP and no extra safe paths. | Preserve as an earlier Cathedral snapshot until final changes are reconciled. |

The current canonical WIP has the newest checked-in local versions among the compared Cathedral copies, but its source attribution is mixed. The snapshots remain available and no cleanup is authorized until all valuable differences are accounted for.

## Local branches

Branch counts below compare to `origin/main` after fetch.

| Local branch | Tip | Ahead / behind | Notes |
| --- | --- | --- | --- |
| `main` | `4656c17f` | 0 / 0 | Canonical baseline; dirty working tree described above. |
| `codex/echo-growth-platform-20261201` | `e71d357b` | 1 / 0 | Canopy worktree. |
| `codex/echo-submission-phase3-final-20261125` | `222f9f86` | 6 / 0 | Clean submission candidate; same as remote. |
| `codex/submission-queue-modernization-20261125` | `c2afbc9d` | 3 / 0 | Earlier submission worktree; its commits are included in Phase 3 ancestry. |
| `codex/echo-rollback-compat-092faa-20261125` | `b65d6060` | 1 / 4 | Also on remote; catalogue rollback compatibility patch overlaps current WIP. |
| `codex/preserve/mina-provisional-test-20261125` | `01963681` | 5 / 62 | Preservation history; overlaps publisher repair lineage. |
| `codex/echo-consolidated-baseline-20261125` | `ac008445` | 0 / 63 | Historical baseline branch; no unique commits relative to current main. |
| `codex/ironclad-ii-stabilization-20261129` | `4656c17f` | 0 / 0 | Points at current baseline; isolated operational WIP is in the related documented worktree/report, not this tip. |
| `codex/echo-editorial-review-update-20261201` | `4656c17f` | 0 / 0 | Dirty Editorial worktree. |
| `codex/echo-ui-overhaul-20261201` | `4656c17f` | 0 / 0 | Dirty UI worktree. |
| `codex/booki-inspired-echo-improvements-20261202` | `4656c17f` | 0 / 0 | Dirty Booki worktree. |
| `codex/echo-production-readiness-20261202` | `4656c17f` | 0 / 0 | New Atlas integration branch. |

## Live remote branches

The live GitHub heads were checked with `git ls-remote --heads origin`. The branch tips and unique commits are accounted for below. Preservation branches remain available remotely and are not cleanup candidates during inventory.

| Remote branch | Tip | Unique commits vs `origin/main` | Scope / preliminary classification |
| --- | --- | ---: | --- |
| `origin/main` | `4656c17f` | 0 | Verified baseline. |
| `origin/Deployment` | `83b159c4` | 3 | Old deployment branch; current net diff is generated `index.html` content. Superseded pending direct comparison; do not merge. |
| `origin/codex/echo-operation-clean-slate` | `7f4fd058` | 0 | Ancestor of main, 28 commits behind; already integrated. |
| `origin/codex/echo-rollback-compat-092faa-20261125` | `b65d6060` | 1 | Rollback compatibility change; review against current publication behavior. |
| `origin/codex/echo-submission-phase3-final-20261125` | `222f9f86` | 6 | Full submission modernization candidate; overlaps Cathedral and current server/store changes. |
| `origin/codex/preserve/build-pages-image-skip-diagnostic-20261125` | `51008051` | 1 | Build-only generated-image diagnostic switch; not a production feature. |
| `origin/codex/preserve/ci-blockers-history-20261125` | `933c8ffa` | 5 | Fixture, browser, responsive, safe-summary provenance, and service-worker fixes; compare with newer WIP. |
| `origin/codex/preserve/discord-activity-notifications-20261125` | `33e450f5` | 5 | Publisher recovery lineage plus webhook notifications. Notifications expose contribution/analytics summaries externally; privacy-sensitive and excluded pending a product/privacy decision. |
| `origin/codex/preserve/discord-upstream-history-20261125` | `1e4e2597` | 12 | Structural splits, accessibility, contrast, and test changes; overlaps newer UI and current WIP. |
| `origin/codex/preserve/discovery-ui-worktree-20261125` | `97c6c954` | 1 | Unfinished discovery/mobile Library/category-rating work; selectively compare with Booki, do not merge wholesale. |
| `origin/codex/preserve/echo-2-prototype-20261125` | `6c7007d4` | 1 | Earlier publisher prototype/Amazon Music adapter; overlaps later main publisher implementation. Preserve. |
| `origin/codex/preserve/importer-publisher-stash-20261125` | `dee78787` | 3 | Old importer/publisher stash snapshot; preserve for history, do not apply wholesale. |
| `origin/codex/preserve/mina-provisional-test-20261125` | `01963681` | 5 | Publisher repair lineage plus provisional test follow-up; overlaps publisher repair branch. |
| `origin/codex/preserve/publisher-repair-history-20261125` | `f63a4e24` | 4 | Publication recovery, provider disposition, and cover repair tools/assets. One-time remediation/data effects require review. |
| `origin/codex/preserve/publisher-wip-20261125` | `f18f58bc` | 1 | Earlier publisher implementation, superseded in part by later main code; preserve. |
| `origin/codex/preserve/release-verification-stash-20261125` | `12d62bbe` | 3 | Prior release/test fixes saved as stash history; compare selectively with newer code. |

All preservation refs are retained. The two Echo Publisher branches preserve overlapping, older implementations; current `origin/main` contains later publisher commits. The branch histories are evidence, not proof that every old behavior remains needed.

## Unreachable history, stashes, tags, and pull requests

- The canonical repository initially had **eight unreachable commits** (465 unreachable commit/tree/blob objects total). All eight commit tips are now preserved under `refs/codex-recovery/operation-atlas-20261202/unreachable/` and included in `/tmp/operation-atlas-recovery-20261202/echo-archives-refs-and-unreachable.bundle`.
- Unreachable commit tips: `271f6294` and `bc5fcd35` (`Document Echo release and publication blockers`); `c7671a81` (`Repair persistent Magnus provider dispositions`); `6453c60c` and `22727671` (pre-amend submission queue commits); `3ecc7f76` and `9adc8c27` (index/untracked stash commits for the consolidated baseline); and merge stash `9eec7427` (`pre-main-sync; verified identical to remote main 4656c17`). These are preserved pending history-level comparison; no object was deleted.
- The canonical repository had no stash entries. The separate legacy clone has the three stashes listed above; all remain intact. No other discovered clone/worktree reported a relevant stash.
- Tags found: `v1.0.0` and `archive/deployment-2025-06-17`.
- GitHub PR inventory returned PRs 1–10: nine merged, one closed (#5); **no open PRs** were returned. No pending PR branch was found for the current uncommitted workstreams.
- The supplied Maintainer Overhaul commit `783664849077bb18726362348c8e67548eae540f`, its named branch, and its old worktree were absent from the canonical repository and every Echo-specific clone checked. The object was not present in those object stores. No implementation can be recovered from that pointer alone.
- The canonical Git repository also has 18 internal `refs/codex/turn-diffs/*` references pointing to nine distinct tree snapshots (2026-11-26 through 2026-12-02): `9da3ed09` (1 ref), `679baf69` (2), `7f901f48` (2), `3a1f7116` (6), `d2b52faf` (1), `d718d2a2` (1), `978fdf6e` (3), `c68c0b6f` (1), and `7ba1e8f9` (1). Each differs from `origin/main` on 54–210 safe paths, but every path exists in today’s working tree and no changed snapshot file matches today’s later WIP bytes. These are earlier full-tree checkpoints, not additional paths to integrate. They remain in the verified 65-ref recovery bundle as provenance and must not be merged wholesale.

## Final workstream disposition

| Workstream | Disposition | Evidence / remaining handling |
| --- | --- | --- |
| Operation Canopy | Integrated and fully verified in the release candidate | Public API, RSS/OPML, embeds, MCP, developer/research/press routes, route manifests, sitemap and generated content reconciled; full verification and route/security tests passed. |
| UI Overhaul | Integrated and fully verified in the release candidate | Browse/show/creator/maintainer work and responsive/cache updates reconciled with Library and public route behavior. Show rendering issues found by browser tests were fixed; the final full verification passed. |
| Booki improvements | Integrated and fully verified in the release candidate | My Shows, local Library/backup behavior, merge semantics, URL privacy, and suppression of new Library analytics passed targeted browser and full verification. Historical analytics remains unchanged. |
| Editorial review updates | Integrated and fully verified in the release candidate | Catalogue relationships and companions were reviewed; generated output contains 752 shows, 54 collections, and 9 review companions. Edict Zero FIS factual metadata stays separate from its editorial review/rating. |
| Operation Cathedral / canonical dirty WIP | Selected source and operational code integrated and verified | Submission idempotency/events, route-origin safeguards, and separate importer-copy/listener-intake retention controls were reconciled. Cleanup stays disabled. Candidate migrations ran only on disposable test databases; no production DB or host backup was touched. |
| Submission Phase 3 | Preserved; excluded from release | Its generic 180-day content redaction conflicts with the distinct 90-day importer-copy and 180-day intake rules. Sensitive generated JSON reports containing identifiers and an IP-like value stay out of the candidate. |
| Discovery relevance packets | Experimental/research only | Packets and schemas remain preserved as evaluator tooling. There are no human relevance judgments; production ranking was not changed based on these packets. |
| Operation Ironclad/off-site backup changes | Preserved; not activated or deployed | Source-level operational work remains separate pending owner/host evidence. No timers/services were enabled and production Restic or host configuration was not accessed. |
| Discord activity notifications | Preserved; excluded | No outbound analytics notifications were activated or integrated without a separate product/privacy decision. |
| Old Publisher repair and Amazon Music prototypes | Preserved as historical work | No one-time repair or data operation was run; current publisher behavior was retained. |
| Legacy 20-show import stash | Preserved as unreviewed draft content | Draft records were not published or used to overwrite catalogue metadata. |
| Maintainer Overhaul | Missing/unrecoverable from supplied pointer | The named commit/branch/object was absent from all examined checkouts; no implementation was guessed or recreated. |

## Preservation and cleanup status

The original dirty feature worktrees, stashes, unrelated clones, unreachable commit refs, and recovery bundle remain preserved. No dirty tree was reset, cleaned, stashed, or overwritten. The canonical checkout's current porcelain-v2 working paths match the pre-integration checkpoint manifest exactly (155 modified tracked files and 55 untracked paths). The detached baseline benchmark worktree created by Atlas was removed only after confirming its exact baseline SHA and unlinking the operation-created dependency symlink. The integration candidate remains available for evidence; other unique or dirty source work remains in place. Historical analytics and all databases remain untouched.

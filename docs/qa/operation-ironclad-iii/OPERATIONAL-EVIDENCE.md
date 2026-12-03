# Operation Ironclad III operational evidence

This file contains dated, redacted host observations. It does not contain production secrets, personal data, raw environment values, or database contents.

## 2026-12-03 baseline

| Check | Observation |
| --- | --- |
| Source | `origin/main` and clean remediation worktree are `62b57b9fc1d25c2557652d8799e87fc445897308`. |
| Canonical checkout | Dirty checkout at `/home/charlie/echo-archives` was not edited, reset, cleaned, or used as a deployment source. |
| Production service | Active; `User=echo-archives`; release `092faa604982ffd229fe0686157c4d275818e303`; local health HTTP 200; catalogue health reports 760 shows. |
| Staging service | Active; `User=echo-archives`; `PrivateNetwork=no`; empty `IPAddressAllow`/`IPAddressDeny`; release `b65d6060deafb76cc72b6de87a55df9a3737166f`; local health HTTP 200; catalogue health reports 752 shows. |
| Filesystem boundary | Installed staging service does not have the source unit's production path fences. Production environment file metadata is root-owned mode 0600. No protected values were read. |
| Background work | Staging journal records periodic `privacy_retention_cleanup` activity. Staging must have side-effectful cleanup and other jobs disabled before acceptance. |
| Disk | Latest `/` observation is 83% used with about 80 GiB available; the configured monitor ceiling remains 80%; local monitor unit is failed. |
| Storage inventory | About 22 GiB in releases, 19 GiB in runtime trees, 4.4 GiB in protected September preflight snapshots, 21 GiB in `/tmp`, and 569 MiB in apt downloads. `/tmp`, user caches, preflight snapshots, and unique work are preserved; apt cleanup is conditional on package-manager idleness. |
| Backups | Latest local backup monitor record reported integrity `ok`, zero FK violations, and age 8.83 hours, beyond its 6-hour freshness gate. Local/offsite jobs reported success, but neither an isolated local nor Restic application restore has been performed in this operation. |
| Privilege | `sudo -n true` failed because an interactive password is required. Root-only inventory, service installation, protected config, and restore paths remain uninspected. |
| Cleanup preview | The deployed `./deploy/echo cleanup 8` preview listed old unreferenced release/runtime candidates. No deletion occurred. The candidate improves pruning with an eight-release floor and a byte-equivalence guard for unique mutable runtime data. `/srv/echo-archives/preflight` contains about 4.4 GiB of September recovery snapshots and remains preserved. |
| Data protection | Owner approved preserving historical Library aggregates for this release, keeping new Library analytics disabled, and making no scoring or deletion changes. Effective flags remain to be verified. |

## Candidate implementation checks (2026-12-03)

- `npm run test:staging-isolation`: **38/38 passed**, including the `PrivateTmp` release-path probe assertions, isolated restore namespace checks, lock-aware runtime pruning, and the 760-versus-752 fixture.
- `npm --prefix backend run test:database-migrations`: **7/7 passed**, including migration timing and transaction rollback after injected failure.
- `npm run test:offsite-backup-workflow`: **21/21 passed**, including a selected-file Restic restore fixture and no-prune safeguards.
- Final `npm run verify`: **exit 0**. Catalog and pages generated; structure, generated-file, artifact, and deterministic checks passed (2,501 generated files; SHA-256 `712eb4068654bac1a0fca31226894cd3f27a2ea4b7b0c0544582c4da48cbf8a2`). Tool tests: **272 passed, 1 skipped**. Backend tests: **735 passed, 1 skipped**. Required accessibility, responsive, browser, API, MCP, security, and operational smoke segments completed without failures. The responsive robustness test passed in the full run (**1/1**, 34.7 seconds).
- `git diff --check`: passed.
- After the full run, the offsite restore entrypoint was made executable for its existing direct bootstrap invocation, and an executable-mode regression assertion was added. The affected staging/operations suite then passed **38/38**, and the offsite backup workflow suite passed **21/21**. No application runtime code changed afterward; hosted PR checks are required for the exact commit.
- Initial hosted PR verification exposed that the release cleanup floor unit test inherited the deployment-only `/usr/bin/node` prerequisite. The GitHub runner's configured Node is in its tool cache, so the test now bypasses only that unrelated host prerequisite. After this test-only correction, the staging/operations suite passed **38/38** and all tool tests passed **272/273** (one skip); the PR's hosted workflow must re-run before merge.
- Updated PR head `56cf6652c4eafc84e19b3a7edfc23a91d73ddf0b` passed hosted `Verify` and clean-checkout reproducibility. PR #14 merged as release SHA `57686e860890112cd3daa8561215456a5671684b`.
- Candidate code has not been installed on the host. No source test result is treated as host acceptance evidence.

## Evidence limits

- Production was queried only through health endpoints/systemd metadata and the read-only public count in health output. There was no production restart, migration, write, environment edit, or catalogue mutation.
- The report does not claim that a real local/offsite restore, actual isolated staging deployment, migration rehearsal, or rollback has passed.
- The release cleanup preview is not a cleanup result. The host monitor remains red until space is reclaimed and the unchanged monitor passes.

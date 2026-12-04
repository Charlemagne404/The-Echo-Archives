# Operation Ironclad III final report

**Current disposition: NO-GO for host-staging acceptance and production promotion.** Repository remediation is merged and hosted-verified, but privileged host installation, backup drills, protected configuration review, and isolated staging acceptance remain incomplete. Production is online and has not been restarted, migrated, or reconfigured.

## Release identities

- Verified starting release: `62b57b9fc1d25c2557652d8799e87fc445897308`.
- Exact application candidate for host staging: `57686e860890112cd3daa8561215456a5671684b`.
- Operation PR #25 merged as `125068be47bb775f1008d90cd239ecc758d2777a`; the 75/80 monitor warning path and staging hardening are operational tooling and do not change the selected application candidate.
- Documentation checkpoint PR #26 merged as `6a0afab68eb90f821f7ad538650764dd3e0a6d73`. Its PR-triggered Verify passed; a duplicate push-triggered run had one browser timeout; its selective retry was still in progress at 00:52 UTC.

## Current host evidence

- At 00:52 UTC, root filesystem was 79% used: 501,864,161,280 bytes total, 372,161,683,456 used, and 104,133,951,488 available (about 97.0 GiB). The owner approved an advisory above 75% and one-shot monitor failure above 80%; the earlier below-75% staging stop condition is superseded. The 10 GiB minimum-free safeguard remains.
- The local monitor timer is active and its latest one-shot succeeded (`Result=success`, `ExecMainStatus=0`); recent journal output contains no 75% advisory. The root-owned installed script and mode-0600 environment file cannot be inspected from this shell, so host installation of the warning policy is not verified. Interactive sudo remains required.
- The owner reclaimed 565,825,536 bytes with Docker builder-cache pruning and previously cleaned the apt download cache. The follow-up inventory found Docker has 0 B reclaimable build cache and 1.859 GB reclaimable untagged images without source labels or digests; no image was removed. Snap cache includes working refresh artifacts and files hard-linked to installed revisions, so no Snap data was removed. `/home` is dominated by user data, recovery work, projects, and active shared caches; `/var` still has a root-only visibility gap. No further safe deletion was established.
- Production is active as `echo-archives` PID 3859 with zero restarts; public health is `{"ok":true,"status":"ok"}`. Staging is still active as the shared `echo-archives` identity, PID 3863 with zero restarts; `PrivateNetwork=no`, `PrivateIPC=no`, and AF_UNIX remains allowed. No socket unit activates staging. The hardening installer and empirical isolation probe have not run.
- Interactive sudo is required. The reviewed operator batch is in [PRIVILEGED-OPERATOR-HANDOFF.md](./PRIVILEGED-OPERATOR-HANDOFF.md); it installs the monitor policy, reports only redacted effective production settings, creates a fresh local backup, and then provides the staging and restore procedures.

## Remediation status

The 75% advisory / 80% monitor ceiling is implemented and its hosted verification passed, but host installation and live warning verification are pending. Staging isolation, the exact-release host rehearsal, restart/rollback, local and Restic application restoration, and effective production configuration review are also pending. Per-issue dispositions and evidence are in [REMEDIATION-REGISTER.md](./REMEDIATION-REGISTER.md); the detailed host measurements are in [OPERATIONAL-EVIDENCE.md](./OPERATIONAL-EVIDENCE.md).

Source verification includes the 41/41 focused staging/isolation tests, the merged PR Verify runs, and the post-merge `main` Verify run. These prove repository behavior, not host behavior.

## Privacy and owner decisions

- **Resolved:** preserve existing historical Library aggregates, keep new Library save/status analytics disabled, and make no scoring, migration, reclassification, or deletion change for this release.
- Preserve the distinct 90-day importer-copy and 180-day listener-intake policies; historical cleanup stays disabled.
- Preserve the effective raw analytics retention, ingestion-hardening, and popularity-eligibility settings during this infrastructure operation. Review their live values through the redacted report before staging acceptance. Any production configuration change or ranking change requires separate authorization.
- No other product decision is required to continue isolated staging. Production deployment remains separately unauthorized.

## Required next steps

1. Complete the owner-run monitor-install and redacted configuration/local-backup block. Confirm the warning and successful one-shot at current usage without changing production service state.
2. Install the dedicated staging account and unit with fresh isolated staging state; deploy the exact candidate SHA only to staging. Empirically verify filesystem, process, database, credential, and network fences while preserving SSH, Tailnet, and production health.
3. Perform isolated local and Restic restore drills; record backup-point ages, RPO, integrity/count checks, startup and migration lock durations, DB growth, and measured RTO.
4. Rehearse staging migrations, synthetic/sanitized acceptance, the 760-production-versus-752-source boundary, restart/idempotency, and staging-only rollback. Keep the final staging release on the exact candidate SHA.
5. Update the OL-01–OL-14 register and this report from observed host results. Do not promote production.

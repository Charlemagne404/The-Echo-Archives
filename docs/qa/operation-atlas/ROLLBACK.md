# Operation Atlas Rollback Plan

**Candidate branch:** `codex/echo-production-readiness-20261202`
**Validated candidate head:** `d171b20141225b641754b131f731ec005e0e07e3`
**Integration PR:** [#11](https://github.com/Charlemagne404/The-Echo-Archives/pull/11)
**Merge commit on `main`:** `2de048f5d382a2f566fe927e645f578f6d678b29`
**Earlier source-fix commit:** `86470566` (`fix: close Atlas validation gaps`)
**Known pre-Atlas release baseline:** `4656c17f8af5c018b36124af4d4d497db5215eac`
**Production status:** No deployment or production migration was performed by Atlas.

## If a local or staging candidate fails

1. Stop serving the candidate and preserve logs, migration output, and the exact candidate commit.
2. Switch the isolated environment back to its previous build using its normal deployment mechanism.
3. Keep the disposable database for diagnosis or discard it after confirming it contains no production data. Do not copy it into a shared or production path.
4. Fix and rerun the candidate verification before another release attempt.

## If a future production deployment must be rolled back

1. Stop rollout and capture health, application, and SQLite migration logs. Do not run `git reset`, force-push, or a destructive cleanup.
2. Use the deployment platform's known-good release artifact/commit to restore the previous application version. For the Atlas integration merge, create a normal revert commit for `2de048f5d382a2f566fe927e645f578f6d678b29` (for example, `git revert -m 1 2de048f5d382a2f566fe927e645f578f6d678b29`) through the repository's protected workflow. Never rewrite shared `main` history.
3. Verify health, browse, show details, submissions, and maintainer access on the previous application version.
4. The candidate's schema additions and marker-backed importer cache-owner migration are additive and transactional; a code rollback should leave those tables, columns, owner-index rows, and migration markers in place. Do not attempt to remove them or reverse the migration marker as part of an application rollback.
5. If data integrity is affected, stop writes and have the data owner/operator follow the separately tested database restore procedure. Restoring a pre-deploy database can discard legitimate post-deploy submissions or community changes, so do not restore automatically or without an explicit impact review.
6. Keep importer cleanup and analytics retention/purge controls disabled unless separately authorized. Do not use rollback as a reason to delete historical analytics or submission data.

## Database considerations

Atlas used disposable test databases only. The production database and its environment were not read or changed. The code creates additive schema objects under a transaction and applies one marker-backed retention-cache owner index migration at importer-store startup. That migration reads existing candidates, evidence, and source records and writes derived index/unsafe-candidate rows without deleting the source records. A future deployment operator must take and verify a backup, rehearse the migration against an isolated sanitized copy, and record a restore path before deploying.

No database down-migration is provided or recommended. The safe default rollback is application-only while retaining additive schema state; data restoration is a separate owner-approved recovery action.

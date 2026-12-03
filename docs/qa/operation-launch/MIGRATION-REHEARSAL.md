# Operation Launch migration rehearsal

**Date:** 2026-12-03

**Production DB:** read-only aggregate and migration-marker inspection only. No migration or write was run against `/var/lib/echo-archives/community.sqlite`.

## Production marker and data snapshot

A read-only SQLite connection inspected `app_migrations` and aggregate counts. No record-level personal data was printed or copied. The production database had these markers:

- `catalog-import-v2-fts-backfill-2026-07-14`
- `catalog-import-v2-statuses-2026-07-14`
- `community-device-voting-reset-2026-06-21`
- `first-party-analytics-2026-09-15`

The historical destructive community-device voting reset marker is present, so that one-time reset will not repeat. The two Atlas importer-retention markers were absent: `catalog-import-copy-retention-owners-2026-12-02` and `catalog-import-retention-cache-owner-index-2026-12-02`.

Aggregate production counts at inspection: 153 importer candidates, 10,772 field-evidence rows, 954 importer sources, 628 source-cache rows, and 14 submissions. These counts describe the current live database and are not a copy of it in staging.

## Migration behavior

The new structural importer-copy retention migration runs inside the existing outer `migrate()` transaction. It creates retention owner/queue/unsafe-marker structures, indexes, triggers, and backfills. The marker makes it one-time. The transaction is all-or-nothing; rollback of the outer migration leaves the schema/data unchanged. Existing source rows are retained.

The separate cache-owner startup backfill runs in an immediate transaction before the HTTP listener binds. It reads importer candidates, evidence, and sources into in-memory maps, derives owner-cache rows and unsafe markers, and writes its marker only after success. It is retryable and marker-backed, but a large database can hold the SQLite writer lock while doing an unbounded in-memory read. A process interruption should roll back the transaction; successful retry is required before readiness. A code rollback does not roll back this schema or remove the marker; recovery after deployment is forward-fix or a separately approved database restore.

## Rehearsal results

`npm run test:database-migrations` passed 6/6 recovery tests, including historical upgrade/restart behavior, transactional rollback, backup restore, and foreign-key refusal. The full backend verification also passed on the candidate. A synthetic rehearsal used the exact release migration code and aggregate-scale table shapes, not a production copy:

| Exercise | Result |
| --- | --- |
| Structural retention migration | 31 ms; database grew 475,136 bytes; produced 8 queued owners, 1,164 submission owners, and 2 unsafe markers |
| Cache-owner migration, injected fatal error after 100 owner writes | Failed in 18 ms; transaction and marker rolled back |
| Retry after injected failure | Succeeded in 49 ms; database grew another 303,104 bytes; 1,243 owners were indexed |
| Repeated store creation after marker | 0 ms migration work |
| Aggregate integrity after success/retry | `integrity_check=ok`; foreign-key violations 0; source record counts and blob bytes unchanged |
| Approximate process high-water RSS | 65 MiB before to 82 MiB after the small synthetic run |

A separate optional 5× synthetic stress shape used 765 candidates, 53,860 evidence rows, 4,770 sources, and 3,140 source-cache entries. The structural migration took 70 ms. An injected failure took 78 ms; retry completed in 173 ms. It indexed 6,283 owners, passed integrity and foreign-key checks, and process RSS rose from about 82 to 144 MiB. This is useful failure/retry evidence, not a production duration or memory guarantee: synthetic row shapes and the real host differ.

The live database’s candidate/evidence/source counts are not 5× those of the representative small run; still, production runtime lock duration must be observed in a genuinely isolated, sanitized rehearsal before authorization. No production backup was restored or migration run.

## Catalogue preservation

Production had 760 shows versus 752 in source/staging; eight production-only shows were confirmed. The deploy implementation preserves the active production overlay's mutable show, collection, review, cover, generated-artifact, and metadata paths when preparing the next runtime. This is the key catalogue-preservation control. A source-level review and repository tests support it, but the exact release was not promoted on host and the carry-forward was not exercised there. Do not replace production runtime content with the 752-show build output.

## Deployment requirements

Before a future migration-bearing release:

1. Reconcile staging isolation and deploy the exact approved SHA to the isolated stage.
2. Take and independently verify a fresh online production backup using the command in [BACKUP-AND-RESTORE.md](./BACKUP-AND-RESTORE.md).
3. Confirm the production DB marker set without printing rows.
4. Observe migration duration, service memory, readiness, and DB growth in stage using representative sanitized volumes.
5. Keep the prior application artifact. If failure occurs, let the transaction roll back, keep production untouched until diagnosis, and use a reviewed forward fix or separately approved restore. Do not improvise a schema downgrade.

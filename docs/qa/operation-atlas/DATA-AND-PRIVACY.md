# Operation Atlas — Data and Privacy Review

**Status:** Source-level review; database inventory and data-owner decision remain open.
**Date:** 2026-12-03

## Scope and limits

The separate Phase 3 submission branch also contains generated migration, production-reconciliation, and privacy-redaction dry-run JSON reports. A redacted structural scan found record identifiers and one IP-like value in those reports. They remain preserved on their source branch, but must not be copied verbatim into the release tree or a public report. Any needed evidence should be reduced to reviewed aggregate counts with identifiers, paths, and network values removed.

This review covers retention code, SQLite schemas, analytics rollups, popularity ranking, and the Booki Library/privacy patch. It did not open or query the production database, the ignored local SQLite database, or any staging database. No analytics row, aggregate, submission, environment file, or production resource was changed. The actual configured retention values and presence/count of historical Library events therefore remain unverified.

## What the analytics tables contain

`analytics_events` stores event ID, event name, timestamp, visitor and session keys, page path, show/collection IDs, source, and validated event properties. The visitor/session values are keyed HMAC-SHA256 digests truncated to 32 hexadecimal characters; raw browser tokens are not stored. Client Library events contain the show ID and Library action/state, not Library notes or a local listening history.

The popularity tables are separate daily aggregates keyed by `show_id`, `event_day`, and `signal`, with an integer count. They do not store visitor or session keys. The contribution cooldown ledger stores HMAC-derived keys and timestamps and is pruned after the maximum 30-day cooldown. Analytics event classification and eligibility-audit tables retain event IDs and show/day/signal or moderation metadata, but do not have visitor/session-key columns.

The retention method `purgeExpiredEvents()` deletes old rows from `analytics_events` and eligible old rows from `analytics_visitors`, and prunes the cooldown ledger. It does not delete the daily popularity aggregate tables or the event-classification/eligibility-audit tables. The current analytics tests explicitly check that popularity aggregates survive raw event expiry.

## Retention and historical Library behavior in source

The code default for `ANALYTICS_RETENTION_DAYS` is 400 and the value can be overridden by environment configuration. The backend invokes the general data-retention service at startup and on the configured interval (five minutes by default). This is separate from importer-copy cleanup, which is opt-in and disabled by default. The deployed value and cleanup activity were not inspected.

The candidate also has marker-backed SQLite startup migrations. Schema creation and legacy-column backfills are wrapped in a transaction; submission event/idempotency tables are additive. The importer-retention cache-owner migration (`catalog-import-retention-cache-owner-index-2026-12-02`) scans existing importer candidates, evidence, and source rows, then writes derived owner-index rows and marks rows it cannot safely index. It does not delete the source records. It is idempotent after its migration marker is written. Atlas exercised migrations only in disposable test databases; this migration was not run against production or shared local data. A real deployment would perform this write at startup and needs a verified backup and an isolated staging rehearsal first.

Previously accepted `Show Saved` and `Library State Changed` events feed both raw event storage and popularity signals. Daily aggregate rows outside the retained event range are migrated under `legacy:` names and kept to preserve lifetime counts. The popularity scorer still reads legacy `show_saved`, `library_listening`, and `library_finished` signals. As a result, historical Library behavior can continue affecting lifetime Popular ranking after visitor/session-keyed raw rows expire.

The Atlas candidate integrates the Booki change: those Library event names are absent from the current client discovery-event contract, and the Library UI does not emit them. The backend's current discovery-event allowlist also excludes them, so new submissions using those names are not accepted through the discovery analytics path. Existing store logic still recognizes the historical names when computing old signals; no migration or cleanup is implied by the code change. The Library and analytics regression tests cover the updated behavior.

## Privacy implications and recommendation

The raw event rows are pseudonymous, not anonymous: visitor/session HMACs and event-level paths/properties remain linkable within the configured retention window. The daily popularity aggregates are identity-free at the schema level, but show/day/signal counts can be small; no re-identification assessment has been performed. The event-classification and eligibility-audit tables also outlive raw-event deletion in the current code and should have an explicit retention review, even though their schema contains no visitor/session keys.

Recommended handling for this release:

- Stop collecting Library save/status events going forward and keep My Shows searches, filters, state, and local history out of URLs and analytics.
- Allow existing pseudonymous raw events to expire under the established analytics retention setting; do not extend their retention.
- Make no historical database change in this operation. Preserve existing identity-free aggregate rows pending a data-owner decision about whether legacy Library signals should continue influencing lifetime ranking.
- Before any aggregate deletion, reclassification, anonymization, or classification-table purge, prepare a migration and rollback on a disposable database copy and obtain a separate privacy/product decision.

This is a recommendation, not an approved change to historical data. The open decision is whether legacy Library aggregates remain in lifetime ranking after event collection stops. The actual production row counts, configuration override, and backup/restore behavior for a historical-data migration remain unknown.

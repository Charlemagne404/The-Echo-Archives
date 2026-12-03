# Operation Launch privacy and configuration review

**Date:** 2026-12-03. No production environment values, analytics rows, Library-derived aggregates, or retention records were changed.

## Retention policies

The source and consolidated docs distinguish importer-submission copies from listener intake: importer copies are retained for 90 days after valid terminal closure; listener intake personal data is retained for 180 days. Historical cleanup remains a separate, disabled/owner-gated operation. These policies are documented and the current source behavior is covered by retention tests. The effective production environment overrides were not read, so configuration-to-runtime agreement on the live host is not fully proven. Staging validation passed with importer-copy retention disabled. Do not execute historical cleanup or change retention settings as part of this release.

`ANALYTICS_RETENTION_DAYS` defaults to 400 in source. The production environment override and live retention-table state were not inspected. Raw pseudonymous visitor/session events have a retention job; identity-free daily popularity aggregates and classification/eligibility audit tables are not deleted by the same raw-row cleanup. Small aggregates can still disclose behavior even without identity columns. Confirm the effective production value and owner-approved aggregate retention policy before GO.

## Historical Library-derived popularity — owner decision required

The Library is browser-local IndexedDB. Current client and ingestion contracts stop sending Library save/status signals; query/filter state is not placed in URLs or analytics. Historical analytics already recorded `Show Saved` / `Library State Changed` events and corresponding legacy popularity signal rows (`show_saved`, `library_listening`, `library_finished`). The Popular scorer still consumes these lifetime signals. Raw event expiry does not remove all historical aggregates or necessarily change lifetime rankings. Production aggregate counts were not inspected.

| Option | Effect | Cost / risk |
| --- | --- | --- |
| Preserve identity-free aggregates and let them continue to influence lifetime Popular | Keeps historical rank continuity and avoids destructive changes | Continues the Library-derived ranking influence; small aggregate counts may remain disclosive |
| Freeze/remove Library signals from Popular scoring while retaining rows | Stops future ranking influence while preserving audit/recovery data | Changes rankings; requires a reviewed, versioned scoring cutoff and reproducibility check |
| Delete or reclassify historical aggregate/audit rows | Strongest minimization of old Library influence | Irreversible without backup; changes rankings and destroys audit evidence |

**Recommendation:** leave historical aggregates unchanged for this release. New Library events are already suppressed and raw rows should expire under the existing retention policy. Ask the data owner to choose a versioned scoring cutoff if these historical signals must stop affecting Popular. Do not backfill, delete, reclassify, or rescore historical data without that decision and a separately reviewed migration.

## Public interfaces

Source review and local requests found:

- Public API v1 exposes GET/HEAD/OPTIONS, bounded paging and query sizes, published catalogue projections, and explicit error/cache envelopes. CORS is intentionally public for read-only catalogue data. Rate limits are in-memory per IP and per application process (120/minute in source); effective upstream proxy and edge limits were not independently verified.
- MCP is stateless and read-only, with eight bounded tools, a 24 KiB request-body cap, exact host/origin validation, no cache, and a 60/minute per-IP in-process limiter. Local `initialize`, `tools/list`, and `get_archive_overview` calls passed; all eight tools appeared in the listing.
- Feeds and OPML are public read-only exports. RSS timestamps are based on authored dates. The exact local routes returned valid HTTP 200 responses.
- Embeds are standalone scriptless HTML with restrictive CSP, no third-party fetches/cookies/analytics, and a scoped framing exception. The frame policy applies to embed documents; global pages keep their ordinary anti-framing policy. Local show, collection, similar, and recent embeds returned 200; browser tests also exercise desktop/mobile transport behavior.
- Listener Library data stays in browser IndexedDB. Browser tests cover backup/import, storage denial, local filtering, and the absence of analytics/network/community/submission side effects from an unused Library.

These are source and disposable-local checks. Public production candidate paths returned 404 during the audit because the candidate was not deployed; those responses are expected and are not candidate acceptance failures.

## Conditional analytics integrity risk

`ANALYTICS_INGEST_HARDENING_ENABLED` and `POPULARITY_EVENT_ELIGIBILITY_ENABLED` default false. If effective production values are absent/false, anonymous eligible client analytics may still affect raw popularity input with only schema validation and a 180/minute database-backed IP throttle; high-confidence classification is opt-in. The production values were not visible, so this is a conditional risk, not a confirmed live exploitation. Before launch, a privileged owner must confirm the effective flags and decide whether anonymous analytics may influence rankings; do not silently change score policy in this release.

## Configuration boundary

Staging's protected `staging.env` passed `deploy/validate-env.js staging` without revealing values. Its database path was separate, external integrations and automated jobs were disabled, and only synthetic test credentials were used for the disposable local stage. The production environment file was root-owned mode `0600`; its contents and candidate-specific effective flags remain unverified here. The production service's existing start-time config validators had passed, which is not the same as confirming all launch policies.

Required owner review before GO: analytics hardening/popularity flags, `ANALYTICS_RETENTION_DAYS`, importer-copy retention flag and schedule, Turnstile/rating-write configuration, maintainer auth, all production integration credentials, and safe log/backup destinations. Values should be validated through the existing redacted preflight tools under authorized privilege; never paste secret values into reports.

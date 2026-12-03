# Operation Atlas Security Review

**Date:** 2026-12-03
**Candidate:** `codex/echo-production-readiness-20261202`
**Scope:** Integrated source, local tests, public API/embed/MCP routes, maintainer authentication, request protections, and analytics data handling.

## Review result

The scoped source review found no known critical security blocker in the integrated candidate. The controls below were reviewed in code and covered by the repository's targeted or full test suites. This is not a penetration test, live-environment audit, or dependency vulnerability assessment. Production hosts, databases, secrets, and environment files were not accessed.

## Controls reviewed

- **Public data API:** `/api/v1` exposes read-only `GET`, `HEAD`, and `OPTIONS` handlers. Requests are bounded by endpoint-specific filters, ID validation, page-size and offset limits, and rate limiting. Wildcard CORS is intentional for the public catalogue; mutation methods are not exposed.
- **Embeds:** Embed routes accept read-only requests, reject unexpected query parameters, and render bounded catalogue content without executable scripts. Their response policy permits framing from any origin (`frame-ancestors *`) so publishers can embed public archive cards. This broad framing permission is intentional and should remain limited to the embed routes.
- **MCP endpoint:** The stateless MCP route checks the request host and origin, limits request size, rate-limits access, disables caching, and exposes read-only tools. Local development exceptions are explicitly scoped in code.
- **HTML response policy:** Public HTML uses a restrictive Content Security Policy, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and a strict-origin referrer policy. Requests carrying cookies or authorization, query strings, and negotiated Markdown avoid shared public caching.
- **Maintainer sessions:** Session identifiers are random, signed with HMAC-SHA256, compared using a constant-time digest comparison, and expire. Cookies use `HttpOnly`, `SameSite=Lax`, and `Secure` under HTTPS. Maintainer routes require a valid session; mutation routes also enforce same-origin checks.
- **Analytics ingestion:** The discovery client has a small event and property allowlist, validates enumerated values and controlled IDs, and excludes raw query text, review/submission text, email, IP, user-agent, session, and device identifiers from event properties. Current ingestion does not accept the removed Library save/status event names.
- **Retention operations:** Importer-copy cleanup remains disabled unless explicitly enabled and configured; listener-intake retention is kept separate. No cleanup or purge was executed during Atlas.

## Residual risks and limitations

1. The public API and embeds intentionally expose public catalogue data to anonymous callers. Rate limits and input bounds reduce resource abuse but do not make those routes private.
2. The embed policy allows any site to frame embed responses. A later policy change should preserve this behavior only for the embed endpoints.
3. Analytics visitor and session keys are HMAC-derived pseudonyms, not anonymous identifiers. Raw event paths and properties can remain linkable for the configured retention window.
4. Daily popularity aggregates and event-classification/eligibility audit rows outlive raw-event deletion in the current retention method. This review did not inspect the live database, configured production retention override, or historical row counts.
5. No production or staging security scan was run. No dependency audit, external penetration test, secret-store review, or deployment-network review is claimed.

## Release handling

- Keep production credentials and data out of test fixtures, reports, and public artifacts.
- Verify production environment values and access controls during the separately authorized deployment preparation; none were read for this operation.
- Keep historical analytics and retention tables unchanged until the data owner approves a separate plan.
- Restrict the permissive framing policy to public embed responses if route or middleware behavior changes.

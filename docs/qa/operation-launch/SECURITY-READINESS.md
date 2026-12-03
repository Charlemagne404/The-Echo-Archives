# Operation Launch security readiness

**Date:** 2026-12-03. Review target: exact release content based on `0f40f8020dc3c97a2cd3161140ff42d6a86a4d24`, plus a source-only Operation Launch hardening branch. No active security test was run against production.

## Application controls reviewed

Source review found no obvious public authorization bypass. Maintainer writes require an authenticated signed, expiring session and same-origin request checks. Login is rate-limited; private pages are noindex. Local synthetic checks returned 401 before login, 204 on a local-only synthetic login, and 200 after session authentication. No real production passphrase was read or used.

The public API is read-only and validates/bounds inputs and page sizes. MCP is stateless, bounded and exposes only catalog reads. Source has host/origin checks and the local protocol exercise passed. The request limiter is in-process; effective Caddy/Cloudflare forwarding and rate-limit policy were not independently verified. Public API CORS is intentionally permissive for its public read surface.

Importer fetch code validates and pins DNS answers, rechecks redirects, and bounds time/bytes. Embeds are scriptless and use a separate restrictive CSP and framing permission. Main-site security headers and Caddy templates were reviewed in source, but the live Caddy/Cloudflare/TLS/firewall state was not fully audited. No full penetration test, external scanner, physical-device review, or staging-to-production network probe was run.

## Staging isolation finding and source mitigation

The live host's staging and production services used the same `echo-archives` Unix account. The observed stage unit had separate DB and writable directories, but an empty `InaccessiblePaths`, `PrivateNetwork=no`, and no IP allow/deny rules. The same account can traverse shared release/runtime roots; file separation alone did not establish isolation.

The Operation Launch branch adds `ProtectProc=ptraceable` and `InaccessiblePaths` fences over the production SQLite directory, backup directory, production runtime tree, and production environment file. A regression assertion was added, `systemd-analyze verify deploy/echo-archives-staging.service` passed, and the full local verification passed. These are source improvements only: they are not installed on the host. They also do not create a dedicated staging Unix account or prevent staging from making loopback requests to production's `127.0.0.1:3010`. The existing staging unit must not be used for candidate deployment until a privileged owner installs reviewed isolation controls and verifies them after service restart. Prefer a separate service identity plus an explicit block on production loopback APIs; keep external services disabled and verify filesystem access from the effective staging process.

No `PrivateNetwork`, firewall, DNS, Caddy, or production network rule was changed. Do not claim staging is isolated based on the branch change alone.

## Dependencies and automated checks

- `npm audit`: zero reported vulnerabilities.
- `npm audit --omit=dev`: zero reported vulnerabilities.
- Current repeat `npm --prefix backend run test:security`: 56/56 passed.
- An earlier serial run timed out one maintainer test waiting for the local health listener; the exact test passed alone, and the current full security suite then passed. This is recorded as load-related flakiness, not a persistent failure.
- Focused importer fetch-safety: 10/10 passed.
- Full `npm run verify`: passed, including tools, backend, and required Chromium browser suites.
- A focused common-secret-pattern scan returned no matches. This is not a comprehensive secret audit; the protected production env was not read.

The workflow previously referenced `actions/checkout@v4` and `actions/setup-node@v4`, whose metadata used Node 20. GitHub ended Node 20 availability on hosted runners on 2026-09-23 and recommends current Node 24 actions. The workflow now uses `@v5` for both actions on the Operation Launch branch. This removes obsolete runtime metadata and avoids relying on runner compatibility fallback; the YAML change passed local full verification. GitHub's official [Node 20 retirement notice](https://github.blog/changelog/2026-09-23-node-20-is-no-longer-available-in-github-actions/), [checkout v5 metadata](https://raw.githubusercontent.com/actions/checkout/v5/action.yml), and [setup-node v5 metadata](https://raw.githubusercontent.com/actions/setup-node/v5/action.yml) document the current runtime. Hosted CI must pass on the submitted PR before this change is accepted.

## Open risks

1. Effective production analytics and retention flags are protected and unverified. Confirm them through redacted preflight.
2. The historical Library-to-Popular decision is unresolved; see [PRIVACY-AND-CONFIGURATION.md](./PRIVACY-AND-CONFIGURATION.md).
3. Staging's current host isolation is inadequate; source fences are not active, and network/identity separation remains open.
4. In-memory rate limiting is per process; confirm single-process topology and edge limits.
5. Production DB/backup/secret filesystem access has not been tested under a candidate stage account.

**Security gate:** NO-GO until staging isolation and effective production configuration are confirmed by the authorized owner, and remaining conditional analytics behavior is accepted or corrected through a reviewed change.

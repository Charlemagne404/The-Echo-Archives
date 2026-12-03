# Operation Canopy: external handoff

## Candidate boundary

- Candidate checkout: `/tmp/echo-archives-growth-platform-20261201`
- Branch: `codex/echo-growth-platform-20261201`
- Starting revision: `4656c17f8af5c018b36124af4d4d497db5215eac`
- Canonical checkout: `/home/charlie/echo-archives` (left untouched by this campaign)
- Production: no deployment, public data mutation, remote push, or merge was performed by this workstream.

The candidate is intentionally isolated because the canonical checkout contains separate uncommitted Cathedral, reliability, submission, and UI work. Reconcile this candidate with those worktrees after the local review. In particular, review server composition, page manifest, sitemap, public page renderer, build script, docs, and creator / collection page edits during integration.

## Intended deliverables

- Read-only public API v1 with OpenAPI contract, ETags, CORS, bounded pagination, and rate limits.
- RSS update feeds and per-collection/all-catalog OPML.
- Static, no-script creator embeds with scoped frame policy and a portal generator.
- Official MCP SDK server exposing public read tools only.
- Research and Data Lab with source-backed and derived relationship semantics.
- Press kit with verified current counts, existing logos, and a product screenshot.
- Documentation, a baseline report, and focused security / protocol / route tests.

## Review and validation

Use focused Node test suites for the new pure services, Express routes, MCP SDK client flow, HTML pages, and generation output. Review generated assets and avoid running the full root `verify` pipeline without checking its write-capable catalog build first. The owner should review the complete diff before any later merge or deployment. No rights or legal pages and no project license file are part of this candidate.

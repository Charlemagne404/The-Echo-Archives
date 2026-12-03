# Echo Archives MCP server

Connect an MCP-compatible client to:

```
https://echoarchives.net/mcp
```

The endpoint uses the official TypeScript MCP SDK's stateless Streamable HTTP handler. It supports the current `2026-07-28` per-request protocol and the stateless legacy compatibility path. Every request creates a fresh server instance. GET and DELETE session operations are not supported. No account or API key is required for public reads.

The endpoint validates Host and any supplied Origin against the canonical site host. It is read-only, limited to 60 requests per minute per client IP in one application process, and subject to deployment edge limits. Requests and responses are not cached.

## Tools

| Tool | Purpose |
| --- | --- |
| `search_shows` | Search public shows, collections, and entities using the archive's current discovery ranking |
| `get_show` | Retrieve one published show by ID |
| `find_similar_shows` | Retrieve authored recommendations and catalog matches with source labels |
| `list_collections` | Paginate and filter curated listening paths |
| `get_collection` | Retrieve one public collection |
| `search_entities` | Search and paginate public creator and organization records |
| `get_entity` | Retrieve one public creator or organization and linked show IDs |
| `get_archive_overview` | Retrieve current counts and catalog coverage for this archive |

List and search tools accept optional bounded limits and offsets. Similar-show matches identify authored and computed sources separately. Computed similarity is a catalog match, not an editorial assertion.

## Example client configuration

Client configuration varies by application. Where remote Streamable HTTP servers are supported, add the endpoint URL above. No shell command, local runtime, credential, or write scope is required.

For a minimal HTTP protocol check, send an MCP `initialize` request as JSON over POST:

```sh
curl -i 'https://echoarchives.net/mcp' \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2026-07-28","capabilities":{},"clientInfo":{"name":"curl-check","version":"1.0"}}}'
```

## Boundaries

The server exposes public catalog records and aggregate counts only. It has no tools for submissions, ratings, reviews, moderation, analytics, Listener Library state, or catalog changes. API access does not grant a right to reproduce or redistribute catalog contents.

# Public API v1

The Echo Archives API is a read-only interface over the same published catalog used by the site. Its base URL is `https://echoarchives.net/api/v1`; the discovery document is `/api/v1` and the machine-readable contract is `/api/v1/openapi.json` (OpenAPI 3.1).

The interface is versioned by URL. The current version is `1`. Within v1, additive response fields and new read-only endpoints may be added; existing fields will not be removed or change meaning without a new major path. Every JSON response body includes `meta.apiVersion` except the discovery document, which has a top-level `apiVersion`. A `304 Not Modified` response has no body.

## Endpoints

| Method and path | Purpose |
| --- | --- |
| `GET /api/v1` | Discovery document, links, version, rights boundary |
| `GET /api/v1/shows` | Paginated published-show discovery |
| `GET /api/v1/shows/{id}` | One published show |
| `GET /api/v1/shows/{id}/similar` | Curated and current catalog-match recommendations |
| `GET /api/v1/collections` | Paginated public collections |
| `GET /api/v1/collections/{id}` | One collection |
| `GET /api/v1/entities` | Paginated public creators and production organizations |
| `GET /api/v1/entities/{id}` | One public entity and its linked show IDs |
| `GET /api/v1/search?q=...` | Cross-catalog search across shows, collections, and entities |
| `GET /api/v1/stats` | Current public catalog and relationship counts |

All record URLs use stable archive IDs and include `canonicalUrl` where a public HTML page exists.

## Pagination and filters

List endpoints accept `limit` (default `25`, range `1–100`) and `offset` (default `0`, maximum `10000`). Responses use the same envelope:

```json
{
  "data": [{ "id": "solar", "canonicalUrl": "https://echoarchives.net/shows/solar" }],
  "meta": { "apiVersion": "1", "count": 1, "total": 1, "limit": 25, "offset": 0 },
  "links": { "self": "https://echoarchives.net/api/v1/shows?limit=25&offset=0" }
}
```

`GET /shows` supports `q`, `genre`, `tone`, `format`, `tag`, `releaseStatus`, `completionStatus`, `reviewStatus`, and `entityId`. Search uses Echo's existing discovery ranking; when `q` is present each show record also includes its archive match score and reasons. Other filters match catalog values exactly without case sensitivity. Collection lists support `q` and `kind` (`curated`, `editorial`, or `similarity`). Entity lists support `q` and `type` (`person`, `production-company`, `studio`, or `network`). `q` is limited to 200 characters; other text parameters are limited to 120 characters. Unknown parameters and invalid values return `400`.

## JavaScript

```js
const url = new URL("https://echoarchives.net/api/v1/shows");
url.searchParams.set("genre", "sci-fi");
url.searchParams.set("completionStatus", "completed");
url.searchParams.set("limit", "20");

const response = await fetch(url);
if (!response.ok) throw new Error(`Echo API returned ${response.status}`);
const { data, meta, links } = await response.json();
console.log(`${meta.total} matching shows`, data, links.next);
```

## Python

```python
from urllib.parse import urlencode
from urllib.request import urlopen
import json

query = urlencode({"q": "quiet science fiction", "limit": 10})
with urlopen(f"https://echoarchives.net/api/v1/shows?{query}") as response:
    result = json.load(response)

for item in result["data"]:
    print(item["title"], item["canonicalUrl"])
```

## curl

```sh
curl -i 'https://echoarchives.net/api/v1/shows?format=full-cast&limit=10'
curl -i 'https://echoarchives.net/api/v1/shows/solar/similar'
curl -i 'https://echoarchives.net/api/v1/search?q=space%20mystery'
```

## Errors

Errors use `{ "error": { "code": "...", "message": "..." }, "meta": { "apiVersion": "1" } }`. Invalid query parameters return `400`, unknown records and paths return `404`, unsupported write methods return `405`, and rate-limit responses return `429` with `Retry-After`. Error responses are `no-store`.

## Caching and request limits

Successful resources use `ETag` and `Cache-Control: public, max-age=60, stale-while-revalidate=300`. Send `If-None-Match` to receive `304 Not Modified`. Public GET and HEAD requests support cross-origin reads through `Access-Control-Allow-Origin: *`; credentials are never enabled. OPTIONS preflight is supported. Writes are not supported.

The anonymous service allows up to 120 requests per minute per client IP in one application process. `RateLimit-Limit`, `RateLimit-Remaining`, and `RateLimit-Reset` describe the active window. Repeated abusive traffic may be further limited by the deployment edge.

## Compatibility, privacy, and rights

Only published public shows, collections, entities, and aggregate archive statistics are exposed. The API does not include maintainer functions, submission records, private analytics, or Listener Library state. The API is read-only and does not provide playback.

The public reference data and API mirror the site's current public information. Catalog text, cover art, names, trademarks, and other third-party materials remain subject to their respective rights. API access is not a license to reproduce or redistribute catalog contents; see [/copyright](https://echoarchives.net/copyright) and [/terms](https://echoarchives.net/terms). The project license remains all rights reserved.

# Public data and attribution reference

The developer interface reads the same published catalog used by The Echo Archives website. Stable IDs identify shows, collections, and entities. Canonical URLs point to human-readable pages.

## JSON resources

| Resource | URL | Contents |
| --- | --- | --- |
| API discovery | `/api/v1` | Version, documentation, rights boundary, and endpoint templates |
| OpenAPI | `/api/v1/openapi.json` | OpenAPI 3.1 contract for API v1 |
| Shows | `/data/shows.json` | Public runtime projection of published show records |
| Collections | `/data/collections.json` | Public curated, editorial, and similarity collections |
| Entities | `/data/entities.json` | Public creator, production-company, studio, and network records |
| Entity graph | `/data/entity-graph.json` | Typed credits, reverse show membership, and derived shared-show connections |
| Search projection | `/data/search-index.json` | Search-oriented projection; use shows for complete public show data |
| Archive statistics | `/api/v1/stats` | Current public counts and catalog coverage |

## Projection and attribution

Show records are emitted using the site's public runtime serializer. They exclude maintainer-only fields, unresolved/private records, and browser-local Listener Library data. Use the API's public projection or the `/data` resources; do not treat source files or internal catalog fields as public API guarantees.

Show `entityLinks` are authored source-backed credits with a role. The entity graph's `edges` repeat those credits. Its reverse `showIds` membership is derived from the same edges. `entityConnections` represent entities co-occurring in credits on one or more shows; they do not establish that the entities are affiliated.

Authored `similarTo` recommendations and algorithmic catalog matches are separately identified. A match from catalog similarity is not an editorial review. Archive ratings are editorial; community ratings represent listener responses. Creator verification checks factual metadata sources and does not imply creator approval of ratings or reviews.

## Research data lab

The [Research and Data Lab](https://echoarchives.net/research) summarizes values currently present in published catalog fields. Missing values are not interpreted as zero industry activity, and the archive counts are not market totals. The page labels authored versus derived graph data.

## Rights

Catalog descriptions, editorial reviews, ratings, artwork, names, trademarks, and source materials may be protected by their respective rights. Public API access does not grant permission to reproduce or redistribute catalog contents. The Echo Archives project license remains all rights reserved; see the site's [Terms](https://echoarchives.net/terms) and [Copyright & Takedown](https://echoarchives.net/copyright).

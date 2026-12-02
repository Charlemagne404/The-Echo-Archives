# RSS feeds and OPML exports

The feeds describe updates to public Echo Archives records. They do not mirror third-party podcast episodes and include no audio enclosures.

## RSS feeds

| URL | Items |
| --- | --- |
| `/feeds/new-shows.xml` | Published show records with a valid authored `createdAt` date |
| `/feeds/new-reviews.xml` | Published full editorial reviews with a valid `reviewPublishedAt` date |
| `/feeds/updated-shows.xml` | Published show records with a valid authored `updatedAt` date |
| `/feeds/collections.xml` | Public collections with a valid authored `updatedAt` date |

Each feed is limited to 50 items by default, capped at 100. Items link to canonical show or collection pages. Stable tag URIs are used as GUIDs. A date is emitted only when the corresponding catalog field contains a valid date. Dates are not generated from feed request time.

Feeds are advertised with RSS autodiscovery links on public HTML pages. Responses use `application/rss+xml`, ETags, a five-minute cache lifetime, and noindex headers.

## OPML exports

- `/exports/opml/all-shows.opml`
- `/exports/opml/collections/{collection-id}.opml`

The export contains show title, RSS URL, and an HTML website URL when one is separately recorded. It skips records with missing or malformed RSS links, known listening-platform links, RSS values that duplicate a known website or official link, and repeated feed URLs. OPML never substitutes an Apple Podcasts, Spotify, or ordinary website URL for an RSS feed.

The OPML document title reports included, excluded, and duplicate counts. An outline is included only when a public show record has a valid HTTP(S) RSS URL. Collection exports use the collection membership order.

Example:

```sh
curl -L 'https://echoarchives.net/exports/opml/collections/best-for-long-walks.opml' -o listening-path.opml
```

Exports are noindex, cached with ETags, and do not accept query parameters.

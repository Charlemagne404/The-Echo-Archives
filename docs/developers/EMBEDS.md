# Creator sharing embeds

Embed a compact, responsive public archive card with an iframe. The developer portal at [/developers#creator-sharing](https://echoarchives.net/developers#creator-sharing) generates a code snippet and sandboxed preview from published records.

## Routes

| Route | Displays |
| --- | --- |
| `/embed/show/{show-id}` | One published show card |
| `/embed/collection/{collection-id}` | A collection summary and up to five published members |
| `/embed/similar/{show-id}` | Up to five authored or archive-computed similar shows |
| `/embed/recent` | Up to five recently added shows with valid authored creation dates |

Add `?attribution=off` to omit the compact Echo Archives attribution. Attribution is on by default. No other query parameters are supported.

## Example

```html
<iframe
  src="https://echoarchives.net/embed/show/derelict"
  title="Derelict · The Echo Archives"
  width="100%"
  height="150"
  loading="lazy"
  style="border:0;max-width:100%;"
  referrerpolicy="strict-origin-when-cross-origin"
  sandbox="allow-popups allow-popups-to-escape-sandbox">
</iframe>
```

The example height fits one card. For a collection use about 470px, for similar shows about 440px, and for recent shows about 460px. Adjust height for the parent page's width and its own font rendering.

The widget document is standalone HTML with inline CSS only. It loads no JavaScript, analytics, cookies, fonts, or third-party assets. The response permits framing, uses a restrictive Content Security Policy, and is marked noindex. The iframe sandbox does not grant scripts or same-origin access.

Show cards link to canonical show pages. They may display artwork, up to two catalog tags, and an archive rating when one is present. Archive ratings are editorial and are not community scores or creator endorsements. A creator verification badge is not rendered as approval of reviews.

## Rights

Embedding links to public pages; it does not license cover artwork or catalog text for copying into another product. Keep the iframe source and its canonical links intact. See the site's [Terms](https://echoarchives.net/terms) and [Copyright & Takedown](https://echoarchives.net/copyright) process.

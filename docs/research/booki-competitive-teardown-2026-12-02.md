# Booki competitive teardown and Echo improvement report

**Research date:** 2 December 2026  
**Scope:** Public Booki website, rendered browser journeys and observable technical surface; Echo Archives code, documentation and read-only local browser preview.  
**Outcome:** Research only. No Echo application, catalogue, database, configuration, deployment or production service was changed.

## Evidence and method

This report distinguishes:

- **Observed** — directly seen in the rendered sites, URLs, response metadata, or repository source.
- **Interpretation** — what the observed choice appears to do for a visitor, including limits and trade-offs.
- **Recommendation** — a proposed Echo improvement, not an implemented change.

Booki was explored in an actual browser at desktop 1440 × 900 and mobile 390 × 844. I started at the homepage, followed navigation and related links, scrolled long pages, opened mobile navigation and filter drawers, searched, changed filters, inspected sort/view controls, expanded price details and followed representative links across the catalogue. Browser screenshots were saved as PNGs in [`assets/booki-competitive-teardown/`](assets/booki-competitive-teardown/). Booki captures use a fresh browser profile, so its first-visit cookie notice is visible; that is the actual initial-load state. The browser session used the visible rendered page, not an HTML-only crawl.

For structure, I reviewed Booki's robots file and sitemap index, inspected representative HTML, link and metadata patterns, and used a bounded set of normal public page requests. The robots file specifies a ten-second crawl delay and disallows private or operational routes. I did not crawl the full book catalogue. The author sitemap endpoint returned HTTP 429; I stopped further direct crawling rather than retrying around that limit. The sitemap and page inventory below therefore distinguish known sitemap counts from the sample actually inspected.

Echo was inspected from the current repository and in the browser through a read-only static preview. The homepage and collections directory rendered; homepage search and filters were exercised. The static preview cannot serve Echo's backend clean-route show/collection pages, so I inspected their templates and data flow in source instead of starting Express or connecting to a database. The Echo homepage has desktop and mobile captures. I omit a collection screenshot because the saved headless capture remained in its loading skeleton state even though the visible browser directory was explored. No purchases, account creation, submissions, newsletter signups, external setting changes, tests or npm verification commands were run.

## 1. Executive summary

Booki turns a very large book-pricing catalogue into a series of clear consumer tasks: discover a book, narrow by useful facts, compare the cost of the same edition, understand price changes, and continue through author, series, category or theme links. Its strongest work is not a particular color or card. It is the separation of discovery intents: “popular,” “price dropped,” “new,” “many stores,” and “seasonal” are presented as different routes, with counts and next steps that make those routes understandable.

Echo already has the more appropriate visual identity for its subject and a more audio-specific editorial model. Its dark cinematic homepage, mood and listening-context filters, source-backed creator/entity graph, “shows like” routes, collection-specific reasons, and separate archive/listener scores should be preserved. Copying Booki's light retail styling, extensive book taxonomy or commerce mechanics would weaken the archive.

The most useful opportunities are focused:

1. **Polish the mobile browse shell:** the mobile view is usable, but it exposes both the hamburger and a second navigation row, and its document content measured about 8 px wider than the 375 px CSS viewport in the 390 px browser capture. Keep quick discovery available while removing accidental page-level overflow and checking wrap behavior.
2. **Make homepage shelves explain their selection more consistently:** Echo has strong shelves already, but some shows recur between picks, recently added, the main archive, and similar-show routes. Booki makes the reason for a shelf explicit. Echo should retain its editorial voice and clarify each shelf's purpose and overlap.
3. **Put Echo's intent-based collections closer to the first decision:** the collections model is already strong. Improve its visibility and context rather than creating another generic genre directory.
4. **Expose confidence and provenance on show facts:** Booki's price history and methods illustrate how a catalogue can explain where data comes from, but its own policy pages contradict each other. Echo can do better with modest, source-linked metadata notes only where the catalogue supports them.
5. **Make the existing private Listener Library easier to discover:** Echo's browser-local, opt-in model protects privacy and avoids an account gate. A clear entry point and explanation would help returning visitors without copying Booki's login-first favorites and alerts.

Booki's largest weakness in this sample is trust coherence. Its detail page, price graph and FAQ showed different current-price statements, its seasonal/theme counts varied across surfaces, and its FAQ and methodology disagreed about whether non-partner retailers appear. A clear catalogue can still lose credibility when its own freshness and inclusion rules disagree.

**Screenshots:** [Booki desktop homepage](assets/booki-competitive-teardown/booki-home-desktop-1440x900.png), [Booki mobile homepage](assets/booki-competitive-teardown/booki-home-mobile-390x844.png), [Booki filtered search](assets/booki-competitive-teardown/booki-search-dune-desktop-1440x900.png), [Booki book detail](assets/booki-competitive-teardown/booki-book-detail-harry-potter-1440x900.png), [Booki audiobook services](assets/booki-competitive-teardown/booki-audiobook-services-desktop-1440x900.png), [Echo desktop homepage](assets/booki-competitive-teardown/echo-home-desktop-1440x900.png), [Echo mobile homepage](assets/booki-competitive-teardown/echo-home-mobile-390x844.png).

## 2. Booki overview

**Observed.** Booki is a Swedish book discovery and price-comparison service. Its public promise combines a large catalogue, current prices from retailers, historical price context, book tips, themed pages, rankings, audiobook subscription information and practical reading tools. The homepage introduces both discovery and price comparison without making the visitor choose one product area first. The main header links to book tips, themes, trends, price drops, audiobooks and favorites; a large search field is the most direct route into the catalogue.

The standard book site uses Swedish labels, Swedish currency, Swedish retailer coverage and Swedish editorial/category language. A separate dark audiobook surface has its own navigation and service comparison content. Booki is therefore a family of related discovery tools around book purchasing and listening, rather than one uniform catalogue template.

**Interpretation.** Booki serves several visitor intents well: “I know what I want; where is it cheapest?”, “I want a recommendation,” “I want to browse a mood/category,” and “I want to compare audiobook subscriptions.” The navigation and page templates give these intents distinct destinations. For Echo, the useful lesson is to make the listener's next decision obvious, not to reproduce Booki's retail breadth.

## 3. Complete information architecture

### Public site map (observed representative structure)

```text
Booki
├── Home /
│   ├── Search results /bok/sok?q=…
│   ├── Book tips /boktips
│   │   ├── trending, clicked, newest, price-drop and discount shelves
│   │   └── format-, price- and history-oriented lists
│   ├── Theme index /tema
│   │   └── seasonal and evergreen themes /tema/{slug}
│   ├── Category index /kategori
│   │   └── nested category pages /kategori/{slug}
│   ├── Current trends /trendande and popularity lists
│   ├── Price drops /prisfall and campaign/seasonal surfaces
│   ├── Books /bocker and individual book editions /bok/{isbn}/{slug}
│   │   ├── author /forfattare/{slug}
│   │   ├── publisher /forlag/{slug}
│   │   ├── series /serie/{slug}
│   │   ├── categories, themes, awards and retailer offers
│   │   └── price history and store comparison
│   ├── Series directory /serie
│   ├── Publisher and author directories /forlag, /forfattare
│   ├── Awards /priser and award archives /priser/{award}-{year}
│   ├── Audiobooks /ljudbocker [separate dark product surface]
│   │   ├── audiobook detail /ljudbocker/bok/{isbn}
│   │   ├── narrator /ljudbocker/upplasare/{slug}
│   │   ├── services /ljudbocker/tjanster
│   │   └── guides /ljudbocker/guider and articles
│   ├── Retailer directory /butiker and retailer profiles
│   ├── Public statistics /bokprisindex
│   ├── Tools /verktyg (including reading-time estimate)
│   ├── Seasonal, release and editorial pages
│   ├── About /om-oss, contact /kontakt
│   ├── FAQ /faq, methodology /hur-det-fungerar, help /hjalpcenter
│   ├── Accessibility /tillganglighet and legal pages
│   └── Account /konto/logga-in → favorites and price alerts
└── Shared footer: Explore, help/support, about, legal, categories,
    newsletter and social links
```

The current public root sitemap exposed approximately 810 URLs across categories, themes, tips, guides, upcoming and newly released books, stores, tools and static editorial pages. It listed 82 theme URLs, 23 book-tip pages, 20 audiobook guides, 14 upcoming releases, 13 new-release pages, 12 store pages and three tools. A book sitemap index linked three 50,000-URL shards, indicating at least 150,000 book URL slots, but those shards were not crawled or deduplicated. Author sitemap listings used two shards; one author-sitemap request returned 429. These are sitemap observations, not a census of valid, unique, indexable records.

### Relationships and hierarchy

- **Edition → author, publisher, series, category, theme, award, stores.** The book detail page functions as a junction, with in-page navigation and contextual shelves.
- **Category → nested category → ranked and filtered books.** The sampled Fantasy & Science Fiction category combines subcategory links, a short ranked selection and the filterable result set.
- **Theme → seasonal/evergreen theme → books.** Theme pages emphasize mood, occasion or motif rather than conventional genre.
- **Series → ordered books, adaptation/popularity signals.** The series directory describes reading order and offers further discovery lists.
- **Audiobook → narrator, series, category, author and services.** Audio pages distinguish subscription listening from a one-time digital purchase.
- **Book tips/rankings → catalogue results.** These pages are not merely another taxonomy: they are different selection signals and often link directly to filtered result lists.
- **Retailer → service facts and current offers.** The retailer directory explains general shipping, payment and returns alongside current price coverage.
- **Editorial guide → related guides, tools and relevant books.** Guide content connects informational intent to the catalogue.

**Interpretation.** Booki's conceptual model mixes bibliographic entities with shopping facts and editorial routes. This is broad but legible because entity pages retain recognizable purposes. Echo's model should remain narrower: show, creator/production entity, collection, listener review and source-backed relationship are better fits than importing Booki's publisher/store graph wholesale.

## 4. Homepage analysis

![Booki homepage at desktop size](assets/booki-competitive-teardown/booki-home-desktop-1440x900.png)

![Booki homepage at mobile size](assets/booki-competitive-teardown/booki-home-mobile-390x844.png)

### Desktop composition

**Observed.** The page has a white 64 px header with logo, first-level destinations, favorites and login. The prominent search field sits in the hero rather than the header. Below the header, the hero occupies roughly 482 px and splits into a discovery/search block on the left and audiobook promotion on the right. The main heading and explanatory text are prominent but the search field is the practical focal point. Trust/value cues and compact category chips follow, then a sequence of content shelves.

The first visible editorial shelf, “Pratas om just nu” (“Talked about right now”), combines media/award attention, newness and price signals. Later shelves separate price drops, trending, seasonal Christmas content and links into broader catalogue sections. Shelf cards show cover, title, author, format/language, “from” price, small reason/discount badges, favorite control and a compare-prices action. At 1440 px, a shelf presents roughly six or seven cards at once, with horizontal continuation. The cover is dominant, but card copy stays short.

### Mobile composition

At 390 × 844, Booki changes the header to a compact centered logo with hamburger, account, favorite and search affordances. The hero stacks; search becomes full-width and the audiobook promotion condenses to a shorter band. Quick categories and secondary browse destinations scroll horizontally. The first shelf shows about two covers and part of the next, preserving the expectation that it continues sideways. This is an intentional mobile adaptation rather than a desktop grid squeezed smaller.

### Why the composition works—and where it strains

1. The search field is discoverable before the first recommendation shelf, so title-led users have a fast route.
2. The audiobook promo communicates that Booki supports a second mode without replacing the core browse task.
3. The first shelf gives a broad editorial sample before the user commits to a category.
4. Subsequent shelves encode different reasons to browse; their headings create a lightweight mental map.
5. Cover art gives the rails visual rhythm, while price and format copy provide a practical decision cue.
6. Horizontal rails preserve density on both breakpoints, but they make the amount of content and end of a shelf less obvious; desktop arrows/scroll behavior and mobile touch scrolling need clear affordances.
7. The first-load cookie notice covers some lower content in a fresh session. It is dismissible; its placement reduces the initial sample of the page until a choice is made.
8. Repeated title/price badges are useful only when their semantics are consistent. The sampled price inconsistency described below weakens that trust signal.

**Echo comparison.** Echo's [rendered homepage](assets/booki-competitive-teardown/echo-home-desktop-1440x900.png) has a stronger subject-specific mood: near-black background, radio-signal hero, compact show cards and clear editorial rating language. Its hero already asks “What should you listen to next?” and brings search, filters and recommendation routes close together. The opportunity is not to make Echo resemble Booki's large split hero; it is to improve the clarity and balance of Echo's existing sections and mobile shell.

## 5. Visual design system

Values below were read from rendered styles or measured representative elements on the sampled Booki pages. They describe the sample, not a formal design-token inventory.

| Element | Observed value/behavior | Effect |
|---|---|---|
| Main canvas | Warm light gray `rgb(245,243,239)` (`#f5f3ef`) | Softer than pure white while keeping cards distinct. |
| Body text | Charcoal `rgb(45,52,54)` (`#2d3436`) | Good contrast with the warm page. |
| Header | White, about 64 px high | Clear persistent navigation and high contrast to the page canvas. |
| Typography | Inter for body; Sora for the sampled H1 (46 px, weight 700) | Functional detail text with a more distinctive display voice. |
| Category chips | White fill, cool gray border `rgb(185,198,203)`, radius about 22 px, height about 36 px | Read as selectable controls, not large buttons. |
| Book cards | White, thin `#e3e9ef` border, about 8 px radius, restrained shadow | Separates cards from warm background without heavy chrome. |
| Shelf cover | Sample approximately 156 × 251 px inside a 182 × 424 px card | Tall cover proportion anchors the card and leaves room for concise facts/actions. |
| Search field | About 49 px high in the desktop hero | Large enough to be the primary action without dominating the header. |
| Accent use | Teal-gray logo/details, rust/coral price/CTA, green seasonal/community signals, orange audio promotion | Accents communicate purpose and state instead of acting as decoration alone. |
| Borders and separators | Thin, cool-gray borders; modest corner radii; little shadow | Keeps the dense catalogue orderly and practical. |

### Component and responsive observations

- **Navigation:** Booki uses a broad desktop header. On mobile, it offers a hamburger for navigation plus direct account/favorites/search controls and horizontal browse shortcuts. It keeps both global navigation and quick destinations accessible.
- **Search:** A large home field and a dedicated mobile overlay let the query be the first task. Search history was shown in the overlay. Typing “Dune” did not produce visible live suggestions during this sample; submitting navigated to results.
- **Cards:** Repeated cover geometry, a compact metadata order, small semantic badges, and one main price action help visitors compare across a rail. Cards are taller than Echo's square show cards because they carry edition and price context.
- **Section headers:** Shelf titles name a selection signal; “all”/more links provide a next step without forcing a long intro.
- **Filter controls:** Desktop favors a persistent facet sidebar on result pages. Mobile uses a filter drawer with counts, clear and apply actions; the active filter count is reflected on the trigger.
- **Information panels:** Price terms and retailer details are expandable, keeping the decision page compact until a visitor needs shipping, payment or returns detail.
- **Images:** Book covers have useful image alternatives. On the homepage, most of 126 observed image elements were lazy-loaded; the initial primary images were eager. Detail uses an image API with width variants.
- **Accessibility cues:** A skip link and labeled controls were observable. Booki's accessibility page describes its own WCAG 2.1 AA work and known limitations; this research did not independently audit conformance.

### What Echo should preserve

Echo's design tokens and components in [`shared/styles/base/variables.css`](../../shared/styles/base/variables.css) deliberately use a near-black canvas (`#06080b`), warm-white text and orange-red archive accent (`#e54838`). That better serves the cinematic signal/archive identity in the supplied project guidance. Booki's measurements are useful as examples of restrained borders, consistent control sizing and clear section headers, not as a palette or typography target.

## 6. Component analysis

| Component | Booki behavior | Practical lesson for Echo |
|---|---|---|
| Cover card | Edition cover, title/author, format/language, starting price, compact state labels, favorite and compare action. | Keep Echo cards focused on cover, title, one or two key descriptors and editorial/community meaning. Do not copy commerce metadata. |
| Category chip | Small outlined rounded control; groups are available on home and search facets. | Echo's quick filters should stay compact; selected state and “clear” behavior matter more than extra chip ornament. |
| Search overlay | Mobile full-screen/large surface includes recent queries and a submit action; no live suggestions seen for this query. | Search can be more usable on narrow screens without becoming autocomplete. Echo should keep URL-backed result state and explain empty searches. |
| Facet sidebar/drawer | Counts, grouped facets, clear action, explicit apply/results button, active-filter count. | A good interaction model for many real-data filters; Echo's simpler groups should not inherit book-specific facets or complexity. |
| Sort/view controls | Results expose relevance sorting and grid/list mode; category results expose a trending/top-list entry point. | Echo already has relevance and sort controls. Keep the sort vocabulary tied to archive evidence and avoid unsupported popularity claims. |
| Shelf | Distinct heading, cover rail, repeated card format and continuation. | Name the reason a shelf exists, then use a targeted “browse more” route. Avoid a run of shelves that all feel like generic recommendations. |
| Price history panel | Graph and time-window controls contextualize price; store selector lets the visitor inspect a retailer. | Echo has no equivalent price problem. Consider only evidence/freshness context for factual show metadata. |
| Detail anchors | “On this page” links jump to prices, facts, history and FAQs. | Useful for very long pages; Echo source already has hero actions to Archive review and Facts & links. Confirm the need before adding another navigation layer. |
| Breadcrumbs | Home → catalogue/category → item path. | Echo's show hero renders a genre breadcrumb; keep that path useful without treating genres as an exhaustive hierarchy. |
| Badge | Small badges indicate price decrease, lowest price, format or award/winner. | Echo's “Top rated,” “Full review” and “Imported” labels should remain compact and preserve the distinction between editorial score, listener response and factual verification. |
| Empty/loading states | Search has result counts and a dedicated no-result path; collections show loading skeletons; filter drawer supports clear/reset. | Loading and empty states are part of discovery, not decoration. Echo's empty browse states should retain clear actions and suggested routes. |
| Footer | Large directory-like footer with browse, help, legal, categories, newsletter and social navigation. | Useful for deep routes, but Echo should keep footer navigation subordinate to its compact archive task. |

## 7. Discovery and catalogue architecture

### Search journey tested

On desktop, submitting “Harry Potter” opened `/bok/sok?q=Harry%20Potter`. Results showed 1,226 books, 30 per page, an initial relevance sort, grid/list controls and numbered pagination through 41 pages. The sidebar presented category and language counts, format, price buckets, price-drop thresholds (5/10/25/50%), historical-low status, and collapsible year, publisher and store groups. A badge glossary explained visible signals. This is a strong faceted search for a shopping catalogue, although the large number of editions makes choice and duplicate-result management important.

On mobile, I opened search, entered “Dune,” submitted, and applied the English-language facet. The initial result page showed 375 titles; after applying English, the result count was 197 and the URL included `languages=en`. The drawer showed counts, expandable metadata groups, a clear action and “Show results.” I then opened the sort menu and selected “Lägsta pris” (lowest price). The page retained Dune and English in the URL, added `sort=lowest-price`, and showed Dune from 99 kr as the first result. The menu also offered best search result, popularity, newest, highest price and greatest discount. This makes selected state reproducible and shareable. Search terms, selected facets and sorting survive the tested change through the URL.

**Interpretation.** Booki's search is designed around the fact that books have distinct editions and purchase constraints. Facet counts help visitors decide whether a filter will narrow enough. Echo's query is a show discovery request over genre, tone, listening context, format/status, tags and text. Its existing filter set is a closer domain fit; only add counts if they can be computed accurately without slowing the first browse view.

### Distinct discovery mechanisms

- **Search** is for a known title/author or a query-based direction.
- **Categories** provide hierarchical subject browsing and a combined ranked/filterable results page. The sampled Fantasy & Science Fiction page reported subcounts for Fantasy, Sci-fi and Horror and displayed a compact top list before its full results.
- **Themes** are mood/occasion routes, not simply genre. The index distinguishes seasonal from year-round themes; Christmas is one seasonal path.
- **Book tips** is a menu of different ranking signals: trending, price drops, deals, most clicked, newest, most stores, deepest discounts, watched, historical low, pocket price and new books with drops.
- **Seasonal pages** provide timely entry points, but counts varied between homepage, index and detail snapshots. The differences could arise from page scope or cache timing; the UI does not make the basis immediately clear.
- **Popularity/trending** combines apparent user interest with curated/dated lists. The sampled headings identify the list purpose better than a generic “recommended” label, but the ranking formula is not fully explained on every surface.
- **Related entities** keep exploration going: book → author/series/publisher/category; audio → narrator/service/category/series; guide → tools and relevant books.
- **Price history** answers a decision question after a visitor has identified an edition.

Echo's homepage currently combines search, structured filters and quick filters with Archive Picks, Recently Added, the main archive, featured collections, and “shows like” routes. The main improvement is to keep those lanes distinct and tell visitors whether a row is curated, recent, similar, or simply the full catalogue. Do not call a row “trending” without a supported, privacy-respecting signal and a clear definition.

## 8. Individual page analysis

### Book detail: Harry Potter

![Booki book detail, including price comparison and anchor navigation](assets/booki-competitive-teardown/booki-book-detail-harry-potter-1440x900.png)

The sampled [book detail](https://booki.se/bok/9781783296026/harry-potter) combines the book's identity with a shopping decision. The upper area presents cover, title, author, format, language, publisher/year, synopsis, favorite/price-alert/share actions and a current offer. Breadcrumbs lead through category hierarchy. The “On this page” links jump to price/store comparison, about/facts, history and FAQ. Retailer rows separate current offer by store, while expandable sections disclose shipping/payment/returns. The page labels a displayed Trustpilot score as the retailer's score, not a rating of the book, and provides an affiliate disclosure.

Below the hero, price-history controls offer 7/30/90 days, six months and one year, with store selection. Further down are FAQs and more books from the author/category. This is a well-connected, task-based detail page, but the capture contained a data consistency warning: the hero showed 229 kr (previously 249, down 8%, “lowest price so far”), the chart ranged around 229–252, while the FAQ text said 249 kr current and historical low 249–252. This is one sampled page at one moment, not evidence that every Booki price is wrong; it shows why synchronized values and update timestamps are critical when commerce is the core promise.

### Category and theme

The [category index](https://booki.se/kategori) groups a broad taxonomy into compact icon cards. [Fantasy & Science Fiction](https://booki.se/kategori/fantasy-och-sf) is a useful hybrid: subcategory links, a ranked subset, count of total books and books with price drops, then filter controls and paginated results. The [theme index](https://booki.se/tema) explicitly separates mood/season/motif from category. [Christmas](https://booki.se/tema/jul) adds a seasonal introduction and time context. This distinction helps visitors move from “what is it?” to “what kind of experience/occasion do I want?”

### Author, publisher and series

The [author profile for Martha Wells](https://booki.se/forfattare/martha-wells) presents book count, series connections, newest/cheapest entries, language/format filters and a year-oriented bibliography. A short author profile without a substantial biography still functions as a useful catalogue junction. However, the page linked two similarly named Murderbot series entries with different counts (“The murderbot diaries” and “Murderbot diaries”), suggesting possible entity fragmentation in this sample.

The [Titan Books UK publisher page](https://booki.se/forlag/titan-books-uk) is a catalogue view with book count and series links, rather than a rich publisher editorial profile. The [series directory](https://booki.se/serie) offers reading order, most-read and screen-adaptation routes. The [Murderbot Diaries series page](https://booki.se/serie/murderbot-diaries) presents its three-part order, year, total starting price and linked books. These page types expose distinct relationships, even when the profile template is compact.

### Awards, rankings, stores and data

The [August Prize archive](https://booki.se/priser/augustpriset-2026) organizes winners/nominees by award and year, with archives extending to older years. In the sampled category, one title appeared twice with different award-status badges; the display may be intentional for multiple listings, but duplicate awards content should be guarded against.

The [book price index](https://booki.se/bokprisindex) presents public catalogue and price-spread statistics, a monthly table, methodology, source notes, a citation builder, iframe embed and CSV/JSON downloads under CC BY 4.0. This makes the service's data useful beyond the immediate shopping flow and supports journalists/researchers. Its headline snapshot showed about 813,193 sellable books and ten stores; values are dated and should be treated as a snapshot.

The [retailer directory](https://booki.se/butiker) compares shipping threshold, delivery, payment types, returns, Trustpilot, memberships and other store facts. It distinguishes stores with live pricing from services it links to but does not price-crawl. The page notes that general retailer policies can change.

### Audiobook product surface

![Booki audiobook service comparison](assets/booki-competitive-teardown/booki-audiobook-services-desktop-1440x900.png)

The [audiobook hub](https://booki.se/ljudbocker) is visually distinct: dark background, green highlights and a dedicated navigation for audiobook titles, categories, rankings, providers, favorites and login. The [sample audio detail](https://booki.se/ljudbocker/bok/9788728460962) describes “Äventyr med Mumin 1,” including narrator Carla Rindell, publisher, 49-minute duration, language, category and Mumin series. It presents subscription providers alongside a one-time purchase route, which avoids equating “audiobook” with “subscription only.” The [narrator profile](https://booki.se/ljudbocker/upplasare/carla-rindell) lists six titles and a newest-first sort.

The [services comparison](https://booki.se/ljudbocker/tjanster) shows Storytel, BookBeat, Nextory and Bokus Play with price/month, listening hours or credits, trial/promotion, family/student details, inclusions and update dates. The packages selector was visible but not submitted. During the sample, BookBeat's card showed a 30-day trial and a promo-code offer for 60 days; the provider update stamp was eight days old. One service page said data is read daily. Offers are unstable and the report does not treat them as current recommendations. The information architecture is useful; offer freshness needs careful synchronization.

The [audiobook guides index](https://booki.se/ljudbocker/guider) and [no-subscription guide](https://booki.se/ljudbocker/guider/ljudbok-utan-abonnemang) connect advice to products. The sampled article had author/date, table of contents, anchored sections, break-even calculation, FAQ and related guides. This is a strong bridge between educational content and catalogue activity.

### Account, help and public information

The [login page](https://booki.se/konto/logga-in?returnUrl=%2Ffavoriter) offers Google, Facebook and email authentication and explains favorites/price alerts. I did not sign in or create an account. Help describes saved books and target-price alerts. The newsletter form was visible but not submitted.

The [FAQ](https://booki.se/faq), [methodology](https://booki.se/hur-det-fungerar) and [help centre](https://booki.se/hjalpcenter) explain data and support. The [about page](https://booki.se/om-oss) describes independence and funding; [contact](https://booki.se/kontakt) separates retailer post-purchase support from Booki help with site, account, pricing and metadata. The [accessibility page](https://booki.se/tillganglighet) outlines Booki's accessibility efforts and known limitations. The [tools directory](https://booki.se/verktyg) links to ISBN conversion/validation, reading-time estimate and price statistics. The [reading-time tool](https://booki.se/verktyg/lastid) was tested with 300 pages at 220 words/minute and returned about 6 h 15 min, with daily reading schedules. Its assumptions are visible and the output gives a concrete plan rather than an unexplained score.

## 9. Functionality and interactions

| Journey/interaction | What happened in the browser | Assessment |
|---|---|---|
| First visit | Cookie choice banner appeared; rejecting all dismissed it. | First-load state is clear but temporarily covers lower homepage content. |
| Desktop navigation | Opened destinations for tips, themes, trends, price drops, audio, favorites and search. | Separate routes make different user goals explicit. |
| Mobile navigation | Hamburger opened a menu with categories and top-list paths; account/login was reachable separately. | Mobile preserves access to hierarchy without squeezing the desktop header. |
| Search | Submitted Harry Potter and Dune. Harry Potter produced 1,226 results; Dune produced 375 in the observed result view. | Large-catalog search has a dedicated result surface and counts. |
| Live suggestions | Typed Dune in mobile search overlay; only query history was visible before submit. | No live suggestions observed for this query, despite the search entry point. |
| Filtering | Selected English for Dune. Count became 197 and URL gained `languages=en`. | Counts, URL state and active-filter count make the narrowed state visible/reproducible. |
| Filter drawer | Opened language, format, price, price-drop, historical-low, year/publisher/store controls; tested clear/apply path. | Powerful, though the number of facets can overwhelm occasional users. |
| Sort/view/pagination | Opened the sort menu and applied lowest price to the Dune/English results; Dune from 99 kr became first, with `sort=lowest-price` added while query and language remained in the URL. The menu also offered relevance, popularity, newest, highest price and greatest discount. Inspected grid/list switch and page navigation. | Sorting is a real state change, preserves the tested query/facet, and aligns with price comparison intent. |
| Detail disclosure | Expanded shipping/payment/returns details, used in-page anchors and inspected price graph periods/store selector. | Progressive disclosure keeps the purchase page compact. |
| Related content | Followed category, author, series, publisher, narrator and collection/service links across representative pages. | Related paths are the central way to keep exploring. |
| Account action | Opened public login and read its benefits; did not submit credentials. | Favorites/alerts are tied to account identity, adding persistence at the cost of a login boundary. |
| Contact/newsletter | Inspected destinations and form; did not send. | No external changes made. |

No recommendation or ranking algorithm was inferred beyond visible labels. Booki's “trending,” most-clicked, most-read and watched language appears to describe different signals; their exact formulas and privacy details were not independently verified.

## 10. Technical and SEO findings

### Observable architecture and crawl surface

- **Rendering:** Booki returned server-rendered HTML with usable page text and links before client interaction. Responses exposed a Next.js fingerprint (`x-powered-by: Next.js`) and nginx server header. This supports a reusable server-rendered page architecture with client-side enhancements; it does not reveal private services or database design.
- **Robots/sitemap:** [`robots.txt`](https://booki.se/robots.txt) includes a ten-second crawl delay, disallows `/api`, `/admin`, `/mina-sidor`, `/go` and token/account paths, allows static/optimized assets, and lists sitemaps. The sitemap index separates many content families. Full book shards were not fetched/crawled; one author-sitemap request returned 429.
- **URL state:** Search and filters are encoded in query parameters (for example `?q=Dune&languages=en`). Canonicals were observed on homepage, sampled category and sampled book detail pages.
- **Indexability sample:** Home/category responses showed `index, follow`. The sampled Harry Potter detail URL showed `noindex, follow` while retaining a canonical book URL. This is a single sample and may reflect a page-level rule or catalog state; do not generalize to every detail page.
- **Structured metadata:** The homepage, sampled category and book detail exposed Organization/WebSite JSON-LD in the initial response. No book-specific Product/Book JSON-LD was visible in the sampled detail capture. A broader structured-data audit was not performed.
- **Images:** Cover images used an API image path with width parameters; the homepage had explicit alternative text and most images were lazy-loaded. This is observable responsive delivery behavior, not a measured bandwidth/performance result.
- **Client interactions:** Search filters, drawers and expandable panels behaved as client-enhanced controls while core route content and links existed in rendered HTML.
- **Security headers:** Responses included CSP/security headers. This was not a security test.

### Accessibility and performance boundaries

Booki's accessibility statement says it works toward WCAG 2.1 AA and notes limitations. I observed a skip link and labeled search/controls, but did not run keyboard-only test coverage, screen-reader testing, axe or a WCAG audit. I did not run Lighthouse, WebPageTest, Core Web Vitals measurement, network throttling or a full image audit. Therefore no quantitative performance score or conformance claim is made.

### Data freshness and evidence issues

The [FAQ](https://booki.se/faq) says metadata is retailer-sourced and automatically updated at least daily; the [methodology](https://booki.se/hur-det-fungerar) describes partner feeds arriving several times per day and names additional source channels. The FAQ suggests both partner and non-partner stores may appear and cannot influence inclusion; the methodology later says only partner stores are shown. The retailer directory and pages also display update markers. These statements may refer to different data types, but that distinction is not clearly reconciled. The same issue appears in the sampled detail price and audio promotion discrepancies above.

**Interpretation.** Booki's data explainers are a strength, but freshness and inclusion rules should agree at the point where a claim is made. For Echo, source confidence should be explicit and sparse; a label such as “creator verified” must retain its factual meaning and never imply editorial approval.

## 11. Booki versus Echo

| Area | Booki observed | Echo current implementation/evidence | Comparative judgement |
|---|---|---|---|
| Primary promise | Discover books and compare prices; audio service comparison is a distinct product. | Audio drama/fiction podcast discovery; homepage asks what to listen to next. | Echo's focus is clearer for its audience; do not broaden into a general media directory. |
| Visual identity | Warm light retail/catalogue design with coral, green and orange task accents. | Dark cinematic archive, signal imagery, red/orange accent and dense show cards. | Echo's visual direction is more distinctive and already matches its brief. Preserve it. |
| Home discovery | Search, categories, promotions and signal-specific shelves. | Hero search/filter/sort, quick filters, Archive Picks, Recently Added, full archive, collections and “shows like” shelves. | Echo has comparable breadth. Shelf purpose and repetition deserve polish. |
| Search | Facets for category/language/format/price/year/publisher/store, with counts and paginated results. | Search covers titles, creators, tones, formats and “like this show” text; structured filters include genre/tone/context/format/status/tags. Tested `time travel` gave 17 results/2 reviews; adding Sci-fi gave 10 and a URL-backed active filter. See [`shared/app/pages/home.js`](../../shared/app/pages/home.js) and home filter modules. | Echo's search vocabulary better matches listener decisions. Booki demonstrates useful count/clear/apply conventions; use only where Echo data supports them. |
| Discovery routes | 82 themes, category hierarchy, rankings/tips, seasonal pages, price history. | 54 collections at snapshot; mood, format, time/listening context, completion, genre and similarity routes. See [`shared/app/pages/collections.js`](../../shared/app/pages/collections.js) and [`shared/app/pages/collections-intents.js`](../../shared/app/pages/collections-intents.js). | Echo's smaller editorial taxonomy is more meaningful for audio listening; Booki is useful for surfacing intent counts. |
| Detail structure | Price decision, edition facts, store rows, history graph, FAQs, author/category shelves and anchors. | Show hero exposes archive/listener scores, runtime/format/status, listen links, facts, review and related collections/similar shows. See [`shared/app/render-show/hero.js`](../../shared/app/render-show/hero.js) and [`shared/app/render-show/relationships.js`](../../shared/app/render-show/relationships.js). | Different jobs. Echo already has anchor actions and subject-specific relationships; no broad detail-page rebuild is warranted. |
| Ratings/trust | Store-level Trustpilot is labeled as store feedback; sample book detail did not present a listener book rating. | Archive rating and listener review score are separate; creator verification is factual. See [product rules](../PRODUCT.md) and [`shared/app/render-show/hero.js`](../../shared/app/render-show/hero.js). | Echo's semantic separation is stronger and must be preserved. |
| Creator/entity graph | Author, publisher, narrator and series profile routes. | Public creator/production entities with typed source-backed show edges and derived co-occurrence graph. See [`shared/archive-entities.js`](../../shared/archive-entities.js), [architecture](../ARCHITECTURE.md) and [public reference](../PUBLIC-REFERENCE.md). | Echo's typed links are more appropriate to audio production; avoid copying incomplete person bios or retailer entity types. |
| Returning visitors | Login-based favorites and target price alerts. | Origin-scoped browser-local Listener Library; private ratings/settings do not appear in public data. See [public reference](../PUBLIC-REFERENCE.md). | Echo has a privacy advantage. Improve discoverability without adding mandatory account access. |
| Public data | Price statistics, CSV/JSON/CC BY, citation builder and embed. | `/data/archive.json`, shows, collections, entities, entity graph and search index; Markdown negotiation and public API are documented. | Echo already has a meaningful reference surface. Better explain provenance and entry points rather than duplicate data exports. |
| Mobile | Adapted hero, compact header, horizontal rails, filter drawer with counts and apply action. | Responsive home and full mobile nav drawer; visible screenshot shows hamburger plus quick-nav row and measured ~8 px overflow in one viewport. | Booki is a useful interaction reference. Echo needs targeted mobile polish, not a redesign. |
| Help/method | FAQ, methods, store facts, accessibility statement and contact routing. | Product, operations, architecture, creator standards and public reference docs; much context is repository-oriented rather than visitor-facing. | Opportunity for short listener-facing trust/help copy if there is a concrete user question. Avoid a sprawling help center. |
| Crawl and metadata | Large sitemap; sampled detail was `noindex,follow`; inconsistent inclusion/freshness statements. | SEO contract defines canonicals, page schemas, indexability and no fake AggregateRating; backend clean routes require runtime for rendered verification. See [SEO rules](../SEO.md). | Echo's rules are careful; verify deployed pages against them separately when authorized. This research did not inspect the live Echo domain. |

### Echo evidence examined

- Homepage source and filter flow: [`shared/app/pages/home.js`](../../shared/app/pages/home.js), [`shared/app/pages/home/filters.js`](../../shared/app/pages/home/filters.js), [`shared/app/pages/home/url-state.js`](../../shared/app/pages/home/url-state.js), [`shared/app/pages/home/discovery.js`](../../shared/app/pages/home/discovery.js).
- Collections directory/intents: [`shared/app/pages/collections.js`](../../shared/app/pages/collections.js), [`shared/app/pages/collections-intents.js`](../../shared/app/pages/collections-intents.js), [`shared/app/pages/collections-sort.js`](../../shared/app/pages/collections-sort.js).
- Show route and content: [`shared/app/pages/show.js`](../../shared/app/pages/show.js), [`shared/app/render-show/hero.js`](../../shared/app/render-show/hero.js), [`shared/app/render-show/relationships.js`](../../shared/app/render-show/relationships.js), [`shared/app/render-show/sections.js`](../../shared/app/render-show/sections.js).
- Public architecture, SEO and machine-readable contracts: [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md), [`docs/SEO.md`](../SEO.md), [`docs/PUBLIC-REFERENCE.md`](../PUBLIC-REFERENCE.md), [`docs/PRODUCT.md`](../PRODUCT.md).

The local preview's show and collection detail pages need Express clean-route rewrites and/or server data. Starting that backend could load environment/database configuration, so I did not start it. The source establishes intended behavior but not the exact rendered production state. I also did not inspect the live Echo production domain. Treat all Echo runtime claims in this comparison as local-browser or current-source observations, not deployment verification.

## 12. Opportunities for Echo

### A. Make the mobile browse shell feel deliberate at every width

**Observed evidence:** Echo mobile shows a hamburger and a second horizontal navigation row above the hero. The local browser measured 383 px `scrollWidth` against a 375 px CSS viewport at a 390 px outer viewport. The screenshot also shows some quick controls and content edges near the viewport boundary. Booki adapts its header and uses horizontally scrolling shelves/filters deliberately.

**Opportunity:** Keep immediate discovery routes but distinguish global navigation from page-level quick filters, remove accidental document overflow, and check text wrapping at 360–430 px. This is a focused polish task, not a header redesign.

### B. Explain each homepage shelf and reduce unhelpful repetition

**Observed evidence:** Echo has Archive Picks, Recently Added, the full archive, featured collections and “shows like” suggestions. A show can appear in more than one surface. Booki's shelf names distinguish current attention, price movement, trends and seasonal content.

**Opportunity:** Make the editorial reason visible in section title/subtitle or compact card context; decide whether repeated shows are intentional reinforcement or missed coverage. Keep repeated inclusion where it helps orientation, but ensure each shelf has a different promise and the main archive still reaches content quickly.

### C. Bring the strongest collection routes into the first browse decision

**Observed evidence:** Echo already has 54 collections and useful intent dimensions, including listening context and completion. Booki presents a much larger category/theme structure but the most useful move is that discovery alternatives are visible from the home surface.

**Opportunity:** Elevate a small rotating or fixed set of intent routes (for example, short commitment, complete stories, or mood) near the search/quick-filter region. Link directly into existing collection/filter state. Do not mint new near-duplicate collections simply to add homepage rows.

### D. Make factual confidence legible on show pages

**Observed evidence:** Booki exposes price sources, update dates, methodology and histories, but the sample contained inconsistent values and contradictory store policies. Echo's catalog and public reference emphasize typed, source-backed facts and separate editorial, listener and creator-confirmation meanings.

**Opportunity:** Where real source/evidence metadata exists, expose a concise source/checked note near the relevant fact and link to the correction route. Use unknown/blank when evidence is absent. Never turn a source check into a blanket “verified” badge or imply creator endorsement of ratings.

### E. Surface the existing private Listener Library

**Observed evidence:** Echo's Listener Library is browser-local and opt-in; its data is not part of public JSON/API. Booki puts favorites and price alerts behind a user account.

**Opportunity:** Make saved shows and personal ratings easier to find and explain the local/private behavior in plain language. Preserve the no-login boundary and avoid implying cross-device sync.

### F. Use counts and result feedback only when they help a real decision

Booki's count-bearing facets and category totals are useful because its inventory is huge. Echo's tested genre change updated the result count and URL state; adding per-option counts may be unnecessary and could make its already compact filter UI dense. Consider counts in a collection intent directory only where they are stable, accurate and accessible.

### G. Add commitment-time routes only if runtime coverage is trustworthy

Booki's reading-time calculator is simple and useful because the unit assumptions are explicit. Echo could support “short session” or “long listen” routes if duration/episode metadata coverage is good enough and the page explains whether estimates are per episode or whole series. Do not infer completion time from incomplete data or present a false precision estimate.

## 13. Proposed implementation roadmap

Complexity is a relative estimate for a focused implementation, not a commitment or calendar estimate. All work below is proposed only; none is implemented in this research.

### High priority

#### H1. Mobile width and navigation polish

- **What should change:** Audit 360, 375, 390 and 430 px layouts; fix the measured page-level overflow; review the relationship between the global drawer and the visible quick-nav row; verify focus/touch behavior and wrapped stats.
- **Why it matters:** Search and filters are central to discovery, and even small horizontal overflow makes a carefully dense mobile page feel less intentional.
- **What Booki does:** Uses a compact mobile header, horizontally browsable shortcuts/rails and a filter drawer with clear/apply state.
- **What Echo currently does:** Has a working full-height menu and responsive browse controls; a 390 px capture shows two navigation layers and about 8 px of excess document width.
- **Proposed approach:** Keep the existing dark shell and fast shortcuts, but define which row is global navigation, constrain non-rail content to the viewport, and test rail overflow separately from page overflow.
- **Expected user benefit:** Fewer accidental sideways scrolls and clearer orientation on phones.
- **Estimated complexity:** Low to medium.
- **Dependencies:** Existing responsive CSS and browser inspection.
- **Potential risks:** Hiding quick links could increase taps; fixing overflow with broad clipping could hide legitimate controls. Preserve accessible focus and intentional horizontal rails.

#### H2. Clarify homepage section promises and overlap

- **What should change:** Give each home shelf one clear purpose and audit repeated show inclusion between shelves and the full archive.
- **Why it matters:** Echo has many discovery surfaces; visitors should understand why the same show appears in multiple contexts and what to do next.
- **What Booki does:** Names distinct shelves by attention, trend, price change, season and other signals.
- **What Echo currently does:** Shows Archive Picks, Recently Added, featured collections, “shows like” and the main show list, with some repeated show cards.
- **Proposed approach:** Keep editorial labels, add compact rationale where needed, and decide a consistent repeat policy per surface. Do not optimize for novelty at the expense of useful context.
- **Expected user benefit:** Faster understanding of the homepage and more confidence in editorial selection.
- **Estimated complexity:** Low to medium.
- **Dependencies:** Homepage content rules and current curated data.
- **Potential risks:** Too many labels make cards taller; suppressing repeats could hide a strong pick from a useful route.

#### H3. Make existing intent collections easier to enter

- **What should change:** Put a small set of existing mood/context/completion routes within the first browse viewport or directly adjacent to it on mobile.
- **Why it matters:** Many listeners do not start with a genre or show title; they start with mood, time or listening situation.
- **What Booki does:** Gives categories and themes prominent home entry points, then separates evergreen and seasonal routes.
- **What Echo currently does:** Has 54 collections and intent filters, including mood/listening context and similarity. The collection directory already supports counts, sorting, URL state and “shows like” paths.
- **Proposed approach:** Reuse current collection IDs and intents, choose a restrained set, and route to the existing collection/filter state rather than creating parallel taxonomy.
- **Expected user benefit:** More direct discovery from a useful listening need.
- **Estimated complexity:** Medium.
- **Dependencies:** Current collection quality and featured selection; verify enough shows remain published for each route.
- **Potential risks:** Featured routes can become stale, crowd search, or make collections seem algorithmic. Keep the curation reason visible and rotate only through an editorial rule.

#### H4. Show source context for high-value factual metadata

- **What should change:** Where supported by actual catalog evidence, show the source or last-checked context beside factual claims and a clear route to correct missing/wrong metadata.
- **Why it matters:** Listener decisions depend on format, status, runtime and official links; trust depends on showing what is known and what is not.
- **What Booki does:** Offers methodology, retailer facts, timestamps and price history; sampled surfaces also reveal inconsistent data/policy wording.
- **What Echo currently does:** Documents source-backed entity links, archive review policy and the distinction between archive rating, listener score and factual creator verification. Detail templates present facts but should not imply stronger provenance than the record stores.
- **Proposed approach:** Audit existing fields first. Render a source note only when a reliable source/reference and checked state exist; otherwise keep `unknown`/absent and retain correction links. Preserve independent editorial opinion.
- **Expected user benefit:** Better trust in factual details and clearer metadata correction path.
- **Estimated complexity:** Medium.
- **Dependencies:** Reliable source metadata and an explicit display contract.
- **Potential risks:** A partial audit trail can imply all fields were checked; stale timestamps erode trust. Define scope and semantics before adding a badge.

#### H5. Improve discovery of the Listener Library

- **What should change:** Make the existing save/library feature and its privacy boundary easier to find from browse and show routes.
- **Why it matters:** Returning visitors benefit from a place to keep candidates, but account prompts can interrupt discovery.
- **What Booki does:** Offers favorites and target-price alerts behind sign-in.
- **What Echo currently does:** Keeps personal library state browser-local and opt-in, outside public APIs and catalog exports.
- **Proposed approach:** Add or clarify an entry point and a short explanation (“saved on this device/browser” if accurate); make save-state feedback visible and reversible.
- **Expected user benefit:** More useful return visits without account creation.
- **Estimated complexity:** Low to medium.
- **Dependencies:** Existing Listener Library routes and responsive navigation.
- **Potential risks:** Visitors may assume cloud sync or backup. Explain local scope before a save action becomes difficult to find.

### Medium priority

#### M1. Add an explicit empty-search recovery path

- **What should change:** For zero matches, offer a small set of supported relaxations (clear filters, broaden genre, browse relevant collection) and explain which constraint removed the results.
- **Why it matters:** Booki's facets make narrowing visible; Echo should also make recovery feel like a next step rather than a dead end.
- **What Booki does:** Result counts and clear/apply controls make narrowing apparent; the sampled search was not empty.
- **What Echo currently does:** URL-backed query/filter state and result counts were observed; inspect existing empty-state copy before changing it because code already includes a dedicated empty-state module.
- **Proposed approach:** Improve only after reviewing the current rendered zero-result state; reuse existing state and links rather than adding a generic recommendation panel.
- **Expected user benefit:** Less abandonment after over-filtering.
- **Estimated complexity:** Low.
- **Dependencies:** Existing `shared/app/pages/home/empty-state.js` and valid fallback routes.
- **Potential risks:** Suggested results can silently discard the query or filters. Make any reset explicit.

#### M2. Offer listening-commitment routes if data coverage supports them

- **What should change:** Add time-commitment browsing or estimate tools only for records with sufficiently complete runtime/episode data.
- **Why it matters:** Listening time is a meaningful choice for commuters and long-form listeners.
- **What Booki does:** A reading-time tool exposes word-rate assumptions and gives daily plans.
- **What Echo currently does:** Show detail includes runtime when available; the archive has format/status/tone and listening-context filters.
- **Proposed approach:** First measure runtime coverage. If reliable, distinguish per-episode from series duration and label unknown values. Prefer curated “short episode” routes if whole-series totals are incomplete.
- **Expected user benefit:** Better matching to available time.
- **Estimated complexity:** Medium.
- **Dependencies:** Complete runtime evidence and consistent episode/series semantics.
- **Potential risks:** False precision from partial feeds, misleading estimates for variable episodes, or more filter complexity than the value warrants.

#### M3. Make discovery signals auditable before adding “trending”

- **What should change:** Define any public popularity/engagement label before exposing it; otherwise continue using editorial picks and recent additions.
- **Why it matters:** Booki's distinct ranking labels are useful, but “trending” can imply evidence the product does not have.
- **What Booki does:** Shows trend, clicks, watched, most-read and other differently named routes; formulas were not fully verified in this research.
- **What Echo currently does:** Has curated picks, newest content, similarity and discovery analytics instrumentation; no user-facing trend ranking was relied on in this comparison.
- **Proposed approach:** If sufficient privacy-safe data exists, publish a bounded definition/time window and minimum evidence rule; otherwise reject the label.
- **Expected user benefit:** Honest discovery signals and better use of genuine community interest.
- **Estimated complexity:** Medium to high.
- **Dependencies:** Privacy review, reliable event data, sample thresholds and editorial oversight.
- **Potential risks:** Popularity bias, small-sample volatility, gaming, privacy exposure and displacement of niche shows.

### Longer-term opportunities

#### L1. Public evidence/metadata reference improvements

- **What should change:** Consider a user-oriented companion to the existing JSON/Markdown/public-reference surface that explains source scope, correction pathway, update cadence and the distinction between authored facts and derived relationships.
- **Why it matters:** Booki's price index demonstrates the value of transparent reusable data, but its contradictory store statements show that documentation needs a stable contract.
- **What Booki does:** Statistics page provides export, citation and embed options; FAQ/methodology describe sources and updates.
- **What Echo currently does:** Publishes machine-readable archive/show/collection/entity data and Markdown negotiation per `docs/PUBLIC-REFERENCE.md`; privacy-sensitive Listener Library data stays private.
- **Proposed approach:** Improve discoverability and clarity of the existing reference/docs; add exports only where they solve a real research/creator need.
- **Expected user benefit:** More reliable citations, corrections and creator trust.
- **Estimated complexity:** Medium.
- **Dependencies:** Stable data contracts and source descriptions.
- **Potential risks:** More public surfaces can drift out of sync; avoid creating a second catalog representation.

#### L2. Curated listening guides tied to actual collection routes

- **What should change:** Develop a small editorial guide when a repeated listener question cannot be answered by existing collections or show pages.
- **Why it matters:** Booki's guides bridge education and product browsing effectively.
- **What Booki does:** Guide articles use author/date, anchored sections, practical calculations and related content.
- **What Echo currently does:** Has product and editorial pages plus curated collections, but should favor archive-specific guidance over generic podcast SEO articles.
- **Proposed approach:** Choose a real, recurrent audio-drama question; document selection methodology and link to maintained collections. Avoid publishing just to increase page count.
- **Expected user benefit:** More authoritative, practical help for listeners new to audio fiction.
- **Estimated complexity:** Medium.
- **Dependencies:** Editorial owner, source-supported advice and maintained related collections.
- **Potential risks:** Guides become stale or duplicate the archive's collection descriptions.

### Ideas worth rejecting

| Idea | Why it should be rejected for Echo |
|---|---|
| Copy Booki's light palette or retail hero | It conflicts with the archive's established dark signal/cinematic identity and does not improve show selection. |
| Add a broad book-style category tree | Echo already has useful audio-specific genre, tone, format, status, tag and listening-context filters; a larger taxonomy risks metadata maintenance and browse friction. |
| Copy price comparison, retailer profiles or affiliate ranking | This is outside the product's listener-first audio discovery purpose and would introduce commercial trust conflicts. |
| Require an account for favorites or saved shows | Echo's local opt-in library is a meaningful privacy advantage. A mandatory gate adds friction without being needed for current functionality. |
| Add public “trending” or popularity scores without sufficient evidence | It would manufacture social proof and amplify already popular shows. Keep editorial picks/recent additions until there is a defensible signal. |
| Copy Booki's large, inconsistent offer/freshness surfaces | The sample exposed price, promotion and policy mismatches; breadth is not a substitute for synchronized evidence. |
| Add narrator/person profiles broadly before credits are reliable | Echo's typed entity graph should reflect source-backed roles; incomplete person profiles would be worse than a clear show-to-studio/network relationship. |

## 14. Final conclusions

Booki is worth studying because it treats a large catalogue as connected tasks, not merely a grid. Search, facets, dedicated rankings, themes, detail anchors, entity links, public data and guides each help a visitor continue from a different starting point. Its best transferable idea is to name the reason for each discovery route and make the next step visible.

Echo already does several audio-specific things better: its dark archive identity is distinctive, its filters map to listening decisions, its collections are curated paths rather than only broad genres, its show relationships are explicit, and its archive and listener ratings remain semantically separate. It also has a stronger privacy posture for personal saved items. Those advantages should shape the roadmap.

The next step should be a small polish pass on mobile width/navigation, homepage section clarity and collection entry points, followed by a provenance review based on actual stored evidence. Further features should be justified by real audio metadata and visitor needs. Booki's breadth is impressive, but Echo's opportunity is to be more intentional, explain its editorial choices, and make the archive's existing relationships easier to use.

### Significant investigation limits

1. The public website has a large book sitemap (three 50,000-entry shards). I did not crawl it exhaustively. One author sitemap endpoint returned 429; after observing Booki's ten-second crawl delay, I stopped further direct crawling. Representative pages were inspected instead.
2. Search/live recommendation and ranking formulas are not fully observable from the public UI; I did not infer private backend behavior.
3. No account, purchase, newsletter, contact, review or submission action was completed.
4. No Lighthouse, WebPageTest, Core Web Vitals, screen reader or independent WCAG audit was run.
5. Booki values, prices, promotions and category counts are snapshots from 2 Dec 2026 and can change. Specific sampled discrepancies are identified as observations, not generalized failure rates.
6. Echo was not inspected on its live production domain. The local static preview rendered the homepage and collections directory, but backend-dependent detail routes could not be fully rendered without starting the app runtime. That was intentionally avoided to keep the investigation read-only and outside the database/configuration boundary.
7. The report cites the current working tree's source and docs. The repository already contained unrelated modified and untracked work before this report; no effort was made to clean, stage or alter those files.

## Appendix: inspected Booki routes

This is the representative URL set referenced during browser exploration, not a crawl dump.

| Family | Representative pages |
|---|---|
| Home/search | [Home](https://booki.se/), [Dune results with English facet](https://booki.se/bok/sok?q=Dune&languages=en), [Harry Potter detail](https://booki.se/bok/9781783296026/harry-potter) |
| Category/theme | [Category index](https://booki.se/kategori), [Fantasy & Science Fiction](https://booki.se/kategori/fantasy-och-sf), [Theme index](https://booki.se/tema), [Christmas](https://booki.se/tema/jul) |
| Discovery/entity | [Book tips](https://booki.se/boktips), [Series](https://booki.se/serie), [Murderbot series](https://booki.se/serie/murderbot-diaries), [Martha Wells](https://booki.se/forfattare/martha-wells), [Titan Books UK](https://booki.se/forlag/titan-books-uk) |
| Rankings/awards/data | [August Prize 2026](https://booki.se/priser/augustpriset-2026), [Price index](https://booki.se/bokprisindex), [Retailers](https://booki.se/butiker) |
| Audiobooks | [Audiobook home](https://booki.se/ljudbocker), [Moomin audiobook detail](https://booki.se/ljudbocker/bok/9788728460962), [Narrator](https://booki.se/ljudbocker/upplasare/carla-rindell), [Services](https://booki.se/ljudbocker/tjanster), [Guides](https://booki.se/ljudbocker/guider), [No-subscription guide](https://booki.se/ljudbocker/guider/ljudbok-utan-abonnemang) |
| Help/account/legal | [FAQ](https://booki.se/faq), [Methodology](https://booki.se/hur-det-fungerar), [Help](https://booki.se/hjalpcenter), [Login](https://booki.se/konto/logga-in?returnUrl=%2Ffavoriter), [About](https://booki.se/om-oss), [Contact](https://booki.se/kontakt), [Accessibility](https://booki.se/tillganglighet) |
| Tools/crawl | [Tools](https://booki.se/verktyg), [Reading-time tool](https://booki.se/verktyg/lastid), [Robots](https://booki.se/robots.txt), [Sitemap](https://booki.se/sitemap.xml) |


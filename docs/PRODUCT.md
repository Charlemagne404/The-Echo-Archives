# Product

## Purpose

This is the active product brief for the current Echo Archives 2.0 candidate.
The 1.1.0 release remains part of the product history, not the current
implementation description.

Use it as the source of truth for:

- product identity
- audience and positioning
- UX principles
- current public surfaces
- trust and contribution boundaries
- design and voice guidance

Historical planning variants live in `docs/archive/`.

## One-Sentence Vision

The Echo Archives is a human-curated discovery platform for audio dramas and fiction podcasts, built to help listeners find what to hear next through mood, tone, format, length, similarity, and editorial context.

## Core Identity

- Product name: **The Echo Archives**
- Parent brand: **Continental**
- Preferred relationship language:
  - "A Continental project"
  - "A product of Continental Studios"
- Avoid presenting the product as "Continental Echo Archives"

The archive should stand on its own as the user-facing product. Continental should stay present but quiet.

## Mission

General podcast apps are built for everything. Fiction gets buried in broad catalogs, weak metadata, and recommendation systems that do not understand tone, format, completion status, or listening intent.

The Echo Archives exists to solve that discovery problem directly by:

- helping listeners discover audio dramas worth their time
- making fiction podcasts easier to browse and compare
- giving shows useful context beyond title and cover art
- helping creators get represented accurately
- building a human-curated archive that feels specific, trustworthy, and alive

## Current 2.0 Candidate

The current implementation is a working static-first discovery product, not a
prototype or playback app. It includes Discovery 2.0 rich-query routing and
Personal Discovery over the browser-local Listener Library. The opt-in defaults
off; private Library state does not become catalogue truth, server storage, or
aggregate analytics data. There is no public Library management page or
navigation destination. The full release remains subject to its dated
verification gates. Current published-show, review, collection, entity, and
readiness counts belong to the generated catalog status
[`docs/generated/catalog-status.md`](generated/catalog-status.md), not to
hand-maintained product copy.

Operation Canopy is an isolated local growth-platform candidate. It adds
read-only public integrations and a catalog-sourced research surface without
changing the listener-first browse identity or adding a playback, account, or
catalog-writing feature. Its production status remains separate from the
candidate implementation.

The current product surface retains the 1.1.0 baseline of browse/search,
structured filters, collections, show pages, moderated contributions,
community rating infrastructure, and protected maintainer workflows. Ask the
Archivist remains preserved but disabled by default; production rating writes,
maintainer access, analytics, and external provider integrations remain
configuration-gated.

Discovery 2.0 interprets supported rich queries against published catalogue
facts and routes results through existing show, collection, creator, similarity,
and runtime surfaces. Personal Discovery uses only explicit local Library state
when the listener enables it. Turning it off restores ordinary public ordering.

The release includes browse/search, structured filters, collections, show pages,
moderated contributions, community rating infrastructure, protected importer
and collection-maintainer workflows, and an offline fallback. Ask the Archivist
is preserved but disabled by default in the current release. Production rating writes,
maintainer access, analytics, and external provider integrations remain
configuration-gated.

## Audience

Primary audience:

- listeners who already enjoy audio dramas and want better recommendations

Secondary audience:

- newer fiction-podcast listeners who need a curated entry point
- creators who want their shows surfaced in the right context

The archive should serve both deep fans and newcomers without turning into a generic database or a playback app.

## Product Principles

- Discovery comes first.
- Compact browsing is a feature, not a bug.
- Structured metadata should support editorial judgment, not replace it.
- Indexed-only entries are permanent first-class records, not placeholders.
- Trust matters more than volume.
- Community and creator input should improve the archive without overruling editorial ownership.

## Catalog Confidence And Publication Policy

The current catalog uses a tier-aware standard. Full-review and spotlight records
carry archive takes, spoiler-safe editorial content, tones, formats, best-for
signals, detailed length, and reasoned similarity/collection context. Sparse
indexed-only records may remain factual-only; they must not receive invented
ratings, tones, best-for claims, similarities, or other unsupported editorial
recommendations.

The ordinary automatic publication scope is English-language fiction/audio
drama. Actual play/TTRPG and non-English candidates are out of scope. When a
factual field cannot be verified, the record must say `unknown` or retain an
explicit `metadata.researchGaps` note. A current catalog report blocker must be
resolved or explicitly documented before the generated release gate is called
complete.

## What The Product Should Feel Like

- cinematic
- archival
- dark but readable
- compact and practical
- cover-art-driven
- editorially guided
- creator-friendly
- built by someone who actually listens to this category

It should not feel like:

- a generic SaaS dashboard
- a bright podcast player
- a cold media database clone
- a startup-style social platform
- a neon cyberpunk gimmick

## Current Visual Direction

Preserve the existing visual language:

- dark black and charcoal background
- cinematic hero section
- radio telescope, signal, and archive atmosphere
- red and orange archive accents
- green community accents
- thin borders and rounded cards
- compact, dense browsing layout
- small but readable metadata
- editorial archive language

The browse-page density is intentional. Improve polish, spacing, readability, and responsiveness without flattening the identity.

## Voice And Naming

Write like someone who genuinely likes audio dramas and wants to help other people find good ones.

Good traits:

- clear
- specific
- opinionated when useful
- welcoming without sounding fake

Avoid:

- corporate language
- algorithm worship
- SEO-farm tone
- overexplained neutral database copy

Assistant naming standard:

- **Ask the Archivist**

## Current Implemented Product Surface

The live repo supports:

- a generated catalog snapshot in `docs/generated/catalog-status.md` for current counts and metadata coverage
- a compact homepage with search, structured filters, quick filters, a recently updated browse mode, featured collections, and a most-popular band
- reusable show and collection detail routes
- About, For Creators, Creator Standards, Supporters, Help Center, Privacy, Terms, and Cookies pages
- Ask the Archivist chat integration, preserved but disabled by default in the current release
- anonymous community ratings
- moderated submissions for new shows, corrections, listener reviews, and creator verification
- a protected maintainer queue and report surface
- a protected collection-automation workspace with membership overrides and audit history
- a protected factual importer with explicit Imported/indexed-only publication and promotion controls

The product is past the early migration phase. The current priority is improving discovery quality, catalog depth, trust, and editorial usefulness.

## Browse Page Rules

The browse page is the main discovery surface.

It should:

- get users to real shows quickly
- make filters useful without overwhelming the page
- keep cards compact and scannable
- expose multiple discovery paths without feeling bloated

The hero should support discovery, not dominate the page.

Cards may include:

- cover art
- title
- one or two key tags
- archive rating
- community rating
- compact status labels such as `Top Rated`, `Full Review`, `Creator Verified`, `New`, or `Archive Pick`

Avoid on default cards:

- long descriptions
- metadata dumps
- oversized badges
- repeated obvious labels
- unnecessary card-height variation

## Search And Filtering

Search and filters should help users discover shows by more than title when the data exists.

Relevant discovery inputs include:

- title
- genre
- tone
- tags
- format
- review status
- release or completion status
- similar-show relationships

The current homepage supports structured filter groups for genre, tone, format, best-for, completion, review coverage, and tags, plus free-text search and a recently updated view. Search can already match richer fields such as creators and similarity context, but new visible filter UI should only be added when the supporting data is complete enough to stay trustworthy.

Empty states should route users toward:

- collections
- similar discovery paths
- Ask the Archivist prompts when that preserved feature is explicitly enabled
- submit and correction flows when relevant

## Collections

Collections are curated listening paths, not generic genre bins.

They should be organized around:

- mood
- tone
- intent
- commitment level
- useful recommendation routes

Good examples:

- Best for long walks
- Serious sci-fi
- Cold isolation horror
- Funny space disasters
- Completed shows
- Shows like Derelict
- High-production audio dramas

Collections should feel editorial and purposeful, not filler.

## Show Pages

Show pages should carry deeper context that does not belong on compact browse cards.

Useful detail-page content includes:

- full description
- archive take or review
- archive rating
- community rating
- listen links
- official links
- tags
- runtime
- season and episode count
- release status
- format and narrator style
- similar shows
- collection appearances
- creator verification status
- metadata correction path

Indexed-only pages should still feel intentional and useful.

## Ratings, Reviews, And Trust

Keep these concepts distinct:

- Archive rating: editorial perspective
- Community rating: listener response
- Creator verified: factual metadata checked by a creator or official source
- Imported: objective metadata passed strict automated source checks but has not been individually reviewed by a maintainer

Creator verification must never imply creator approval of archive ratings, reviews, or rankings.

Listener reviews, creator notes, and archive editorial voice should stay visually and semantically separate.

Community features remain moderated. Nothing user-submitted should auto-publish without explicit rules.

## Data Quality Rules

- Preserve the existing schema.
- Do not invent facts.
- Use `unknown`, blank values, or TODO notes when unsure.
- Keep objective metadata separate from editorial opinion and community content.
- Metadata quality beats raw volume.
- Imported entries can grow the safe factual catalogue in batches; indexed-only and full-review promotions add human confidence without weakening the automation gate.

## Submissions And Community

Supported contribution types:

- new shows
- metadata corrections
- listener reviews
- creator verification requests
- official links
- tag suggestions
- similar-show suggestions

Community contribution should stay quality-controlled and moderation-first.

Continental ID can be an optional future trust layer, not a mandatory wall.

## Ask The Archivist

Ask the Archivist should recommend from the archive's own catalog, tags, ratings, reviews, collections, and structured metadata.

It should not:

- hallucinate shows
- present unverified facts as certain
- feel like a giant generic chatbot

The feature should stay subtle and archive-specific.

## Scope Boundaries

Do not prioritize these during the current product phase:

- streaming or playback features
- forums or comments-first community
- paid subscriptions
- native mobile apps
- heavyweight creator marketplace features
- a broad social product
- an overbuilt recommendation engine before the catalog is strong

The near-term win is a better archive, not a bigger platform.

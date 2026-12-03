const test = require("node:test");
const assert = require("node:assert/strict");
const collections = require("../../data/collections.json");
const shows = require("../../data/shows.json");
const { createShowPageMarkup } = require("../lib/show-page-render");
const { renderShowMarkdown } = require("../lib/public-markdown-render");
const { createSimilarityIndex } = require("../../shared/archive-similarity");
const { getShowContinuationRoutes } = require("../../shared/archive-record");

const showMap = new Map(shows.map((show) => [show.id, show]));
const emptySimilarityIndex = {
  getEditorialSimilarityMatches: () => [],
  getPublicSimilarityMatches: () => [],
};

test("show relationships keep authored recommendations distinct from computed archive matches", () => {
  const base = showMap.get("solar");
  const source = {
    ...base,
    id: "relationship-source",
    title: "Relationship Source",
    similarTo: ["relationship-authored"],
    similarReasons: { "relationship-authored": "An authored archive route." },
    listenLinks: {},
  };
  const authored = { ...base, id: "relationship-authored", title: "Authored Route", similarTo: [], similarReasons: {}, listenLinks: {} };
  const computed = { ...base, id: "relationship-computed", title: "Computed Route", similarTo: [], similarReasons: {}, listenLinks: {} };
  const relationshipMap = new Map([source, authored, computed].map((show) => [show.id, show]));
  const similarityIndex = createSimilarityIndex({ shows: [source, authored, computed] });
  const markup = createShowPageMarkup(source, relationshipMap, [], {}, similarityIndex);

  assert.match(markup, /Try next/);
  assert.match(markup, /data-recommendation-source="curated"/);
  assert.match(markup, /data-recommendation-source="computed"/);
  assert.match(markup, /Curated by the archive/);
  assert.match(markup, /Related shows/);
  assert.match(markup, /More to explore/);
  assert.match(markup, /Suggestions based on details these shows have in common\./);
  assert.match(markup, /Start with hand-picked routes, then explore other shows that share something with this one\./);
  assert.doesNotMatch(markup, /deterministic archive matches|catalogue evidence is strong enough|computed archive matches|archive dimensions/i);
  assert.match(markup, /An authored archive route\./);
  assert.doesNotMatch(markup, /detail-continuation-section/);
  const computedGroup = markup.match(/<section class="detail-similar-group detail-similar-group--computed"[\s\S]*?<\/section>/)?.[0] || "";
  assert.doesNotMatch(computedGroup, /score|\/100/i);
  assert.ok(markup.indexOf("data-recommendation-source=\"curated\"") < markup.indexOf("data-recommendation-source=\"computed\""));

  const markdown = renderShowMarkdown({ show: source, shows: [...relationshipMap.values()], siteUrl: "https://echoarchives.net", similarityIndex });
  assert.match(markdown, /### More to explore/);
  assert.match(markdown, /Hand-picked routes and other suggestions are shown separately\./);
  assert.doesNotMatch(markdown, /Computed archive matches|computed matches|archive dimensions/i);
});

test("show relationships expose incoming and similarity-route picks through a compact overflow", () => {
  const base = showMap.get("solar");
  const source = {
    ...base,
    id: "relationship-overflow-source",
    title: "Overflow Source",
    similarTo: ["route-one", "route-two", "route-three", "route-four"],
    similarReasons: {
      "route-one": "Route one.",
      "route-two": "Route two.",
      "route-three": "Route three.",
      "route-four": "Route four.",
    },
  };
  const routeShows = ["route-one", "route-two", "route-three", "route-four"].map((id) => ({
    ...base,
    id,
    title: id,
    similarTo: [],
    similarReasons: {},
  }));
  const incoming = {
    ...base,
    id: "incoming-route",
    title: "Incoming Route",
    similarTo: [source.id],
    similarReasons: { [source.id]: "An incoming route." },
  };
  const collectionMember = { ...base, id: "collection-route", title: "Collection Route", similarTo: [], similarReasons: {} };
  const relationshipMap = new Map([source, ...routeShows, incoming, collectionMember].map((entry) => [entry.id, entry]));
  const collectionsForTest = [{
    id: "shows-like-overflow-source",
    title: "Shows like Overflow Source",
    kind: "similarity",
    anchorShowId: source.id,
    showIds: ["collection-route"],
    showReasons: { "collection-route": "A route-specific relationship." },
  }];
  const similarityIndex = createSimilarityIndex({ shows: [...relationshipMap.values()], collections: collectionsForTest });
  const markup = createShowPageMarkup(source, relationshipMap, collectionsForTest, {}, similarityIndex);

  assert.match(markup, /detail-similar-overflow/);
  assert.match(markup, /Show 3 more/);
  assert.match(markup, /Incoming Route/);
  assert.match(markup, /A route-specific relationship\./);
  assert.equal((markup.match(/data-recommendation-source="curated"/g) || []).length, 7);
});

test("client-rendered show relationships keep the same curated overflow behavior", async () => {
  const base = showMap.get("solar");
  const source = {
    ...base,
    id: "client-relationship-source",
    title: "Client Relationship Source",
    resolvedEntities: [],
    entityLinks: [],
    creators: [],
    similarTo: ["client-one", "client-two", "client-three"],
    similarReasons: {
      "client-one": "Client route one.",
      "client-two": "Client route two.",
      "client-three": "Client route three.",
    },
  };
  const routeShows = ["client-one", "client-two", "client-three", "client-four"].map((id) => ({
    ...base, id, title: id, similarTo: [], similarReasons: {},
  }));
  const relationshipMap = new Map([source, ...routeShows].map((entry) => [entry.id, entry]));
  const collectionsForTest = [{
    id: "client-similarity-route",
    title: "Client similarity route",
    kind: "similarity",
    anchorShowId: source.id,
    showIds: ["client-four"],
    showReasons: { "client-four": "Client route-specific reason." },
  }];

  global.document = { body: { dataset: {} }, getElementById: () => null, querySelector: () => null };
  global.EchoArchiveSearch = {};
  global.EchoArchiveEntities = require("../../shared/archive-entities");
  global.EchoArchiveRecord = require("../../shared/archive-record.js");
  global.EchoArchiveSimilarity = require("../../shared/archive-similarity");
  try {
    const { createShowPageMarkup: createClientShowPageMarkup } = await import("../../shared/app/render-show.js");
    const markup = createClientShowPageMarkup(source, relationshipMap, collectionsForTest, {});
    assert.match(markup, /detail-similar-overflow/);
    assert.match(markup, /Client route-specific reason\./);
    assert.match(markup, /Show 1 more/);
  } finally {
    delete global.document;
    delete global.EchoArchiveSearch;
    delete global.EchoArchiveRecord;
  }
});

test("sparse show pages use verified archive routes and stay clear about missing recommendations", async () => {
  const sparse = showMap.get("1865");
  const sparseMap = new Map([[sparse.id, sparse]]);
  const sparseMarkup = createShowPageMarkup(sparse, sparseMap, [], {}, emptySimilarityIndex);
  const continuation = sparseMarkup.match(/<section class="detail-section detail-continuation-section"[\s\S]*?<\/section>/)?.[0] || "";

  assert.ok(continuation);
  assert.match(continuation, /<h2 id="detail-continuation-title">Continue exploring<\/h2>/);
  assert.match(continuation, /No related shows are linked yet/);
  assert.match(continuation, /published entries that share a catalogued detail/);
  assert.match(continuation, /not recommendations/i);
  assert.match(continuation, /href="\/#archive"/);
  assert.match(continuation, /href="\/collections"/);
  assert.doesNotMatch(continuation, /verified catalogue routes|does not have enough relationship data/i);
  assert.doesNotMatch(continuation, /data-recommendation|data-discovery|similar_show/);
  assert.doesNotMatch(sparseMarkup, /detail-similar-section/);
  assert.doesNotMatch(sparseMarkup, /detail-collections-section/);

  const minimal = {
    ...sparse,
    id: "minimal-metadata-show",
    genres: [],
    formats: [],
    tones: [],
    tags: [],
    bestFor: [],
    similarTo: [],
    similarReasons: {},
    resolvedEntities: [],
    entityLinks: [],
    creators: [],
  };
  const minimalMarkup = createShowPageMarkup(minimal, new Map([[minimal.id, minimal]]), [], {}, emptySimilarityIndex);
  assert.match(minimalMarkup, /class="detail-archive-link detail-continuation-link" href="\/#archive"/);
  assert.doesNotMatch(minimalMarkup, /href="\/\?genre=/);
  assert.doesNotMatch(minimalMarkup, /href="\/\?formats=/);

  const taggedSource = { id: "tag-source", tags: ["Spacecraft disaster"] };
  const taggedPeer = { id: "tag-peer", status: "published", tags: ["spacecraft disaster"] };
  const tagRoutes = getShowContinuationRoutes(taggedSource, [taggedSource, taggedPeer]);
  assert.equal(tagRoutes[0].href, "/?tags=Spacecraft%20disaster#archive");
  assert.equal(tagRoutes[1].href, "/collections");
  const draftOnlyRoutes = getShowContinuationRoutes(taggedSource, [taggedSource, { ...taggedPeer, status: "draft" }]);
  assert.deepEqual(draftOnlyRoutes.map((route) => route.href), ["/#archive", "/collections"]);

  const richMarkup = createShowPageMarkup(showMap.get("solar"), showMap, collections, {}, emptySimilarityIndex);
  assert.doesNotMatch(richMarkup, /detail-continuation-section/);

  const entityConnected = {
    ...sparse,
    id: "entity-connected-show",
    resolvedEntities: [{ id: "verified-entity", name: "Verified Entity", type: "network", role: "network" }],
  };
  const entityMarkup = createShowPageMarkup(entityConnected, new Map([[entityConnected.id, entityConnected]]), [], {}, emptySimilarityIndex);
  assert.match(entityMarkup, /data-discovery-entity-id="verified-entity"/);
  assert.doesNotMatch(entityMarkup, /detail-continuation-section/);

  global.document = { body: { dataset: {} }, getElementById: () => null, querySelector: () => null };
  global.EchoArchiveSearch = {};
  global.EchoArchiveEntities = require("../../shared/archive-entities");
  global.EchoArchiveRecord = require("../../shared/archive-record.js");
  global.EchoArchiveSimilarity = require("../../shared/archive-similarity");
  try {
    const { createShowPageMarkup: createClientShowPageMarkup } = await import("../../shared/app/render-show.js");
    const clientSparseMarkup = createClientShowPageMarkup(sparse, sparseMap, [], {});
    const clientContinuation = clientSparseMarkup.match(/<section class="detail-section detail-continuation-section"[\s\S]*?<\/section>/)?.[0] || "";
    assert.ok(clientContinuation);
    assert.match(clientContinuation, /href="\/#archive"/);
    assert.match(clientContinuation, /href="\/collections"/);
    assert.doesNotMatch(clientContinuation, /data-recommendation|data-discovery|similar_show/);
  } finally {
    delete global.document;
    delete global.EchoArchiveSearch;
    delete global.EchoArchiveRecord;
  }
});

test("empty indexed entries move editorial context out of Reviews and invite the first listener review", () => {
  const markup = createShowPageMarkup(showMap.get("were-alive"), showMap, collections);

  assert.match(markup, /detail-main--indexed/);
  assert.match(markup, /<nav class="detail-breadcrumbs" aria-label="Breadcrumb">/);
  assert.match(markup, /<span aria-current="page">We&#39;re Alive<\/span>/);
  assert.match(markup, /<h2>Official description<\/h2>/);
  assert.match(markup, /detail-indexed-archive-note/);
  assert.match(markup, /id="archive-note" tabindex="-1"/);
  assert.match(markup, /Archive note/);
  assert.match(markup, /detail-first-review-card/);
  assert.match(markup, /Add your take to help listeners find their next show\./);
  assert.match(markup, /href="\/submit\?submissionType=listener-review&amp;showId=were-alive">Be the first to review/);
  assert.match(markup, /detail-facts-links-card--inline/);
  assert.match(markup, /id="facts-links" tabindex="-1"/);
  assert.match(markup, /detail-best-for-icon" aria-hidden="true"><svg/);
  assert.doesNotMatch(markup, /<h2>Reviews<\/h2>/);
  assert.doesNotMatch(markup, /detail-review-carousel/);
  assert.doesNotMatch(markup, /Community score breakdown/);
  assert.doesNotMatch(markup, /Official summary/);
  assert.doesNotMatch(markup, /<h2>Archive take<\/h2>/);
  assert.doesNotMatch(markup, /data-community-hero/);
  assert.doesNotMatch(markup, /Not verified/);
  assert.doesNotMatch(markup, /0 seasons/);
  assert.doesNotMatch(markup, /detail-quote/);
});

test("show discovery labels link back to the archive filters they represent", () => {
  const markup = createShowPageMarkup(showMap.get("were-alive"), showMap, collections);

  assert.match(markup, /href="\/\?tags=Zombie%20apocalypse#archive"/);
  assert.match(markup, /href="\/\?bestFor=long-walks#archive"/);
  assert.match(markup, /class="detail-tag detail-tag-link"/);
  assert.match(markup, /class="detail-best-for-text"/);
});

test("Imported show pages disclose automation, preserve community routes, and omit archive editorial claims", async () => {
  const base = showMap.get("solar");
  const show = {
    ...base,
    id: "imported-solar",
    title: "Imported Solar",
    reviewStatus: "imported",
    finalRating: null,
    ratings: {},
    tones: [],
    themes: [],
    bestFor: [],
    similarTo: [],
    similarReasons: {},
    archiveTake: "",
    spoilerFreeReview: "",
    spoilerFreeReviewParagraphs: [],
    thoughts: "",
    thoughtsParagraphs: [],
    verification: { status: "automated-source-checked" },
  };
  const map = new Map([[show.id, show]]);
  const serverMarkup = createShowPageMarkup(show, map, [], { reviews: [], pagination: { totalReviews: 0 }, scoreSummary: {} });
  assert.match(serverMarkup, /detail-status-chip is-imported">Imported/);
  assert.match(serverMarkup, /Imported · source checked by automation/);
  assert.match(serverMarkup, /has not yet been individually checked/);
  assert.match(serverMarkup, /Be the first to review/);
  assert.doesNotMatch(serverMarkup, /Archive verdict|detail-archive-review/);
  assert.doesNotMatch(serverMarkup, /detail-score-card-listener/);
  assert.doesNotMatch(serverMarkup, />--\/10</);

  global.document = { body: { dataset: {} }, getElementById: () => null, querySelector: () => null };
  global.EchoArchiveSearch = {};
  global.EchoArchiveRecord = require("../../shared/archive-record.js");
  try {
    const { createShowPageMarkup: createClientShowPageMarkup } = await import("../../shared/app/render-show.js");
    const clientMarkup = createClientShowPageMarkup(show, map, [], { reviews: [], pagination: { totalReviews: 0 }, scoreSummary: {} });
    assert.match(clientMarkup, /<nav class="detail-breadcrumbs" aria-label="Breadcrumb">/);
    assert.match(clientMarkup, /<span aria-current="page">Imported Solar<\/span>/);
    ["detail-status-chip is-imported", "Imported · source checked by automation"].forEach((fragment) => {
      assert.match(clientMarkup, new RegExp(fragment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    });
  } finally {
    delete global.document;
    delete global.EchoArchiveSearch;
    delete global.EchoArchiveRecord;
  }
});

test("full reviews server-render archive first and reserve later listener pages for the carousel", () => {
  const show = showMap.get("impact-winter");
  const markup = createShowPageMarkup(show, showMap, collections, {
    reviews: [{
      id: "listener-1", authorName: "Listener42", title: "A sharp listen", body: "Worth the cold dread.", ratingStars: 4,
      spoilerLevel: "light-spoilers", bestFor: ["Long walks"], workedBest: ["Sound design"], helpfulCount: 2, publishedAt: "2026-07-16T12:00:00.000Z",
    }],
    pagination: { page: 1, pageSize: 1, totalPages: 1, totalReviews: 1 },
    scoreSummary: {
      voiceActing: { averageRating: 8.5, ratingCount: 3, isPublic: true },
      soundDesign: { averageRating: null, ratingCount: 0, isPublic: false },
    },
    listenerReviewScore: { averageRating: 8.25, reviewCount: 6 },
  });
  const uniqueSpoilerFreeLine = show.spoilerFreeReviewParagraphs[0].replaceAll("'", "&#39;");

  assert.match(markup, /detail-main--full/);
  assert.match(markup, /id="review-notes" tabindex="-1"/);
  assert.match(markup, /<h2>Reviews<\/h2>/);
  assert.match(markup, /Archive verdict/);
  assert.match(markup, /The Echo Archives/);
  assert.match(markup, /data-has-archive="true"/);
  assert.match(markup, /data-listener-total="1"/);
  assert.match(markup, /Review 1 of 2/);
  assert.doesNotMatch(markup, /data-review-carousel-previous[^>]*\shidden(?:\s|>)/);
  assert.doesNotMatch(markup, /data-review-carousel-next[^>]*\shidden(?:\s|>)/);
  assert.doesNotMatch(markup, /class="detail-review-carousel-pagination" hidden/);
  assert.match(markup, /Written review score breakdown/);
  assert.match(markup, /8\.5\/10/);
  assert.match(markup, /Listener Review Score/);
  assert.match(markup, />8\.3\/10</);
  assert.match(markup, /from 6 reviews/);
  assert.doesNotMatch(markup, /Listener42/);
  assert.doesNotMatch(markup, /You make the choices you can live with/);
  assert.match(markup, /detail-side-rail/);
  assert.match(markup, /Community Rating/);
  assert.equal(markup.split(uniqueSpoilerFreeLine).length - 1, 1);
  assert.doesNotMatch(markup, /<h2>Listener reviews<\/h2>/);
  assert.doesNotMatch(markup, /<h2>Archive take<\/h2>/);
  assert.doesNotMatch(markup, /data-community-hero/);
  assert.doesNotMatch(markup, /community-review-link/);
  assert.doesNotMatch(markup, /detail-quote/);
  assert.ok((markup.match(/detail-collection-route-art/g) || []).length > 0);
  assert.ok((markup.match(/collection-cover-frame/g) || []).length >= 4);
});

test("indexed listener reviews and public category scores appear only when they have real published content", () => {
  const nonArchive = {
    ...showMap.get("solar"),
    archiveTake: "",
    spoilerFreeReview: "",
    spoilerFreeReviewParagraphs: [],
    thoughts: "",
    thoughtsParagraphs: [],
  };
  const listenerMarkup = createShowPageMarkup(nonArchive, showMap, collections, {
    reviews: [{
      id: "listener-1", authorName: "Listener42", title: "A first response", body: "Worth hearing.", ratingStars: 5,
      spoilerLevel: "light-spoilers", bestFor: [], workedBest: [], helpfulCount: 0, publishedAt: "2026-07-16T12:00:00.000Z",
    }],
    pagination: { page: 1, pageSize: 1, totalPages: 1, totalReviews: 1 },
    scoreSummary: {},
  });
  const emptyMarkup = createShowPageMarkup(nonArchive, showMap, collections, {
    reviews: [], pagination: { page: 1, pageSize: 1, totalPages: 1, totalReviews: 0 }, scoreSummary: {},
  });
  const publicScoresMarkup = createShowPageMarkup(nonArchive, showMap, collections, {
    reviews: [{
      id: "listener-1", authorName: "Listener42", title: "A first response", body: "Worth hearing.", ratingStars: 5,
      spoilerLevel: "spoiler-free", bestFor: [], workedBest: [], helpfulCount: 0, publishedAt: "2026-07-16T12:00:00.000Z",
    }],
    pagination: { page: 1, pageSize: 1, totalPages: 1, totalReviews: 1 },
    scoreSummary: {
      voiceActing: { averageRating: 8.5, ratingCount: 3, isPublic: true },
      soundDesign: { averageRating: 7.5, ratingCount: 2, isPublic: false },
    },
  });

  assert.match(listenerMarkup, /data-has-archive="false"/);
  assert.match(listenerMarkup, /data-review-carousel-previous[^>]*\shidden(?:\s|>)/);
  assert.match(listenerMarkup, /data-review-carousel-next[^>]*\shidden(?:\s|>)/);
  assert.match(listenerMarkup, /class="detail-review-carousel-pagination" hidden/);
  assert.match(listenerMarkup, /Listener42/);
  assert.match(listenerMarkup, /<p class="detail-review-byline">Listener42<\/p>/);
  assert.match(listenerMarkup, /<p class="detail-review-published"><time datetime="2026-07-16T12:00:00\.000Z">Published Jul 16, 2026<\/time><\/p>/);
  assert.ok(listenerMarkup.indexOf('class="detail-review-published"') < listenerMarkup.indexOf('data-review-helpful="listener-1"'));
  assert.match(listenerMarkup, /Reveal spoilers/);
  assert.match(listenerMarkup, /data-review-helpful="listener-1"/);
  assert.doesNotMatch(listenerMarkup, /The Echo Archives/);
  assert.doesNotMatch(listenerMarkup, /Written review score breakdown/);
  assert.match(emptyMarkup, /detail-first-review-card/);
  assert.match(emptyMarkup, /Be the first to review/);
  assert.doesNotMatch(emptyMarkup, /<h2>Reviews<\/h2>/);
  assert.doesNotMatch(emptyMarkup, /Written review score breakdown/);
  assert.match(publicScoresMarkup, /Written review score breakdown/);
  assert.match(publicScoresMarkup, /Voice acting/);
  assert.doesNotMatch(publicScoresMarkup, /Building/);
  assert.equal((publicScoresMarkup.match(/detail-community-rating-card/g) || []).length, 1);

});

test("review carousel navigation appears only when more than one review is available", async () => {
  const { renderReviewSection } = await import("../../shared/app/render-show/sections.js");
  const show = {
    ...showMap.get("solar"),
    reviewStatus: "indexed-only",
    archiveTake: "",
    spoilerFreeReview: "",
    spoilerFreeReviewParagraphs: [],
    thoughts: "",
    thoughtsParagraphs: [],
  };
  const review = { id: "listener-1", authorName: "Listener42", title: "A first response", body: "Worth hearing.", ratingStars: 5 };
  const oneReviewData = { reviews: [review], pagination: { page: 1, pageSize: 1, totalPages: 1, totalReviews: 1 } };
  const multipleReviewData = {
    reviews: [review, { ...review, id: "listener-2", title: "Another response" }],
    pagination: { page: 1, pageSize: 1, totalPages: 2, totalReviews: 2 },
  };
  const assertControlsHidden = (markup) => {
    assert.match(markup, /data-review-carousel-previous[^>]*\shidden(?:\s|>)/);
    assert.match(markup, /data-review-carousel-next[^>]*\shidden(?:\s|>)/);
    assert.match(markup, /class="detail-review-carousel-pagination" hidden/);
  };
  const assertControlsVisible = (markup) => {
    assert.doesNotMatch(markup, /data-review-carousel-previous[^>]*\shidden(?:\s|>)/);
    assert.doesNotMatch(markup, /data-review-carousel-next[^>]*\shidden(?:\s|>)/);
    assert.doesNotMatch(markup, /class="detail-review-carousel-pagination" hidden/);
  };

  assertControlsHidden(createShowPageMarkup(show, showMap, collections, oneReviewData));
  assertControlsVisible(createShowPageMarkup(show, showMap, collections, multipleReviewData));
  assertControlsHidden(renderReviewSection(show, oneReviewData));
  assertControlsVisible(renderReviewSection(show, multipleReviewData));
});

test("official descriptions and route expansion retain source attribution and each show route", () => {
  const show = {
    ...showMap.get("were-alive"),
    id: "were-alive-route-test",
    officialDescription: {
      text: "Official source wording.", sourceLabel: "Official show site", sourceUrl: "https://example.com", verifiedAt: "2026-07-16",
    },
  };
  const routeCollections = Array.from({ length: 4 }, (_, index) => ({
    id: `route-${index + 1}`,
    title: `Route ${index + 1}`,
    showIds: [show.id],
    showReasons: { [show.id]: `Reason ${index + 1}` },
  }));
  const markup = createShowPageMarkup(show, new Map([[show.id, show]]), routeCollections);

  assert.match(markup, /<h2>Official description<\/h2>/);
  assert.match(markup, /From Official show site/);
  assert.doesNotMatch(markup, /View source/);
  assert.doesNotMatch(markup, /href="https:\/\/example\.com\/"[^>]*>Official show site<\/a>/);
  const unsafeSourceMarkup = createShowPageMarkup({ ...show, officialDescription: { ...show.officialDescription, sourceUrl: "javascript:alert(1)" } }, new Map([[show.id, show]]), []);
  assert.doesNotMatch(unsafeSourceMarkup, /href="javascript:alert\(1\)"/);
  assert.doesNotMatch(unsafeSourceMarkup, />View source<\/a>/);
  assert.match(markup, /<details class="detail-route-overflow">/);
  assert.match(markup, /Show 1 more/);
  assert.equal(markup.split("detail-collection-route-title").length - 1, 4);
  assert.equal(markup.split("detail-collection-route-art").length - 1, 4);
  assert.equal(markup.split("collection-cover-frame").length - 1, 4);
  assert.equal(markup.split('alt="" width="168"').length - 1, 4);
});

test("sparse show facts name missing details and link to correction workflow", () => {
  const sparse = {
    id: "sparse-correction-test",
    title: "Sparse Correction Test",
    status: "published",
    reviewStatus: "imported",
    description: "A deliberately sparse imported entry.",
    cover: "images/Circle-S-Logo.png",
    creators: [],
    creatorName: "",
    credits: {},
    entityLinks: [],
    resolvedEntities: [],
    listenLinks: {},
    officialLinks: {},
    length: {},
    facts: {},
    releaseStatus: "",
    completionStatus: "",
    verification: {},
    metadata: {},
  };
  const markup = createShowPageMarkup(sparse, new Map([[sparse.id, sparse]]), []);
  const note = markup.match(/<p class="detail-facts-gap-note">[\s\S]*?<\/p>/)?.[0] || "";

  assert.ok(note);
  assert.match(note, /creator or production credits/);
  assert.match(note, /official or listening links/);
  assert.match(note, /release status/);
  assert.match(note, /runtime/);
  assert.match(note, /season or episode count/);
  assert.match(note, /href="\/submit\?submissionType=correction&amp;showId=sparse-correction-test"/);
});

test("public detail facts use singular counts and one listener-friendly status", () => {
  const markup = createShowPageMarkup({
    ...showMap.get("were-alive"),
    length: { seasons: 1, episodes: 1 },
    releaseStatus: "completed",
    completionStatus: "finished",
    verification: { status: "source-verified-with-feed-note" },
  }, showMap, collections);

  assert.match(markup, /1 season • 1 episode/);
  assert.match(markup, /<span class="detail-fact-pill">Completed<\/span>/);
  assert.match(markup, /Source checked/);
  assert.doesNotMatch(markup, /Completed<\/span><span[^>]*>Finished/);
  assert.doesNotMatch(markup, /Source Verified With Feed Note/);

  const unknownStatusMarkup = createShowPageMarkup({
    ...showMap.get("were-alive"), releaseStatus: "unknown", completionStatus: "unclear",
  }, showMap, collections);
  assert.match(unknownStatusMarkup, /Status not confirmed/);
  assert.doesNotMatch(unknownStatusMarkup, /Unknown<\/span><span[^>]*>Unclear/);
});

test("verified start links and direct platforms outrank general websites", () => {
  const verifiedStartMarkup = createShowPageMarkup({
    ...showMap.get("spectre"),
    listenLinks: {
      ...showMap.get("spectre").listenLinks,
      start: "https://example.com/episode-one",
    },
  }, showMap, collections);
  const fallbackMarkup = createShowPageMarkup({
    ...showMap.get("spectre"),
    listenLinks: {
      ...showMap.get("spectre").listenLinks,
      start: "",
    },
  }, showMap, collections);

  assert.equal((verifiedStartMarkup.match(/>Start listening</g) || []).length, 2);
  assert.match(verifiedStartMarkup, /href="https:\/\/example\.com\/episode-one"/);
  assert.doesNotMatch(verifiedStartMarkup, /Open Start listening/);
  assert.equal((fallbackMarkup.match(/>Listen on Apple Podcasts<\/a>/g) || []).length, 2);
  assert.match(fallbackMarkup, /<a class="detail-primary-action detail-listen-action" href="https:\/\/podcasts\.apple\.com\/us\/podcast\/spectre\/id1593110598"/);
});

test("Derelict's primary listen handoff uses its verified Apple show page", () => {
  const markup = createShowPageMarkup(showMap.get("derelict"), showMap, collections);

  assert.match(markup, /href="https:\/\/podcasts\.apple\.com\/us\/podcast\/derelict\/id1473460202"[^>]*>Start listening<\/a>/);
  assert.match(markup, /data-discovery-listen-show-id="derelict"[^>]*data-discovery-provider="start"[^>]*data-discovery-link-role="primary"[^>]*data-discovery-surface="show_page_hero"/);
  assert.match(markup, /data-discovery-listen-show-id="derelict"[^>]*data-discovery-provider="start"[^>]*data-discovery-link-role="primary"[^>]*data-discovery-surface="show_page_facts"/);
  assert.doesNotMatch(markup, /derelictpodcast\.com\/season-one/);
});

test("show heroes surface unique alternate listening links with accessible provider names", () => {
  const primaryUrl = "https://listen.example/derelict";
  const spotifyUrl = "https://open.spotify.com/show/derelict";
  const rssUrl = "https://feeds.example/derelict";
  const show = {
    ...showMap.get("derelict"),
    listenLinks: {
      start: primaryUrl,
      apple: primaryUrl,
      spotify: spotifyUrl,
      website: spotifyUrl,
      rss: rssUrl,
    },
  };
  const markup = createShowPageMarkup(show, new Map([[show.id, show]]), collections);
  const alternateRow = markup.match(/<div class="detail-listen-alternates"[\s\S]*?<\/div><\/div>/)?.[0] || "";

  assert.match(alternateRow, /aria-label="More ways to listen"/);
  assert.match(alternateRow, /aria-label="Listen on Spotify"[^>]*>Spotify<\/a>/);
  assert.match(alternateRow, /aria-label="Open the RSS feed"[^>]*>RSS<\/a>/);
  assert.match(alternateRow, /data-discovery-link-role="alternate"[^>]*data-discovery-surface="show_page_hero"/);
  assert.equal((alternateRow.match(/<a\b/g) || []).length, 2);
  assert.doesNotMatch(alternateRow, new RegExp(primaryUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(alternateRow.split(spotifyUrl).length - 1, 1, "duplicate provider URLs appear only once in the hero row");

  const singleLinkMarkup = createShowPageMarkup({ ...show, listenLinks: { start: primaryUrl } }, new Map([[show.id, show]]), collections);
  assert.doesNotMatch(singleLinkMarkup, /detail-listen-alternates/);
});

test("server-rendered show pages never coerce missing or invalid archive ratings to zero", () => {
  const baseShow = showMap.get("impact-winter");
  const unratedValues = [null, undefined, "", "   ", "not rated", "8.5", Number.NaN];

  unratedValues.forEach((finalRating) => {
    const show = { ...baseShow, finalRating };
    const markup = createShowPageMarkup(show, new Map([[show.id, show]]), []);

    assert.doesNotMatch(markup, /<strong class="detail-hero-score-value">--\/10<\/strong>/);
    assert.doesNotMatch(markup, /No listener reviews yet/);
    assert.match(markup, /<span class="detail-review-rating">Unrated<\/span>/);
    assert.doesNotMatch(markup, /\b0(?:\.0)?\/10\b/);
    assert.doesNotMatch(markup, /detail-score-card-archive/);
    assert.doesNotMatch(markup, /Echo score/);
    assert.doesNotMatch(markup, />Top rated<\/span>/);
  });
});

test("server-rendered show pages preserve genuine numeric archive ratings", () => {
  const baseShow = showMap.get("impact-winter");
  const show = { ...baseShow, finalRating: 8.5 };
  const markup = createShowPageMarkup(show, new Map([[show.id, show]]), []);

  assert.equal((markup.match(/>8\.5\/10</g) || []).length, 2);
  assert.match(markup, /<span class="detail-meta-note">Echo score<\/span>/);
  assert.doesNotMatch(markup, /No archive rating yet/);
  assert.doesNotMatch(markup, />Top rated<\/span>/);
});

test("client-rendered show pages use the same strict archive-rating behavior", async () => {
  global.document = {
    body: { dataset: {} },
    getElementById() {
      return null;
    },
    querySelector() {
      return null;
    },
  };
  global.EchoArchiveSearch = {};
  global.EchoArchiveRecord = require("../../shared/archive-record.js");

  try {
    const { createShowPageMarkup: createClientShowPageMarkup } = await import("../../shared/app/render-show.js");
    const baseShow = showMap.get("impact-winter");
    const unratedValues = [null, undefined, "", "   ", "not rated", "8.5", Number.NaN];

    unratedValues.forEach((finalRating) => {
      const show = { ...baseShow, finalRating };
      const markup = createClientShowPageMarkup(show, new Map([[show.id, show]]), []);

      assert.doesNotMatch(markup, /<strong class="detail-hero-score-value">--\/10<\/strong>/);
      assert.doesNotMatch(markup, /No listener reviews yet/);
      assert.match(markup, /<span class="detail-review-rating">Unrated<\/span>/);
      assert.doesNotMatch(markup, /\b0(?:\.0)?\/10\b/);
      assert.doesNotMatch(markup, /detail-score-card-archive/);
      assert.doesNotMatch(markup, /Echo score/);
      assert.doesNotMatch(markup, />Top rated<\/span>/);
    });

    const ratedShow = { ...baseShow, finalRating: 8.5 };
    const ratedMarkup = createClientShowPageMarkup(ratedShow, new Map([[ratedShow.id, ratedShow]]), []);

    assert.equal((ratedMarkup.match(/>8\.5\/10</g) || []).length, 2);
    assert.match(ratedMarkup, /<span class="detail-meta-note">Echo score<\/span>/);
    assert.doesNotMatch(ratedMarkup, /No archive rating yet/);
  } finally {
    delete global.document;
    delete global.EchoArchiveSearch;
    delete global.EchoArchiveRecord;
  }
});

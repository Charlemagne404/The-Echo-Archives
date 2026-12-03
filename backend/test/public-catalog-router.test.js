const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const express = require("express");
const test = require("node:test");

const { createPublicCatalogRouter } = require("../lib/routes/public-catalog-routes");

function hashPublicData(value) {
  return crypto.createHash("sha1").update(JSON.stringify(value)).digest("hex").slice(0, 10);
}

function setPublicCacheHeaders(req, res, { version = "" } = {}) {
  const immutable = Boolean(version && req.query.v === version);
  res.set({
    "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "public, max-age=0, stale-if-error=3600",
    "CDN-Cache-Control": immutable ? "public, max-age=31536000, immutable" : "public, max-age=300, stale-while-revalidate=3600",
  });
}

async function startRouterServer() {
  const fullReview = {
    id: "reviewed",
    reviewStatus: "full-review",
    archiveTake: "A concise editorial take.",
    reviewPublishedAt: "2026-01-02",
    spoilerFreeReviewParagraphs: ["A spoiler-free paragraph."],
    thoughtsParagraphs: ["A deeper note."],
    quote: { text: "A short line.", attribution: "Reviewer" },
  };
  const state = {
    sitemapDocuments: new Map([
      ["sitemap.xml", "<sitemapindex></sitemapindex>"],
      ["sitemap-1.xml", "<urlset></urlset>"],
    ]),
    publicRuntimeCatalog: [{ id: "signal-show" }],
    showsVersion: "shows-v1",
    showById: new Map([
      ["reviewed", fullReview],
      ["unreviewed", { id: "unreviewed", reviewStatus: "indexed-only" }],
    ]),
    archiveStatsVersion: "stats-v1",
    archiveStats: { total: 1 },
    publicReferenceManifest: { canonical: "https://echo.example.test/data/archive.json" },
    collectionsVersion: "collections-v1",
    collections: [{ id: "collection" }],
    entities: [{ id: "creator" }],
    entityGraph: { entities: 1, shows: 1 },
    searchIndexVersion: "search-v1",
    publicSearchIndex: [{ id: "signal-show", title: "Signal Show" }],
    runtimeEvidenceVersion: "runtime-v1",
    runtimeEvidence: [{ id: "signal-show", length: { episodes: 12 } }],
  };
  const config = { SITE_URL: "https://echo.example.test", IS_STAGING: false };
  const catalog = {
    getSitemapDocument: (name) => state.sitemapDocuments.get(name),
    getShows: () => ({ payload: state.publicRuntimeCatalog, version: state.showsVersion }),
    getShowById: (showId) => state.showById.get(showId),
    getArchiveStats: () => ({ payload: state.archiveStats, version: state.archiveStatsVersion }),
    getArchiveManifest: () => state.publicReferenceManifest,
    getCollections: () => ({ payload: state.collections, version: state.collectionsVersion }),
    getEntities: () => state.entities,
    getEntityGraph: () => state.entityGraph,
    getSearchIndex: () => ({ payload: state.publicSearchIndex, version: state.searchIndexVersion }),
    getRuntimeEvidence: () => ({ payload: state.runtimeEvidence, version: state.runtimeEvidenceVersion }),
  };
  const app = express();
  app.use(createPublicCatalogRouter({
    catalog,
    siteUrl: config.SITE_URL,
    isStaging: config.IS_STAGING,
    setPublicCacheHeaders,
    hashPublicData,
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    fullReview,
    server,
    state,
  };
}

test("public catalog router requires explicit catalog getters and cache dependencies", () => {
  assert.throws(() => createPublicCatalogRouter(), /require catalog getters, site settings, and cache helpers/);
});

test("public catalog router serves sitemap, robots, versioned data, and gated review projections", async () => {
  const context = await startRouterServer();
  try {
    const sitemap = await fetch(`${context.baseUrl}/sitemap.xml`);
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.headers.get("content-type") || "", /application\/xml/);
    assert.equal(sitemap.headers.get("cache-control"), "public, max-age=3600, stale-while-revalidate=3600");
    assert.equal(await sitemap.text(), "<sitemapindex></sitemapindex>");

    const numberedSitemap = await fetch(`${context.baseUrl}/sitemap-1.xml`);
    assert.equal(numberedSitemap.status, 200);
    assert.equal(numberedSitemap.headers.get("cache-control"), "public, max-age=3600, stale-while-revalidate=3600");
    assert.equal(await numberedSitemap.text(), "<urlset></urlset>");

    const missingSitemap = await fetch(`${context.baseUrl}/sitemap-2.xml`);
    assert.equal(missingSitemap.status, 404);
    assert.equal(missingSitemap.headers.get("cache-control"), "no-store");

    const robots = await fetch(`${context.baseUrl}/robots.txt`);
    assert.equal(robots.status, 200);
    assert.match(await robots.text(), /Sitemap: https:\/\/echo\.example\.test\/sitemap\.xml/);

    const shows = await fetch(`${context.baseUrl}/data/shows.json?v=shows-v1`);
    assert.equal(shows.status, 200);
    assert.match(shows.headers.get("x-robots-tag") || "", /noindex/);
    assert.equal(shows.headers.get("cache-control"), "public, max-age=31536000, immutable");
    assert.deepEqual(await shows.json(), context.state.publicRuntimeCatalog);

    context.state.publicRuntimeCatalog = [{ id: "refreshed-show" }];
    context.state.showsVersion = "shows-v2";
    const refreshedShows = await fetch(`${context.baseUrl}/data/shows.json?v=shows-v2`);
    assert.equal(refreshedShows.headers.get("cache-control"), "public, max-age=31536000, immutable");
    assert.deepEqual(await refreshedShows.json(), [{ id: "refreshed-show" }]);

    const entities = await fetch(`${context.baseUrl}/data/entities.json`);
    assert.equal(entities.status, 200);
    assert.match(entities.headers.get("x-robots-tag") || "", /noindex/);
    assert.equal(entities.headers.get("cache-control"), "public, max-age=0, stale-if-error=3600");
    assert.deepEqual(await entities.json(), context.state.entities);

    const reviewVersion = hashPublicData({
      archiveTake: context.fullReview.archiveTake,
      publishedAt: context.fullReview.reviewPublishedAt,
      spoilerFreeReview: context.fullReview.spoilerFreeReviewParagraphs,
      thoughts: context.fullReview.thoughtsParagraphs,
      quote: context.fullReview.quote,
    });
    const review = await fetch(`${context.baseUrl}/data/reviews/reviewed.json?v=${reviewVersion}`);
    assert.equal(review.status, 200);
    assert.equal(review.headers.get("cache-control"), "public, max-age=31536000, immutable");
    assert.deepEqual(await review.json(), {
      archiveTake: context.fullReview.archiveTake,
      publishedAt: context.fullReview.reviewPublishedAt,
      spoilerFreeReview: context.fullReview.spoilerFreeReviewParagraphs,
      thoughts: context.fullReview.thoughtsParagraphs,
      quote: context.fullReview.quote,
    });

    const rejectedReview = await fetch(`${context.baseUrl}/data/reviews/unreviewed.json`);
    assert.equal(rejectedReview.status, 404);
    assert.equal(rejectedReview.headers.get("cache-control"), "no-store");
    assert.deepEqual(await rejectedReview.json(), { error: "Not found." });

    const archiveStats = await fetch(`${context.baseUrl}/data/archive-stats.json?v=stats-v1`);
    assert.equal(archiveStats.status, 200);
    assert.deepEqual(await archiveStats.json(), context.state.archiveStats);
  } finally {
    await new Promise((resolve, reject) => context.server.close((error) => error ? reject(error) : resolve()));
  }
});

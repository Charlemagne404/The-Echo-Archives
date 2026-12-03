const express = require("express");

const { hasRichReviewContent } = require("../reviews");
const { buildRobotsTxt } = require("../robots");

function createPublicCatalogRouter({ catalog, siteUrl, isStaging, setPublicCacheHeaders, hashPublicData } = {}) {
  const requiredCatalogGetters = [
    "getSitemapDocument",
    "getShows",
    "getShowById",
    "getArchiveStats",
    "getArchiveManifest",
    "getCollections",
    "getEntities",
    "getEntityGraph",
    "getSearchIndex",
    "getRuntimeEvidence",
  ];
  const hasCatalogGetters = catalog && requiredCatalogGetters.every((name) => typeof catalog[name] === "function");
  if (
    !hasCatalogGetters
    || typeof siteUrl !== "string"
    || typeof isStaging !== "boolean"
    || typeof setPublicCacheHeaders !== "function"
    || typeof hashPublicData !== "function"
  ) {
    throw new TypeError("Public catalog routes require catalog getters, site settings, and cache helpers.");
  }

  const router = express.Router();

  router.get("/sitemap.xml", (_req, res) => {
    res.set("Cache-Control", "public, max-age=3600, stale-while-revalidate=3600");
    res.type("application/xml").send(catalog.getSitemapDocument("sitemap.xml"));
  });

  router.get(/^\/sitemap-[1-9]\d*\.xml$/, (req, res) => {
    const xml = catalog.getSitemapDocument(req.path.slice(1));
    if (!xml) { res.set("Cache-Control", "no-store").status(404).end(); return; }
    res.set("Cache-Control", "public, max-age=3600, stale-while-revalidate=3600");
    res.type("application/xml").send(xml);
  });

  router.get("/robots.txt", (_req, res) => {
    res.set("Cache-Control", "public, max-age=3600, stale-while-revalidate=3600");
    res.type("text/plain").send(buildRobotsTxt({ siteUrl, isStaging }));
  });

  router.get("/data/shows.json", (_req, res) => {
    res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    const { payload, version } = catalog.getShows();
    setPublicCacheHeaders(_req, res, { version });
    res.json(payload);
  });

  router.get("/data/reviews/:showId.json", (req, res) => {
    res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    const show = catalog.getShowById(req.params.showId);
    if (!show || show.reviewStatus !== "full-review" || !hasRichReviewContent(show)) {
      res.set({ "Cache-Control": "no-store", "CDN-Cache-Control": "no-store" });
      return res.status(404).json({ error: "Not found." });
    }

    const review = {
      archiveTake: show.archiveTake,
      ...(show.reviewPublishedAt ? { publishedAt: show.reviewPublishedAt } : {}),
      spoilerFreeReview: show.spoilerFreeReviewParagraphs || [],
      thoughts: show.thoughtsParagraphs || [],
      quote: show.quote || { text: "", attribution: "" },
    };
    setPublicCacheHeaders(req, res, { version: hashPublicData(review) });
    return res.json(review);
  });

  router.get("/data/archive-stats.json", (req, res) => {
    res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    const { payload, version } = catalog.getArchiveStats();
    setPublicCacheHeaders(req, res, { version });
    res.json(payload);
  });

  router.get("/data/archive.json", (req, res) => {
    res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    setPublicCacheHeaders(req, res);
    res.json(catalog.getArchiveManifest());
  });

  router.get("/data/collections.json", (req, res) => {
    res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    const { payload, version } = catalog.getCollections();
    setPublicCacheHeaders(req, res, { version });
    res.json(payload);
  });

  router.get("/data/entities.json", (req, res) => {
    res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    setPublicCacheHeaders(req, res);
    res.json(catalog.getEntities());
  });

  router.get("/data/entity-graph.json", (req, res) => {
    res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    setPublicCacheHeaders(req, res);
    res.json(catalog.getEntityGraph());
  });

  router.get("/data/search-index.json", (req, res) => {
    res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    const { payload, version } = catalog.getSearchIndex();
    setPublicCacheHeaders(req, res, { version });
    res.json(payload);
  });

  router.get("/data/runtime-evidence.json", (req, res) => {
    res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    const { payload, version } = catalog.getRuntimeEvidence();
    setPublicCacheHeaders(req, res, { version });
    res.json(payload);
  });

  return router;
}

module.exports = { createPublicCatalogRouter };

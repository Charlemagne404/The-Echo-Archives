const express = require("express");

const { FEED_TYPES, buildRssFeed } = require("../public-rss");
const { buildOpmlDocument } = require("../public-opml");
const { sendConditionalBody } = require("../public-http");
const { validId } = require("../public-discovery-service");

const FEED_CACHE_CONTROL = "public, max-age=300, stale-while-revalidate=600";
const OPML_CACHE_CONTROL = "public, max-age=300, stale-while-revalidate=600";

function createPublicDistributionRouter({ discovery, getShows, getCollections, siteUrl } = {}) {
  if (!discovery || typeof getShows !== "function" || typeof getCollections !== "function" || typeof siteUrl !== "string") {
    throw new TypeError("Public distribution routes require the public catalog and discovery getters.");
  }
  const router = express.Router();

  router.get("/feeds/:feed.xml", (req, res) => {
    if (Object.keys(req.query || {}).length) {
      res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive" });
      return res.status(400).type("text/plain").send("Feed URLs do not accept query parameters.");
    }
    if (!Object.hasOwn(FEED_TYPES, req.params.feed)) {
      res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive" });
      return res.status(404).type("text/plain").send("Feed not found.");
    }
    const body = buildRssFeed({
      feed: req.params.feed,
      siteUrl,
      shows: getShows(),
      collections: getCollections(),
    });
    return sendConditionalBody(req, res, body, {
      contentType: "application/rss+xml; charset=utf-8",
      cacheControl: FEED_CACHE_CONTROL,
    });
  });

  router.get("/exports/opml/all-shows.opml", (req, res) => {
    if (Object.keys(req.query || {}).length) {
      res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive" });
      return res.status(400).type("text/plain").send("OPML export URLs do not accept query parameters.");
    }
    const { xml } = buildOpmlDocument({ siteUrl, shows: getShows() });
    return sendConditionalBody(req, res, xml, {
      contentType: "text/x-opml; charset=utf-8",
      cacheControl: OPML_CACHE_CONTROL,
    });
  });

  router.get("/exports/opml/collections/:id.opml", (req, res) => {
    if (Object.keys(req.query || {}).length) {
      res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive" });
      return res.status(400).type("text/plain").send("OPML export URLs do not accept query parameters.");
    }
    if (!validId(req.params.id)) {
      res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive" });
      return res.status(400).type("text/plain").send("Collection ID is invalid.");
    }
    const collection = discovery.getCollection(req.params.id);
    if (!collection) {
      res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive" });
      return res.status(404).type("text/plain").send("Collection not found.");
    }
    const { xml } = buildOpmlDocument({ siteUrl, shows: getShows(), collection });
    return sendConditionalBody(req, res, xml, {
      contentType: "text/x-opml; charset=utf-8",
      cacheControl: OPML_CACHE_CONTROL,
    });
  });

  router.use((req, res, next) => {
    if (!req.path.startsWith("/feeds/") && !req.path.startsWith("/exports/opml/")) return next();
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive" });
    return res.status(404).type("text/plain").send("Distribution resource not found.");
  });
  return router;
}

module.exports = { createPublicDistributionRouter, FEED_CACHE_CONTROL, OPML_CACHE_CONTROL };

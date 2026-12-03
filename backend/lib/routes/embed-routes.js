const express = require("express");
const { validId } = require("../public-discovery-service");
const { sendConditionalBody } = require("../public-http");
const {
  renderCollectionEmbed,
  renderRecentEmbed,
  renderShowEmbed,
  renderSimilarEmbed,
} = require("../embed-render");

const EMBED_CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors *; base-uri 'none'; form-action 'none'";
const EMBED_CACHE_CONTROL = "public, max-age=300, stale-while-revalidate=900";

function safeCollectionsPath(collectionId) {
  return validId(collectionId);
}

function createEmbedRouter({ discovery, getCollections, siteUrl } = {}) {
  if (!discovery || typeof getCollections !== "function" || typeof siteUrl !== "string") {
    throw new TypeError("Embed routes require public discovery, collections, and the canonical site URL.");
  }
  const router = express.Router();
  router.use((req, res, next) => {
    res.removeHeader("X-Frame-Options");
    res.set({
      "Content-Security-Policy": EMBED_CSP,
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
    if (req.method === "OPTIONS") {
      res.set({ Allow: "GET, HEAD, OPTIONS", "Cache-Control": "no-store" });
      return res.status(204).end();
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.set({ Allow: "GET, HEAD, OPTIONS", "Cache-Control": "no-store" });
      return res.status(405).type("text/plain").send("Embeds are read-only.");
    }
    return next();
  });

  function parseAttribution(req, res) {
    const keys = Object.keys(req.query || {});
    if (keys.some((key) => key !== "attribution")) {
      res.set({ "Cache-Control": "no-store" });
      res.status(400).type("text/plain").send("Only the attribution query parameter is supported.");
      return null;
    }
    const value = req.query.attribution;
    if (value === undefined || value === "on" || value === "1") return true;
    if (value === "off" || value === "0") return false;
    res.set({ "Cache-Control": "no-store" });
    res.status(400).type("text/plain").send("attribution must be on or off.");
    return null;
  }

  function sendEmbed(req, res, html) {
    return sendConditionalBody(req, res, html, {
      contentType: "text/html; charset=utf-8",
      cacheControl: EMBED_CACHE_CONTROL,
    });
  }

  router.get("/show/:id", (req, res) => {
    const attribution = parseAttribution(req, res);
    if (attribution === null) return undefined;
    if (!validId(req.params.id)) return res.status(400).type("text/plain").send("Show ID is invalid.");
    const show = discovery.getShow(req.params.id);
    if (!show) return res.status(404).type("text/plain").send("Show not found.");
    return sendEmbed(req, res, renderShowEmbed(show, { siteUrl, attribution }));
  });

  router.get("/collection/:id", (req, res) => {
    const attribution = parseAttribution(req, res);
    if (attribution === null) return undefined;
    if (!safeCollectionsPath(req.params.id)) return res.status(400).type("text/plain").send("Collection ID is invalid.");
    const collection = discovery.getCollection(req.params.id);
    if (!collection) return res.status(404).type("text/plain").send("Collection not found.");
    const showsById = new Map(discovery.getShowsByIds(collection.showIds || []).map((show) => [show.id, show]));
    const shows = [...new Set(collection.showIds || [])].map((id) => showsById.get(id)).filter(Boolean).slice(0, 5);
    return sendEmbed(req, res, renderCollectionEmbed(collection, shows, { siteUrl, attribution }));
  });

  router.get("/similar/:id", (req, res) => {
    const attribution = parseAttribution(req, res);
    if (attribution === null) return undefined;
    if (!validId(req.params.id)) return res.status(400).type("text/plain").send("Show ID is invalid.");
    const anchor = discovery.getShow(req.params.id);
    if (!anchor) return res.status(404).type("text/plain").send("Show not found.");
    const matches = discovery.getSimilarShows(req.params.id, 5);
    return sendEmbed(req, res, renderSimilarEmbed(anchor, matches, { siteUrl, attribution }));
  });

  router.get("/recent", (req, res) => {
    const attribution = parseAttribution(req, res);
    if (attribution === null) return undefined;
    return sendEmbed(req, res, renderRecentEmbed(discovery.getRecentShows({ limit: 5 }), { siteUrl, attribution }));
  });

  router.use((req, res) => {
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive" });
    return res.status(404).type("text/plain").send("Embed not found.");
  });
  return router;
}

module.exports = { createEmbedRouter, EMBED_CACHE_CONTROL, EMBED_CSP };

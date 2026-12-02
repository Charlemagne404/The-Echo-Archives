const express = require("express");
const { etagFor, matchesIfNoneMatch, sendConditionalJson } = require("../public-http");
const { validId } = require("../public-discovery-service");

const API_VERSION = "1";
const API_RELEASE = "1.0.0";
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
const MAX_OFFSET = 10000;
const CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=300";

function sendError(res, status, code, message) {
  res.set({
    "Cache-Control": "no-store",
    "CDN-Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
  });
  return res.status(status).json({
    error: { code, message },
    meta: { apiVersion: API_VERSION },
  });
}

function sendPublicJson(req, res, value) {
  return sendConditionalJson(req, res, value, {
    cacheControl: CACHE_CONTROL,
    cdnCacheControl: CACHE_CONTROL,
  });
}

function parseInteger(value, { name, min, max, fallback }) {
  if (value === undefined) return { value: fallback };
  if (Array.isArray(value) || typeof value !== "string" || !/^\d{1,6}$/.test(value)) {
    return { error: `${name} must be an integer from ${min} to ${max}.` };
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) {
    return { error: `${name} must be an integer from ${min} to ${max}.` };
  }
  return { value: number };
}

function parseText(value, { name, maxLength = 120, required = false } = {}) {
  if (value === undefined) return required ? { error: `${name} is required.` } : { value: "" };
  if (Array.isArray(value) || typeof value !== "string") return { error: `${name} must be a single text value.` };
  const text = value.trim();
  if (!text && required) return { error: `${name} is required.` };
  if (text.length > maxLength) return { error: `${name} must be ${maxLength} characters or fewer.` };
  return { value: text };
}

function parseAllowedQuery(req, allowed) {
  const unknown = Object.keys(req.query || {}).find((key) => !allowed.has(key));
  if (unknown) return { error: `Unsupported query parameter: ${unknown}.` };
  return null;
}

function makeSelfLink(discovery, req, params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== "") search.set(key, String(value));
  });
  const path = `${req.baseUrl}${req.path}${search.size ? `?${search}` : ""}`;
  return discovery.absoluteUrl(path);
}

function pageEnvelope(discovery, req, page, params) {
  const links = { self: makeSelfLink(discovery, req, params) };
  if (page.offset > 0) {
    links.prev = makeSelfLink(discovery, req, { ...params, limit: page.limit, offset: Math.max(0, page.offset - page.limit) });
  }
  if (page.hasMore) {
    links.next = makeSelfLink(discovery, req, { ...params, limit: page.limit, offset: page.offset + page.limit });
  }
  return {
    data: page.items,
    meta: { apiVersion: API_VERSION, count: page.items.length, total: page.total, limit: page.limit, offset: page.offset },
    links,
  };
}

function createPublicApiRouter({ discovery, rateLimiter, openApiSpec, siteUrl } = {}) {
  if (!discovery || typeof discovery.listShows !== "function" || typeof siteUrl !== "string") {
    throw new TypeError("Public API routes require the public discovery service and canonical site URL.");
  }
  const router = express.Router();
  const apiBase = new URL("/api/v1", new URL(siteUrl).origin).href;

  router.use((req, res, next) => {
    res.set({
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Accept, If-None-Match",
      "Access-Control-Expose-Headers": "ETag, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, Retry-After",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
    });
    if (req.method === "OPTIONS") {
      res.set({ "Access-Control-Max-Age": "600", "Cache-Control": "no-store" });
      return res.status(204).end();
    }
    if (!["GET", "HEAD"].includes(req.method)) {
      res.set({ Allow: "GET, HEAD, OPTIONS", "Cache-Control": "no-store" });
      return sendError(res, 405, "method_not_allowed", "The public API is read-only.");
    }
    return next();
  });
  if (typeof rateLimiter === "function") router.use(rateLimiter);

  router.get("/", (req, res) => {
    if (Object.keys(req.query || {}).length) return sendError(res, 400, "invalid_query", "The API discovery document does not accept query parameters.");
    return sendPublicJson(req, res, {
      name: "The Echo Archives Public API",
      apiVersion: API_VERSION,
      release: API_RELEASE,
      description: "Read-only access to the published Echo Archives discovery catalog.",
      baseUrl: apiBase,
      documentation: discovery.absoluteUrl("/developers"),
      openapi: discovery.absoluteUrl("/api/v1/openapi.json"),
      rights: "Public API access does not grant permission to reproduce or redistribute catalog contents.",
      endpoints: {
        shows: `${apiBase}/shows`,
        show: `${apiBase}/shows/{id}`,
        similarShows: `${apiBase}/shows/{id}/similar`,
        collections: `${apiBase}/collections`,
        collection: `${apiBase}/collections/{id}`,
        entities: `${apiBase}/entities`,
        entity: `${apiBase}/entities/{id}`,
        search: `${apiBase}/search`,
        stats: `${apiBase}/stats`,
      },
    });
  });

  router.get("/openapi.json", (req, res) => {
    if (Object.keys(req.query || {}).length) return sendError(res, 400, "invalid_query", "The OpenAPI document does not accept query parameters.");
    if (!openApiSpec || openApiSpec.openapi !== "3.1.0") return sendError(res, 503, "spec_unavailable", "The OpenAPI document is not available.");
    return sendPublicJson(req, res, openApiSpec);
  });

  router.get("/shows", (req, res) => {
    const allowed = new Set(["q", "genre", "tone", "format", "tag", "releaseStatus", "completionStatus", "reviewStatus", "entityId", "limit", "offset"]);
    const unknownError = parseAllowedQuery(req, allowed);
    if (unknownError) return sendError(res, 400, "invalid_query", unknownError.error);
    const limit = parseInteger(req.query.limit, { name: "limit", min: 1, max: MAX_PAGE_SIZE, fallback: DEFAULT_PAGE_SIZE });
    const offset = parseInteger(req.query.offset, { name: "offset", min: 0, max: MAX_OFFSET, fallback: 0 });
    const textParams = Object.fromEntries(["q", "genre", "tone", "format", "tag", "releaseStatus", "completionStatus", "reviewStatus", "entityId"].map((key) => [key, parseText(req.query[key], { name: key, maxLength: key === "q" ? 200 : 120 })]));
    const invalidText = Object.entries(textParams).find(([, result]) => result.error);
    if (limit.error || offset.error || invalidText) return sendError(res, 400, "invalid_query", limit.error || offset.error || invalidText[1].error);
    const params = { limit: limit.value, offset: offset.value };
    Object.entries(textParams).forEach(([key, result]) => { if (result.value) params[key] = result.value; });
    const page = discovery.listShows(params);
    const items = page.items.map(({ show, match }) => params.q ? { ...show, match } : show);
    return sendPublicJson(req, res, pageEnvelope(discovery, req, { ...page, items }, params));
  });

  router.get("/shows/:id/similar", (req, res) => {
    if (!validId(req.params.id)) return sendError(res, 400, "invalid_id", "Show ID is invalid.");
    const unknownError = parseAllowedQuery(req, new Set(["limit"]));
    if (unknownError) return sendError(res, 400, "invalid_query", unknownError.error);
    const limit = parseInteger(req.query.limit, { name: "limit", min: 1, max: 20, fallback: 8 });
    if (limit.error) return sendError(res, 400, "invalid_query", limit.error);
    const result = discovery.getSimilarShows(req.params.id, limit);
    if (result === null) return sendError(res, 404, "not_found", "Show not found.");
    return sendPublicJson(req, res, { data: result, meta: { apiVersion: API_VERSION, count: result.length, showId: req.params.id.toLowerCase() } });
  });

  router.get("/shows/:id", (req, res) => {
    if (!validId(req.params.id)) return sendError(res, 400, "invalid_id", "Show ID is invalid.");
    if (Object.keys(req.query || {}).length) return sendError(res, 400, "invalid_query", "This resource does not accept query parameters.");
    const show = discovery.getShow(req.params.id);
    if (!show) return sendError(res, 404, "not_found", "Show not found.");
    return sendPublicJson(req, res, { data: show, meta: { apiVersion: API_VERSION } });
  });

  router.get("/collections", (req, res) => {
    const unknownError = parseAllowedQuery(req, new Set(["q", "kind", "limit", "offset"]));
    if (unknownError) return sendError(res, 400, "invalid_query", unknownError.error);
    const limit = parseInteger(req.query.limit, { name: "limit", min: 1, max: MAX_PAGE_SIZE, fallback: DEFAULT_PAGE_SIZE });
    const offset = parseInteger(req.query.offset, { name: "offset", min: 0, max: MAX_OFFSET, fallback: 0 });
    const q = parseText(req.query.q, { name: "q", maxLength: 200 });
    const kind = parseText(req.query.kind, { name: "kind", maxLength: 40 });
    if (limit.error || offset.error || q.error || kind.error) return sendError(res, 400, "invalid_query", limit.error || offset.error || q.error || kind.error);
    if (kind.value && !["curated", "editorial", "similarity"].includes(kind.value)) return sendError(res, 400, "invalid_query", "kind must be curated, editorial, or similarity.");
    const params = { limit: limit.value, offset: offset.value, ...(q.value ? { q: q.value } : {}), ...(kind.value ? { kind: kind.value } : {}) };
    const page = discovery.listCollections(params);
    return sendPublicJson(req, res, pageEnvelope(discovery, req, page, params));
  });

  router.get("/collections/:id", (req, res) => {
    if (!validId(req.params.id)) return sendError(res, 400, "invalid_id", "Collection ID is invalid.");
    if (Object.keys(req.query || {}).length) return sendError(res, 400, "invalid_query", "This resource does not accept query parameters.");
    const collection = discovery.getCollection(req.params.id);
    if (!collection) return sendError(res, 404, "not_found", "Collection not found.");
    return sendPublicJson(req, res, { data: collection, meta: { apiVersion: API_VERSION } });
  });

  router.get("/entities", (req, res) => {
    const unknownError = parseAllowedQuery(req, new Set(["q", "type", "limit", "offset"]));
    if (unknownError) return sendError(res, 400, "invalid_query", unknownError.error);
    const limit = parseInteger(req.query.limit, { name: "limit", min: 1, max: MAX_PAGE_SIZE, fallback: DEFAULT_PAGE_SIZE });
    const offset = parseInteger(req.query.offset, { name: "offset", min: 0, max: MAX_OFFSET, fallback: 0 });
    const q = parseText(req.query.q, { name: "q", maxLength: 200 });
    const type = parseText(req.query.type, { name: "type", maxLength: 40 });
    if (limit.error || offset.error || q.error || type.error) return sendError(res, 400, "invalid_query", limit.error || offset.error || q.error || type.error);
    if (type.value && !["person", "production-company", "studio", "network"].includes(type.value)) return sendError(res, 400, "invalid_query", "type must be person, production-company, studio, or network.");
    const params = { limit: limit.value, offset: offset.value, ...(q.value ? { q: q.value } : {}), ...(type.value ? { type: type.value } : {}) };
    const page = discovery.listEntities(params);
    return sendPublicJson(req, res, pageEnvelope(discovery, req, page, params));
  });

  router.get("/entities/:id", (req, res) => {
    if (!validId(req.params.id)) return sendError(res, 400, "invalid_id", "Entity ID is invalid.");
    if (Object.keys(req.query || {}).length) return sendError(res, 400, "invalid_query", "This resource does not accept query parameters.");
    const entity = discovery.getEntity(req.params.id);
    if (!entity) return sendError(res, 404, "not_found", "Entity not found.");
    return sendPublicJson(req, res, { data: entity, meta: { apiVersion: API_VERSION } });
  });

  router.get("/search", (req, res) => {
    const unknownError = parseAllowedQuery(req, new Set(["q", "limit"]));
    if (unknownError) return sendError(res, 400, "invalid_query", unknownError.error);
    const q = parseText(req.query.q, { name: "q", maxLength: 200, required: true });
    const limit = parseInteger(req.query.limit, { name: "limit", min: 1, max: 20, fallback: 8 });
    if (q.error || limit.error) return sendError(res, 400, "invalid_query", q.error || limit.error);
    const result = discovery.search(q.value, { limit: limit.value });
    return sendPublicJson(req, res, {
      data: { shows: result.shows, collections: result.collections, entities: result.entities },
      meta: { apiVersion: API_VERSION, query: result.query, counts: { shows: result.shows.length, collections: result.collections.length, entities: result.entities.length } },
    });
  });

  router.get("/stats", (req, res) => {
    if (Object.keys(req.query || {}).length) return sendError(res, 400, "invalid_query", "The archive statistics resource does not accept query parameters.");
    return sendPublicJson(req, res, { data: discovery.getArchiveOverview(), meta: { apiVersion: API_VERSION } });
  });

  router.use((req, res) => sendError(res, 404, "not_found", "API endpoint not found."));
  return router;
}

module.exports = {
  API_RELEASE,
  API_VERSION,
  CACHE_CONTROL,
  createPublicApiRouter,
  etagFor,
  matchesIfNoneMatch,
  pageEnvelope,
  sendError,
  sendPublicJson,
};

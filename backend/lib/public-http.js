const crypto = require("node:crypto");

const DEFAULT_PUBLIC_CACHE_CONTROL = "public, max-age=60, stale-while-revalidate=300";

function etagFor(value) {
  const digest = crypto.createHash("sha256").update(String(value)).digest("base64url");
  return `"${digest}"`;
}

function matchesIfNoneMatch(header, etag) {
  if (typeof header !== "string") return false;
  const target = etag.replace(/^W\//, "");
  return header.split(",").some((candidate) => {
    const trimmed = candidate.trim();
    return trimmed === "*" || trimmed.replace(/^W\//, "") === target;
  });
}

function sendConditionalBody(req, res, body, {
  contentType = "application/json",
  cacheControl = DEFAULT_PUBLIC_CACHE_CONTROL,
  robots = true,
  cdnCacheControl = cacheControl,
} = {}) {
  const etag = etagFor(body);
  const headers = {
    "Cache-Control": cacheControl,
    "CDN-Cache-Control": cdnCacheControl,
    ETag: etag,
  };
  if (robots) headers["X-Robots-Tag"] = "noindex, nofollow, noarchive";
  res.set(headers);
  if (matchesIfNoneMatch(req.get("If-None-Match"), etag)) return res.status(304).end();
  return res.type(contentType).send(body);
}

function sendConditionalJson(req, res, value, options = {}) {
  return sendConditionalBody(req, res, JSON.stringify(value), {
    ...options,
    contentType: "application/json; charset=utf-8",
  });
}

module.exports = {
  DEFAULT_PUBLIC_CACHE_CONTROL,
  etagFor,
  matchesIfNoneMatch,
  sendConditionalBody,
  sendConditionalJson,
};

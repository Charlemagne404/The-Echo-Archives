function normalizeOrigin(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const parsed = new URL(value.trim());
    return parsed.origin === "null" ? "" : parsed.origin;
  } catch (_error) {
    return "";
  }
}

function getHeader(request, name) {
  if (typeof request?.get === "function") return request.get(name) || "";
  const headers = request?.headers || {};
  return headers[name.toLowerCase()] || "";
}

function getRequestOrigin(request) {
  const protocol = String(request?.protocol || "").trim();
  const host = String(getHeader(request, "host")).trim();
  if (!protocol || !host) return "";
  return normalizeOrigin(`${protocol}://${host}`);
}

function isSameOriginMaintainerRequest(request, { requireBrowserOriginMetadata = false } = {}) {
  const expectedOrigin = getRequestOrigin(request);
  if (!expectedOrigin) return false;

  const fetchSite = String(getHeader(request, "sec-fetch-site")).trim().toLowerCase();
  const rawOrigin = getHeader(request, "origin");
  const origin = normalizeOrigin(rawOrigin);
  const referer = normalizeOrigin(getHeader(request, "referer"));
  const hasBrowserOriginMetadata = Boolean(fetchSite || rawOrigin || getHeader(request, "referer"));

  // Requests without browser-origin metadata remain available to non-browser API clients.
  if (!hasBrowserOriginMetadata) return !requireBrowserOriginMetadata;
  if (fetchSite && fetchSite !== "same-origin") return false;
  if (rawOrigin) return origin === expectedOrigin;
  if (referer) return referer === expectedOrigin;
  return fetchSite === "same-origin";
}

module.exports = {
  isSameOriginMaintainerRequest,
};

const { escapeXml } = require("./public-rss");

const APPLE_HOST_PATTERN = /(?:^|\.)(?:apple\.com|itunes\.apple\.com)$/i;
const HTML_HOST_BLOCKLIST = ["spotify.com", "music.amazon.com", "music.youtube.com"];

function parseHttpUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
    return url;
  } catch (_error) {
    return null;
  }
}

function normalizedUrlIdentity(value) {
  const parsed = parseHttpUrl(value);
  if (!parsed) return "";
  return `${parsed.protocol.toLowerCase()}//${parsed.hostname.toLowerCase()}${parsed.port ? `:${parsed.port}` : ""}${parsed.pathname.replace(/\/+$/, "")}`;
}

function collectUrlValues(value, key = "") {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap((entry) => collectUrlValues(entry, key));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([childKey, childValue]) => {
    if (["url", "href", "website", "apple", "spotify", "rss"].includes(childKey)) return collectUrlValues(childValue, childKey);
    if (typeof childValue === "object") return collectUrlValues(childValue, childKey);
    return [];
  });
}

function classifyRssUrl(show) {
  const rss = show?.listenLinks?.rss;
  if (!rss) return { ok: false, reason: "missing" };
  const parsed = parseHttpUrl(rss);
  if (!parsed) return { ok: false, reason: "invalid" };
  if (APPLE_HOST_PATTERN.test(parsed.hostname)) return { ok: false, reason: "platform-link" };
  if (HTML_HOST_BLOCKLIST.some((host) => parsed.hostname.toLowerCase() === host || parsed.hostname.toLowerCase().endsWith(`.${host}`))) {
    return { ok: false, reason: "platform-link" };
  }

  const knownHtmlLinks = [show?.listenLinks?.website, show?.listenLinks?.apple, show?.listenLinks?.spotify, ...collectUrlValues(show?.officialLinks)]
    .map(normalizedUrlIdentity)
    .filter(Boolean);
  if (knownHtmlLinks.includes(normalizedUrlIdentity(rss))) return { ok: false, reason: "same-as-known-link" };
  parsed.hash = "";
  return { ok: true, url: parsed.href };
}

function formatExportTitle(title, counts) {
  return `${title} — ${counts.included} included; ${counts.excluded} excluded without a usable podcast RSS feed; ${counts.duplicates} duplicate feed URLs omitted`;
}

function buildOpmlDocument({ siteUrl, shows = [], collection = null } = {}) {
  if (typeof siteUrl !== "string") throw new TypeError("OPML generation requires the canonical site URL.");
  const showById = new Map((Array.isArray(shows) ? shows : []).map((show) => [show.id, show]));
  const selected = collection
    ? [...new Set((Array.isArray(collection.showIds) ? collection.showIds : []).filter((id) => typeof id === "string"))]
      .map((id) => showById.get(id))
    : (Array.isArray(shows) ? shows : []).slice();
  const dedupedShows = [];
  const seenShowIds = new Set();
  selected.forEach((show) => {
    if (!show || show.status !== "published" || typeof show.id !== "string" || seenShowIds.has(show.id)) return;
    seenShowIds.add(show.id);
    dedupedShows.push(show);
  });
  if (!collection) dedupedShows.sort((left, right) => String(left.title || left.id).localeCompare(String(right.title || right.id), "en") || left.id.localeCompare(right.id, "en"));

  const counts = { considered: dedupedShows.length, included: 0, excluded: 0, duplicates: 0, missing: 0, invalid: 0, platformLinks: 0, sameAsKnownLink: 0 };
  const seenFeedUrls = new Set();
  const outlineByShow = new Map();
  for (const show of dedupedShows) {
    const eligible = classifyRssUrl(show);
    if (!eligible.ok) {
      counts.excluded += 1;
      if (eligible.reason === "missing") counts.missing += 1;
      else if (eligible.reason === "invalid") counts.invalid += 1;
      else if (eligible.reason === "platform-link") counts.platformLinks += 1;
      else if (eligible.reason === "same-as-known-link") counts.sameAsKnownLink += 1;
      continue;
    }
    const identity = normalizedUrlIdentity(eligible.url);
    if (seenFeedUrls.has(identity)) {
      counts.duplicates += 1;
      continue;
    }
    seenFeedUrls.add(identity);
    counts.included += 1;
    const htmlUrl = parseHttpUrl(show.listenLinks?.website)?.href || "";
    outlineByShow.set(show.id, [
      `      <outline type=\"rss\" text=\"${escapeXml(show.title || show.id)}\" title=\"${escapeXml(show.title || show.id)}\" xmlUrl=\"${escapeXml(eligible.url)}\"${htmlUrl ? ` htmlUrl=\"${escapeXml(htmlUrl)}\"` : ""} />`,
    ].join(""));
  }

  const exportTitle = formatExportTitle(collection?.title || "The Echo Archives — all eligible shows", counts);
  const childOutlines = dedupedShows.map((show) => outlineByShow.get(show.id)).filter(Boolean);
  const body = collection
    ? `    <outline text=\"${escapeXml(collection.title || collection.id)}\" title=\"${escapeXml(collection.title || collection.id)}\" type=\"folder\">\n${childOutlines.join("\n")}\n    </outline>`
    : childOutlines.join("\n");
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    "  <head>",
    `    <title>${escapeXml(exportTitle)}</title>`,
    "    <ownerName>The Echo Archives</ownerName>",
    "    <docs>https://opml.org/spec2.opml</docs>",
    "  </head>",
    "  <body>",
    body,
    "  </body>",
    "</opml>",
  ].join("\n");
  return { xml, counts, title: exportTitle };
}

module.exports = {
  buildOpmlDocument,
  classifyRssUrl,
  normalizedUrlIdentity,
  parseHttpUrl,
};

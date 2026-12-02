const { buildShowPath, buildCollectionPath } = require("./seo");

const DEFAULT_FEED_LIMIT = 50;
const FEED_TYPES = Object.freeze({
  "new-shows": {
    title: "New shows in The Echo Archives",
    description: "Published fiction podcasts and audio dramas recently added to the Echo Archives catalog.",
  },
  "new-reviews": {
    title: "New reviews from The Echo Archives",
    description: "New full editorial reviews published by The Echo Archives.",
  },
  "updated-shows": {
    title: "Updated show records in The Echo Archives",
    description: "Published show records with recent authored metadata updates in the Echo Archives.",
  },
  collections: {
    title: "Updated collections in The Echo Archives",
    description: "Curated listening paths updated in The Echo Archives.",
  },
});

function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function parseAuthoredDate(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:?\d{2}))?$/.test(text)) return null;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00.000Z` : text);
  if (!Number.isFinite(date.getTime())) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text) && date.toISOString().slice(0, 10) !== text) return null;
  return date;
}

function datedRecords(records, dateField, limit) {
  const byId = new Map();
  (Array.isArray(records) ? records : []).forEach((record) => {
    if (!record || typeof record.id !== "string" || byId.has(record.id)) return;
    const date = parseAuthoredDate(record[dateField]);
    if (date) byId.set(record.id, { record, date });
  });
  return [...byId.values()]
    .sort((left, right) => right.date - left.date || String(left.record.id).localeCompare(String(right.record.id), "en"))
    .slice(0, limit);
}

function canonicalShowUrl(siteUrl, show) {
  const href = typeof show.href === "string" && show.href.startsWith("/shows/") ? show.href : buildShowPath(show.id);
  return new URL(href, `${new URL(siteUrl).origin}/`).href;
}

function canonicalCollectionUrl(siteUrl, collection) {
  return new URL(buildCollectionPath(collection.id), `${new URL(siteUrl).origin}/`).href;
}

function tagGuid(siteUrl, kind, id, date) {
  const host = new URL(siteUrl).hostname;
  const year = date ? String(date).slice(0, 4) : "2000";
  return `tag:${host},${year}:${kind}/${id}`;
}

function buildRssFeed({ feed, siteUrl, shows = [], collections = [], limit = DEFAULT_FEED_LIMIT } = {}) {
  const definition = FEED_TYPES[feed];
  if (!definition || typeof siteUrl !== "string") throw new TypeError("RSS generation requires a supported feed name and site URL.");
  const boundedLimit = Math.min(100, Math.max(1, Number(limit) || DEFAULT_FEED_LIMIT));
  const siteOrigin = new URL(siteUrl).origin;
  const publicShows = (Array.isArray(shows) ? shows : []).filter((show) => show?.status === "published");
  const feedUrl = `${siteOrigin}/feeds/${feed}.xml`;
  const items = [];

  if (feed === "new-shows") {
    for (const { record: show, date } of datedRecords(publicShows, "createdAt", boundedLimit)) {
      const link = canonicalShowUrl(siteUrl, show);
      const genres = Array.isArray(show.genres) ? show.genres.filter(Boolean).slice(0, 3) : [];
      items.push({
        title: `Added to the archive: ${show.title || show.id}`,
        link,
        guid: tagGuid(siteUrl, "shows", show.id, show.createdAt),
        date,
        description: genres.length
          ? `This published show was added to the Echo Archives catalog. Catalog genres: ${genres.join(", ")}.`
          : "This published show was added to the Echo Archives catalog.",
      });
    }
  } else if (feed === "new-reviews") {
    const reviewShows = publicShows
      .filter((show) => show?.status === "published" && show.reviewStatus === "full-review");
    for (const { record: show, date } of datedRecords(reviewShows, "reviewPublishedAt", boundedLimit)) {
      items.push({
        title: `Full review: ${show.title || show.id}`,
        link: canonicalShowUrl(siteUrl, show),
        guid: tagGuid(siteUrl, "reviews", show.id, show.reviewPublishedAt),
        date,
        description: String(show.archiveTake || "A new full editorial review is available on the show page.").trim(),
      });
    }
  } else if (feed === "updated-shows") {
    for (const { record: show, date } of datedRecords(publicShows, "updatedAt", boundedLimit)) {
      items.push({
        title: `Show record updated: ${show.title || show.id}`,
        link: canonicalShowUrl(siteUrl, show),
        guid: tagGuid(siteUrl, "show-updates", `${show.id}/${show.updatedAt}`, show.updatedAt),
        date,
        description: `The public Echo Archives record for this show was updated on ${show.updatedAt}.`,
      });
    }
  } else if (feed === "collections") {
    for (const { record: collection, date } of datedRecords((Array.isArray(collections) ? collections : []).filter(Boolean), "updatedAt", boundedLimit)) {
      items.push({
        title: `Collection updated: ${collection.title || collection.id}`,
        link: canonicalCollectionUrl(siteUrl, collection),
        guid: tagGuid(siteUrl, "collections", collection.id, collection.updatedAt),
        date,
        description: String(collection.description || "A curated listening path in The Echo Archives.").trim(),
      });
    }
  }

  const xmlItems = items.map((item) => [
    "    <item>",
    `      <title>${escapeXml(item.title)}</title>`,
    `      <link>${escapeXml(item.link)}</link>`,
    `      <guid isPermaLink=\"false\">${escapeXml(item.guid)}</guid>`,
    ...(item.date ? [`      <pubDate>${escapeXml(item.date.toUTCString())}</pubDate>`] : []),
    `      <description>${escapeXml(item.description)}</description>`,
    "    </item>",
  ].join("\n"));

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(definition.title)}</title>`,
    `    <link>${escapeXml(siteOrigin)}</link>`,
    `    <description>${escapeXml(definition.description)}</description>`,
    "    <language>en</language>",
    "    <generator>The Echo Archives</generator>",
    `    <atom:link href=\"${escapeXml(feedUrl)}\" rel=\"self\" type=\"application/rss+xml\" />`,
    ...xmlItems,
    "  </channel>",
    "</rss>",
  ].join("\n");
}

module.exports = {
  DEFAULT_FEED_LIMIT,
  FEED_TYPES,
  buildRssFeed,
  canonicalCollectionUrl,
  canonicalShowUrl,
  escapeXml,
  parseAuthoredDate,
};

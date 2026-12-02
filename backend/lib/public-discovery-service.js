const archiveSearch = require("../../shared/archive-search");
const { buildCollectionPath, buildShowPath } = require("./seo");

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
const MAX_OFFSET = 10000;

function normalizedText(value) {
  return String(value || "").normalize("NFKC").trim().toLocaleLowerCase("en");
}

function matchesField(values, requested) {
  if (!requested) return true;
  const wanted = normalizedText(requested);
  const candidates = Array.isArray(values) ? values : values == null ? [] : [values];
  return candidates.some((candidate) => normalizedText(candidate) === wanted);
}

function validId(value) {
  return typeof value === "string" && value.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(value);
}

function createPublicDiscoveryService({
  siteUrl,
  getShows,
  getPublicShows,
  getCollections,
  getEntities,
  getEntityGraph,
  getArchiveStats,
  getSimilarityIndex,
} = {}) {
  const requiredGetters = [getShows, getPublicShows, getCollections, getEntities, getEntityGraph, getArchiveStats, getSimilarityIndex];
  if (typeof siteUrl !== "string" || requiredGetters.some((getter) => typeof getter !== "function")) {
    throw new TypeError("Public discovery requires a site URL and public catalog getters.");
  }

  const siteOrigin = new URL(siteUrl).origin;
  const absoluteUrl = (pathname) => new URL(pathname, `${siteOrigin}/`).href;

  function getRawShowById(id) {
    if (!validId(id)) return null;
    const target = id.toLowerCase();
    return getShows().find((show) => show?.status === "published" && String(show.id || "").toLowerCase() === target) || null;
  }

  function toPublicShow(show) {
    if (!show || typeof show.id !== "string") return null;
    const wire = getPublicShows().find((record) => String(record.id || "").toLowerCase() === show.id.toLowerCase());
    if (!wire) return null;
    const href = typeof wire.href === "string" && wire.href.startsWith("/shows/") ? wire.href : buildShowPath(wire.id);
    return { ...wire, canonicalUrl: absoluteUrl(href) };
  }

  function toPublicCollection(collection) {
    if (!collection || typeof collection.id !== "string") return null;
    const href = buildCollectionPath(collection.id);
    return { ...collection, canonicalUrl: absoluteUrl(href) };
  }

  function graphEntityFor(id) {
    return (getEntityGraph()?.entities || []).find((entity) => entity.id === id) || null;
  }

  function toPublicEntity(entity) {
    if (!entity || typeof entity.id !== "string") return null;
    const graphEntity = graphEntityFor(entity.id);
    return {
      ...entity,
      ...(graphEntity ? { showIds: graphEntity.showIds, showCount: graphEntity.showCount } : {}),
      canonicalUrl: absoluteUrl(`/creators/${encodeURIComponent(entity.id)}`),
    };
  }

  function paginate(records, { limit = DEFAULT_PAGE_SIZE, offset = 0 } = {}) {
    const boundedLimit = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(limit) || DEFAULT_PAGE_SIZE));
    const boundedOffset = Math.min(MAX_OFFSET, Math.max(0, Number(offset) || 0));
    const items = records.slice(boundedOffset, boundedOffset + boundedLimit);
    return {
      items,
      total: records.length,
      limit: boundedLimit,
      offset: boundedOffset,
      hasMore: boundedOffset + items.length < records.length,
    };
  }

  function listShows(filters = {}) {
    const rawShows = getShows().filter((show) => show?.status === "published");
    let rows;
    if (filters.q) {
      const ranked = archiveSearch.scoreCatalog(rawShows, filters.q, {
        similarityIndex: getSimilarityIndex(),
        includeComputedSimilarityFallback: true,
      });
      rows = ranked.map((record) => ({ show: record, match: { score: record.score, reasons: record.reasons || [] } }));
    } else {
      rows = rawShows.map((show) => ({ show, match: null }));
      rows.sort((left, right) => left.show.id.localeCompare(right.show.id, "en"));
    }

    const filtered = rows.filter(({ show }) => (
      matchesField(show.genres, filters.genre)
      && matchesField(show.tones, filters.tone)
      && matchesField(show.formats, filters.format)
      && matchesField(show.tags, filters.tag)
      && matchesField(show.releaseStatus, filters.releaseStatus)
      && matchesField(show.completionStatus, filters.completionStatus)
      && matchesField(show.reviewStatus, filters.reviewStatus)
      && matchesField(show.entityLinks?.map((link) => link.entityId), filters.entityId)
    ));

    const page = paginate(filtered, filters);
    return {
      ...page,
      items: page.items.map(({ show, match }) => ({
        show: toPublicShow(show),
        ...(match ? { match } : {}),
      })).filter((entry) => entry.show),
    };
  }

  function getShow(id) {
    return toPublicShow(getRawShowById(id));
  }

  function getShowsByIds(ids = []) {
    const requested = new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string").map((id) => id.toLowerCase()));
    return getShows()
      .filter((show) => show?.status === "published")
      .filter((show) => requested.has(String(show.id || "").toLowerCase()))
      .map(toPublicShow)
      .filter(Boolean);
  }

  function getSimilarShows(id, options = {}) {
    const limit = typeof options === "number" ? options : Number(options?.limit) || 8;
    const source = getRawShowById(id);
    if (!source) return null;
    const similarity = getSimilarityIndex();
    if (!similarity || typeof similarity.getRecommendationCoverage !== "function") return [];
    const coverage = similarity.getRecommendationCoverage(source.id);
    if (!coverage) return [];
    const seen = new Set([source.id]);
    const matches = [];

    for (const entry of coverage.authored || []) {
      if (!entry?.show || seen.has(entry.show.id)) continue;
      seen.add(entry.show.id);
      matches.push({
        show: toPublicShow(entry.show),
        recommendation: {
          source: "curated",
          reason: entry.reason,
          direction: entry.direction,
        },
      });
    }
    for (const entry of coverage.computed || []) {
      if (!entry?.show || seen.has(entry.show.id)) continue;
      seen.add(entry.show.id);
      matches.push({
        show: toPublicShow(entry.show),
        recommendation: {
          source: "catalog-match",
          reason: entry.explanation,
          confidence: entry.confidence,
        },
      });
    }
    return matches.filter((entry) => entry.show).slice(0, Math.min(20, Math.max(1, Number(limit) || 8)));
  }

  function listCollections(filters = {}) {
    let records = getCollections().map(toPublicCollection).filter(Boolean);
    if (filters.q) {
      const query = normalizedText(filters.q);
      records = records.filter((collection) => normalizedText([
        collection.title,
        collection.description,
        collection.label,
        ...(collection.intentTags || []),
      ].join(" ")).includes(query));
    }
    if (filters.kind) records = records.filter((collection) => normalizedText(collection.kind) === normalizedText(filters.kind));
    records.sort((left, right) => left.id.localeCompare(right.id, "en"));
    return paginate(records, filters);
  }

  function getCollection(id) {
    if (!validId(id)) return null;
    const target = id.toLowerCase();
    const collection = getCollections().find((record) => String(record.id || "").toLowerCase() === target);
    return toPublicCollection(collection);
  }

  function listEntities(filters = {}) {
    let records = getEntities().filter((entity) => entity?.publication === "public").map(toPublicEntity).filter(Boolean);
    if (filters.type) records = records.filter((entity) => normalizedText(entity.type) === normalizedText(filters.type));
    if (filters.q) {
      const query = normalizedText(filters.q);
      records = records.filter((entity) => normalizedText([entity.name, ...(entity.aliases || []), entity.type].join(" ")).includes(query));
    }
    records.sort((left, right) => left.name.localeCompare(right.name, "en") || left.id.localeCompare(right.id, "en"));
    return paginate(records, filters);
  }

  function getEntity(id) {
    if (!validId(id)) return null;
    const target = id.toLowerCase();
    const entity = getEntities().find((record) => record?.publication === "public" && String(record.id || "").toLowerCase() === target);
    return toPublicEntity(entity);
  }

  function search(query, { limit = 8 } = {}) {
    const q = String(query || "").trim();
    if (!q) return { query: "", shows: [], collections: [], entities: [] };
    const cappedLimit = Math.min(20, Math.max(1, Number(limit) || 8));
    const rawShows = getShows().filter((show) => show?.status === "published");
    const showMatches = archiveSearch.scoreCatalog(rawShows, q, {
      similarityIndex: getSimilarityIndex(),
      includeComputedSimilarityFallback: true,
    }).slice(0, cappedLimit);
    const shows = showMatches.map((show) => ({
      show: toPublicShow(show),
      match: { score: show.score, reasons: show.reasons || [] },
    })).filter((entry) => entry.show);
    const collections = listCollections({ q, limit: cappedLimit, offset: 0 }).items;
    const entities = listEntities({ q, limit: cappedLimit, offset: 0 }).items;
    return { query: q, shows, collections, entities };
  }

  function getArchiveOverview() {
    const shows = getShows().filter((show) => show?.status === "published");
    const collections = getCollections();
    const entities = getEntities().filter((entity) => entity?.publication === "public");
    const graph = getEntityGraph() || {};
    return {
      catalogue: {
        publishedShows: shows.length,
        collections: collections.length,
        publicEntities: entities.length,
        fullReviews: shows.filter((show) => show.reviewStatus === "full-review").length,
        creatorVerifiedShows: shows.filter((show) => show.verification?.status === "creator-verified").length,
        showsWithRss: shows.filter((show) => Boolean(show.listenLinks?.rss)).length,
        latestUpdatedAt: [...shows.map((show) => show.updatedAt), ...collections.map((collection) => collection.updatedAt)]
          .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(String(date || "")))
          .sort()
          .at(-1) || "",
      },
      relationships: {
        typedCreditEdges: Array.isArray(graph.edges) ? graph.edges.length : 0,
        derivedSharedShowConnections: Array.isArray(graph.entityConnections) ? graph.entityConnections.length : 0,
      },
      archiveStatistics: getArchiveStats(),
      knownGaps: {
        showsWithoutReleaseStatus: shows.filter((show) => !show.releaseStatus).length,
        showsWithoutCompletionStatus: shows.filter((show) => !show.completionStatus).length,
      },
    };
  }

  function getRecentShows({ limit = 8 } = {}) {
    return getShows()
      .filter((show) => show?.status === "published" && /^\d{4}-\d{2}-\d{2}$/.test(String(show.createdAt || "")))
      .slice()
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id, "en"))
      .slice(0, Math.min(20, Math.max(1, Number(limit) || 8)))
      .map(toPublicShow)
      .filter(Boolean);
  }

  return {
    absoluteUrl,
    getArchiveOverview,
    getCollection,
    getEntity,
    getRecentShows,
    getShow,
    getShowsByIds,
    getSimilarShows,
    listCollections,
    listEntities,
    listShows,
    search,
  };
}

module.exports = {
  DEFAULT_PAGE_SIZE,
  MAX_OFFSET,
  MAX_PAGE_SIZE,
  createPublicDiscoveryService,
  validId,
};

import {
  ARCHIVE_STATS_URL,
  SHOWS_DATA_URL,
  COLLECTIONS_DATA_URL,
  SEARCH_INDEX_URL,
  RUNTIME_EVIDENCE_URL,
  archiveSearch,
  archiveRecord,
  dataCache,
  PREFERRED_QUICK_FILTERS,
} from "./constants.js";
import {
  formatCompactDate,
  formatDate,
  normalizeTag,
  setTextContent,
  toDisplayTag,
  toLabel,
} from "./utils.js";

const {
  normalizeCollectionRecord,
  normalizeReviewParagraphs,
  normalizeShowRecord: normalizeArchiveShowRecord,
} = archiveRecord;

let popularityScorePromise = null;

export function loadPopularityScores() {
  if (popularityScorePromise) return popularityScorePromise;
  const request = fetchJson("/api/popularity/scores", { credentials: "same-origin", timeoutMs: 4_000 })
    .then((payload) => {
      if (!payload?.scores || typeof payload.scores !== "object" || Array.isArray(payload.scores)) {
        throw new Error("Popularity scores were not returned as a show map.");
      }
      return Object.fromEntries(
        Object.entries(payload.scores)
          .filter(([showId, score]) => /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(showId) && typeof score === "number" && Number.isFinite(score))
          .map(([showId, score]) => [showId, score]),
      );
    })
    .finally(() => {
      if (popularityScorePromise === request) popularityScorePromise = null;
    });
  popularityScorePromise = request;
  return request;
}

export async function fetchJson(url, options = {}) {
  const { headers: headerOverrides = {}, timeoutMs = 12_000, ...requestOptions } = options || {};
  const timeoutController = new AbortController();
  const timeoutId = window.setTimeout(() => timeoutController.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(url, {
      ...requestOptions,
      signal: timeoutController.signal,
      headers: {
        Accept: "application/json",
        ...headerOverrides,
      },
    });
    if (!response.ok) {
      throw new Error(`Request for ${url} failed with ${response.status}`);
    }
    return await response.json();
  } catch (error) {
    if (error?.name === "AbortError" || timeoutController.signal.aborted) {
      throw new Error(`Request for ${url} timed out.`, { cause: error });
    }
    if (response?.ok) throw new Error(`Request for ${url} did not return valid JSON.`, { cause: error });
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

function assertJsonArray(value, url, label) {
  if (!Array.isArray(value)) {
    throw new Error(`${label} from ${url} must be a JSON array.`);
  }

  return value;
}

function loadCachedData(cacheKey, promiseKey, loader) {
  if (dataCache[cacheKey]) {
    return Promise.resolve(dataCache[cacheKey]);
  }

  if (!dataCache[promiseKey]) {
    const request = loader()
      .then((value) => {
        dataCache[cacheKey] = value;
        return value;
      })
      .finally(() => {
        if (dataCache[promiseKey] === request) {
          dataCache[promiseKey] = null;
        }
      });
    dataCache[promiseKey] = request;
  }

  return dataCache[promiseKey];
}

export async function loadShows() {
  return loadCachedData("shows", "showsPromise", async () => {
    const records = assertJsonArray(
      await fetchJson(SHOWS_DATA_URL, { credentials: "omit" }),
      SHOWS_DATA_URL,
      "Show data",
    );
    return archiveSearch.hydrateCatalogSearch(records.map((record) => normalizeShowRecord(record)));
  });
}

export async function loadArchiveStats() {
  return loadCachedData("archiveStats", "archiveStatsPromise", () => fetchJson(ARCHIVE_STATS_URL, { credentials: "omit" }));
}

export async function loadSearchIndex() {
  return loadCachedData("searchIndex", "searchIndexPromise", async () => {
    const workerResult = await loadSearchIndexWithWorker();
    if (workerResult) return workerResult;

    const records = assertJsonArray(await fetchJson(SEARCH_INDEX_URL, { credentials: "omit" }), SEARCH_INDEX_URL, "Search index data");
    return archiveSearch.hydrateCatalogSearch(records.map((record) => normalizeShowRecord(record)));
  });
}

function loadSearchIndexWithWorker() {
  if (typeof Worker !== "function") return null;

  let worker;
  try {
    const workerUrl = new URL("./search-index-worker.js", import.meta.url);
    const appVersion = String(document.body?.dataset.libraryVersion || "").trim();
    if (appVersion) workerUrl.searchParams.set("v", appVersion);
    worker = new Worker(workerUrl, { type: "module" });
  } catch (_error) {
    return null;
  }

  return new Promise((resolve, reject) => {
    const timeoutId = window.setTimeout(() => finishWithFallback(), 15_000);
    let settled = false;

    function finish() {
      if (settled) return false;
      settled = true;
      window.clearTimeout(timeoutId);
      worker.terminate();
      return true;
    }

    function finishWithFallback() {
      if (!finish()) return;
      loadSearchIndexOnMainThread().then(resolve, reject);
    }

    worker.addEventListener("message", (event) => {
      if (!finish()) return;
      if (event.data?.ok && Array.isArray(event.data.records)) resolve(event.data.records);
      else loadSearchIndexOnMainThread().then(resolve, reject);
    }, { once: true });
    worker.addEventListener("error", finishWithFallback, { once: true });
    worker.addEventListener("messageerror", finishWithFallback, { once: true });
    try {
      worker.postMessage({ url: SEARCH_INDEX_URL });
    } catch (_error) {
      finishWithFallback();
    }
  });
}

function loadSearchIndexOnMainThread() {
  return fetchJson(SEARCH_INDEX_URL, { credentials: "omit" }).then((payload) => {
    const records = assertJsonArray(payload, SEARCH_INDEX_URL, "Search index data");
    return archiveSearch.hydrateCatalogSearch(records.map((record) => normalizeShowRecord(record)));
  });
}

export async function loadRuntimeEvidence() {
  return loadCachedData("runtimeEvidence", "runtimeEvidencePromise", async () => {
    const records = assertJsonArray(
      await fetchJson(RUNTIME_EVIDENCE_URL, { credentials: "omit" }),
      RUNTIME_EVIDENCE_URL,
      "Runtime evidence data",
    );
    return records.filter((record) => typeof record?.id === "string");
  });
}

export async function loadCollections() {
  return loadCachedData("collections", "collectionsPromise", async () => {
    const records = assertJsonArray(
      await fetchJson(COLLECTIONS_DATA_URL, { credentials: "omit" }),
      COLLECTIONS_DATA_URL,
      "Collection data",
    );
    return records.map((record) => normalizeCollectionRecord(record));
  });
}

export function getPublishedShows(shows) {
  return (Array.isArray(shows) ? shows : []).filter((show) => show.status === "published");
}

export { normalizeReviewParagraphs };

export function buildCollectionMap(collections) {
  return new Map((Array.isArray(collections) ? collections : []).map((collection) => [collection.id, collection]));
}

export function getCollectionShows(collection, showMap) {
  if (!collection || !showMap || typeof showMap.get !== "function") {
    return [];
  }

  return (Array.isArray(collection.showIds) ? collection.showIds : [])
    .map((showId) => showMap.get(showId))
    .filter((show) => show && show.status === "published");
}

export function normalizeShowRecord(record) {
  const normalized = normalizeArchiveShowRecord(record);

  return {
    ...normalized,
    genreTokens: normalized.genres.map((genre) => normalizeTag(genre)),
    tagTokens: normalized.tags.map((tag) => normalizeTag(tag)),
    bestForTokens: normalized.bestFor.map((tag) => normalizeTag(tag)),
  };
}

export function buildShowMap(shows) {
  return new Map((Array.isArray(shows) ? shows : []).map((show) => [show.id, show]));
}

export function getArchiveStats(shows, collections) {
  const publishedShows = getPublishedShows(shows);
  const fullReviewCount = publishedShows.filter((show) => show.reviewStatus === "full-review").length;
  const updatedAtValues = [
    ...publishedShows.map((show) => show.updatedAt),
    ...(Array.isArray(collections) ? collections.map((collection) => collection.updatedAt) : []),
  ]
    .filter(Boolean)
    .sort((left, right) => {
      const leftTimestamp = Date.parse(String(left || ""));
      const rightTimestamp = Date.parse(String(right || ""));
      return (
        (Number.isFinite(leftTimestamp) ? leftTimestamp : Number.NEGATIVE_INFINITY) -
        (Number.isFinite(rightTimestamp) ? rightTimestamp : Number.NEGATIVE_INFINITY)
      );
    });
  const latestUpdatedAt = updatedAtValues[updatedAtValues.length - 1];

  return {
    showCount: publishedShows.length,
    fullReviewCount,
    collectionCount: Array.isArray(collections) ? collections.length : 0,
    latestUpdatedAt: latestUpdatedAt || "",
  };
}

export function applyArchiveStats(prefix, stats, { preserveCollectionMetadata = false } = {}) {
  setTextContent(`${prefix}ShowCount`, String(stats.showCount));
  setTextContent(`${prefix}ReviewCount`, String(stats.fullReviewCount));
  if (!preserveCollectionMetadata) {
    setTextContent(`${prefix}CollectionCount`, String(stats.collectionCount));
  }
  const formattedDate = stats.latestUpdatedAt
    ? prefix === "home"
      ? formatCompactDate(stats.latestUpdatedAt)
      : formatDate(stats.latestUpdatedAt)
    : "Unknown";
  if (!preserveCollectionMetadata) {
    setTextContent(`${prefix}LastUpdated`, formattedDate);
  }
}

export function getVisibleFilterTags(shows) {
  const counts = new Map();
  const minimumFilterCount = 2;

  (Array.isArray(shows) ? shows : []).forEach((show) => {
    (Array.isArray(show.tags) ? show.tags : []).forEach((tag) => {
      const normalized = normalizeTag(tag);
      if (!normalized) {
        return;
      }

      const current = counts.get(normalized) || {
        id: normalized,
        label: toDisplayTag(tag),
        count: 0,
      };
      current.count += 1;
      counts.set(normalized, current);
    });
  });

  return Array.from(counts.values())
    .filter((entry) => entry.count >= minimumFilterCount)
    .sort((left, right) => {
    if (right.count !== left.count) {
      return right.count - left.count;
    }

    return left.label.localeCompare(right.label);
    });
}

export function getQuickFilters(filterTags) {
  const tagsById = new Map(filterTags.map((tag) => [tag.id, tag]));
  return PREFERRED_QUICK_FILTERS.filter((id) => tagsById.has(id)).map((id) => tagsById.get(id));
}

const FILTER_MENU_BUCKETS = [
  {
    id: "storyType",
    label: "Story type",
    description: "Genre and format",
    groupIds: ["genres", "formats"],
  },
  {
    id: "tone",
    label: "Tone",
    description: "Mood and atmosphere",
    groupIds: ["tones"],
  },
  {
    id: "listeningContext",
    label: "Listening context",
    description: "Best for, commitment, and use case",
    groupIds: ["bestFor"],
  },
  {
    id: "archiveStatus",
    label: "Archive status",
    description: "Completion status and archive coverage",
    groupIds: ["completionStatus", "reviewStatus"],
  },
  {
    id: "findTags",
    label: "Find tags",
    description: "Search the long-tail archive tags",
    groupIds: ["tags"],
    searchable: true,
  },
];

function createCountedOptions(shows, selector, formatter = toDisplayTag) {
  const counts = new Map();

  (Array.isArray(shows) ? shows : []).forEach((show) => {
    const values = Array.isArray(selector(show)) ? selector(show) : [];
    values.forEach((value) => {
      const normalized = String(value || "").trim();
      if (!normalized) {
        return;
      }

      const current = counts.get(normalized) || {
        id: normalized,
        label: formatter(normalized),
        count: 0,
      };
      current.count += 1;
      counts.set(normalized, current);
    });
  });

  return Array.from(counts.values()).sort((left, right) => {
    if (right.count !== left.count) {
      return right.count - left.count;
    }

    return left.label.localeCompare(right.label);
  });
}

export function getStructuredFilterGroups(shows) {
  return [
    { id: "genres", label: "Genre", options: createCountedOptions(shows, (show) => show.genres, toDisplayTag) },
    { id: "tones", label: "Tone", options: createCountedOptions(shows, (show) => show.tones, toDisplayTag) },
    { id: "formats", label: "Format", options: createCountedOptions(shows, (show) => show.formats, toDisplayTag) },
    { id: "reviewStatus", label: "Coverage", options: createCountedOptions(shows, (show) => [show.reviewStatus], toLabel) },
    {
      id: "completionStatus",
      label: "Completion",
      options: createCountedOptions(shows, (show) => [show.completionStatus], toDisplayTag),
    },
    { id: "bestFor", label: "Best for", options: createCountedOptions(shows, (show) => show.bestFor, toDisplayTag) },
    { id: "tags", label: "Tags", options: getVisibleFilterTags(shows) },
  ].filter((group) => group.options.length > 0);
}

export function getFilterMenuBuckets(structuredFilterGroups) {
  const groupsById = new Map(structuredFilterGroups.map((group) => [group.id, group]));

  return FILTER_MENU_BUCKETS.map((bucket) => {
    const groups = bucket.groupIds.map((groupId) => groupsById.get(groupId)).filter(Boolean);
    if (groups.length === 0) {
      return null;
    }

    return {
      ...bucket,
      groups,
      optionCount: groups.reduce((count, group) => count + group.options.length, 0),
    };
  }).filter(Boolean);
}

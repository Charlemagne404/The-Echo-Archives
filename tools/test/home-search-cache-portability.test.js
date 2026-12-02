const test = require("node:test");
const assert = require("node:assert/strict");
const archiveSearch = require("../../shared/archive-search.js");
const archiveSimilarity = require("../../shared/archive-similarity.js");
const shows = require("../../data/search-index.json");
require("../../shared/archive-entities.js");
require("../../shared/discovery/query.js");
require("../../shared/discovery/runtime.js");
require("../../shared/discovery/url-state.js");
require("../../shared/discovery/index.js");

test("home search cache imports in Node without browser globals", async () => {
  assert.equal(typeof globalThis.document, "undefined");
  const searchCache = await import("../../shared/app/pages/home/search-cache.js");
  assert.equal(typeof searchCache.createHomeSearchPerformanceCache, "function");
});

test("home search shares one similarity index and refreshes public results when runtime evidence arrives", async () => {
  const { createHomeSearchPerformanceCache } = await import("../../shared/app/pages/home/search-cache.js");
  const originalCreateSimilarityIndex = archiveSimilarity.createSimilarityIndex;
  const indexInputs = [];
  const indexes = [];
  archiveSimilarity.createSimilarityIndex = (options) => {
    indexInputs.push(options.shows);
    const index = originalCreateSimilarityIndex(options);
    indexes.push(index);
    return index;
  };
  let resolveRuntimeEvidence;
  const runtimeEvidencePromise = new Promise((resolve) => {
    resolveRuntimeEvidence = resolve;
  });
  const adapterSimilarityIndexes = [];
  const discoveryAdapter = {
    getIntent: () => null,
    getSearch: () => null,
    setRuntimeEvidence() {},
    setSimilarityIndex(index) {
      adapterSimilarityIndexes.push(index);
    },
  };

  try {
    const cache = createHomeSearchPerformanceCache({
      shows,
      archiveSearch,
      collections: require("../../data/collections.json"),
      runtimeEvidencePromise,
      discoveryAdapter,
    });
    assert.equal(indexInputs.length, 1, "the initial public and personal paths share one index");
    const before = indexes[0].compare("midnight-burger", "desert-skies");
    assert.equal(before.dimensions.find((dimension) => dimension.id === "episodeLength").available, false);

    resolveRuntimeEvidence([
      { id: "midnight-burger", length: { avgEpisodeMinutes: 44, episodes: 12 } },
      { id: "desert-skies", length: { avgEpisodeMinutes: 46, episodes: 10 } },
    ]);
    await runtimeEvidencePromise;

    assert.equal(indexInputs.length, 2, "runtime projection causes one evidence-complete rebuild");
    assert.ok(indexInputs[1].some((show) => show.id === "midnight-burger" && show.length?.avgEpisodeMinutes), "the rebuilt index includes the seed's observed episode length");
    assert.ok(indexInputs[1].some((show) => show.id === "desert-skies" && show.length?.avgEpisodeMinutes), "the rebuilt index includes the comparison show's observed episode length");
    assert.equal(indexes[1].compare("midnight-burger", "desert-skies").dimensions.find((dimension) => dimension.id === "episodeLength").available, true);
    assert.equal(adapterSimilarityIndexes.length, 1, "the public discovery adapter receives the evidence-complete index");
    assert.equal(adapterSimilarityIndexes[0], indexes[1]);
  } finally {
    archiveSimilarity.createSimilarityIndex = originalCreateSimilarityIndex;
  }
});

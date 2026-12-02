(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.EchoArchiveTrustBar = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function getArchiveTrustStats(shows = [], collections = []) {
    const publishedShows = (Array.isArray(shows) ? shows : []).filter((show) => show?.status === "published");
    return {
      showCount: publishedShows.length,
      fullReviewCount: publishedShows.filter((show) => show.reviewStatus === "full-review").length,
      collectionCount: Array.isArray(collections) ? collections.length : 0,
      metadataCheckedCount: publishedShows.filter((show) => Boolean(
        show.verification?.status || show.verification?.verifiedAt || show.metadata?.objectiveVerifiedAt,
      )).length,
    };
  }

  function renderArchiveTrustItems(stats = {}, { idPrefix = "" } = {}) {
    const items = [
      ["showCount", "shows indexed", "ShowCount"],
      ["fullReviewCount", "full reviews", "ReviewCount"],
      ["collectionCount", "collections", "CollectionCount"],
      ["metadataCheckedCount", "source-checked", "MetadataCheckedCount"],
    ];
    return items.map(([key, label, suffix]) => `<p class="archive-trust-item"><strong${idPrefix ? ` id="${idPrefix}${suffix}"` : ""}>${Number(stats[key]) || 0}</strong> <span>${label}</span></p>`).join("");
  }

  function renderArchiveTrustBar(stats = {}) {
    return `<section class="archive-trust-grid" aria-label="Archive snapshot">${renderArchiveTrustItems(stats)}</section>`;
  }

  return { getArchiveTrustStats, renderArchiveTrustBar, renderArchiveTrustItems };
});

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.EchoArchiveTrustBar = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function getArchiveTrustStats(shows = [], collections = []) {
    const publishedShows = (Array.isArray(shows) ? shows : []).filter((show) => show?.status === "published");
    const latestUpdatedAt = [
      ...publishedShows.map((show) => show.updatedAt),
      ...(Array.isArray(collections) ? collections.map((collection) => collection?.updatedAt) : []),
    ].filter(Boolean).sort().at(-1) || "";
    return {
      showCount: publishedShows.length,
      fullReviewCount: publishedShows.filter((show) => show.reviewStatus === "full-review").length,
      collectionCount: Array.isArray(collections) ? collections.length : 0,
      metadataCheckedCount: publishedShows.filter((show) => Boolean(
        show.verification?.status || show.verification?.verifiedAt || show.metadata?.objectiveVerifiedAt,
      )).length,
      latestUpdatedAt,
    };
  }

  function formatCompactDate(value) {
    const text = String(value || "").trim();
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text);
    const date = text ? new Date(dateOnly ? `${text}T00:00:00Z` : text) : null;
    if (!date || Number.isNaN(date.getTime())) return text ? "Needs review" : "Not listed";
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(date);
  }

  function renderArchiveTrustItems(stats = {}, { idPrefix = "" } = {}) {
    const items = [
      ["showCount", "shows indexed", "ShowCount"],
      ["fullReviewCount", "full reviews", "ReviewCount"],
      ["collectionCount", "collections", "CollectionCount"],
      ["metadataCheckedCount", "source-checked", "MetadataCheckedCount"],
    ];
    const markup = items.map(([key, label, suffix]) => `<p class="archive-trust-item"><strong${idPrefix ? ` id="${idPrefix}${suffix}"` : ""}>${Number(stats[key]) || 0}</strong> <span>${label}</span></p>`);
    if (stats.latestUpdatedAt) {
      markup.push(`<p class="archive-trust-item"><span>Latest catalogue update</span> <strong${idPrefix ? ` id="${idPrefix}LastUpdated"` : ""}>${formatCompactDate(stats.latestUpdatedAt)}</strong></p>`);
    }
    return markup.join("");
  }

  function renderArchiveTrustBar(stats = {}) {
    return `<section class="archive-trust-grid" aria-label="Archive snapshot">${renderArchiveTrustItems(stats)}</section>`;
  }

  return { getArchiveTrustStats, renderArchiveTrustBar, renderArchiveTrustItems };
});

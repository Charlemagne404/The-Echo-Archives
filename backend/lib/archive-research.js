function listValues(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim()) : [];
}

function buildDistribution(records, field, limit = 12) {
  const counts = new Map();
  (Array.isArray(records) ? records : []).forEach((record) => {
    listValues(record?.[field]).forEach((value) => counts.set(value, (counts.get(value) || 0) + 1));
  });
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, "en"))
    .slice(0, limit);
}

function buildScalarDistribution(records, field, limit = 12) {
  const counts = new Map();
  (Array.isArray(records) ? records : []).forEach((record) => {
    const value = typeof record?.[field] === "string" ? record[field].trim() : "";
    if (value) counts.set(value, (counts.get(value) || 0) + 1);
  });
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, "en"))
    .slice(0, limit);
}

function buildArchiveResearchSnapshot({ shows = [], collections = [], entities = [], entityGraph = {} } = {}) {
  const publishedShows = (Array.isArray(shows) ? shows : []).filter((show) => show?.status === "published");
  const publicCollections = Array.isArray(collections) ? collections : [];
  const publicEntities = Array.isArray(entities) ? entities : [];
  const graph = entityGraph && typeof entityGraph === "object" ? entityGraph : {};
  const graphEntities = Array.isArray(graph.entities) ? graph.entities : [];
  const entityConnections = Array.isArray(graph.entityConnections) ? graph.entityConnections : [];
  return {
    scope: "The published Echo Archives catalog only.",
    generatedFrom: "Current public show, collection, entity, and entity-graph records.",
    counts: {
      publishedShows: publishedShows.length,
      collections: publicCollections.length,
      publicEntities: publicEntities.length,
      fullReviews: publishedShows.filter((show) => show.reviewStatus === "full-review").length,
      showsWithRss: publishedShows.filter((show) => Boolean(show.listenLinks?.rss)).length,
      typedCreditEdges: Array.isArray(graph.edges) ? graph.edges.length : 0,
      derivedSharedShowConnections: entityConnections.length,
      entitiesWithShowCredits: graphEntities.filter((entity) => (entity.showCount || 0) > 0).length,
    },
    distributions: {
      genres: buildDistribution(publishedShows, "genres"),
      tones: buildDistribution(publishedShows, "tones"),
      formats: buildDistribution(publishedShows, "formats"),
      releaseStatus: buildScalarDistribution(publishedShows, "releaseStatus"),
      completionStatus: buildScalarDistribution(publishedShows, "completionStatus"),
    },
    topEntities: graphEntities.slice().sort((left, right) => (right.showCount || 0) - (left.showCount || 0) || left.name.localeCompare(right.name, "en")).slice(0, 12),
    graphSemantics: graph.semantics || {
      edges: "Authored, source-backed show-to-entity relationships with a role.",
      entityConnections: "Derived shared-show co-occurrence; this does not assert direct affiliation.",
    },
  };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderResearchSnapshot(snapshot) {
  const countCards = [
    ["Published shows", snapshot.counts.publishedShows],
    ["Curated collections", snapshot.counts.collections],
    ["Public entities", snapshot.counts.publicEntities],
    ["Full archive reviews", snapshot.counts.fullReviews],
  ].map(([label, count]) => `<article class="growth-stat"><span>${escapeHtml(label)}</span><strong>${Number(count).toLocaleString("en-US")}</strong></article>`).join("");
  const distributions = Object.entries(snapshot.distributions).map(([field, rows]) => {
    const title = field.replace(/([A-Z])/g, " $1").replace(/^./, (letter) => letter.toUpperCase());
    return `<section class="growth-distribution"><h3>${escapeHtml(title)}</h3>${rows.length ? `<ol>${rows.map((row) => `<li><span>${escapeHtml(row.label)}</span><strong>${row.count}</strong></li>`).join("")}</ol>` : "<p>No catalog values are recorded.</p>"}</section>`;
  }).join("");
  return `<div class="growth-stats-grid">${countCards}</div><p class="growth-data-note">${escapeHtml(snapshot.scope)} Counts describe archive records, not the wider audio-fiction market.</p><div class="growth-distribution-grid">${distributions}</div>`;
}

function renderTopEntitySnapshot(snapshot) {
  const rows = snapshot.topEntities.map((entity) => `<tr><th scope="row"><a href="/creators/${encodeURIComponent(entity.id)}">${escapeHtml(entity.name)}</a></th><td>${escapeHtml(entity.type)}</td><td>${Number(entity.showCount || 0)}</td></tr>`).join("");
  return `<div class="growth-table-wrap"><table class="growth-table"><caption>Entities with the most authored show credits in the public graph</caption><thead><tr><th scope="col">Entity</th><th scope="col">Type</th><th scope="col">Show credits</th></tr></thead><tbody>${rows || "<tr><td colspan=\"3\">No public entity credits are available.</td></tr>"}</tbody></table></div>`;
}

function renderPressSnapshot(snapshot) {
  return `<p class="press-stats-note">Current public archive snapshot</p><dl class="press-stats">${[
    ["Published shows", snapshot.counts.publishedShows],
    ["Curated collections", snapshot.counts.collections],
    ["Full editorial reviews", snapshot.counts.fullReviews],
    ["Public creator and organization records", snapshot.counts.publicEntities],
  ].map(([label, count]) => `<div><dt>${escapeHtml(label)}</dt><dd>${Number(count).toLocaleString("en-US")}</dd></div>`).join("")}</dl><p class="growth-data-note">Counts update with the published archive catalog.</p>`;
}

function injectGrowthSnapshots(html, snapshot) {
  return String(html)
    .replace('<div data-research-snapshot-slot=""></div>', `<div data-research-snapshot-slot="">${renderResearchSnapshot(snapshot)}</div>`)
    .replace('<div data-top-entities-slot=""></div>', `<div data-top-entities-slot="">${renderTopEntitySnapshot(snapshot)}</div>`)
    .replace('<div data-press-snapshot-slot=""></div>', `<div data-press-snapshot-slot="">${renderPressSnapshot(snapshot)}</div>`);
}

module.exports = {
  buildArchiveResearchSnapshot,
  buildDistribution,
  buildScalarDistribution,
  escapeHtml,
  injectGrowthSnapshots,
  renderPressSnapshot,
  renderResearchSnapshot,
  renderTopEntitySnapshot,
};

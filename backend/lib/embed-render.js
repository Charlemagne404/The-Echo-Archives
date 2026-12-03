function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeLocalImage(value, siteUrl) {
  if (typeof value !== "string" || !value.trim() || value.length > 2048) return "";
  let candidate = value.trim();
  if (/^covers\//i.test(candidate)) candidate = `/images/${candidate}`;
  if (!candidate.startsWith("/images/") || candidate.startsWith("//") || candidate.includes("..")) return "";
  try {
    const url = new URL(candidate, new URL(siteUrl).origin);
    if (url.origin !== new URL(siteUrl).origin || !url.pathname.startsWith("/images/")) return "";
    return url.pathname;
  } catch (_error) {
    return "";
  }
}

function compactTags(show) {
  const values = [...(Array.isArray(show.genres) ? show.genres : []), ...(Array.isArray(show.tags) ? show.tags : [])]
    .filter((value) => typeof value === "string" && value.trim());
  return [...new Set(values)].slice(0, 2);
}

function safeCanonicalUrl(value, show, siteUrl) {
  try {
    const origin = new URL(siteUrl).origin;
    const fallback = new URL(`/shows/${encodeURIComponent(show.id)}`, `${origin}/`);
    const candidate = new URL(typeof value === "string" ? value : fallback.href, `${origin}/`);
    return candidate.origin === origin && candidate.pathname.startsWith("/shows/") ? candidate.href : fallback.href;
  } catch (_error) {
    return "/";
  }
}

function renderCard(show, { siteUrl, attribution, note = "" } = {}) {
  const title = show.title || show.id;
  const image = safeLocalImage(show.image || show.cover, siteUrl);
  const tags = compactTags(show);
  const canonicalUrl = safeCanonicalUrl(show.canonicalUrl, show, siteUrl);
  const rating = Number(show.ratings?.archive);
  const ratingMarkup = Number.isFinite(rating)
    ? `<span class="rating"><span>Archive rating</span><strong>${escapeHtml(rating.toFixed(1))}/10</strong></span>`
    : "";
  return `<article class="card">
    <a class="cover-link" href="${escapeHtml(canonicalUrl)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${escapeHtml(title)} in The Echo Archives">${image ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(show.imageAlt || show.coverAlt || `${title} cover art`)}" width="96" height="96" loading="lazy" />` : '<span class="cover-fallback" aria-hidden="true">EA</span>'}</a>
    <div class="copy">
      <a class="title" href="${escapeHtml(canonicalUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(title)}</a>
      ${tags.length ? `<ul class="tags" aria-label="Catalog tags">${tags.map((tag) => `<li>${escapeHtml(tag)}</li>`).join("")}</ul>` : ""}
      ${ratingMarkup}
      ${note ? `<p class="note">${escapeHtml(note)}</p>` : ""}
    </div>
  </article>`;
}

function renderEmbedDocument({ title, body, siteUrl, attribution = true, widgetType = "show" } = {}) {
  const attributionMarkup = attribution
    ? `<footer class="attribution"><a href="${escapeHtml(new URL("/", new URL(siteUrl).origin).href)}" target="_blank" rel="noopener noreferrer">The Echo Archives</a><span>Audio drama discovery</span></footer>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow, noarchive" />
  <title>${escapeHtml(title)} · The Echo Archives</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #090a0d; color: #f5f0e9; }
    * { box-sizing: border-box; }
    body { margin: 0; min-width: 260px; background: transparent; }
    .widget { display: grid; gap: 10px; padding: 12px; border: 1px solid #343238; border-radius: 12px; background: linear-gradient(135deg, #121318, #0b0c10); }
    .kicker { color: #e8794d; font-size: 10px; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; }
    h1 { margin: 0; font-size: clamp(16px, 4vw, 21px); line-height: 1.15; }
    .description { margin: 0; color: #c1bdc5; font-size: 12px; line-height: 1.5; }
    .card-list { display: grid; gap: 8px; }
    .card { display: grid; grid-template-columns: 64px minmax(0, 1fr); gap: 10px; align-items: center; padding: 8px; border: 1px solid #303036; border-radius: 9px; background: #111217; }
    .cover-link { display: grid; width: 64px; height: 64px; overflow: hidden; place-items: center; border-radius: 6px; background: #1d1c22; color: #e8794d; font-weight: 700; text-decoration: none; }
    .cover-link img { display: block; width: 100%; height: 100%; object-fit: cover; }
    .cover-fallback { font-size: 15px; letter-spacing: .08em; }
    .copy { min-width: 0; display: grid; gap: 5px; }
    .title { color: #f5f0e9; font-size: 13px; font-weight: 650; line-height: 1.25; text-decoration: none; overflow-wrap: anywhere; }
    .title:hover, .title:focus-visible { color: #ff9a67; text-decoration: underline; }
    .tags { display: flex; flex-wrap: wrap; gap: 4px; margin: 0; padding: 0; list-style: none; }
    .tags li { border: 1px solid #4d3a33; border-radius: 999px; padding: 2px 6px; color: #e4c6b8; font-size: 10px; }
    .rating { display: flex; gap: 6px; align-items: baseline; color: #aaa6b0; font-size: 10px; }
    .rating strong { color: #ffb179; font-size: 11px; }
    .note { margin: 0; color: #aaa6b0; font-size: 10px; line-height: 1.35; }
    .empty { color: #c1bdc5; font-size: 12px; line-height: 1.5; }
    .attribution { display: flex; gap: 6px; justify-content: space-between; align-items: center; border-top: 1px solid #29282e; padding-top: 8px; color: #85818b; font-size: 9px; }
    .attribution a { color: #d3a28c; text-decoration: none; }
    .attribution a:hover, .attribution a:focus-visible { color: #ff9a67; text-decoration: underline; }
    @media (max-width: 320px) { .widget { padding: 9px; } .card { grid-template-columns: 52px minmax(0, 1fr); gap: 8px; } .cover-link { width: 52px; height: 52px; } }
  </style>
</head>
<body>
  <main class="widget" data-widget-type="${escapeHtml(widgetType)}" aria-label="${escapeHtml(title)}">
    ${body}
    ${attributionMarkup}
  </main>
</body>
</html>`;
}

function renderShowEmbed(show, options = {}) {
  if (!show) return renderEmbedDocument({ title: "Show listing unavailable", siteUrl: options.siteUrl, body: '<p class="empty">This public show listing is not available.</p>', attribution: options.attribution });
  return renderEmbedDocument({
    title: show.title || show.id,
    siteUrl: options.siteUrl,
    attribution: options.attribution,
    widgetType: "show",
    body: `<span class="kicker">The Echo Archives</span>${renderCard(show, options)}`,
  });
}

function renderCollectionEmbed(collection, shows, options = {}) {
  if (!collection) return renderEmbedDocument({ title: "Collection unavailable", siteUrl: options.siteUrl, body: '<p class="empty">This public collection is not available.</p>', attribution: options.attribution, widgetType: "collection" });
  const cards = shows.length
    ? shows.map((show) => renderCard(show, options)).join("\n")
    : '<p class="empty">This collection has no published shows available to display.</p>';
  return renderEmbedDocument({
    title: collection.title || collection.id,
    siteUrl: options.siteUrl,
    attribution: options.attribution,
    widgetType: "collection",
    body: `<span class="kicker">Curated collection</span><h1>${escapeHtml(collection.title || collection.id)}</h1>${collection.description ? `<p class="description">${escapeHtml(collection.description)}</p>` : ""}<div class="card-list">${cards}</div>`,
  });
}

function renderSimilarEmbed(anchor, matches, options = {}) {
  if (!anchor) return renderEmbedDocument({ title: "Recommendations unavailable", siteUrl: options.siteUrl, body: '<p class="empty">This public show listing is not available.</p>', attribution: options.attribution, widgetType: "similar" });
  const cards = matches.length
    ? matches.map((match) => renderCard(match.show, { ...options, note: match.recommendation?.reason || "Archive recommendation" })).join("\n")
    : '<p class="empty">The archive has no public similar-show matches for this listing yet.</p>';
  return renderEmbedDocument({
    title: `Similar to ${anchor.title || anchor.id}`,
    siteUrl: options.siteUrl,
    attribution: options.attribution,
    widgetType: "similar",
    body: `<span class="kicker">From The Echo Archives</span><h1>Similar to ${escapeHtml(anchor.title || anchor.id)}</h1><div class="card-list">${cards}</div>`,
  });
}

function renderRecentEmbed(shows, options = {}) {
  const cards = shows.length
    ? shows.map((show) => renderCard(show, { ...options, note: show.createdAt ? `Added ${show.createdAt}` : "Recently added" })).join("\n")
    : '<p class="empty">No dated public additions are available.</p>';
  return renderEmbedDocument({
    title: "Recently added shows",
    siteUrl: options.siteUrl,
    attribution: options.attribution,
    widgetType: "recent",
    body: `<span class="kicker">Recently added</span><h1>New in the archive</h1><div class="card-list">${cards}</div>`,
  });
}

module.exports = {
  escapeHtml,
  renderCollectionEmbed,
  renderRecentEmbed,
  renderShowEmbed,
  renderSimilarEmbed,
  safeCanonicalUrl,
  safeLocalImage,
};

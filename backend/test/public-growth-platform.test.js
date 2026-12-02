const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const express = require("express");
const { XMLParser, XMLValidator } = require("fast-xml-parser");
const { Client } = require("@modelcontextprotocol/client");
const { createPublicApiRouter } = require("../lib/routes/public-api-routes");
const { createPublicDistributionRouter } = require("../lib/routes/public-distribution-routes");
const { createEmbedRouter } = require("../lib/routes/embed-routes");
const { createMcpRouter } = require("../lib/routes/mcp-routes");
const { createPublicDiscoveryService } = require("../lib/public-discovery-service");
const { createPublicRateLimiter } = require("../lib/public-rate-limiter");
const { buildRssFeed } = require("../lib/public-rss");
const { buildOpmlDocument } = require("../lib/public-opml");
const { buildArchiveResearchSnapshot, injectGrowthSnapshots } = require("../lib/archive-research");
const { buildSitemapEntries } = require("../lib/sitemap");

function fixtures() {
  const shows = [
    {
      id: "echo-one",
      title: 'Echo One & <Signal>',
      subtitle: "A quiet signal in deep space.",
      status: "published",
      genres: ["sci-fi"],
      tones: ["isolated"],
      formats: ["serialized", "full-cast"],
      tags: ["space"],
      releaseStatus: "inactive",
      completionStatus: "finished",
      reviewStatus: "full-review",
      archiveTake: "A precise review & a thoughtful listen.",
      ratings: { archive: 8.5 },
      listenLinks: { rss: "https://feeds.example/one.xml", website: "https://show.example/echo-one" },
      createdAt: "2026-10-25",
      updatedAt: "2026-11-02",
      reviewPublishedAt: "2026-10-30",
      image: "/images/covers/echo-one.png",
      imageAlt: "Echo One cover art",
      href: "/shows/echo-one",
      entityLinks: [{ entityId: "artist-one", role: "creator" }],
      secretNotes: "private show source note",
    },
    {
      id: "echo-two",
      title: "Echo Two",
      status: "published",
      genres: ["sci-fi"],
      tones: ["hopeful"],
      formats: ["full-cast"],
      tags: ["space"],
      releaseStatus: "active",
      completionStatus: "ongoing",
      reviewStatus: "indexed-only",
      ratings: {},
      listenLinks: { rss: "https://feeds.example/one.xml", website: "https://show.example/echo-two" },
      createdAt: "2026-10-20",
      updatedAt: "2026-11-01",
      href: "/shows/echo-two",
      entityLinks: [{ entityId: "artist-one", role: "creator" }],
    },
    {
      id: "echo-three",
      title: "Echo Three",
      status: "published",
      genres: ["horror"],
      tones: ["isolated"],
      formats: ["anthology"],
      tags: ["mystery"],
      releaseStatus: "inactive",
      completionStatus: "finished",
      reviewStatus: "indexed-only",
      ratings: {},
      listenLinks: { rss: "https://show.example/", website: "https://show.example/" },
      createdAt: "2026-10-18",
      updatedAt: "2026-10-28",
      href: "/shows/echo-three",
      entityLinks: [],
    },
    {
      id: "draft-only",
      title: "Unpublished Draft",
      status: "draft",
      secretNotes: "must never be public",
      createdAt: "2026-11-30",
      listenLinks: { rss: "https://feeds.example/private.xml" },
    },
  ];
  const publicShows = shows.filter((show) => show.status === "published").map((show) => ({
    id: show.id,
    title: show.title,
    href: show.href,
    genres: show.genres,
    tones: show.tones,
    formats: show.formats,
    tags: show.tags,
    releaseStatus: show.releaseStatus,
    completionStatus: show.completionStatus,
    reviewStatus: show.reviewStatus,
    archiveTake: show.archiveTake,
    ratings: show.ratings,
    listenLinks: show.listenLinks,
    createdAt: show.createdAt,
    image: show.image,
    imageAlt: show.imageAlt,
  }));
  const collections = [{
    id: "quiet-signals",
    title: "Quiet Signals",
    description: "Stories of isolated voices and distant transmissions.",
    label: "Slow burn",
    kind: "curated",
    intentTags: ["quiet", "space"],
    commitment: "Long-form",
    showIds: ["echo-one", "echo-two", "draft-only"],
    showReasons: { "echo-one": "Selected for this collection because it uses quiet signals." },
    updatedAt: "2026-11-03",
  }];
  const entities = [
    { id: "artist-one", name: "Artist One", type: "person", publication: "public", indexable: true, aliases: [], reviewedAt: "2026-09-01" },
    { id: "private-entity", name: "Private Entity", type: "person", publication: "private", aliases: [] },
  ];
  const entityGraph = {
    schema: "echo-archives/entity-graph/v1",
    semantics: {
      edges: "Authored, source-backed show-to-entity relationships with a role.",
      entityConnections: "Derived shared-show co-occurrence. It does not assert a direct affiliation between entities.",
    },
    entities: [{ id: "artist-one", name: "Artist One", type: "person", publication: "public", indexable: true, aliases: [], showIds: ["echo-one", "echo-two"], showCount: 2 }],
    shows: [{ id: "echo-one", title: "Echo One & <Signal>" }, { id: "echo-two", title: "Echo Two" }, { id: "echo-three", title: "Echo Three" }],
    edges: [{ showId: "echo-one", entityId: "artist-one", role: "creator" }, { showId: "echo-two", entityId: "artist-one", role: "creator" }],
    entityConnections: [],
  };
  const similarityIndex = {
    getRecommendationCoverage(id) {
      if (id !== "echo-one") return null;
      return {
        authored: [{ show: shows[1], reason: "A source-backed editorial pairing.", direction: "outgoing" }],
        computed: [
          { show: shows[1], explanation: "Shared science-fiction and format tags.", confidence: "medium" },
          { show: shows[2], explanation: "Similar isolated atmosphere.", confidence: "low" },
        ],
      };
    },
  };
  const discovery = createPublicDiscoveryService({
    siteUrl: "https://echoarchives.net",
    getShows: () => shows,
    getPublicShows: () => publicShows,
    getCollections: () => collections,
    getEntities: () => entities,
    getEntityGraph: () => entityGraph,
    getArchiveStats: () => ({ genres: { "sci-fi": 2, horror: 1 } }),
    getSimilarityIndex: () => similarityIndex,
  });
  return { shows, publicShows, collections, entities, entityGraph, discovery };
}

async function makeContext({ apiLimit = 120 } = {}) {
  const data = fixtures();
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "24kb" }));
  app.use("/api", (_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive" });
    next();
  });
  app.use("/api/v1", createPublicApiRouter({
    discovery: data.discovery,
    openApiSpec: { openapi: "3.1.0", servers: [{ url: "https://echoarchives.net" }] },
    rateLimiter: createPublicRateLimiter({ limit: apiLimit, windowMs: 60000, apiVersion: "1" }),
    siteUrl: "https://echoarchives.net",
  }));
  app.get("/api/community/ping", (_req, res) => res.json({ ok: true }));
  app.use(createPublicDistributionRouter({
    discovery: data.discovery,
    getShows: () => data.shows,
    getCollections: () => data.collections,
    siteUrl: "https://echoarchives.net",
  }));
  app.use("/embed", createEmbedRouter({
    discovery: data.discovery,
    getCollections: () => data.collections,
    siteUrl: "https://echoarchives.net",
  }));

  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  const siteUrl = `http://127.0.0.1:${port}`;
  app.use("/mcp", createMcpRouter({
    discovery: data.discovery,
    siteUrl,
    rateLimiter: createPublicRateLimiter({ limit: 60, windowMs: 60000 }),
    localDevelopment: true,
  }));
  return {
    ...data,
    siteUrl,
    baseUrl: siteUrl,
    server,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

function asArray(value) {
  return value == null ? [] : Array.isArray(value) ? value : [value];
}

function parseXml(xml) {
  assert.equal(XMLValidator.validate(xml), true);
  return new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_" }).parse(xml);
}

function rawRequest(url, { method = "GET", headers = {}, body = "" } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(url, { method, headers }, (response) => {
      let responseBody = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { responseBody += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: responseBody }));
    });
    request.on("error", reject);
    request.end(body);
  });
}

test("public API v1 returns safe catalog pages, search, recommendations, entities, stats, and ETags", async (t) => {
  const context = await makeContext();
  t.after(() => context.close());

  const response = await fetch(`${context.baseUrl}/api/v1/shows?genre=sci-fi&limit=1`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.match(response.headers.get("cache-control"), /max-age=60/);
  assert.match(response.headers.get("x-robots-tag"), /noindex/);
  const page = await response.json();
  assert.equal(page.meta.apiVersion, "1");
  assert.equal(page.meta.total, 2);
  assert.equal(page.data[0].id, "echo-one");
  assert.equal(page.data[0].ratings.archive, 8.5);
  assert.equal("secretNotes" in page.data[0], false);
  assert.ok(page.links.next);

  const etagResponse = await fetch(`${context.baseUrl}/api/v1/shows/echo-one`);
  assert.equal(etagResponse.status, 200);
  const etag = etagResponse.headers.get("etag");
  assert.ok(etag);
  const cached = await fetch(`${context.baseUrl}/api/v1/shows/echo-one`, { headers: { "If-None-Match": `W/${etag}` } });
  assert.equal(cached.status, 304);

  const detail = await fetch(`${context.baseUrl}/api/v1/shows/echo-one`).then((res) => res.json());
  assert.equal(detail.data.canonicalUrl, "https://echoarchives.net/shows/echo-one");
  const similar = await fetch(`${context.baseUrl}/api/v1/shows/echo-one/similar?limit=5`).then((res) => res.json());
  assert.equal(similar.data.length, 2);
  assert.equal(similar.data[0].recommendation.source, "curated");
  assert.equal(similar.data[1].recommendation.source, "catalog-match");

  const collections = await fetch(`${context.baseUrl}/api/v1/collections`).then((res) => res.json());
  assert.equal(collections.data[0].id, "quiet-signals");
  const entity = await fetch(`${context.baseUrl}/api/v1/entities/artist-one`).then((res) => res.json());
  assert.deepEqual(entity.data.showIds, ["echo-one", "echo-two"]);
  const search = await fetch(`${context.baseUrl}/api/v1/search?q=Echo%20One`).then((res) => res.json());
  assert.equal(search.data.shows[0].show.id, "echo-one");
  const overview = await fetch(`${context.baseUrl}/api/v1/stats`).then((res) => res.json());
  assert.equal(overview.data.catalogue.publishedShows, 3);

  const discovery = await fetch(`${context.baseUrl}/api/v1`).then((res) => res.json());
  assert.equal(discovery.apiVersion, "1");
  const openapi = await fetch(`${context.baseUrl}/api/v1/openapi.json`).then((res) => res.json());
  assert.equal(openapi.openapi, "3.1.0");

  for (const [url, status] of [
    ["/api/v1/shows?limit=0", 400],
    ["/api/v1/shows?unknown=1", 400],
    ["/api/v1/shows/not--valid", 400],
    ["/api/v1/shows/missing", 404],
    ["/api/v1/unknown", 404],
  ]) assert.equal((await fetch(context.baseUrl + url)).status, status, url);

  const write = await fetch(`${context.baseUrl}/api/v1/shows`, { method: "POST" });
  assert.equal(write.status, 405);
  const community = await fetch(`${context.baseUrl}/api/community/ping`);
  assert.equal(community.headers.get("cache-control"), "no-store");
  assert.deepEqual(await community.json(), { ok: true });
});

test("public API OPTIONS, validation envelopes, rate limits, and uncached errors are explicit", async (t) => {
  const context = await makeContext({ apiLimit: 1 });
  t.after(() => context.close());
  const preflight = await fetch(`${context.baseUrl}/api/v1/shows`, { method: "OPTIONS" });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-methods"), "GET, HEAD, OPTIONS");
  const first = await fetch(`${context.baseUrl}/api/v1/shows?limit=101`);
  assert.equal(first.status, 400);
  const error = await first.json();
  assert.equal(error.meta.apiVersion, "1");
  assert.equal(first.headers.get("cache-control"), "no-store");
  const second = await fetch(`${context.baseUrl}/api/v1/shows`);
  assert.equal(second.status, 429);
  assert.equal((await second.json()).meta.apiVersion, "1");
  assert.ok(Number(second.headers.get("retry-after")) > 0);
});

test("RSS feeds and OPML exports are valid XML, dated from authored fields, and RSS-only", async (t) => {
  const context = await makeContext();
  t.after(() => context.close());
  for (const feed of ["new-shows", "new-reviews", "updated-shows", "collections"]) {
    const response = await fetch(`${context.baseUrl}/feeds/${feed}.xml`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /application\/rss\+xml/i);
    assert.match(response.headers.get("x-robots-tag"), /noindex/i);
    const parsed = parseXml(await response.text());
    assert.equal(parsed.rss.channel.title.length > 0, true);
    assert.equal(asArray(parsed.rss.channel.item).some((item) => String(item.title).includes("Unpublished Draft")), false);
  }

  const newReviews = parseXml(buildRssFeed({ feed: "new-reviews", siteUrl: "https://echoarchives.net", shows: context.shows }));
  assert.equal(asArray(newReviews.rss.channel.item)[0]["pubDate"], new Date("2026-10-30T00:00:00.000Z").toUTCString());
  assert.equal(asArray(newReviews.rss.channel.item)[0].description, "A precise review & a thoughtful listen.");
  const newShows = parseXml(buildRssFeed({ feed: "new-shows", siteUrl: "https://echoarchives.net", shows: context.shows }));
  assert.equal(asArray(newShows.rss.channel.item).length, 3);
  assert.ok(asArray(newShows.rss.channel.item).some((item) => /Echo One & <Signal>/.test(item.title)));
  assert.doesNotMatch(buildRssFeed({ feed: "new-shows", siteUrl: "https://echoarchives.net", shows: context.shows }), /<Signal>/);

  const allOpml = await fetch(`${context.baseUrl}/exports/opml/all-shows.opml`);
  assert.equal(allOpml.status, 200);
  assert.match(allOpml.headers.get("content-type"), /text\/x-opml/i);
  const parsedOpml = parseXml(await allOpml.text());
  const outlines = asArray(parsedOpml.opml.body.outline);
  assert.equal(outlines.length, 1);
  assert.match(parsedOpml.opml.head.title, /1 included; 1 excluded .*; 1 duplicate/);
  assert.equal(outlines[0]["@_xmlUrl"], "https://feeds.example/one.xml");

  const collectionOpml = await fetch(`${context.baseUrl}/exports/opml/collections/quiet-signals.opml`);
  assert.equal(collectionOpml.status, 200);
  const collectionDocument = parseXml(await collectionOpml.text());
  const collectionFolder = asArray(collectionDocument.opml.body.outline)[0];
  assert.equal(collectionFolder["@_type"], "folder");
  assert.equal(asArray(collectionFolder.outline)[0]["@_xmlUrl"], "https://feeds.example/one.xml");
  assert.equal((await fetch(`${context.baseUrl}/exports/opml/collections/missing.opml`)).status, 404);
  assert.equal((await fetch(`${context.baseUrl}/feeds/new-shows.xml?x=1`)).status, 400);
});

test("embeds are responsive standalone documents with scoped framing and no scripts", async (t) => {
  const context = await makeContext();
  t.after(() => context.close());
  for (const [route, type] of [
    ["/embed/show/echo-one", "show"],
    ["/embed/collection/quiet-signals", "collection"],
    ["/embed/similar/echo-one", "similar"],
    ["/embed/recent", "recent"],
  ]) {
    const response = await fetch(context.baseUrl + route);
    assert.equal(response.status, 200, route);
    assert.match(response.headers.get("content-type"), /text\/html/i);
    assert.match(response.headers.get("x-robots-tag"), /noindex, nofollow, noarchive/);
    assert.match(response.headers.get("content-security-policy"), /frame-ancestors \*/);
    assert.equal(response.headers.get("x-frame-options"), null);
    const html = await response.text();
    assert.match(html, new RegExp(`data-widget-type="${type}"`));
    assert.match(html, /viewport/);
    assert.match(html, /@media \(max-width:/);
    assert.doesNotMatch(html, /<script\b|googletagmanager|analytics|document\.cookie|localStorage|https:\/\/fonts\./i);
  }
  const escaped = await fetch(context.baseUrl + "/embed/show/echo-one?attribution=off").then((res) => res.text());
  assert.match(escaped, /Echo One &amp; &lt;Signal&gt;/);
  assert.doesNotMatch(escaped, /<Signal>/);
  assert.doesNotMatch(escaped, /class="attribution"/);
  assert.equal((await fetch(context.baseUrl + "/embed/show/bad--id")).status, 400);
  assert.equal((await fetch(context.baseUrl + "/embed/show/missing")).status, 404);
  assert.equal((await fetch(context.baseUrl + "/embed/recent?limit=100")).status, 400);
  assert.equal((await fetch(context.baseUrl + "/embed/recent", { method: "POST" })).status, 405);
});

test("MCP uses the official client over stateless HTTP and rejects untrusted Host or Origin", async (t) => {
  const context = await makeContext();
  t.after(() => context.close());
  const client = new Client({ name: "echo-growth-test", version: "1.0.0", versionNegotiation: { mode: { pin: "2026-07-28" } } });
  const transport = new (require("@modelcontextprotocol/client").StreamableHTTPClientTransport)(new URL(`${context.baseUrl}/mcp`));
  await client.connect(transport);
  const listed = await client.listTools();
  assert.ok(listed.tools.some((tool) => tool.name === "get_show" && tool.annotations?.readOnlyHint === true));
  const [showResult, overviewResult] = await Promise.all([
    client.callTool({ name: "get_show", arguments: { id: "echo-one" } }),
    client.callTool({ name: "get_archive_overview", arguments: {} }),
  ]);
  const showData = showResult.structuredContent || JSON.parse(showResult.content[0].text);
  const overviewData = overviewResult.structuredContent || JSON.parse(overviewResult.content[0].text);
  assert.equal(showData.show.id, "echo-one");
  assert.equal("secretNotes" in showData.show, false);
  assert.equal(overviewData.catalogue.publishedShows, 3);
  await client.close();

  const payload = JSON.stringify({
    jsonrpc: "2.0",
    id: 2,
    method: "initialize",
    params: { protocolVersion: "2026-07-28", capabilities: {}, clientInfo: { name: "header-check", version: "1.0" } },
  });
  const rejectedHost = await rawRequest(`${context.baseUrl}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Host: "attacker.example" },
    body: payload,
  });
  assert.equal(rejectedHost.status, 403);
  const rejectedOrigin = await fetch(`${context.baseUrl}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Origin: "http://attacker.example" },
    body: payload,
  });
  assert.equal(rejectedOrigin.status, 403);
  const preflight = await fetch(`${context.baseUrl}/mcp`, {
    method: "OPTIONS",
    headers: { Origin: context.baseUrl },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), context.baseUrl);
  assert.equal((await fetch(`${context.baseUrl}/mcp`, { method: "GET" })).status, 405);
  assert.equal(rejectedHost.headers["cache-control"], "no-store");
});

test("research snapshots and public page/sitemap metadata stay catalog-sourced", () => {
  const context = fixtures();
  const snapshot = buildArchiveResearchSnapshot({
    shows: context.shows,
    collections: context.collections,
    entities: context.entities.filter((entity) => entity.publication === "public"),
    entityGraph: context.entityGraph,
  });
  assert.deepEqual(snapshot.counts, {
    publishedShows: 3,
    collections: 1,
    publicEntities: 1,
    fullReviews: 1,
    showsWithRss: 3,
    typedCreditEdges: 2,
    derivedSharedShowConnections: 0,
    entitiesWithShowCredits: 1,
  });
  assert.match(snapshot.graphSemantics.entityConnections, /does not assert a direct affiliation/);
  const rendered = injectGrowthSnapshots('<div data-research-snapshot-slot=""></div><div data-top-entities-slot=""></div><div data-press-snapshot-slot=""></div>', snapshot);
  assert.match(rendered, /Published shows/);
  assert.match(rendered, /Artist One/);
  assert.doesNotMatch(rendered, /private show source note|Unpublished Draft/);

  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "site-src", "page-manifest.json"), "utf8"));
  for (const route of ["developers", "research", "press"]) {
    assert.ok(manifest.some((entry) => entry.canonicalUrl === `/${route}`));
  }
  const sitemap = buildSitemapEntries({ siteUrl: "https://echoarchives.net", catalog: context.shows, collections: context.collections, entities: context.entities });
  for (const route of ["/developers", "/research", "/press"]) assert.ok(sitemap.some((entry) => entry.loc === `https://echoarchives.net${route}`));
});

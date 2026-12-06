const { DEFAULT_SOCIAL_IMAGE } = require("../shared/archive-social");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const express = require("express");
const { createBoundedHttpServer } = require("./lib/http-server");
const { RuntimePageCache } = require("./lib/runtime-page-cache");
const { recoverCatalogPublication, completeCatalogPublicationRecovery } = require("../tools/lib/catalog-publication-transaction");

const config = require("./lib/config");
const LIBRARY_ANALYTICS_EVENT_NAMES = new Set(["Show Saved", "Library State Changed"]);
const { createAccessObservability } = require("./lib/access-observability");
const { loadArchiveContext } = require("./lib/ai/archive-context");
const { loadCatalog, loadCollections } = require("./lib/catalog");
const { buildEntityGraphData } = require("./lib/entity-graph");
const { createMaintainerAuth } = require("./lib/maintainer-auth");
const { renderEntityPage } = require("./lib/entity-page-render");
const { renderCollectionsPagePrerender, renderHomePagePrerender } = require("../tools/lib/home-page-prerender");
const { entityPath, isIndexableEntity } = require("../shared/archive-entities");
const { buildSitemapDocuments } = require("./lib/sitemap");
const { buildPublicReferenceManifest } = require("./lib/public-reference");
const { openDatabase } = require("./lib/store/database");
const { createCommunityStore } = require("./lib/store/community-store");
const { createImportStore } = require("./lib/store/import-store");
const { createCollectionStore } = require("./lib/store/collection-store");
const { createPublishedListenerReviewStore } = require("./lib/store/published-listener-review-store");
const { createRateLimitStore } = require("./lib/store/rate-limit-store");
const { createSubmissionStore } = require("./lib/store/submission-store");
const { createAnalyticsStore, DISCOVERY_EVENT_NAMES, normalizePagePath } = require("./lib/store/analytics-store");
const { createAnalyticsAbuseGuard } = require("./lib/analytics-abuse-guard");
const { createDiscordNotificationDispatcher } = require("./lib/services/discord-notification-service");
const { createPopularityService } = require("./lib/popularity");
const { createCommunityService } = require("./lib/services/community-service");
const { createDataRetentionService } = require("./lib/services/data-retention-service");
const { startDataRetentionScheduler } = require("./lib/services/data-retention-scheduler");
const { createImportService } = require("./lib/services/import-service");
const { resolveRuntimeRoots } = require("./lib/runtime-roots");
const { createEchoPublisher } = require("./lib/services/echo-publisher");
const { createEchoPublisherControlServer } = require("./lib/services/echo-publisher-control");
const { createCollectionService } = require("./lib/services/collection-service");
const { createElevationService } = require("./lib/services/elevation-service");
const { createRateLimitService } = require("./lib/services/rate-limit-service");
const { createSubmissionService } = require("./lib/services/submission-service");
const { createPublishedListenerReviewService } = require("./lib/services/published-listener-review-service");
const { createSimilarityIndex } = require("../shared/archive-similarity");
const { applyGeneratedCoverVariants } = require("./lib/responsive-images");
const { createTurnstileService } = require("./lib/services/turnstile-service");
const { createChatRouter } = require("./lib/routes/chat-routes");
const { createCommunityRouter } = require("./lib/routes/community-routes");
const { createMaintainerRouter } = require("./lib/routes/maintainer-routes");
const { createSubmissionRouter } = require("./lib/routes/submission-routes");
const { createPublishedListenerReviewRouter } = require("./lib/routes/published-listener-review-routes");
const { createPublicDiscoveryService } = require("./lib/public-discovery-service");
const { createPublicRateLimiter } = require("./lib/public-rate-limiter");
const { createPublicApiRouter } = require("./lib/routes/public-api-routes");
const { createPublicDistributionRouter } = require("./lib/routes/public-distribution-routes");
const { createEmbedRouter } = require("./lib/routes/embed-routes");
const { createMcpRouter } = require("./lib/routes/mcp-routes");
const { buildArchiveResearchSnapshot, injectGrowthSnapshots } = require("./lib/archive-research");
const { createPublicCatalogRouter } = require("./lib/routes/public-catalog-routes");
const { loadSiteHelpContext } = require("./lib/ai/site-help");
const { loadPublicPageKnowledge } = require("./lib/ai/archive-knowledge");
const {
  markNegotiatedResponse,
  prefersMarkdown,
  sendMarkdown,
} = require("./lib/markdown-negotiation");
const {
  STATIC_MARKDOWN_FILES,
  getStaticPageValues,
  renderCollectionDirectoryMarkdown,
  renderCollectionMarkdown,
  renderEntityDirectoryMarkdown,
  renderEntityMarkdown,
  renderHomeMarkdown,
  renderMissingMarkdown,
  renderShowMarkdown,
  renderStaticPageMarkdown,
} = require("./lib/public-markdown-render");
const {
  buildCollectionPageMetadata,
  buildCollectionRecommendationView,
  buildCollectionStructuredData,
  buildShowPageMetadata,
  buildShowStructuredData,
  injectCollectionSummary,
  injectCollectionShowCards,
  injectArchiveStats,
  injectJsonBootstrap,
  injectNoIndex,
  injectRuntimeSiteConfig,
  injectPageMetadata,
  injectStructuredData,
} = require("./lib/public-page-render");
const { buildCollectionPath, buildShowPath, isIndexableCollection } = require("./lib/seo");
const {
  createMissingShowPageMarkup,
  createShowPageMarkup,
  injectShowRootContent,
} = require("./lib/show-page-render");
const { buildArchiveStats, createRuntimeEvidenceRecord, createSearchIndexRecord, serializeRuntimeShow } = require("../tools/lib/catalog-artifacts");

const CONTACT_URL = "https://contact.continental-hub.com/";
const PUBLIC_ROOT_ASSETS = new Set([
  "style.css",
  "public-heroes.css",
  "home.css",
  "info.css",
  "collections.css",
  "entity-directory.css",
  "creators.css",
  "submit.css",
  "maintainer.css",
  "detail.css",
  "growth.css",
  "chat.css",
  "script.js",
  "sw.js",
  "site.webmanifest",
  "favicon.ico",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
  "echo-wordmark1.png",
  "echo-wordmark-nosub1.svg",
  "echo-wordmark-sub1.svg",
  "og-image.png",
]);
const PUBLIC_SHARED_EXTENSIONS = new Set([".css", ".js"]);
const PUBLIC_IMAGE_EXTENSIONS = new Set([".avif", ".gif", ".jpeg", ".jpg", ".png", ".svg", ".webp"]);

const PUBLIC_ROUTE_REDIRECTS = new Map([
  ["/index.html", "/"],
  ["/about.html", "/about"],
  ["/for-creators.html", "/for-creators"],
  ["/creator-standards.html", "/creator-standards"],
  ["/supporters.html", "/supporters"],
  ["/help-center.html", "/help-center"],
  ["/collections.html", "/collections"],
  ["/creators.html", "/creators"],
  ["/collection.html", "/collection"],
  ["/show.html", "/show"],
  ["/submit.html", "/submit"],
  ["/privacy.html", "/privacy"],
  ["/terms.html", "/terms"],
  ["/cookies.html", "/cookies"],
  ["/copyright.html", "/copyright"],
  ["/developers.html", "/developers"],
  ["/research.html", "/research"],
  ["/press.html", "/press"],
]);

const PUBLIC_PAGE_FILES = new Map([
  ["/", "index.html"],
  ["/about", "about.html"],
  ["/for-creators", "for-creators.html"],
  ["/creator-standards", "creator-standards.html"],
  ["/supporters", "supporters.html"],
  ["/help-center", "help-center.html"],
  ["/collections", "collections.html"],
  ["/creators", "creators.html"],
  ["/collection", "collection.html"],
  ["/show", "show.html"],
  ["/submit", "submit.html"],
  ["/privacy", "privacy.html"],
  ["/terms", "terms.html"],
  ["/cookies", "cookies.html"],
  ["/copyright", "copyright.html"],
  ["/developers", "developers.html"],
  ["/research", "research.html"],
  ["/press", "press.html"],
  ["/maintainer/submissions.html", "maintainer/submissions.html"],
  ["/maintainer/submissions/report.html", "maintainer/submissions/report.html"],
  ["/maintainer/imports.html", "maintainer/imports.html"],
  ["/maintainer/imports/report.html", "maintainer/imports/report.html"],
  ["/maintainer/collections.html", "maintainer/collections.html"],
  ["/maintainer/analytics.html", "maintainer/analytics.html"],
]);

const PUBLIC_DEVELOPER_DOC_FILES = new Map([
  ["/docs/developers/API.md", "docs/developers/API.md"],
  ["/docs/developers/FEEDS.md", "docs/developers/FEEDS.md"],
  ["/docs/developers/EMBEDS.md", "docs/developers/EMBEDS.md"],
  ["/docs/developers/MCP.md", "docs/developers/MCP.md"],
  ["/docs/developers/DATA-REFERENCE.md", "docs/developers/DATA-REFERENCE.md"],
  ["/docs/developers/openapi.json", "docs/developers/openapi.json"],
]);

function normalizeSiteUrl(value = "") {
  return String(value || "").replace(/\/+$/, "");
}

function hashPublicFile(staticRoot, relativePath) {
  try {
    return crypto
      .createHash("sha1")
      .update(fs.readFileSync(path.join(staticRoot, relativePath)))
      .digest("hex")
      .slice(0, 10);
  } catch (_error) {
    return "";
  }
}

function hashPublicData(value) {
  return crypto.createHash("sha1").update(JSON.stringify(value)).digest("hex").slice(0, 10);
}

function getPublicDataRevision(staticRoot) {
  return ["data/shows.json", "data/collections.json", "data/search-index.json", "data/runtime-evidence.json", "data/entities.json", "data/entity-graph.json"]
    .map((relativePath) => {
      try {
        const file = fs.statSync(path.join(staticRoot, relativePath));
        return `${relativePath}:${file.size}:${file.mtimeMs}`;
      } catch (_error) {
        return `${relativePath}:missing`;
      }
    })
    .join("|");
}

function readReleaseMetadata(staticRoot) {
  try {
    const metadata = JSON.parse(fs.readFileSync(path.join(staticRoot, "release.json"), "utf8"));
    return {
      id: typeof metadata.releaseId === "string" ? metadata.releaseId : "",
      commit: typeof metadata.commit === "string" ? metadata.commit : "",
      builtAt: typeof metadata.builtAt === "string" ? metadata.builtAt : "",
    };
  } catch (_error) {
    return { id: "", commit: "", builtAt: "" };
  }
}

function setPublicCacheHeaders(req, res, { image = false, version = "" } = {}) {
  let cacheControl;
  let cdnCacheControl;
  if (version && req.query.v === version) {
    cacheControl = "public, max-age=31536000, immutable";
    cdnCacheControl = cacheControl;
  } else if (image) {
    cacheControl = "public, max-age=86400, stale-if-error=604800";
    cdnCacheControl = "public, max-age=86400, stale-while-revalidate=604800, stale-if-error=604800";
  } else {
    cacheControl = "public, max-age=0, stale-if-error=3600";
    cdnCacheControl = "public, max-age=300, stale-while-revalidate=3600, stale-if-error=86400";
  }
  res.set("Cache-Control", cacheControl);
  res.set("CDN-Cache-Control", cdnCacheControl);
}

const PUBLIC_CACHE_CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' data: https:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' https://challenges.cloudflare.com",
  "connect-src 'self' https://challenges.cloudflare.com",
  "frame-src https://challenges.cloudflare.com",
  "worker-src 'self'",
  "manifest-src 'self'",
].join("; ");

function setPublicHtmlCacheHeaders(req, res, { eligible = true, negotiatedMarkdown = false } = {}) {
  const hasCredentials = Boolean(req.get("cookie") || req.get("authorization"));
  const cacheable = eligible && !negotiatedMarkdown && !hasCredentials &&
    (req.method === "GET" || req.method === "HEAD") && Object.keys(req.query || {}).length === 0;
  if (!cacheable) {
    res.set({ "Cache-Control": "private, no-store", "CDN-Cache-Control": "no-store" });
    return false;
  }
  res.vary("Accept");
  res.set({
    "Cache-Control": "public, max-age=0, stale-if-error=3600",
    "CDN-Cache-Control": "public, max-age=300, stale-while-revalidate=3600, stale-if-error=86400",
    "Content-Security-Policy": PUBLIC_CACHE_CSP,
  });
  return true;
}

function applySecurityHeaders(req, res, next) {
  req.cspNonce = crypto.randomBytes(18).toString("base64");
  res.set({
    "Content-Security-Policy": [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "img-src 'self' data: https:",
      "style-src 'self' 'unsafe-inline'",
      `script-src 'self' 'nonce-${req.cspNonce}' https://challenges.cloudflare.com`,
      "connect-src 'self' https://challenges.cloudflare.com",
      "frame-src https://challenges.cloudflare.com",
      "worker-src 'self'",
      "manifest-src 'self'",
    ].join("; "),
    "Permissions-Policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  });
  next();
}

function allowStaticExtensions(allowedExtensions) {
  return (req, res, next) => {
    if (!allowedExtensions.has(path.extname(req.path).toLowerCase())) {
      return res.status(404).end();
    }
    return next();
  };
}

function buildStaticPageMetadata({ routePath, requestSiteUrl, manifestEntry }) {
  const normalizedSiteUrl = normalizeSiteUrl(requestSiteUrl);
  const normalizedRoutePath = routePath === "/" ? "/" : String(routePath || "").replace(/\/+$/, "");
  const canonicalUrl = `${normalizedSiteUrl}${normalizedRoutePath}`;

  return {
    title: manifestEntry.title,
    description: manifestEntry.description,
    canonicalUrl,
    imageUrl: `${normalizedSiteUrl}${DEFAULT_SOCIAL_IMAGE}`,
  };
}

async function startServer() {
  config.validateConfig(config);
  const publisherTargetConfig = { ...config };
  const runtimeRoots = resolveRuntimeRoots(config.STATIC_ROOT, config.IMPORT_STAGING_ROOT);
  config.STATIC_ROOT = runtimeRoots.staticRoot;
  config.IMPORT_STAGING_ROOT = runtimeRoots.stagingRoot;
  const publicationRecovery = recoverCatalogPublication(config.STATIC_ROOT);
  const { validateDiscoveryProps } = await import("../shared/app/discovery-analytics.js");
  const homePageConfig = await import("../shared/app/home-config.js");
  const publicPageManifest = config.SERVE_STATIC
    ? JSON.parse(fs.readFileSync(path.join(config.STATIC_ROOT, "site-src", "page-manifest.json"), "utf8"))
    : [];
  if (config.SERVE_STATIC && !Array.isArray(publicPageManifest)) {
    throw new Error("The generated page manifest must be a JSON array.");
  }
  const publicPageManifestByFile = new Map(
    publicPageManifest
      .filter((entry) => entry && typeof entry.output === "string")
      .map((entry) => [entry.output, entry]),
  );
  const legacyRedirects = config.SERVE_STATIC
    ? JSON.parse(fs.readFileSync(path.join(config.STATIC_ROOT, "shared", "config", "legacy-redirects.json"), "utf8"))
    : [];
  const app = express();
  const releaseMetadata = readReleaseMetadata(config.STATIC_ROOT);
  const assetVersions = new Map();
  function getAssetVersion(relativePath) {
    const absolutePath = path.join(config.STATIC_ROOT, relativePath);
    try {
      const stat = fs.statSync(absolutePath);
      const cached = assetVersions.get(relativePath);
      if (cached?.size === stat.size && cached.mtimeMs === stat.mtimeMs && cached.ctimeMs === stat.ctimeMs && cached.ino === stat.ino) return cached.version;
      const version = hashPublicFile(config.STATIC_ROOT, relativePath);
      assetVersions.set(relativePath, { size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, ino: stat.ino, version });
      return version;
    } catch (_error) {
      assetVersions.delete(relativePath);
      return "";
    }
  }
  const state = {
    catalog: [],
    publicCatalog: [],
    publicRuntimeCatalog: [],
    publicSearchIndex: [],
    showById: new Map(),
    showByLowerId: new Map(),
    collectionById: new Map(),
    collectionByLowerId: new Map(),
    entityByLowerId: new Map(),
    sitemapDocuments: new Map(),
    publicReferenceManifest: null,
    entities: [],
    entityGraph: { schema: "echo-archives/entity-graph/v1", entities: [], shows: [], edges: [], entityConnections: [] },
    collections: [],
    runtimeEvidence: [],
    archiveStats: null,
    archiveContext: null,
    siteHelpContext: null,
    similarityIndex: null,
    showsVersion: "",
    collectionsVersion: "",
    searchIndexVersion: "",
    runtimeEvidenceVersion: "",
    archiveStatsVersion: "",
    publicDataRevision: "",
    publicDataHealthy: true,
    databaseBusyUntil: 0,
  };
  let publicStateRefreshPromise = null;
  let publicStateRetryAt = 0;
  let lastPublicDataCheckAt = 0;

  async function reloadState() {
    const startingRevision = getPublicDataRevision(config.STATIC_ROOT);
    const catalog = await loadCatalog(config.STATIC_ROOT);
    applyGeneratedCoverVariants(config.STATIC_ROOT, catalog);
    const publicCatalog = catalog.filter((show) => show.status === "published");
    const publicRuntimeCatalog = publicCatalog.map(serializeRuntimeShow);
    const publicSearchIndex = publicCatalog.map(createSearchIndexRecord);
    const runtimeEvidence = publicCatalog.map(createRuntimeEvidenceRecord);
    const collections = loadCollections(config.STATIC_ROOT, new Set(catalog.map((show) => show.id)));
    const archiveStats = buildArchiveStats(publicCatalog, collections);
    const similarityIndex = createSimilarityIndex({ shows: publicCatalog, collections });
    const archiveContext = await loadArchiveContext(config.STATIC_ROOT, catalog, collections);
    const siteHelpContext = loadSiteHelpContext({ catalog: publicCatalog, collections, archiveContext });
    siteHelpContext.publicPages = loadPublicPageKnowledge(config.STATIC_ROOT);

    const entities = archiveContext.entities;
    const entityGraph = buildEntityGraphData({ shows: publicCatalog, entities });
    const showById = new Map(publicCatalog.map((show) => [show.id, show]));
    const collectionById = new Map(collections.map((collection) => [collection.id, collection]));
    const sitemapDocuments = buildSitemapDocuments({ siteUrl: config.SITE_URL, catalog: publicCatalog, collections, entities });
    const publicReferenceManifest = buildPublicReferenceManifest({ siteUrl: config.SITE_URL, catalog: publicCatalog, collections, entities });
    const completedRevision = getPublicDataRevision(config.STATIC_ROOT);
    if (startingRevision !== completedRevision) {
      throw new Error("Public catalogue files changed during reload.");
    }

    state.entities = entities;
    state.entityGraph = entityGraph;
    state.catalog = catalog;
    state.publicCatalog = publicCatalog;
    state.publicRuntimeCatalog = publicRuntimeCatalog;
    state.publicSearchIndex = publicSearchIndex;
    state.showById = showById;
    state.showByLowerId = new Map(publicCatalog.map((show) => [show.id.toLowerCase(), show]));
    state.collectionById = collectionById;
    state.collectionByLowerId = new Map(collections.map((collection) => [collection.id.toLowerCase(), collection]));
    state.entityByLowerId = new Map(entities.map((entity) => [entity.id.toLowerCase(), entity]));
    state.sitemapDocuments = sitemapDocuments;
    state.publicReferenceManifest = publicReferenceManifest;
    state.runtimeEvidence = runtimeEvidence;
    state.archiveStats = archiveStats;
    state.collections = collections;
    state.similarityIndex = similarityIndex;
    state.archiveContext = archiveContext;
    state.siteHelpContext = siteHelpContext;
    state.showsVersion = hashPublicData(state.publicRuntimeCatalog);
    state.collectionsVersion = hashPublicData(state.collections);
    state.searchIndexVersion = hashPublicData(state.publicSearchIndex);
    state.runtimeEvidenceVersion = hashPublicData(state.runtimeEvidence);
    state.archiveStatsVersion = hashPublicData(state.archiveStats);
    state.publicDataRevision = completedRevision;
    state.publicDataHealthy = true;
    publicStateRetryAt = 0;
  }

  async function refreshStateIfPublicDataChanged() {
    const now = Date.now();
    if (now - lastPublicDataCheckAt < 1000) return;
    lastPublicDataCheckAt = now;
    const revision = getPublicDataRevision(config.STATIC_ROOT);
    if (revision === state.publicDataRevision) {
      state.publicDataHealthy = true;
      return;
    }
    if (Date.now() < publicStateRetryAt) return;

    if (!publicStateRefreshPromise) {
      publicStateRefreshPromise = reloadState()
        .catch((error) => {
          state.publicDataHealthy = false;
          publicStateRetryAt = Date.now() + 5000;
          console.error(JSON.stringify({ level: "error", event: "public_catalogue_reload_failed", error: error.message || String(error) }));
        })
        .finally(() => { publicStateRefreshPromise = null; });
    }

    await publicStateRefreshPromise;
  }

  await reloadState();
  const publicDiscovery = createPublicDiscoveryService({
    siteUrl: config.SITE_URL,
    getShows: () => state.publicCatalog,
    getPublicShows: () => state.publicRuntimeCatalog,
    getCollections: () => state.collections,
    getEntities: () => state.entities,
    getEntityGraph: () => state.entityGraph,
    getArchiveStats: () => state.archiveStats,
    getSimilarityIndex: () => state.similarityIndex,
  });
  const publicApiRateLimiter = createPublicRateLimiter({ limit: 120, windowMs: 60000, apiVersion: "1" });
  const publicMcpRateLimiter = createPublicRateLimiter({ limit: 60, windowMs: 60000 });
  let openApiSpec = null;
  try {
    openApiSpec = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "docs", "developers", "openapi.json"), "utf8"));
    openApiSpec.servers = [{ url: new URL(config.SITE_URL).origin }];
  } catch (error) {
    console.error(JSON.stringify({ level: "error", event: "public_openapi_unavailable", message: error.message || String(error) }));
  }
  const database = openDatabase(config.DB_PATH, {
    onMigrationsComplete: (config.IS_STAGING || process.env.ECHO_RESTORE_DRILL === "true")
      ? (durationMs) => console.log(JSON.stringify({
        level: "info",
        event: "startup_migrations_complete",
        migrationLockDurationMs: Math.round(durationMs),
      }))
      : undefined,
  });
  const analyticsStore = createAnalyticsStore({
    db: database,
    secret: config.ANALYTICS_HMAC_SECRET,
    validateClientEvent: validateDiscoveryProps,
    retentionDays: config.ANALYTICS_RETENTION_DAYS,
    collections: state.collections,
    popularityEligibilityEnabled: config.POPULARITY_EVENT_ELIGIBILITY_ENABLED,
  });
  const analyticsAbuseGuard = analyticsStore.enabled
    ? createAnalyticsAbuseGuard({
        secret: config.ANALYTICS_HMAC_SECRET,
        sourceRequestsPerMinute: config.ANALYTICS_SOURCE_REQUESTS_PER_MINUTE,
        sourceEventsPerMinute: config.ANALYTICS_SOURCE_EVENTS_PER_MINUTE,
        globalEventsPerMinute: config.ANALYTICS_GLOBAL_EVENTS_PER_MINUTE,
        maxTrackedSources: config.ANALYTICS_MAX_TRACKED_SOURCES,
      })
    : null;
  const discordNotificationDispatcher = createDiscordNotificationDispatcher({
    db: database,
    webhookUrl: config.ECHO_DISCORD_WEBHOOK_URL,
    siteUrl: config.SITE_URL,
    analyticsStore,
  });
  discordNotificationDispatcher.start();
  const popularityService = createPopularityService({
    analyticsStore,
    getCatalog: () => state.publicCatalog,
  });
  const rateLimitStore = createRateLimitStore({ db: database });
  const rateLimitService = createRateLimitService({
    store: rateLimitStore,
    policies: {
      chat: {
        windowMs: config.CHAT_RATE_LIMIT_WINDOW_MS,
        max: config.CHAT_RATE_LIMIT_MAX,
      },
      community: {
        windowMs: config.COMMUNITY_WRITE_WINDOW_MS,
        max: config.COMMUNITY_WRITE_MAX,
      },
      submissions: {
        windowMs: config.SUBMISSION_RATE_LIMIT_WINDOW_MS,
        max: config.SUBMISSION_RATE_LIMIT_MAX,
      },
      "maintainer-login": {
        windowMs: config.MAINTAINER_LOGIN_WINDOW_MS,
        max: config.MAINTAINER_LOGIN_MAX,
      },
      analytics: {
        windowMs: config.ANALYTICS_RATE_LIMIT_WINDOW_MS,
        max: config.ANALYTICS_RATE_LIMIT_MAX,
      },
    },
  });
  const communityStore = createCommunityStore({
    db: database,
    catalog: state.publicCatalog,
    minPublicRatings: config.COMMUNITY_MIN_PUBLIC_RATINGS,
  });
  const submissionStore = createSubmissionStore({ db: database });
  const publishedListenerReviewStore = createPublishedListenerReviewStore({ db: database });
  const importStore = createImportStore({ db: database });
  if (publicationRecovery?.pendingDatabaseRecovery) {
    importStore.restorePublicationSnapshot(publicationRecovery.pendingDatabaseRecovery);
    completeCatalogPublicationRecovery(config.STATIC_ROOT);
  }
  const collectionStore = createCollectionStore({ db: database });
  const turnstileService = createTurnstileService({
    enabled: config.COMMUNITY_TURNSTILE_ENABLED,
    secretKey: config.COMMUNITY_TURNSTILE_SECRET_KEY,
    endpoint: config.COMMUNITY_TURNSTILE_VERIFY_URL,
    timeoutMs: config.COMMUNITY_TURNSTILE_TIMEOUT_MS,
  });
  const communityService = createCommunityService({
    store: communityStore,
    rateLimiter: rateLimitService,
    turnstile: turnstileService,
    voterHashSecret: config.COMMUNITY_VOTER_HASH_SECRET,
    abuseRetentionDays: config.COMMUNITY_ABUSE_RETENTION_DAYS,
    maxSummaryIds: config.COMMUNITY_SUMMARY_MAX_IDS,
  });
  const submissionService = createSubmissionService({
    store: submissionStore,
    knownShows: state.publicCatalog,
    rateLimiter: rateLimitService,
    requireLegalAcknowledgement: true,
  });
  const publishedListenerReviewService = createPublishedListenerReviewService({
    store: publishedListenerReviewStore,
    submissionStore,
    communityStore,
    rateLimiter: rateLimitService,
    voterHashSecret: config.COMMUNITY_VOTER_HASH_SECRET,
    abuseRetentionDays: config.COMMUNITY_ABUSE_RETENTION_DAYS,
    minimumPublicRatings: config.COMMUNITY_MIN_PUBLIC_RATINGS,
    maxSummaryIds: config.COMMUNITY_SUMMARY_MAX_IDS,
    knownShowIds: new Set(state.publicCatalog.map((show) => show.id)),
  });
  let publisherLockProvider = null;
  const dataRetentionService = createDataRetentionService({
    communityStore,
    rateLimitStore,
    submissionStore,
    analyticsStore,
    importStore,
    importRuntimeRoot: config.STATIC_ROOT,
    withPublisherLock: (callback) => {
      if (typeof publisherLockProvider !== "function") throw new Error("The importer publication lock is not available yet.");
      return publisherLockProvider(callback);
    },
    policy: {
      communityAbuseRetentionDays: config.COMMUNITY_ABUSE_RETENTION_DAYS,
      communityProfileMetadataRetentionDays: config.COMMUNITY_PROFILE_METADATA_RETENTION_DAYS,
      communityOrphanProfileRetentionDays: config.COMMUNITY_ORPHAN_PROFILE_RETENTION_DAYS,
      submissionNetworkDataRetentionDays: config.SUBMISSION_NETWORK_DATA_RETENTION_DAYS,
      submissionPersonalDataRetentionDays: config.SUBMISSION_PERSONAL_DATA_RETENTION_DAYS,
      importSubmissionCopyRetentionEnabled: config.IMPORT_SUBMISSION_COPY_RETENTION_ENABLED,
      analyticsRetentionDays: config.ANALYTICS_RETENTION_DAYS,
      rateLimitWindows: {
        chat: config.CHAT_RATE_LIMIT_WINDOW_MS,
        community: config.COMMUNITY_WRITE_WINDOW_MS,
        submissions: config.SUBMISSION_RATE_LIMIT_WINDOW_MS,
        "maintainer-login": config.MAINTAINER_LOGIN_WINDOW_MS,
      },
    },
  });
  let dataRetentionRunInProgress = false;
  async function runDataRetention() {
    if (dataRetentionRunInProgress) return;
    dataRetentionRunInProgress = true;
    try {
      const result = await dataRetentionService.run();
      const rateLimitRows = Object.values(result.rateLimitRowsPruned).reduce((sum, count) => sum + count, 0);
      const totalRows = rateLimitRows +
        result.community.abuseRowsPruned +
        result.community.ratingEventsPruned +
        result.community.ratingAbuseHashesRedacted +
        result.community.profileMetadataRedacted +
        result.community.orphanProfilesDeleted +
        result.submissions.networkRowsRedacted +
        result.submissions.submissionsDeleted +
        result.submissions.publishedSubmissionRowsRedacted +
        result.submissions.idempotencyRowsExpired +
        result.submissions.idempotencyRowsRedacted +
        result.importCopies.redactedCandidates +
        result.analytics.eventsDeleted +
        result.analytics.visitorsDeleted;
      const importerCleanupDeferred = result.importCopies.skippedReason
        && result.importCopies.skippedReason !== "disabled";
      if (totalRows > 0 || importerCleanupDeferred) {
        console.log(JSON.stringify({ level: "info", event: "privacy_retention_cleanup", result }));
      }
    } catch (error) {
      console.error(JSON.stringify({
        level: "error",
        event: "privacy_retention_cleanup_failed",
        error: error.message || String(error),
      }));
    } finally {
      dataRetentionRunInProgress = false;
    }
  }
  async function syncLiveCatalogState() {
    await reloadState();
    analyticsStore.setCollections(state.collections);
    communityStore.syncCatalog(state.publicCatalog);
    submissionService.setKnownShows(state.publicCatalog);
    publishedListenerReviewService.setKnownShowIds(new Set(state.publicCatalog.map((show) => show.id)));
  }
  const collectionService = createCollectionService({
    store: collectionStore,
    staticRoot: config.STATIC_ROOT,
    config,
    onPublished: syncLiveCatalogState,
  });
  const refreshCollectionsForCatalogChange = async ({ showIds = [] } = {}) => {
    await collectionService.refreshForShows(showIds, "catalogue-automation", { joinExistingPublication: true });
    await syncLiveCatalogState();
  };
  const importService = createImportService({
    store: importStore,
    staticRoot: config.STATIC_ROOT,
    config,
    onPublished: refreshCollectionsForCatalogChange,
  });
  publisherLockProvider = importService.withPublisherLock;
  startDataRetentionScheduler({
    enabled: config.DATA_RETENTION_CLEANUP_ENABLED,
    run: runDataRetention,
    intervalMs: config.DATA_RETENTION_CLEANUP_INTERVAL_MS,
  });
  const echoPublisher = createEchoPublisher({
    service: importService,
    store: importStore,
    staticRoot: publisherTargetConfig.STATIC_ROOT,
    config: publisherTargetConfig,
    getLiveCatalog: () => state.publicCatalog,
    enforceProductionTarget: publisherTargetConfig.DEPLOYMENT_ENV === "production",
  });
  const publisherControl = config.DEPLOYMENT_ENV === "production"
    ? createEchoPublisherControlServer({ publisher: echoPublisher })
    : null;
  const elevationService = createElevationService({
    staticRoot: config.STATIC_ROOT,
    importService,
    onPublished: refreshCollectionsForCatalogChange,
  });
  const maintainerAuth = createMaintainerAuth(config, { db: database });

  function getAnalyticsRequestContext(req) {
    return {
      visitorId: req.get("x-echo-analytics-visitor") || "",
      sessionId: req.get("x-echo-analytics-session") || "",
      eventId: req.get("x-echo-analytics-event-id") || "",
      pagePath: req.get("x-echo-analytics-path") || "",
      source: req.get("x-echo-analytics-source") || "",
    };
  }

  function getHealthPayload({ detailed = false } = {}) {
    try {
      database.prepare("SELECT 1 AS ready").get();
      if (!state.publicDataHealthy || Date.now() < state.databaseBusyUntil) {
        return { ok: false, status: "degraded" };
      }
      const payload = { ok: true, status: "ok" };
      if (!detailed) {
        return payload;
      }

      const journalMode = String(database.pragma("journal_mode", { simple: true }) || "").toUpperCase();
      const synchronousCode = Number(database.pragma("synchronous", { simple: true }));
      const synchronous =
        {
          0: "OFF",
          1: "NORMAL",
          2: "FULL",
          3: "EXTRA",
        }[synchronousCode] || `UNKNOWN(${synchronousCode})`;

      return {
        ...payload,
        service: "echo-archives",
        environment: config.DEPLOYMENT_ENV,
        release: releaseMetadata,
        catalogCount: state.publicCatalog.length,
        collectionCount: state.collections.length,
        durability: {
          journalMode,
          synchronous,
        },
        features: {
          communityRatingWrites: Boolean(config.COMMUNITY_RATING_WRITES_ENABLED),
          maintainerReview: maintainerAuth.enabled,
          accessLogs: Boolean(config.ACCESS_LOG_ENABLED),
        },
        discordNotifications: discordNotificationDispatcher.getStatus(),
      };
    } catch (_error) {
      return {
        ok: false,
        status: "unhealthy",
      };
    }
  }

  function sendHealth(res, { detailed = false } = {}) {
    const payload = getHealthPayload({ detailed });
    return res.status(payload.ok ? 200 : 503).json(payload);
  }

  config.getConfigWarnings(config).forEach((warning) => console.warn(warning));

  const applyRuntimeSiteConfig = (html, nonce = "", { publicAnalyticsEnabled = config.PUBLIC_ANALYTICS_ENABLED } = {}) => {
    const configured = injectRuntimeSiteConfig(html, {
      publicAnalyticsEnabled,
      libraryAnalyticsEnabled: config.LIBRARY_ANALYTICS_ENABLED,
      archivistEnabled: config.ARCHIVIST_ENABLED,
      homeCardHoverExpandEnabled: config.HOME_CARD_HOVER_EXPAND_ENABLED,
      siteUrl: config.SITE_URL,
      showsVersion: state.showsVersion,
      collectionsVersion: state.collectionsVersion,
      searchIndexVersion: state.searchIndexVersion,
      runtimeEvidenceVersion: state.runtimeEvidenceVersion,
      archiveStatsVersion: state.archiveStatsVersion,
      nonce,
    });
    return config.IS_STAGING ? injectNoIndex(configured) : configured;
  };

  const renderErrorPage = (req, fileName) => {
    const isServerError = fileName === "500.html";
    const metadata = {
      title: `${isServerError ? "Server Error" : "Page Not Found"} - The Echo Archives`,
      description: isServerError
        ? "The Echo Archives encountered an unexpected server error."
        : "The requested Echo Archives page could not be found.",
      imageUrl: `${normalizeSiteUrl(config.SITE_URL)}${DEFAULT_SOCIAL_IMAGE}`,
      imageAlt: "The Echo Archives social preview",
    };
    let template;
    try {
      template = fs.readFileSync(path.join(config.STATIC_ROOT, fileName), "utf8");
    } catch (error) {
      console.error(JSON.stringify({ level: "error", event: "error_page_unavailable", requestId: req.requestId, code: error.code }));
      return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow,noarchive"><title>${metadata.title}</title></head><body><h1>${isServerError ? "Server Error" : "Page Not Found"}</h1><p>${metadata.description}</p></body></html>`;
    }
    return applyRuntimeSiteConfig(injectNoIndex(injectPageMetadata(template, metadata)), req.cspNonce);
  };

  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY);
  app.use((req, res, next) => {
    req.requestId = crypto.randomUUID();
    res.set("X-Request-ID", req.requestId);
    next();
  });
  app.use(
    createAccessObservability({
      enabled: config.ACCESS_LOG_ENABLED,
      secret: config.ACCESS_LOG_HMAC_SECRET,
    }),
  );
  app.use(applySecurityHeaders);
  app.use((req, res, next) => {
    // Reject scraper-generated URL explosions before catalogue refresh, JSON
    // parsing, route lookup, or a database call.
    if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(req.method)) {
      res.set({ "Allow": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS", "Cache-Control": "no-store" });
      return res.status(405).json({ error: "Method not allowed." });
    }
    const url = req.url || "";
    if (Buffer.byteLength(url) > 8192) {
      res.set("Cache-Control", "no-store");
      return res.status(414).json({ error: "Request URL is too long." });
    }
    const queryStart = url.indexOf("?");
    if (queryStart >= 0 && (url.slice(queryStart + 1).match(/&/g) || []).length >= 100) {
      res.set("Cache-Control", "no-store");
      return res.status(400).json({ error: "Too many query parameters." });
    }
    return next();
  });
  app.use((_req, res, next) => {
    if (config.IS_STAGING) {
      res.set("X-Echo-Environment", "staging");
      res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    }
    next();
  });
  app.use((_req, res, next) => {
    res.set("Cache-Control", "no-cache");
    next();
  });
  app.use(async (_req, _res, next) => {
    try {
      await refreshStateIfPublicDataChanged();
      next();
    } catch (error) {
      next(error);
    }
  });
  app.use("/api", (req, res, next) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && Date.now() < state.databaseBusyUntil) {
      res.set({ "Retry-After": "1", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive" });
      return res.status(503).json({ error: "Database temporarily busy. Retry shortly." });
    }
    next();
  });
  app.use("/api/analytics", (req, res, next) => {
    if (!config.ANALYTICS_INGEST_HARDENING_ENABLED || !analyticsAbuseGuard || req.method !== "POST" || maintainerAuth.hasSession(req)) {
      return next();
    }
    const requestLimit = analyticsAbuseGuard.beginRequest(req.ip || "unknown");
    if (!requestLimit.allowed) {
      res.set({ "Retry-After": String(requestLimit.retryAfterSeconds), "Cache-Control": "no-store" });
      return res.status(429).json({ error: "Analytics request limit reached." });
    }
    req.analyticsGuardRequestLimitChecked = true;
    return next();
  });
  app.use(express.json({ limit: "24kb" }));
  app.use("/api", (_req, res, next) => {
    res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    res.set("Cache-Control", "no-store");
    next();
  });

  app.use("/api/v1", createPublicApiRouter({
    discovery: publicDiscovery,
    rateLimiter: publicApiRateLimiter,
    openApiSpec,
    siteUrl: config.SITE_URL,
  }));
  app.use(createPublicDistributionRouter({
    discovery: publicDiscovery,
    getShows: () => state.publicCatalog,
    getCollections: () => state.collections,
    siteUrl: config.SITE_URL,
  }));
  app.use("/embed", createEmbedRouter({ discovery: publicDiscovery, getCollections: () => state.collections, siteUrl: config.SITE_URL }));
  app.use("/mcp", createMcpRouter({
    discovery: publicDiscovery,
    siteUrl: config.SITE_URL,
    rateLimiter: publicMcpRateLimiter,
    localDevelopment: ["development", "test"].includes(config.DEPLOYMENT_ENV),
  }));

  app.get("/api/health", (_req, res) => {
    res.set("Cache-Control", "no-store");
    return sendHealth(res);
  });

  function receiveAnalyticsEvents(req, res, events) {
    if (!analyticsStore.enabled) {
      return res.status(204).end();
    }

    const userAgent = req.get("user-agent") || "";
    const internal = maintainerAuth.hasSession(req);
    const requestContext = getAnalyticsRequestContext(req);
    if (internal) {
      return res.status(204).end();
    }

    if (!config.LIBRARY_ANALYTICS_ENABLED) {
      events = events.filter((event) => (
        !event || typeof event !== "object" || !LIBRARY_ANALYTICS_EVENT_NAMES.has(event.eventName)
      ));
      if (!events.length) return res.status(204).end();
    }

    if (config.ANALYTICS_INGEST_HARDENING_ENABLED && analyticsAbuseGuard) {
      if (!req.analyticsGuardRequestLimitChecked) {
        const requestLimit = analyticsAbuseGuard.beginRequest(req.ip || "unknown");
        if (!requestLimit.allowed) {
          res.set({ "Retry-After": String(requestLimit.retryAfterSeconds), "Cache-Control": "no-store" });
          return res.status(429).json({ error: "Analytics request limit reached." });
        }
      }
      const keys = new Set(["eventId", "eventName", "pagePath", "properties"]);
      const normalizedEvents = events.map((event) => {
        if (!event || typeof event !== "object" || Array.isArray(event)) return null;
        if (Object.keys(event).some((key) => !keys.has(key))) return null;
        if (typeof event.eventId !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(event.eventId)) return null;
        if (typeof event.eventName !== "string" || !DISCOVERY_EVENT_NAMES.has(event.eventName)) return null;
        const pathCandidate = typeof event.pagePath === "string" ? event.pagePath : requestContext.pagePath;
        const pagePath = normalizePagePath(pathCandidate);
        if (!pagePath || pagePath.length > 240) return null;
        if (!event.properties || typeof event.properties !== "object" || Array.isArray(event.properties)) return null;
        if (Object.getPrototypeOf(event.properties) !== Object.prototype) return null;
        const properties = validateDiscoveryProps(event.eventName, event.properties);
        if (!properties || typeof properties !== "object" || Array.isArray(properties)) return null;
        return { eventId: event.eventId, eventName: event.eventName, pagePath, properties };
      });
      if (!normalizedEvents.length || normalizedEvents.some((event) => !event)) {
        analyticsAbuseGuard.noteInvalidRequest(events.length);
        return res.status(400).json({ error: "Analytics event payload is invalid." });
      }
      const eventLimit = analyticsAbuseGuard.admitBatch(req.ip || "unknown", normalizedEvents.length);
      if (!eventLimit.allowed) {
        res.set({ "Retry-After": String(eventLimit.retryAfterSeconds), "Cache-Control": "no-store" });
        return res.status(429).json({ error: "Analytics ingestion capacity is temporarily full." });
      }

      const decision = analyticsAbuseGuard.observeBatch({
        sourceAddress: req.ip || "unknown",
        events: normalizedEvents,
        visitorId: requestContext.visitorId,
        sessionId: requestContext.sessionId,
        userAgent,
      });
      const receivedAt = new Date();
      try {
        const classifiedEvents = normalizedEvents.map((event, index) => {
          const classification = decision.classifications[index];
          return {
            ...requestContext,
            eventId: event.eventId,
            eventName: event.eventName,
            pagePath: event.pagePath,
            properties: event.properties,
            occurredAt: receivedAt,
            trafficClass: classification.trafficClass,
            reasonCodes: classification.reasonCodes,
            popularityEligible: classification.eligible,
            policyVersion: analyticsAbuseGuard.policyVersion,
            internal,
          };
        });
        analyticsStore.recordClassifiedClientEvents(classifiedEvents);
        analyticsStore.promoteEventsToHighConfidence(
          decision.promoteEventIds,
          ["rolling_minute_broad_catalogue_traversal", "high_one_page_session_ratio"],
          analyticsAbuseGuard.policyVersion,
        );
      } catch (error) {
        console.error(JSON.stringify({
          level: "warn",
          event: "analytics_event_failed",
          requestId: req.requestId,
          error: error.message || String(error),
        }));
        return res.status(503).json({ error: "Analytics ingestion is temporarily unavailable." });
      }
      return res.status(204).end();
    }

    if (analyticsStore.requestShouldBeIgnored({ userAgent, internal })) return res.status(204).end();

    try {
      rateLimitService.check("analytics", req.ip || "");
      for (const event of events) {
        analyticsStore.recordClientEvent({
          ...getAnalyticsRequestContext(req),
          eventId: typeof event?.eventId === "string" ? event.eventId : "",
          eventName: typeof event?.eventName === "string" ? event.eventName : "",
          properties: event?.properties,
          userAgent,
          internal,
        });
      }
    } catch (error) {
      if (error?.statusCode !== 429) {
        console.error(JSON.stringify({
          level: "warn",
          event: "analytics_event_failed",
          requestId: req.requestId,
          error: error.message || String(error),
        }));
      }
    }

    return res.status(204).end();
  }

  function rejectAnalyticsPayload(req, res, statusCode, message, eventCount = 0) {
    if (config.ANALYTICS_INGEST_HARDENING_ENABLED && analyticsAbuseGuard) {
      if (!req.analyticsGuardRequestLimitChecked) {
        const requestLimit = analyticsAbuseGuard.beginRequest(req.ip || "unknown");
        if (!requestLimit.allowed) {
          res.set({ "Retry-After": String(requestLimit.retryAfterSeconds), "Cache-Control": "no-store" });
          return res.status(429).json({ error: "Analytics request limit reached." });
        }
      }
      analyticsAbuseGuard.noteInvalidRequest(eventCount);
    }
    return res.status(statusCode).json({ error: message });
  }

  app.post("/api/analytics/events", (req, res) => {
    const event = req.body;
    if (config.ANALYTICS_INGEST_HARDENING_ENABLED && analyticsAbuseGuard) {
      return receiveAnalyticsEvents(req, res, [event]);
    }
    if (!event || typeof event !== "object" || Array.isArray(event)) return res.status(400).end();
    return receiveAnalyticsEvents(req, res, [event]);
  });

  app.post("/api/analytics/events/batch", (req, res) => {
    const events = req.body?.events;
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).some((key) => key !== "events")) {
      return rejectAnalyticsPayload(req, res, 400, "Analytics batch payload is invalid.");
    }
    if (!Array.isArray(events) || events.length > 100) return rejectAnalyticsPayload(req, res, 413, "Analytics batch exceeds the supported event limit.", Array.isArray(events) ? events.length : 0);
    return receiveAnalyticsEvents(req, res, events);
  });

  app.get("/api/popularity/scores", (_req, res, next) => {
    try {
      const cacheControl = "public, max-age=60, stale-while-revalidate=60";
      res.set({
        "Cache-Control": cacheControl,
        "CDN-Cache-Control": cacheControl,
        "X-Robots-Tag": "noindex, nofollow, noarchive",
      });
      return res.json(popularityService.getScores());
    } catch (error) {
      return next(error);
    }
  });

  if (process.env.ENABLE_TEST_ERROR_ROUTES === "true") {
    app.get("/__test/boom", () => {
      throw new Error("Intentional test route failure.");
    });

    app.get("/api/__test/boom", () => {
      throw new Error("Intentional API test route failure.");
    });
  }

  app.use(createPublicCatalogRouter({
    catalog: {
      getSitemapDocument: (name) => state.sitemapDocuments.get(name),
      getShows: () => ({ payload: state.publicRuntimeCatalog, version: state.showsVersion }),
      getShowById: (showId) => state.showById.get(showId),
      getArchiveStats: () => ({ payload: state.archiveStats, version: state.archiveStatsVersion }),
      getArchiveManifest: () => state.publicReferenceManifest,
      getCollections: () => ({ payload: state.collections, version: state.collectionsVersion }),
      getEntities: () => state.entities,
      getEntityGraph: () => state.entityGraph,
      getSearchIndex: () => ({ payload: state.publicSearchIndex, version: state.searchIndexVersion }),
      getRuntimeEvidence: () => ({ payload: state.runtimeEvidence, version: state.runtimeEvidenceVersion }),
    },
    siteUrl: config.SITE_URL,
    isStaging: config.IS_STAGING,
    setPublicCacheHeaders,
    hashPublicData,
  }));

  app.use(
    "/api/chat",
    createChatRouter({
      getCatalog: () => state.publicCatalog,
      getCollections: () => state.collections,
      getSiteHelpContext: () => state.siteHelpContext,
      config,
      rateLimiter: rateLimitService,
    }),
  );
  app.use(
    "/api/community",
    createCommunityRouter({
      communityService,
      config,
      rateLimiter: rateLimitService,
      analyticsStore,
      discordNotifications: discordNotificationDispatcher,
      getAnalyticsRequestContext,
      isInternalRequest: (req) => maintainerAuth.hasSession(req),
    }),
  );
  app.use(
    "/api/reviews",
    createPublishedListenerReviewRouter({
      reviewService: publishedListenerReviewService,
      config,
      analyticsStore,
      discordNotifications: discordNotificationDispatcher,
      getShowTitle: (showId) => state.showByLowerId.get(String(showId || "").toLowerCase())?.title || "",
      getShowHref: (showId) => state.showByLowerId.get(String(showId || "").toLowerCase())?.href || "",
      getAnalyticsRequestContext,
      isInternalRequest: (req) => maintainerAuth.hasSession(req),
    }),
  );
  app.use(
    "/api/submissions",
    createSubmissionRouter({
      submissionService,
      analyticsStore,
      discordNotifications: discordNotificationDispatcher,
      getShowHref: (showId) => state.showByLowerId.get(String(showId || "").toLowerCase())?.href || "",
      getAnalyticsRequestContext,
      isInternalRequest: (req) => maintainerAuth.hasSession(req),
    }),
  );
  app.use(
    createMaintainerRouter({
      auth: maintainerAuth,
      staticRoot: config.STATIC_ROOT,
      submissionService,
      publishedListenerReviewService,
      importService,
      elevationService,
      collectionService,
      rateLimiter: rateLimitService,
      analyticsStore,
      analyticsAbuseGuard,
      popularityService,
    }),
  );

  if (config.SERVE_STATIC) {
    const runtimePrerenderCache = new Map();
    const publicPageRenderCache = new RuntimePageCache({ maxEntries: 160, maxBytes: 16 * 1024 * 1024 });

    function readPublicPageTemplate(fileName) {
      return fs.readFileSync(path.join(config.STATIC_ROOT, fileName), "utf8");
    }

    function renderRuntimePrerender(fileName, template, renderer) {
      const cacheKey = `${state.publicDataRevision}:${fileName}`;
      for (const existingKey of runtimePrerenderCache.keys()) {
        if (!existingKey.startsWith(`${state.publicDataRevision}:`)) {
          runtimePrerenderCache.delete(existingKey);
        }
      }
      const cached = runtimePrerenderCache.get(cacheKey);
      if (cached) return cached;

      const rendered = renderer(template);
      runtimePrerenderCache.set(cacheKey, rendered);
      return rendered;
    }

    const resolveEntityAliasTarget = (routePath, req) => {
      const id = typeof req.query.id === "string" ? req.query.id.trim() : "";
      if (routePath === "/show") {
        const show = id
          ? state.showByLowerId.get(id.toLowerCase())
          : null;
        return show ? buildShowPath(show.id) : id ? "" : routePath;
      }
      if (routePath === "/collection") {
        const collection = id
          ? state.collectionByLowerId.get(id.toLowerCase())
          : null;
        return collection
          ? buildCollectionPath(collection.id)
          : id
            ? ""
            : routePath;
      }
      const queryIndex = req.url.indexOf("?");
      const search = queryIndex >= 0 ? req.url.slice(queryIndex) : "";
      return `${routePath}${search}`;
    };

    app.use((req, res, next) => {
      if ((req.method !== "GET" && req.method !== "HEAD") || req.path === "/" || !req.path.endsWith("/")) {
        return next();
      }
      const queryIndex = req.url.indexOf("?");
      const search = queryIndex >= 0 ? req.url.slice(queryIndex) : "";
      return res.redirect(301, `${req.path.replace(/\/+$/, "")}${search}`);
    });

    app.use((req, res, next) => {
      const redirectPath = PUBLIC_ROUTE_REDIRECTS.get(req.path) || PUBLIC_ROUTE_REDIRECTS.get(req.path.toLowerCase());
      if (!redirectPath) {
        return next();
      }

      const target = resolveEntityAliasTarget(redirectPath, req);
      return target ? res.redirect(301, target) : next();
    });

    app.get(["/contact", "/contact.html"], (_req, res) => res.redirect(302, CONTACT_URL));

    for (const routePath of PUBLIC_PAGE_FILES.keys()) {
      if (routePath === "/") continue;
      app.get(`${routePath}/index.html`, (req, res) => {
        const target = resolveEntityAliasTarget(routePath, req);
        return target ? res.redirect(301, target) : res.status(404).type("html").send(renderErrorPage(req, "404.html"));
      });
    }

    const legacyRedirectMap = new Map(
      (Array.isArray(legacyRedirects) ? legacyRedirects : [])
        .filter((entry) => entry?.path && entry?.target)
        .map((entry) => [String(entry.path).replace(/^\/+/, ""), entry.target]),
    );
    app.use((req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        return next();
      }

      let decodedPath;
      try {
        decodedPath = decodeURIComponent(req.path).replace(/^\/+/, "");
      } catch (_error) {
        return next();
      }

      const target = legacyRedirectMap.get(decodedPath);
      if (!target) return next();
      let normalizedTarget = target;
      try {
        const targetUrl = new URL(target, config.SITE_URL);
        const id = targetUrl.searchParams.get("id") || "";
        if (targetUrl.pathname === "/show" && state.showById.has(id)) {
          normalizedTarget = buildShowPath(id);
        } else if (targetUrl.pathname === "/collection" && state.collectionById.has(id)) {
          normalizedTarget = buildCollectionPath(id);
        }
      } catch (_error) {
        // Keep the explicitly configured local target when it cannot be parsed.
      }
      return res.redirect(301, normalizedTarget);
    });

    const sendEntityPage = (req, res, entity = null) => {
      markNegotiatedResponse(res);
      const query = !entity && typeof req.query.q === "string" ? req.query.q.trim().slice(0, 200) : "";
      const entityType = !entity && typeof req.query.type === "string" ? req.query.type.trim().slice(0, 40) : "";
      const sort = !entity && typeof req.query.sort === "string" ? req.query.sort.trim().slice(0, 40) : "";
      const isNoIndex = Object.keys(req.query).length || (entity && !isIndexableEntity(entity, state.publicCatalog));
      if (prefersMarkdown(req.get("accept"))) {
        if (isNoIndex) {
          res.set("X-Robots-Tag", "noindex, follow, noarchive");
        }
        res.set("Cache-Control", "no-cache");
        const markdown = entity
          ? renderEntityMarkdown({
              entity,
              entities: state.entities,
              shows: state.publicCatalog,
              collections: state.collections,
              siteUrl: config.SITE_URL,
            })
          : renderEntityDirectoryMarkdown({
              entities: state.entities,
              shows: state.publicCatalog,
              collections: state.collections,
              siteUrl: config.SITE_URL,
              query,
              entityType,
              sort,
            });
        return sendMarkdown(res, markdown);
      }

      publicPageRenderCache.retainRevision(state.publicDataRevision);
      const renderKey = `${state.publicDataRevision}:${JSON.stringify(["entity", entity?.id || "directory", query, entityType, sort])}`;
      let rendered = publicPageRenderCache.get(renderKey);
      if (rendered === undefined) {
        rendered = renderEntityPage(readPublicPageTemplate("creators.html"), { entity, entities: state.entities, shows: state.publicCatalog, collections: state.collections, siteUrl: config.SITE_URL, query, entityType, sort });
        if (isNoIndex) rendered = injectNoIndex(rendered, { follow: true });
        publicPageRenderCache.set(renderKey, rendered);
      }
      if (isNoIndex) {
        res.set("X-Robots-Tag", "noindex, follow, noarchive");
      }
      const shareCached = setPublicHtmlCacheHeaders(req, res, {
        eligible: entity ? isIndexableEntity(entity, state.publicCatalog) : !query && !entityType && !sort,
        negotiatedMarkdown: prefersMarkdown(req.get("accept")),
      });
      return res.type("html").send(applyRuntimeSiteConfig(rendered, shareCached ? "" : req.cspNonce));
    };
    app.get("/creators", (req, res) => {
      if (req.path !== "/creators") {
        const queryIndex = req.url.indexOf("?");
        const search = queryIndex >= 0 ? req.url.slice(queryIndex) : "";
        return res.redirect(301, `/creators${search}`);
      }
      return sendEntityPage(req, res);
    });
    app.get(["/creators/:entityId", "/creators/:entityId/index.html"], (req, res) => {
      const requestedEntityId = String(req.params.entityId || "");
      const entity = state.entityByLowerId.get(requestedEntityId.toLowerCase());
      const isCanonicalEntityPath = req.path === entityPath(req.params.entityId);
      if (!entity) {
        res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
        res.set("Cache-Control", "no-cache");
        if (isCanonicalEntityPath) {
          markNegotiatedResponse(res);
        }
        if (isCanonicalEntityPath && prefersMarkdown(req.get("accept"))) {
          return sendMarkdown(
            res,
            renderMissingMarkdown({
              description: "The requested Echo Archives creator page could not be found.",
              routePath: `/creators/${req.params.entityId}`,
              siteUrl: config.SITE_URL,
              title: "Creator not found - The Echo Archives",
            }),
            404,
          );
        }
        return res.status(404).type("html").send(renderErrorPage(req, "404.html"));
      }
      if (req.path !== entityPath(entity.id) || Object.keys(req.query).length) return res.redirect(301, entityPath(entity.id));
      return sendEntityPage(req, res, entity);
    });

    const renderCollectionPage = (req, res, collectionId) => {
      markNegotiatedResponse(res);
      const collection = state.collectionById.get(collectionId);

      if (!collection) {
        res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
        res.set("Cache-Control", "no-cache");
        if (prefersMarkdown(req.get("accept"))) {
          return sendMarkdown(
            res,
            renderMissingMarkdown({
              description: "The requested Echo Archives collection could not be found.",
              routePath: buildCollectionPath(collectionId),
              siteUrl: config.SITE_URL,
              title: "Collection not found - The Echo Archives",
            }),
            404,
          );
        }
        return res.status(404).type("html").send(renderErrorPage(req, "404.html"));
      }

      const showMap = state.showById;
      const collectionShows = (Array.isArray(collection.showIds) ? collection.showIds : [])
        .map((showId) => showMap.get(showId))
        .filter(Boolean);
      const anchorShow =
        collection.anchorShowId && showMap.has(collection.anchorShowId) ? showMap.get(collection.anchorShowId) : null;
      const recommendationView = buildCollectionRecommendationView({
        collection,
        collectionShows,
        anchorShow,
        allShows: state.publicCatalog,
        collections: state.collections,
        similarityIndex: state.similarityIndex,
      });
      const renderedCollectionShows = recommendationView?.recommendations?.map(({ show }) => show).filter(Boolean) || collectionShows;
      if (prefersMarkdown(req.get("accept"))) {
        if (!isIndexableCollection(collection, collectionShows)) {
          res.set("X-Robots-Tag", "noindex, follow, noarchive");
        }
        res.set("Cache-Control", "no-cache");
        return sendMarkdown(
          res,
          renderCollectionMarkdown({
            collection,
            collectionShows: renderedCollectionShows,
            anchorShow,
            collections: state.collections,
            siteUrl: config.SITE_URL,
            recommendationView,
          }),
        );
      }
      const template = readPublicPageTemplate("collection.html");
      let rendered = injectPageMetadata(
        injectCollectionSummary(
          injectCollectionShowCards(template, { collection, collectionShows: renderedCollectionShows, recommendationView }),
          {
            collection,
            collectionShows: renderedCollectionShows,
            anchorShow,
            collections: state.collections,
            allShows: state.publicCatalog,
            recommendationView,
          },
        ),
        buildCollectionPageMetadata({
          siteUrl: config.SITE_URL,
          collection,
          collectionShows: renderedCollectionShows,
          anchorShow,
        }),
      );
      rendered = injectStructuredData(
        rendered,
        buildCollectionStructuredData({
          siteUrl: config.SITE_URL,
          collection,
          collectionShows: renderedCollectionShows,
          anchorShow,
          recommendationView,
        }),
      );

      if (!isIndexableCollection(collection, collectionShows)) {
        rendered = injectNoIndex(rendered, { follow: true });
        res.set("X-Robots-Tag", "noindex, follow, noarchive");
      }

      const shareCached = setPublicHtmlCacheHeaders(req, res, {
        eligible: isIndexableCollection(collection, collectionShows),
        negotiatedMarkdown: prefersMarkdown(req.get("accept")),
      });
      return res.type("html").send(applyRuntimeSiteConfig(rendered, shareCached ? "" : req.cspNonce));
    };

    app.get("/collections/:collectionId", (req, res) => {
      const requestedCollectionId = String(req.params.collectionId || "").trim();
      const collection = state.collectionByLowerId.get(requestedCollectionId.toLowerCase());
      const collectionId = collection?.id || requestedCollectionId;
      const canonicalPath = buildCollectionPath(collectionId);
      if (Object.keys(req.query).length > 0 || req.path !== canonicalPath) {
        return res.redirect(301, canonicalPath);
      }
      return renderCollectionPage(req, res, collectionId);
    });

    app.get("/collection", (req, res) => {
      const collectionId = typeof req.query.id === "string" ? req.query.id.trim() : "";
      const collection = state.collectionByLowerId.get(collectionId.toLowerCase());
      if (!collection) {
        res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
        res.set("Cache-Control", "no-cache");
        return res.status(404).type("html").send(renderErrorPage(req, "404.html"));
      }
      return res.redirect(301, buildCollectionPath(collection.id));
    });

    const renderShowPage = (req, res, showId, { allowMarkdown = true } = {}) => {
      if (allowMarkdown) {
        markNegotiatedResponse(res);
      }
      const show = state.showById.get(showId);

      if (!show) {
        if (allowMarkdown && prefersMarkdown(req.get("accept"))) {
          res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
          res.set("Cache-Control", "no-cache");
          return sendMarkdown(
            res,
            renderMissingMarkdown({
              description: "The requested Echo Archives show page could not be found.",
              routePath: buildShowPath(showId),
              siteUrl: config.SITE_URL,
              title: "Show not found - The Echo Archives",
            }),
            404,
          );
        }

        const template = readPublicPageTemplate("show.html");
        const renderedMissing = injectPageMetadata(
          injectNoIndex(injectShowRootContent(template, createMissingShowPageMarkup())),
          {
            title: "Show not found - The Echo Archives",
            description: "The requested Echo Archives show page could not be found.",
            imageUrl: `${normalizeSiteUrl(config.SITE_URL)}${DEFAULT_SOCIAL_IMAGE}`,
            imageAlt: "The Echo Archives social preview",
          },
        );
        res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
        res.set("Cache-Control", "no-cache");
        return res.status(404).type("html").send(applyRuntimeSiteConfig(renderedMissing, req.cspNonce));
      }

      const showMap = state.showById;
      if (prefersMarkdown(req.get("accept"))) {
        const reviewData = publishedListenerReviewService.getPublicReviewPage(show.id, { page: 1, pageSize: 10 });
        const communitySummary = communityService.getRatingSummaries({ podcastIds: [show.id], compact: true }).summaries?.[show.id] || {};
        res.set("Cache-Control", "no-cache");
        return sendMarkdown(
          res,
          renderShowMarkdown({
            show,
            shows: state.publicCatalog,
            collections: state.collections,
            siteUrl: config.SITE_URL,
            reviewData,
            communitySummary,
            similarityIndex: state.similarityIndex,
          }),
        );
      }

      const template = readPublicPageTemplate("show.html");
      const reviewData = publishedListenerReviewService.getPublicReviewPage(show.id, { page: 1, pageSize: 1 });
      publicPageRenderCache.retainRevision(state.publicDataRevision);
      const renderKey = `${state.publicDataRevision}:show:${show.id}:${hashPublicData(reviewData)}`;
      let rendered = publicPageRenderCache.get(renderKey);
      if (rendered === undefined) {
        rendered = injectPageMetadata(
          injectShowRootContent(template, createShowPageMarkup(show, showMap, state.collections, reviewData, state.similarityIndex)),
          buildShowPageMetadata({ siteUrl: config.SITE_URL, show }),
        );
        rendered = injectStructuredData(rendered, buildShowStructuredData({
          siteUrl: config.SITE_URL,
          show,
          collections: state.collections,
        }));
        rendered = injectJsonBootstrap(rendered, "showBootstrap", serializeRuntimeShow(show));
        publicPageRenderCache.set(renderKey, rendered);
      }

      const shareCached = setPublicHtmlCacheHeaders(req, res, { negotiatedMarkdown: prefersMarkdown(req.get("accept")) });
      return res.type("html").send(applyRuntimeSiteConfig(rendered, shareCached ? "" : req.cspNonce));
    };

    app.get("/shows/:showId", (req, res) => {
      const requestedShowId = String(req.params.showId || "").trim();
      const show = state.showByLowerId.get(requestedShowId.toLowerCase());
      const showId = show?.id || requestedShowId;
      const canonicalPath = buildShowPath(showId);
      if (Object.keys(req.query).length > 0 || req.path !== canonicalPath) {
        return res.redirect(301, canonicalPath);
      }
      return renderShowPage(req, res, showId);
    });

    app.get("/show", (req, res) => {
      const showId = typeof req.query.id === "string" ? req.query.id.trim() : "";
      const show = state.showByLowerId.get(showId.toLowerCase());
      if (!show) {
        return renderShowPage(req, res, showId, { allowMarkdown: false });
      }
      return res.redirect(301, buildShowPath(show.id));
    });

    PUBLIC_DEVELOPER_DOC_FILES.forEach((fileName, routePath) => {
      app.get(routePath, (_req, res) => {
        res.set({
          "Cache-Control": "public, max-age=300, stale-while-revalidate=900",
          "X-Robots-Tag": "noindex, nofollow, noarchive",
        });
        return res.sendFile(fileName, { root: config.STATIC_ROOT });
      });
    });

    PUBLIC_PAGE_FILES.forEach((fileName, routePath) => {
      app.get(routePath, (req, res) => {
        if (routePath !== "/" && req.path !== routePath) {
          const queryIndex = req.url.indexOf("?");
          const search = queryIndex >= 0 ? req.url.slice(queryIndex) : "";
          return res.redirect(301, `${routePath}${search}`);
        }
        const supportsMarkdown = routePath === "/" || routePath === "/collections" || routePath === "/creators" || STATIC_MARKDOWN_FILES.has(fileName);
        if (supportsMarkdown) {
          markNegotiatedResponse(res);
        }
        const manifestEntry = publicPageManifestByFile.get(fileName);
        const cacheableRoute = ["/", "/collections"].includes(routePath) && !manifestEntry?.noIndex;
        const shareCached = setPublicHtmlCacheHeaders(req, res, {
          eligible: cacheableRoute,
          negotiatedMarkdown: supportsMarkdown && prefersMarkdown(req.get("accept")),
        });
        if (!manifestEntry) {
          return res.sendFile(fileName, { root: config.STATIC_ROOT });
        }
        if (manifestEntry.noIndex) {
          res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
        }
        if (routePath === "/developers") {
          const policy = res.get("Content-Security-Policy") || "";
          res.set("Content-Security-Policy", policy.replace("frame-src https://challenges.cloudflare.com", "frame-src 'self' https://challenges.cloudflare.com"));
        }

        const isFilteredDiscoveryPage = ["/", "/collections"].includes(routePath) && Object.keys(req.query).length > 0;
        if (supportsMarkdown && prefersMarkdown(req.get("accept"))) {
          if (isFilteredDiscoveryPage) {
            res.set("X-Robots-Tag", "noindex, follow, noarchive");
          }
          const metadata = buildStaticPageMetadata({
            routePath,
            requestSiteUrl: config.SITE_URL,
            manifestEntry,
          });
          let markdown;
          if (routePath === "/") {
            markdown = renderHomeMarkdown({
              shows: state.publicCatalog,
              collections: state.collections,
              siteUrl: config.SITE_URL,
              metadata,
            });
          } else if (routePath === "/collections") {
            markdown = renderCollectionDirectoryMarkdown({
              collections: state.collections,
              metadata,
              shows: state.publicCatalog,
              siteUrl: config.SITE_URL,
              query: typeof req.query.q === "string" ? req.query.q.trim().slice(0, 200) : "",
              intent: typeof req.query.intent === "string" ? req.query.intent.trim().slice(0, 80) : "",
            });
          } else {
            const sourcePath = path.join(config.STATIC_ROOT, "site-src", "pages", manifestEntry.source || fileName);
            markdown = renderStaticPageMarkdown({
              sourceHtml: fs.readFileSync(sourcePath, "utf8"),
              metadata,
              siteUrl: config.SITE_URL,
              routePath,
              dynamicValues: getStaticPageValues(fileName, { shows: state.publicCatalog, collections: state.collections }),
              archivistEnabled: config.ARCHIVIST_ENABLED,
            });
          }
          return sendMarkdown(res, markdown);
        }

        let rendered = injectPageMetadata(
          readPublicPageTemplate(fileName),
          buildStaticPageMetadata({
            routePath,
            requestSiteUrl: config.SITE_URL,
            manifestEntry,
          }),
        );
        if (routePath === "/") {
          rendered = renderRuntimePrerender(fileName, rendered, (template) => renderHomePagePrerender(template, {
            shows: state.publicCatalog,
            collections: state.collections,
            homeMostPopularIds: homePageConfig.HOME_MOST_POPULAR_IDS,
            homeFavoriteRouteIds: homePageConfig.HOME_FAVORITE_ROUTE_IDS,
          }));
        } else if (routePath === "/collections") {
          rendered = renderRuntimePrerender(fileName, rendered, (template) => renderCollectionsPagePrerender(template, {
            shows: state.publicCatalog,
            collections: state.collections,
          }));
        } else if (["/research", "/press"].includes(routePath)) {
          const snapshot = buildArchiveResearchSnapshot({
            shows: state.publicCatalog,
            collections: state.collections,
            entities: state.entities,
            entityGraph: state.entityGraph,
          });
          rendered = injectGrowthSnapshots(rendered, snapshot);
        } else if (routePath === "/for-creators") {
          rendered = renderRuntimePrerender(fileName, rendered, (template) => injectArchiveStats(template, state.archiveStats));
        }
        if (isFilteredDiscoveryPage) {
          rendered = injectNoIndex(rendered, { follow: true });
          res.set("X-Robots-Tag", "noindex, follow, noarchive");
        }
        return res.type("html").send(applyRuntimeSiteConfig(rendered, shareCached ? "" : req.cspNonce, {
          publicAnalyticsEnabled: config.PUBLIC_ANALYTICS_ENABLED && manifestEntry.includeAnalytics !== false,
        }));
      });
    });

    app.get("/offline.html", (_req, res) => {
      res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
      res.set("Cache-Control", "no-cache");
      const template = readPublicPageTemplate("offline.html");
      const rendered = injectPageMetadata(template, {
        title: "Offline - The Echo Archives",
        description: "The archive cannot reach the network right now. Reconnect to keep browsing and fetching live data.",
        canonicalUrl: `${normalizeSiteUrl(config.SITE_URL)}/offline.html`,
        imageUrl: `${normalizeSiteUrl(config.SITE_URL)}${DEFAULT_SOCIAL_IMAGE}`,
        imageAlt: "The Echo Archives social preview",
      });
      return res.type("html").send(applyRuntimeSiteConfig(rendered, _req.cspNonce, {
        publicAnalyticsEnabled: false,
      }));
    });
    app.get("/404.html", (req, res) => {
      res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
      res.set("Cache-Control", "no-cache");
      return res.status(404).type("html").send(renderErrorPage(req, "404.html"));
    });
    app.get("/500.html", (req, res) => {
      res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
      res.set("Cache-Control", "no-cache");
      return res.status(500).type("html").send(renderErrorPage(req, "500.html"));
    });

    for (const fileName of PUBLIC_ROOT_ASSETS) {
      app.get(`/${fileName}`, (req, res) => {
        const extension = path.extname(fileName).toLowerCase();
        setPublicCacheHeaders(req, res, { image: PUBLIC_IMAGE_EXTENSIONS.has(extension), version: req.query.v ? getAssetVersion(fileName) : "" });
        if (fileName === "sw.js") {
          res.set({ "Cache-Control": "no-cache", "CDN-Cache-Control": "no-cache" });
        }
        if (fileName === "favicon.ico") {
          res.set("Content-Type", "image/x-icon");
        }
        return res.sendFile(fileName, { root: config.STATIC_ROOT });
      });
    }

    app.get("/shared/app/maintainer-import/external-verification.js", (_req, res) => res.status(404).end());
    app.use(
      "/shared",
      allowStaticExtensions(PUBLIC_SHARED_EXTENSIONS),
      (req, res, next) => {
        setPublicCacheHeaders(req, res, { version: req.query.v ? getAssetVersion(path.join("shared", req.path)) : "" });
        next();
      },
      express.static(path.join(config.STATIC_ROOT, "shared"), { index: false, fallthrough: true }),
    );
    app.use(
      "/images",
      allowStaticExtensions(PUBLIC_IMAGE_EXTENSIONS),
      (req, res, next) => {
        setPublicCacheHeaders(req, res, { image: true, version: req.query.v ? getAssetVersion(path.join("images", req.path)) : "" });
        next();
      },
      express.static(path.join(config.STATIC_ROOT, "images"), { index: false, fallthrough: true }),
    );
    app.use(
      "/shows",
      allowStaticExtensions(PUBLIC_IMAGE_EXTENSIONS),
      (req, res, next) => {
        setPublicCacheHeaders(req, res, { image: true, version: req.query.v ? getAssetVersion(path.join("shows", req.path)) : "" });
        next();
      },
      express.static(path.join(config.STATIC_ROOT, "shows"), { index: false, fallthrough: true }),
    );
    app.use(
      "/data/reviews",
      (_req, res) => {
        res.set({
          "X-Robots-Tag": "noindex, nofollow, noarchive",
          "Cache-Control": "no-store",
          "CDN-Cache-Control": "no-store",
        });
        return res.status(404).json({ error: "Not found." });
      },
    );
    app.use(
      "/data",
      allowStaticExtensions(new Set([".json"])),
      (req, res, next) => {
        res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
        setPublicCacheHeaders(req, res, { version: req.query.v ? getAssetVersion(path.join("data", req.path)) : "" });
        next();
      },
      express.static(path.join(config.STATIC_ROOT, "data"), { index: false, fallthrough: true }),
    );
  }

  app.use((req, res) => {
    res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
    res.set("Cache-Control", "no-cache");
    if (req.path.startsWith("/api/") || req.accepts(["html", "json"]) === "json") {
      return res.status(404).json({ error: "Not found." });
    }
    if (config.SERVE_STATIC) {
      res.set("Cache-Control", "no-cache");
      return res.status(404).type("html").send(renderErrorPage(req, "404.html"));
    }
    return res.status(404).json({ error: "Not found." });
  });

  app.use((error, req, res, _next) => {
    if (res.headersSent) {
      return _next(error);
    }

    const databaseBusy = /^SQLITE_(BUSY|LOCKED)(?:_|$)/.test(String(error.code || ""));
    const candidateStatus = databaseBusy ? 503 : Number.isInteger(error.statusCode)
      ? error.statusCode
      : Number.isInteger(error.status)
        ? error.status
        : 500;
    const statusCode = candidateStatus >= 400 && candidateStatus <= 599 ? candidateStatus : 500;
    const isAnalyticsEndpoint = ["/api/analytics/events", "/api/analytics/events/batch"].includes(req.path);
    if (isAnalyticsEndpoint) {
      res.set({ "Cache-Control": "no-store", "CDN-Cache-Control": "no-store" });
      if (config.ANALYTICS_INGEST_HARDENING_ENABLED && analyticsAbuseGuard && !maintainerAuth.hasSession(req)) {
        if (!req.analyticsGuardRequestLimitChecked) {
          const requestLimit = analyticsAbuseGuard.beginRequest(req.ip || "unknown");
          req.analyticsGuardRequestLimitChecked = true;
          if (!requestLimit.allowed) {
            res.set("Retry-After", String(requestLimit.retryAfterSeconds));
            return res.status(429).json({ error: "Analytics request limit reached." });
          }
        }
        analyticsAbuseGuard.noteInvalidRequest(1);
      }
    }
    if (databaseBusy) {
      state.databaseBusyUntil = Date.now() + 1000;
      res.set({ "Retry-After": "1", "Cache-Control": "no-store" });
    }
    if (statusCode === 429 && Number.isInteger(error.retryAfterSeconds) && error.retryAfterSeconds > 0) {
      res.set("Retry-After", String(error.retryAfterSeconds));
    }

    if (statusCode >= 500) {
      console.error(
        JSON.stringify({
          level: "error",
          requestId: req.requestId,
          method: req.method,
          path: req.path,
          error: error.message || "Unexpected server error.",
          ...(databaseBusy ? { dependency: "sqlite", code: error.code } : {}),
        }),
      );
    }

    const wantsHtml =
      statusCode >= 500 &&
      config.SERVE_STATIC &&
      !req.path.startsWith("/api/") &&
      req.accepts(["html", "json"]) === "html";

    if (wantsHtml) {
      res.set("X-Robots-Tag", "noindex, nofollow, noarchive");
      res.set("Cache-Control", "no-store");
      return res.status(statusCode).type("html").send(renderErrorPage(req, "500.html"));
    }

    res.status(statusCode).json({
      error: statusCode >= 500 ? "Unexpected server error." : error.message || "Request failed.",
      ...(statusCode >= 500 ? { requestId: req.requestId } : {}),
      ...(Number.isInteger(error.retryAfterSeconds) && error.retryAfterSeconds > 0
        ? { retryAfterSeconds: error.retryAfterSeconds }
        : {}),
    });
  });

  const server = createBoundedHttpServer(app).listen(config.PORT, config.HOST, () => {
    console.log(`Echo Archives listening on http://${config.HOST}:${config.PORT}`);
  });
  if (publisherControl) {
    await publisherControl.start();
    console.log("Echo Publisher local control socket is ready.");
  }

  const internalHealthApp = express();
  internalHealthApp.disable("x-powered-by");
  internalHealthApp.get("/api/health", (_req, res) => {
    res.set("Cache-Control", "no-store");
    return sendHealth(res, { detailed: true });
  });
  internalHealthApp.use((_req, res) => res.status(404).json({ error: "Not found." }));

  let internalHealthServer = null;
  if (config.INTERNAL_HEALTH_PORT > 0) {
    internalHealthServer = createBoundedHttpServer(internalHealthApp).listen(config.INTERNAL_HEALTH_PORT, "127.0.0.1", () => {
      console.log(`Echo Archives internal health listening on http://127.0.0.1:${config.INTERNAL_HEALTH_PORT}`);
    });
    internalHealthServer.on("error", (error) => {
      console.error(`Internal health listener failed: ${error.message || error}`);
      process.exitCode = 1;
      server.close();
    });
  }

  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(dataRetentionTimer);
    discordNotificationDispatcher.stop();
    console.log(`Received ${signal}; closing Echo Archives cleanly.`);

    const forceTimer = setTimeout(() => {
      console.error("Graceful shutdown timed out; forcing remaining connections closed.");
      server.closeAllConnections?.();
      internalHealthServer?.closeAllConnections?.();
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    let remainingListeners = 1 + Number(Boolean(internalHealthServer)) + Number(Boolean(publisherControl));
    const finishListenerClose = () => {
      remainingListeners -= 1;
      if (remainingListeners > 0) return;
      clearTimeout(forceTimer);
      try {
        database.close();
      } catch (_error) {
        // The database may already be closed during a startup or process failure.
      }
      process.exit(0);
    };

    server.close(finishListenerClose);
    internalHealthServer?.close(finishListenerClose);
    publisherControl?.close().then(finishListenerClose).catch((error) => {
      console.error(`Echo Publisher control socket shutdown failed: ${error.message || error}`);
      finishListenerClose();
    });
    server.closeIdleConnections?.();
    internalHealthServer?.closeIdleConnections?.();
  }

  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));

  return { app, server, database, internalHealthServer };
}

startServer().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});

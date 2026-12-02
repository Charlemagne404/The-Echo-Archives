const fs = require("node:fs");
const path = require("node:path");
const { beginCatalogPublication } = require("./catalog-publication-transaction");

const {
  GENERATED_STATUS_PATH,
  RUNTIME_DATA_DIR,
  SEARCH_INDEX_PATH,
  writeJsonFileAtomic,
} = require("./catalog-source");
const { loadEntities, publicEntityRecords } = require("../../backend/lib/entities");
const { buildEntityGraphData } = require("../../backend/lib/entity-graph");
const { buildPhase2Readiness } = require("../../backend/lib/discovery-gaps");
const { hasRichReviewContent } = require("../../backend/lib/reviews");

const PUBLIC_IMPORT_IDENTIFIER_FIELDS = [
  "amazonMusicId",
  "podcastGuid",
  "podcastIndexGuid",
  "rssUrl",
  "appleCollectionId",
  "podcastIndexFeedId",
];

function serializePublicImportIdentifiers(identifiers) {
  if (!identifiers || typeof identifiers !== "object" || Array.isArray(identifiers)) return undefined;
  const projection = Object.fromEntries(PUBLIC_IMPORT_IDENTIFIER_FIELDS
    .filter((field) => typeof identifiers[field] === "string")
    .map((field) => [field, identifiers[field]]));
  if (Array.isArray(identifiers.feedRedirects)) {
    projection.feedRedirects = identifiers.feedRedirects.filter((value) => typeof value === "string");
  }
  return projection;
}

function serializeRuntimeShow(record) {
  const {
    imageSrc: _imageSrc,
    searchIndex: _searchIndex,
    ...serializable
  } = record;

  if (serializable.entityLinks) {
    const publicIds = new Set((serializable.resolvedEntities || []).map((entity) => entity.id));
    serializable.entityLinks = serializable.entityLinks.filter((link) => publicIds.has(link.entityId));
  }
  const importMetadata = serializable.metadata?.import;
  if (!importMetadata) {
    return serializable;
  }

  return {
    ...serializable,
    metadata: {
      ...serializable.metadata,
      import: {
        pipelineVersion: importMetadata.pipelineVersion,
        identifiers: serializePublicImportIdentifiers(importMetadata.identifiers),
        selectedSources: (importMetadata.selectedSources || []).map(({ sourceType, sourceUrl, fetchedAt }) => ({
          sourceType,
          sourceUrl,
          fetchedAt,
        })),
        fields: importMetadata.fields,
        importedAt: importMetadata.importedAt,
        optionalGaps: importMetadata.optionalGaps,
        publication: importMetadata.publication,
        ...(importMetadata.factualReview ? {
          factualReview: {
            reviewedAt: importMetadata.factualReview.reviewedAt,
            inputRevision: importMetadata.factualReview.inputRevision,
          },
        } : {}),
      },
    },
  };
}

function createSearchIndexRecord(record) {
  const runtimeRecord = serializeRuntimeShow(record);

  return {
    id: runtimeRecord.id,
    title: runtimeRecord.title,
    subtitle: runtimeRecord.subtitle,
    description: runtimeRecord.description,
    cover: runtimeRecord.cover,
    coverVariants: runtimeRecord.coverVariants,
    coverAlt: runtimeRecord.coverAlt,
    creators: runtimeRecord.creators,
    ...(runtimeRecord.entityLinks ? { entityLinks: runtimeRecord.entityLinks } : {}),
    ...(runtimeRecord.resolvedEntities ? { resolvedEntities: runtimeRecord.resolvedEntities } : {}),
    accent: runtimeRecord.accent,
    status: runtimeRecord.status,
    reviewStatus: runtimeRecord.reviewStatus,
    releaseStatus: runtimeRecord.releaseStatus,
    completionStatus: runtimeRecord.completionStatus,
    genres: runtimeRecord.genres,
    tones: runtimeRecord.tones,
    formats: runtimeRecord.formats,
    discovery: runtimeRecord.discovery,
    tags: runtimeRecord.tags,
    aliases: runtimeRecord.aliases,
    themes: runtimeRecord.themes,
    contentNotes: runtimeRecord.contentNotes,
    languages: runtimeRecord.languages,
    transcriptLanguages: runtimeRecord.transcriptLanguages,
    bestFor: runtimeRecord.bestFor,
    similarTo: runtimeRecord.similarTo,
    similarReasons: runtimeRecord.similarReasons,
    archiveTake: runtimeRecord.archiveTake,
    facts: runtimeRecord.facts,
    credits: runtimeRecord.credits,
    availability: runtimeRecord.availability,
    content: runtimeRecord.content,
    ratings: runtimeRecord.ratings,
    popularity: runtimeRecord.popularity,
    featured: runtimeRecord.featured,
    createdAt: runtimeRecord.createdAt,
    updatedAt: runtimeRecord.updatedAt,
  };
}

function createRuntimeEvidenceRecord(record) {
  const length = record?.length || {};
  const runtimeGap = (record?.metadata?.researchGaps || [])
    .some((gap) => /runtime|total duration/i.test(String(gap)));
  const runtimeLength = Object.fromEntries(
    ["episodes", "avgEpisodeMinutes", "totalHours", "durationCoverage"]
      .filter((key) => length[key] !== undefined)
      .map((key) => [key, length[key]]),
  );

  return {
    id: record.id,
    ...(Object.keys(runtimeLength).length ? { length: runtimeLength } : {}),
    ...(runtimeGap ? { runtimeGap: true } : {}),
  };
}

function buildCatalogSnapshot(catalog, collections, reviewCount, gapReport, archiveContext, reviewsById = {}, tagTaxonomy = {}) {
  const publishedShows = catalog.filter((show) => show.status === "published");
  const latestUpdatedAt = [
    ...publishedShows.map((show) => show.updatedAt),
    ...collections.map((collection) => collection.updatedAt),
  ]
    .filter(Boolean)
    .sort()
    .at(-1) || "Unknown";
  const creatorVerifiedCount = publishedShows.filter((show) => show.verification?.status === "creator-verified").length;
  const withRssCount = publishedShows.filter((show) => Boolean(show.listenLinks?.rss)).length;
  const missingObjectiveSourcesCount = publishedShows.filter(
    (show) => !Array.isArray(show.metadata?.objectiveSources) || show.metadata.objectiveSources.length === 0,
  ).length;
  const withResearchGapsCount = publishedShows.filter(
    (show) => Array.isArray(show.metadata?.researchGaps) && show.metadata.researchGaps.length > 0,
  ).length;
  const reviewStatusCounts = new Map();

  publishedShows.forEach((show) => {
    reviewStatusCounts.set(show.reviewStatus, (reviewStatusCounts.get(show.reviewStatus) || 0) + 1);
  });

  const phase2 = buildPhase2Readiness(catalog, collections, { reviewsById, tagTaxonomy });

  return {
    catalog,
    collections,
    latestUpdatedAt,
    gapReport,
    archiveContext,
    phase2,
    metrics: {
      publicEntities: archiveContext.entities?.length || 0,
      showsWithEntityLinks: publishedShows.filter((show) => show.resolvedEntities?.length).length,
      totalShows: catalog.length,
      publishedShows: publishedShows.length,
      draftShows: catalog.filter((show) => show.status === "draft").length,
      fullReviews: reviewStatusCounts.get("full-review") || 0,
      spotlightReviews: reviewStatusCounts.get("spotlight") || 0,
      indexedOnly: reviewStatusCounts.get("indexed-only") || 0,
      imported: reviewStatusCounts.get("imported") || 0,
      plannedReviews: reviewStatusCounts.get("planned") || 0,
      collections: collections.length,
      reviewCompanions: reviewCount,
      creatorVerified: creatorVerifiedCount,
      withRss: withRssCount,
      missingObjectiveSources: missingObjectiveSourcesCount,
      withResearchGaps: withResearchGapsCount,
    },
  };
}

function buildArchiveStats(catalog, collections) {
  const publishedShows = catalog.filter((show) => show.status === "published");
  const creatorNames = new Set();

  publishedShows.forEach((show) => {
    (Array.isArray(show.creators) ? show.creators : []).forEach((creator) => {
      if (creator) {
        creatorNames.add(creator);
      }
    });
  });

  const latestUpdatedAt = [
    ...publishedShows.map((show) => show.updatedAt),
    ...collections.map((collection) => collection.updatedAt),
  ]
    .filter(Boolean)
    .sort()
    .at(-1) || "";

  return {
    showCount: publishedShows.length,
    fullReviewCount: publishedShows.filter((show) => show.reviewStatus === "full-review").length,
    collectionCount: collections.length,
    latestUpdatedAt,
    creatorCount: creatorNames.size,
    metadataCheckedCount: publishedShows.filter(
      (show) => Boolean(show.verification?.status || show.verification?.verifiedAt || show.metadata?.objectiveVerifiedAt),
    ).length,
  };
}

function selectPublicReviewRecords(catalog, reviewsById = {}) {
  const publishedShowsById = new Map(
    (Array.isArray(catalog) ? catalog : [])
      .filter((show) => show?.status === "published" && show.reviewStatus === "full-review")
      .map((show) => [show.id, show]),
  );

  return Object.fromEntries(
    Object.entries(reviewsById || {}).filter(([showId, review]) => {
      const show = publishedShowsById.get(showId);
      return Boolean(
        show &&
        String(review?.publishedAt || "").trim() &&
        hasRichReviewContent(review),
      );
    }),
  );
}

function buildCatalogStatusMarkdown(snapshot) {
  const { metrics, latestUpdatedAt, gapReport, archiveContext, phase2 } = snapshot;
  const phase2Status = phase2?.complete ? "complete" : "content-pending";
  const phase2BlockingErrors = phase2?.blockingErrors || [];

  return [
    "# Catalog Status",
    "",
    `Latest catalog update: \`${latestUpdatedAt}\``,
    "",
    "## Snapshot",
    "",
    "| Metric | Value |",
    "| --- | ---: |",
    `| Curated public entities | ${metrics.publicEntities} |`,
    `| Shows with explicit public entity links | ${metrics.showsWithEntityLinks} |`,
    `| Total shows | ${metrics.totalShows} |`,
    `| Published shows | ${metrics.publishedShows} |`,
    `| Draft shows | ${metrics.draftShows} |`,
    `| Full reviews | ${metrics.fullReviews} |`,
    `| Spotlight reviews | ${metrics.spotlightReviews} |`,
    `| Indexed-only shows | ${metrics.indexedOnly} |`,
    `| Imported shows | ${metrics.imported} |`,
    `| Planned reviews | ${metrics.plannedReviews} |`,
    `| Collections | ${metrics.collections} |`,
    `| Review companions | ${metrics.reviewCompanions} |`,
    `| Creator-verified shows | ${metrics.creatorVerified} |`,
    `| Shows with RSS | ${metrics.withRss} |`,
    `| Shows missing metadata.objectiveSources | ${metrics.missingObjectiveSources} |`,
    `| Shows with metadata.researchGaps | ${metrics.withResearchGaps} |`,
    "",
    "## Discovery Gaps",
    "",
    `- Shows missing similarReasons: ${gapReport.publishedShowsMissingSimilarReasons.length}`,
    `- Shows with out-of-range similar links: ${gapReport.publishedShowsWithOutOfRangeSimilarLinks.length}`,
    `- Shows with fewer than 2 collection memberships: ${gapReport.publishedShowsWithTooFewCollectionMemberships.length}`,
    `- Anchor shows with fewer than 3 collection memberships: ${gapReport.anchorShowsWithTooFewCollectionMemberships.length}`,
    `- Route collections missing showReasons: ${gapReport.routeCollectionsMissingShowReasons.length}`,
    "",
    "## Optional Datasets",
    "",
    `- Creators: ${archiveContext.creators.length}`,
    `- Networks: ${archiveContext.networks.length}`,
    `- Changelog entries: ${archiveContext.changelog.length}`,
    "",
    "## Phase 2 Readiness (Gate B)",
    "",
    `- Status: \`${phase2Status}\``,
    `- Numeric targets: ${phase2?.numericTargets?.publishedShows?.actual || 0} published shows (floor ${phase2?.numericTargets?.publishedShows?.target || 129}), ${phase2?.numericTargets?.fullReviews?.actual || 0} full reviews (floor ${phase2?.numericTargets?.fullReviews?.target || 7}), ${phase2?.numericTargets?.collections?.actual || 0} collections (floor ${phase2?.numericTargets?.collections?.target || 29})`,
    `- Factual metadata gaps: ${phase2?.factual?.coreMetadataGaps?.length || 0} core, ${phase2?.factual?.missingObjectiveSources?.length || 0} missing provenance, ${phase2?.factual?.actionableMissingRss?.length || 0} actionable RSS, ${phase2?.factual?.missingRuntime?.length || 0} missing detailed runtime`,
    `- Explicit unknowns/research gaps: ${phase2?.factual?.documentedResearchGaps?.length || 0} records; ${phase2?.factual?.documentedMissingRss?.length || 0} missing RSS and ${phase2?.factual?.documentedRuntimeUnknowns?.length || 0} runtime gaps are documented rather than hidden`,
    `- Editorial/recommendation gaps: ${phase2?.editorial?.gaps?.length || 0}; collection blockers: ${phase2?.collections?.blockingErrors?.length || 0}`,
    `- Taxonomy: ${phase2?.taxonomy?.controlledLabelCount || 0} controlled labels; unknown/non-approved public tags: ${(phase2?.taxonomy?.unknownTags?.length || 0) + (phase2?.taxonomy?.nonApprovedTags?.length || 0)}`,
    `- Sparse indexed-only discovery gaps are informational: ${phase2?.sparseIndexedOnly?.count || 0} sparse records; ${phase2?.sparseIndexedOnly?.fewerThanTwoCollections || 0} have fewer than two collections, ${phase2?.sparseIndexedOnly?.outOfRangeSimilarLinks || 0} have no editorial similarity set, and ${phase2?.sparseIndexedOnly?.editorialViolations?.length || 0} contain unsupported editorial claims`,
    `- Phase 2 blocking errors: ${phase2BlockingErrors.length}`,
    ...(phase2BlockingErrors.length > 0 ? phase2BlockingErrors.map((error) => `  - ${error}`) : []),
    "",
  ].join("\n");
}

function writeCatalogArtifacts(siteRoot, { catalog, collections, reviewsById, gapReport, archiveContext, tagTaxonomy }) {
  const authoredReviewsById = reviewsById || {};
  const publicReviewsById = selectPublicReviewRecords(catalog, authoredReviewsById);
  const publication = beginCatalogPublication(siteRoot, Object.keys(authoredReviewsById).map((id) => path.join(siteRoot, "data/reviews", `${id}.json`)), { includeGenerated: true, joinExisting: true });
  try {
  const authoredEntities = loadEntities(siteRoot, catalog);
  const entities = publicEntityRecords(authoredEntities, catalog);
  const entityGraph = buildEntityGraphData({ shows: catalog, entities: authoredEntities });
  writeJsonFileAtomic(path.join(siteRoot, RUNTIME_DATA_DIR, "entities.json"), entities);
  writeJsonFileAtomic(path.join(siteRoot, RUNTIME_DATA_DIR, "entity-graph.json"), entityGraph);
  const runtimeCatalog = catalog.filter((show) => show.status === "published").map(serializeRuntimeShow);
  const runtimeSearchIndex = catalog
    .filter((show) => show.status === "published")
    .map(createSearchIndexRecord);
  const runtimeEvidence = catalog
    .filter((show) => show.status === "published")
    .map(createRuntimeEvidenceRecord);
  const snapshot = buildCatalogSnapshot(catalog, collections, Object.keys(publicReviewsById).length, gapReport, archiveContext, publicReviewsById, tagTaxonomy);
  const archiveStats = buildArchiveStats(catalog, collections);
  const statusMarkdown = buildCatalogStatusMarkdown(snapshot);

  writeJsonFileAtomic(path.join(siteRoot, RUNTIME_DATA_DIR, "shows.json"), runtimeCatalog);
  writeJsonFileAtomic(path.join(siteRoot, RUNTIME_DATA_DIR, "collections.json"), collections);
  writeJsonFileAtomic(path.join(siteRoot, "data", "runtime-evidence.json"), runtimeEvidence);
  const runtimeReviewsDirectory = path.join(siteRoot, "data", "reviews");
  fs.mkdirSync(runtimeReviewsDirectory, { recursive: true });
  fs.readdirSync(runtimeReviewsDirectory)
    .filter((fileName) => fileName.endsWith(".json") && !Object.hasOwn(publicReviewsById, fileName.replace(/\.json$/i, "")))
    .forEach((fileName) => {
      fs.rmSync(path.join(runtimeReviewsDirectory, fileName), { force: true });
    });
  Object.entries(publicReviewsById).forEach(([showId, reviewRecord]) => {
    writeJsonFileAtomic(path.join(runtimeReviewsDirectory, `${showId}.json`), reviewRecord);
  });
  writeJsonFileAtomic(path.join(siteRoot, SEARCH_INDEX_PATH), runtimeSearchIndex);
  writeJsonFileAtomic(path.join(siteRoot, "data", "archive-stats.json"), archiveStats);
  writeJsonFileAtomic(path.join(siteRoot, "data", "tag-taxonomy.json"), tagTaxonomy || {});
  writeJsonFileAtomic(path.join(siteRoot, "docs", "generated", "catalog-status.json"), {
    ...snapshot.metrics,
    phase2: snapshot.phase2,
  });
  fs.mkdirSync(path.dirname(path.join(siteRoot, GENERATED_STATUS_PATH)), { recursive: true });
  fs.writeFileSync(path.join(siteRoot, GENERATED_STATUS_PATH), `${statusMarkdown}\n`);

  publication.commit();
  return {
    runtimeCatalog,
    runtimeSearchIndex,
    runtimeEvidence,
    entityGraph,
    statusMarkdown,
    snapshot,
  };
  } catch (error) {
    publication.rollback();
    throw error;
  }
}

module.exports = {
  buildArchiveStats,
  buildCatalogSnapshot,
  buildCatalogStatusMarkdown,
  createSearchIndexRecord,
  createRuntimeEvidenceRecord,
  selectPublicReviewRecords,
  serializeRuntimeShow,
  writeCatalogArtifacts,
};

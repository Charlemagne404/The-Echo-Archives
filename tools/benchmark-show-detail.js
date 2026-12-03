#!/usr/bin/env node
// Local, authored-catalogue probe for cold similarity and show-page rendering phases.
const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { PUBLIC_MATCH_POLICY } = require("../shared/archive-similarity");

const root = path.resolve(__dirname, "..");
const DEFAULT_ITERATIONS = 3;
const DEFAULT_SHOW_IDS = [
  "unwell",
  "mirrors",
  "alice-isnt-dead",
  "wooden-overcoats",
  "the-bright-sessions",
  "tower-4",
  "end-of-all-hope",
  "crystal-blue",
  "derelict",
  "paralyzed",
];

function parseArgs(argv = []) {
  let showIds = [...DEFAULT_SHOW_IDS];
  let iterations = DEFAULT_ITERATIONS;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    let value = "";
    if (argument.startsWith("--shows=")) value = argument.slice("--shows=".length);
    else if (argument === "--shows") value = String(argv[++index] || "");
    else if (argument.startsWith("--iterations=")) value = argument.slice("--iterations=".length);
    else if (argument === "--iterations") value = String(argv[++index] || "");
    else throw new Error("Usage: npm run benchmark:show-detail -- [--shows=id,id,...] [--iterations=1..10]");

    if (argument.startsWith("--shows") || argument === "--shows") {
      showIds = [...new Set(value.split(",").map((id) => id.trim()).filter(Boolean))];
      if (!showIds.length) throw new Error("--shows must contain at least one show ID.");
    } else {
      iterations = Number(value);
      if (!Number.isInteger(iterations) || iterations < 1 || iterations > 10) {
        throw new Error("--iterations must be an integer from 1 to 10.");
      }
    }
  }
  return { showIds, iterations };
}

function roundMs(value) {
  return Math.round(value * 100) / 100;
}

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const rank = Math.max(0, Math.ceil(sorted.length * fraction) - 1);
  return roundMs(sorted[Math.min(sorted.length - 1, rank)]);
}

function summarizeMeasurements(values) {
  if (!values.length) return { count: 0, p50Ms: null, p95Ms: null, maxMs: null };
  return {
    count: values.length,
    p50Ms: percentile(values, 0.5),
    p95Ms: percentile(values, 0.95),
    maxMs: percentile(values, 1),
  };
}

function measure(callback) {
  const startedAt = performance.now();
  const value = callback();
  return { value, elapsedMs: roundMs(performance.now() - startedAt) };
}

function measureAverage(callback, repetitions = 1) {
  const startedAt = performance.now();
  for (let index = 0; index < repetitions; index += 1) callback();
  return roundMs((performance.now() - startedAt) / repetitions);
}

function estimateSelectionCandidateVisits(candidateCount, selectionLimit = PUBLIC_MATCH_POLICY.maximumResults) {
  const count = Number(candidateCount);
  const limit = Number(selectionLimit);
  if (!Number.isFinite(count) || !Number.isFinite(limit) || count <= 0 || limit <= 0) return 0;
  const eligibleCount = Math.floor(count);
  const selectedCount = Math.min(eligibleCount, Math.floor(limit));
  return selectedCount * eligibleCount - (selectedCount * (selectedCount - 1)) / 2;
}

async function loadAuthoredCatalogue() {
  const { loadCatalog, loadCollections } = require("../backend/lib/catalog");
  const catalog = await loadCatalog(root);
  const publicShows = catalog.filter((show) => show.status === "published");
  const collections = loadCollections(root, new Set(catalog.map((show) => show.id)));
  return { catalog, publicShows, collections };
}

async function runBenchmark(options = parseArgs(process.argv.slice(2))) {
  const { createSimilarityIndex } = require("../shared/archive-similarity");
  const { createShowPageMarkup, injectShowRootContent } = require("../backend/lib/show-page-render");
  const {
    buildShowPageMetadata,
    buildShowStructuredData,
    injectJsonBootstrap,
    injectPageMetadata,
    injectRuntimeSiteConfig,
    injectStructuredData,
  } = require("../backend/lib/public-page-render");
  const { serializeRuntimeShow } = require("./lib/catalog-artifacts");

  const startedAt = performance.now();
  const { catalog, publicShows, collections } = await loadAuthoredCatalogue();
  const catalogueLoadMs = roundMs(performance.now() - startedAt);
  const showById = new Map(publicShows.map((show) => [show.id, show]));
  const showMap = new Map(publicShows.map((show) => [show.id, show]));
  const iterations = Number.isInteger(options.iterations) ? options.iterations : DEFAULT_ITERATIONS;
  const shows = options.showIds.map((id) => {
    const show = showById.get(id);
    if (!show) throw new Error(`Unknown published show ID: ${id}`);
    return show;
  });
  const siteUrl = "https://echoarchives.net";
  const perShowSamples = new Map(shows.map((show) => [show.id, {
    show,
    similarityIndexBuildMs: [],
    markupIndexBuildMs: [],
    similarityFirstVisitMs: [],
    similarityImmediateRepeatMs: [],
    detailMarkupFirstVisitMs: [],
    detailMarkupRepeatMs: [],
    pageCompositionMs: [],
    publicMatchCount: null,
    eligiblePublicMatchCount: null,
    defaultDiversityCandidateVisits: null,
    diverseSelectionMs: [],
    rankedSelectionMs: [],
    detailMarkupBytes: null,
    pageBytes: null,
  }]));
  (() => {
    const warmupIndex = createSimilarityIndex({ shows: publicShows, collections });
    const warmupShow = shows[0];
    warmupIndex.getPublicSimilarityMatches(warmupShow.id);
    createShowPageMarkup(warmupShow, showMap, collections, {}, warmupIndex);
  })();

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const rotatedShows = [...shows.slice(iteration % shows.length), ...shows.slice(0, iteration % shows.length)];
    for (const show of rotatedShows) {
      const sample = perShowSamples.get(show.id);
      const similarityIndexBuild = measure(() => createSimilarityIndex({ shows: publicShows, collections }));
      const markupIndexBuild = measure(() => createSimilarityIndex({ shows: publicShows, collections }));
      const coldSimilarity = measure(() => similarityIndexBuild.value.getPublicSimilarityMatches(show.id));
      const warmSimilarity = measure(() => similarityIndexBuild.value.getPublicSimilarityMatches(show.id));
      const coldMarkup = measure(() => createShowPageMarkup(show, showMap, collections, {}, markupIndexBuild.value));
      const warmMarkup = measure(() => createShowPageMarkup(show, showMap, collections, {}, markupIndexBuild.value));
      const composition = measure(() => {
        const template = fs.readFileSync(path.join(root, "show.html"), "utf8");
        let rendered = injectPageMetadata(
          injectShowRootContent(template, warmMarkup.value),
          buildShowPageMetadata({ siteUrl, show }),
        );
        rendered = injectStructuredData(rendered, buildShowStructuredData({ siteUrl, show, collections }));
        rendered = injectJsonBootstrap(rendered, "showBootstrap", serializeRuntimeShow(show));
        return injectRuntimeSiteConfig(rendered, {
          siteUrl,
          publicAnalyticsEnabled: false,
          homeCardHoverExpandEnabled: false,
          archivistEnabled: false,
          nonce: "",
        });
      });

      sample.similarityIndexBuildMs.push(similarityIndexBuild.elapsedMs);
      sample.markupIndexBuildMs.push(markupIndexBuild.elapsedMs);
      sample.similarityFirstVisitMs.push(coldSimilarity.elapsedMs);
      sample.similarityImmediateRepeatMs.push(warmSimilarity.elapsedMs);
      sample.detailMarkupFirstVisitMs.push(coldMarkup.elapsedMs);
      sample.detailMarkupRepeatMs.push(warmMarkup.elapsedMs);
      sample.pageCompositionMs.push(composition.elapsedMs);
      sample.publicMatchCount = coldSimilarity.value.length;
      sample.detailMarkupBytes = Buffer.byteLength(warmMarkup.value);
      sample.pageBytes = Buffer.byteLength(composition.value);

      if (iteration === 0) {
        const precomputedCandidates = similarityIndexBuild.value.getSimilarShows(show.id, {
          limit: publicShows.length,
        });
        const allEligibleMatches = similarityIndexBuild.value.getPublicSimilarityMatches(show.id, {
          limit: publicShows.length,
          maximumResults: publicShows.length,
          diversify: false,
          precomputedCandidates,
        });
        sample.eligiblePublicMatchCount = allEligibleMatches.length;
        sample.defaultDiversityCandidateVisits = estimateSelectionCandidateVisits(allEligibleMatches.length);

        const selectionOptions = {
          limit: PUBLIC_MATCH_POLICY.maximumResults,
          maximumResults: PUBLIC_MATCH_POLICY.maximumResults,
          precomputedCandidates,
        };
        const diversifiedSelection = () => similarityIndexBuild.value.getPublicSimilarityMatches(show.id, {
          ...selectionOptions,
          diversify: true,
        });
        const rankedSelection = () => similarityIndexBuild.value.getPublicSimilarityMatches(show.id, {
          ...selectionOptions,
          diversify: false,
        });

        for (let warmup = 0; warmup < 3; warmup += 1) {
          diversifiedSelection();
          rankedSelection();
        }
        for (let selectionSample = 0; selectionSample < 20; selectionSample += 1) {
          if (selectionSample % 2 === 0) {
            sample.diverseSelectionMs.push(measureAverage(diversifiedSelection, 5));
            sample.rankedSelectionMs.push(measureAverage(rankedSelection, 5));
          } else {
            sample.rankedSelectionMs.push(measureAverage(rankedSelection, 5));
            sample.diverseSelectionMs.push(measureAverage(diversifiedSelection, 5));
          }
        }
      }
    }
  }

  const perShow = [...perShowSamples.values()].map((sample) => ({
    showId: sample.show.id,
    reviewStatus: sample.show.reviewStatus || "unknown",
    publicMatchCount: sample.publicMatchCount,
    eligiblePublicMatchCount: sample.eligiblePublicMatchCount,
    defaultDiversityCandidateVisits: sample.defaultDiversityCandidateVisits,
    diversitySelectionComparison: {
      diversified: summarizeMeasurements(sample.diverseSelectionMs),
      rankedWithoutDiversity: summarizeMeasurements(sample.rankedSelectionMs),
      pairedMedianOverheadMs: sample.diverseSelectionMs.length
        ? percentile(sample.diverseSelectionMs.map((value, index) => value - sample.rankedSelectionMs[index]), 0.5)
        : null,
    },
    samples: sample.similarityFirstVisitMs.length,
    similarity: {
      firstVisit: summarizeMeasurements(sample.similarityFirstVisitMs),
      immediateRepeat: summarizeMeasurements(sample.similarityImmediateRepeatMs),
    },
    detailMarkup: {
      firstVisit: summarizeMeasurements(sample.detailMarkupFirstVisitMs),
      repeat: summarizeMeasurements(sample.detailMarkupRepeatMs),
    },
    pageComposition: summarizeMeasurements(sample.pageCompositionMs),
    detailMarkupBytes: sample.detailMarkupBytes,
    pageBytes: sample.pageBytes,
  }));
  const allSamples = (key) => [...perShowSamples.values()].flatMap((sample) => sample[key]);
  const selectionCandidateCounts = perShow.map((sample) => sample.eligiblePublicMatchCount || 0);
  const selectionOverheads = [...perShowSamples.values()].flatMap((sample) =>
    sample.diverseSelectionMs.map((value, index) => value - sample.rankedSelectionMs[index]),
  );
  const defaultDiversityCandidateVisits = perShow.reduce((total, sample) => total + (sample.defaultDiversityCandidateVisits || 0), 0);

  return {
    schema: "echo-archives/show-detail-benchmark/v3",
    generatedAt: new Date().toISOString(),
    environment: {
      platform: process.platform,
      arch: process.arch,
      node: process.version,
    },
    catalogue: {
      source: "authored local catalogue loaded through backend/lib/catalog.js",
      totalShows: catalog.length,
      publishedShows: publicShows.length,
      collections: collections.length,
      loadMs: catalogueLoadMs,
      similarityIndexBuild: summarizeMeasurements(allSamples("similarityIndexBuildMs")),
      markupIndexBuild: summarizeMeasurements(allSamples("markupIndexBuildMs")),
      coldIterationsPerShow: iterations,
      jitWarmup: "One separate index and show-page render are run before measurements.",
    },
    phases: {
      similarityFirstVisit: summarizeMeasurements(allSamples("similarityFirstVisitMs")),
      similarityImmediateRepeat: summarizeMeasurements(allSamples("similarityImmediateRepeatMs")),
      detailMarkupFirstVisit: summarizeMeasurements(allSamples("detailMarkupFirstVisitMs")),
      detailMarkupRepeat: summarizeMeasurements(allSamples("detailMarkupRepeatMs")),
      metadataStructuredDataAndBootstrap: summarizeMeasurements(allSamples("pageCompositionMs")),
      diversitySelectionComparison: {
        sampledShows: perShow.length,
        selectionSamplesPerShow: 20,
        eligiblePublicMatchCandidates: {
          total: selectionCandidateCounts.reduce((total, count) => total + count, 0),
          median: percentile(selectionCandidateCounts, 0.5),
          maximum: selectionCandidateCounts.length ? Math.max(...selectionCandidateCounts) : 0,
        },
        defaultLimitCandidateVisitsAcrossSample: defaultDiversityCandidateVisits,
        diversified: summarizeMeasurements(allSamples("diverseSelectionMs")),
        rankedWithoutDiversity: summarizeMeasurements(allSamples("rankedSelectionMs")),
        pairedMedianOverheadMs: selectionOverheads.length ? percentile(selectionOverheads, 0.5) : null,
        timingNote: "Each path reuses the same precomputed generic similarity candidates; per-call timing includes public gates, ordering/selection, and reason/explanation assembly. Candidate visits are the exact remaining-candidate loop count for the default public limit, based on the all-eligible output count.",
      },
    },
    perShow,
    caveat: "Local synchronous renderer timings exclude database lookups, HTTP, CSP middleware, and network transfer; index construction is reported separately.",
  };
}

async function main(argv = process.argv.slice(2)) {
  const result = await runBenchmark(parseArgs(argv));
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error.message || String(error)}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  DEFAULT_ITERATIONS,
  DEFAULT_SHOW_IDS,
  estimateSelectionCandidateVisits,
  main,
  parseArgs,
  percentile,
  runBenchmark,
  summarizeMeasurements,
};

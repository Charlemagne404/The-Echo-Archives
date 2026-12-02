const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { openDatabase } = require("../lib/store/database");
const { createImportService, inferScopeStatus } = require("../lib/services/import-service");
const { createImportStore } = require("../lib/store/import-store");
const { createSubmissionStore } = require("../lib/store/submission-store");
const { readShowsFile } = require("../scripts/review-helpers");
const { writeCatalogSource, writeCollectionRecordsAtomically } = require("../../tools/lib/catalog-source");
const { readCatalogSource } = require("../../tools/lib/catalog-source");

const repositoryRoot = path.resolve(__dirname, "../..");
const coverBytes = fs.readFileSync(path.join(repositoryRoot, "images/covers/archive-81.jpg"));
const alternateCoverBytes = fs.readFileSync(path.join(repositoryRoot, "images/covers/alice-isnt-dead.jpg"));

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function createTempImportContext({
  shows = [],
  collections = [],
  fetchImpl,
  onPublished = null,
  staticRootForTempDir = null,
  stagingRootForTempDir = null,
} = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-import-v2-"));
  const dbPath = path.join(tempDir, "community.sqlite");
  const siteRoot = typeof staticRootForTempDir === "function" ? staticRootForTempDir(tempDir) : path.join(tempDir, "site");
  const stagingRoot = typeof stagingRootForTempDir === "function" ? stagingRootForTempDir(tempDir) : "";
  writeJson(path.join(siteRoot, "data/shows.json"), shows);
  writeJson(path.join(siteRoot, "data/collections.json"), collections);
  const db = openDatabase(dbPath);
  const store = createImportStore({ db });
  const submissionStore = createSubmissionStore({ db });
  const service = createImportService({
    store,
    staticRoot: siteRoot,
    config: {
      DB_PATH: dbPath,
      DATA_ROOT: tempDir,
      ...(stagingRoot ? { IMPORT_STAGING_ROOT: stagingRoot } : {}),
      PODCAST_INDEX_API_KEY: "",
      PODCAST_INDEX_API_SECRET: "",
      PODCAST_INDEX_USER_AGENT: "Echo Import Tests",
      IMPORT_AUTO_WORKER: false,
      IMPORT_FETCH_TIMEOUT_MS: 2_000,
      IMPORT_DOCUMENT_MAX_BYTES: 2 * 1024 * 1024,
      IMPORT_COVER_MAX_BYTES: 2 * 1024 * 1024,
    },
    fetchImpl,
    onPublished,
  });
  return { db, store, submissionStore, service, siteRoot, tempDir };
}

function cleanup(context) {
  context.service.stop();
  context.db.close();
  fs.rmSync(context.tempDir, { recursive: true, force: true });
}

function createServiceWithCatalogCommitFailure(context) {
  const serviceModulePath = require.resolve("../lib/services/import-service");
  const catalogSourceModule = require("../../tools/lib/catalog-source");
  const originalServiceModule = require.cache[serviceModulePath];
  const originalWriter = catalogSourceModule.writeShowRecordsAtomically;
  catalogSourceModule.writeShowRecordsAtomically = (...args) => {
    const transaction = originalWriter(...args);
    const commit = transaction.commit;
    transaction.commit = () => {
      commit();
      throw new Error("simulated catalog commit failure");
    };
    return transaction;
  };
  delete require.cache[serviceModulePath];
  let createService;
  try {
    createService = require(serviceModulePath).createImportService;
  } finally {
    catalogSourceModule.writeShowRecordsAtomically = originalWriter;
    delete require.cache[serviceModulePath];
    if (originalServiceModule) require.cache[serviceModulePath] = originalServiceModule;
  }
  return createService({
    store: context.store,
    staticRoot: context.siteRoot,
    config: {
      DB_PATH: path.join(context.tempDir, "community.sqlite"),
      DATA_ROOT: context.tempDir,
      IMPORT_AUTO_WORKER: false,
      IMPORT_FETCH_TIMEOUT_MS: 2_000,
    },
    fetchImpl: sourceRichFetch(),
  });
}

test("ordinary discovery publication scope excludes non-English and actual-play/TTRPG candidates", () => {
  assert.equal(inferScopeStatus({ title: "La Noche", language: "es", primaryGenre: "fiction" }), "out-of-scope");
  assert.equal(inferScopeStatus({ title: "Dice & Dragons", language: "en", description: "An actual play tabletop campaign." }), "out-of-scope");
  assert.equal(inferScopeStatus({ title: "Signal Harbour", language: "en", description: "An English serialized fiction audio drama." }), "in-scope");
});

function appleEmptyResponse() {
  return new Response(JSON.stringify({ resultCount: 0, results: [] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function rssDocument({ title = "Signal Lost", website = "https://example.com/", feedUrl = "https://example.com/feed.xml", complete = false, feedType = "serial", fullCastKeyword = "" } = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"
      xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"
      xmlns:podcast="https://podcastindex.org/namespace/1.0">
      <channel>
        <title>${title}</title>
        <link>${website}</link>
        <itunes:author>Archive Studio</itunes:author>
        <itunes:subtitle>Strange transmissions from a missing station.</itunes:subtitle>
        <itunes:summary>A serialized fiction audio drama about a vanished research station.</itunes:summary>
        <itunes:image href="https://example.com/cover.jpg" />
        <language>en</language>
        <itunes:category text="Fiction"><itunes:category text="Drama" /></itunes:category>
        <itunes:keywords>${fullCastKeyword ? `${fullCastKeyword}, ` : ""}mystery, deep space, abandoned station, Science Fiction</itunes:keywords>
        <itunes:type>${feedType}</itunes:type>
        ${complete ? "<podcast:complete>true</podcast:complete>" : ""}
        <podcast:guid>4c4d1ac2-1ab3-42ad-8898-123456789abc</podcast:guid>
        <podcast:person role="writer" group="creative">Alex Writer</podcast:person>
        <podcast:funding url="https://example.com/support">Support the show</podcast:funding>
        <item>
          <guid>signal-1</guid><title>Episode 1</title>
          <itunes:duration>00:30:00</itunes:duration><itunes:season>1</itunes:season>
          <pubDate>Mon, 01 Jun 2026 00:00:00 GMT</pubDate>
          <podcast:transcript url="https://example.com/transcripts/1.vtt" type="text/vtt" language="en" />
        </item>
        <item>
          <guid>signal-bonus</guid><title>Behind the signal</title><itunes:episodeType>bonus</itunes:episodeType>
          <pubDate>Mon, 02 Jun 2026 00:00:00 GMT</pubDate>
        </item>
      </channel>
    </rss>`;
}

function sourceRichFetch({ conflictingWebsiteTitle = "", fullCastKeyword = "" } = {}) {
  return async (url) => {
    const value = String(url);
    if (value.startsWith("https://itunes.apple.com/search")) return appleEmptyResponse();
    if (value === "https://example.com/feed.xml") {
      return new Response(rssDocument({ fullCastKeyword }), { status: 200, headers: { "content-type": "application/rss+xml", etag: '"feed-v1"' } });
    }
    if (value === "https://example.com/" || value === "https://example.com") {
      const structured = conflictingWebsiteTitle
        ? `<script type="application/ld+json">${JSON.stringify({ "@type": "PodcastSeries", name: conflictingWebsiteTitle, description: "A serialized fiction audio drama about a vanished research station." })}</script>`
        : "";
      return new Response(`<!doctype html><html lang="en"><head>${structured}<title>Signal Lost</title></head><body><a href="https://open.spotify.com/show/abc123">Listen on Spotify</a><a href="https://podcasts.apple.com/us/podcast/id123456">Apple</a></body></html>`, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    if (value === "https://example.com/cover.jpg") {
      return new Response(coverBytes, { status: 200, headers: { "content-type": "image/jpeg" } });
    }
    throw new Error(`Unexpected fetch URL: ${value}`);
  };
}

test("seed upsert reuses exact identities and queues persistent work", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const first = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], actor: "CA" });
    const second = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], actor: "CA" });
    assert.equal(first.candidates[0].status, "queued");
    assert.equal(second.candidateIds[0], first.candidateIds[0]);
    assert.equal(context.service.listForMaintainer({ includeClosed: true }).total, 1);
    assert.equal(context.service.getRun(second.runId).progress.total, 1);
  } finally {
    cleanup(context);
  }
});

test("a delayed prepare worker cannot overwrite a candidate after its lease is reclaimed", async () => {
  let releaseFirstFetch;
  let signalFirstFetch;
  const firstFetchStarted = new Promise((resolve) => { signalFirstFetch = resolve; });
  const blockedFirstFetch = new Promise((resolve) => { releaseFirstFetch = resolve; });
  const firstFetch = async (url, init) => {
    if (String(url) === "https://example.com/feed.xml") {
      signalFirstFetch();
      await blockedFirstFetch;
      return new Response(rssDocument({ title: "Stale Worker Signal" }), { status: 200, headers: { "content-type": "application/rss+xml" } });
    }
    return sourceRichFetch()(url, init);
  };
  const context = createTempImportContext({ fetchImpl: firstFetch });
  let secondService;
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"] });
    const firstRun = context.service.processPendingJobs();
    await firstFetchStarted;
    const job = context.store.getRun(seeded.runId).jobs[0];
    context.db.prepare("UPDATE catalog_import_jobs SET lease_expires_at='2000-01-01T00:00:00Z' WHERE id=?").run(job.id);

    secondService = createImportService({
      store: context.store,
      staticRoot: context.siteRoot,
      config: { DB_PATH: path.join(context.tempDir, "community.sqlite"), DATA_ROOT: context.tempDir, IMPORT_AUTO_WORKER: false, IMPORT_FETCH_TIMEOUT_MS: 2_000 },
      fetchImpl: sourceRichFetch(),
    });
    await secondService.processPendingJobs();
    const currentCandidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    assert.equal(currentCandidate.title, "Signal Lost");

    releaseFirstFetch();
    await firstRun;
    const afterStaleWorker = context.service.getForMaintainer(seeded.candidateIds[0]);
    assert.equal(afterStaleWorker.title, currentCandidate.title);
    assert.equal(afterStaleWorker.status, currentCandidate.status);
    assert.equal(afterStaleWorker.sourceHealth.healthy, currentCandidate.sourceHealth.healthy);
  } finally {
    releaseFirstFetch();
    secondService?.stop();
    cleanup(context);
  }
});

test("a delayed stale cover fetch cannot erase the reclaimed worker's staged cover", async () => {
  let releaseFirstCover;
  let signalFirstCover;
  const firstCoverStarted = new Promise((resolve) => { signalFirstCover = resolve; });
  const blockedFirstCover = new Promise((resolve) => { releaseFirstCover = resolve; });
  const baseFetch = sourceRichFetch();
  const firstFetch = async (url, init) => {
    if (String(url) === "https://example.com/cover.jpg") {
      signalFirstCover();
      await blockedFirstCover;
      return new Response(alternateCoverBytes, { status: 200, headers: { "content-type": "image/jpeg" } });
    }
    return baseFetch(url, init);
  };
  const context = createTempImportContext({ fetchImpl: firstFetch });
  let secondService;
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"] });
    const firstRun = context.service.processPendingJobs();
    await firstCoverStarted;
    const job = context.store.getRun(seeded.runId).jobs[0];
    context.db.prepare("UPDATE catalog_import_jobs SET lease_expires_at='2000-01-01T00:00:00Z' WHERE id=?").run(job.id);

    secondService = createImportService({
      store: context.store,
      staticRoot: context.siteRoot,
      config: { DB_PATH: path.join(context.tempDir, "community.sqlite"), DATA_ROOT: context.tempDir, IMPORT_AUTO_WORKER: false, IMPORT_FETCH_TIMEOUT_MS: 2_000 },
      fetchImpl: sourceRichFetch(),
    });
    await secondService.processPendingJobs();
    const currentCandidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    const currentStagePath = currentCandidate.coverStage.stagedPath;
    assert.ok(fs.existsSync(currentStagePath));
    assert.deepEqual(fs.readFileSync(currentStagePath), coverBytes);

    releaseFirstCover();
    await firstRun;
    const afterStaleWorker = context.service.getForMaintainer(seeded.candidateIds[0]);
    assert.equal(afterStaleWorker.coverStage.stagedPath, currentStagePath);
    assert.ok(fs.existsSync(currentStagePath));
    assert.deepEqual(fs.readFileSync(currentStagePath), coverBytes);
    assert.equal(fs.readdirSync(path.join(context.tempDir, "import-staging", "covers")).length, 1, "stale cleanup removes only the stale lease's unreferenced directory");
  } finally {
    releaseFirstCover();
    secondService?.stop();
    cleanup(context);
  }
});

test("successful preparation replacement removes only the candidate's previous staged cover", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const firstCandidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    const firstStagePath = firstCandidate.coverStage.stagedPath;
    const firstStageDirectory = path.dirname(firstStagePath);

    const rerun = await context.service.hydrateForMaintainer(firstCandidate.id, "CA");
    const replacement = context.service.getForMaintainer(firstCandidate.id);
    assert.equal(rerun.status, "ready");
    assert.notEqual(replacement.coverStage.stagedPath, firstStagePath);
    assert.ok(fs.existsSync(replacement.coverStage.stagedPath));
    assert.equal(fs.existsSync(firstStagePath), false);
    assert.equal(fs.existsSync(firstStageDirectory), false);
    const candidateCoverDirectories = fs.readdirSync(path.join(context.tempDir, "import-staging", "covers"));
    assert.deepEqual(candidateCoverDirectories, [path.basename(path.dirname(replacement.coverStage.stagedPath))]);
  } finally {
    cleanup(context);
  }
});

test("closing a prepared candidate releases its private staged cover", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    const stagedPath = candidate.coverStage.stagedPath;
    const stagedDirectory = path.dirname(stagedPath);

    const rejected = await context.service.reviewForMaintainer(candidate.id, {
      status: "rejected",
      reviewedBy: "CA",
    }, "CA");

    assert.equal(rejected.status, "rejected");
    assert.equal(rejected.reviewedBy, "CA");
    assert.equal(Object.hasOwn(rejected.coverStage, "stagedPath"), false, "the cover evidence remains private without retaining its local file path");
    assert.equal(fs.existsSync(stagedPath), false);
    assert.equal(fs.existsSync(stagedDirectory), false);
  } finally {
    cleanup(context);
  }
});

test("import review events keep lifecycle metadata without reviewer labels or private notes", async () => {
  const context = createTempImportContext();
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"] });
    const candidateId = seeded.candidateIds[0];
    await context.service.reviewForMaintainer(candidateId, {
      status: "needs-review",
      scopeStatus: "in-scope",
      reviewedBy: "reviewer@example.org",
      reviewNotes: "Call reviewer@example.org about the source.",
    }, "authenticated-maintainer");

    const candidate = context.store.getCandidate(candidateId);
    const event = candidate.events.find((entry) => entry.eventType === "reviewed");
    assert.equal(event.eventType, "reviewed");
    assert.equal(event.actor, "authenticated-maintainer");
    assert.deepEqual(event.payload, { status: "needs-review", scopeStatus: "in-scope" });
    assert.doesNotMatch(JSON.stringify(event), /reviewer@example\.org|Call reviewer/);
    assert.equal(candidate.reviewedBy, "reviewer@example.org", "the existing candidate review field remains separate from the event record");
  } finally {
    cleanup(context);
  }
});

test("import review events allowlist edited field names and omit duplicate target values", async () => {
  const context = createTempImportContext();
  try {
    const seeded = await context.service.seedCandidates({
      searchResults: [{
        sourceType: "manual",
        sourceKey: "privacy-event-test",
        title: "Signal Lost",
        objective: { title: "Signal Lost" },
      }],
    });
    const candidateId = seeded.candidateIds[0];
    await context.service.reviewForMaintainer(candidateId, {
      status: "needs-review",
      duplicateOfShowId: "reviewer@example.org",
      duplicateOfCandidateId: "reviewer@example.org",
      details: {
        title: "Signal Lost",
        "reviewer@example.org": "unknown detail value",
      },
    }, "authenticated-maintainer");

    const event = context.store.getCandidate(candidateId).events.find((entry) => entry.eventType === "details-edited");
    assert.deepEqual(event.payload, {
      status: "needs-review",
      duplicateOfShowIdUpdated: true,
      duplicateOfCandidateIdUpdated: true,
      editedFields: ["title"],
    });
    assert.doesNotMatch(JSON.stringify(event), /reviewer@example\.org|unknown detail value/);
  } finally {
    cleanup(context);
  }
});

test("closing a queued candidate cancels its preparation job", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"] });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);

    const rejected = await context.service.reviewForMaintainer(candidate.id, {
      status: "rejected",
      reviewedBy: "CA",
    }, "CA");

    assert.equal(rejected.status, "rejected");
    assert.equal(rejected.reviewedBy, "CA");
    const run = context.service.getRun(seeded.runId);
    assert.equal(run.status, "failed");
    assert.equal(run.jobs[0].status, "failed");
    assert.match(run.jobs[0].error, /cancelled because the candidate was closed/i);
  } finally {
    cleanup(context);
  }
});

test("closing a candidate fences delayed preparation and removes its staged output", async () => {
  let releaseCover;
  let signalCover;
  const coverStarted = new Promise((resolve) => { signalCover = resolve; });
  const blockedCover = new Promise((resolve) => { releaseCover = resolve; });
  const baseFetch = sourceRichFetch();
  const fetchImpl = async (url, init) => {
    if (String(url) === "https://example.com/cover.jpg") {
      signalCover();
      await blockedCover;
    }
    return baseFetch(url, init);
  };
  const context = createTempImportContext({ fetchImpl });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"] });
    const processing = context.service.processPendingJobs();
    await coverStarted;

    await context.service.reviewForMaintainer(seeded.candidateIds[0], {
      status: "rejected",
      reviewedBy: "CA",
    }, "CA");
    releaseCover();
    await processing;

    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    assert.equal(candidate.status, "rejected");
    assert.equal(Object.hasOwn(candidate.coverStage, "stagedPath"), false);
    assert.equal(context.store.getRun(seeded.runId).jobs[0].status, "failed");
    assert.deepEqual(fs.readdirSync(path.join(context.tempDir, "import-staging", "covers")), []);
  } finally {
    releaseCover();
    cleanup(context);
  }
});

test("closing a candidate retains a staged cover still referenced by another candidate", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    const stagedPath = candidate.coverStage.stagedPath;
    const otherCandidate = context.store.createCandidate({ title: "Shared Cover Reference" });
    context.store.updateCandidate(otherCandidate.id, { coverStage: candidate.coverStage });

    await context.service.reviewForMaintainer(candidate.id, { status: "rejected", reviewedBy: "CA" }, "CA");

    assert.ok(fs.existsSync(stagedPath));
    assert.equal(context.store.getCandidate(otherCandidate.id).coverStage.stagedPath, stagedPath);
  } finally {
    cleanup(context);
  }
});

test("preparation cleanup respects the publisher lock and stale publication preserves newer candidate state", async () => {
  let releasePublication;
  let signalPublication;
  const publicationEntered = new Promise((resolve) => { signalPublication = resolve; });
  const publicationGate = new Promise((resolve) => { releasePublication = resolve; });
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const original = context.service.getForMaintainer(seeded.candidateIds[0]);
    const snapshotStagePath = original.coverStage.stagedPath;
    const publishPromise = context.service.publishForMaintainer(original.id, "CA", "imported", {
      prePublicationCheck: async () => {
        signalPublication();
        await publicationGate;
      },
    });
    await publicationEntered;

    const replacement = await context.service.hydrateForMaintainer(original.id, "CA");
    assert.ok(replacement.inputRevision > original.inputRevision);
    assert.notEqual(replacement.coverStage.stagedPath, snapshotStagePath);
    assert.ok(fs.existsSync(snapshotStagePath), "preparation cleanup skips the publisher's staged path while publish.lock is held");
    assert.ok(fs.existsSync(replacement.coverStage.stagedPath));

    releasePublication();
    await assert.rejects(publishPromise, (error) => error.code === "IMPORT_PUBLISHER_STALE_CANDIDATE");

    const current = context.service.getForMaintainer(original.id);
    assert.equal(current.inputRevision, replacement.inputRevision);
    assert.equal(current.status, "ready");
    assert.equal(current.coverStage.stagedPath, replacement.coverStage.stagedPath);
    assert.ok(fs.existsSync(current.coverStage.stagedPath), "the newer candidate's stage remains available");
    assert.equal(fs.existsSync(snapshotStagePath), false, "stale publication cleanup removes its now-unreferenced snapshot stage after rollback");
    assert.equal(readShowsFile(context.siteRoot).some((show) => show.id === original.preparedRecord.id), false);
  } finally {
    releasePublication();
    cleanup(context);
  }
});

test("preparation replacement is reclaimed when a stale publication plan aborts before catalog writes", async () => {
  let releasePublication;
  let signalPublication;
  const publicationEntered = new Promise((resolve) => { signalPublication = resolve; });
  const publicationGate = new Promise((resolve) => { releasePublication = resolve; });
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const original = context.service.getForMaintainer(seeded.candidateIds[0]);
    const replacedStagePath = original.coverStage.stagedPath;
    const stalePlan = new Error("The approved publication plan is stale.");
    stalePlan.code = "IMPORT_PUBLISH_PLAN_STALE";
    const publishPromise = context.service.publishForMaintainer(original.id, "CA", "imported", {
      prePublicationCheck: async () => {
        signalPublication();
        await publicationGate;
        throw stalePlan;
      },
    });
    await publicationEntered;

    const replacement = await context.service.hydrateForMaintainer(original.id, "CA");
    assert.notEqual(replacement.coverStage.stagedPath, replacedStagePath);
    assert.ok(fs.existsSync(replacedStagePath), "preparation leaves the old stage for the active publisher to reclaim safely");

    releasePublication();
    await assert.rejects(publishPromise, (error) => error.code === "IMPORT_PUBLISH_PLAN_STALE");
    assert.equal(fs.existsSync(replacedStagePath), false, "the publisher cleanup sweep removes the now-unreferenced old stage");
    assert.ok(fs.existsSync(replacement.coverStage.stagedPath), "the current candidate's stage remains referenced");
  } finally {
    releasePublication();
    cleanup(context);
  }
});

test("publication rejects same-revision candidate content changes after its snapshot", async () => {
  let releasePublication;
  let signalPublication;
  const publicationEntered = new Promise((resolve) => { signalPublication = resolve; });
  const publicationGate = new Promise((resolve) => { releasePublication = resolve; });
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const snapshot = context.service.getForMaintainer(seeded.candidateIds[0]);
    const publishPromise = context.service.publishForMaintainer(snapshot.id, "CA", "imported", {
      prePublicationCheck: async () => {
        signalPublication();
        await publicationGate;
      },
    });
    await publicationEntered;
    const updatedTitle = `${snapshot.title} (concurrent edit)`;
    context.store.updateCandidate(snapshot.id, { title: updatedTitle });
    releasePublication();

    await assert.rejects(publishPromise, (error) => error.code === "IMPORT_PUBLISHER_STALE_CANDIDATE");
    const current = context.service.getForMaintainer(snapshot.id);
    assert.equal(current.inputRevision, snapshot.inputRevision);
    assert.equal(current.title, updatedTitle);
    assert.equal(current.status, "ready");
    assert.equal(current.coverStage.stagedPath, snapshot.coverStage.stagedPath);
    assert.ok(fs.existsSync(current.coverStage.stagedPath), "a stage still referenced by the newer candidate remains available");
    assert.equal(readShowsFile(context.siteRoot).some((show) => show.id === snapshot.preparedRecord.id), false);
  } finally {
    releasePublication();
    cleanup(context);
  }
});

test("preparation replacement keeps a staged cover still referenced by another candidate", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    const sharedStagePath = candidate.coverStage.stagedPath;
    const otherCandidate = context.store.createCandidate({ title: "Shared Cover Reference" });
    context.store.updateCandidate(otherCandidate.id, { coverStage: candidate.coverStage });

    await context.service.hydrateForMaintainer(candidate.id, "CA");
    assert.notEqual(context.service.getForMaintainer(candidate.id).coverStage.stagedPath, sharedStagePath);
    assert.ok(fs.existsSync(sharedStagePath), "a stage referenced by another candidate is retained");
  } finally {
    cleanup(context);
  }
});

test("cover cleanup refuses symlink escapes at the covers root and lease directory", async () => {
  const rootLinkContext = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const stagingRoot = path.join(rootLinkContext.tempDir, "import-staging");
    const coversRoot = path.join(stagingRoot, "covers");
    const externalCoversRoot = path.join(rootLinkContext.tempDir, "external-covers");
    fs.mkdirSync(stagingRoot, { recursive: true });
    fs.mkdirSync(externalCoversRoot, { recursive: true });
    fs.symlinkSync(externalCoversRoot, coversRoot, "dir");

    const seeded = await rootLinkContext.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const candidate = rootLinkContext.service.getForMaintainer(seeded.candidateIds[0]);
    const priorStagePath = candidate.coverStage.stagedPath;
    await rootLinkContext.service.hydrateForMaintainer(candidate.id, "CA");
    assert.ok(fs.existsSync(priorStagePath), "a covers root symlink cannot redirect cleanup outside stagingRoot");
  } finally {
    cleanup(rootLinkContext);
  }

  const directoryLinkContext = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await directoryLinkContext.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const candidate = directoryLinkContext.service.getForMaintainer(seeded.candidateIds[0]);
    const priorStagePath = candidate.coverStage.stagedPath;
    const priorStageDirectory = path.dirname(priorStagePath);
    const externalStageDirectory = path.join(directoryLinkContext.tempDir, "external-stage-directory");
    fs.renameSync(priorStageDirectory, externalStageDirectory);
    fs.symlinkSync(externalStageDirectory, priorStageDirectory, "dir");

    await directoryLinkContext.service.hydrateForMaintainer(candidate.id, "CA");
    assert.ok(fs.existsSync(priorStagePath), "a lease directory symlink cannot redirect cleanup outside coversRoot");
  } finally {
    cleanup(directoryLinkContext);
  }
});

test("import service stays bound to its selected runtime through an atomic current switch", async () => {
  let runtimeA = "";
  let runtimeB = "";
  let current = "";
  const context = createTempImportContext({
    fetchImpl: sourceRichFetch(),
    staticRootForTempDir: (tempDir) => {
      runtimeA = path.join(tempDir, "runtime-a");
      runtimeB = path.join(tempDir, "runtime-b");
      current = path.join(tempDir, "current");
      fs.mkdirSync(runtimeA, { recursive: true });
      fs.mkdirSync(runtimeB, { recursive: true });
      writeJson(path.join(runtimeB, "data/shows.json"), []);
      writeJson(path.join(runtimeB, "data/collections.json"), []);
      fs.symlinkSync(runtimeA, current, "dir");
      return current;
    },
    stagingRootForTempDir: (tempDir) => path.join(tempDir, "current", "import-staging"),
  });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    const nextLink = path.join(context.tempDir, "current.next");
    fs.symlinkSync(runtimeB, nextLink, "dir");
    fs.renameSync(nextLink, current);

    const orphanDirectory = path.join(runtimeA, "import-staging", "covers", `${candidate.id}-${"c".repeat(64)}`);
    const orphanStagePath = path.join(orphanDirectory, path.basename(candidate.coverStage.stagedPath));
    fs.mkdirSync(orphanDirectory, { recursive: true });
    fs.copyFileSync(candidate.coverStage.stagedPath, orphanStagePath);

    await assert.rejects(context.service.publishForMaintainer(candidate.id, "CA", "imported", {
      prePublicationCheck: async () => {
        assert.ok(fs.existsSync(path.join(runtimeA, "import-staging", "publish.lock")), "the publisher lock stays under the selected runtime");
        throw new Error("stop before publication writes");
      },
    }), /stop before publication writes/);
    assert.equal(fs.existsSync(orphanStagePath), false, "the sweep removes only the orphan under the selected runtime");
    assert.ok(fs.existsSync(candidate.coverStage.stagedPath), "the referenced stage remains available in the selected runtime");

    await context.service.publishForMaintainer(candidate.id, "CA", "imported");
    assert.ok(readShowsFile(runtimeA).some((show) => show.id === candidate.preparedRecord.id));
    assert.equal(readShowsFile(runtimeB).some((show) => show.id === candidate.preparedRecord.id), false);
  } finally {
    cleanup(context);
  }
});

test("a delayed discovery worker cannot write after another worker reclaims its lease", async () => {
  let releaseFirstFetch;
  let signalFirstFetch;
  const firstFetchStarted = new Promise((resolve) => { signalFirstFetch = resolve; });
  const blockedFirstFetch = new Promise((resolve) => { releaseFirstFetch = resolve; });
  const results = {
    resultCount: 1,
    results: [{
      collectionId: 987654321,
      collectionName: "Discovery Signal",
      artistName: "Discovery Studio",
      description: "A fiction audio drama from a distant relay.",
      primaryGenreName: "Fiction",
      feedUrl: "https://discovery.example/feed.xml",
      collectionViewUrl: "https://podcasts.apple.com/us/podcast/discovery-signal/id987654321",
    }],
  };
  const firstFetch = async (url) => {
    if (String(url).startsWith("https://itunes.apple.com/search")) {
      signalFirstFetch();
      await blockedFirstFetch;
    }
    return new Response(JSON.stringify(results), { status: 200, headers: { "content-type": "application/json" } });
  };
  const currentFetch = async () => new Response(JSON.stringify(results), { status: 200, headers: { "content-type": "application/json" } });
  const context = createTempImportContext({ fetchImpl: firstFetch });
  let secondService;
  try {
    const source = context.store.createDiscoverySource({ name: "Lease recovery", sourceType: "apple-search", query: "fiction audio drama" });
    const run = context.store.createDiscoveryRun({ sourceId: source.id });
    const job = context.store.enqueueDiscoveryJob({ sourceId: source.id, runId: run.id });
    const firstRun = context.service.processPendingDiscoveryJobs();
    await firstFetchStarted;
    context.db.prepare("UPDATE catalog_discovery_jobs SET lease_expires_at='2000-01-01T00:00:00Z' WHERE id=?").run(job.id);

    secondService = createImportService({
      store: context.store,
      staticRoot: context.siteRoot,
      config: { DB_PATH: path.join(context.tempDir, "community.sqlite"), DATA_ROOT: context.tempDir, IMPORT_AUTO_WORKER: false, IMPORT_FETCH_TIMEOUT_MS: 2_000 },
      fetchImpl: currentFetch,
    });
    await secondService.processPendingDiscoveryJobs();
    const itemBeforeStaleWorker = context.db.prepare("SELECT source_item_key, last_run_id FROM catalog_discovery_items WHERE source_id=?").get(source.id);
    assert.ok(itemBeforeStaleWorker);
    assert.ok(itemBeforeStaleWorker.source_item_key);
    assert.equal(itemBeforeStaleWorker.last_run_id, run.id);
    assert.equal(context.store.getDiscoverySource(source.id).lastStatus, "completed");

    releaseFirstFetch();
    await firstRun;
    const itemAfterStaleWorker = context.db.prepare("SELECT source_item_key, last_run_id FROM catalog_discovery_items WHERE source_id=?").get(source.id);
    assert.equal(itemAfterStaleWorker.last_run_id, itemBeforeStaleWorker.last_run_id);
    assert.equal(context.store.getDiscoverySource(source.id).lastStatus, "completed");
    assert.equal(context.store.getDiscoveryRun(run.id).jobs[0].status, "completed");
  } finally {
    releaseFirstFetch();
    secondService?.stop();
    cleanup(context);
  }
});

test("discovery completion preserves source edits made while the remote query is running", async () => {
  let releaseSearch;
  let signalSearch;
  const searchStarted = new Promise((resolve) => { signalSearch = resolve; });
  const blockedSearch = new Promise((resolve) => { releaseSearch = resolve; });
  const fetchImpl = async (url) => {
    if (String(url).startsWith("https://itunes.apple.com/search")) {
      signalSearch();
      await blockedSearch;
    }
    return new Response(JSON.stringify({ resultCount: 0, results: [] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const context = createTempImportContext({ fetchImpl });
  try {
    const source = context.store.createDiscoverySource({
      name: "Mutable Search",
      sourceType: "apple-search",
      query: "old query",
      config: { limit: 1 },
      intervalMinutes: 60,
    });
    const run = context.store.createDiscoveryRun({ sourceId: source.id });
    context.store.enqueueDiscoveryJob({ sourceId: source.id, runId: run.id });
    const processing = context.service.processPendingDiscoveryJobs();
    await searchStarted;
    context.store.updateDiscoverySource(source.id, {
      ...source,
      name: "Edited Search",
      query: "new query",
      config: { limit: 2, includeBorderline: true },
      enabled: false,
      intervalMinutes: 90,
      nextRunAt: "2030-01-01T00:00:00.000Z",
      lastStatus: "edited",
      lastError: "pending edit",
    });
    releaseSearch();
    await processing;

    const completed = context.store.getDiscoverySource(source.id);
    assert.equal(completed.name, "Edited Search");
    assert.equal(completed.query, "new query");
    assert.deepEqual(completed.config, { limit: 2, includeBorderline: true });
    assert.equal(completed.enabled, false);
    assert.equal(completed.intervalMinutes, 90);
    assert.equal(completed.lastStatus, "completed");
    assert.equal(completed.lastError, "");
    assert.ok(completed.lastCheckedAt);
    assert.ok(Date.parse(completed.nextRunAt) >= Date.parse(completed.lastCheckedAt) + 89 * 60_000);
  } finally {
    releaseSearch();
    cleanup(context);
  }
});

test("discovery scheduling rolls back the run and job if source status persistence fails", () => {
  const context = createTempImportContext();
  try {
    const source = context.store.createDiscoverySource({ name: "Atomic Scheduling", sourceType: "apple-search", query: "fiction" });
    context.db.exec(`
      CREATE TRIGGER reject_discovery_schedule BEFORE UPDATE ON catalog_discovery_sources
      WHEN NEW.last_status='queued' BEGIN SELECT RAISE(ABORT, 'injected source update failure'); END;
    `);
    assert.throws(() => context.service.enqueueDiscoverySource(source.id), /injected source update failure/);
    assert.equal(context.db.prepare("SELECT COUNT(*) AS count FROM catalog_discovery_runs WHERE source_id=?").get(source.id).count, 0);
    assert.equal(context.db.prepare("SELECT COUNT(*) AS count FROM catalog_discovery_jobs WHERE source_id=?").get(source.id).count, 0);
    assert.equal(context.store.getDiscoverySource(source.id).lastStatus, "idle");

    context.db.exec("DROP TRIGGER reject_discovery_schedule");
    const queued = context.service.enqueueDiscoverySource(source.id);
    assert.equal(queued.source.lastStatus, "queued");
    assert.equal(context.store.getDiscoveryRun(queued.runId).jobs.length, 1);
    assert.equal(context.store.getDiscoveryRun(queued.runId).jobs[0].status, "queued");
  } finally {
    cleanup(context);
  }
});

test("claiming work terminalizes exhausted leases and refreshes related run state", async () => {
  const context = createTempImportContext();
  try {
    const seeded = await context.service.seedCandidates({ entries: ["Exhausted Import Signal"] });
    const importJob = context.store.getRun(seeded.runId).jobs[0];
    context.store.updateCandidate(importJob.candidateId, { status: "processing", lastRunId: seeded.runId });
    context.db.prepare(`
      UPDATE catalog_import_jobs
      SET status='processing', attempt_count=1, max_attempts=1, lease_owner='dead-worker',
          lease_expires_at='2000-01-01T00:00:00Z'
      WHERE id=?
    `).run(importJob.id);

    await context.service.processPendingJobs();
    assert.equal(context.service.getForMaintainer(importJob.candidateId).status, "failed");
    assert.equal(context.service.getRun(seeded.runId).status, "failed");
    assert.equal(context.service.getRun(seeded.runId).progress.failed, 1);

    const source = context.store.createDiscoverySource({ name: "Exhausted Discovery Signal", sourceType: "apple-search", query: "fiction", intervalMinutes: 60 });
    const discoveryRun = context.store.createDiscoveryRun({ sourceId: source.id, status: "processing" });
    const discoveryJob = context.store.enqueueDiscoveryJob({ sourceId: source.id, runId: discoveryRun.id, maxAttempts: 1 });
    context.db.prepare(`
      UPDATE catalog_discovery_jobs
      SET status='processing', attempt_count=1, lease_owner='dead-worker',
          lease_expires_at='2000-01-01T00:00:00Z'
      WHERE id=?
    `).run(discoveryJob.id);

    await context.service.processPendingDiscoveryJobs();
    assert.equal(context.store.getDiscoveryRun(discoveryRun.id).status, "failed");
    assert.equal(context.store.getDiscoveryRun(discoveryRun.id).progress.failed, 1);
    assert.equal(context.store.getDiscoverySource(source.id).lastStatus, "failed");
  } finally {
    cleanup(context);
  }
});

test("discovery sources persist seen results, suppress closed identities, and require an explicit reopen", async () => {
  const discoveryFetch = async (url) => {
    if (String(url).startsWith("https://itunes.apple.com/search")) {
      return new Response(JSON.stringify({
        resultCount: 1,
        results: [{
          collectionId: 987654321,
          collectionName: "Discovery Signal",
          artistName: "Discovery Studio",
          description: "A fiction audio drama from a distant relay.",
          primaryGenreName: "Fiction",
          feedUrl: "https://discovery.example/feed.xml",
          collectionViewUrl: "https://podcasts.apple.com/us/podcast/discovery-signal/id987654321",
        }],
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  const context = createTempImportContext({ fetchImpl: discoveryFetch });
  try {
    const source = context.service.createDiscoverySourceForMaintainer({
      name: "Focused fiction source",
      sourceType: "apple-search",
      query: "fiction audio drama",
      intervalMinutes: 60,
    });
    const scheduled = await context.service.runDueDiscovery({ force: true, actor: "test" });
    const run = await context.service.waitForDiscoveryRun(scheduled.runIds[0]);
    assert.equal(run.status, "completed");
    assert.equal(run.summary.found, 1);
    assert.equal(run.summary.candidateIds.length, 1);

    const candidateId = run.summary.candidateIds[0];
    const candidate = context.service.getForMaintainer(candidateId);
    assert.equal(candidate.discoverySourceId, source.id);
    assert.equal(candidate.discoveryRunId, run.id);

    await context.service.reviewForMaintainer(candidateId, { status: "rejected", reviewedBy: "CA" }, "CA");
    const reseed = await context.service.seedCandidates({
      searchResults: [{
        sourceType: "apple",
        sourceKey: "987654321",
        sourceUrl: "https://podcasts.apple.com/us/podcast/discovery-signal/id987654321",
        title: "Discovery Signal",
        creatorName: "Discovery Studio",
        objective: { appleCollectionId: "987654321", rssUrl: "https://discovery.example/feed.xml", primaryGenre: "Fiction" },
      }],
    });
    assert.equal(reseed.candidateIds.length, 0);
    assert.equal(reseed.suppressed[0].reason, "rejected");

    const reopened = context.service.reopenForMaintainer(candidateId, "CA");
    assert.equal(reopened.candidateIds[0], candidateId);
    assert.equal(context.service.getForMaintainer(candidateId).status, "queued");
  } finally {
    cleanup(context);
  }
});

test("batch preparation requeues every eligible open candidate and leaves closed candidates untouched", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({
      entries: ["https://example.com/feed.xml", "Second Signal", "Closed Signal"],
    });
    const [readyId, reviewId, closedId] = seeded.candidateIds;
    context.store.updateCandidate(readyId, { status: "ready" });
    context.store.updateCandidate(reviewId, { status: "needs-review" });
    context.store.updateCandidate(closedId, { status: "rejected" });

    const queued = context.service.rerunAllForMaintainer("CA");
    assert.deepEqual(new Set(queued.candidateIds), new Set([readyId, reviewId]));
    assert.equal(context.service.getRun(queued.runId).progress.total, 2);
    assert.equal(context.service.getForMaintainer(readyId).status, "queued");
    assert.equal(context.service.getForMaintainer(reviewId).status, "queued");
    assert.equal(context.service.getForMaintainer(closedId).status, "rejected");
  } finally {
    cleanup(context);
  }
});

test("a vetted new-show submission can enter the protected import lane without publication", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const sourceSubmission = context.submissionStore.createShowSubmission({
      submissionType: "show",
      status: "in-review",
      showTitle: "Submission Signal",
      creatorName: "Submission Studio",
      contactEmail: "",
      officialSite: "https://example.com/",
      rssOrListenLink: "https://example.com/feed.xml",
      payload: { shortDescription: "A factual submission ready for source enrichment.", selectedTags: ["fiction", "drama"] },
    });
    const submission = {
      id: sourceSubmission.id,
      submissionType: "show",
      status: "in-review",
      showTitle: "Submission Signal",
      creatorName: "Submission Studio",
      officialSite: "https://example.com/",
      rssOrListenLink: "https://example.com/feed.xml",
      payload: { shortDescription: "A factual submission ready for source enrichment.", selectedTags: ["fiction", "drama"] },
    };
    const result = await context.service.seedSubmissionForMaintainer({
      ...submission,
    }, "reviewer@example.org");
    assert.equal(result.candidateIds.length, 1);
    const candidate = context.service.getForMaintainer(result.candidateIds[0]);
    assert.equal(candidate.status, "queued");
    assert.equal(candidate.primarySourceType, "submission");
    assert.deepEqual(candidate.objective.sourceSubmissionIds, [submission.id]);
    const submissionEvidence = candidate.fieldEvidence.filter((item) => item.sourceType === "submission");
    assert.deepEqual(submissionEvidence.map((item) => item.fieldName).sort(), [
      "creatorName", "description", "rssUrl", "tagHints", "title", "websiteUrl",
    ]);
    assert.ok(submissionEvidence.every((item) => item.confidence === 0 && item.selected === false && item.method === "listener-submission"));
    assert.ok(submissionEvidence.every((item) => item.sourceSubmissionId === submission.id));
    assert.equal(submissionEvidence.find((item) => item.fieldName === "description").value, "A factual submission ready for source enrichment.");
    assert.match(candidate.events[0].eventType, /submission-handed-off|seeded/);
    assert.equal(candidate.events[0].actor, "authenticated-maintainer");
    assert.equal(candidate.jobs[0].payload.actor, "authenticated-maintainer");
    const run = context.store.getRun(result.runId);
    assert.deepEqual(run.input, { source: "show-submission-handoff", seedCount: 1 });
    assert.doesNotMatch(JSON.stringify(run.input), /Submission Signal|submission ready|example\.com|fiction|drama/i);
    const handoffEvent = candidate.events.find((event) => event.eventType === "submission-handed-off");
    assert.deepEqual(handoffEvent.payload, {});
    assert.doesNotMatch(JSON.stringify({
      events: candidate.events,
      jobs: candidate.jobs,
      run: run.input,
    }), /reviewer@example\.org/i);
    assert.equal(candidate.publishedShowId, "");
    assert.equal(context.submissionStore.getShowSubmission(submission.id).import_candidate_id, candidate.id);
    assert.equal(context.submissionStore.getShowSubmission(submission.id).status, "in-review");
    let submissionEvents = context.submissionStore.listSubmissionEvents(submission.id);
    assert.deepEqual(submissionEvents.map((event) => event.eventType), ["import-linked", "submission-created"]);
    assert.equal(submissionEvents[0].candidateId, candidate.id);

    const repeated = await context.service.seedSubmissionForMaintainer(submission, "CA");
    assert.equal(repeated.alreadyLinked, true);
    assert.equal(repeated.candidateIds[0], candidate.id);
    assert.equal(context.service.listForMaintainer({ includeClosed: true }).total, 1);
    assert.equal(context.submissionStore.listSubmissionEvents(submission.id).filter((event) => event.eventType === "import-linked").length, 1);

    await context.service.processPendingJobs();
    await context.service.waitForRun(result.runId);
    const ready = context.service.getForMaintainer(candidate.id);
    assert.equal(ready.status, "ready");
    assert.deepEqual(ready.objective.sourceSubmissionIds, [submission.id]);
    assert.equal(ready.fieldEvidence.filter((item) => item.sourceType === "submission").length, submissionEvidence.length);
    assert.equal(context.submissionStore.getShowSubmission(submission.id).status, "in-review");
    const published = await context.service.publishForMaintainer(candidate.id, "CA", "imported");
    const resolved = context.submissionStore.getShowSubmission(submission.id);
    assert.equal(published.candidate.status, "published");
    assert.equal(resolved.status, "accepted");
    assert.equal(resolved.import_resolved_show_id, published.showId);
    assert.equal(resolved.reviewed_by, "CA");
    submissionEvents = context.submissionStore.listSubmissionEvents(submission.id);
    assert.equal(submissionEvents[0].eventType, "submission-resolved");
    assert.equal(submissionEvents[0].previousStatus, "in-review");
    assert.equal(submissionEvents[0].nextStatus, "accepted");
    assert.equal(submissionEvents[0].candidateId, candidate.id);
    assert.equal(submissionEvents[0].showId, published.showId);

    const secondSourceSubmission = context.submissionStore.createShowSubmission({
      submissionType: "show",
      status: "in-review",
      showTitle: "Submission Signal",
      creatorName: "Submission Studio",
      contactEmail: "",
      officialSite: "https://example.com/",
      rssOrListenLink: "https://example.com/feed.xml",
      payload: { shortDescription: "A factual submission ready for source enrichment.", selectedTags: ["fiction", "drama"] },
    });
    const secondSubmission = {
      id: secondSourceSubmission.id,
      submissionType: "show",
      status: "in-review",
      showTitle: "Submission Signal",
      creatorName: "Submission Studio",
      officialSite: "https://example.com/",
      rssOrListenLink: "https://example.com/feed.xml",
      payload: { shortDescription: "A factual submission ready for source enrichment.", selectedTags: ["fiction", "drama"] },
    };
    const linkedPublished = await context.service.seedSubmissionForMaintainer(secondSubmission, "CA");
    assert.equal(linkedPublished.suppressed[0].reason, "published");
    const publishedCandidate = context.service.getForMaintainer(candidate.id);
    assert.deepEqual(publishedCandidate.objective.sourceSubmissionIds, [submission.id, secondSubmission.id]);
    const titleOrigins = publishedCandidate.fieldEvidence.filter((item) => item.sourceType === "submission" && item.fieldName === "title");
    assert.deepEqual(titleOrigins.map((item) => item.sourceSubmissionId), [submission.id]);
    assert.ok(publishedCandidate.fieldEvidence.every((item) => item.sourceSubmissionId !== secondSubmission.id));
    assert.equal(context.submissionStore.getShowSubmission(secondSubmission.id).import_candidate_id, candidate.id);
  } finally {
    cleanup(context);
  }
});

test("submission handoff claims serialize concurrent requests and recover stale claims", () => {
  const context = createTempImportContext();
  try {
    const submission = context.submissionStore.createShowSubmission({
      submissionType: "show",
      status: "in-review",
      showTitle: "Claimed Submission Signal",
      creatorName: "Submission Studio",
      contactEmail: "",
      officialSite: "https://example.com/",
      rssOrListenLink: "https://example.com/feed.xml",
      payload: {},
    });
    const now = Date.now();
    const firstClaimAt = new Date(now - 1_000).toISOString();
    const staleBefore = new Date(now - 120_000).toISOString();

    assert.equal(context.store.claimSubmissionHandoff(submission.id, {
      startedAt: firstClaimAt,
      staleBefore,
    }), true);
    assert.equal(context.store.claimSubmissionHandoff(submission.id, {
      startedAt: new Date(now).toISOString(),
      staleBefore,
    }), false);
    assert.equal(context.store.getSubmissionHandoff(submission.id).startedAt, firstClaimAt);

    assert.equal(context.store.claimSubmissionHandoff(submission.id, {
      startedAt: new Date(now).toISOString(),
      staleBefore: new Date(now + 1_000).toISOString(),
    }), true);
    assert.equal(context.store.getSubmissionHandoff(submission.id).startedAt, new Date(now).toISOString());
  } finally {
    cleanup(context);
  }
});

test("publishing an import never changes a linked rejected submission", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const sourceSubmission = context.submissionStore.createShowSubmission({
      submissionType: "show",
      status: "in-review",
      showTitle: "Rejected Submission Signal",
      creatorName: "Submission Studio",
      contactEmail: "",
      officialSite: "https://example.com/",
      rssOrListenLink: "https://example.com/feed.xml",
      payload: { shortDescription: "A factual submission ready for source enrichment." },
    });
    const handoff = await context.service.seedSubmissionForMaintainer({
      id: sourceSubmission.id,
      submissionType: "show",
      status: "in-review",
      showTitle: "Rejected Submission Signal",
      creatorName: "Submission Studio",
      officialSite: "https://example.com/",
      rssOrListenLink: "https://example.com/feed.xml",
      payload: { shortDescription: "A factual submission ready for source enrichment." },
    }, "CA");
    const candidateId = handoff.candidateIds[0];
    await context.service.processPendingJobs();
    await context.service.waitForRun(handoff.runId);
    context.submissionStore.updateShowSubmissionReview(sourceSubmission.id, { status: "rejected", reviewedBy: "CA" });
    await context.service.publishForMaintainer(candidateId, "CA", "imported");
    const resolved = context.submissionStore.getShowSubmission(sourceSubmission.id);
    assert.equal(resolved.status, "rejected");
    assert.equal(resolved.import_resolved_show_id, "");
    const submissionEvents = context.submissionStore.listSubmissionEvents(sourceSubmission.id);
    assert.ok(submissionEvents.some((event) => event.eventType === "submission-rejected"));
    assert.ok(!submissionEvents.some((event) => event.eventType === "submission-resolved"));
  } finally {
    cleanup(context);
  }
});

test("publication recovery restores the linked submission with its import candidate", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const sourceSubmission = context.submissionStore.createShowSubmission({
      submissionType: "show",
      status: "in-review",
      showTitle: "Recovery Submission Signal",
      creatorName: "Submission Studio",
      contactEmail: "",
      officialSite: "https://example.com/",
      rssOrListenLink: "https://example.com/feed.xml",
      payload: { shortDescription: "A factual submission ready for source enrichment." },
    });
    const handoff = await context.service.seedSubmissionForMaintainer({
      id: sourceSubmission.id,
      submissionType: "show",
      status: "in-review",
      showTitle: "Recovery Submission Signal",
      creatorName: "Submission Studio",
      officialSite: "https://example.com/",
      rssOrListenLink: "https://example.com/feed.xml",
      payload: { shortDescription: "A factual submission ready for source enrichment." },
    }, "CA");
    await context.service.processPendingJobs();
    await context.service.waitForRun(handoff.runId);
    const candidate = context.service.getForMaintainer(handoff.candidateIds[0]);
    const snapshot = context.store.publicationSnapshot([candidate]);

    context.store.withTransaction(() => {
      context.store.updateCandidate(candidate.id, {
        status: "published",
        publishedShowId: candidate.preparedRecord.id,
        reviewedBy: "CA",
        reviewedAt: "2026-11-25T12:00:00.000Z",
      });
      context.store.resolveSubmissionLinksForCandidate(candidate.id, candidate.preparedRecord.id, "CA", "2026-11-25T12:00:00.000Z");
    });
    assert.equal(context.submissionStore.getShowSubmission(sourceSubmission.id).status, "accepted");

    context.store.restorePublicationSnapshot(snapshot);
    assert.equal(context.service.getForMaintainer(candidate.id).status, "ready");
    const restored = context.submissionStore.getShowSubmission(sourceSubmission.id);
    assert.equal(restored.status, "in-review");
    assert.equal(restored.import_resolved_show_id, "");
    assert.equal(restored.reviewed_at, null);
    let submissionEvents = context.submissionStore.listSubmissionEvents(sourceSubmission.id);
    assert.equal(submissionEvents[0].eventType, "publication-restored");
    assert.equal(submissionEvents[0].actorKind, "system");
    context.store.restorePublicationSnapshot(snapshot);
    submissionEvents = context.submissionStore.listSubmissionEvents(sourceSubmission.id);
    assert.equal(submissionEvents.filter((event) => event.eventType === "publication-restored").length, 1);
  } finally {
    cleanup(context);
  }
});

test("exact Apple title discovery is confirmed by collection lookup and cached separately", async () => {
  const baseFetch = sourceRichFetch();
  let lookupCount = 0;
  const appleResult = {
    collectionId: 123456,
    collectionName: "Signal Lost",
    artistName: "Test Network",
    collectionViewUrl: "https://podcasts.apple.com/us/podcast/signal-lost/id123456",
    feedUrl: "https://example.com/feed.xml",
    artworkUrl600: "https://example.com/cover.jpg",
    genres: ["Fiction"],
    kind: "podcast",
  };
  const context = createTempImportContext({
    fetchImpl: async (url, init) => {
      const value = String(url);
      if (value.startsWith("https://itunes.apple.com/search")) {
        return new Response(JSON.stringify({ resultCount: 1, results: [appleResult] }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (value.startsWith("https://itunes.apple.com/lookup")) {
        lookupCount += 1;
        return new Response(JSON.stringify({ resultCount: 1, results: [appleResult] }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return baseFetch(url, init);
    },
  });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["Signal Lost"], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    assert.equal(candidate.status, "ready");
    assert.equal(lookupCount, 1);
    assert.equal(candidate.sources.find((source) => source.sourceType === "apple").normalized.identityExact, true);
    assert.ok(candidate.fieldEvidence.some((item) => item.fieldName === "appleCollectionId" && item.sourceType === "apple" && item.confidence === 0.9));
    assert.ok(context.store.getSourceCache("apple-search", "signal-lost"));
    assert.ok(context.store.getSourceCache("apple", "123456"));
  } finally {
    cleanup(context);
  }
});

test("a source-rich RSS import becomes review-and-publish ready and publishes without catalog editing", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], actor: "CA", autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    assert.equal(candidate.status, "ready");
    assert.equal(candidate.readiness.ready, true);
    assert.equal(candidate.preparedRecord.reviewStatus, "imported");
    assert.equal(candidate.readiness.publicationEligibility.imported.eligible, true);
    assert.equal(candidate.readiness.publicationEligibility.indexedOnly.eligible, false);
    assert.deepEqual(candidate.preparedRecord.tones, []);
    assert.deepEqual(candidate.preparedRecord.similarTo, []);
    assert.deepEqual(candidate.preparedRecord.formats, []);
    assert.equal(candidate.preparedRecord.metadata.import.fields.formats.method, "removed-rss-feed-type");
    assert.deepEqual(candidate.preparedRecord.genres, ["drama"]);
    assert.equal(candidate.preparedRecord.metadata.import.fields.genres.method, "deterministic-category-mapping");
    assert.deepEqual(candidate.preparedRecord.tags, []);
    assert.equal(candidate.preparedRecord.metadata.import.fields.tags, undefined);
    assert.equal(candidate.preparedRecord.length.episodes, 1);
    assert.equal(candidate.preparedRecord.length.episodeCounts.bonus, 1);
    assert.equal(candidate.preparedRecord.length.totalObservedHours, 0.5);
    assert.equal(candidate.preparedRecord.length.durationCoverage, 1);
    assert.deepEqual(candidate.preparedRecord.length.observedSeasons, [1]);
    assert.equal(candidate.preparedRecord.availability.transcripts, "1 observed episodes");
    assert.deepEqual(candidate.preparedRecord.availability.transcriptLanguages, ["English"]);
    assert.deepEqual(candidate.preparedRecord.availability.transcriptFormats, ["text/vtt"]);
    assert.equal(candidate.preparedRecord.metadata.importOfficialSummary, "A serialized fiction audio drama about a vanished research station.");
    assert.equal(candidate.coverStage.width, 1200);
    assert.equal(candidate.coverStage.echoPublishable, true);
    assert.ok(candidate.fieldEvidence.some((item) => item.fieldName === "description" && item.confidence === 0.95));
    const stagedPath = candidate.coverStage.stagedPath;
    const stagedDirectory = path.dirname(stagedPath);
    const unrelatedDirectory = path.join(context.tempDir, "import-staging", "covers", "unrelated-preserved-directory");
    fs.mkdirSync(unrelatedDirectory, { recursive: true });
    fs.writeFileSync(path.join(unrelatedDirectory, "keep.txt"), "not owned by this candidate");

    const published = await context.service.publishForMaintainer(candidate.id, "CA", "imported");
    assert.equal(published.candidate.status, "published");
    assert.equal(published.buildCount, 1);
    assert.equal(Object.hasOwn(published.candidate.coverStage, "stagedPath"), false);
    assert.equal(published.candidate.coverStage.sha256, candidate.coverStage.sha256);
    assert.equal(fs.existsSync(stagedPath), false);
    assert.equal(fs.existsSync(stagedDirectory), false);
    assert.equal(fs.readFileSync(path.join(unrelatedDirectory, "keep.txt"), "utf8"), "not owned by this candidate");
    assert.deepEqual(fs.readdirSync(path.join(context.tempDir, "import-staging", "covers")), ["unrelated-preserved-directory"]);
    const record = readShowsFile(context.siteRoot).find((show) => show.id === published.showId);
    assert.ok(record);
    assert.equal(record.status, "published");
    assert.equal(record.reviewStatus, "imported");
    assert.equal(record.verification.status, "automated-source-checked");
    assert.equal(record.ratings.archive, undefined);
    assert.ok(fs.existsSync(path.join(context.siteRoot, record.cover)));
  } finally {
    cleanup(context);
  }
});

test("an explicit source full-cast label becomes a deterministic imported format", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch({ fullCastKeyword: "full-cast" }) });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    assert.deepEqual(candidate.preparedRecord.formats, ["full-cast"]);
    assert.equal(candidate.preparedRecord.metadata.import.fields.formats.method, "deterministic-source-format");
    assert.ok(candidate.preparedRecord.metadata.import.fields.formats.sources.some((source) => source.sourceType === "rss"));
  } finally {
    cleanup(context);
  }
});

test("RSS itunes:type is retained as objective feed metadata but never classifies narrative format", async () => {
  for (const feedType of ["episodic", "serial"]) {
    const baseFetch = sourceRichFetch();
    const context = createTempImportContext({
      fetchImpl: async (url, init) => {
        if (String(url) === "https://example.com/feed.xml") {
          return new Response(rssDocument({ feedType }), {
            status: 200,
            headers: { "content-type": "application/rss+xml" },
          });
        }
        return baseFetch(url, init);
      },
    });
    try {
      const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
      const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
      assert.deepEqual(candidate.preparedRecord.formats, []);
      assert.equal(candidate.preparedRecord.metadata.import.fields.feedType.method, "direct");
      assert.equal(candidate.preparedRecord.metadata.import.fields.formats.method, "removed-rss-feed-type");
    } finally {
      cleanup(context);
    }
  }
});

test("indexed-only publication requires a current factual review and re-preparation invalidates it", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const candidateId = seeded.candidateIds[0];
    await assert.rejects(
      context.service.publishForMaintainer(candidateId, "CA", "indexed-only"),
      /current factual review/i,
    );

    const reviewed = context.service.markFactsReviewedForMaintainer(candidateId, "CA");
    assert.equal(reviewed.factsReviewedRevision, reviewed.inputRevision);
    assert.equal(reviewed.readiness.publicationEligibility.indexedOnly.eligible, true);

    const rerun = context.service.enqueueForMaintainer(candidateId, { actor: "CA", incrementRevision: true });
    await context.service.processPendingJobs();
    await context.service.waitForRun(rerun.runId);
    const stale = context.service.getForMaintainer(candidateId);
    assert.notEqual(stale.factsReviewedRevision, stale.inputRevision);
    assert.equal(stale.readiness.publicationEligibility.indexedOnly.eligible, false);

    context.service.markFactsReviewedForMaintainer(candidateId, "CA");
    const published = await context.service.publishForMaintainer(candidateId, "CA", "indexed-only");
    const record = readShowsFile(context.siteRoot).find((show) => show.id === published.showId);
    assert.equal(record.reviewStatus, "indexed-only");
    assert.equal(record.verification.status, "maintainer-source-reviewed");
  } finally {
    cleanup(context);
  }
});

test("a factually reviewed Imported entry can be promoted without exposing reviewer identity publicly", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const candidateId = seeded.candidateIds[0];
    const published = await context.service.publishForMaintainer(candidateId, "CA", "imported");
    context.service.markFactsReviewedForMaintainer(candidateId, "CA");
    const result = await context.service.promoteForMaintainer(candidateId, "CA");
    assert.equal(result.reviewStatus, "indexed-only");
    const record = readShowsFile(context.siteRoot).find((show) => show.id === published.showId);
    assert.equal(record.reviewStatus, "indexed-only");
    assert.equal(record.verification.status, "maintainer-source-reviewed");
    assert.equal(record.metadata.import.factualReview.reviewedBy, "CA");
  } finally {
    cleanup(context);
  }
});

test("an Imported record can use a protected factual elevation update before indexed-only promotion", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const imported = await context.service.publishForMaintainer(seeded.candidateIds[0], "CA", "imported");
    const draft = context.service.createElevationUpdateForMaintainer(imported.showId, "CA");
    await context.service.processPendingJobs();
    await context.service.waitForRun(draft.runId);
    const candidateId = draft.candidateIds[0];
    const ready = context.service.getForMaintainer(candidateId);
    assert.equal(ready.mode, "update");
    assert.equal(ready.existingShowId, imported.showId);
    assert.equal(ready.status, "ready", JSON.stringify(ready.readiness?.blockers));
    context.service.markFactsReviewedForMaintainer(candidateId, "CA");
    const result = await context.service.promoteElevationForMaintainer(candidateId, "CA");
    assert.equal(result.reviewStatus, "indexed-only");
    const record = readShowsFile(context.siteRoot).find((show) => show.id === imported.showId);
    assert.equal(record.reviewStatus, "indexed-only");
    assert.equal(record.metadata.import.factualReview.reviewedBy, "CA");
  } finally {
    cleanup(context);
  }
});

test("maintainer enrichment prepares source-backed discovery detail without creating editorial content", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], actor: "CA", autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    const updated = await context.service.reviewForMaintainer(candidate.id, {
      status: "ready",
      scopeStatus: "in-scope",
      reviewedBy: "CA",
      details: {
        title: candidate.objective.title,
        subtitle: "Strange transmissions from a missing station.",
        creatorName: candidate.objective.creatorName,
        networkName: candidate.objective.networkName,
        description: candidate.objective.description,
        categories: candidate.objective.categories.join(", "),
        tags: "Sci-fi, Space, Floating city",
        taxonomyExceptionRationale: "The setting is unusually central, but this needs taxonomy review before it can affect discovery.",
        language: candidate.objective.language,
        rssUrl: candidate.objective.rssUrl,
        websiteUrl: candidate.objective.websiteUrl,
        appleUrl: candidate.objective.appleUrl,
        spotifyUrl: candidate.objective.spotifyUrl,
        episodeCount: candidate.objective.episodeCount,
        seasonCount: candidate.objective.seasonCount,
        avgEpisodeMinutes: candidate.objective.avgEpisodeMinutes,
        firstPublicationDate: candidate.objective.firstPublicationDate?.slice(0, 10),
        latestPublicationDate: candidate.objective.latestPublicationDate?.slice(0, 10),
        completionStatus: "ongoing",
        formats: "Serialized, Full cast",
        tones: "Atmospheric, Suspenseful",
        themes: "Isolation, First contact",
        contentNotes: "Official advisory: strong language",
        credits: "Alex Writer — writer\nMorgan Voice — cast",
        patreonUrl: "https://patreon.com/signal-lost",
        koFiUrl: "",
        discordUrl: "https://discord.gg/signal-lost",
        youtubeUrl: "",
        socialUrls: "https://instagram.com/signal-lost",
        cadenceLabel: "Weekly",
        externalVerification: JSON.stringify({
          sourceUrls: ["https://example.com/feed.xml"],
          fieldSources: { formats: ["https://example.com/about"] },
          notes: "Credits and cadence checked against the official about page.",
          uncertainFields: ["Runtime remains unresolved in the available source material."],
        }),
      },
    }, "CA");

    assert.equal(updated.preparedRecord.subtitle, "Strange transmissions from a missing station.");
    assert.deepEqual(updated.preparedRecord.tones, ["Atmospheric", "Suspenseful"]);
    assert.deepEqual(updated.preparedRecord.themes, ["Isolation", "First contact"]);
    assert.deepEqual(updated.preparedRecord.contentNotes, ["Official advisory: strong language"]);
    assert.ok(updated.preparedRecord.formats.includes("Full cast"));
    assert.deepEqual(updated.preparedRecord.cast, ["Morgan Voice"]);
    assert.equal(updated.preparedRecord.officialLinks.patreon, "https://patreon.com/signal-lost");
    assert.equal(updated.preparedRecord.metadata.schedule.label, "Weekly");
    assert.equal(updated.preparedRecord.metadata.import.externalResearch.notes, "Credits and cadence checked against the official about page.");
    assert.deepEqual(updated.preparedRecord.metadata.researchGaps, ["Runtime remains unresolved in the available source material."]);
    assert.equal(updated.preparedRecord.metadata.import.fields.genres.method, "maintainer-edit");
    assert.equal(updated.readiness.publicationEligibility.imported.eligible, false);
    assert.ok(updated.readiness.publicationEligibility.imported.blockers.some((blocker) => blocker.code === "import-curated-discovery" && blocker.field === "genres"));
    assert.deepEqual(updated.preparedRecord.tags, ["Sci-fi", "Space"]);
    assert.deepEqual(updated.preparedRecord.metadata.import.taxonomyProposals, [{
      label: "Floating city",
      status: "deprecated",
      rationale: "The setting is unusually central, but this needs taxonomy review before it can affect discovery.",
      evidence: [],
    }]);
    assert.ok(updated.readiness.warnings.some((warning) => warning.code === "taxonomy-proposals"));
    assert.equal(updated.preparedRecord.archiveTake, "");
    assert.deepEqual(updated.preparedRecord.ratings, {});
  } finally {
    cleanup(context);
  }
});

test("high-confidence official disagreement blocks publication and exposes reviewer-selectable evidence", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch({ conflictingWebsiteTitle: "Signal Harbour" }) });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    assert.equal(candidate.status, "needs-review");
    assert.ok(candidate.conflicts.some((conflict) => conflict.fieldName === "title" && conflict.blocking));
    assert.ok(candidate.readiness.blockers.some((blocker) => blocker.code === "source-conflict"));
    const rssTitle = candidate.fieldEvidence.find((item) => item.fieldName === "title" && item.sourceType === "rss");
    const queued = context.service.selectEvidenceForMaintainer(candidate.id, "title", rssTitle.id, "CA");
    await context.service.processPendingJobs();
    await context.service.waitForRun(queued.runId);
    const resolved = context.service.getForMaintainer(candidate.id);
    assert.equal(resolved.objective.title, "Signal Lost");
    assert.equal(resolved.conflicts.some((conflict) => conflict.fieldName === "title"), false);
    assert.equal(resolved.status, "ready");
  } finally {
    cleanup(context);
  }
});

test("authenticated Amazon Music identity verification stays separate from RSS and rejects duplicate IDs", async () => {
  const amazonId = "3c2ab8bc-6eda-429e-b320-01d6bdcf5a61";
  const amazonUrl = `https://music.amazon.co.uk/podcasts/${amazonId}/optog`;
  const fetchImpl = async (url) => {
    if (String(url).startsWith("https://itunes.apple.com/search")) return appleEmptyResponse();
    if (String(url).startsWith(`https://music.amazon.co.uk/podcasts/${amazonId}`)) {
      return new Response("<html><title>Amazon Music</title></html>", { status: 200, headers: { "content-type": "text/html" } });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  const context = createTempImportContext({ fetchImpl });
  try {
    const first = await context.service.seedCandidates({ searchResults: [{
      sourceType: "submission",
      sourceKey: "optog-submission",
      sourceUrl: "https://shortwave.studio/optog/",
      title: "OPTOg",
      creatorName: "ShortWave.STUDIO",
      objective: {
        title: "アーカイブ: OPTOg",
        creatorName: "ShortWave.STUDIO",
        description: "Fictional audio PINGs from ShortWave.STUDIO.",
        amazonMusicUrl: amazonUrl,
        externalIdentityProposal: {
          provider: "amazon-music",
          title: "OPTOg",
          creatorName: "ShortWave.STUDIO",
          description: "Fictional radio-style comedy from ShortWave.STUDIO. OPTOg's PINGs bring together virtual hosts for short, scripted conversations about unusual questions. Written by Yuta Hayakawa. All voices and some images are AI-generated.",
          url: amazonUrl,
          status: "proposed-unverified",
        },
      },
    }], autoHydrate: true });
    const firstId = first.candidateIds[0];
    assert.equal(context.service.getForMaintainer(firstId).status, "needs-review");
    assert.equal(context.service.getForMaintainer(firstId).readiness.checks.stableIdentity, false);
    await assert.rejects(
      context.service.verifyExternalIdentityForMaintainer(firstId, { provider: "amazon-music", url: amazonUrl, confirmedTitle: "Wrong show", confirmedCreator: "ShortWave.STUDIO", confirmedMatch: true }, "test-maintainer"),
      (error) => error.code === "IMPORT_EXTERNAL_IDENTITY_CONFIRMATION_REQUIRED",
    );
    await assert.rejects(
      context.service.verifyExternalIdentityForMaintainer(firstId, { provider: "amazon-music", url: amazonUrl, confirmedTitle: "OPTOg", confirmedCreator: "ShortWave.STUDIO", confirmedMatch: true }, "test-maintainer"),
      (error) => error.code === "IMPORT_EXTERNAL_IDENTITY_CONFIRMATION_REQUIRED",
    );
    const verified = await context.service.verifyExternalIdentityForMaintainer(firstId, {
      provider: "amazon-music",
      url: amazonUrl,
      confirmedTitle: "OPTOg",
      confirmedCreator: "ShortWave.STUDIO",
      confirmedMatch: true,
      confirmedDescriptionMatch: true,
    }, "test-maintainer");
    await context.service.processPendingJobs();
    await context.service.waitForRun(verified.runId);
    const prepared = context.service.getForMaintainer(firstId);
    assert.equal(prepared.objective.title, "OPTOg");
    assert.equal(prepared.title, "OPTOg");
    assert.equal(prepared.objective.description, "Fictional radio-style comedy from ShortWave.STUDIO. OPTOg's PINGs bring together virtual hosts for short, scripted conversations about unusual questions. Written by Yuta Hayakawa. All voices and some images are AI-generated.");
    assert.ok(prepared.fieldEvidence.some((item) => item.fieldName === "title" && item.value === "OPTOg" && item.sourceType === "amazon-music" && item.selected));
    assert.ok(prepared.fieldEvidence.some((item) => item.fieldName === "creatorName" && item.value === "ShortWave.STUDIO" && item.sourceType === "amazon-music" && item.selected));
    assert.ok(prepared.fieldEvidence.some((item) => item.fieldName === "description" && item.value === prepared.objective.description && item.sourceType === "amazon-music" && item.selected));
    assert.equal(prepared.objective.externalIdentity.provider, "amazon-music");
    assert.equal(prepared.objective.externalIdentity.verifiedBy, "test-maintainer");
    assert.equal(prepared.objective.amazonMusicId, amazonId);
    assert.equal(prepared.objective.rssUrl || "", "");
    assert.equal(prepared.objective.podcastGuid || "", "");
    assert.equal(prepared.preparedRecord.length.countQualifier, "unknown");
    assert.equal(prepared.preparedRecord.length.episodes, undefined);
    assert.equal(prepared.preparedRecord.length.episodeCounts, undefined);
    assert.equal(prepared.readiness.checks.stableIdentity, true);
    assert.equal(prepared.provenance.fields.amazonMusicId.confidence, 0.9);
    assert.ok(prepared.provenance.fields.description.confidence >= 0.9);
    assert.equal(prepared.preparedRecord.metadata.import.identifiers.amazonMusicId, amazonId);
    assert.equal(prepared.factsReviewedAt || "", "");

    const second = await context.service.seedCandidates({ searchResults: [{
      sourceType: "submission",
      sourceKey: "different-submission",
      sourceUrl: "https://shortwave.studio/optog/",
      title: "Different candidate",
      creatorName: "Different creator",
      objective: { title: "Different candidate", creatorName: "Different creator", description: "A separate candidate for collision testing.", amazonMusicUrl: amazonUrl },
    }], autoHydrate: true });
    await assert.rejects(
      context.service.verifyExternalIdentityForMaintainer(second.candidateIds[0], {
        provider: "amazon-music", url: amazonUrl, confirmedTitle: "Different candidate", confirmedCreator: "Different creator", confirmedMatch: true,
      }, "test-maintainer"),
      (error) => error.code === "IMPORT_EXTERNAL_IDENTITY_COLLISION",
    );
  } finally {
    cleanup(context);
  }
});

test("pending editorial recommendations stay separate from objective metadata and lifecycle status can stay unknown", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  const feedUrl = "https://example.com/feed.xml";
  try {
    const seeded = await context.service.seedCandidates({ searchResults: [{
      sourceType: "rss",
      sourceKey: "recommendation-submission",
      sourceUrl: feedUrl,
      title: "Signal Lost",
      creatorName: "Archive Studio",
      objective: {
        title: "Signal Lost",
        creatorName: "Archive Studio",
        description: "A serialized fiction audio drama about a vanished research station.",
        rssUrl: feedUrl,
        manualReleaseState: "unknown",
        editorialRecommendations: {
          genres: ["horror"],
          formats: ["serialized"],
          tags: ["Gothic"],
          releaseStatus: "active",
          completionStatus: "ongoing",
          rationale: "The official summary identifies a horror story told as a continuous serial.",
          fieldSources: { genres: [feedUrl], formats: [feedUrl], tags: [feedUrl], releaseStatus: [feedUrl], completionStatus: [feedUrl] },
        },
      },
    }], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    assert.equal(candidate.status, "ready");
    assert.deepEqual(candidate.preparedRecord.genres, ["drama"]);
    assert.deepEqual(candidate.preparedRecord.formats, []);
    assert.deepEqual(candidate.preparedRecord.tags, []);
    assert.equal(candidate.preparedRecord.releaseStatus, "unknown");
    assert.equal(candidate.preparedRecord.completionStatus, "unclear");
    assert.equal(candidate.preparedRecord.metadata.import.editorialRecommendations.status, "pending-maintainer-review");
    assert.deepEqual(candidate.preparedRecord.metadata.import.editorialRecommendations.genres, ["horror"]);
    assert.deepEqual(candidate.preparedRecord.metadata.import.editorialRecommendations.formats, ["serialized"]);
    assert.deepEqual(candidate.preparedRecord.metadata.import.editorialRecommendations.tags, ["Gothic"]);
    assert.equal(candidate.preparedRecord.metadata.import.editorialRecommendations.releaseStatus, "");
    assert.equal(candidate.preparedRecord.metadata.import.editorialRecommendations.completionStatus, "");
    assert.equal(candidate.preparedRecord.metadata.import.fields.genres.method, "deterministic-category-mapping");
    assert.equal(candidate.preparedRecord.metadata.import.fields.formats.method, "removed-rss-feed-type");
    assert.equal(candidate.preparedRecord.metadata.import.fields.tags, undefined);
    assert.equal(candidate.preparedRecord.metadata.import.fields.releaseStatus.method, "maintainer-unknown");
    assert.equal(candidate.preparedRecord.metadata.import.fields.completionStatus.method, "maintainer-unknown");
    assert.ok(candidate.readiness.warnings.some((warning) => warning.code === "editorial-recommendation-review"));
    assert.equal(candidate.readiness.publicationEligibility.imported.eligible, true);
    assert.equal(candidate.readiness.publicationEligibility.indexedOnly.eligible, false);
    assert.equal(candidate.factsReviewedAt || "", "");
    assert.equal(candidate.preparedRecord.verification.status, "automated-source-checked");
  } finally {
    cleanup(context);
  }
});

test("missing or unlicensed artwork blocks provisional indexed-only publication", async () => {
  const feedUrl = "https://example.com/provisional-feed.xml";
  const fetchImpl = async (url, init) => {
    if (String(url) === feedUrl) {
      const body = rssDocument({ title: "Signal Lost Audio Drama", website: "https://example.com/", feedUrl })
        .replace(/<itunes:summary>[\s\S]*?<\/itunes:summary>/, "")
        .replace(/<itunes:category text="Fiction"><itunes:category text="Drama" \/><\/itunes:category>/, "");
      return new Response(body, { status: 200, headers: { "content-type": "application/rss+xml" } });
    }
    if (String(url) === "https://example.com/") {
      return new Response("<!doctype html><html><head><title>Signal Lost Audio Drama</title></head><body></body></html>", { status: 200, headers: { "content-type": "text/html" } });
    }
    return sourceRichFetch()(url, init);
  };
  const context = createTempImportContext({ fetchImpl });
  try {
    const seeded = await context.service.seedCandidates({ searchResults: [{
      sourceType: "submission",
      sourceKey: "provisional-no-artwork",
      title: "Signal Lost Audio Drama",
      creatorName: "Archive Studio",
      objective: {
        title: "Signal Lost Audio Drama",
        creatorName: "Archive Studio",
        rssUrl: feedUrl,
        websiteUrl: "https://example.com/",
        artworkUse: "echo-placeholder",
        manualReleaseState: "unknown",
      },
    }], autoHydrate: true });
    const candidateId = seeded.candidateIds[0];
    const candidate = context.service.getForMaintainer(candidateId);
    assert.equal(candidate.status, "needs-review");
    assert.equal(candidate.preparedRecord.description, "");
    assert.deepEqual(candidate.preparedRecord.genres, []);
    assert.deepEqual(candidate.preparedRecord.formats, []);
    assert.deepEqual(candidate.preparedRecord.tags, []);
    assert.equal(candidate.preparedRecord.releaseStatus, "unknown");
    assert.equal(candidate.preparedRecord.completionStatus, "unclear");
    assert.equal(candidate.coverStage.omittedForRights, true);
    assert.equal(candidate.coverStage.status, "permission-not-established");
    assert.match(candidate.coverStage.missingReason, /not publishable until its use is authorized/i);
    assert.equal(candidate.preparedRecord.cover, "");
    assert.equal(candidate.preparedRecord.coverAlt, "");
    assert.equal(candidate.preparedRecord.metadata.import.artworkDisposition.status, "omitted-rights-not-established");
    assert.equal(candidate.preparedRecord.metadata.import.artworkDisposition.publishedCover, null);
    assert.equal(candidate.readiness.publicationEligibility.indexedOnly.eligible, false);
    assert.ok(candidate.readiness.blockers.some((blocker) => blocker.code === "cover-not-ready"));

    assert.throws(
      () => context.service.markFactsReviewedForMaintainer(candidateId, "test-maintainer"),
      /only be confirmed for a ready or published candidate/i,
    );
    assert.equal(context.service.getForMaintainer(candidateId).readiness.publicationEligibility.indexedOnly.eligible, false);
    await assert.rejects(context.service.publishForMaintainer(candidateId, "test-maintainer", "indexed-only"), /not ready|cover/i);
    assert.deepEqual(readShowsFile(context.siteRoot), []);
  } finally {
    cleanup(context);
  }
});

test("a prepared metadata hold preserves source evidence while keeping explicit status unknown", async () => {
  const fetchBase = sourceRichFetch();
  const fetchImpl = async (url, init) => {
    if (String(url) === "https://example.com/feed.xml") {
      return new Response(rssDocument().replace("<itunes:author>Archive Studio", "<itunes:explicit>false</itunes:explicit><itunes:author>Archive Studio"), {
        status: 200,
        headers: { "content-type": "application/rss+xml" },
      });
    }
    return fetchBase(url, init);
  };
  const context = createTempImportContext({ fetchImpl });
  try {
    const seeded = await context.service.seedCandidates({ searchResults: [{
      sourceType: "submission",
      sourceKey: "explicit-review-case",
      title: "Signal Lost",
      creatorName: "Archive Studio",
      objective: {
        title: "Signal Lost",
        creatorName: "Archive Studio",
        rssUrl: "https://example.com/feed.xml",
        websiteUrl: "https://example.com/",
        deferredFields: {
          explicit: {
            reason: "Current official Apple web copy conflicts with the RSS and Apple lookup results.",
            sourceUrls: ["https://podcasts.apple.com/gb/podcast/example/id123456"],
          },
        },
      },
    }], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    assert.equal(candidate.objective.explicit, "");
    assert.ok(candidate.fieldEvidence.some((item) => item.fieldName === "explicit" && item.value === "false"));
    assert.equal(candidate.provenance.fields.explicit.method, "preparation-deferred-unknown");
    assert.ok(candidate.preparedRecord.metadata.import.optionalGaps.some((gap) => gap.startsWith("Explicit status remains unknown")));
  } finally {
    cleanup(context);
  }
});

test("a WordPress article feed cannot survive preparation as RSS or redirect identity", async () => {
  const genericFeedUrl = "https://shortwave.example/feed/";
  const fetchImpl = async (url) => {
    if (String(url).startsWith("https://itunes.apple.com/search")) return appleEmptyResponse();
    if (String(url) === genericFeedUrl) {
      return new Response("<rss version=\"2.0\"><channel><title>Studio news</title><link>https://shortwave.example</link><description>Mixed website posts.</description><item><title>Post</title><description>News item.</description></item></channel></rss>", { status: 200, headers: { "content-type": "application/rss+xml" } });
    }
    throw new Error("Unexpected fetch URL: " + url);
  };
  const context = createTempImportContext({ fetchImpl });
  try {
    const seeded = await context.service.seedCandidates({ searchResults: [{
      sourceType: "submission", sourceKey: "generic-feed-case", title: "ShortWave updates",
      objective: { title: "ShortWave updates", description: "A submitted title for a website news feed.", rssUrl: genericFeedUrl, feedRedirects: [genericFeedUrl] },
    }], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    assert.equal(candidate.objective.rssUrl, "");
    assert.equal(candidate.objective.feedRedirects.includes(genericFeedUrl), false);
    assert.equal(candidate.objective.unverifiedRssUrl, genericFeedUrl);
    assert.equal(candidate.readiness.checks.stableIdentity, false);
    assert.ok(candidate.sources.some((source) => source.sourceType === "rss" && source.fetchStatus === "failed" && source.payload?.code === "IMPORT_NOT_PODCAST_FEED"));
  } finally {
    cleanup(context);
  }
});

test("Polybius update preparation locks and deep-preserves existing credits and creators", async () => {
  const existing = {
    id: "polybius-protocol",
    title: "Polybius Protocol",
    description: "The existing archive description.",
    cover: "images/covers/archive-81.jpg",
    coverAlt: "Existing Polybius cover",
    status: "published",
    reviewStatus: "indexed-only",
    listenLinks: { rss: "https://polybius.example/feed.xml" },
    officialLinks: { website: "https://polybius.example/" },
    genres: ["sci-fi", "horror"], tags: ["Analog horror"], formats: ["serialized"],
    ratings: { archive: 8.7, community: { average: 9.1, count: 12 } },
    archiveTake: "Existing archive take.",
    spoilerFreeReview: ["Existing spoiler-free review."],
    thoughts: ["Existing archive thoughts."],
    tones: ["Dark", "Tense"], themes: ["Memory", "Conspiracy"],
    similarTo: ["limetown"], similarReasons: { limetown: "Existing reason." },
    featured: true, accent: "violet", content: { framing: "Existing framing." },
    contentNotes: ["Existing content note."], collectionMembership: ["late-night-horror"],
    credits: { creatorName: "Existing credited creator", writers: ["Existing writer"], cast: ["Existing cast"] },
    creators: ["Existing creator entity"],
    metadata: { import: { identifiers: { rssUrl: "https://polybius.example/feed.xml" }, managedFingerprints: {} } },
  };
  const { managedFingerprints } = require("../lib/import/draft");
  existing.metadata.import.managedFingerprints = managedFingerprints(existing);
  const fetchImpl = async (url) => {
    if (String(url).startsWith("https://itunes.apple.com/search")) return appleEmptyResponse();
    if (String(url) === "https://polybius.example/feed.xml") {
      return new Response(rssDocument({ title: "Polybius Protocol", website: "https://polybius.example/", feedUrl: "https://polybius.example/feed.xml" }), { status: 200, headers: { "content-type": "application/rss+xml" } });
    }
    if (String(url) === "https://polybius.example/") {
      return new Response("<html><title>Polybius Protocol</title></html>", { status: 200, headers: { "content-type": "text/html" } });
    }
    if (String(url) === "https://example.com/cover.jpg") {
      return new Response(coverBytes, { status: 200, headers: { "content-type": "image/jpeg" } });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  const context = createTempImportContext({ shows: [existing], fetchImpl });
  try {
    const seeded = await context.service.seedCandidates({ searchResults: [{
      sourceType: "submission", sourceKey: "polybius-update", sourceUrl: "https://polybius.example/feed.xml",
      title: "Polybius Protocol", creatorName: "Children of the Neon God",
      objective: {
        title: "Polybius Protocol", creatorName: "Children of the Neon God",
        rssUrl: "https://polybius.example/feed.xml", websiteUrl: "https://polybius.example/",
        preserveExistingFields: ["credits", "creators"],
      },
    }], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    assert.equal(candidate.existingShowId, "polybius-protocol");
    assert.ok(candidate.lockedFields.includes("credits"));
    assert.ok(candidate.lockedFields.includes("creators"));
    for (const field of [
      "ratings", "archiveTake", "spoilerFreeReview", "thoughts", "tones", "themes", "similarTo", "similarReasons",
      "featured", "accent", "content", "contentNotes", "collectionMembership", "credits", "creators",
    ]) {
      assert.deepEqual(candidate.preparedRecord[field], existing[field], `${field} was not preserved`);
      assert.equal(candidate.readiness.updateDiff.some((entry) => entry.field === field), false, `${field} entered the update diff`);
    }
  } finally {
    cleanup(context);
  }
});

test("catalog update candidates preserve legacy and human-owned fields", async () => {
  const existing = {
    id: "signal-lost",
    title: "Signal Lost",
    subtitle: "Human subtitle",
    description: "Human-polished factual description with enough detail for reliable archive discovery.",
    cover: "images/covers/archive-81.jpg",
    coverAlt: "Signal Lost art",
    status: "published",
    reviewStatus: "indexed-only",
    releaseStatus: "unknown",
    completionStatus: "unclear",
    listenLinks: { rss: "https://example.com/feed.xml" },
    genres: ["sci-fi"], tones: ["dark"], formats: ["serialized"], tags: ["Sci-fi"],
    ratings: { archive: 9 }, bestFor: ["late-night"], similarTo: [], similarReasons: {},
    archiveTake: "Human archive take.", spoilerFreeReview: "", thoughts: "", quote: { text: "", attribution: "" },
    officialLinks: {}, credits: {}, availability: {}, content: {}, metadata: {}, featured: true,
    updatedAt: "2026-06-30",
  };
  const context = createTempImportContext({ shows: [existing], fetchImpl: sourceRichFetch() });
  fs.mkdirSync(path.join(context.siteRoot, "images/covers"), { recursive: true });
  fs.copyFileSync(path.join(repositoryRoot, "images/covers/archive-81.jpg"), path.join(context.siteRoot, existing.cover));
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    assert.equal(candidate.mode, "update");
    assert.equal(candidate.existingShowId, existing.id);
    assert.equal(candidate.status, "ready");
    assert.equal(candidate.preparedRecord.description, existing.description);
    assert.deepEqual(candidate.preparedRecord.ratings, existing.ratings);
    assert.equal(candidate.preparedRecord.archiveTake, existing.archiveTake);
    assert.ok(candidate.lockedFields.includes("description"));
    await context.service.publishForMaintainer(candidate.id, "CA", "imported");
    const updated = readShowsFile(context.siteRoot).find((show) => show.id === existing.id);
    assert.deepEqual(updated.ratings, existing.ratings);
    assert.equal(updated.archiveTake, existing.archiveTake);
    assert.deepEqual(updated.tones, existing.tones);
  } finally {
    cleanup(context);
  }
});

test("permanent source failures finish with explicit readiness blockers instead of invented metadata", async () => {
  const context = createTempImportContext({
    fetchImpl: async () => new Response("missing", { status: 404, headers: { "content-type": "text/plain" } }),
  });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/missing.xml"], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    assert.equal(candidate.status, "needs-review");
    assert.ok(candidate.sourceHealth.errors.some((error) => error.retryable === false));
    assert.ok(candidate.readiness.warnings.some((warning) => warning.code === "description-incomplete"));
    await assert.rejects(context.service.publishForMaintainer(candidate.id, "CA", "imported"), /not ready to publish/i);
  } finally {
    cleanup(context);
  }
});

test("outbound-address policy failures remain durable importer evidence with maintainer diagnostics", async () => {
  const requestedUrls = [];
  const context = createTempImportContext({
    fetchImpl: async (url) => {
      requestedUrls.push(String(url));
      return new Response("unexpected network call", { status: 200 });
    },
  });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["http://127.0.0.1/feed.xml"], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    const failedSource = candidate.sources.find((source) => source.sourceType === "rss" && source.fetchStatus === "failed");

    assert.equal(requestedUrls.some((url) => new URL(url).hostname === "127.0.0.1"), false);
    assert.ok(failedSource);
    assert.match(failedSource.payload.error, /private-network URL/i);
    assert.doesNotMatch(failedSource.payload.error, /127\.0\.0\.1/);
    assert.equal(candidate.sourceHealth.errors.find((error) => error.sourceType === "rss").retryable, false);
    assert.match(candidate.provenance.sourceErrors.find((error) => error.sourceType === "rss").error, /private-network URL/i);
  } finally {
    cleanup(context);
  }
});

test("failed publication rolls authored and generated catalog data back and leaves the candidate ready", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    context.store.updateCandidate(candidate.id, { preparedRecord: { ...candidate.preparedRecord, title: "" } });
    await assert.rejects(context.service.publishForMaintainer(candidate.id, "CA", "imported"), /title/i);
    assert.equal(context.service.getForMaintainer(candidate.id).status, "ready");
    assert.equal(readShowsFile(context.siteRoot).some((show) => show.id === candidate.preparedRecord.id), false);
  } finally {
    cleanup(context);
  }
});

test("failed post-build reload rolls publication back before identities are bound", async () => {
  const context = createTempImportContext({
    fetchImpl: sourceRichFetch(),
    onPublished: async () => {
      throw new Error("simulated runtime reload failure");
    },
  });
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    await assert.rejects(context.service.publishForMaintainer(candidate.id, "CA", "imported"), /runtime reload failure/i);
    assert.equal(context.service.getForMaintainer(candidate.id).status, "ready");
    assert.equal(readShowsFile(context.siteRoot).some((show) => show.id === candidate.preparedRecord.id), false);
    assert.equal(context.store.findIdentity("rss-url", "https://example.com/feed.xml").existingShowId, "");
  } finally {
    cleanup(context);
  }
});

test("catalog commit failure restores published candidate cover evidence before staged cleanup", async () => {
  const context = createTempImportContext({ fetchImpl: sourceRichFetch() });
  let failingCommitService;
  try {
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const candidate = context.service.getForMaintainer(seeded.candidateIds[0]);
    const originalStagePath = candidate.coverStage.stagedPath;
    failingCommitService = createServiceWithCatalogCommitFailure(context);

    await assert.rejects(
      failingCommitService.publishForMaintainer(candidate.id, "CA", "imported"),
      /simulated catalog commit failure/i,
    );
    const restored = context.service.getForMaintainer(candidate.id);
    assert.equal(restored.status, "ready");
    assert.equal(restored.coverStage.stagedPath, originalStagePath);
    assert.ok(fs.existsSync(originalStagePath), "rollback keeps the stage available for a retry");
    assert.equal(readShowsFile(context.siteRoot).some((show) => show.id === candidate.preparedRecord.id), false);
  } finally {
    failingCommitService?.stop();
    cleanup(context);
  }
});

test("publication reports the original write failure when rollback also encounters EROFS", async () => {
  let context;
  context = createTempImportContext({
    fetchImpl: sourceRichFetch(),
    onPublished: async () => {
      writeCollectionRecordsAtomically(context.siteRoot, [{
        id: "new-route",
        title: "New route",
        description: "A test collection refresh.",
        showIds: [],
        showReasons: {},
      }], { joinExisting: true });
      throw new Error("simulated primary publication callback failure");
    },
  });
  try {
    const source = require("../../tools/lib/catalog-source").readCatalogSource(context.siteRoot);
    writeCatalogSource(context.siteRoot, source, { mode: "split" });
    const seeded = await context.service.seedCandidates({ entries: ["https://example.com/feed.xml"], autoHydrate: true });
    const copy = fs.copyFileSync;
    fs.copyFileSync = (from, to, ...args) => {
      if (String(to).includes("/catalog-src/collections/") && String(to).includes(".recover-")) {
        const error = new Error(`EROFS: read-only file system, copyfile '${from}' -> '${to}'`);
        error.code = "EROFS";
        error.syscall = "copyfile";
        error.path = from;
        error.dest = to;
        throw error;
      }
      return copy(from, to, ...args);
    };
    try {
      await assert.rejects(
        context.service.publishForMaintainer(seeded.candidateIds[0], "CA", "imported"),
        (error) => {
          assert.match(error.message, /simulated primary publication callback failure/);
          assert.match(error.message, /rollback also failed: EROFS: read-only file system, copyfile/);
          assert.match(error.cause.message, /simulated primary publication callback failure/);
          return true;
        },
      );
    } finally { fs.copyFileSync = copy; }
  } finally {
    cleanup(context);
  }
});

test("eligible Imported batch publication skips individual review and performs one catalog build", async () => {
  const fetchImpl = async (url) => {
    const value = String(url);
    if (value.startsWith("https://itunes.apple.com/search")) return appleEmptyResponse();
    const feedMatch = value.match(/^https:\/\/(one|two)\.example\.com\/feed\.xml$/);
    if (feedMatch) {
      const number = feedMatch[1] === "one" ? "One" : "Two";
      const guid = feedMatch[1] === "one" ? "11111111-1111-4111-8111-111111111111" : "22222222-2222-4222-8222-222222222222";
      return new Response(`<?xml version="1.0"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel><title>Signal ${number}</title><link>https://${feedMatch[1]}.example.com/</link><description>A fiction audio drama for batch publication.</description><language>en</language><itunes:category text="Mystery"/><itunes:type>serial</itunes:type><itunes:keywords>mystery, space</itunes:keywords><itunes:image href="https://${feedMatch[1]}.example.com/cover.jpg"/><podcast:guid>${guid}</podcast:guid><item><title>Episode</title><pubDate>2026-06-01T00:00:00Z</pubDate></item></channel></rss>`, {
        status: 200, headers: { "content-type": "application/rss+xml" },
      });
    }
    if (/^https:\/\/(one|two)\.example\.com\/?$/.test(value)) return new Response("<!doctype html><title>Signal</title>", { status: 200, headers: { "content-type": "text/html" } });
    if (/^https:\/\/(one|two)\.example\.com\/cover\.jpg$/.test(value)) return new Response(coverBytes, { status: 200, headers: { "content-type": "image/jpeg" } });
    throw new Error(`Unexpected fetch URL: ${value}`);
  };
  const context = createTempImportContext({ fetchImpl });
  try {
    const seeded = await context.service.seedCandidates({
      entries: ["https://one.example.com/feed.xml", "https://two.example.com/feed.xml"],
      autoHydrate: true,
    });
    const candidates = seeded.candidateIds.map((id) => context.service.getForMaintainer(id));
    assert.ok(candidates.every((candidate) => candidate.status === "ready"));
    assert.ok(candidates.every((candidate) => candidate.readiness.publicationEligibility.imported.eligible));
    const result = await context.service.batchPublishForMaintainer(seeded.candidateIds, "CA", "imported");
    assert.equal(result.buildCount, 1);
    assert.equal(result.showIds.length, 2);
    assert.equal(readShowsFile(context.siteRoot).length, 2);
    assert.ok(readShowsFile(context.siteRoot).every((show) => show.reviewStatus === "imported"));
  } finally {
    cleanup(context);
  }
});

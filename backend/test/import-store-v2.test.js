const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { openDatabase } = require("../lib/store/database");
const { createImportStore } = require("../lib/store/import-store");

function context() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-import-store-"));
  const db = openDatabase(path.join(root, "imports.sqlite"));
  return { root, db, store: createImportStore({ db }) };
}

function cleanup(value) {
  value.db.close();
  fs.rmSync(value.root, { recursive: true, force: true });
}

test("source history is append-only between fetches but compacts to two successes and the latest failure", () => {
  const value = context();
  try {
    const candidate = value.store.createCandidate({ title: "History Show" });
    for (let index = 0; index < 4; index += 1) {
      value.store.appendCandidateSources(candidate.id, [{
        sourceType: "rss", sourceKey: "feed", sourceUrl: "https://example.com/feed.xml",
        fetchStatus: "fetched", raw: { text: `body-${index}` }, normalized: { version: index },
        fetchedAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
      }]);
    }
    for (let index = 0; index < 2; index += 1) {
      value.store.appendCandidateSources(candidate.id, [{
        sourceType: "rss", sourceKey: "feed", sourceUrl: "https://example.com/feed.xml",
        fetchStatus: "failed", payload: { error: `failure-${index}` },
        fetchedAt: new Date(Date.UTC(2026, 1, index + 1)).toISOString(),
      }]);
    }
    const sources = value.store.getCandidate(candidate.id).sources;
    assert.equal(sources.filter((source) => source.fetchStatus === "fetched").length, 2);
    assert.equal(sources.filter((source) => source.fetchStatus === "failed").length, 1);
    assert.deepEqual(sources.filter((source) => source.fetchStatus === "fetched").map((source) => source.normalized.version), [3, 2]);
    const retainedHistory = value.db.prepare(`
      SELECT COUNT(*) AS total,
        SUM(CASE WHEN raw_compacted = 1 THEN 1 ELSE 0 END) AS compacted,
        SUM(CASE WHEN payload_hash != '' THEN 1 ELSE 0 END) AS hashed
      FROM catalog_import_sources WHERE candidate_id = ?
    `).get(candidate.id);
    assert.deepEqual(retainedHistory, { total: 6, compacted: 3, hashed: 6 });
  } finally {
    cleanup(value);
  }
});

test("leased jobs recover after interruption and exhaust bounded retries", () => {
  const value = context();
  try {
    const candidate = value.store.createCandidate({ title: "Lease Show" });
    const run = value.store.createRun({ runType: "seed" });
    const job = value.store.enqueueJob({ candidateId: candidate.id, runId: run.id, inputRevision: 1, maxAttempts: 2 });
    const firstClaim = value.store.claimNextJob({ workerId: "worker-one", leaseMs: 60_000 }).job;
    assert.equal(firstClaim.id, job.id);
    assert.equal(firstClaim.attemptCount, 1);
    value.db.prepare("UPDATE catalog_import_jobs SET lease_expires_at = '2000-01-01T00:00:00Z' WHERE id = ?").run(job.id);
    const recovered = value.store.claimNextJob({ workerId: "worker-two", leaseMs: 60_000 }).job;
    assert.equal(recovered.id, job.id);
    assert.equal(recovered.attemptCount, 2);
    const failed = value.store.failJob(job.id, recovered.leaseOwner, new Error("still unavailable"), { retryable: true });
    assert.equal(failed.status, "failed");
    assert.equal(failed.nextAttemptAt, null);
  } finally {
    cleanup(value);
  }
});

test("reclaimed import and discovery jobs fence stale completions, failures, and writes", () => {
  const value = context();
  try {
    const candidate = value.store.createCandidate({ title: "Fenced Import Signal" });
    const importRun = value.store.createRun({ runType: "seed" });
    const importJob = value.store.enqueueJob({ candidateId: candidate.id, runId: importRun.id, maxAttempts: 3 });
    value.store.updateCandidate(candidate.id, { status: "processing", lastRunId: importRun.id });
    const firstImportClaim = value.store.claimNextJob({ workerId: "worker-one", leaseMs: 60_000 }).job;
    value.db.prepare("UPDATE catalog_import_jobs SET lease_expires_at='2000-01-01T00:00:00Z' WHERE id=?").run(importJob.id);
    const currentImportClaim = value.store.claimNextJob({ workerId: "worker-two", leaseMs: 60_000 }).job;

    assert.notEqual(firstImportClaim.leaseOwner, currentImportClaim.leaseOwner);
    assert.equal(value.store.completeJob(importJob.id, firstImportClaim.leaseOwner, { stale: true }), null);
    assert.equal(value.store.failJob(importJob.id, firstImportClaim.leaseOwner, new Error("stale failure")), null);
    assert.throws(
      () => value.store.withJobLease(importJob.id, firstImportClaim.leaseOwner, () => value.store.updateCandidate(candidate.id, { status: "failed" })),
      (error) => error.code === "STALE_IMPORT_JOB_LEASE",
    );
    assert.equal(value.store.getCandidate(candidate.id).status, "processing");
    assert.equal(value.store.completeJob(importJob.id, currentImportClaim.leaseOwner, { current: true }).status, "completed");

    const source = value.store.createDiscoverySource({ name: "Fenced Discovery Signal", sourceType: "apple-search", query: "fiction" });
    const discoveryRun = value.store.createDiscoveryRun({ sourceId: source.id });
    const discoveryJob = value.store.enqueueDiscoveryJob({ sourceId: source.id, runId: discoveryRun.id, maxAttempts: 3 });
    const firstDiscoveryClaim = value.store.claimNextDiscoveryJob({ workerId: "discovery-one", leaseMs: 60_000 }).job;
    value.db.prepare("UPDATE catalog_discovery_jobs SET lease_expires_at='2000-01-01T00:00:00Z' WHERE id=?").run(discoveryJob.id);
    const currentDiscoveryClaim = value.store.claimNextDiscoveryJob({ workerId: "discovery-two", leaseMs: 60_000 }).job;

    assert.notEqual(firstDiscoveryClaim.leaseOwner, currentDiscoveryClaim.leaseOwner);
    assert.equal(value.store.completeDiscoveryJob(discoveryJob.id, firstDiscoveryClaim.leaseOwner, { stale: true }), null);
    assert.equal(value.store.failDiscoveryJob(discoveryJob.id, firstDiscoveryClaim.leaseOwner, new Error("stale failure")), null);
    assert.throws(
      () => value.store.withDiscoveryJobLease(discoveryJob.id, firstDiscoveryClaim.leaseOwner, () => value.store.updateDiscoverySource(source.id, { ...source, lastStatus: "stale" })),
      (error) => error.code === "STALE_DISCOVERY_JOB_LEASE",
    );
    assert.equal(value.store.getDiscoverySource(source.id).lastStatus, "idle");
    assert.equal(value.store.completeDiscoveryJob(discoveryJob.id, currentDiscoveryClaim.leaseOwner, { current: true }).status, "completed");
  } finally {
    cleanup(value);
  }
});

test("import lease writes are fenced when candidate revision or run changes without reclaiming the lease", () => {
  const value = context();
  try {
    const changedRevisionCandidate = value.store.createCandidate({ title: "Revised Lease Signal" });
    const firstRun = value.store.createRun({ runType: "prepare" });
    const firstJob = value.store.enqueueJob({ candidateId: changedRevisionCandidate.id, runId: firstRun.id, inputRevision: 1 });
    value.store.updateCandidate(changedRevisionCandidate.id, { status: "processing", inputRevision: 1, lastRunId: firstRun.id });
    const firstClaim = value.store.claimNextJob({ workerId: "revision-worker" }).job;
    const secondRun = value.store.createRun({ runType: "prepare" });
    value.store.updateCandidate(changedRevisionCandidate.id, { status: "queued", inputRevision: 2, lastRunId: secondRun.id });
    const secondJob = value.store.enqueueJob({ candidateId: changedRevisionCandidate.id, runId: secondRun.id, inputRevision: 2 });
    value.db.prepare("UPDATE catalog_import_jobs SET status='completed' WHERE id=?").run(secondJob.id);
    let wroteAfterRevisionChange = false;
    assert.throws(
      () => value.store.withJobLease(firstJob.id, firstClaim.leaseOwner, () => { wroteAfterRevisionChange = true; }, firstClaim),
      (error) => error.code === "STALE_IMPORT_JOB_LEASE",
    );
    assert.equal(wroteAfterRevisionChange, false);

    const changedRunCandidate = value.store.createCandidate({ title: "Rerun Lease Signal" });
    const originalRun = value.store.createRun({ runType: "prepare" });
    const rerunJob = value.store.enqueueJob({ candidateId: changedRunCandidate.id, runId: originalRun.id, inputRevision: 1 });
    value.store.updateCandidate(changedRunCandidate.id, { status: "processing", inputRevision: 1, lastRunId: originalRun.id });
    const rerunClaim = value.store.claimNextJob({ workerId: "rerun-worker" }).job;
    const replacementRun = value.store.createRun({ runType: "prepare" });
    value.store.updateCandidate(changedRunCandidate.id, { status: "queued", lastRunId: replacementRun.id });
    value.store.enqueueJob({ candidateId: changedRunCandidate.id, runId: replacementRun.id, inputRevision: 1 });
    let wroteAfterRunChange = false;
    assert.throws(
      () => value.store.withJobLease(rerunJob.id, rerunClaim.leaseOwner, () => { wroteAfterRunChange = true; }, rerunClaim),
      (error) => error.code === "STALE_IMPORT_JOB_LEASE",
    );
    assert.equal(wroteAfterRunChange, false);
    assert.equal(value.store.getCandidate(changedRunCandidate.id).lastRunId, replacementRun.id);
  } finally {
    cleanup(value);
  }
});

test("import and discovery job terminal states commit atomically with their run status", () => {
  const value = context();
  try {
    const completedCandidate = value.store.createCandidate({ title: "Atomic Complete Import" });
    const completedRun = value.store.createRun({ runType: "prepare", status: "processing" });
    const completedJob = value.store.enqueueJob({ candidateId: completedCandidate.id, runId: completedRun.id });
    value.store.updateCandidate(completedCandidate.id, { status: "processing", lastRunId: completedRun.id });
    const completedClaim = value.store.claimNextJob({ workerId: "complete-worker" }).job;
    value.db.exec(`
      CREATE TRIGGER reject_import_run_complete BEFORE UPDATE ON catalog_import_runs
      WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT, 'injected run update failure'); END;
    `);
    assert.throws(() => value.store.completeJob(completedJob.id, completedClaim.leaseOwner, {}), /injected run update failure/);
    assert.equal(value.store.getRun(completedRun.id).jobs[0].status, "processing");
    assert.equal(value.store.getRun(completedRun.id).status, "processing");
    value.db.exec("DROP TRIGGER reject_import_run_complete");
    assert.equal(value.store.completeJob(completedJob.id, completedClaim.leaseOwner, {}).status, "completed");
    assert.equal(value.store.getRun(completedRun.id).status, "completed");

    const failedCandidate = value.store.createCandidate({ title: "Atomic Failed Import" });
    const failedRun = value.store.createRun({ runType: "prepare", status: "processing" });
    const failedJob = value.store.enqueueJob({ candidateId: failedCandidate.id, runId: failedRun.id });
    value.store.updateCandidate(failedCandidate.id, { status: "processing", lastRunId: failedRun.id });
    const failedClaim = value.store.claimNextJob({ workerId: "failure-worker" }).job;
    value.db.exec(`
      CREATE TRIGGER reject_import_run_failure BEFORE UPDATE ON catalog_import_runs
      WHEN NEW.status='failed' BEGIN SELECT RAISE(ABORT, 'injected run update failure'); END;
    `);
    assert.throws(() => value.store.failJob(failedJob.id, failedClaim.leaseOwner, new Error("terminal"), { retryable: false }), /injected run update failure/);
    assert.equal(value.store.getRun(failedRun.id).jobs[0].status, "processing");
    assert.equal(value.store.getRun(failedRun.id).status, "processing");
    value.db.exec("DROP TRIGGER reject_import_run_failure");
    assert.equal(value.store.failJob(failedJob.id, failedClaim.leaseOwner, new Error("terminal"), { retryable: false }).status, "failed");
    assert.equal(value.store.getRun(failedRun.id).status, "failed");

    const completedSource = value.store.createDiscoverySource({ name: "Atomic Complete Discovery", sourceType: "apple-search", query: "fiction" });
    const completedDiscoveryRun = value.store.createDiscoveryRun({ sourceId: completedSource.id, status: "processing" });
    const completedDiscoveryJob = value.store.enqueueDiscoveryJob({ sourceId: completedSource.id, runId: completedDiscoveryRun.id });
    const completedDiscoveryClaim = value.store.claimNextDiscoveryJob({ workerId: "discovery-complete-worker" }).job;
    value.db.exec(`
      CREATE TRIGGER reject_discovery_run_complete BEFORE UPDATE ON catalog_discovery_runs
      WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT, 'injected discovery run update failure'); END;
    `);
    assert.throws(() => value.store.completeDiscoveryJob(completedDiscoveryJob.id, completedDiscoveryClaim.leaseOwner, {}), /injected discovery run update failure/);
    assert.equal(value.store.getDiscoveryRun(completedDiscoveryRun.id).jobs[0].status, "processing");
    assert.equal(value.store.getDiscoveryRun(completedDiscoveryRun.id).status, "processing");
    value.db.exec("DROP TRIGGER reject_discovery_run_complete");
    assert.equal(value.store.completeDiscoveryJob(completedDiscoveryJob.id, completedDiscoveryClaim.leaseOwner, {}).status, "completed");
    assert.equal(value.store.getDiscoveryRun(completedDiscoveryRun.id).status, "completed");

    const failedSource = value.store.createDiscoverySource({ name: "Atomic Failed Discovery", sourceType: "apple-search", query: "fiction" });
    const failedDiscoveryRun = value.store.createDiscoveryRun({ sourceId: failedSource.id, status: "processing" });
    const failedDiscoveryJob = value.store.enqueueDiscoveryJob({ sourceId: failedSource.id, runId: failedDiscoveryRun.id });
    const failedDiscoveryClaim = value.store.claimNextDiscoveryJob({ workerId: "discovery-failure-worker" }).job;
    value.db.exec(`
      CREATE TRIGGER reject_discovery_run_failure BEFORE UPDATE ON catalog_discovery_runs
      WHEN NEW.status='failed' BEGIN SELECT RAISE(ABORT, 'injected discovery run update failure'); END;
    `);
    assert.throws(() => value.store.failDiscoveryJob(failedDiscoveryJob.id, failedDiscoveryClaim.leaseOwner, new Error("terminal"), { retryable: false }), /injected discovery run update failure/);
    assert.equal(value.store.getDiscoveryRun(failedDiscoveryRun.id).jobs[0].status, "processing");
    assert.equal(value.store.getDiscoveryRun(failedDiscoveryRun.id).status, "processing");
    value.db.exec("DROP TRIGGER reject_discovery_run_failure");
    assert.equal(value.store.failDiscoveryJob(failedDiscoveryJob.id, failedDiscoveryClaim.leaseOwner, new Error("terminal"), { retryable: false }).status, "failed");
    assert.equal(value.store.getDiscoveryRun(failedDiscoveryRun.id).status, "failed");
  } finally {
    cleanup(value);
  }
});

test("publication recovery snapshots restore private staged cover evidence", () => {
  const value = context();
  try {
    const candidate = value.store.createCandidate({ title: "Publication Cover Recovery" });
    const coverStage = {
      ready: true,
      stagedPath: path.join(value.root, "import-staging", "covers", `${candidate.id}-${"a".repeat(64)}`, `${"b".repeat(64)}.jpg`),
      sha256: "b".repeat(64),
      extension: ".jpg",
      sourceType: "rss",
    };
    value.store.updateCandidate(candidate.id, { coverStage });
    const snapshot = value.store.publicationSnapshot([value.store.getCandidate(candidate.id)]);
    value.store.updateCandidate(candidate.id, { status: "published", coverStage: { ...coverStage, stagedPath: undefined } });

    value.store.restorePublicationSnapshot(snapshot);
    assert.equal(value.store.getCandidate(candidate.id).coverStage.stagedPath, coverStage.stagedPath);
    assert.equal(value.store.getCandidate(candidate.id).coverStage.sha256, coverStage.sha256);
    assert.equal(value.store.getCandidate(candidate.id).status, "queued");
  } finally {
    cleanup(value);
  }
});

test("expired import and discovery jobs at max attempts become terminal and leave related state coherent", () => {
  const value = context();
  try {
    const candidate = value.store.createCandidate({ title: "Exhausted Import Signal" });
    const importRun = value.store.createRun({ runType: "seed" });
    const importJob = value.store.enqueueJob({ candidateId: candidate.id, runId: importRun.id, maxAttempts: 2 });
    value.store.updateCandidate(candidate.id, { status: "processing", lastRunId: importRun.id });
    const importFirst = value.store.claimNextJob({ workerId: "worker-one", leaseMs: 60_000 }).job;
    value.db.prepare("UPDATE catalog_import_jobs SET lease_expires_at='2000-01-01T00:00:00Z' WHERE id=?").run(importJob.id);
    const importSecond = value.store.claimNextJob({ workerId: "worker-two", leaseMs: 60_000 }).job;
    assert.equal(importSecond.attemptCount, 2);
    value.db.prepare("UPDATE catalog_import_jobs SET lease_expires_at='2000-01-01T00:00:00Z' WHERE id=?").run(importJob.id);
    const importExhausted = value.store.claimNextJob({ workerId: "worker-three", leaseMs: 60_000 });
    assert.equal(importExhausted.job, null);
    assert.deepEqual(importExhausted.terminalized.map((entry) => entry.id), [importJob.id]);
    assert.equal(value.store.getCandidate(candidate.id).status, "failed");
    assert.equal(value.store.getRun(importRun.id).jobs[0].status, "failed");
    assert.equal(value.store.getRun(importRun.id).progress.failed, 1);
    assert.equal(value.store.failJob(importJob.id, importFirst.leaseOwner, new Error("late crash")), null);

    const source = value.store.createDiscoverySource({ name: "Exhausted Discovery Signal", sourceType: "apple-search", query: "fiction", intervalMinutes: 60 });
    const discoveryRun = value.store.createDiscoveryRun({ sourceId: source.id, status: "processing" });
    const discoveryJob = value.store.enqueueDiscoveryJob({ sourceId: source.id, runId: discoveryRun.id, maxAttempts: 2 });
    const discoveryFirst = value.store.claimNextDiscoveryJob({ workerId: "discovery-one", leaseMs: 60_000 }).job;
    value.db.prepare("UPDATE catalog_discovery_jobs SET lease_expires_at='2000-01-01T00:00:00Z' WHERE id=?").run(discoveryJob.id);
    const discoverySecond = value.store.claimNextDiscoveryJob({ workerId: "discovery-two", leaseMs: 60_000 }).job;
    assert.equal(discoverySecond.attemptCount, 2);
    value.db.prepare("UPDATE catalog_discovery_jobs SET lease_expires_at='2000-01-01T00:00:00Z' WHERE id=?").run(discoveryJob.id);
    const discoveryExhausted = value.store.claimNextDiscoveryJob({ workerId: "discovery-three", leaseMs: 60_000 });
    assert.equal(discoveryExhausted.job, null);
    assert.deepEqual(discoveryExhausted.terminalized.map((entry) => entry.id), [discoveryJob.id]);
    assert.equal(value.store.getDiscoveryRun(discoveryRun.id).jobs[0].status, "failed");
    assert.equal(value.store.getDiscoveryRun(discoveryRun.id).progress.failed, 1);
    assert.equal(value.store.getDiscoverySource(source.id).lastStatus, "failed");
    assert.match(value.store.getDiscoverySource(source.id).lastError, /maximum attempts/i);
    assert.equal(value.store.failDiscoveryJob(discoveryJob.id, discoveryFirst.leaseOwner, new Error("late crash")), null);
  } finally {
    cleanup(value);
  }
});

test("cache payloads round-trip compressed and reviewer evidence selections lock fields", () => {
  const value = context();
  try {
    const cache = value.store.putSourceCache({
      sourceType: "rss", sourceKey: "feed", sourceUrl: "https://example.com/feed.xml",
      etag: '"v1"', lastModified: "Tue, 14 Jul 2026 10:00:00 GMT",
      rawBody: "<rss><channel><title>Cached</title></channel></rss>", normalized: { title: "Cached" },
    });
    assert.match(cache.rawBody, /<title>Cached<\/title>/);
    assert.equal(cache.etag, '"v1"');

    const candidate = value.store.createCandidate({ title: "Evidence Show" });
    value.store.appendFieldEvidence(candidate.id, [
      { fieldName: "title", value: "Evidence Show", sourceType: "rss", confidence: 0.95 },
      { fieldName: "title", value: "Evidence Programme", sourceType: "website", confidence: 0.95 },
    ]);
    const evidence = value.store.getCandidate(candidate.id).fieldEvidence;
    const selected = value.store.selectEvidence(candidate.id, "title", evidence[0].id, "CA");
    assert.ok(selected.lockedFields.includes("title"));
    assert.equal(selected.fieldEvidence.find((item) => item.id === evidence[0].id).confidence, 1);
    assert.equal(selected.fieldEvidence.find((item) => item.id === evidence[0].id).method, "reviewer-selected");
  } finally {
    cleanup(value);
  }
});

test("expired source-cache bodies compact while normalized evidence survives and validators reset", () => {
  const value = context();
  try {
    value.store.putSourceCache({
      sourceType: "rss", sourceKey: "old-feed", sourceUrl: "https://example.com/old-feed.xml",
      etag: '"old"', lastModified: "Thu, 01 Jan 2026 00:00:00 GMT",
      rawBody: "<rss><channel><title>Old Feed</title></channel></rss>", normalized: { title: "Old Feed" },
      fetchedAt: "2026-01-01T00:00:00.000Z",
    });
    value.store.putSourceCache({
      sourceType: "rss", sourceKey: "new-feed", sourceUrl: "https://example.com/new-feed.xml",
      etag: '"new"', rawBody: "<rss><channel><title>New Feed</title></channel></rss>", normalized: { title: "New Feed" },
      fetchedAt: "2026-02-01T00:00:00.000Z",
    });
    value.db.prepare("UPDATE catalog_import_source_cache SET expires_at=NULL WHERE source_type='rss' AND source_key='old-feed'").run();

    assert.equal(value.store.compactExpiredSourceCache({ now: "2026-04-02T00:00:00.000Z" }), 1);
    const compacted = value.store.getSourceCache("rss", "old-feed");
    assert.equal(compacted.rawBody, "");
    assert.equal(compacted.etag, "");
    assert.equal(compacted.lastModified, "");
    assert.deepEqual(compacted.normalized, { title: "Old Feed" });
    assert.match(compacted.payloadHash, /^[a-f0-9]{64}$/);

    const fresh = value.store.getSourceCache("rss", "new-feed");
    assert.match(fresh.rawBody, /New Feed/);
    assert.equal(fresh.etag, '"new"');
  } finally {
    cleanup(value);
  }
});

test("an unknown evidence selection preserves the existing selected evidence", () => {
  const value = context();
  try {
    const candidate = value.store.createCandidate({ title: "Evidence Show" });
    value.store.appendFieldEvidence(candidate.id, [
      { fieldName: "title", value: "Evidence Show", sourceType: "rss" },
      { fieldName: "title", value: "Evidence Programme", sourceType: "website" },
    ]);
    const before = value.store.getCandidate(candidate.id).fieldEvidence;
    value.store.selectEvidence(candidate.id, "title", before[0].id, "CA");

    assert.equal(value.store.selectEvidence(candidate.id, "title", "missing-evidence", "CA"), null);

    const after = value.store.getCandidate(candidate.id).fieldEvidence;
    assert.equal(after.find((item) => item.id === before[0].id).selected, true);
    assert.equal(after.find((item) => item.id === before[1].id).selected, false);
  } finally {
    cleanup(value);
  }
});

test("review evidence selection rolls back when event persistence fails", () => {
  const value = context();
  try {
    const candidate = value.store.createCandidate({ title: "Evidence Show" });
    value.store.appendFieldEvidence(candidate.id, [
      { fieldName: "title", value: "Evidence Show", sourceType: "rss" },
      { fieldName: "title", value: "Evidence Programme", sourceType: "website" },
    ]);
    const evidence = value.store.getCandidate(candidate.id).fieldEvidence;
    value.db.exec(`
      CREATE TRIGGER reject_evidence_event
      BEFORE INSERT ON catalog_import_events
      WHEN NEW.event_type = 'field-evidence-selected'
      BEGIN
        SELECT RAISE(ABORT, 'injected event write failure');
      END;
    `);

    assert.throws(
      () => value.store.selectEvidence(candidate.id, "title", evidence[0].id, "CA"),
      /injected event write failure/,
    );
    const after = value.store.getCandidate(candidate.id);
    assert.equal(after.fieldEvidence.every((item) => item.selected === false), true);
    assert.equal(after.lockedFields.includes("title"), false);
    assert.equal(value.db.prepare("SELECT COUNT(*) AS count FROM catalog_import_events WHERE candidate_id = ?").get(candidate.id).count, 0);
  } finally {
    cleanup(value);
  }
});

test("FTS queue search finds candidates without scanning objective JSON", () => {
  const value = context();
  try {
    for (let index = 0; index < 100; index += 1) value.store.createCandidate({ title: `Archive Signal ${index}`, creatorName: `Creator ${index}` });
    const result = value.store.listCandidates({ q: "Archive Signal 73", includeClosed: true, pageSize: 20 });
    assert.equal(result.total, 1);
    assert.equal(result.items[0].title, "Archive Signal 73");
  } finally {
    cleanup(value);
  }
});

test("truncated persisted candidate JSON fails closed without overwriting its raw evidence", () => {
  const value = context();
  try {
    const candidate = value.store.createCandidate({ title: "Corrupted Evidence Show" });
    const truncated = '{"officialSource":"https://example.com/source"';
    value.db.prepare("UPDATE catalog_import_candidates SET objective_json = ? WHERE id = ?").run(truncated, candidate.id);

    assert.throws(() => value.store.getCandidate(candidate.id), /stored.*json|malformed.*json/i);
    assert.throws(() => value.store.updateCandidate(candidate.id, { status: "needs-review" }), /stored.*json|malformed.*json/i);
    assert.equal(
      value.db.prepare("SELECT objective_json FROM catalog_import_candidates WHERE id = ?").get(candidate.id).objective_json,
      truncated,
      "a failed read or update must leave the only recoverable source bytes untouched",
    );
  } finally {
    cleanup(value);
  }
});

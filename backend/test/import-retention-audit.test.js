const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { openDatabase } = require("../lib/store/database");
const { createImportStore } = require("../lib/store/import-store");
const { createSubmissionStore } = require("../lib/store/submission-store");
const { scanRuntimeArtifacts } = require("../lib/import-retention-audit-runtime");

const SCRIPT_PATH = path.join(__dirname, "..", "scripts", "import-retention-audit.js");
const AS_OF = "2026-12-02T12:00:00.000Z";

function createFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-retention-audit-"));
  const dbPath = path.join(root, "community.sqlite");
  const runtimeRoot = path.join(root, "runtime");
  fs.mkdirSync(runtimeRoot, { recursive: true });
  const db = openDatabase(dbPath);
  const store = createImportStore({ db });
  const submissionStore = createSubmissionStore({ db });
  const run = store.createRun({
    runType: "seed",
    status: "completed",
    input: { entries: ["PRIVATE_SEED_TITLE"] },
  });
  store.createRun({
    runType: "seed",
    status: "completed",
    input: { source: "show-submission-handoff", seedCount: 1, extraContent: "PRIVATE_EXTRA_HANDOFF_COPY" },
  });
  const activeCandidate = store.createCandidate({
    id: "candidate-private-reference",
    status: "ready",
    lastRunId: run.id,
    objective: { title: "PRIVATE_CANDIDATE_TITLE", sourceSubmissionIds: [] },
  });
  const publishedCandidate = store.createCandidate({
    id: "published-private-reference",
    status: "published",
    publishedShowId: "public-show-reference",
    title: "PRIVATE_PUBLISHED_TITLE",
  });
  const submission = submissionStore.createShowSubmission({
    submissionType: "show",
    status: "in-review",
    showTitle: "PRIVATE_SUBMISSION_TITLE",
    creatorName: "PRIVATE_SUBMISSION_CREATOR",
    contactEmail: "PRIVATE_CONTACT@example.invalid",
    officialSite: "https://private.example.invalid/",
  });
  db.prepare("UPDATE show_submissions SET import_candidate_id = ? WHERE id = ?").run(activeCandidate.id, submission.id);
  db.prepare("UPDATE catalog_import_candidates SET objective_json = ? WHERE id = ?").run(
    JSON.stringify({ title: "PRIVATE_CANDIDATE_TITLE", sourceSubmissionIds: [submission.id] }),
    activeCandidate.id,
  );
  store.appendFieldEvidence(activeCandidate.id, [{
    fieldName: "title",
    value: "PRIVATE_SUBMISSION_TITLE",
    sourceType: "submission",
    method: "listener-submission",
    sourceSubmissionId: submission.id,
  }]);
  store.enqueueJob({ candidateId: activeCandidate.id, runId: run.id, payload: { note: "PRIVATE_JOB_NOTE" } });
  store.appendCandidateSources(activeCandidate.id, [{
    sourceType: "rss",
    sourceKey: "private-source-key",
    sourceUrl: "https://private.example.invalid/feed.xml",
    raw: { text: "PRIVATE_SOURCE_BODY" },
    normalized: { title: "PRIVATE_SOURCE_TITLE" },
  }]);
  store.recordEvent(activeCandidate.id, "private-test-event", "PRIVATE_ACTOR", { note: "PRIVATE_EVENT_NOTE" });
  store.claimIdentity("rss-url", "https://private.example.invalid/feed.xml", { candidateId: activeCandidate.id });
  db.close();
  return { root, dbPath, runtimeRoot, candidateId: activeCandidate.id, publishedCandidateId: publishedCandidate.id, submissionId: submission.id };
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function runAudit(fixture, extraArgs = []) {
  return spawnSync(process.execPath, [
    SCRIPT_PATH,
    "--db", fixture.dbPath,
    "--runtime-root", fixture.runtimeRoot,
    "--as-of", AS_OF,
    "--json",
    ...extraArgs,
  ], { encoding: "utf8" });
}

test("import retention audit inventories dependencies and recovery references without exposing record contents or writing", () => {
  const fixture = createFixture();
  try {
    const publisher = path.join(fixture.runtimeRoot, "import-staging", "echo-publisher");
    writeJson(path.join(publisher, "plans", "plan-private-name.json"), {
      schemaVersion: 1,
      entries: [{ entryId: fixture.submissionId, candidate: { id: fixture.candidateId }, submissionIds: [fixture.submissionId] }],
      packageInput: { searchResults: [{ title: "PRIVATE_PLAN_TITLE" }] },
    });
    writeJson(path.join(publisher, "approvals", "approval.json"), {
      actor: "PRIVATE_OPERATOR",
      reviewStamps: [{ candidateId: fixture.candidateId }],
    });
    writeJson(path.join(publisher, "receipts", "plan", "attempt.json"), {
      receiptId: "private-receipt-reference",
      candidates: [{ entryId: fixture.submissionId, candidateId: fixture.candidateId, submissionIds: [fixture.submissionId] }],
      error: "PRIVATE_RECEIPT_ERROR",
    });
    writeJson(path.join(publisher, "reviews", "review.json"), {
      reviewId: "private-review-reference",
      decisions: [{ candidateId: fixture.candidateId, submissionId: fixture.submissionId }],
    });
    writeJson(path.join(fixture.runtimeRoot, "import-staging", ".echo-catalog-transaction", "manifest.json"), {
      schema: 1,
      pid: 123,
      instance: "fixture-instance",
      phase: "restored",
      files: [],
      absentDirectories: [],
      recoveryData: {
        schema: 2,
        candidates: [{ id: fixture.candidateId, fields: {}, identities: [] }],
        submissions: [{ id: fixture.submissionId, candidateId: fixture.candidateId, fields: { status: "accepted" } }],
      },
    });

    const before = fs.readFileSync(fixture.dbPath);
    const result = runAudit(fixture);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.complete, true);
    assert.equal(report.policyDecision, "not-evaluated");
    assert.equal(report.database.candidates.total, 2);
    assert.equal(report.database.candidates.byStatus.ready, 1);
    assert.equal(report.database.candidates.byStatus.published, 1);
    assert.equal(report.database.candidates.dependencyCounts.withActiveJobs, 1);
    assert.equal(report.database.candidates.dependencyCounts.withPublishedShowReference, 1);
    assert.equal(report.database.submissions.linkedToCandidate, 1);
    assert.equal(report.database.fieldEvidence.rowsWithSourceSubmissionId, 1);
    assert.equal(report.database.fieldEvidence.sourceSubmissionReferences.matchedSubmissionCount, 1);
    assert.equal(report.database.runs.contentBearingSeedRuns, 1);
    assert.equal(report.database.runs.metadataOnlySubmissionRuns, 0);
    assert.equal(report.database.runs.unclassifiedSeedRuns, 1);
    assert.equal(report.runtime.publisherArtifacts.fileCount, 4);
    assert.equal(report.runtime.publisherArtifacts.references.uniqueCandidateCount, 1);
    assert.equal(report.runtime.publisherArtifacts.references.uniqueSubmissionCount, 1);
    assert.equal(report.runtime.scanBudget.limitReached, false);
    assert.ok(report.runtime.scanBudget.walkEntriesInspected > 0);
    assert.equal(report.runtime.publicationRecovery.mayRequireRecoveryCount, 1);
    assert.equal(report.runtime.publicationRecovery.withRecoveryData, 1);
    assert.equal(report.runtime.publicationRecovery.references.uniqueCandidateCount, 1);
    assert.equal(report.runtime.publicationRecovery.references.uniqueSubmissionCount, 1);
    assert.equal(report.runtime.publicationRecovery.references.candidateReferenceCount, 2);
    assert.deepEqual(fs.readFileSync(fixture.dbPath), before, "read-only inventory must leave SQLite bytes unchanged");
    for (const suffix of ["-wal", "-shm", "-journal"]) {
      assert.equal(fs.existsSync(`${fixture.dbPath}${suffix}`), false, `read-only in-memory inventory must not create ${suffix}`);
    }

    const output = `${result.stdout}\n${result.stderr}`;
    for (const sentinel of [
      fixture.candidateId,
      fixture.publishedCandidateId,
      fixture.submissionId,
      "PRIVATE_",
      "PRIVATE_CONTACT@example.invalid",
      "PRIVATE_OPERATOR",
      "plan-private-name.json",
      fixture.runtimeRoot,
    ]) assert.ok(!output.includes(sentinel), `audit output leaked ${sentinel}`);
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("publisher inventory streams directories and reports each shared scan limit without record data", () => {
  const fixture = createFixture();
  try {
    const plans = path.join(fixture.runtimeRoot, "import-staging", "echo-publisher", "plans");
    for (let index = 0; index < 3; index += 1) {
      writeJson(path.join(plans, `plan-${index}.json`), {
        schemaVersion: 1,
        entries: [{ entryId: `entry-${index}`, candidate: null, submissionIds: [`submission-${index}`] }],
        packageInput: { searchResults: [{ title: "PRIVATE_SCAN_LIMIT_TITLE" }] },
      });
    }

    const cases = [
      [{ maxWalkEntries: 0 }, "walk-entry-limit"],
      [{ maxJsonFiles: 0 }, "json-file-limit"],
      [{ maxJsonBytes: 1 }, "json-byte-limit"],
      [{ maxReferenceNodes: 1 }, "reference-node-limit"],
    ];
    for (const [limits, reason] of cases) {
      const inventory = scanRuntimeArtifacts(fixture.runtimeRoot, Date.parse(AS_OF), limits);
      assert.equal(inventory.scanBudget.limitReached, true);
      assert.equal(inventory.scanBudget.limitReason, reason);
      assert.ok(inventory.scanBudget.walkEntriesInspected <= inventory.scanBudget.maxWalkEntries);
      assert.ok(inventory.scanBudget.jsonFilesInspected <= inventory.scanBudget.maxJsonFiles);
      assert.ok(inventory.scanBudget.jsonBytesInspected <= inventory.scanBudget.maxJsonBytes);
      assert.ok(inventory.scanBudget.referenceNodesInspected <= inventory.scanBudget.maxReferenceNodes);
      assert.ok(!JSON.stringify(inventory).includes("PRIVATE_SCAN_LIMIT_TITLE"));
    }
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("malformed publisher artifacts make the inventory incomplete without exposing filenames", () => {
  const fixture = createFixture();
  try {
    const malformedPath = path.join(fixture.runtimeRoot, "import-staging", "echo-publisher", "plans", "private-broken-plan.json");
    fs.mkdirSync(path.dirname(malformedPath), { recursive: true });
    fs.writeFileSync(malformedPath, "{PRIVATE_MALFORMED_CONTENT");

    const result = runAudit(fixture);
    assert.equal(result.status, 2);
    const report = JSON.parse(result.stdout);
    assert.equal(report.complete, false);
    assert.equal(report.quality.malformedJsonRecords, 1);
    assert.ok(!result.stdout.includes("private-broken-plan.json"));
    assert.ok(!result.stdout.includes("PRIVATE_MALFORMED_CONTENT"));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("valid but unrecognized publisher shapes make the inventory incomplete", () => {
  const fixture = createFixture();
  try {
    const unexpectedPath = path.join(fixture.runtimeRoot, "import-staging", "echo-publisher", "plans", "unexpected.json");
    writeJson(unexpectedPath, { candidateReference: { id: "PRIVATE_UNRECOGNIZED_CANDIDATE" } });

    const result = runAudit(fixture);
    assert.equal(result.status, 2);
    const report = JSON.parse(result.stdout);
    assert.equal(report.complete, false);
    assert.equal(report.quality.unclassifiedFiles, 1);
    assert.ok(!result.stdout.includes("PRIVATE_UNRECOGNIZED_CANDIDATE"));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("recognized publisher artifacts with unmodeled fields make inventory incomplete", () => {
  const fixture = createFixture();
  try {
    const unexpectedPath = path.join(fixture.runtimeRoot, "import-staging", "echo-publisher", "plans", "plan-with-extension.json");
    writeJson(unexpectedPath, {
      schemaVersion: 1,
      entries: [{
        entryId: fixture.submissionId,
        submissionIds: [fixture.submissionId],
        candidate: { id: fixture.candidateId },
      }],
      packageInput: { searchResults: [{}] },
      extensionData: { submittedSourceId: fixture.submissionId },
    });

    const result = runAudit(fixture);
    assert.equal(result.status, 2);
    const report = JSON.parse(result.stdout);
    assert.equal(report.complete, false);
    assert.equal(report.quality.unclassifiedFiles, 1);
    assert.ok(!result.stdout.includes(fixture.submissionId));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("nonempty publisher publication policy makes the retention inventory incomplete", () => {
  const fixture = createFixture();
  try {
    const policyPath = path.join(fixture.runtimeRoot, "import-staging", "echo-publisher", "plans", "plan-with-policy.json");
    writeJson(policyPath, {
      schemaVersion: 1,
      entries: [{
        entryId: fixture.submissionId,
        submissionIds: [fixture.submissionId],
        candidate: { id: fixture.candidateId },
      }],
      packageInput: {
        searchResults: [{}],
        publicationPolicy: { PRIVATE_POLICY_EXTENSION: "must not be treated as understood" },
      },
    });

    const result = runAudit(fixture);
    assert.equal(result.status, 2);
    const report = JSON.parse(result.stdout);
    assert.equal(report.complete, false);
    assert.equal(report.quality.unclassifiedFiles, 1);
    assert.ok(!result.stdout.includes("PRIVATE_POLICY_EXTENSION"));
    assert.ok(!result.stdout.includes("must not be treated as understood"));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("receipt public-site verification errors must use the reviewed string-list shape", () => {
  const fixture = createFixture();
  try {
    writeJson(path.join(fixture.runtimeRoot, "import-staging", "echo-publisher", "receipts", "plan", "attempt.json"), {
      receiptId: "plan--attempt-1",
      candidates: [{
        entryId: fixture.submissionId,
        candidateId: fixture.candidateId,
        submissionIds: [fixture.submissionId],
      }],
      publicSiteVerification: {
        status: "failed",
        checkedAt: AS_OF,
        showIds: [],
        errors: { detail: "PRIVATE_UNMODELED_VERIFICATION_ERROR" },
      },
    });

    const result = runAudit(fixture);
    assert.equal(result.status, 2);
    const report = JSON.parse(result.stdout);
    assert.equal(report.complete, false);
    assert.equal(report.quality.unclassifiedFiles, 1);
    assert.ok(!result.stdout.includes("PRIVATE_UNMODELED_VERIFICATION_ERROR"));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("publisher receipt and public verification errors reject unmodeled object shapes", () => {
  const marker = "PRIVATE_UNMODELED_ERROR_DETAIL";
  const variants = [
    ["receipt error", { error: { detail: marker } }],
    ["catalogue write error", { catalogueWrite: { status: "failed", error: { detail: marker } } }],
    ["verification error list", { verification: { status: "failed", errors: [{ detail: marker }] } }],
    ["public-site error list", { publicSiteVerification: { status: "failed", errors: [{ detail: marker }] } }],
    ["public verification error", { publicVerification: { error: { detail: marker } } }],
  ];

  for (const [label, shape] of variants) {
    const fixture = createFixture();
    try {
      const receipt = {
        receiptId: "plan--attempt-1",
        candidates: [{ entryId: fixture.submissionId, candidateId: fixture.candidateId, submissionIds: [fixture.submissionId] }],
      };
      if (shape.publicVerification) {
        writeJson(path.join(fixture.runtimeRoot, "import-staging", "echo-publisher", "receipts", "public-verification", "verification.json"), {
          verificationId: "verification-1",
          receiptId: receipt.receiptId,
          checkedAt: AS_OF,
          status: "failed",
          endpoint: "https://echoarchives.net/data/shows.json",
          httpStatus: 500,
          bodySha256: "a".repeat(64),
          expectedShowIds: [],
          foundShowIds: [],
          contentMismatches: [],
          expectedRecordHashes: {},
          error: shape.publicVerification.error,
        });
      } else {
        Object.assign(receipt, shape);
      }
      writeJson(path.join(fixture.runtimeRoot, "import-staging", "echo-publisher", "receipts", "plan", "attempt.json"), receipt);

      const result = runAudit(fixture);
      assert.equal(result.status, 2, label);
      const report = JSON.parse(result.stdout);
      assert.equal(report.complete, false, label);
      assert.equal(report.quality.unclassifiedFiles, 1, label);
      assert.ok(!result.stdout.includes(marker), label);
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  }
});

test("orphan public-verification records make publisher inventory incomplete", () => {
  const fixture = createFixture();
  try {
    writeJson(path.join(fixture.runtimeRoot, "import-staging", "echo-publisher", "receipts", "public-verification", "orphan.json"), {
      verificationId: "orphan-verification",
      receiptId: "missing-receipt",
      checkedAt: AS_OF,
      status: "failed",
      endpoint: "https://echoarchives.net/data/shows.json",
      httpStatus: 500,
      bodySha256: "a".repeat(64),
      expectedShowIds: ["public-show-id"],
      foundShowIds: [],
      contentMismatches: [],
      expectedRecordHashes: {},
      error: "PRIVATE_ORPHAN_VERIFICATION_ERROR",
    });

    const result = runAudit(fixture);
    assert.equal(result.status, 2);
    const report = JSON.parse(result.stdout);
    assert.equal(report.complete, false);
    assert.equal(report.quality.unclassifiedFiles, 1);
    assert.ok(!result.stdout.includes("PRIVATE_ORPHAN_VERIFICATION_ERROR"));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("deeply nested publisher JSON is bounded and reported incomplete without crashing", () => {
  const fixture = createFixture();
  try {
    const deeplyNested = {};
    let cursor = deeplyNested;
    for (let depth = 0; depth < 40; depth += 1) {
      cursor.next = {};
      cursor = cursor.next;
    }
    cursor.candidateId = "PRIVATE_DEEP_CANDIDATE";
    writeJson(path.join(fixture.runtimeRoot, "import-staging", "echo-publisher", "plans", "deep.json"), {
      schemaVersion: 1,
      entries: [{ entryId: fixture.submissionId, candidate: null, submissionIds: [fixture.submissionId] }],
      packageInput: { searchResults: [{ title: "PRIVATE_DEEP_PLAN_TITLE" }] },
      deep: deeplyNested,
    });

    const result = runAudit(fixture);
    assert.equal(result.status, 2, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.complete, false);
    assert.equal(report.quality.unclassifiedFiles, 1);
    assert.ok(!result.stdout.includes("PRIVATE_DEEP_CANDIDATE"));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("large reference arrays stop at the traversal budget", () => {
  const fixture = createFixture();
  try {
    writeJson(path.join(fixture.runtimeRoot, "import-staging", "echo-publisher", "plans", "many-references.json"), {
      schemaVersion: 1,
      entries: [{ entryId: fixture.submissionId, candidate: null, submissionIds: [fixture.submissionId] }],
      packageInput: { searchResults: [{ title: "PRIVATE_BULK_PLAN_TITLE" }] },
      candidateIds: Array.from({ length: 205_000 }, () => "PRIVATE_BULK_CANDIDATE"),
    });

    const result = runAudit(fixture);
    assert.equal(result.status, 2, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.complete, false);
    assert.equal(report.quality.unclassifiedFiles, 1);
    assert.ok(!result.stdout.includes("PRIVATE_BULK_CANDIDATE"));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("recovery manifests with unrecognized recovery data are incomplete", () => {
  const fixture = createFixture();
  try {
    writeJson(path.join(fixture.runtimeRoot, "import-staging", ".echo-catalog-transaction", "manifest.json"), {
      schema: 1,
      pid: 123,
      instance: "fixture-instance",
      phase: "restored",
      files: [],
      absentDirectories: [],
      recoveryData: { schema: 99, candidates: [{ id: "PRIVATE_RECOVERY_CANDIDATE" }] },
    });

    const result = runAudit(fixture);
    assert.equal(result.status, 2);
    const report = JSON.parse(result.stdout);
    assert.equal(report.complete, false);
    assert.equal(report.quality.malformedJsonRecords, 1);
    assert.ok(!result.stdout.includes("PRIVATE_RECOVERY_CANDIDATE"));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("unsafe recovery paths and incomplete symlink backups are reported as malformed", () => {
  const fixture = createFixture();
  try {
    const manifestPath = path.join(fixture.runtimeRoot, "import-staging", ".echo-catalog-transaction", "manifest.json");
    const baseManifest = { schema: 1, pid: 123, instance: "fixture-instance", phase: "restored" };
    writeJson(manifestPath, {
      ...baseManifest,
      files: [{ relative: "catalog-src/shows/one.json", existed: false, backup: "0.bin", mode: 0o600, kind: "symlink" }],
      absentDirectories: [],
    });

    let result = runAudit(fixture);
    assert.equal(result.status, 2);
    assert.equal(JSON.parse(result.stdout).quality.malformedJsonRecords, 1);

    writeJson(manifestPath, { ...baseManifest, files: [], absentDirectories: ["../PRIVATE_OUTSIDE_PATH"] });
    result = runAudit(fixture);
    assert.equal(result.status, 2);
    assert.equal(JSON.parse(result.stdout).quality.malformedJsonRecords, 1);
    assert.ok(!result.stdout.includes("PRIVATE_OUTSIDE_PATH"));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("SQLite WAL sidecars are rejected instead of being opened beside the supplied snapshot", () => {
  const fixture = createFixture();
  try {
    fs.writeFileSync(`${fixture.dbPath}-wal`, "PRIVATE_SIDECAR_CONTENT");
    const result = runAudit(fixture);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /closed, self-contained snapshot/);
    assert.ok(!result.stderr.includes("PRIVATE_SIDECAR_CONTENT"));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("audit requires absolute snapshot paths and a timezone-qualified as-of timestamp", () => {
  const fixture = createFixture();
  try {
    const relative = spawnSync(process.execPath, [SCRIPT_PATH, "--db", "relative.sqlite", "--runtime-root", fixture.runtimeRoot], { encoding: "utf8" });
    assert.equal(relative.status, 1);
    assert.match(relative.stderr, /absolute paths/);
    const badDate = runAudit(fixture, ["--as-of", "2026-12-02"]);
    assert.equal(badDate.status, 1);
    assert.match(badDate.stderr, /explicit timezone/);
    const impossibleDate = runAudit(fixture, ["--as-of", "2026-02-31T12:00:00.000Z"]);
    assert.equal(impossibleDate.status, 1);
    assert.match(impossibleDate.stderr, /explicit timezone/);
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("impossible stored calendar dates make the report incomplete", () => {
  const fixture = createFixture();
  try {
    const db = openDatabase(fixture.dbPath);
    db.prepare("UPDATE catalog_import_candidates SET created_at = ? WHERE id = ?").run("2026-02-31 12:00:00", fixture.candidateId);
    db.close();

    const result = runAudit(fixture);
    assert.equal(result.status, 2);
    const report = JSON.parse(result.stdout);
    assert.equal(report.complete, false);
    assert.equal(report.quality.invalidDateRecords, 1);
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("pre-provenance snapshots are reported as unavailable instead of treating legacy rows as unattributed", () => {
  const fixture = createFixture();
  try {
    const db = openDatabase(fixture.dbPath);
    db.exec(`
      DROP TRIGGER catalog_import_retention_evidence_owner_insert;
      DROP TRIGGER catalog_import_retention_evidence_owner_update;
      DROP TRIGGER catalog_import_retention_evidence_owner_delete;
      DROP INDEX idx_catalog_import_evidence_submission_owner;
      ALTER TABLE catalog_import_field_evidence DROP COLUMN source_submission_id;
    `);
    db.close();
    const before = fs.readFileSync(fixture.dbPath);

    const result = runAudit(fixture);
    assert.equal(result.status, 2);
    const report = JSON.parse(result.stdout);
    assert.equal(report.complete, false);
    assert.equal(report.database.fieldEvidence.total, 1);
    assert.equal(report.database.fieldEvidence.sourceSubmissionProvenanceAvailable, false);
    assert.equal(Object.hasOwn(report.database.fieldEvidence, "rowsWithoutSourceSubmissionId"), false);
    assert.deepEqual(fs.readFileSync(fixture.dbPath), before, "read-only inventory must not migrate a legacy snapshot");
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("publisher symlinks are skipped and make the inventory incomplete", () => {
  const fixture = createFixture();
  try {
    const outsidePath = path.join(fixture.root, "outside-private-artifact.json");
    const linkPath = path.join(fixture.runtimeRoot, "import-staging", "echo-publisher", "plans", "linked.json");
    fs.mkdirSync(path.dirname(linkPath), { recursive: true });
    writeJson(outsidePath, { entries: [{ candidateId: fixture.candidateId, title: "PRIVATE_SYMLINK_TITLE" }] });
    fs.symlinkSync(outsidePath, linkPath);

    const result = runAudit(fixture);
    assert.equal(result.status, 2);
    const report = JSON.parse(result.stdout);
    assert.equal(report.complete, false);
    assert.equal(report.quality.unsafeEntries, 1);
    assert.equal(report.runtime.publisherArtifacts.fileCount, 0);
    assert.ok(!result.stdout.includes("PRIVATE_SYMLINK_TITLE"));
    assert.ok(!result.stdout.includes(fixture.candidateId));
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

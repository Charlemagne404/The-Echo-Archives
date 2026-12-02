const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createDataRetentionService } = require("../lib/services/data-retention-service");
const { scanRuntimeArtifacts } = require("../lib/import-retention-audit-runtime");
const { createPublisherArtifactRedactor } = require("../lib/import-submission-copy-artifact-redaction");
const { openDatabase } = require("../lib/store/database");
const { createImportStore } = require("../lib/store/import-store");
const { createSubmissionStore } = require("../lib/store/submission-store");
const { hashValue } = require("../lib/import/publisher-hash");

const NOW = new Date("2026-12-02T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const PRIVATE_FEED_ORIGINAL = "https://PRIVATE.example.invalid?token=secret#submitted-fragment";
const PRIVATE_FEED_KEY = "https://private.example.invalid/?token=secret";

function makeContext({
  enabled = true,
  withRuntimeRoot = true,
  useSubmissionStore = false,
  withPublisherLock = async (callback) => callback(),
  runtimeArtifactScanner = scanRuntimeArtifacts,
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-import-copy-retention-"));
  const db = openDatabase(path.join(root, "community.sqlite"));
  const importStore = createImportStore({ db });
  const submissionStore = useSubmissionStore ? createSubmissionStore({ db }) : { purgePersonalData: () => ({}) };
  const runtimeRoot = path.join(root, "runtime");
  if (withRuntimeRoot) fs.mkdirSync(runtimeRoot, { recursive: true });
  const retention = createDataRetentionService({
    communityStore: { purgePersonalData: () => ({}) },
    rateLimitStore: { pruneExpired: () => ({}) },
    submissionStore,
    importStore,
    importRuntimeRoot: withRuntimeRoot ? runtimeRoot : "",
    withPublisherLock,
    runtimeArtifactScanner,
    policy: {
      rateLimitWindows: {},
      importSubmissionCopyRetentionEnabled: enabled,
      submissionNetworkDataRetentionDays: 30,
      submissionPersonalDataRetentionDays: 180,
    },
  });
  return { root, db, importStore, submissionStore, runtimeRoot, retention };
}

function addClosedSubmissionCandidate(context, {
  id,
  submissionId,
  status = "rejected",
  daysClosed = 181,
  publishedShowId = "",
  objectiveOverrides = {},
  feedUrl = PRIVATE_FEED_ORIGINAL,
} = {}) {
  const closedAt = new Date(NOW.getTime() - daysClosed * DAY_MS).toISOString();
  const parsedFeedUrl = new URL(feedUrl);
  parsedFeedUrl.hash = "";
  const normalizedFeedUrl = parsedFeedUrl.href;
  const candidate = context.importStore.createCandidate({
    id,
    status,
    publishedShowId,
    primarySourceType: "submission",
    primarySourceKey: submissionId,
    primarySourceUrl: normalizedFeedUrl,
    title: "PRIVATE LISTENER TITLE",
    creatorName: "PRIVATE CREATOR",
    objective: {
      title: "PRIVATE LISTENER TITLE",
      creatorName: "PRIVATE CREATOR",
      description: "PRIVATE SUBMISSION DESCRIPTION",
      rssUrl: normalizedFeedUrl,
      objectiveSources: [feedUrl],
      sourceSubmissionIds: [submissionId],
      ...objectiveOverrides,
    },
  });
  context.db.prepare("UPDATE catalog_import_candidates SET closed_at=? WHERE id=?").run(closedAt, id);
  context.importStore.appendFieldEvidence(candidate.id, [
    ["title", "PRIVATE LISTENER TITLE"],
    ["creatorName", "PRIVATE CREATOR"],
    ["description", "PRIVATE SUBMISSION DESCRIPTION"],
    ["rssUrl", normalizedFeedUrl],
  ].map(([fieldName, value]) => ({
    fieldName,
    value,
    sourceType: "submission",
    sourceUrl: feedUrl,
    method: "listener-submission",
    sourceSubmissionId: submissionId,
  })));
  context.importStore.appendCandidateSources(candidate.id, [{
    sourceType: "submission",
    sourceKey: submissionId,
    sourceUrl: feedUrl,
    raw: { text: "PRIVATE IMPORTER SNAPSHOT" },
    normalized: { title: "PRIVATE LISTENER TITLE" },
  }]);
  context.importStore.claimIdentity("rss-url", normalizedFeedUrl, { candidateId: candidate.id });
  context.importStore.recordEvent(candidate.id, "submission-identities-reconciled", "authenticated-maintainer", {
    sourceSubmissionIds: [submissionId],
    privateCopy: "PRIVATE SUBMISSION DESCRIPTION",
  });
  return candidate;
}

function cleanup(context) {
  context.db.close();
  fs.rmSync(context.root, { recursive: true, force: true });
}

test("90-day closure retention redacts importer copies and leaves one opaque provenance ID", async () => {
  const context = makeContext();
  try {
    const candidate = addClosedSubmissionCandidate(context, {
      id: "closed-submission-candidate",
      submissionId: "11111111-1111-4111-8111-111111111111",
      daysClosed: 90,
    });
    context.importStore.putSourceCache({
      sourceType: "rss",
      sourceKey: PRIVATE_FEED_KEY,
      sourceUrl: PRIVATE_FEED_KEY,
      normalized: { title: "PRIVATE LISTENER TITLE", description: "PRIVATE SUBMISSION DESCRIPTION" },
      rawBody: "PRIVATE SOURCE CACHE CONTENT",
    });
    context.importStore.putSourceCache({
      sourceType: "apple-search",
      sourceKey: "private-listener-title-private-creator",
      normalized: { title: "PRIVATE LISTENER TITLE", creatorName: "PRIVATE CREATOR" },
      rawBody: "PRIVATE APPLE SEARCH CACHE CONTENT",
    });
    const seedRun = context.importStore.createRun({
      runType: "seed",
      status: "completed",
      input: { searchResults: [{ sourceType: "submission", sourceKey: "11111111-1111-4111-8111-111111111111", title: "PRIVATE LISTENER TITLE" }] },
    });
    context.importStore.updateCandidate(candidate.id, { lastRunId: seedRun.id });
    const result = await context.retention.run({ now: NOW });

    assert.deepEqual(result.importCopies, {
      redactedCandidates: 1,
      redactedEvidenceRows: 4,
      skippedCandidates: 0,
      skippedReason: "",
      scannedCandidates: 1,
    });
    const retained = context.importStore.getCandidate(candidate.id);
    assert.equal(retained.status, "rejected");
    assert.equal(retained.closedAt, new Date(NOW.getTime() - 90 * DAY_MS).toISOString());
    assert.ok(retained.submissionCopiesRedactedAt);
    assert.equal(retained.title, "");
    assert.equal(retained.primarySourceKey, "");
    assert.deepEqual(retained.objective, {});
    assert.ok(retained.fieldEvidence.every((item) => item.value === null && item.status === "redacted"));
    assert.equal(retained.fieldEvidence.filter((item) => item.sourceSubmissionId === "11111111-1111-4111-8111-111111111111").length, 1);
    assert.deepEqual(context.db.prepare(`
      SELECT source_submission_id FROM catalog_import_retention_source_owners
      WHERE candidate_id=? ORDER BY source_submission_id
    `).pluck().all(candidate.id), ["11111111-1111-4111-8111-111111111111"]);
    assert.equal(context.db.prepare(`
      SELECT 1 FROM catalog_import_retention_cache_owners
      WHERE candidate_id=? AND source_type='apple-search' AND source_key='private-listener-title-private-creator'
    `).get(candidate.id), undefined);
    assert.ok(!JSON.stringify(retained.objective).includes("submitted-fragment"));
    assert.equal(context.importStore.getSourceCache("rss", PRIVATE_FEED_KEY), null);
    assert.equal(context.importStore.getSourceCache("apple-search", "private-listener-title-private-creator"), null);
    const retainedSource = context.db.prepare(`
      SELECT source_key, source_url, payload_gzip, payload_json, normalized_json, raw_compacted
      FROM catalog_import_sources WHERE candidate_id=?
    `).get(candidate.id);
    assert.equal(retainedSource.source_key, "");
    assert.equal(retainedSource.source_url, "");
    assert.equal(retainedSource.payload_gzip, null);
    assert.equal(retainedSource.raw_compacted, 1);
    assert.ok(!JSON.stringify(retainedSource).includes("PRIVATE"));
    assert.equal(context.db.prepare("SELECT COUNT(*) AS count FROM catalog_import_identities WHERE candidate_id=?").get(candidate.id).count, 0);
    assert.ok(retained.events[0].payload.privateCopy === undefined);
    assert.equal(retained.events[0].payload.sourceSubmissionIds, undefined);
    assert.ok(retained.events.some((event) => event.eventType === "submission-copies-redacted"));
    const retainedIdCopies = context.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM catalog_import_field_evidence WHERE candidate_id=? AND source_submission_id=?) AS evidence_refs,
        (SELECT COUNT(*) FROM catalog_import_candidates WHERE id=? AND objective_json LIKE '%11111111-1111-4111-8111-111111111111%') AS objective_refs,
        (SELECT COUNT(*) FROM catalog_import_events WHERE candidate_id=? AND payload_json LIKE '%11111111-1111-4111-8111-111111111111%') AS event_refs,
        (SELECT COUNT(*) FROM catalog_import_sources WHERE candidate_id=? AND (source_key LIKE '%11111111-1111-4111-8111-111111111111%' OR source_url LIKE '%private.example.invalid%')) AS source_refs
    `).get(candidate.id, "11111111-1111-4111-8111-111111111111", candidate.id, candidate.id, candidate.id);
    assert.deepEqual(retainedIdCopies, { evidence_refs: 1, objective_refs: 0, event_refs: 0, source_refs: 0 });
    const runInput = context.db.prepare("SELECT input_json FROM catalog_import_runs WHERE id=?").get(seedRun.id).input_json;
    assert.ok(!runInput.includes("11111111-1111-4111-8111-111111111111"));
    assert.ok(!runInput.includes("PRIVATE LISTENER TITLE"));
  } finally {
    cleanup(context);
  }
});

test("an evidence ID is cleared when its recent source submission still contains personal data", async () => {
  const context = makeContext({ useSubmissionStore: true });
  try {
    const submission = context.submissionStore.createShowSubmission({
      status: "rejected",
      showTitle: "PRIVATE LISTENER SHOW",
      creatorName: "PRIVATE LISTENER NAME",
      contactEmail: "listener@example.invalid",
      notes: "PRIVATE CONTACT NOTES",
      payload: { privateAnswer: "PRIVATE FORM ANSWER" },
      provenance: { submittedBy: "PRIVATE SUBMITTER" },
      reviewedBy: "PRIVATE REVIEWER LABEL",
      reviewedAt: new Date(NOW.getTime() - DAY_MS).toISOString(),
    });
    const candidate = addClosedSubmissionCandidate(context, {
      id: "closed-candidate-recent-source-review",
      submissionId: submission.id,
      daysClosed: 181,
    });

    const result = await context.retention.run({ now: NOW });
    assert.equal(result.importCopies.redactedCandidates, 1);
    assert.ok(context.importStore.getCandidate(candidate.id).submissionCopiesRedactedAt);
    assert.ok(context.importStore.getCandidate(candidate.id).fieldEvidence.every((item) => item.sourceSubmissionId === ""));

    const stillRetainedSubmission = context.submissionStore.getShowSubmission(submission.id);
    assert.equal(stillRetainedSubmission.contact_email, "listener@example.invalid");
    assert.equal(stillRetainedSubmission.notes, "PRIVATE CONTACT NOTES");
    assert.deepEqual(stillRetainedSubmission.payload_json, { privateAnswer: "PRIVATE FORM ANSWER" });
    assert.deepEqual(context.db.prepare(`
      SELECT source_submission_id FROM catalog_import_retention_source_owners WHERE candidate_id=?
    `).pluck().all(candidate.id), []);
  } finally {
    cleanup(context);
  }
});

test("an evidence ID remains when an existing source row has been privacy-redacted", async () => {
  const context = makeContext({ useSubmissionStore: true });
  try {
    const submission = context.submissionStore.createShowSubmission({
      status: "rejected",
      showTitle: "PUBLIC SHOW TITLE",
      creatorName: "",
      contactEmail: "",
      notes: "",
      payload: {},
      provenance: {},
      reviewNotes: "",
      reviewedBy: "",
      reviewedAt: new Date(NOW.getTime() - DAY_MS).toISOString(),
    });
    const candidate = addClosedSubmissionCandidate(context, {
      id: "closed-candidate-redacted-source-review",
      submissionId: submission.id,
      daysClosed: 181,
    });

    const result = await context.retention.run({ now: NOW });
    assert.equal(result.importCopies.redactedCandidates, 1);
    const references = context.db.prepare(`
      SELECT id, value_json, normalized_value, source_url, confidence, evidence_status
      FROM catalog_import_field_evidence
      WHERE candidate_id=? AND source_submission_id=?
    `).all(candidate.id, submission.id);
    assert.equal(references.length, 1);
    assert.deepEqual(references[0], {
      id: references[0].id,
      value_json: "null",
      normalized_value: "",
      source_url: "",
      confidence: 0,
      evidence_status: "redacted",
    });
    assert.deepEqual(context.db.prepare(`
      SELECT source_submission_id FROM catalog_import_retention_source_owners WHERE candidate_id=?
    `).pluck().all(candidate.id), [submission.id]);
  } finally {
    cleanup(context);
  }
});

test("retention keeps one privacy-safe evidence ID per source and clears malformed IDs", async () => {
  const context = makeContext();
  try {
    const firstId = "11111111-1111-4111-8111-111111111111";
    const secondId = "22222222-2222-4222-8222-222222222222";
    const malformedId = "not-a-uuid-source-id";
    const candidate = addClosedSubmissionCandidate(context, {
      id: "closed-candidate-multiple-source-ids",
      submissionId: firstId,
      daysClosed: 181,
    });
    context.importStore.appendFieldEvidence(candidate.id, [
      ...["description", "officialSite", "genres"].map((fieldName) => ({
        fieldName,
        value: `PRIVATE SECOND SOURCE ${fieldName}`,
        sourceType: "submission",
        sourceUrl: "https://second-source.example.invalid/private",
        method: "listener-submission",
        sourceSubmissionId: secondId,
      })),
      {
        fieldName: "notes",
        value: "PRIVATE MALFORMED SOURCE VALUE",
        sourceType: "submission",
        sourceUrl: "https://malformed-source.example.invalid/private",
        method: "listener-submission",
        sourceSubmissionId: malformedId,
      },
    ]);

    const result = await context.retention.run({ now: NOW });
    assert.equal(result.importCopies.redactedCandidates, 1);
    const retainedEvidence = context.db.prepare(`
      SELECT source_submission_id, value_json, normalized_value, source_url, confidence, evidence_status, selected
      FROM catalog_import_field_evidence
      WHERE candidate_id=? AND source_submission_id<>'' ORDER BY source_submission_id
    `).all(candidate.id);
    assert.deepEqual(retainedEvidence.map((row) => row.source_submission_id), [firstId, secondId]);
    assert.ok(retainedEvidence.every((row) => row.value_json === "null"
      && row.normalized_value === ""
      && row.source_url === ""
      && row.confidence === 0
      && row.evidence_status === "redacted"
      && row.selected === 0));
    assert.deepEqual(context.db.prepare(`
      SELECT source_submission_id FROM catalog_import_retention_source_owners
      WHERE candidate_id=? ORDER BY source_submission_id
    `).pluck().all(candidate.id), [firstId, secondId]);
    const malformedEvidence = context.db.prepare(`
      SELECT source_submission_id FROM catalog_import_field_evidence WHERE candidate_id=?
    `).all(candidate.id);
    assert.ok(malformedEvidence.every((row) => row.source_submission_id !== malformedId));
  } finally {
    cleanup(context);
  }
});

test("importer-copy retention rejects periods other than the owner-approved 90 days", () => {
  const context = makeContext();
  try {
    assert.throws(() => context.importStore.redactExpiredClosedSubmissionCopies({ now: NOW, retentionDays: 89 }), /fixed at 90 days/);
    assert.throws(() => context.importStore.redactExpiredClosedSubmissionCopies({ now: NOW, retentionDays: 91 }), /fixed at 90 days/);
  } finally {
    cleanup(context);
  }
});

test("case-variant UUID provenance fails closed instead of missing a matching active submission", async () => {
  const context = makeContext({ useSubmissionStore: true });
  try {
    const submissionId = "66666666-6666-4666-8666-666666666666";
    context.db.prepare(`
      INSERT INTO show_submissions (id, status, submitted_at, show_title, contact_email)
      VALUES (?, 'new', ?, 'ACTIVE SOURCE SHOW', '')
    `).run(submissionId, NOW.toISOString());
    const candidate = addClosedSubmissionCandidate(context, {
      id: "closed-candidate-uppercase-source-id",
      submissionId: submissionId.toUpperCase(),
      daysClosed: 181,
    });

    const result = await context.retention.run({ now: NOW });
    assert.equal(result.importCopies.redactedCandidates, 0);
    assert.equal(context.importStore.getCandidate(candidate.id).submissionCopiesRedactedAt, null);
    assert.ok(context.importStore.getCandidate(candidate.id).fieldEvidence.some((item) => item.sourceSubmissionId === submissionId.toUpperCase()));
    assert.equal(context.db.prepare("SELECT status FROM show_submissions WHERE id=?").get(submissionId).status, "new");
  } finally {
    cleanup(context);
  }
});

test("provenance IDs are cleared while idempotency or identified event rows remain", () => {
  const context = makeContext();
  try {
    const linkedIds = [
      "77777777-7777-4777-8777-777777777777",
      "88888888-8888-4888-8888-888888888888",
      "99999999-9999-4999-8999-999999999999",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    ];
    const candidateIds = ["idempotency-linked-source", "event-linked-source", "orphan-idempotency-source", "orphan-event-source"];
    for (let index = 0; index < 2; index += 1) {
      context.db.prepare(`
        INSERT INTO show_submissions (
          id, status, submitted_at, show_title, contact_email, creator_name, notes,
          payload_json, provenance_json, review_notes, reviewed_by, reviewed_at, source_ip, user_agent
        ) VALUES (?, 'rejected', ?, 'PUBLIC SOURCE SHOW', '', '', '', '{}', '{}', '', '', ?, '', '')
      `).run(linkedIds[index], NOW.toISOString(), new Date(NOW.getTime() - DAY_MS).toISOString());
    }
    const addOrphanAuxiliaryRows = () => {
      context.db.pragma("foreign_keys = OFF");
      try {
        context.db.prepare(`
          INSERT INTO submission_idempotency (idempotency_key, payload_hash, submission_id)
          VALUES ('orphan-retention-key', 'opaque-hash', ?)
        `).run(linkedIds[2]);
        context.db.prepare(`
          INSERT INTO submission_events (submission_id, event_type, actor_kind, actor_label, previous_status, next_status)
          VALUES (?, 'review-updated', 'maintainer-session', 'Orphan Reviewer', 'rejected', 'rejected')
        `).run(linkedIds[3]);
      } finally {
        context.db.pragma("foreign_keys = ON");
      }
    };
    addOrphanAuxiliaryRows();
    for (let index = 0; index < linkedIds.length; index += 1) {
      addClosedSubmissionCandidate(context, {
        id: candidateIds[index],
        submissionId: linkedIds[index],
        daysClosed: 181,
      });
    }
    context.db.prepare(`
      INSERT INTO submission_idempotency (idempotency_key, payload_hash, submission_id)
      VALUES ('linked-retention-key', 'opaque-hash', ?)
    `).run(linkedIds[0]);
    context.db.prepare(`
      INSERT INTO submission_events (submission_id, event_type, actor_kind, actor_label, previous_status, next_status)
      VALUES (?, 'review-updated', 'maintainer-session', 'Identified Reviewer', 'rejected', 'rejected')
    `).run(linkedIds[1]);

    const result = context.importStore.redactExpiredClosedSubmissionCopies({ now: NOW, maxCandidatesPerRun: 10 });
    assert.equal(result.redactedCandidates, 4);
    for (const candidateId of candidateIds) {
      const evidence = context.importStore.getCandidate(candidateId).fieldEvidence;
      assert.ok(evidence.every((item) => item.sourceSubmissionId === ""));
      assert.deepEqual(context.db.prepare(`
        SELECT source_submission_id FROM catalog_import_retention_source_owners WHERE candidate_id=?
      `).pluck().all(candidateId), []);
    }
  } finally {
    cleanup(context);
  }
});

test("import-copy retention limits each locked pass and resumes eligible candidates on the next pass", () => {
  const context = makeContext();
  try {
    const candidates = [
      ["batch-closed-1", "11111111-1111-4111-8111-111111111111"],
      ["batch-closed-2", "22222222-2222-4222-8222-222222222222"],
      ["batch-closed-3", "33333333-3333-4333-8333-333333333333"],
      ["batch-closed-4", "44444444-4444-4444-8444-444444444444"],
    ].map(([id, submissionId]) => addClosedSubmissionCandidate(context, { id, submissionId, daysClosed: 181 }));
    const publisherArtifactRedactor = () => ({ ok: true });
    const redactedCount = () => context.db.prepare(
      "SELECT COUNT(*) AS count FROM catalog_import_candidates WHERE submission_copies_redacted_at IS NOT NULL",
    ).get().count;

    const first = context.importStore.redactExpiredClosedSubmissionCopies({
      now: NOW,
      retentionDays: 90,
      maxCandidatesPerRun: 2,
      publisherArtifactRedactor,
    });
    assert.equal(first.redactedCandidates, 2);
    assert.equal(first.skippedCandidates, 2);
    assert.equal(first.skippedReason, "batch-limit-reached");
    assert.equal(redactedCount(), 2);
    assert.ok(candidates.some((candidate) => context.importStore.getCandidate(candidate.id).title === "PRIVATE LISTENER TITLE"));

    const second = context.importStore.redactExpiredClosedSubmissionCopies({
      now: NOW,
      retentionDays: 90,
      maxCandidatesPerRun: 2,
      publisherArtifactRedactor,
    });
    assert.equal(second.redactedCandidates, 2);
    assert.equal(second.skippedCandidates, 0);
    assert.equal(second.skippedReason, "");
    assert.equal(redactedCount(), 4);
    assert.ok(candidates.every((candidate) => context.importStore.getCandidate(candidate.id).title === ""));
  } finally {
    cleanup(context);
  }
});

test("import-copy retention defaults to one candidate per pass and continues on later passes", () => {
  const context = makeContext();
  try {
    const candidates = [
      ["default-batch-closed-1", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
      ["default-batch-closed-2", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"],
      ["default-batch-closed-3", "cccccccc-cccc-4ccc-8ccc-cccccccccccc"],
    ].map(([id, submissionId]) => addClosedSubmissionCandidate(context, { id, submissionId, daysClosed: 181 }));
    const publisherArtifactRedactor = () => ({ ok: true });

    const first = context.importStore.redactExpiredClosedSubmissionCopies({
      now: NOW,
      publisherArtifactRedactor,
    });
    assert.equal(first.redactedCandidates, 1);
    assert.equal(first.skippedReason, "batch-limit-reached");

    const second = context.importStore.redactExpiredClosedSubmissionCopies({
      now: NOW,
      publisherArtifactRedactor,
    });
    assert.equal(second.redactedCandidates, 1);
    assert.equal(second.skippedReason, "batch-limit-reached");
    assert.equal(context.db.prepare(
      "SELECT COUNT(*) AS count FROM catalog_import_candidates WHERE submission_copies_redacted_at IS NOT NULL",
    ).get().count, 2);
    assert.ok(candidates.some((candidate) => context.importStore.getCandidate(candidate.id).title === "PRIVATE LISTENER TITLE"));
  } finally {
    cleanup(context);
  }
});

test("bounded retention pages advance past protected candidates and wrap without starvation", () => {
  const context = makeContext();
  try {
    const candidates = Array.from({ length: 10 }, (_, index) => addClosedSubmissionCandidate(context, {
      id: `cursor-closed-${String(index).padStart(2, "0")}`,
      submissionId: `${String(index + 1).padStart(8, "0")}-1111-4111-8111-${String(index + 1).padStart(12, "0")}`,
      daysClosed: 181,
    }));
    const protectedCandidateIds = candidates.slice(0, 7).map((candidate) => candidate.id);
    const publisherArtifactRedactor = () => ({ ok: true });
    const scan = () => context.importStore.redactExpiredClosedSubmissionCopies({
      now: NOW,
      maxCandidatesPerRun: 1,
      maxCandidatesPerScan: 3,
      protectedCandidateIds,
      publisherArtifactRedactor,
    });

    const first = scan();
    assert.equal(first.scannedCandidates, 3);
    assert.equal(first.redactedCandidates, 0);
    assert.equal(context.db.prepare("SELECT last_candidate_id FROM catalog_import_retention_state WHERE policy=?")
      .get("closed-submission-copies-v1").last_candidate_id, candidates[2].id);

    const second = scan();
    assert.equal(second.scannedCandidates, 3);
    assert.equal(second.redactedCandidates, 0);
    const third = scan();
    assert.equal(third.scannedCandidates, 3);
    assert.equal(third.redactedCandidates, 1);
    assert.ok(context.importStore.getCandidate(candidates[7].id).submissionCopiesRedactedAt);

    const fourth = scan();
    assert.equal(fourth.redactedCandidates, 1);
    const fifth = scan();
    assert.equal(fifth.redactedCandidates, 1);
    const wrapped = scan();
    assert.equal(wrapped.scannedCandidates, 3);
    assert.equal(wrapped.redactedCandidates, 0);
    assert.equal(context.db.prepare("SELECT last_candidate_id FROM catalog_import_retention_state WHERE policy=?")
      .get("closed-submission-copies-v1").last_candidate_id, candidates[2].id);
  } finally {
    cleanup(context);
  }
});

test("bounded retention scan includes closure timestamps with timezone offsets", () => {
  const context = makeContext();
  try {
    const candidate = addClosedSubmissionCandidate(context, {
      id: "offset-closure-candidate",
      submissionId: "16161616-1616-4616-8616-161616161616",
      daysClosed: 90,
    });
    const cutoff = new Date(NOW.getTime() - 90 * DAY_MS).toISOString();
    const offsetTimestamp = `${cutoff.slice(0, 10)}T${String(Number(cutoff.slice(11, 13)) + 2).padStart(2, "0")}:${cutoff.slice(14, 19)}+02:00`;
    context.db.prepare("UPDATE catalog_import_candidates SET closed_at=? WHERE id=?").run(offsetTimestamp, candidate.id);

    const result = context.importStore.redactExpiredClosedSubmissionCopies({
      now: NOW,
      publisherArtifactRedactor: () => ({ ok: true }),
    });
    assert.equal(result.redactedCandidates, 1);
    assert.ok(context.importStore.getCandidate(candidate.id).submissionCopiesRedactedAt);
  } finally {
    cleanup(context);
  }
});

test("retention cursor rolls back when the candidate redaction transaction fails", () => {
  const context = makeContext();
  try {
    const candidate = addClosedSubmissionCandidate(context, {
      id: "cursor-rollback-candidate",
      submissionId: "17171717-1717-4717-8717-171717171717",
      daysClosed: 181,
    });
    context.db.exec(`
      CREATE TRIGGER reject_retention_event BEFORE INSERT ON catalog_import_events
      WHEN NEW.event_type='submission-copies-redacted'
      BEGIN SELECT RAISE(ABORT, 'injected retention event failure'); END;
    `);
    assert.throws(() => context.importStore.redactExpiredClosedSubmissionCopies({
      now: NOW,
      publisherArtifactRedactor: () => ({ ok: true }),
    }), /injected retention event failure/);
    assert.equal(context.db.prepare("SELECT last_candidate_id FROM catalog_import_retention_state WHERE policy=?")
      .get("closed-submission-copies-v1").last_candidate_id, "");
    assert.equal(context.importStore.getCandidate(candidate.id).title, "PRIVATE LISTENER TITLE");

    context.db.exec("DROP TRIGGER reject_retention_event");
    const retried = context.importStore.redactExpiredClosedSubmissionCopies({
      now: NOW,
      publisherArtifactRedactor: () => ({ ok: true }),
    });
    assert.equal(retried.redactedCandidates, 1);
  } finally {
    cleanup(context);
  }
});

test("active, shared, published, and less-than-90-day candidates are protected", async () => {
  const context = makeContext();
  try {
    const shared = addClosedSubmissionCandidate(context, { id: "shared-closed", submissionId: "shared-id", daysClosed: 181 });
    context.importStore.createCandidate({
      id: "active-shared", status: "ready", primarySourceType: "manual",
      objective: { title: "Active", sourceSubmissionIds: ["shared-id"] },
    });
    const activeJob = addClosedSubmissionCandidate(context, { id: "active-job", submissionId: "active-job-id", daysClosed: 181 });
    const run = context.importStore.createRun({ runType: "prepare", status: "queued", input: { candidateIds: [activeJob.id] } });
    context.importStore.enqueueJob({ candidateId: activeJob.id, runId: run.id });
    const published = addClosedSubmissionCandidate(context, {
      id: "published-candidate",
      submissionId: "published-id",
      status: "published",
      publishedShowId: "public-show",
      daysClosed: 400,
    });
    const recent = addClosedSubmissionCandidate(context, { id: "recent-closed", submissionId: "recent-id", daysClosed: 89 });
    const referenced = addClosedSubmissionCandidate(context, { id: "duplicate-reference-target", submissionId: "duplicate-reference-id", daysClosed: 181 });
    context.importStore.createCandidate({ id: "duplicate-reference-owner", status: "rejected", duplicateOfCandidateId: referenced.id });
    const submissionStore = createSubmissionStore({ db: context.db });
    const activeSubmission = submissionStore.createShowSubmission({
      submissionType: "show",
      status: "in-review",
      showTitle: "Active linked submission",
      contactEmail: "active@example.invalid",
    });
    const linked = addClosedSubmissionCandidate(context, { id: "active-submission-link", submissionId: activeSubmission.id, daysClosed: 181 });
    context.db.prepare("UPDATE show_submissions SET import_candidate_id=? WHERE id=?").run(linked.id, activeSubmission.id);

    const result = await context.retention.run({ now: NOW });
    assert.equal(result.importCopies.redactedCandidates, 0);
    for (const candidate of [shared, activeJob, published, recent, referenced, linked]) {
      const current = context.importStore.getCandidate(candidate.id);
      assert.equal(current.title, "PRIVATE LISTENER TITLE");
      assert.equal(current.submissionCopiesRedactedAt, null);
    }
  } finally {
    cleanup(context);
  }
});

test("accepted submissions without a resolved show remain protected", async () => {
  const context = makeContext();
  try {
    const submissionStore = createSubmissionStore({ db: context.db });
    const submission = submissionStore.createShowSubmission({
      submissionType: "show",
      status: "accepted",
      showTitle: "Unresolved accepted submission",
      contactEmail: "accepted@example.invalid",
    });
    const candidate = addClosedSubmissionCandidate(context, {
      id: "accepted-unresolved-candidate",
      submissionId: submission.id,
      daysClosed: 181,
    });
    context.db.prepare("UPDATE show_submissions SET import_candidate_id=? WHERE id=?").run(candidate.id, submission.id);

    const result = await context.retention.run({ now: NOW });
    assert.equal(result.importCopies.redactedCandidates, 0);
    assert.equal(context.importStore.getCandidate(candidate.id).title, "PRIVATE LISTENER TITLE");
    assert.equal(context.importStore.getCandidate(candidate.id).submissionCopiesRedactedAt, null);
  } finally {
    cleanup(context);
  }
});

test("shared RSS cache survives until every closed owner has been redacted", async () => {
  const context = makeContext();
  const feedUrl = "https://shared.example.invalid/listener-feed";
  try {
    const first = addClosedSubmissionCandidate(context, {
      id: "shared-cache-first",
      submissionId: "22222222-2222-4222-8222-222222222222",
      feedUrl,
    });
    const second = addClosedSubmissionCandidate(context, {
      id: "shared-cache-second",
      submissionId: "33333333-3333-4333-8333-333333333333",
      feedUrl,
    });
    context.importStore.putSourceCache({
      sourceType: "rss",
      sourceKey: feedUrl,
      sourceUrl: feedUrl,
      normalized: { title: "PRIVATE LISTENER TITLE" },
      rawBody: "SHARED SOURCE CACHE CONTENT",
    });

    const firstPass = await context.retention.run({ now: NOW });
    assert.equal(firstPass.importCopies.redactedCandidates, 1);
    const firstRedacted = Boolean(context.importStore.getCandidate(first.id).submissionCopiesRedactedAt);
    const secondRedacted = Boolean(context.importStore.getCandidate(second.id).submissionCopiesRedactedAt);
    assert.notEqual(firstRedacted, secondRedacted);
    assert.ok(context.importStore.getSourceCache("rss", feedUrl));

    const secondPass = await context.retention.run({ now: NOW });
    assert.equal(secondPass.importCopies.redactedCandidates, 1);
    assert.ok(context.importStore.getCandidate(first.id).submissionCopiesRedactedAt);
    assert.ok(context.importStore.getCandidate(second.id).submissionCopiesRedactedAt);
    assert.equal(context.importStore.getSourceCache("rss", feedUrl), null);
  } finally {
    cleanup(context);
  }
});

test("active candidates keep a shared RSS cache after a closed owner is redacted", async () => {
  const context = makeContext();
  const feedUrl = "https://active.example.invalid/shared-feed";
  try {
    const closed = addClosedSubmissionCandidate(context, {
      id: "closed-cache-owner",
      submissionId: "44444444-4444-4444-8444-444444444444",
      feedUrl,
    });
    context.importStore.createCandidate({
      id: "active-cache-owner",
      status: "ready",
      primarySourceType: "rss",
      primarySourceUrl: feedUrl,
      objective: { title: "Active show", creatorName: "Active creator", rssUrl: feedUrl },
    });
    context.importStore.putSourceCache({
      sourceType: "rss",
      sourceKey: feedUrl,
      sourceUrl: feedUrl,
      normalized: { title: "Shared active show" },
      rawBody: "ACTIVE SOURCE CACHE CONTENT",
    });

    const result = await context.retention.run({ now: NOW });
    assert.equal(result.importCopies.redactedCandidates, 1);
    assert.ok(context.importStore.getCandidate(closed.id).submissionCopiesRedactedAt);
    assert.equal(context.importStore.getSourceCache("rss", feedUrl)?.rawBody, "ACTIVE SOURCE CACHE CONTENT");
  } finally {
    cleanup(context);
  }
});

test("cache deletion rechecks owners added after planning and preserves the new active owner", () => {
  const context = makeContext();
  try {
    const closed = addClosedSubmissionCandidate(context, {
      id: "cache-owner-race-closed",
      submissionId: "15151515-1515-4515-8515-151515151515",
      daysClosed: 181,
    });
    const feedUrl = "https://private.example.invalid/?token=secret";
    context.importStore.putSourceCache({
      sourceType: "rss",
      sourceKey: feedUrl,
      sourceUrl: feedUrl,
      normalized: { title: "PRIVATE LISTENER TITLE" },
      rawBody: "ACTIVE SOURCE CACHE CONTENT",
    });
    let activeCandidateId = "";
    const publisherArtifactRedactor = () => {
      if (!activeCandidateId) {
        activeCandidateId = context.importStore.createCandidate({
          id: "cache-owner-race-active",
          status: "ready",
          primarySourceType: "rss",
          primarySourceUrl: feedUrl,
          objective: { title: "Active show", creatorName: "Active creator", rssUrl: feedUrl },
        }).id;
      }
      return { ok: true };
    };

    const result = context.importStore.redactExpiredClosedSubmissionCopies({
      now: NOW,
      publisherArtifactRedactor,
    });
    assert.equal(result.redactedCandidates, 1);
    assert.equal(context.importStore.getCandidate(closed.id).submissionCopiesRedactedAt !== null, true);
    assert.equal(context.importStore.getCandidate(activeCandidateId).status, "ready");
    assert.equal(context.importStore.getSourceCache("rss", feedUrl)?.rawBody, "ACTIVE SOURCE CACHE CONTENT");
  } finally {
    cleanup(context);
  }
});

test("Apple-search cache keys from submitted evidence survive candidate title edits", async () => {
  const context = makeContext();
  try {
    const candidate = addClosedSubmissionCandidate(context, {
      id: "edited-search-cache-owner",
      submissionId: "66666666-6666-4666-8666-666666666666",
    });
    context.importStore.updateCandidate(candidate.id, {
      title: "CORRECTED TITLE",
      creatorName: "CORRECTED CREATOR",
      objective: { ...candidate.objective, title: "CORRECTED TITLE", creatorName: "CORRECTED CREATOR" },
    });
    context.importStore.putSourceCache({
      sourceType: "apple-search",
      sourceKey: "private-listener-title-private-creator",
      normalized: { discoveryTitleQuery: "PRIVATE LISTENER TITLE", title: "Apple result" },
      rawBody: "OLD SEARCH CACHE CONTENT",
    });

    const result = await context.retention.run({ now: NOW });
    assert.equal(result.importCopies.redactedCandidates, 1);
    assert.equal(context.importStore.getSourceCache("apple-search", "private-listener-title-private-creator"), null);
  } finally {
    cleanup(context);
  }
});

test("independently supported common metadata and maintainer notes survive redaction", async () => {
  const context = makeContext();
  try {
    const candidate = addClosedSubmissionCandidate(context, {
      id: "independent-tag-candidate",
      submissionId: "55555555-5555-4555-8555-555555555555",
      objectiveOverrides: { tagHints: ["Horror"], categories: ["Horror"] },
    });
    context.importStore.appendFieldEvidence(candidate.id, [
      {
        fieldName: "tagHints",
        value: ["Horror"],
        sourceType: "submission",
        method: "listener-submission",
        sourceSubmissionId: "55555555-5555-4555-8555-555555555555",
      },
      {
        fieldName: "categories",
        value: "Horror",
        sourceType: "rss",
        method: "feed-category",
      },
    ]);
    context.importStore.updateCandidate(candidate.id, { reviewNotes: "Please preserve the Horror classification." });

    const result = await context.retention.run({ now: NOW });
    assert.equal(result.importCopies.redactedCandidates, 1);
    const retained = context.importStore.getCandidate(candidate.id);
    assert.deepEqual(retained.objective.categories, ["Horror"]);
    assert.equal(retained.objective.tagHints, undefined);
    assert.equal(retained.reviewNotes, "Please preserve the Horror classification.");
  } finally {
    cleanup(context);
  }
});

test("closed publisher copies are redacted while unfinished recovery blocks later cleanup", async () => {
  const context = makeContext();
  try {
    const candidate = addClosedSubmissionCandidate(context, {
      id: "publisher-protected",
      submissionId: "22222222-2222-4222-8222-222222222222",
      daysClosed: 181,
    });
    const publisherRoot = path.join(context.runtimeRoot, "import-staging", "echo-publisher");
    const planPath = path.join(publisherRoot, "plans", "plan-for-retention.json");
    const receiptPath = path.join(publisherRoot, "receipts", "plan-for-retention", "attempt-1.json");
    const publicVerificationPath = path.join(publisherRoot, "receipts", "public-verification", "verification-for-retention.json");
    const reviewPath = path.join(publisherRoot, "reviews", "review-for-retention.json");
    fs.mkdirSync(path.dirname(planPath), { recursive: true });
    fs.mkdirSync(path.dirname(receiptPath), { recursive: true });
    fs.mkdirSync(path.dirname(publicVerificationPath), { recursive: true });
    fs.mkdirSync(path.dirname(reviewPath), { recursive: true });
    const plan = {
      schemaVersion: 1,
      planId: "plan-for-retention",
      createdAt: NOW.toISOString(),
      createdBy: "test-maintainer",
      operationPolicy: "all-ready-candidates-atomic",
      target: { environment: "test", plannedReleaseId: "test-release", siteUrl: "https://example.invalid" },
      packageSha256: "a".repeat(64),
      sourceArchiveSha256: "b".repeat(64),
      packageInput: {
        packageVersion: 1,
        existingUpdates: [{
          title: "PUBLIC SHOW TITLE",
          showId: "public-show-id",
          objectiveUpdate: "PRIVATE SUBMISSION DESCRIPTION",
        }],
        noOpExcluded: {
          title: "PRIVATE LISTENER TITLE",
          sourceSubmissionId: candidate.objective.sourceSubmissionIds[0],
          feedUrl: PRIVATE_FEED_ORIGINAL,
        },
        searchResults: [{
          sourceType: "submission",
          sourceKey: candidate.objective.sourceSubmissionIds[0],
          title: "PRIVATE LISTENER TITLE",
          objective: {
            title: "PRIVATE LISTENER TITLE",
            description: "PRIVATE SUBMISSION DESCRIPTION",
            sourceSubmissionIds: [candidate.objective.sourceSubmissionIds[0]],
          },
        }],
      },
      counts: { blocked: 1 },
      noOpExcluded: {
        title: "PRIVATE LISTENER TITLE",
        sourceSubmissionId: candidate.objective.sourceSubmissionIds[0],
        feedUrl: PRIVATE_FEED_ORIGINAL,
      },
      entries: [{
        entryId: candidate.objective.sourceSubmissionIds[0],
        submissionIds: candidate.objective.sourceSubmissionIds,
        title: "PUBLIC SHOW TITLE",
        targetShowId: "public-show-id",
        candidate: { id: candidate.id },
        action: "update",
        blockers: [{ code: "candidate-closed", message: "PRIVATE SUBMISSION DESCRIPTION" }],
      }],
    };
    plan.approvalSha256 = hashValue(plan);
    fs.writeFileSync(planPath, JSON.stringify(plan));
    fs.writeFileSync(receiptPath, JSON.stringify({
      receiptId: "plan-for-retention--attempt-1",
      candidates: [{
        entryId: candidate.objective.sourceSubmissionIds[0],
        submissionIds: candidate.objective.sourceSubmissionIds,
        title: "PRIVATE LISTENER TITLE",
        candidateId: candidate.id,
        action: "blocked",
        status: "failed",
        blockers: [{ message: "PRIVATE SUBMISSION DESCRIPTION" }],
      }],
      catalogueWrite: {
        status: "failed-rolled-back",
        showIds: [],
        buildCount: 0,
        error: "PRIVATE SUBMISSION DESCRIPTION",
      },
      verification: {
        status: "not-run",
        checkedAt: NOW.toISOString(),
        showIds: [],
        errors: ["PRIVATE SUBMISSION DESCRIPTION"],
      },
      publicSiteVerification: {
        status: "failed",
        checkedAt: NOW.toISOString(),
        showIds: ["public-show-id"],
        errors: ["PRIVATE SUBMISSION DESCRIPTION"],
      },
      error: "PRIVATE SUBMISSION DESCRIPTION",
    }));
    fs.writeFileSync(publicVerificationPath, JSON.stringify({
      verificationId: "verification-for-retention",
      receiptId: "plan-for-retention--attempt-1",
      checkedAt: NOW.toISOString(),
      status: "failed",
      endpoint: "https://echoarchives.net/data/shows.json",
      httpStatus: 500,
      bodySha256: "c".repeat(64),
      expectedShowIds: ["public-show-id"],
      foundShowIds: [],
      contentMismatches: [],
      expectedRecordHashes: {},
      error: "PRIVATE SUBMISSION DESCRIPTION",
    }));
    fs.writeFileSync(reviewPath, JSON.stringify({
      reviewId: "review-for-retention",
      decisions: [{
        submissionId: candidate.objective.sourceSubmissionIds[0],
        candidateId: candidate.id,
        status: "failed",
        value: "PRIVATE SUBMISSION DESCRIPTION",
        sourceUrl: PRIVATE_FEED_ORIGINAL,
      }],
    }));

    const publisherResult = await context.retention.run({ now: NOW });
    assert.equal(publisherResult.importCopies.redactedCandidates, 1);
    assert.equal(context.importStore.getCandidate(candidate.id).title, "");
    for (const artifactPath of [planPath, receiptPath, publicVerificationPath, reviewPath]) {
      const contents = fs.readFileSync(artifactPath, "utf8");
      assert.ok(!contents.includes("PRIVATE LISTENER TITLE"));
      assert.ok(!contents.includes("PRIVATE CREATOR"));
      assert.ok(!contents.includes("PRIVATE SUBMISSION DESCRIPTION"));
      assert.ok(!contents.includes("22222222-2222-4222-8222-222222222222"));
    }
    const redactedPlan = JSON.parse(fs.readFileSync(planPath, "utf8"));
    assert.equal(redactedPlan.approvalSha256, plan.approvalSha256);
    assert.equal(redactedPlan.entries[0].redacted, true);
    assert.equal(redactedPlan.entries[0].candidate.id, candidate.id);
    assert.ok(redactedPlan.retentionRedactedSha256);
    assert.equal(redactedPlan.packageInput.existingUpdates[0].showId, "public-show-id");
    assert.equal(redactedPlan.packageInput.existingUpdates[0].title, "PUBLIC SHOW TITLE");
    assert.equal(redactedPlan.packageInput.existingUpdates[0].objectiveUpdate.redacted, true);
    const redactedReceipt = JSON.parse(fs.readFileSync(receiptPath, "utf8"));
    assert.equal(redactedReceipt.candidates[0].redacted, true);
    assert.ok(!redactedReceipt.catalogueWrite.error.includes("PRIVATE"));
    assert.ok(!redactedReceipt.verification.errors[0].includes("PRIVATE"));
    assert.ok(!redactedReceipt.publicSiteVerification.errors[0].includes("PRIVATE"));
    const redactedPublicVerification = JSON.parse(fs.readFileSync(publicVerificationPath, "utf8"));
    assert.ok(!redactedPublicVerification.error.includes("PRIVATE"));
    assert.deepEqual(redactedPublicVerification.expectedShowIds, ["public-show-id"]);
    const redactedReview = JSON.parse(fs.readFileSync(reviewPath, "utf8"));
    assert.equal(redactedReview.decisions[0].redacted, true);
    const inventory = scanRuntimeArtifacts(context.runtimeRoot, NOW.getTime());
    assert.deepEqual(inventory.quality, {
      malformedJsonRecords: 0,
      invalidDateRecords: 0,
      unsafeEntries: 0,
      unclassifiedFiles: 0,
    });

    const recoveryCandidate = addClosedSubmissionCandidate(context, {
      id: "recovery-protected-candidate",
      submissionId: "33333333-3333-4333-8333-333333333333",
      daysClosed: 181,
    });
    const journalDir = path.join(context.runtimeRoot, "import-staging", ".echo-catalog-transaction");
    fs.mkdirSync(journalDir, { recursive: true });
    fs.writeFileSync(path.join(journalDir, "manifest.json"), JSON.stringify({
      schema: 1,
      pid: 123,
      instance: "fixture-instance",
      phase: "restored",
      files: [],
      absentDirectories: [],
      recoveryData: {
        schema: 2,
        candidates: [{ id: recoveryCandidate.id, fields: {}, identities: [] }],
        submissions: [],
      },
    }));
    const recoveryResult = await context.retention.run({ now: NOW });
    assert.equal(recoveryResult.importCopies.skippedReason, "publisher-recovery-pending-or-unknown");
    assert.equal(recoveryResult.importCopies.redactedCandidates, 0);
    assert.equal(context.importStore.getCandidate(recoveryCandidate.id).title, "PRIVATE LISTENER TITLE");
  } finally {
    cleanup(context);
  }
});

test("one retained plan can redact multiple closed candidates incrementally", async () => {
  const context = makeContext();
  try {
    const first = addClosedSubmissionCandidate(context, {
      id: "mixed-plan-candidate-one",
      submissionId: "44444444-4444-4444-8444-444444444444",
      daysClosed: 181,
    });
    const second = addClosedSubmissionCandidate(context, {
      id: "mixed-plan-candidate-two",
      submissionId: "55555555-5555-4555-8555-555555555555",
      daysClosed: 181,
    });
    const planPath = path.join(context.runtimeRoot, "import-staging", "echo-publisher", "plans", "mixed-plan.json");
    fs.mkdirSync(path.dirname(planPath), { recursive: true });
    const candidates = [first, second];
    const plan = {
      schemaVersion: 1,
      planId: "mixed-plan",
      createdAt: NOW.toISOString(),
      operationPolicy: "all-ready-candidates-atomic",
      packageInput: {
        searchResults: candidates.map((candidate) => ({
          sourceType: "submission",
          sourceKey: candidate.objective.sourceSubmissionIds[0],
          title: "PRIVATE LISTENER TITLE",
          objective: {
            title: "PRIVATE LISTENER TITLE",
            sourceSubmissionIds: candidate.objective.sourceSubmissionIds,
          },
        })),
      },
      entries: candidates.map((candidate) => ({
        entryId: candidate.objective.sourceSubmissionIds[0],
        submissionIds: candidate.objective.sourceSubmissionIds,
        title: "PRIVATE LISTENER TITLE",
        candidate: { id: candidate.id },
        action: "blocked",
      })),
    };
    plan.approvalSha256 = hashValue(plan);
    fs.writeFileSync(planPath, JSON.stringify(plan));

    const firstPass = await context.retention.run({ now: NOW });
    assert.equal(firstPass.importCopies.redactedCandidates, 1);
    let redacted = JSON.parse(fs.readFileSync(planPath, "utf8"));
    assert.equal(redacted.retentionRedactedEntryCount, 1);
    assert.equal(redacted.entries.filter((entry) => entry.redacted === true).length, 1);
    const firstTitleRedacted = context.importStore.getCandidate(first.id).title === "";
    const secondTitleRedacted = context.importStore.getCandidate(second.id).title === "";
    assert.notEqual(firstTitleRedacted, secondTitleRedacted);

    const secondPass = await context.retention.run({ now: NOW });
    assert.equal(secondPass.importCopies.redactedCandidates, 1);
    redacted = JSON.parse(fs.readFileSync(planPath, "utf8"));
    assert.equal(redacted.retentionRedactedEntryCount, 2);
    assert.ok(redacted.entries.every((entry) => entry.redacted === true));
    assert.ok(redacted.packageInput.searchResults.every((entry) => entry.redacted === true));
    assert.ok(!JSON.stringify(redacted).includes("44444444-4444-4444-8444-444444444444"));
    assert.ok(!JSON.stringify(redacted).includes("55555555-5555-4555-8555-555555555555"));
    assert.equal(context.importStore.getCandidate(first.id).title, "");
    assert.equal(context.importStore.getCandidate(second.id).title, "");
  } finally {
    cleanup(context);
  }
});

test("bounded retention expands distant shared-plan siblings and redacts them over separate cursor pages", () => {
  const context = makeContext();
  try {
    const first = addClosedSubmissionCandidate(context, {
      id: "a-distant-plan-candidate",
      submissionId: "12121212-1212-4212-8212-121212121212",
      daysClosed: 181,
    });
    const middle = addClosedSubmissionCandidate(context, {
      id: "m-distant-plan-intervening",
      submissionId: "13131313-1313-4313-8313-131313131313",
      daysClosed: 181,
    });
    const last = addClosedSubmissionCandidate(context, {
      id: "z-distant-plan-candidate",
      submissionId: "14141414-1414-4414-8414-141414141414",
      daysClosed: 181,
    });
    const planPath = path.join(context.runtimeRoot, "import-staging", "echo-publisher", "plans", "distant-plan.json");
    fs.mkdirSync(path.dirname(planPath), { recursive: true });
    const candidates = [first, last];
    const plan = {
      schemaVersion: 1,
      planId: "distant-plan",
      createdAt: NOW.toISOString(),
      operationPolicy: "all-ready-candidates-atomic",
      packageInput: {
        searchResults: candidates.map((candidate) => ({
          sourceType: "submission",
          sourceKey: candidate.objective.sourceSubmissionIds[0],
          title: "PRIVATE LISTENER TITLE",
          objective: { title: "PRIVATE LISTENER TITLE", sourceSubmissionIds: candidate.objective.sourceSubmissionIds },
        })),
      },
      entries: candidates.map((candidate) => ({
        entryId: candidate.objective.sourceSubmissionIds[0],
        submissionIds: candidate.objective.sourceSubmissionIds,
        title: "PRIVATE LISTENER TITLE",
        candidate: { id: candidate.id },
        action: "blocked",
      })),
    };
    plan.approvalSha256 = hashValue(plan);
    fs.writeFileSync(planPath, JSON.stringify(plan));

    const redactNextPage = () => {
      const inventory = scanRuntimeArtifacts(context.runtimeRoot, NOW.getTime(), { includeArtifactFiles: true });
      assert.deepEqual(inventory.quality, {
        malformedJsonRecords: 0,
        invalidDateRecords: 0,
        unsafeEntries: 0,
        unclassifiedFiles: 0,
      });
      const redactor = createPublisherArtifactRedactor({
        runtimeRoot: context.runtimeRoot,
        artifactFiles: inventory.publisherArtifactFiles,
      }).redactCandidate;
      return context.importStore.redactExpiredClosedSubmissionCopies({
        now: NOW,
        maxCandidatesPerRun: 1,
        maxCandidatesPerScan: 1,
        publisherArtifactRedactor: redactor,
      });
    };

    const firstPass = redactNextPage();
    assert.equal(firstPass.scannedCandidates, 1);
    assert.equal(firstPass.redactedCandidates, 1);
    assert.equal(context.importStore.getCandidate(first.id).title, "");
    assert.equal(context.importStore.getCandidate(last.id).title, "PRIVATE LISTENER TITLE");

    const middlePass = redactNextPage();
    assert.equal(middlePass.redactedCandidates, 1);
    assert.equal(context.importStore.getCandidate(middle.id).title, "");

    const lastPass = redactNextPage();
    assert.equal(lastPass.redactedCandidates, 1);
    assert.equal(context.importStore.getCandidate(last.id).title, "");
    const redactedPlan = JSON.parse(fs.readFileSync(planPath, "utf8"));
    assert.ok(redactedPlan.entries.every((entry) => entry.redacted === true));
    assert.ok(redactedPlan.packageInput.searchResults.every((entry) => entry.redacted === true));
  } finally {
    cleanup(context);
  }
});

test("a mixed plan stays intact while an active candidate still depends on it", async () => {
  const context = makeContext();
  try {
    const closed = addClosedSubmissionCandidate(context, {
      id: "mixed-active-plan-closed",
      submissionId: "77777777-7777-4777-8777-777777777777",
      daysClosed: 181,
    });
    const activeId = "mixed-active-plan-open";
    context.importStore.createCandidate({
      id: activeId,
      status: "queued",
      primarySourceType: "submission",
      objective: { sourceSubmissionIds: ["88888888-8888-4888-8888-888888888888"] },
    });
    const nestedActiveId = "mixed-plan-nested-active-candidate";
    context.importStore.createCandidate({
      id: nestedActiveId,
      status: "ready",
      primarySourceType: "submission",
      objective: { sourceSubmissionIds: ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"] },
    });
    const planPath = path.join(context.runtimeRoot, "import-staging", "echo-publisher", "plans", "approved-mixed-plan.json");
    const approvalPath = path.join(context.runtimeRoot, "import-staging", "echo-publisher", "approvals", "approved-mixed-plan.json");
    fs.mkdirSync(path.dirname(planPath), { recursive: true });
    fs.mkdirSync(path.dirname(approvalPath), { recursive: true });
    const plan = {
      schemaVersion: 1,
      planId: "approved-mixed-plan",
      createdAt: NOW.toISOString(),
      operationPolicy: "all-ready-candidates-atomic",
      packageInput: {
        noOpExcluded: {
          nestedScope: {
            candidateId: nestedActiveId,
            sourceSubmissionIds: ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"],
          },
        },
        searchResults: [
          { sourceType: "submission", sourceKey: closed.objective.sourceSubmissionIds[0], title: "PRIVATE LISTENER TITLE", objective: { sourceSubmissionIds: closed.objective.sourceSubmissionIds } },
          { sourceType: "submission", sourceKey: "88888888-8888-4888-8888-888888888888", title: "ACTIVE SHOW", objective: { sourceSubmissionIds: ["88888888-8888-4888-8888-888888888888"] } },
        ],
      },
      entries: [
        { entryId: closed.objective.sourceSubmissionIds[0], submissionIds: closed.objective.sourceSubmissionIds, title: "PRIVATE LISTENER TITLE", candidate: { id: closed.id }, action: "blocked" },
        { entryId: "88888888-8888-4888-8888-888888888888", submissionIds: ["88888888-8888-4888-8888-888888888888"], title: "ACTIVE SHOW", candidate: { id: activeId }, action: "new-listing" },
      ],
    };
    plan.approvalSha256 = hashValue(plan);
    const approval = {
      planId: plan.planId,
      planHash: plan.approvalSha256,
      actor: "test-maintainer",
      authorizedAt: NOW.toISOString(),
      reviewFacts: true,
      factualReviewer: "test-maintainer",
      reviewStamps: [{ candidateId: activeId, reviewedAt: NOW.toISOString(), inputRevision: 1 }],
    };
    fs.writeFileSync(planPath, JSON.stringify(plan));
    fs.writeFileSync(approvalPath, JSON.stringify(approval));

    const result = await context.retention.run({ now: NOW });
    assert.equal(result.importCopies.redactedCandidates, 0);
    assert.equal(result.importCopies.skippedCandidates, 1);
    assert.equal(context.importStore.getCandidate(closed.id).title, "PRIVATE LISTENER TITLE");
    assert.deepEqual(JSON.parse(fs.readFileSync(planPath, "utf8")), plan);
    assert.deepEqual(JSON.parse(fs.readFileSync(approvalPath, "utf8")), approval);
  } finally {
    cleanup(context);
  }
});

test("partial publisher artifact rewrites hold database redaction and resume on retry", async () => {
  const context = makeContext();
  const candidate = addClosedSubmissionCandidate(context, {
    id: "partial-artifact-candidate",
    submissionId: "99999999-9999-4999-8999-999999999999",
    daysClosed: 181,
  });
  const publisherRoot = path.join(context.runtimeRoot, "import-staging", "echo-publisher");
  const planPath = path.join(publisherRoot, "plans", "partial-plan.json");
  const receiptPath = path.join(publisherRoot, "receipts", "partial-plan", "attempt-1.json");
  fs.mkdirSync(path.dirname(planPath), { recursive: true });
  fs.mkdirSync(path.dirname(receiptPath), { recursive: true });
  const plan = {
    schemaVersion: 1,
    planId: "partial-plan",
    createdAt: NOW.toISOString(),
    operationPolicy: "all-ready-candidates-atomic",
    packageInput: { searchResults: [{ sourceKey: candidate.objective.sourceSubmissionIds[0], title: "PRIVATE LISTENER TITLE", objective: { sourceSubmissionIds: candidate.objective.sourceSubmissionIds } }] },
    entries: [{ entryId: candidate.objective.sourceSubmissionIds[0], submissionIds: candidate.objective.sourceSubmissionIds, title: "PRIVATE LISTENER TITLE", candidate: { id: candidate.id }, action: "blocked" }],
  };
  plan.approvalSha256 = hashValue(plan);
  const receipt = {
    receiptId: "partial-plan--attempt-1",
    candidates: [{ entryId: candidate.objective.sourceSubmissionIds[0], submissionIds: candidate.objective.sourceSubmissionIds, title: "PRIVATE LISTENER TITLE", candidateId: candidate.id, action: "blocked", status: "failed" }],
    error: "PRIVATE SUBMISSION DESCRIPTION",
  };
  fs.writeFileSync(planPath, JSON.stringify(plan));
  fs.writeFileSync(receiptPath, JSON.stringify(receipt));

  const originalRenameSync = fs.renameSync;
  let renameCalls = 0;
  let interrupted;
  fs.renameSync = function failSecondArtifactRename(...args) {
    renameCalls += 1;
    if (renameCalls === 2) {
      const error = new Error("injected publisher artifact rename failure");
      error.code = "EIO";
      throw error;
    }
    return originalRenameSync.apply(this, args);
  };
  try {
    interrupted = await context.retention.run({ now: NOW });
  } finally {
    fs.renameSync = originalRenameSync;
  }
  try {
    assert.equal(interrupted.importCopies.redactedCandidates, 0);
    assert.equal(interrupted.importCopies.skippedCandidates, 1);
    assert.ok(JSON.parse(fs.readFileSync(planPath, "utf8")).retentionRedactedAt);
    assert.ok(fs.readFileSync(receiptPath, "utf8").includes("PRIVATE SUBMISSION DESCRIPTION"));
    assert.equal(context.importStore.getCandidate(candidate.id).title, "PRIVATE LISTENER TITLE");

    const retried = await context.retention.run({ now: NOW });
    assert.equal(retried.importCopies.redactedCandidates, 1);
    assert.equal(context.importStore.getCandidate(candidate.id).title, "");
    assert.ok(!fs.readFileSync(planPath, "utf8").includes("PRIVATE LISTENER TITLE"));
    assert.ok(!fs.readFileSync(receiptPath, "utf8").includes("PRIVATE SUBMISSION DESCRIPTION"));
    assert.deepEqual(fs.readdirSync(path.dirname(receiptPath)).filter((name) => name.endsWith(".tmp")), []);
  } finally {
    cleanup(context);
  }
});

test("unstructured source IDs in publisher metadata fail retention closed", async () => {
  const context = makeContext();
  try {
    const submissionId = "66666666-6666-4666-8666-666666666666";
    const candidate = addClosedSubmissionCandidate(context, {
      id: "unstructured-source-id-candidate",
      submissionId,
      daysClosed: 181,
    });
    const planPath = path.join(context.runtimeRoot, "import-staging", "echo-publisher", "plans", "unstructured-id-plan.json");
    fs.mkdirSync(path.dirname(planPath), { recursive: true });
    const plan = {
      schemaVersion: 1,
      planId: "unstructured-id-plan",
      createdAt: NOW.toISOString(),
      operationPolicy: "all-ready-candidates-atomic",
      packageInput: {
        searchResults: [{
          sourceType: "submission",
          sourceKey: submissionId,
          objective: { sourceSubmissionIds: [submissionId] },
        }],
      },
      entries: [{
        entryId: submissionId,
        submissionIds: [submissionId],
        candidate: { id: candidate.id },
        action: "blocked",
      }],
      unstructuredRecoveryHint: `submission:${submissionId}`,
    };
    plan.approvalSha256 = hashValue(plan);
    const original = JSON.stringify(plan);
    fs.writeFileSync(planPath, original);

    const result = await context.retention.run({ now: NOW });
    assert.equal(result.importCopies.redactedCandidates, 0);
    assert.equal(result.importCopies.skippedReason, "runtime-inventory-incomplete");
    assert.equal(context.importStore.getCandidate(candidate.id).title, "PRIVATE LISTENER TITLE");
    assert.equal(fs.readFileSync(planPath, "utf8"), original);
  } finally {
    cleanup(context);
  }
});

test("import-copy retention is disabled unless explicitly enabled", async () => {
  const context = makeContext({ enabled: false });
  try {
    const candidate = addClosedSubmissionCandidate(context, { id: "disabled-candidate", submissionId: "disabled-id" });
    const result = await context.retention.run({ now: NOW });
    assert.equal(result.importCopies.skippedReason, "disabled");
    assert.equal(context.importStore.getCandidate(candidate.id).title, "PRIVATE LISTENER TITLE");
  } finally {
    cleanup(context);
  }
});

test("import-copy retention skips redaction when the publisher lock is unavailable", async () => {
  const context = makeContext({ withPublisherLock: null });
  try {
    const candidate = addClosedSubmissionCandidate(context, {
      id: "publisher-lock-unavailable",
      submissionId: "66666666-6666-4666-8666-666666666666",
    });

    const result = await context.retention.run({ now: NOW });
    assert.equal(result.importCopies.skippedReason, "publisher-lock-unavailable");
    assert.equal(result.importCopies.redactedCandidates, 0);
    assert.equal(context.importStore.getCandidate(candidate.id).title, "PRIVATE LISTENER TITLE");
  } finally {
    cleanup(context);
  }
});

test("import-copy inventory and redaction execute while holding the publisher lock", async () => {
  let lockHeld = false;
  let lockCalls = 0;
  const context = makeContext({
    withPublisherLock: async (callback) => {
      lockCalls += 1;
      lockHeld = true;
      try { return await callback(); } finally { lockHeld = false; }
    },
  });
  try {
    const candidate = addClosedSubmissionCandidate(context, {
      id: "publisher-lock-retention",
      submissionId: "77777777-7777-4777-8777-777777777777",
    });
    const redact = context.importStore.redactExpiredClosedSubmissionCopies;
    context.importStore.redactExpiredClosedSubmissionCopies = (options) => {
      assert.equal(lockHeld, true);
      return redact(options);
    };

    const result = await context.retention.run({ now: NOW });
    assert.equal(lockCalls, 1);
    assert.equal(result.importCopies.redactedCandidates, 1);
    assert.ok(context.importStore.getCandidate(candidate.id).submissionCopiesRedactedAt);
  } finally {
    cleanup(context);
  }
});

test("runtime artifact scan budget exhaustion blocks importer-copy redaction", async () => {
  const context = makeContext({
    runtimeArtifactScanner: (runtimeRoot, asOfMs, options) => scanRuntimeArtifacts(runtimeRoot, asOfMs, {
      ...options,
      maxWalkEntries: 1,
    }),
  });
  try {
    const candidate = addClosedSubmissionCandidate(context, {
      id: "scan-budget-protected-candidate",
      submissionId: "99999999-9999-4999-8999-999999999999",
    });
    const publisherRoot = path.join(context.runtimeRoot, "import-staging", "echo-publisher");
    fs.mkdirSync(path.join(publisherRoot, "plans"), { recursive: true });
    fs.mkdirSync(path.join(publisherRoot, "reviews"), { recursive: true });

    const result = await context.retention.run({ now: NOW });
    assert.equal(result.importCopies.redactedCandidates, 0);
    assert.equal(result.importCopies.skippedReason, "runtime-inventory-incomplete");
    assert.equal(context.importStore.getCandidate(candidate.id).title, "PRIVATE LISTENER TITLE");
  } finally {
    cleanup(context);
  }
});

test("closed_at starts on explicit closure, survives edits, and clears on reopen", () => {
  const context = makeContext();
  try {
    const creationTimeBefore = Date.now();
    const initiallyRejected = context.importStore.createCandidate({
      id: "closed-on-create",
      status: "rejected",
      closedAt: "2000-01-01T00:00:00.000Z",
      submissionCopiesRedactedAt: "2000-01-01T00:00:00.000Z",
    });
    assert.ok(Date.parse(initiallyRejected.closedAt) >= creationTimeBefore);
    assert.ok(Date.parse(initiallyRejected.closedAt) <= Date.now());
    assert.equal(initiallyRejected.submissionCopiesRedactedAt, null);

    const candidate = context.importStore.createCandidate({ id: "closure-lifecycle", status: "queued" });
    assert.equal(candidate.closedAt, null);
    const rejected = context.importStore.updateCandidate(candidate.id, { status: "rejected" });
    assert.ok(rejected.closedAt);
    const historicalClosedAt = "2020-01-01T00:00:00.000Z";
    context.db.prepare("UPDATE catalog_import_candidates SET closed_at=? WHERE id=?").run(historicalClosedAt, candidate.id);
    const closedAt = context.importStore.getCandidate(candidate.id).closedAt;
    assert.equal(context.importStore.updateCandidate(candidate.id, { reviewNotes: "closed note" }).closedAt, closedAt);
    assert.equal(context.importStore.updateCandidate(candidate.id, { status: "duplicate" }).closedAt, closedAt);
    assert.equal(context.importStore.updateCandidate(candidate.id, { status: "rejected" }).closedAt, closedAt);
    assert.equal(context.importStore.updateCandidate(candidate.id, { status: "queued" }).closedAt, null);
    const reopenedAt = Date.now();
    const reclosed = context.importStore.updateCandidate(candidate.id, { status: "duplicate" });
    assert.ok(Date.parse(reclosed.closedAt) >= reopenedAt);
    assert.ok(Date.parse(reclosed.closedAt) <= Date.now());
  } finally {
    cleanup(context);
  }
});

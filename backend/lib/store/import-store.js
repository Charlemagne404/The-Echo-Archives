const { createHash, randomUUID } = require("node:crypto");
const path = require("node:path");
const { gunzipSync, gzipSync } = require("node:zlib");
const { createSubmissionEventStore } = require("./submission-event-store");

const {
  IMPORT_OPEN_STATUSES,
  normalizeUrl,
  slugify,
  trimText,
} = require("../import/utils");

const MAX_RAW_SNAPSHOT_BYTES = 2 * 1024 * 1024;
const SOURCE_CACHE_RAW_RETENTION_DAYS = 90;
const IMPORT_SUBMISSION_COPY_RETENTION_DAYS = 90;
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;
const SUCCESS_SOURCE_STATUSES = new Set(["fetched", "success", "not-modified", "cache-hit"]);
const REDACTABLE_CLOSED_CANDIDATE_STATUSES = new Set(["duplicate", "rejected"]);
const ACTIVE_IMPORT_JOB_STATUSES = ["queued", "retry", "processing"];
const PRIVACY_SAFE_SUBMISSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const UUID_V4_ANY_CASE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string") {
    const error = new Error("Stored import data contains malformed JSON; the stored value was left unchanged.");
    error.code = "malformed_stored_json";
    throw error;
  }
  try {
    return JSON.parse(value);
  } catch (cause) {
    const error = new Error("Stored import data contains malformed JSON; the stored value was left unchanged.", { cause });
    error.code = "malformed_stored_json";
    throw error;
  }
}

function stableHash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function submissionProvenanceIsPrivacySafe(submission) {
  if (!submission) return true;
  if ([
    "contact_email",
    "creator_name",
    "notes",
    "review_notes",
    "reviewed_by",
    "source_ip",
    "user_agent",
  ].some((field) => String(submission[field] || "").trim() !== "")) return false;
  return ["payload_json", "provenance_json"].every((field) => {
    try {
      const value = JSON.parse(String(submission[field] || ""));
      return value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0;
    } catch (_error) {
      return false;
    }
  });
}

function packRawBody(value = "") {
  const original = Buffer.isBuffer(value) ? value : Buffer.from(String(value || ""));
  const truncated = original.length > MAX_RAW_SNAPSHOT_BYTES;
  const retained = truncated ? original.subarray(0, MAX_RAW_SNAPSHOT_BYTES) : original;
  return {
    byteSize: original.length,
    hash: stableHash(original),
    gzip: retained.length > 0 ? gzipSync(retained) : null,
    truncated,
  };
}

function unpackRawBody(value) {
  if (!value) {
    return "";
  }

  try {
    return gunzipSync(value).toString("utf8");
  } catch (_error) {
    return "";
  }
}

function normalizeIdentity(identityType = "", identityValue = "") {
  const type = trimText(identityType, 80).toLowerCase();
  let value = trimText(identityValue, 1000);
  if (!type || !value) {
    return null;
  }

  if (type.includes("url") || type === "rss") {
    value = normalizeUrl(value);
  } else {
    value = value.toLowerCase();
  }

  return value ? { type, value } : null;
}

function hydrateCandidate(row) {
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    status: row.status,
    mode: row.mode || "create",
    existingShowId: row.existing_show_id || "",
    scopeStatus: row.scope_status,
    hasDuplicateMatch: Boolean(row.has_duplicate_match),
    title: row.title,
    creatorName: row.creator_name,
    canonicalId: row.canonical_id,
    primarySourceType: row.primary_source_type,
    primarySourceKey: row.primary_source_key,
    primarySourceUrl: row.primary_source_url,
    seedQuery: row.seed_query,
    objective: json(row.objective_json, {}),
    aiSuggestions: json(row.ai_suggestions_json, {}),
    provenance: json(row.provenance_json, {}),
    dedupe: json(row.dedupe_json, {}),
    preparedRecord: json(row.prepared_record_json, {}),
    readiness: json(row.readiness_json, {}),
    conflicts: json(row.conflicts_json, []),
    sourceHealth: json(row.source_health_json, {}),
    lockedFields: json(row.locked_fields_json, []),
    coverStage: json(row.cover_stage_json, {}),
    pipelineVersion: row.pipeline_version || "2",
    inputRevision: Number(row.input_revision) || 1,
    lastRunId: row.last_run_id || "",
    lastError: row.last_error || "",
    reviewNotes: row.review_notes,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    factsReviewedBy: row.facts_reviewed_by || "",
    factsReviewedAt: row.facts_reviewed_at || null,
    factsReviewedRevision: row.facts_reviewed_revision === null ? null : Number(row.facts_reviewed_revision),
    draftedShowId: row.drafted_show_id,
    publishedShowId: row.published_show_id,
    duplicateOfShowId: row.duplicate_of_show_id,
    duplicateOfCandidateId: row.duplicate_of_candidate_id,
    discoverySourceId: row.discovery_source_id || "",
    discoveryRunId: row.discovery_run_id || "",
    closedAt: row.closed_at || null,
    submissionCopiesRedactedAt: row.submission_copies_redacted_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function hydrateSource(row, { includeRaw = false } = {}) {
  if (!row) {
    return null;
  }

  const value = {
    id: row.id,
    candidateId: row.candidate_id,
    sourceType: row.source_type,
    sourceKey: row.source_key,
    sourceUrl: row.source_url,
    fetchStatus: row.fetch_status,
    httpStatus: row.http_status,
    etag: row.etag || "",
    lastModified: row.last_modified || "",
    payloadHash: row.payload_hash || "",
    rawTruncated: Boolean(row.raw_truncated),
    rawCompacted: Boolean(row.raw_compacted),
    payload: json(row.payload_json, {}),
    normalized: json(row.normalized_json, {}),
    fetchedAt: row.fetched_at,
  };

  if (includeRaw) {
    value.rawBody = unpackRawBody(row.payload_gzip);
  }

  return value;
}

function hydrateEvidence(row) {
  return {
    id: row.id,
    candidateId: row.candidate_id,
    fieldName: row.field_name,
    value: json(row.value_json, null),
    normalizedValue: row.normalized_value,
    sourceSnapshotId: row.source_snapshot_id,
    sourceType: row.source_type,
    sourceUrl: row.source_url,
    confidence: Number(row.confidence) || 0,
    method: row.method,
    status: row.evidence_status,
    selected: Boolean(row.selected),
    sourceSubmissionId: row.source_submission_id || "",
    observedAt: row.observed_at,
  };
}

function hydrateJob(row) {
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    candidateId: row.candidate_id,
    runId: row.run_id || "",
    jobType: row.job_type,
    status: row.status,
    attemptCount: Number(row.attempt_count) || 0,
    maxAttempts: Number(row.max_attempts) || 4,
    nextAttemptAt: row.next_attempt_at,
    leaseOwner: row.lease_owner || "",
    leaseExpiresAt: row.lease_expires_at,
    inputRevision: Number(row.input_revision) || 1,
    payload: json(row.payload_json, {}),
    result: json(row.result_json, {}),
    error: row.error_text || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

function hydrateRun(row) {
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    runType: row.run_type,
    status: row.status,
    input: json(row.input_json, {}),
    summary: json(row.summary_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

function hydrateDiscoverySource(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    sourceType: row.source_type,
    query: row.query_text || "",
    config: json(row.config_json, {}),
    enabled: Boolean(row.enabled),
    intervalMinutes: Number(row.interval_minutes) || 1440,
    lastCheckedAt: row.last_checked_at,
    nextRunAt: row.next_run_at,
    lastStatus: row.last_status || "idle",
    lastError: row.last_error || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function hydrateDiscoveryRun(row) {
  if (!row) return null;
  return {
    id: row.id,
    sourceId: row.source_id,
    status: row.status,
    summary: json(row.summary_json, {}),
    error: row.error_text || "",
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

function hydrateDiscoveryItem(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    sourceId: row.source_id,
    sourceItemKey: row.source_item_key,
    candidateId: row.candidate_id || "",
    existingShowId: row.existing_show_id || "",
    disposition: row.disposition || "new",
    identity: json(row.identity_json, {}),
    result: json(row.result_json, {}),
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    lastRunId: row.last_run_id || "",
  };
}

function hydrateDiscoveryJob(row) {
  if (!row) return null;
  return {
    id: row.id,
    sourceId: row.source_id,
    runId: row.run_id,
    jobType: row.job_type,
    status: row.status,
    attemptCount: Number(row.attempt_count) || 0,
    maxAttempts: Number(row.max_attempts) || 4,
    nextAttemptAt: row.next_attempt_at,
    leaseOwner: row.lease_owner || "",
    leaseExpiresAt: row.lease_expires_at,
    payload: json(row.payload_json, {}),
    result: json(row.result_json, {}),
    error: row.error_text || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

function buildFtsQuery(value = "") {
  return trimText(value, 200)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)
    .map((part) => `"${part.replace(/"/g, "\"\"")}"*`)
    .join(" AND ");
}

const IMPORT_RETENTION_CACHE_OWNER_MIGRATION = "catalog-import-retention-cache-owner-index-2026-12-02";
const IMPORT_RETENTION_CURSOR_POLICY = "closed-submission-copies-v1";
const IMPORT_RETENTION_CACHE_KEY_SEPARATOR = "\u0000";
const MAX_IMPORT_RETENTION_ARTIFACT_GROUP_CANDIDATES = 100;
const MAX_IMPORT_RETENTION_PLAN_CANDIDATES = 250;
const MAX_IMPORT_RETENTION_ARTIFACT_GROUP_SUBMISSIONS = 500;

function collectRetentionStrings(root, maxVisited = 200_000) {
  const values = new Set();
  const pending = [{ value: root, depth: 0 }];
  let visited = 0;
  while (pending.length) {
    const { value, depth } = pending.pop();
    visited += 1;
    if (visited > maxVisited || depth > 20) return null;
    if (typeof value === "string") values.add(value);
    else if (Array.isArray(value)) value.forEach((item) => pending.push({ value: item, depth: depth + 1 }));
    else if (value && typeof value === "object") {
      Object.values(value).forEach((item) => pending.push({ value: item, depth: depth + 1 }));
    }
  }
  return values;
}

function deriveImportRetentionCacheOwners(candidate, evidenceRows = [], sourceRows = []) {
  let objective;
  try { objective = JSON.parse(String(candidate.objective_json || "{}")); } catch (_error) {
    throw new Error("malformed candidate objective");
  }
  if (!objective || typeof objective !== "object" || Array.isArray(objective)) {
    throw new Error("malformed candidate objective");
  }
  const owners = new Set();
  const searchValues = { title: new Set(), creatorName: new Set() };
  const addOwner = (sourceType, sourceKey) => {
    if (typeof sourceType === "string" && sourceType && typeof sourceKey === "string" && sourceKey) {
      owners.add(`${sourceType}${IMPORT_RETENTION_CACHE_KEY_SEPARATOR}${sourceKey}`);
    }
  };
  const addSearchValue = (fieldName, value) => {
    if ((fieldName === "title" || fieldName === "creatorName") && typeof value === "string" && value) {
      searchValues[fieldName].add(value);
    }
  };
  const objectiveStrings = collectRetentionStrings(objective);
  if (!objectiveStrings) throw new Error("candidate objective exceeds retention processing budget");
  objectiveStrings.add(String(candidate.primary_source_key || ""));
  objectiveStrings.add(String(candidate.primary_source_url || ""));
  for (const value of objectiveStrings) {
    const normalizedUrl = normalizeUrl(value);
    if (normalizedUrl) addOwner("rss", normalizedUrl);
  }
  const searchTitle = String(objective.title || candidate.title || candidate.seed_query || "");
  const searchCreator = String(objective.creatorName || candidate.creator_name || "");
  addSearchValue("title", searchTitle);
  addSearchValue("creatorName", searchCreator);
  if (searchTitle) addOwner("apple-search", slugify(`${searchTitle}-${searchCreator}`));
  if (candidate.primary_source_type === "rss") {
    const rssKey = normalizeUrl(candidate.primary_source_url);
    if (rssKey) addOwner("rss", rssKey);
  }

  for (const row of evidenceRows) {
    if (row.field_name === "title" || row.field_name === "creatorName") {
      let value;
      try { value = JSON.parse(String(row.value_json)); } catch (_error) {
        throw new Error("malformed evidence value");
      }
      const strings = collectRetentionStrings(value);
      if (!strings) throw new Error("evidence value exceeds retention processing budget");
      for (const item of strings) addSearchValue(row.field_name, item);
    }
    if (row.source_type === "submission" && row.field_name === "rssUrl") {
      let value;
      try { value = JSON.parse(String(row.value_json)); } catch (_error) {
        throw new Error("malformed evidence value");
      }
      for (const item of Array.isArray(value) ? value : [value]) {
        const normalizedUrl = normalizeUrl(typeof item === "string" ? item : "");
        if (normalizedUrl) addOwner("rss", normalizedUrl);
      }
    }
  }
  const creatorValues = searchValues.creatorName.size ? searchValues.creatorName : new Set([""]);
  for (const title of searchValues.title) {
    for (const creator of creatorValues) addOwner("apple-search", slugify(`${title}-${creator}`));
  }
  for (const source of sourceRows) addOwner(source.source_type, source.source_key);
  return owners;
}

function ensureImportRetentionCacheOwnerIndex(db) {
  if (db.prepare("SELECT 1 FROM app_migrations WHERE id=?").get(IMPORT_RETENTION_CACHE_OWNER_MIGRATION)) return;
  const insertOwner = db.prepare(`
    INSERT OR IGNORE INTO catalog_import_retention_cache_owners (candidate_id, source_type, source_key)
    VALUES (?, ?, ?)
  `);
  const insertUnsafe = db.prepare(`
    INSERT OR IGNORE INTO catalog_import_retention_unsafe_candidates (candidate_id, reason)
    VALUES (?, 'malformed-cache-owner-data')
  `);
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM app_migrations WHERE id=?").get(IMPORT_RETENTION_CACHE_OWNER_MIGRATION)) return;
    const candidates = db.prepare("SELECT * FROM catalog_import_candidates").all();
    const evidenceRows = db.prepare(`
      SELECT candidate_id, field_name, value_json, source_type FROM catalog_import_field_evidence ORDER BY id
    `).all();
    const sourceRows = db.prepare(`
      SELECT candidate_id, source_type, source_key FROM catalog_import_sources ORDER BY id
    `).all();
    const evidenceByCandidate = new Map();
    const sourcesByCandidate = new Map();
    for (const row of evidenceRows) {
      if (!evidenceByCandidate.has(row.candidate_id)) evidenceByCandidate.set(row.candidate_id, []);
      evidenceByCandidate.get(row.candidate_id).push(row);
    }
    for (const row of sourceRows) {
      if (!sourcesByCandidate.has(row.candidate_id)) sourcesByCandidate.set(row.candidate_id, []);
      sourcesByCandidate.get(row.candidate_id).push(row);
    }
    for (const candidate of candidates) {
      try {
        for (const owner of deriveImportRetentionCacheOwners(
          candidate,
          evidenceByCandidate.get(candidate.id) || [],
          sourcesByCandidate.get(candidate.id) || [],
        )) {
          const separator = owner.indexOf(IMPORT_RETENTION_CACHE_KEY_SEPARATOR);
          insertOwner.run(candidate.id, owner.slice(0, separator), owner.slice(separator + 1));
        }
      } catch (_error) {
        insertUnsafe.run(candidate.id);
      }
    }
    db.prepare("INSERT INTO app_migrations (id) VALUES (?)").run(IMPORT_RETENTION_CACHE_OWNER_MIGRATION);
  }).immediate();
}

function createImportStore({ db }) {
  ensureImportRetentionCacheOwnerIndex(db);
  const submissionEvents = createSubmissionEventStore({ db });
  const getCandidateRow = db.prepare("SELECT * FROM catalog_import_candidates WHERE id = ?");
  const getLatestPublishedCandidateForShowRow = db.prepare(`
    SELECT * FROM catalog_import_candidates
    WHERE published_show_id = ?
    ORDER BY datetime(updated_at) DESC, id DESC
    LIMIT 1
  `);
  const getCandidateSources = db.prepare(`
    SELECT * FROM catalog_import_sources
    WHERE candidate_id = ? AND raw_compacted = 0
    ORDER BY datetime(fetched_at) DESC, id DESC
  `);
  const getCandidateEvents = db.prepare(`
    SELECT * FROM catalog_import_events
    WHERE candidate_id = ?
    ORDER BY datetime(created_at) DESC, id DESC
  `);
  const getCandidateEvidence = db.prepare(`
    SELECT * FROM catalog_import_field_evidence
    WHERE candidate_id = ?
    ORDER BY field_name, selected DESC, confidence DESC, id DESC
  `);
  const getCandidateJobs = db.prepare(`
    SELECT * FROM catalog_import_jobs
    WHERE candidate_id = ?
    ORDER BY datetime(created_at) DESC, id DESC
  `);
  const getSubmissionHandoffRow = db.prepare(`
    SELECT id, status, import_candidate_id, import_handoff_started_at, import_resolved_show_id
    FROM show_submissions WHERE id = ?
  `);
  const listLinkedSubmissionsForCandidate = db.prepare(`
    SELECT id, status, priority, reviewed_by, reviewed_at, import_resolved_show_id
    FROM show_submissions WHERE import_candidate_id = ? ORDER BY submitted_at, id
  `);

  const deleteRetentionCacheOwners = db.prepare(`
    DELETE FROM catalog_import_retention_cache_owners WHERE candidate_id=?
  `);
  const insertRetentionCacheOwner = db.prepare(`
    INSERT OR IGNORE INTO catalog_import_retention_cache_owners (candidate_id, source_type, source_key)
    VALUES (?, ?, ?)
  `);
  const deleteRetentionCacheOwnerUnsafe = db.prepare(`
    DELETE FROM catalog_import_retention_unsafe_candidates
    WHERE candidate_id=? AND reason='malformed-cache-owner-data'
  `);
  const insertRetentionCacheOwnerUnsafe = db.prepare(`
    INSERT OR IGNORE INTO catalog_import_retention_unsafe_candidates (candidate_id, reason)
    VALUES (?, 'malformed-cache-owner-data')
  `);

  function refreshImportRetentionCacheOwners(candidateId) {
    deleteRetentionCacheOwners.run(candidateId);
    deleteRetentionCacheOwnerUnsafe.run(candidateId);
    const candidate = db.prepare("SELECT * FROM catalog_import_candidates WHERE id=?").get(candidateId);
    if (!candidate) return;
    try {
      const evidence = db.prepare(`
        SELECT candidate_id, field_name, value_json, source_type FROM catalog_import_field_evidence
        WHERE candidate_id=? ORDER BY id
      `).all(candidateId);
      const sources = db.prepare(`
        SELECT candidate_id, source_type, source_key FROM catalog_import_sources
        WHERE candidate_id=? ORDER BY id
      `).all(candidateId);
      for (const owner of deriveImportRetentionCacheOwners(candidate, evidence, sources)) {
        const separator = owner.indexOf(IMPORT_RETENTION_CACHE_KEY_SEPARATOR);
        insertRetentionCacheOwner.run(candidateId, owner.slice(0, separator), owner.slice(separator + 1));
      }
    } catch (_error) {
      insertRetentionCacheOwnerUnsafe.run(candidateId);
    }
  }

  function getSubmissionHandoff(submissionId) {
    const row = getSubmissionHandoffRow.get(trimText(submissionId, 80));
    return row ? {
      id: row.id,
      status: row.status,
      candidateId: row.import_candidate_id || "",
      startedAt: row.import_handoff_started_at || "",
      resolvedShowId: row.import_resolved_show_id || "",
    } : null;
  }

  function claimSubmissionHandoff(submissionId, { startedAt, staleBefore } = {}) {
    return db.prepare(`
      UPDATE show_submissions
      SET import_handoff_started_at = ?
      WHERE id = ? AND submission_type = 'show' AND status <> 'rejected'
        AND import_candidate_id = ''
        AND (import_handoff_started_at IS NULL OR datetime(import_handoff_started_at) <= datetime(?))
    `).run(startedAt, trimText(submissionId, 80), staleBefore).changes === 1;
  }

  function linkSubmissionToCandidate(submissionId, candidateId, { actor = "" } = {}) {
    if (!getCandidate(candidateId)) return false;
    const link = db.transaction(() => {
      const current = getSubmissionHandoff(submissionId);
      if (current?.candidateId === candidateId) return true;
      if (!current || current.candidateId) return false;
      const result = db.prepare(`
        UPDATE show_submissions
        SET import_candidate_id = ?, import_handoff_started_at = NULL
        WHERE id = ? AND submission_type = 'show' AND status <> 'rejected'
          AND import_candidate_id = ''
      `).run(candidateId, trimText(submissionId, 80));
      if (result.changes === 1) {
        submissionEvents.record({
          submissionId,
          eventType: "import-linked",
          actorKind: "maintainer-session",
          actorLabel: actor,
          candidateId,
        });
      }
      return result.changes === 1;
    });
    return link.immediate();
  }

  function releaseSubmissionHandoff(submissionId) {
    db.prepare(`
      UPDATE show_submissions SET import_handoff_started_at = NULL
      WHERE id = ? AND import_candidate_id = ''
    `).run(trimText(submissionId, 80));
  }

  function resolveSubmissionLinksForCandidate(candidateId, showId, actor = "", reviewedAt = new Date().toISOString()) {
    const resolve = db.transaction(() => {
      const linked = listLinkedSubmissionsForCandidate.all(candidateId);
      const update = db.prepare(`
        UPDATE show_submissions
        SET status = 'accepted', import_resolved_show_id = ?, import_handoff_started_at = NULL,
            reviewed_by = ?, reviewed_at = ?
        WHERE id = ? AND import_candidate_id = ? AND status <> 'rejected'
      `);
      return linked.flatMap((submission) => {
        const changed = update.run(
          showId,
          trimText(actor, 160) || "authenticated-maintainer",
          reviewedAt,
          submission.id,
          candidateId,
        ).changes === 1;
        if (!changed) return [];
        submissionEvents.record({
          submissionId: submission.id,
          eventType: "submission-resolved",
          actorKind: "maintainer-session",
          actorLabel: actor,
          previousStatus: submission.status,
          nextStatus: "accepted",
          previousPriority: submission.priority,
          nextPriority: submission.priority,
          candidateId,
          showId,
        });
        return [submission.id];
      });
    });
    return resolve.immediate();
  }

  function buildListFilters(filters = {}) {
    const clauses = [];
    const params = [];
    const status = trimText(filters.status, 80);
    const scopeStatus = trimText(filters.scopeStatus, 80);
    const sourceType = trimText(filters.sourceType, 80);
    const duplicateState = trimText(filters.duplicateState, 40);
    const q = trimText(filters.q, 200);
    const openStatuses = Array.isArray(filters.openStatuses) ? filters.openStatuses.filter(Boolean) : IMPORT_OPEN_STATUSES;

    if (status) {
      clauses.push("c.status = ?");
      params.push(status);
    } else if (filters.includeClosed !== true && openStatuses.length > 0) {
      clauses.push(`c.status IN (${openStatuses.map(() => "?").join(", ")})`);
      params.push(...openStatuses);
    }
    if (scopeStatus) {
      clauses.push("c.scope_status = ?");
      params.push(scopeStatus);
    }
    if (sourceType) {
      clauses.push("c.primary_source_type = ?");
      params.push(sourceType);
    }
    if (duplicateState === "duplicates") {
      clauses.push("(c.has_duplicate_match = 1 OR c.status = 'duplicate')");
    } else if (duplicateState === "clear") {
      clauses.push("c.has_duplicate_match = 0");
    }
    if (q) {
      clauses.push(`(
        c.id = ? OR c.rowid IN (
          SELECT rowid FROM catalog_import_candidates_fts
          WHERE catalog_import_candidates_fts MATCH ?
        )
      )`);
      params.push(q, buildFtsQuery(q));
    }

    return {
      whereSql: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
      params,
    };
  }

  function createCandidate(payload = {}) {
    const id = payload.id || randomUUID();
    const closedAt = REDACTABLE_CLOSED_CANDIDATE_STATUSES.has(payload.status) ? new Date().toISOString() : null;
    db.transaction(() => {
    db.prepare(`
      INSERT INTO catalog_import_candidates (
        id, status, mode, existing_show_id, scope_status, has_duplicate_match,
        title, creator_name, canonical_id, primary_source_type, primary_source_key,
        primary_source_url, seed_query, objective_json, ai_suggestions_json,
        provenance_json, dedupe_json, prepared_record_json, readiness_json,
        conflicts_json, source_health_json, locked_fields_json, cover_stage_json,
        pipeline_version, input_revision, last_run_id, last_error, review_notes,
        reviewed_by, reviewed_at, facts_reviewed_by, facts_reviewed_at,
        facts_reviewed_revision, drafted_show_id, published_show_id,
        duplicate_of_show_id, duplicate_of_candidate_id, discovery_source_id, discovery_run_id,
        closed_at, submission_copies_redacted_at
      ) VALUES (
        @id, @status, @mode, @existingShowId, @scopeStatus, @hasDuplicateMatch,
        @title, @creatorName, @canonicalId, @primarySourceType, @primarySourceKey,
        @primarySourceUrl, @seedQuery, @objectiveJson, @aiSuggestionsJson,
        @provenanceJson, @dedupeJson, @preparedRecordJson, @readinessJson,
        @conflictsJson, @sourceHealthJson, @lockedFieldsJson, @coverStageJson,
        @pipelineVersion, @inputRevision, @lastRunId, @lastError, @reviewNotes,
        @reviewedBy, @reviewedAt, @factsReviewedBy, @factsReviewedAt,
        @factsReviewedRevision, @draftedShowId, @publishedShowId,
        @duplicateOfShowId, @duplicateOfCandidateId, @discoverySourceId, @discoveryRunId,
        @closedAt, @submissionCopiesRedactedAt
      )
    `).run({
      id,
      status: payload.status || "queued",
      mode: payload.mode || "create",
      existingShowId: payload.existingShowId || "",
      scopeStatus: payload.scopeStatus || "in-scope",
      hasDuplicateMatch: payload.hasDuplicateMatch ? 1 : 0,
      title: payload.title || "",
      creatorName: payload.creatorName || "",
      canonicalId: payload.canonicalId || "",
      primarySourceType: payload.primarySourceType || "",
      primarySourceKey: payload.primarySourceKey || "",
      primarySourceUrl: payload.primarySourceUrl || "",
      seedQuery: payload.seedQuery || "",
      objectiveJson: JSON.stringify(payload.objective || {}),
      aiSuggestionsJson: JSON.stringify(payload.aiSuggestions || {}),
      provenanceJson: JSON.stringify(payload.provenance || {}),
      dedupeJson: JSON.stringify(payload.dedupe || {}),
      preparedRecordJson: JSON.stringify(payload.preparedRecord || {}),
      readinessJson: JSON.stringify(payload.readiness || {}),
      conflictsJson: JSON.stringify(payload.conflicts || []),
      sourceHealthJson: JSON.stringify(payload.sourceHealth || {}),
      lockedFieldsJson: JSON.stringify(payload.lockedFields || []),
      coverStageJson: JSON.stringify(payload.coverStage || {}),
      pipelineVersion: payload.pipelineVersion || "2",
      inputRevision: Number(payload.inputRevision) || 1,
      lastRunId: payload.lastRunId || "",
      lastError: payload.lastError || "",
      reviewNotes: payload.reviewNotes || "",
      reviewedBy: payload.reviewedBy || "",
      reviewedAt: payload.reviewedAt || null,
      factsReviewedBy: payload.factsReviewedBy || "",
      factsReviewedAt: payload.factsReviewedAt || null,
      factsReviewedRevision: payload.factsReviewedRevision ?? null,
      draftedShowId: payload.draftedShowId || "",
      publishedShowId: payload.publishedShowId || "",
      duplicateOfShowId: payload.duplicateOfShowId || "",
      duplicateOfCandidateId: payload.duplicateOfCandidateId || "",
      discoverySourceId: payload.discoverySourceId || "",
      discoveryRunId: payload.discoveryRunId || "",
      closedAt,
      submissionCopiesRedactedAt: null,
    });
    refreshImportRetentionCacheOwners(id);
    }).immediate();
    return getCandidate(id);
  }

  function getCandidate(id, options = {}) {
    const candidate = hydrateCandidate(getCandidateRow.get(id));
    if (!candidate) {
      return null;
    }

    return {
      ...candidate,
      sources: getCandidateSources.all(id).map((row) => hydrateSource(row, options)),
      fieldEvidence: getCandidateEvidence.all(id).map(hydrateEvidence),
      jobs: getCandidateJobs.all(id).map(hydrateJob),
      events: getCandidateEvents.all(id).map((row) => ({
        id: row.id,
        candidateId: row.candidate_id,
        eventType: row.event_type,
        actor: row.actor,
        payload: json(row.payload_json, {}),
        createdAt: row.created_at,
      })),
    };
  }

  function getLatestPublishedCandidateForShow(showId) {
    return hydrateCandidate(getLatestPublishedCandidateForShowRow.get(showId));
  }

  function listCandidates(filters = {}) {
    const page = Math.max(1, Number.parseInt(String(filters.page || "1"), 10) || 1);
    const pageSize = Math.min(200, Math.max(1, Number.parseInt(String(filters.pageSize || "20"), 10) || 20));
    const offset = (page - 1) * pageSize;
    const { whereSql, params } = buildListFilters(filters);
    const base = `FROM catalog_import_candidates c ${whereSql}`;
    const items = db.prepare(`
      SELECT c.* ${base}
      ORDER BY datetime(c.updated_at) DESC, c.id DESC
      LIMIT ? OFFSET ?
    `).all(...params, pageSize, offset).map(hydrateCandidate);
    const total = db.prepare(`SELECT COUNT(*) AS count ${base}`).get(...params)?.count || 0;

    function counts(column, expression = column) {
      return Object.fromEntries(db.prepare(`
        SELECT ${expression} AS key, COUNT(*) AS count ${base} GROUP BY key
      `).all(...params).map((row) => [row.key || "unknown", row.count]));
    }

    return {
      items,
      total,
      page,
      pageSize,
      counts: {
        status: counts("c.status"),
        scopeStatus: counts("c.scope_status"),
        sourceType: counts("c.primary_source_type"),
        duplicateState: counts("c.has_duplicate_match", "CASE WHEN c.has_duplicate_match = 1 OR c.status = 'duplicate' THEN 'duplicates' ELSE 'clear' END"),
      },
    };
  }

  function listCandidateIdsByStatuses(statuses = []) {
    const normalizedStatuses = [...new Set((Array.isArray(statuses) ? statuses : [])
      .map((status) => trimText(status, 80))
      .filter(Boolean))];
    if (normalizedStatuses.length === 0) {
      return [];
    }

    return db.prepare(`
      SELECT id FROM catalog_import_candidates
      WHERE status IN (${normalizedStatuses.map(() => "?").join(", ")})
      ORDER BY datetime(updated_at) DESC, id DESC
    `).all(...normalizedStatuses).map((row) => row.id);
  }

  function pruneSourceHistory(candidateId) {
    const rows = getCandidateSources.all(candidateId);
    const groups = new Map();
    rows.forEach((row) => {
      const key = `${row.source_type}\u0000${row.source_key}\u0000${row.source_url}`;
      const group = groups.get(key) || { success: [], failure: [] };
      (SUCCESS_SOURCE_STATUSES.has(row.fetch_status) ? group.success : group.failure).push(row.id);
      groups.set(key, group);
    });
    const remove = [];
    groups.forEach((group) => {
      remove.push(...group.success.slice(2), ...group.failure.slice(1));
    });
    const compactStatement = db.prepare(`
      UPDATE catalog_import_sources
      SET payload_gzip = NULL, payload_json = '{"compacted":true}', raw_compacted = 1
      WHERE id = ?
    `);
    remove.forEach((id) => compactStatement.run(id));
  }

  const appendCandidateSources = db.transaction((candidateId, sources = []) => {
    const insert = db.prepare(`
      INSERT INTO catalog_import_sources (
        candidate_id, source_type, source_key, source_url, fetch_status,
        http_status, etag, last_modified, payload_hash, payload_gzip,
        raw_truncated, payload_json, normalized_json, fetched_at
      ) VALUES (
        @candidateId, @sourceType, @sourceKey, @sourceUrl, @fetchStatus,
        @httpStatus, @etag, @lastModified, @payloadHash, @payloadGzip,
        @rawTruncated, @payloadJson, @normalizedJson, @fetchedAt
      )
    `);
    const inserted = [];
    (Array.isArray(sources) ? sources : []).forEach((source) => {
      const rawBody = source.rawBody ?? source.raw?.text ?? source.raw?.body ?? "";
      const packed = packRawBody(rawBody);
      const info = insert.run({
        candidateId,
        sourceType: source.sourceType || "",
        sourceKey: source.sourceKey || "",
        sourceUrl: source.sourceUrl || "",
        fetchStatus: source.fetchStatus || "fetched",
        httpStatus: source.httpStatus ?? source.raw?.httpStatus ?? null,
        etag: source.etag || source.raw?.etag || "",
        lastModified: source.lastModified || source.raw?.lastModified || "",
        payloadHash: source.payloadHash || packed.hash,
        payloadGzip: packed.gzip,
        rawTruncated: source.rawTruncated || packed.truncated ? 1 : 0,
        payloadJson: JSON.stringify(source.payload || source.rawMetadata || {
          contentType: source.raw?.contentType || "",
          byteSize: packed.byteSize,
        }),
        normalizedJson: JSON.stringify(source.normalized || {}),
        fetchedAt: source.fetchedAt || new Date().toISOString(),
      });
      inserted.push({ ...source, snapshotId: Number(info.lastInsertRowid) });
    });
    pruneSourceHistory(candidateId);
    refreshImportRetentionCacheOwners(candidateId);
    return inserted;
  });

  const appendFieldEvidence = db.transaction((candidateId, evidence = []) => {
    const insert = db.prepare(`
      INSERT INTO catalog_import_field_evidence (
        candidate_id, field_name, value_json, normalized_value,
        source_snapshot_id, source_type, source_url, confidence, method,
        evidence_status, selected, source_submission_id, observed_at
      ) VALUES (
        @candidateId, @fieldName, @valueJson, @normalizedValue,
        @sourceSnapshotId, @sourceType, @sourceUrl, @confidence, @method,
        @evidenceStatus, @selected, @sourceSubmissionId, @observedAt
      )
    `);
    (Array.isArray(evidence) ? evidence : []).forEach((item) => {
      insert.run({
        candidateId,
        fieldName: trimText(item.fieldName, 200),
        valueJson: JSON.stringify(item.value ?? null),
        normalizedValue: trimText(item.normalizedValue ?? (typeof item.value === "string" ? item.value : JSON.stringify(item.value ?? null)), 2000),
        sourceSnapshotId: item.sourceSnapshotId || null,
        sourceType: item.sourceType || "",
        sourceUrl: item.sourceUrl || "",
        confidence: Math.max(0, Math.min(1, Number(item.confidence) || 0)),
        method: item.method || "direct",
        evidenceStatus: item.status || "candidate",
        selected: item.selected ? 1 : 0,
        sourceSubmissionId: trimText(item.sourceSubmissionId, 80),
        observedAt: item.observedAt || new Date().toISOString(),
      });
    });
    refreshImportRetentionCacheOwners(candidateId);
  });

  function selectEvidence(candidateId, fieldName, evidenceId, actor = "") {
    return db.transaction(() => {
      const selected = db.prepare(`
        UPDATE catalog_import_field_evidence
        SET selected = 1, confidence = 1, method = 'reviewer-selected', evidence_status = 'selected'
        WHERE id = ? AND candidate_id = ? AND field_name = ?
      `).run(evidenceId, candidateId, fieldName);
      if (selected.changes === 0) {
        return null;
      }
      db.prepare(`
        UPDATE catalog_import_field_evidence
        SET selected = 0
        WHERE candidate_id = ? AND field_name = ? AND id <> ?
      `).run(candidateId, fieldName, evidenceId);
      const locks = new Set(hydrateCandidate(getCandidateRow.get(candidateId))?.lockedFields || []);
      locks.add(fieldName);
      updateCandidate(candidateId, { lockedFields: [...locks] });
      recordEvent(candidateId, "field-evidence-selected", actor, { fieldName, evidenceId });
      return getCandidate(candidateId);
    })();
  }

  function updateCandidate(id, updates = {}) {
    const current = hydrateCandidate(getCandidateRow.get(id));
    if (!current) {
      return null;
    }
    const next = { ...current, ...updates };
    let closedAt = current.closedAt || null;
    if (Object.hasOwn(updates, "status") && updates.status !== current.status) {
      const wasClosed = REDACTABLE_CLOSED_CANDIDATE_STATUSES.has(current.status);
      const remainsClosed = REDACTABLE_CLOSED_CANDIDATE_STATUSES.has(next.status);
      closedAt = remainsClosed
        ? (wasClosed ? current.closedAt || null : new Date().toISOString())
        : null;
    }
    const refreshCacheOwners = [
      "title", "creatorName", "primarySourceType", "primarySourceKey", "primarySourceUrl", "seedQuery", "objective",
    ].some((key) => Object.hasOwn(updates, key));
    return db.transaction(() => {
    db.prepare(`
      UPDATE catalog_import_candidates SET
        status=@status, mode=@mode, existing_show_id=@existingShowId,
        scope_status=@scopeStatus, has_duplicate_match=@hasDuplicateMatch,
        title=@title, creator_name=@creatorName, canonical_id=@canonicalId,
        primary_source_type=@primarySourceType, primary_source_key=@primarySourceKey,
        primary_source_url=@primarySourceUrl, seed_query=@seedQuery,
        objective_json=@objectiveJson, ai_suggestions_json=@aiSuggestionsJson,
        provenance_json=@provenanceJson, dedupe_json=@dedupeJson,
        prepared_record_json=@preparedRecordJson, readiness_json=@readinessJson,
        conflicts_json=@conflictsJson, source_health_json=@sourceHealthJson,
        locked_fields_json=@lockedFieldsJson, cover_stage_json=@coverStageJson,
        pipeline_version=@pipelineVersion, input_revision=@inputRevision,
        last_run_id=@lastRunId, last_error=@lastError,
        review_notes=@reviewNotes, reviewed_by=@reviewedBy, reviewed_at=@reviewedAt,
        facts_reviewed_by=@factsReviewedBy, facts_reviewed_at=@factsReviewedAt,
        facts_reviewed_revision=@factsReviewedRevision,
        drafted_show_id=@draftedShowId, published_show_id=@publishedShowId,
        duplicate_of_show_id=@duplicateOfShowId,
        duplicate_of_candidate_id=@duplicateOfCandidateId,
        discovery_source_id=@discoverySourceId,
        discovery_run_id=@discoveryRunId,
        closed_at=@closedAt,
        updated_at=CURRENT_TIMESTAMP
      WHERE id=@id
    `).run({
      id,
      status: next.status,
      mode: next.mode || "create",
      existingShowId: next.existingShowId || "",
      scopeStatus: next.scopeStatus,
      hasDuplicateMatch: next.hasDuplicateMatch ? 1 : 0,
      title: next.title || "",
      creatorName: next.creatorName || "",
      canonicalId: next.canonicalId || "",
      primarySourceType: next.primarySourceType || "",
      primarySourceKey: next.primarySourceKey || "",
      primarySourceUrl: next.primarySourceUrl || "",
      seedQuery: next.seedQuery || "",
      objectiveJson: JSON.stringify(next.objective || {}),
      aiSuggestionsJson: JSON.stringify(next.aiSuggestions || {}),
      provenanceJson: JSON.stringify(next.provenance || {}),
      dedupeJson: JSON.stringify(next.dedupe || {}),
      preparedRecordJson: JSON.stringify(next.preparedRecord || {}),
      readinessJson: JSON.stringify(next.readiness || {}),
      conflictsJson: JSON.stringify(next.conflicts || []),
      sourceHealthJson: JSON.stringify(next.sourceHealth || {}),
      lockedFieldsJson: JSON.stringify(next.lockedFields || []),
      coverStageJson: JSON.stringify(next.coverStage || {}),
      pipelineVersion: next.pipelineVersion || "2",
      inputRevision: Number(next.inputRevision) || 1,
      lastRunId: next.lastRunId || "",
      lastError: next.lastError || "",
      reviewNotes: next.reviewNotes || "",
      reviewedBy: next.reviewedBy || "",
      reviewedAt: next.reviewedAt || null,
      factsReviewedBy: next.factsReviewedBy || "",
      factsReviewedAt: next.factsReviewedAt || null,
      factsReviewedRevision: next.factsReviewedRevision ?? null,
      draftedShowId: next.draftedShowId || "",
      publishedShowId: next.publishedShowId || "",
      duplicateOfShowId: next.duplicateOfShowId || "",
      duplicateOfCandidateId: next.duplicateOfCandidateId || "",
      discoverySourceId: next.discoverySourceId || "",
      discoveryRunId: next.discoveryRunId || "",
      closedAt,
    });
    if (refreshCacheOwners) refreshImportRetentionCacheOwners(id);
    return getCandidate(id);
    })();
  }

  function recordEvent(candidateId, eventType, actor = "", payload = {}) {
    db.prepare(`
      INSERT INTO catalog_import_events (id, candidate_id, event_type, actor, payload_json)
      VALUES (?, ?, ?, ?, ?)
    `).run(randomUUID(), candidateId, eventType, actor || "", JSON.stringify(payload || {}));
  }

  function claimIdentity(identityType, identityValue, mapping = {}) {
    const identity = normalizeIdentity(identityType, identityValue);
    if (!identity) {
      return null;
    }
    const existing = db.prepare(`
      SELECT * FROM catalog_import_identities WHERE identity_type = ? AND identity_value = ?
    `).get(identity.type, identity.value);
    if (existing) {
      const candidateId = existing.candidate_id || mapping.candidateId || null;
      const existingShowId = existing.existing_show_id || mapping.existingShowId || "";
      if (candidateId !== existing.candidate_id || existingShowId !== existing.existing_show_id) {
        db.prepare(`
          UPDATE catalog_import_identities
          SET candidate_id = ?, existing_show_id = ?, updated_at = CURRENT_TIMESTAMP
          WHERE identity_type = ? AND identity_value = ?
        `).run(candidateId, existingShowId, identity.type, identity.value);
      }
      return {
        identityType: existing.identity_type,
        identityValue: existing.identity_value,
        candidateId: candidateId || "",
        existingShowId,
        collision: Boolean(
          mapping.candidateId && candidateId && mapping.candidateId !== candidateId &&
          (!mapping.existingShowId || !existingShowId || mapping.existingShowId !== existingShowId),
        ),
      };
    }
    db.prepare(`
      INSERT INTO catalog_import_identities (identity_type, identity_value, candidate_id, existing_show_id)
      VALUES (?, ?, ?, ?)
    `).run(identity.type, identity.value, mapping.candidateId || null, mapping.existingShowId || "");
    return { identityType: identity.type, identityValue: identity.value, ...mapping, collision: false };
  }

  function findIdentity(identityType, identityValue) {
    const identity = normalizeIdentity(identityType, identityValue);
    if (!identity) {
      return null;
    }
    const row = db.prepare(`
      SELECT * FROM catalog_import_identities WHERE identity_type = ? AND identity_value = ?
    `).get(identity.type, identity.value);
    return row ? {
      identityType: row.identity_type,
      identityValue: row.identity_value,
      candidateId: row.candidate_id || "",
      existingShowId: row.existing_show_id || "",
    } : null;
  }

  function listIdentities(candidateId) {
    return db.prepare(`
      SELECT * FROM catalog_import_identities WHERE candidate_id = ? ORDER BY identity_type, identity_value
    `).all(candidateId).map((row) => ({
      identityType: row.identity_type,
      identityValue: row.identity_value,
      candidateId: row.candidate_id || "",
      existingShowId: row.existing_show_id || "",
    }));
  }

  function bindIdentitiesToShow(candidateId, showId) {
    db.prepare(`
      UPDATE catalog_import_identities
      SET existing_show_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE candidate_id = ?
    `).run(showId, candidateId);
  }

  function createRun({ runType, status = "queued", input = {}, summary = {} }) {
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO catalog_import_runs (
        id, run_type, status, input_json, summary_json, updated_at, started_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, runType, status, JSON.stringify(input || {}), JSON.stringify(summary || {}), now, status === "processing" ? now : null, status === "completed" ? now : null);
    return getRun(id);
  }

  function getRun(id) {
    const run = hydrateRun(db.prepare("SELECT * FROM catalog_import_runs WHERE id = ?").get(id));
    if (!run) {
      return null;
    }
    const jobs = db.prepare("SELECT * FROM catalog_import_jobs WHERE run_id = ? ORDER BY created_at, id").all(id).map(hydrateJob);
    return {
      ...run,
      jobs,
      progress: {
        total: jobs.length,
        queued: jobs.filter((job) => ["queued", "retry"].includes(job.status)).length,
        processing: jobs.filter((job) => job.status === "processing").length,
        completed: jobs.filter((job) => job.status === "completed").length,
        failed: jobs.filter((job) => job.status === "failed").length,
      },
    };
  }

  function updateRun(id, updates = {}) {
    const current = getRun(id);
    if (!current) {
      return null;
    }
    const status = updates.status || current.status;
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE catalog_import_runs SET
        status = ?, summary_json = ?, updated_at = ?,
        started_at = COALESCE(started_at, ?),
        completed_at = ?
      WHERE id = ?
    `).run(
      status,
      JSON.stringify(updates.summary ?? current.summary ?? {}),
      now,
      status === "processing" ? now : null,
      ["completed", "failed"].includes(status) ? now : null,
      id,
    );
    return getRun(id);
  }

  function refreshImportRunState(runId) {
    if (!runId) return null;
    const run = getRun(runId);
    if (!run) return null;
    const done = run.progress.completed + run.progress.failed;
    const status = run.progress.total === 0
      ? "completed"
      : done === run.progress.total
        ? run.progress.failed > 0 ? "failed" : "completed"
        : run.progress.processing > 0 || done > 0 ? "processing" : "queued";
    return updateRun(runId, {
      status,
      summary: { ...run.summary, ...run.progress, candidateIds: run.jobs.map((job) => job.candidateId) },
    });
  }

  function enqueueJob({ candidateId, runId = "", jobType = "prepare", inputRevision = 1, payload = {}, maxAttempts = 4 }) {
    const id = randomUUID();
    db.prepare(`
      INSERT INTO catalog_import_jobs (
        id, candidate_id, run_id, job_type, status, max_attempts,
        input_revision, payload_json, updated_at
      ) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(candidate_id, job_type, input_revision) DO UPDATE SET
        run_id = excluded.run_id,
        status = CASE WHEN catalog_import_jobs.status = 'processing' THEN 'processing' ELSE 'queued' END,
        attempt_count = CASE WHEN catalog_import_jobs.status = 'processing' THEN catalog_import_jobs.attempt_count ELSE 0 END,
        payload_json = excluded.payload_json,
        error_text = '', next_attempt_at = NULL, completed_at = NULL,
        updated_at = CURRENT_TIMESTAMP
    `).run(id, candidateId, runId || null, jobType, maxAttempts, inputRevision, JSON.stringify(payload || {}));
    return hydrateJob(db.prepare(`
      SELECT * FROM catalog_import_jobs WHERE candidate_id = ? AND job_type = ? AND input_revision = ?
    `).get(candidateId, jobType, inputRevision));
  }

  function withJobLease(id, leaseOwner, callback, expected = {}) {
    if (typeof callback !== "function") throw new TypeError("A leased write callback is required.");
    return db.transaction(() => {
      const current = db.prepare(`
        SELECT jobs.run_id, jobs.input_revision, candidates.input_revision AS candidate_revision,
          candidates.last_run_id AS candidate_run_id
        FROM catalog_import_jobs AS jobs
        JOIN catalog_import_candidates AS candidates ON candidates.id = jobs.candidate_id
        WHERE jobs.id = ? AND jobs.status = 'processing' AND jobs.lease_owner = ?
      `).get(id, String(leaseOwner || ""));
      const expectedRunId = expected.runId === undefined ? current?.run_id || "" : String(expected.runId || "");
      const expectedRevision = expected.inputRevision === undefined ? Number(current?.input_revision) : Number(expected.inputRevision);
      if (!current
        || String(current.run_id || "") !== expectedRunId
        || Number(current.input_revision) !== expectedRevision
        || Number(current.candidate_revision) !== Number(current.input_revision)
        || String(current.candidate_run_id || "") !== String(current.run_id || "")) {
        const error = new Error("Import job lease is no longer current.");
        error.code = "STALE_IMPORT_JOB_LEASE";
        throw error;
      }
      return callback();
    }).immediate();
  }

  const claimNextJob = db.transaction(({ workerId, leaseMs = 120_000, jobType = "" }) => {
    const typeClause = jobType ? "AND job_type = ?" : "";
    const params = jobType ? [jobType] : [];
    const exhaustedExpired = db.prepare(`
      SELECT * FROM catalog_import_jobs
      WHERE status = 'processing' AND lease_expires_at IS NOT NULL
        AND datetime(lease_expires_at) <= datetime('now') AND attempt_count >= max_attempts
        ${typeClause}
      ORDER BY datetime(lease_expires_at), id
    `).all(...params);
    const terminalized = [];
    const now = new Date().toISOString();
    for (const expired of exhaustedExpired) {
      const errorText = "Worker lease expired after maximum attempts.";
      const result = db.prepare(`
        UPDATE catalog_import_jobs SET status='failed', error_text=?, next_attempt_at=NULL,
          lease_owner='', lease_expires_at=NULL, completed_at=?, updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND status='processing' AND lease_expires_at IS NOT NULL
          AND datetime(lease_expires_at) <= datetime('now') AND attempt_count >= max_attempts
      `).run(errorText, now, expired.id);
      if (!result.changes) continue;
      const candidateResult = db.prepare(`
        UPDATE catalog_import_candidates SET status='failed', last_error=?, updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND status='processing' AND last_run_id=COALESCE(?, '') AND input_revision=?
          AND NOT EXISTS (
            SELECT 1 FROM catalog_import_jobs active
            WHERE active.candidate_id=catalog_import_candidates.id
              AND active.status IN ('queued', 'retry', 'processing')
          )
      `).run(errorText, expired.candidate_id, expired.run_id, expired.input_revision);
      if (candidateResult.changes) {
        db.prepare(`
          INSERT INTO catalog_import_events (id, candidate_id, event_type, actor, payload_json)
          VALUES (?, ?, 'prepare-failed', 'worker-recovery', ?)
        `).run(randomUUID(), expired.candidate_id, JSON.stringify({ error: errorText, runId: expired.run_id || "" }));
      }
      refreshImportRunState(expired.run_id || "");
      terminalized.push({ id: expired.id, runId: expired.run_id || "", candidateId: expired.candidate_id });
    }
    const row = db.prepare(`
      SELECT * FROM catalog_import_jobs
      WHERE (
        (status IN ('queued', 'retry') AND attempt_count < max_attempts
          AND (next_attempt_at IS NULL OR datetime(next_attempt_at) <= datetime('now')))
        OR (status = 'processing' AND attempt_count < max_attempts
          AND lease_expires_at IS NOT NULL AND datetime(lease_expires_at) <= datetime('now'))
      )
      ${typeClause}
      ORDER BY datetime(COALESCE(next_attempt_at, created_at)), id
      LIMIT 1
    `).get(...params);
    if (!row) return { job: null, terminalized };
    const claimedAt = new Date();
    const leaseExpiresAt = new Date(claimedAt.getTime() + leaseMs).toISOString();
    const claimToken = `${String(workerId || "worker")}:${randomUUID()}`;
    db.prepare(`
      UPDATE catalog_import_jobs SET
        status='processing', attempt_count=attempt_count + 1,
        lease_owner=?, lease_expires_at=?, started_at=COALESCE(started_at, ?),
        updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND status=? AND attempt_count=?
    `).run(claimToken, leaseExpiresAt, claimedAt.toISOString(), row.id, row.status, row.attempt_count);
    const job = hydrateJob(db.prepare("SELECT * FROM catalog_import_jobs WHERE id = ?").get(row.id));
    return { job, terminalized };
  });

  function completeJob(id, leaseOwner, result = {}) {
    return db.transaction(() => {
      const current = hydrateJob(db.prepare(`
        SELECT * FROM catalog_import_jobs WHERE id=? AND status='processing' AND lease_owner=?
      `).get(id, String(leaseOwner || "")));
      if (!current) return null;
      const updated = db.prepare(`
        UPDATE catalog_import_jobs SET status='completed', result_json=?, error_text='',
          lease_owner='', lease_expires_at=NULL, completed_at=?, updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND status='processing' AND lease_owner=?
      `).run(JSON.stringify(result || {}), new Date().toISOString(), id, String(leaseOwner || ""));
      if (!updated.changes) return null;
      refreshImportRunState(current.runId);
      return hydrateJob(db.prepare("SELECT * FROM catalog_import_jobs WHERE id = ?").get(id));
    }).immediate();
  }

  function failJob(id, leaseOwner, error, { retryable = true, retryAfterMs = 0 } = {}) {
    return db.transaction(() => {
      const current = hydrateJob(db.prepare(`
        SELECT * FROM catalog_import_jobs WHERE id = ? AND status='processing' AND lease_owner = ?
      `).get(id, String(leaseOwner || "")));
      if (!current) return null;
      const exhausted = !retryable || current.attemptCount >= current.maxAttempts;
      const delays = [30_000, 120_000, 600_000, 600_000];
      const delay = Math.max(retryAfterMs, delays[Math.max(0, current.attemptCount - 1)] || 600_000);
      const nextAttemptAt = exhausted ? null : new Date(Date.now() + delay + Math.floor(Math.random() * 1_000)).toISOString();
      const errorText = trimText(error?.message || error, 4000);
      const updated = db.prepare(`
        UPDATE catalog_import_jobs SET status=?, error_text=?, next_attempt_at=?,
          lease_owner='', lease_expires_at=NULL, completed_at=?, updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND status='processing' AND lease_owner=?
      `).run(exhausted ? "failed" : "retry", errorText, nextAttemptAt, exhausted ? new Date().toISOString() : null, id, String(leaseOwner || ""));
      if (!updated.changes) return null;
      const candidateResult = db.prepare(`
        UPDATE catalog_import_candidates SET status=?, last_error=?, updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND status='processing' AND last_run_id=COALESCE(?, '') AND input_revision=?
      `).run(exhausted ? "failed" : "queued", errorText, current.candidateId, current.runId, current.inputRevision);
      if (candidateResult.changes) {
        db.prepare(`
          INSERT INTO catalog_import_events (id, candidate_id, event_type, actor, payload_json)
          VALUES (?, ?, ?, 'worker', ?)
        `).run(
          randomUUID(), current.candidateId, exhausted ? "prepare-failed" : "prepare-retry-scheduled",
          JSON.stringify({ error: errorText, nextAttemptAt }),
        );
      }
      refreshImportRunState(current.runId);
      return hydrateJob(db.prepare("SELECT * FROM catalog_import_jobs WHERE id = ?").get(id));
    }).immediate();
  }

  function cancelActiveJobsForCandidate(candidateId, reason = "Preparation cancelled because the candidate was closed by a maintainer.") {
    return db.transaction(() => {
      const activeJobs = db.prepare(`
        SELECT id, run_id FROM catalog_import_jobs
        WHERE candidate_id = ? AND status IN ('queued', 'retry', 'processing')
      `).all(String(candidateId || ""));
      if (activeJobs.length === 0) return [];

      const completedAt = new Date().toISOString();
      const cancel = db.prepare(`
        UPDATE catalog_import_jobs SET status='failed', error_text=?, next_attempt_at=NULL,
          lease_owner='', lease_expires_at=NULL, completed_at=?, updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND status IN ('queued', 'retry', 'processing')
      `);
      const cancelled = activeJobs.filter((job) => cancel.run(String(reason || "Candidate closed by maintainer."), completedAt, job.id).changes > 0);
      [...new Set(cancelled.map((job) => job.run_id || "").filter(Boolean))].forEach(refreshImportRunState);
      return cancelled.map((job) => ({ id: job.id, runId: job.run_id || "" }));
    }).immediate();
  }

  function putSourceCache(entry = {}) {
    const packed = packRawBody(entry.rawBody || "");
    const fetchedAt = entry.fetchedAt || new Date().toISOString();
    const fetchedAtMs = Date.parse(fetchedAt);
    const expiresAt = entry.expiresAt || (Number.isFinite(fetchedAtMs)
      ? new Date(fetchedAtMs + SOURCE_CACHE_RAW_RETENTION_DAYS * MILLISECONDS_PER_DAY).toISOString()
      : null);
    db.prepare(`
      INSERT INTO catalog_import_source_cache (
        source_type, source_key, source_url, fetch_status, http_status,
        etag, last_modified, payload_gzip, payload_hash, raw_truncated,
        normalized_json, error_text, fetched_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_type, source_key) DO UPDATE SET
        source_url=excluded.source_url, fetch_status=excluded.fetch_status,
        http_status=excluded.http_status, etag=excluded.etag,
        last_modified=excluded.last_modified, payload_gzip=excluded.payload_gzip,
        payload_hash=excluded.payload_hash, raw_truncated=excluded.raw_truncated,
        normalized_json=excluded.normalized_json, error_text=excluded.error_text,
        fetched_at=excluded.fetched_at, expires_at=excluded.expires_at
    `).run(
      entry.sourceType || "", entry.sourceKey || "", entry.sourceUrl || "",
      entry.fetchStatus || "fetched", entry.httpStatus ?? null, entry.etag || "",
      entry.lastModified || "", packed.gzip, entry.payloadHash || packed.hash,
      entry.rawTruncated || packed.truncated ? 1 : 0,
      JSON.stringify(entry.normalized || {}), entry.error || "",
      fetchedAt, expiresAt,
    );
    return getSourceCache(entry.sourceType, entry.sourceKey);
  }

  function compactExpiredSourceCache({ now = new Date(), retentionDays = SOURCE_CACHE_RAW_RETENTION_DAYS } = {}) {
    const nowDate = now instanceof Date ? now : new Date(now);
    if (!Number.isFinite(nowDate.getTime())) throw new TypeError("Source-cache compaction requires a valid clock value.");
    const configuredDays = Number(retentionDays);
    const days = Number.isFinite(configuredDays) ? Math.max(0, Math.floor(configuredDays)) : SOURCE_CACHE_RAW_RETENTION_DAYS;
    const nowIso = nowDate.toISOString();
    const legacyCutoff = new Date(nowDate.getTime() - days * MILLISECONDS_PER_DAY).toISOString();
    return db.prepare(`
      UPDATE catalog_import_source_cache
      SET payload_gzip=NULL, etag='', last_modified=''
      WHERE payload_gzip IS NOT NULL AND (
        (expires_at IS NOT NULL AND datetime(expires_at) <= datetime(?))
        OR (expires_at IS NULL AND datetime(fetched_at) <= datetime(?))
      )
    `).run(nowIso, legacyCutoff).changes;
  }

  function isCoverStageReferenced(stagedPath) {
    const expectedPath = String(stagedPath || "");
    if (!expectedPath) return false;
    for (const row of db.prepare("SELECT cover_stage_json FROM catalog_import_candidates").all()) {
      try {
        if (json(row.cover_stage_json, {}).stagedPath === expectedPath) return true;
      } catch (_error) {
        // Malformed persisted state makes cleanup unsafe, so fail closed.
        return true;
      }
    }
    return false;
  }

  function isCoverStageInUseByWorker(stagedPath, ignoreLeaseOwner = "") {
    const rawPath = String(stagedPath || "");
    if (!rawPath) return false;
    const directoryName = path.basename(path.dirname(path.resolve(rawPath)));
    if (!directoryName) return false;
    return db.prepare(`
      SELECT candidate_id, lease_owner FROM catalog_import_jobs
      WHERE status='processing' AND lease_owner <> '' AND lease_owner <> ?
    `).all(String(ignoreLeaseOwner || "")).some((job) => `${job.candidate_id}-${stableHash(job.lease_owner)}` === directoryName);
  }

  function getSourceCache(sourceType, sourceKey) {
    const row = db.prepare(`
      SELECT * FROM catalog_import_source_cache WHERE source_type = ? AND source_key = ?
    `).get(sourceType, sourceKey);
    return row ? {
      sourceType: row.source_type,
      sourceKey: row.source_key,
      sourceUrl: row.source_url,
      fetchStatus: row.fetch_status,
      httpStatus: row.http_status,
      etag: row.etag,
      lastModified: row.last_modified,
      rawBody: unpackRawBody(row.payload_gzip),
      payloadHash: row.payload_hash,
      rawTruncated: Boolean(row.raw_truncated),
      normalized: json(row.normalized_json, {}),
      error: row.error_text,
      fetchedAt: row.fetched_at,
      expiresAt: row.expires_at,
    } : null;
  }

  function listCandidateBasics() {
    return db.prepare(`
      SELECT id, title, creator_name, objective_json
      FROM catalog_import_candidates ORDER BY datetime(updated_at) DESC, id DESC
    `).all().map((row) => ({
      id: row.id,
      title: row.title,
      creatorName: row.creator_name,
      objective: json(row.objective_json, {}),
    }));
  }

  function createDiscoverySource(payload = {}) {
    const id = payload.id || randomUUID();
    const intervalMinutes = Math.min(43_200, Math.max(15, Number(payload.intervalMinutes) || 1_440));
    db.prepare(`
      INSERT INTO catalog_discovery_sources (
        id, name, source_type, query_text, config_json, enabled, interval_minutes,
        next_run_at, last_status, last_error
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'idle', '')
    `).run(
      id,
      trimText(payload.name, 160),
      trimText(payload.sourceType, 80),
      trimText(payload.query, 500),
      JSON.stringify(payload.config || {}),
      payload.enabled === false ? 0 : 1,
      intervalMinutes,
      payload.nextRunAt || new Date().toISOString(),
    );
    return getDiscoverySource(id);
  }

  function getDiscoverySource(id) {
    return hydrateDiscoverySource(db.prepare("SELECT * FROM catalog_discovery_sources WHERE id = ?").get(id));
  }

  function listDiscoverySources({ includeDisabled = true } = {}) {
    const rows = db.prepare(`
      SELECT s.*, (
        SELECT COUNT(*) FROM catalog_discovery_items i WHERE i.source_id = s.id
      ) AS item_count
      FROM catalog_discovery_sources s
      ${includeDisabled ? "" : "WHERE s.enabled = 1"}
      ORDER BY s.enabled DESC, datetime(COALESCE(s.next_run_at, s.created_at)), s.name COLLATE NOCASE
    `).all();
    return rows.map((row) => ({ ...hydrateDiscoverySource(row), itemCount: Number(row.item_count) || 0 }));
  }

  function listDueDiscoverySources(limit = 20) {
    return db.prepare(`
      SELECT * FROM catalog_discovery_sources
      WHERE enabled = 1 AND (next_run_at IS NULL OR datetime(next_run_at) <= datetime('now'))
      ORDER BY datetime(COALESCE(next_run_at, created_at)), id
      LIMIT ?
    `).all(Math.max(1, Math.min(100, Number(limit) || 20))).map(hydrateDiscoverySource);
  }

  function updateDiscoverySource(id, updates = {}) {
    const current = getDiscoverySource(id);
    if (!current) return null;
    const next = { ...current, ...updates };
    const intervalMinutes = Math.min(43_200, Math.max(15, Number(next.intervalMinutes) || 1_440));
    db.prepare(`
      UPDATE catalog_discovery_sources SET
        name=?, source_type=?, query_text=?, config_json=?, enabled=?, interval_minutes=?,
        next_run_at=?, last_checked_at=?, last_status=?, last_error=?, updated_at=CURRENT_TIMESTAMP
      WHERE id=?
    `).run(
      trimText(next.name, 160), trimText(next.sourceType, 80), trimText(next.query, 500),
      JSON.stringify(next.config || {}), next.enabled ? 1 : 0, intervalMinutes,
      next.nextRunAt || null, next.lastCheckedAt || null, trimText(next.lastStatus, 80) || "idle",
      trimText(next.lastError, 4_000), id,
    );
    return getDiscoverySource(id);
  }

  function createDiscoveryRun({ sourceId, status = "queued", summary = {} }) {
    const id = randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO catalog_discovery_runs (id, source_id, status, summary_json, started_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, sourceId, status, JSON.stringify(summary || {}), status === "processing" ? now : null, status === "completed" ? now : null);
    return getDiscoveryRun(id);
  }

  function getDiscoveryRun(id) {
    const run = hydrateDiscoveryRun(db.prepare("SELECT * FROM catalog_discovery_runs WHERE id = ?").get(id));
    if (!run) return null;
    const jobs = db.prepare("SELECT * FROM catalog_discovery_jobs WHERE run_id = ? ORDER BY created_at, id").all(id).map(hydrateDiscoveryJob);
    return {
      ...run,
      jobs,
      progress: {
        total: jobs.length,
        queued: jobs.filter((job) => ["queued", "retry"].includes(job.status)).length,
        processing: jobs.filter((job) => job.status === "processing").length,
        completed: jobs.filter((job) => job.status === "completed").length,
        failed: jobs.filter((job) => job.status === "failed").length,
      },
    };
  }

  function listDiscoveryRuns({ limit = 20, sourceId = "" } = {}) {
    const rows = db.prepare(`
      SELECT r.*, s.name AS source_name
      FROM catalog_discovery_runs r
      JOIN catalog_discovery_sources s ON s.id = r.source_id
      ${sourceId ? "WHERE r.source_id = ?" : ""}
      ORDER BY datetime(r.created_at) DESC, r.id DESC
      LIMIT ?
    `).all(...(sourceId ? [sourceId] : []), Math.max(1, Math.min(100, Number(limit) || 20)));
    return rows.map((row) => ({ ...hydrateDiscoveryRun(row), sourceName: row.source_name }));
  }

  function updateDiscoveryRun(id, updates = {}) {
    const current = getDiscoveryRun(id);
    if (!current) return null;
    const status = updates.status || current.status;
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE catalog_discovery_runs SET status=?, summary_json=?, error_text=?,
        started_at=COALESCE(started_at, ?), completed_at=?
      WHERE id=?
    `).run(
      status,
      JSON.stringify(updates.summary ?? current.summary ?? {}),
      trimText(updates.error ?? current.error, 4_000),
      status === "processing" ? now : null,
      ["completed", "failed"].includes(status) ? now : null,
      id,
    );
    return getDiscoveryRun(id);
  }

  function refreshDiscoveryRunState(runId) {
    if (!runId) return null;
    const run = getDiscoveryRun(runId);
    if (!run) return null;
    const done = run.progress.completed + run.progress.failed;
    const status = run.progress.total === 0
      ? "completed"
      : done === run.progress.total
        ? run.progress.failed > 0 ? "failed" : "completed"
        : run.progress.processing > 0 || done > 0 ? "processing" : "queued";
    return updateDiscoveryRun(runId, {
      status,
      summary: { ...run.summary, ...run.progress },
    });
  }

  function getDiscoveryItem(sourceId, sourceItemKey) {
    return hydrateDiscoveryItem(db.prepare(`
      SELECT * FROM catalog_discovery_items WHERE source_id = ? AND source_item_key = ?
    `).get(sourceId, trimText(sourceItemKey, 1_000)));
  }

  function upsertDiscoveryItem(entry = {}) {
    const sourceItemKey = trimText(entry.sourceItemKey, 1_000);
    if (!entry.sourceId || !sourceItemKey) return null;
    db.prepare(`
      INSERT INTO catalog_discovery_items (
        source_id, source_item_key, candidate_id, existing_show_id, disposition,
        identity_json, result_json, last_seen_at, last_run_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?)
      ON CONFLICT(source_id, source_item_key) DO UPDATE SET
        candidate_id=COALESCE(excluded.candidate_id, catalog_discovery_items.candidate_id),
        existing_show_id=CASE WHEN excluded.existing_show_id <> '' THEN excluded.existing_show_id ELSE catalog_discovery_items.existing_show_id END,
        disposition=excluded.disposition,
        identity_json=excluded.identity_json,
        result_json=excluded.result_json,
        last_seen_at=CURRENT_TIMESTAMP,
        last_run_id=excluded.last_run_id
    `).run(
      entry.sourceId, sourceItemKey, entry.candidateId || null, entry.existingShowId || "",
      trimText(entry.disposition, 80) || "new", JSON.stringify(entry.identity || {}),
      JSON.stringify(entry.result || {}), entry.lastRunId || null,
    );
    return getDiscoveryItem(entry.sourceId, sourceItemKey);
  }

  function enqueueDiscoveryJob({ sourceId, runId, payload = {}, maxAttempts = 4 }) {
    const id = randomUUID();
    db.prepare(`
      INSERT INTO catalog_discovery_jobs (
        id, source_id, run_id, job_type, status, max_attempts, payload_json, updated_at
      ) VALUES (?, ?, ?, 'discover', 'queued', ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(source_id, run_id, job_type) DO UPDATE SET
        status=CASE WHEN catalog_discovery_jobs.status = 'processing' THEN 'processing' ELSE 'queued' END,
        attempt_count=CASE WHEN catalog_discovery_jobs.status = 'processing' THEN catalog_discovery_jobs.attempt_count ELSE 0 END,
        payload_json=excluded.payload_json, error_text='', next_attempt_at=NULL,
        completed_at=NULL, updated_at=CURRENT_TIMESTAMP
    `).run(id, sourceId, runId, Math.max(1, Number(maxAttempts) || 4), JSON.stringify(payload || {}));
    return hydrateDiscoveryJob(db.prepare(`
      SELECT * FROM catalog_discovery_jobs WHERE source_id = ? AND run_id = ? AND job_type = 'discover'
    `).get(sourceId, runId));
  }

  function withDiscoveryJobLease(id, leaseOwner, callback) {
    if (typeof callback !== "function") throw new TypeError("A leased write callback is required.");
    return db.transaction(() => {
      const current = db.prepare(`
        SELECT 1 FROM catalog_discovery_jobs
        WHERE id = ? AND status = 'processing' AND lease_owner = ?
      `).get(id, String(leaseOwner || ""));
      if (!current) {
        const error = new Error("Discovery job lease is no longer current.");
        error.code = "STALE_DISCOVERY_JOB_LEASE";
        throw error;
      }
      return callback();
    }).immediate();
  }

  const claimNextDiscoveryJob = db.transaction(({ workerId, leaseMs = 120_000 }) => {
    const exhaustedExpired = db.prepare(`
      SELECT jobs.*, sources.interval_minutes
      FROM catalog_discovery_jobs AS jobs
      JOIN catalog_discovery_sources AS sources ON sources.id = jobs.source_id
      WHERE jobs.status = 'processing' AND jobs.lease_expires_at IS NOT NULL
        AND datetime(jobs.lease_expires_at) <= datetime('now')
        AND jobs.attempt_count >= jobs.max_attempts
      ORDER BY datetime(jobs.lease_expires_at), jobs.id
    `).all();
    const terminalized = [];
    const now = new Date();
    for (const expired of exhaustedExpired) {
      const errorText = "Worker lease expired after maximum attempts.";
      const result = db.prepare(`
        UPDATE catalog_discovery_jobs SET status='failed', error_text=?, next_attempt_at=NULL,
          lease_owner='', lease_expires_at=NULL, completed_at=?, updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND status='processing' AND lease_expires_at IS NOT NULL
          AND datetime(lease_expires_at) <= datetime('now') AND attempt_count >= max_attempts
      `).run(errorText, now.toISOString(), expired.id);
      if (!result.changes) continue;
      const nextRunAt = new Date(now.getTime() + (Number(expired.interval_minutes) || 1440) * 60_000).toISOString();
      db.prepare(`
        UPDATE catalog_discovery_sources
        SET last_checked_at=?, next_run_at=?, last_status='failed', last_error=?, updated_at=CURRENT_TIMESTAMP
        WHERE id=?
      `).run(now.toISOString(), nextRunAt, errorText, expired.source_id);
      refreshDiscoveryRunState(expired.run_id || "");
      terminalized.push({ id: expired.id, runId: expired.run_id, sourceId: expired.source_id });
    }
    const row = db.prepare(`
      SELECT * FROM catalog_discovery_jobs
      WHERE (status IN ('queued', 'retry') AND attempt_count < max_attempts
          AND (next_attempt_at IS NULL OR datetime(next_attempt_at) <= datetime('now')))
        OR (status = 'processing' AND attempt_count < max_attempts
          AND lease_expires_at IS NOT NULL AND datetime(lease_expires_at) <= datetime('now'))
      ORDER BY datetime(COALESCE(next_attempt_at, created_at)), id
      LIMIT 1
    `).get();
    if (!row) return { job: null, terminalized };
    const claimedAt = new Date();
    db.prepare(`
      UPDATE catalog_discovery_jobs SET status='processing', attempt_count=attempt_count + 1,
        lease_owner=?, lease_expires_at=?, started_at=COALESCE(started_at, ?), updated_at=CURRENT_TIMESTAMP
      WHERE id=? AND status=? AND attempt_count=?
    `).run(
      `${String(workerId || "worker")}:${randomUUID()}`,
      new Date(claimedAt.getTime() + leaseMs).toISOString(), claimedAt.toISOString(), row.id, row.status, row.attempt_count,
    );
    const job = hydrateDiscoveryJob(db.prepare("SELECT * FROM catalog_discovery_jobs WHERE id = ?").get(row.id));
    return { job, terminalized };
  });

  function completeDiscoveryJob(id, leaseOwner, result = {}) {
    return db.transaction(() => {
      const current = hydrateDiscoveryJob(db.prepare(`
        SELECT * FROM catalog_discovery_jobs WHERE id=? AND status='processing' AND lease_owner=?
      `).get(id, String(leaseOwner || "")));
      if (!current) return null;
      const updated = db.prepare(`
        UPDATE catalog_discovery_jobs SET status='completed', result_json=?, error_text='', lease_owner='',
          lease_expires_at=NULL, completed_at=?, updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND status='processing' AND lease_owner=?
      `).run(JSON.stringify(result || {}), new Date().toISOString(), id, String(leaseOwner || ""));
      if (!updated.changes) return null;
      refreshDiscoveryRunState(current.runId);
      return hydrateDiscoveryJob(db.prepare("SELECT * FROM catalog_discovery_jobs WHERE id = ?").get(id));
    }).immediate();
  }

  function failDiscoveryJob(id, leaseOwner, error, { retryable = true, retryAfterMs = 0 } = {}) {
    return db.transaction(() => {
      const current = hydrateDiscoveryJob(db.prepare(`
        SELECT * FROM catalog_discovery_jobs WHERE id = ? AND status='processing' AND lease_owner = ?
      `).get(id, String(leaseOwner || "")));
      if (!current) return null;
      const exhausted = !retryable || current.attemptCount >= current.maxAttempts;
      const delays = [300_000, 1_800_000, 7_200_000, 7_200_000];
      const delay = Math.max(retryAfterMs, delays[Math.max(0, current.attemptCount - 1)] || 7_200_000);
      const nextAttemptAt = exhausted ? null : new Date(Date.now() + delay + Math.floor(Math.random() * 1_000)).toISOString();
      const errorText = trimText(error?.message || error, 4_000);
      const updated = db.prepare(`
        UPDATE catalog_discovery_jobs SET status=?, error_text=?, next_attempt_at=?, lease_owner='',
          lease_expires_at=NULL, completed_at=?, updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND status='processing' AND lease_owner=?
      `).run(
        exhausted ? "failed" : "retry", errorText, nextAttemptAt,
        exhausted ? new Date().toISOString() : null, id, String(leaseOwner || ""),
      );
      if (!updated.changes) return null;
      const source = getDiscoverySource(current.sourceId);
      if (source) {
        const nextRunAt = nextAttemptAt || new Date(Date.now() + source.intervalMinutes * 60_000).toISOString();
        db.prepare(`
          UPDATE catalog_discovery_sources
          SET last_checked_at=?, next_run_at=?, last_status=?, last_error=?, updated_at=CURRENT_TIMESTAMP
          WHERE id=?
        `).run(new Date().toISOString(), nextRunAt, exhausted ? "failed" : "retry", errorText, current.sourceId);
      }
      refreshDiscoveryRunState(current.runId);
      return hydrateDiscoveryJob(db.prepare("SELECT * FROM catalog_discovery_jobs WHERE id = ?").get(id));
    }).immediate();
  }

  function compactPublishedSnapshots(olderThanDays = 90) {
    const days = Math.max(1, Number(olderThanDays) || 90);
    return db.prepare(`
      UPDATE catalog_import_sources
      SET payload_gzip = NULL, payload_json = '{"compacted":true}', raw_compacted = 1
      WHERE payload_gzip IS NOT NULL
        AND datetime(fetched_at) < datetime('now', ?)
        AND candidate_id IN (
          SELECT id FROM catalog_import_candidates WHERE status = 'published'
        )
    `).run(`-${days} days`).changes;
  }

  function redactExpiredClosedSubmissionCopies({
    now = new Date(),
    retentionDays = IMPORT_SUBMISSION_COPY_RETENTION_DAYS,
    maxCandidatesPerRun = 1,
    maxCandidatesPerScan = 50,
    protectedCandidateIds = [],
    protectedSubmissionIds = [],
    publisherArtifactRedactor = null,
  } = {}) {
    const nowDate = now instanceof Date ? new Date(now.getTime()) : new Date(now);
    if (!Number.isFinite(nowDate.getTime())) throw new TypeError("Importer-copy retention requires a valid timestamp.");
    const days = Number(retentionDays);
    if (days !== IMPORT_SUBMISSION_COPY_RETENTION_DAYS) {
      throw new TypeError(`Importer-copy retention is fixed at ${IMPORT_SUBMISSION_COPY_RETENTION_DAYS} days after explicit closure.`);
    }
    if (!Number.isSafeInteger(maxCandidatesPerRun) || maxCandidatesPerRun < 1 || maxCandidatesPerRun > 100) {
      throw new TypeError("Importer-copy retention batch size must be an integer between 1 and 100.");
    }
    if (!Number.isSafeInteger(maxCandidatesPerScan) || maxCandidatesPerScan < 1 || maxCandidatesPerScan > 500) {
      throw new TypeError("Importer-copy retention scan page size must be an integer between 1 and 500.");
    }
    const cutoff = new Date(nowDate.getTime() - days * MILLISECONDS_PER_DAY).toISOString();
    const protectedCandidates = new Set((protectedCandidateIds instanceof Set ? [...protectedCandidateIds] : protectedCandidateIds)
      .filter((id) => typeof id === "string" && id));
    const protectedSubmissions = new Set((protectedSubmissionIds instanceof Set ? [...protectedSubmissionIds] : protectedSubmissionIds)
      .filter((id) => typeof id === "string" && id));

    const applyRedactions = db.transaction(() => {
      const candidateColumns = `
        id, status, title, creator_name, canonical_id, primary_source_type,
          primary_source_key, primary_source_url, seed_query, objective_json,
          ai_suggestions_json, provenance_json, dedupe_json, prepared_record_json,
          readiness_json, conflicts_json, source_health_json, locked_fields_json,
          cover_stage_json, last_error, review_notes, reviewed_by, facts_reviewed_by,
        published_show_id, duplicate_of_candidate_id, last_run_id, closed_at,
        submission_copies_redacted_at, input_revision, updated_at
      `;
      const readCursor = db.prepare(`
        SELECT last_candidate_id FROM catalog_import_retention_state WHERE policy=?
      `).get(IMPORT_RETENTION_CURSOR_POLICY);
      if (!readCursor) {
        return {
          redactedCandidates: 0,
          redactedEvidenceRows: 0,
          skippedCandidates: 0,
          skippedReason: "retention-cursor-unavailable",
          scannedCandidates: 0,
        };
      }
      const cursorAtPlan = String(readCursor.last_candidate_id || "");
      const unsafeOwnerCount = db.prepare(`
        SELECT COUNT(*) AS count FROM catalog_import_retention_unsafe_candidates
      `).get().count;
      if (unsafeOwnerCount > 0) {
        return {
          redactedCandidates: 0,
          redactedEvidenceRows: 0,
          skippedCandidates: 0,
          skippedReason: "unsafe-retention-owner-index",
          scannedCandidates: 0,
        };
      }
      const readCandidatePage = (afterCandidateId) => db.prepare(`
        SELECT ${candidateColumns}
        FROM catalog_import_retention_queue AS queue
        JOIN catalog_import_candidates AS candidate ON candidate.id=queue.candidate_id
        WHERE candidate.status IN ('duplicate', 'rejected')
          AND candidate.closed_at IS NOT NULL
          AND julianday(candidate.closed_at) <= julianday(?)
          AND candidate.submission_copies_redacted_at IS NULL
          AND candidate.id > ?
        ORDER BY candidate.id
        LIMIT ?
      `).all(cutoff, afterCandidateId, maxCandidatesPerScan);
      let candidates = readCandidatePage(cursorAtPlan);
      if (candidates.length === 0 && cursorAtPlan) candidates = readCandidatePage("");
      if (candidates.length === 0) {
        return {
          redactedCandidates: 0,
          redactedEvidenceRows: 0,
          skippedCandidates: 0,
          skippedReason: "",
          scannedCandidates: 0,
        };
      }
      const pageCandidates = candidates;
      const pageCandidateIds = pageCandidates.map((candidate) => candidate.id);
      const pageCandidateIdSet = new Set(pageCandidateIds);
      const getCurrentCandidateForRedaction = db.prepare(`
        SELECT ${candidateColumns} FROM catalog_import_candidates WHERE id=?
      `);
      const sourceOwners = new Map();
      const candidateSourceIds = new Map();
      const candidateCacheKeys = new Map();
      const cacheSearchValuesByCandidate = new Map();
      const evidenceByCandidate = new Map();
      function rowsForValues(sqlPrefix, values, sqlSuffix = "") {
        const rows = [];
        const uniqueValues = [...new Set(values.filter((value) => typeof value === "string" && value))];
        for (let start = 0; start < uniqueValues.length; start += 400) {
          const batch = uniqueValues.slice(start, start + 400);
          const placeholders = batch.map(() => "?").join(",");
          rows.push(...db.prepare(`${sqlPrefix} (${placeholders})${sqlSuffix}`).all(...batch));
        }
        return rows;
      }

      function addSourceOwner(candidateId, sourceId) {
        if (!sourceId) return;
        if (!sourceOwners.has(sourceId)) sourceOwners.set(sourceId, new Set());
        sourceOwners.get(sourceId).add(candidateId);
        if (!candidateSourceIds.has(candidateId)) candidateSourceIds.set(candidateId, new Set());
        candidateSourceIds.get(candidateId).add(sourceId);
      }

      const pageSourceRows = rowsForValues(`
        SELECT candidate_id, source_submission_id FROM catalog_import_retention_source_owners
        WHERE candidate_id IN
      `, pageCandidateIds);
      for (const row of pageSourceRows) addSourceOwner(row.candidate_id, row.source_submission_id);
      const expandedCandidateIds = new Set(pageCandidateIds);
      const oversizedArtifactCandidates = new Set();
      if (typeof publisherArtifactRedactor?.getRelatedReferences === "function") {
        for (const candidate of pageCandidates) {
          let related;
          try {
            related = publisherArtifactRedactor.getRelatedReferences({
              candidateId: candidate.id,
              sourceIds: [...(candidateSourceIds.get(candidate.id) || [])],
            });
          } catch (_error) {
            oversizedArtifactCandidates.add(candidate.id);
            continue;
          }
          const relatedCandidateIds = new Set((related?.candidateIds || [])
            .filter((id) => typeof id === "string" && id));
          const relatedSubmissionIds = [...new Set((related?.submissionIds || [])
            .filter((id) => typeof id === "string" && id))];
          if (relatedCandidateIds.size > MAX_IMPORT_RETENTION_ARTIFACT_GROUP_CANDIDATES
            || relatedSubmissionIds.length > MAX_IMPORT_RETENTION_ARTIFACT_GROUP_SUBMISSIONS) {
            oversizedArtifactCandidates.add(candidate.id);
            continue;
          }
          for (const owner of rowsForValues(`
            SELECT candidate_id, source_submission_id FROM catalog_import_retention_source_owners
            WHERE source_submission_id IN
          `, relatedSubmissionIds)) relatedCandidateIds.add(owner.candidate_id);
          const missingCandidateIds = [...relatedCandidateIds].filter((id) => !expandedCandidateIds.has(id));
          if (relatedCandidateIds.size > MAX_IMPORT_RETENTION_ARTIFACT_GROUP_CANDIDATES
            || expandedCandidateIds.size + missingCandidateIds.length > MAX_IMPORT_RETENTION_PLAN_CANDIDATES) {
            oversizedArtifactCandidates.add(candidate.id);
            continue;
          }
          missingCandidateIds.forEach((id) => expandedCandidateIds.add(id));
        }
      }
      const externalCandidateIds = [...expandedCandidateIds].filter((id) => !pageCandidateIdSet.has(id));
      if (externalCandidateIds.length > 0) {
        const externalCandidates = rowsForValues(`
          SELECT ${candidateColumns} FROM catalog_import_candidates WHERE id IN
        `, externalCandidateIds);
        candidates = [...pageCandidates, ...externalCandidates];
      }
      const planCandidateIds = candidates.map((candidate) => candidate.id);
      const evidenceRows = rowsForValues(`
        SELECT id, candidate_id, field_name, value_json, source_type, method, source_submission_id
        FROM catalog_import_field_evidence WHERE candidate_id IN
      `, planCandidateIds).sort((left, right) => left.id - right.id);
      const getCurrentEvidenceForRedaction = db.prepare(`
        SELECT id, candidate_id, field_name, value_json, source_type, method, source_submission_id
        FROM catalog_import_field_evidence WHERE candidate_id=? ORDER BY id
      `);

      function cacheKeyId(sourceType, sourceKey) {
        return `${sourceType}\u0000${sourceKey}`;
      }

      function addCandidateCacheKey(candidateId, sourceType, sourceKey) {
        if (!sourceType || !sourceKey) return;
        const key = cacheKeyId(sourceType, sourceKey);
        if (!candidateCacheKeys.has(candidateId)) candidateCacheKeys.set(candidateId, new Set());
        candidateCacheKeys.get(candidateId).add(key);
      }

      function addCacheSearchValue(candidateId, fieldName, value) {
        if (!(fieldName === "title" || fieldName === "creatorName") || typeof value !== "string" || !value) return;
        if (!cacheSearchValuesByCandidate.has(candidateId)) cacheSearchValuesByCandidate.set(candidateId, { title: new Set(), creatorName: new Set() });
        cacheSearchValuesByCandidate.get(candidateId)[fieldName].add(value);
      }

      function collectStringValues(root) {
        return collectRetentionStrings(root);
      }

      function evidenceValueKey(value) {
        const text = String(value || "").trim();
        if (!text) return "";
        const normalizedUrl = normalizeUrl(text);
        return normalizedUrl ? `url:${normalizedUrl}` : `text:${text.toLocaleLowerCase()}`;
      }

      function isIndependentlySupported(fieldMap, fieldName, value) {
        const key = evidenceValueKey(value);
    return Boolean(key && fieldMap?.get(fieldName)?.has(key));
      }

      for (const candidate of candidates) {
        let objective;
        try { objective = JSON.parse(String(candidate.objective_json || "{}")); } catch (_error) {
          return { redactedCandidates: 0, redactedEvidenceRows: 0, skippedCandidates: 0, skippedReason: "malformed-candidate-data" };
        }
        if (!objective || typeof objective !== "object" || Array.isArray(objective)) {
          return { redactedCandidates: 0, redactedEvidenceRows: 0, skippedCandidates: 0, skippedReason: "malformed-candidate-data" };
        }
        const searchTitle = String(objective.title || candidate.title || candidate.seed_query || "");
        const searchCreator = String(objective.creatorName || candidate.creator_name || "");
        addCacheSearchValue(candidate.id, "title", searchTitle);
        addCacheSearchValue(candidate.id, "creatorName", searchCreator);
      }
      for (const row of evidenceRows) {
        if (!evidenceByCandidate.has(row.candidate_id)) evidenceByCandidate.set(row.candidate_id, []);
        evidenceByCandidate.get(row.candidate_id).push(row);
        if (row.field_name === "title" || row.field_name === "creatorName") {
          let searchValue;
          try { searchValue = JSON.parse(String(row.value_json)); } catch (_error) {
            return { redactedCandidates: 0, redactedEvidenceRows: 0, skippedCandidates: 0, skippedReason: "malformed-evidence-data" };
          }
          const searchStrings = collectStringValues(searchValue);
          if (!searchStrings) return { redactedCandidates: 0, redactedEvidenceRows: 0, skippedCandidates: 0, skippedReason: "candidate-data-over-budget" };
          for (const value of searchStrings) addCacheSearchValue(row.candidate_id, row.field_name, value);
        }
      }
      const planSourceRows = rowsForValues(`
        SELECT candidate_id, source_submission_id FROM catalog_import_retention_source_owners
        WHERE candidate_id IN
      `, planCandidateIds);
      for (const row of planSourceRows) addSourceOwner(row.candidate_id, row.source_submission_id);
      const allSourceIds = [...new Set(planSourceRows.map((row) => row.source_submission_id))];
      for (const row of rowsForValues(`
        SELECT candidate_id, source_submission_id FROM catalog_import_retention_source_owners
        WHERE source_submission_id IN
      `, allSourceIds)) {
        if (!sourceOwners.has(row.source_submission_id)) sourceOwners.set(row.source_submission_id, new Set());
        sourceOwners.get(row.source_submission_id).add(row.candidate_id);
      }
      for (const row of rowsForValues(`
        SELECT candidate_id, source_type, source_key FROM catalog_import_retention_cache_owners
        WHERE candidate_id IN
      `, planCandidateIds)) {
        addCandidateCacheKey(row.candidate_id, row.source_type, row.source_key);
      }
      const pageJobs = rowsForValues(`
        SELECT candidate_id, run_id, status FROM catalog_import_jobs WHERE candidate_id IN
      `, planCandidateIds);
      const activeJobs = new Set(pageJobs.filter((job) => ["queued", "retry", "processing"].includes(job.status))
        .map((job) => job.candidate_id));
      const jobsByCandidate = new Map();
      const runOwners = new Map();
      for (const candidate of candidates) {
        if (!candidate.last_run_id) continue;
        if (!runOwners.has(candidate.last_run_id)) runOwners.set(candidate.last_run_id, new Set());
        runOwners.get(candidate.last_run_id).add(candidate.id);
      }
      for (const job of pageJobs) {
        if (!job.run_id) continue;
        if (!jobsByCandidate.has(job.candidate_id)) jobsByCandidate.set(job.candidate_id, new Set());
        jobsByCandidate.get(job.candidate_id).add(job.run_id);
        if (!runOwners.has(job.run_id)) runOwners.set(job.run_id, new Set());
        runOwners.get(job.run_id).add(job.candidate_id);
      }
      const pageRunIds = [...runOwners.keys()];
      if (pageRunIds.length > 0) {
        for (const owner of rowsForValues(`
          SELECT id AS candidate_id, last_run_id AS run_id FROM catalog_import_candidates WHERE last_run_id IN
        `, pageRunIds)) {
          if (!runOwners.has(owner.run_id)) runOwners.set(owner.run_id, new Set());
          runOwners.get(owner.run_id).add(owner.candidate_id);
        }
        for (const owner of rowsForValues(`
          SELECT candidate_id, run_id FROM catalog_import_jobs WHERE run_id IN
        `, pageRunIds)) {
          if (!runOwners.has(owner.run_id)) runOwners.set(owner.run_id, new Set());
          runOwners.get(owner.run_id).add(owner.candidate_id);
        }
      }
      const activeLinkedCandidateIds = new Set(rowsForValues(`
        SELECT DISTINCT import_candidate_id FROM show_submissions
        WHERE import_candidate_id <> ''
          AND (status IN ('new', 'in-review', 'needs-follow-up')
            OR (status = 'accepted' AND COALESCE(import_resolved_show_id, '') = '')
            OR import_handoff_started_at IS NOT NULL) AND import_candidate_id IN
      `, planCandidateIds).map((row) => row.import_candidate_id));
      const activeSourceSubmissionIds = new Set(rowsForValues(
        "SELECT id FROM show_submissions WHERE id IN ",
        allSourceIds,
        ` AND (status IN ('new', 'in-review', 'needs-follow-up')
          OR (status = 'accepted' AND COALESCE(import_resolved_show_id, '') = '')
          OR import_handoff_started_at IS NOT NULL)`,
      ).map((row) => row.id));
      const referencedCandidateIds = new Set(rowsForValues(`
        SELECT DISTINCT duplicate_of_candidate_id AS id FROM catalog_import_candidates
        WHERE duplicate_of_candidate_id IN
      `, planCandidateIds).map((row) => row.id));
      const activeStatuses = new Set(["queued", "processing", "ready", "needs-review", "failed"]);
      const eligible = [];
      let skippedCandidates = 0;
      for (const candidate of candidates) {
        const isPageCandidate = pageCandidateIdSet.has(candidate.id);
        const closedAtMs = Date.parse(candidate.closed_at || "");
        const sourceIds = candidateSourceIds.get(candidate.id) || new Set();
        const evidence = evidenceByCandidate.get(candidate.id) || [];
        const hasSubmissionEvidence = evidence.some((row) => row.source_type === "submission");
        const sourceIdsIncomplete = evidence.some((row) => row.source_type === "submission" && !String(row.source_submission_id || "").trim());
        const sourceIdsNonCanonical = [...sourceIds].some((sourceId) => UUID_V4_ANY_CASE.test(sourceId) && sourceId !== sourceId.toLowerCase());
        const evidenceSourceIds = new Set(evidence
          .filter((row) => row.source_type === "submission" && String(row.source_submission_id || "").trim())
          .map((row) => String(row.source_submission_id)));
        const sourceIdsMissingEvidence = [...sourceIds].some((sourceId) => !evidenceSourceIds.has(sourceId));
        const sharedSource = [...sourceIds].some((sourceId) => (sourceOwners.get(sourceId)?.size || 0) > 1);
        const protectedSource = [...sourceIds].some((sourceId) => protectedSubmissions.has(sourceId) || activeSourceSubmissionIds.has(sourceId));
        const independentlySupportedByField = new Map();
        for (const row of evidence) {
          if (row.source_type === "submission") continue;
          let value;
          try { value = JSON.parse(String(row.value_json)); } catch (_error) {
            return { redactedCandidates: 0, redactedEvidenceRows: 0, skippedCandidates: 0, skippedReason: "malformed-evidence-data" };
          }
          const values = collectStringValues(value);
          if (!values) return { redactedCandidates: 0, redactedEvidenceRows: 0, skippedCandidates: 0, skippedReason: "candidate-data-over-budget" };
          for (const item of values) {
            const key = evidenceValueKey(item);
            if (!key) continue;
            if (!independentlySupportedByField.has(row.field_name)) independentlySupportedByField.set(row.field_name, new Set());
            independentlySupportedByField.get(row.field_name).add(key);
          }
        }
        const copiedValues = new Set();
        const copiedSearchValues = { title: new Set(), creatorName: new Set() };
        for (const row of evidence) {
          if (row.source_type !== "submission") continue;
          let value;
          try { value = JSON.parse(String(row.value_json)); } catch (_error) {
            return { redactedCandidates: 0, redactedEvidenceRows: 0, skippedCandidates: 0, skippedReason: "malformed-evidence-data" };
          }
          const pendingValues = [value];
          while (pendingValues.length) {
            const item = pendingValues.pop();
            if (typeof item === "string" && item) {
              if (isIndependentlySupported(independentlySupportedByField, row.field_name, item)) continue;
              copiedValues.add(item);
              if (row.field_name === "title" || row.field_name === "creatorName") copiedSearchValues[row.field_name].add(item);
              if (["rssUrl", "websiteUrl"].includes(row.field_name)) {
                const normalized = normalizeUrl(item);
                if (normalized && !isIndependentlySupported(independentlySupportedByField, row.field_name, normalized)) copiedValues.add(normalized);
              }
            }
            else if (Array.isArray(item)) pendingValues.push(...item);
            else if (item && typeof item === "object") pendingValues.push(...Object.values(item));
          }
        }
        const protectedByState = candidate.status === "published"
          || activeStatuses.has(candidate.status)
          || !REDACTABLE_CLOSED_CANDIDATE_STATUSES.has(candidate.status)
          || Boolean(String(candidate.published_show_id || "").trim())
          || !Number.isFinite(closedAtMs)
          || closedAtMs > nowDate.getTime()
          || closedAtMs > Date.parse(cutoff)
          || !hasSubmissionEvidence
          || sourceIds.size === 0
          || sourceIdsMissingEvidence
          || sourceIdsNonCanonical
          || copiedValues.size === 0
          || sourceIdsIncomplete
          || activeJobs.has(candidate.id)
          || activeLinkedCandidateIds.has(candidate.id)
          || referencedCandidateIds.has(candidate.id)
          || sharedSource
          || protectedSource
          || protectedCandidates.has(candidate.id)
          || Boolean(candidate.submission_copies_redacted_at);
        if (protectedByState) {
          if (isPageCandidate && hasSubmissionEvidence && sourceIds.size > 0 && !candidate.submission_copies_redacted_at) {
            skippedCandidates += 1;
          }
          continue;
        }
        const copiedUrlValues = new Set([...copiedValues].map(normalizeUrl).filter(Boolean));
        const searchValues = cacheSearchValuesByCandidate.get(candidate.id) || { title: new Set(), creatorName: new Set() };
        const creatorSearchValues = searchValues.creatorName.size ? searchValues.creatorName : new Set([""]);
        const sensitiveCacheKeys = new Set();
        for (const title of searchValues.title) {
          for (const creator of creatorSearchValues) {
            if (copiedSearchValues.title.has(title) || copiedSearchValues.creatorName.has(creator)) {
              sensitiveCacheKeys.add(cacheKeyId("apple-search", slugify(`${title}-${creator}`)));
            }
          }
        }
        const retainedSourceEvidence = [...new Set([...sourceIds].filter((sourceId) => PRIVACY_SAFE_SUBMISSION_ID.test(sourceId)))]
          .map((sourceId) => evidence.find((row) => row.source_type === "submission" && row.source_submission_id === sourceId))
          .filter(Boolean)
          .map((row) => ({ id: row.id, sourceId: row.source_submission_id }));
        eligible.push({
          candidate,
          candidateFingerprint: stableHash(JSON.stringify(candidate)),
          evidenceFingerprint: stableHash(JSON.stringify(evidence)),
          sourceIds: [...sourceIds],
          copiedValues,
          copiedUrlValues,
          sensitiveCacheKeys,
          retainedSourceEvidence,
          independentlySupportedByField,
        });
      }
      const eligibleForPage = eligible.filter(({ candidate }) => pageCandidateIdSet.has(candidate.id));
      const eligibleBatch = eligibleForPage
        .filter(({ candidate }) => !oversizedArtifactCandidates.has(candidate.id))
        .slice(0, maxCandidatesPerRun);
      skippedCandidates += eligibleForPage.length - eligibleBatch.length;
      const cursorTarget = eligibleBatch.length > 0
        ? eligibleBatch[eligibleBatch.length - 1].candidate.id
        : pageCandidates[pageCandidates.length - 1].id;

      // Planning can inspect many rows and artifacts. Keep that read phase out
      // of the immediate write lock; the bounded mutation pass rechecks each
      // candidate before it changes files or database rows.
      return () => {
      const currentCursor = db.prepare(`
        SELECT last_candidate_id FROM catalog_import_retention_state WHERE policy=?
      `).get(IMPORT_RETENTION_CURSOR_POLICY);
      if (!currentCursor || String(currentCursor.last_candidate_id || "") !== cursorAtPlan) {
        return {
          redactedCandidates: 0,
          redactedEvidenceRows: 0,
          skippedCandidates: 0,
          skippedReason: "retention-cursor-changed",
          scannedCandidates: pageCandidates.length,
        };
      }
      db.prepare(`
        UPDATE catalog_import_retention_state
        SET last_candidate_id=?, updated_at=? WHERE policy=?
      `).run(cursorTarget, nowDate.toISOString(), IMPORT_RETENTION_CURSOR_POLICY);
      const redactSubmissionEvidence = db.prepare(`
        UPDATE catalog_import_field_evidence
        SET value_json='null', normalized_value='', source_url='', confidence=0,
          evidence_status='redacted', selected=0, source_submission_id=''
        WHERE candidate_id=? AND source_type='submission'
      `);
      const clearNonSubmissionEvidenceIds = db.prepare(`
        UPDATE catalog_import_field_evidence SET source_submission_id=''
        WHERE candidate_id=? AND source_type<>'submission' AND source_submission_id<>''
      `);
      const retainSubmissionEvidenceId = db.prepare(`
        UPDATE catalog_import_field_evidence SET source_submission_id=?
        WHERE id=? AND candidate_id=? AND source_type='submission' AND source_submission_id=''
      `);
      const redactSources = db.prepare(`
        UPDATE catalog_import_sources SET source_key=?, source_url=?, payload_gzip=NULL,
          payload_json=?, normalized_json=?, raw_compacted=1, etag='', last_modified='', payload_hash=''
        WHERE id=?
      `);
      const redactJobs = db.prepare(`
        SELECT id, payload_json, result_json, error_text FROM catalog_import_jobs WHERE candidate_id=?
      `);
      const updateJobCopies = db.prepare(`UPDATE catalog_import_jobs SET payload_json=?, result_json=?, error_text=? WHERE id=?`);
      const redactEvents = db.prepare(`SELECT id, payload_json FROM catalog_import_events WHERE candidate_id=?`);
      const updateEventCopy = db.prepare("UPDATE catalog_import_events SET payload_json=? WHERE id=?");
      const sourceCacheExists = db.prepare("SELECT 1 FROM catalog_import_source_cache WHERE source_type=? AND source_key=? LIMIT 1");
      const getCurrentCacheOwners = db.prepare(`
        SELECT candidate_id FROM catalog_import_retention_cache_owners WHERE source_type=? AND source_key=?
      `);
      const hasOtherSourceOwner = db.prepare(`
        SELECT 1 FROM catalog_import_sources
        WHERE source_type=? AND source_key=? AND candidate_id<>? LIMIT 1
      `);
      const hasOtherIdentity = db.prepare(`
        SELECT 1 FROM catalog_import_identities
        WHERE identity_value=? AND (candidate_id IS NULL OR candidate_id<>? OR existing_show_id<>'') LIMIT 1
      `);
      const getCandidateIdentities = db.prepare(`
        SELECT identity_type, identity_value, existing_show_id FROM catalog_import_identities WHERE candidate_id=?
      `);
      const deleteCandidateIdentity = db.prepare(`
        DELETE FROM catalog_import_identities
        WHERE identity_type=? AND identity_value=? AND candidate_id=? AND existing_show_id=''
      `);
      const deleteUnsharedSourceCache = db.prepare("DELETE FROM catalog_import_source_cache WHERE source_type=? AND source_key=?");
      const getRunForRedaction = db.prepare("SELECT id, input_json, summary_json FROM catalog_import_runs WHERE id=?");
      const getCurrentRunOwners = db.prepare(`
        SELECT id AS candidate_id FROM catalog_import_candidates WHERE last_run_id=?
        UNION SELECT candidate_id FROM catalog_import_jobs WHERE run_id=?
      `);
      const updateRunCopies = db.prepare("UPDATE catalog_import_runs SET input_json=?, summary_json=?, updated_at=? WHERE id=?");
      const updateCandidate = db.prepare(`
        UPDATE catalog_import_candidates SET
          title=?, creator_name=?, canonical_id=?, primary_source_key=?, primary_source_url=?, seed_query=?,
          objective_json=?, ai_suggestions_json=?, provenance_json=?, dedupe_json=?, prepared_record_json=?,
          readiness_json=?, conflicts_json=?, source_health_json=?, locked_fields_json=?, cover_stage_json=?,
          last_error=?, review_notes=?, reviewed_by=?, facts_reviewed_by=?, submission_copies_redacted_at=?,
          updated_at=CURRENT_TIMESTAMP
        WHERE id=? AND status IN ('duplicate', 'rejected') AND published_show_id=''
          AND submission_copies_redacted_at IS NULL
      `);
      const recordRedaction = db.prepare(`
        INSERT INTO catalog_import_events (id, candidate_id, event_type, actor, payload_json, created_at)
        VALUES (?, ?, 'submission-copies-redacted', 'data-retention', ?, ?)
      `);
      let redactedCandidates = 0;
      let redactedEvidenceRows = 0;
      const REMOVE = Symbol("remove-copied-submission-value");
      function shouldScrubEmbeddedValue(value) {
        if (normalizeUrl(value)) return true;
        const words = String(value || "").match(/[a-z0-9]{3,}/gi) || [];
        return String(value || "").length >= 64 && words.length >= 8 && new Set(words.map((word) => word.toLowerCase())).size >= 5;
      }
      function scrubCopied(value, copiedValues, copiedUrlValues, sourceIds, {
        exactMatches = true,
        independentValuesByField = null,
        fieldName = "",
      } = {}) {
        if (typeof value === "string") {
          const normalizedUrl = normalizeUrl(value);
          const independentlySupported = isIndependentlySupported(independentValuesByField, fieldName, value);
          const independentlySupportedUrl = normalizedUrl
            && isIndependentlySupported(independentValuesByField, fieldName, normalizedUrl);
          if (sourceIds.has(value)
            || (exactMatches && copiedValues.has(value) && !independentlySupported)
            || (normalizedUrl && copiedUrlValues.has(normalizedUrl) && !independentlySupportedUrl)) return REMOVE;
          let scrubbed = value;
          for (const sourceId of sourceIds) scrubbed = scrubbed.split(sourceId).join("[redacted]");
          for (const copiedValue of copiedValues) {
            if (shouldScrubEmbeddedValue(copiedValue)
              && !isIndependentlySupported(independentValuesByField, fieldName, copiedValue)) {
              scrubbed = scrubbed.split(copiedValue).join("[redacted]");
            }
          }
          return scrubbed;
        }
        if (Array.isArray(value)) {
          return value.map((item) => scrubCopied(item, copiedValues, copiedUrlValues, sourceIds, {
            exactMatches, independentValuesByField, fieldName,
          })).filter((item) => item !== REMOVE);
        }
        if (value && typeof value === "object") {
          const cleaned = {};
          for (const [key, child] of Object.entries(value)) {
            if (["sourceSubmissionId", "sourceSubmissionIds", "submissionId", "submissionIds", "submission_id"].includes(key)) continue;
            const safeChild = scrubCopied(child, copiedValues, copiedUrlValues, sourceIds, {
              exactMatches, independentValuesByField, fieldName: key,
            });
            if (safeChild !== REMOVE && !(Array.isArray(child) && child.length > 0 && Array.isArray(safeChild) && safeChild.length === 0)) cleaned[key] = safeChild;
          }
          return cleaned;
        }
        return value;
      }
      function scrubText(value, copiedValues, copiedUrlValues, sourceIds, options = {}) {
        const scrubbed = scrubCopied(String(value || ""), copiedValues, copiedUrlValues, sourceIds, options);
        return scrubbed === REMOVE ? "" : scrubbed;
      }
      function scrubJson(raw, fallback, copiedValues, copiedUrlValues, sourceIds, options = {}) {
        let value;
        try { value = JSON.parse(String(raw || "")); } catch (_error) { return null; }
        return JSON.stringify(scrubCopied(value, copiedValues, copiedUrlValues, sourceIds, options) ?? fallback);
      }

      function rowsForValues(sqlPrefix, values, sqlSuffix = "") {
        const rows = [];
        const uniqueValues = [...new Set(values.filter((value) => typeof value === "string" && value))];
        for (let start = 0; start < uniqueValues.length; start += 400) {
          const batch = uniqueValues.slice(start, start + 400);
          const placeholders = batch.map(() => "?").join(",");
          rows.push(...db.prepare(`${sqlPrefix} (${placeholders})${sqlSuffix}`).all(...batch));
        }
        return rows;
      }

      const plannedCandidateIds = eligible.map(({ candidate }) => candidate.id);
      const plannedSourceIds = [...new Set(eligible.flatMap(({ sourceIds }) => sourceIds))];
      const currentCandidates = new Map(rowsForValues(
        `SELECT id, status, published_show_id, closed_at, submission_copies_redacted_at
         FROM catalog_import_candidates WHERE id IN `,
        plannedCandidateIds,
      ).map((candidate) => [candidate.id, candidate]));
      const candidatesWithActiveJobs = new Set(rowsForValues(
        `SELECT DISTINCT candidate_id AS id FROM catalog_import_jobs
         WHERE status IN ('queued', 'retry', 'processing') AND candidate_id IN `,
        plannedCandidateIds,
      ).map((row) => row.id));
      const candidatesWithActiveSubmissions = new Set(rowsForValues(
        `SELECT DISTINCT import_candidate_id AS id, status,
           COALESCE(import_resolved_show_id, '') AS resolved_show_id, import_handoff_started_at
         FROM show_submissions
         WHERE import_candidate_id IN `,
        plannedCandidateIds,
      ).filter((row) => row.id && (
        ["new", "in-review", "needs-follow-up"].includes(row.status)
        || (row.status === "accepted" && !row.resolved_show_id)
        || row.import_handoff_started_at !== null
      )).map((row) => row.id));
      const referencedCandidatesNow = new Set(rowsForValues(
        `SELECT DISTINCT duplicate_of_candidate_id AS id FROM catalog_import_candidates
         WHERE duplicate_of_candidate_id IN `,
        plannedCandidateIds,
      ).map((row) => row.id));
      const currentSourceSubmissions = rowsForValues(
        `SELECT id, status, COALESCE(import_resolved_show_id, '') AS resolved_show_id,
          import_handoff_started_at, contact_email, creator_name, notes, payload_json,
          provenance_json, review_notes, reviewed_by, source_ip, user_agent
         FROM show_submissions WHERE id IN `,
        plannedSourceIds,
      );
      const currentSourceSubmissionsById = new Map(currentSourceSubmissions.map((submission) => [submission.id, submission]));
      const currentProtectedSubmissions = new Set(currentSourceSubmissions
        .filter((submission) => ["new", "in-review", "needs-follow-up"].includes(submission.status)
          || (submission.status === "accepted" && !submission.resolved_show_id)
          || submission.import_handoff_started_at !== null)
        .map((submission) => submission.id));
      const sourceIdsWithIdempotency = new Set(rowsForValues(
        "SELECT submission_id AS id FROM submission_idempotency WHERE submission_id IN ",
        plannedSourceIds,
      ).map((row) => row.id));
      const sourceIdsWithIdentifiedEvents = new Set(rowsForValues(
        "SELECT submission_id AS id FROM submission_events WHERE trim(actor_label)<>'' AND submission_id IN ",
        plannedSourceIds,
      ).map((row) => row.id));
      const currentPrivacySafeProvenanceIds = new Set(plannedSourceIds.filter((sourceId) => submissionProvenanceIsPrivacySafe(
        currentSourceSubmissionsById.get(sourceId),
      ) && !sourceIdsWithIdempotency.has(sourceId) && !sourceIdsWithIdentifiedEvents.has(sourceId)));
      const currentSourceOwners = new Map();
      for (const row of rowsForValues(
        `SELECT candidate_id, source_submission_id FROM catalog_import_retention_source_owners
         WHERE source_submission_id IN `,
        plannedSourceIds,
      )) {
        if (!currentSourceOwners.has(row.source_submission_id)) currentSourceOwners.set(row.source_submission_id, new Set());
        currentSourceOwners.get(row.source_submission_id).add(row.candidate_id);
      }
      const currentlyEligibleCandidateIds = new Set(eligible.filter(({ candidate, sourceIds }) => {
        const current = currentCandidates.get(candidate.id);
        if (!current
          || !REDACTABLE_CLOSED_CANDIDATE_STATUSES.has(current.status)
          || String(current.published_show_id || "").trim()
          || current.submission_copies_redacted_at
          || !Number.isFinite(Date.parse(current.closed_at || ""))
          || Date.parse(current.closed_at) > nowDate.getTime()
          || Date.parse(current.closed_at) > Date.parse(cutoff)
          || candidatesWithActiveJobs.has(candidate.id)
          || candidatesWithActiveSubmissions.has(candidate.id)
          || referencedCandidatesNow.has(candidate.id)
          || protectedCandidates.has(candidate.id)) return false;
        return sourceIds.every((sourceId) => !protectedSubmissions.has(sourceId)
          && !currentProtectedSubmissions.has(sourceId)
          && (currentSourceOwners.get(sourceId)?.size || 0) <= 1);
      }).map(({ candidate }) => candidate.id));

      const redactedCacheOwners = new Map();
      for (const {
        candidate, candidateFingerprint, evidenceFingerprint, sourceIds: sourceIdList,
        copiedValues, copiedUrlValues, sensitiveCacheKeys, retainedSourceEvidence, independentlySupportedByField,
      } of eligibleBatch) {
        const privacySafeSourceEvidence = retainedSourceEvidence.filter(({ sourceId }) => currentPrivacySafeProvenanceIds.has(sourceId));
        const currentCandidate = getCurrentCandidateForRedaction.get(candidate.id);
        const currentEvidence = getCurrentEvidenceForRedaction.all(candidate.id);
        if (!currentlyEligibleCandidateIds.has(candidate.id)
          || !currentCandidate
          || stableHash(JSON.stringify(currentCandidate)) !== candidateFingerprint
          || stableHash(JSON.stringify(currentEvidence)) !== evidenceFingerprint) {
          skippedCandidates += 1;
          continue;
        }
        const sourceIdSet = new Set(sourceIdList);
        const jsonFields = [
          ["objective_json", {}], ["ai_suggestions_json", {}], ["provenance_json", {}], ["dedupe_json", {}],
          ["prepared_record_json", {}], ["readiness_json", {}], ["conflicts_json", []],
          ["source_health_json", {}], ["locked_fields_json", []], ["cover_stage_json", {}],
        ];
        const scrubbedJson = jsonFields.map(([field, fallback]) => scrubJson(
          candidate[field], fallback, copiedValues, copiedUrlValues, sourceIdSet, { independentValuesByField: independentlySupportedByField },
        ));
        if (scrubbedJson.some((value) => value === null)) {
          skippedCandidates += 1;
          continue;
        }
        const runUpdates = [];
        let unsafeRunCopy = false;
        const runIds = new Set([candidate.last_run_id, ...(jobsByCandidate.get(candidate.id) || [])].filter(Boolean));
        for (const runId of runIds) {
          const run = getRunForRedaction.get(runId);
          if (!run) continue;
          let input;
          let summary;
          try {
            input = JSON.parse(String(run.input_json || "{}"));
            summary = JSON.parse(String(run.summary_json || "{}"));
          } catch (_error) {
            unsafeRunCopy = true;
            break;
          }
          const rawRun = `${run.input_json || ""}\n${run.summary_json || ""}`;
          const runValues = collectStringValues([input, summary]);
          if (!runValues) {
            unsafeRunCopy = true;
            break;
          }
          const runContainsCandidateCopy = [...runValues].some((value) => sourceIdSet.has(value)
            || copiedValues.has(value)
            || (normalizeUrl(value) && copiedUrlValues.has(normalizeUrl(value)))
            || [...copiedValues].some((copiedValue) => shouldScrubEmbeddedValue(copiedValue) && value.includes(copiedValue)));
          const rawContainsSourceId = [...sourceIdSet].some((sourceId) => sourceId && rawRun.includes(sourceId));
          const owners = runOwners.get(runId) || new Set();
          const currentOwners = new Set(getCurrentRunOwners.all(runId, runId).map((row) => row.candidate_id));
          const runOwnershipChanged = owners.size !== currentOwners.size
            || [...owners].some((ownerId) => !currentOwners.has(ownerId));
          if (runOwnershipChanged
            || ((runContainsCandidateCopy || rawContainsSourceId) && [...owners].some((ownerId) => ownerId !== candidate.id))) {
            unsafeRunCopy = true;
            break;
          }
          if (runContainsCandidateCopy || rawContainsSourceId) {
            runUpdates.push({
              id: runId,
              input: scrubCopied(input, copiedValues, copiedUrlValues, sourceIdSet, {
                independentValuesByField: independentlySupportedByField,
              }),
              summary: scrubCopied(summary, copiedValues, copiedUrlValues, sourceIdSet, {
                independentValuesByField: independentlySupportedByField,
              }),
            });
          }
        }
        if (unsafeRunCopy) {
          skippedCandidates += 1;
          continue;
        }
        if (typeof publisherArtifactRedactor === "function") {
          let artifactRedaction;
          try {
            artifactRedaction = publisherArtifactRedactor({
              candidateId: candidate.id,
              sourceIds: sourceIdList,
              redactedAt: nowDate.toISOString(),
              eligibleCandidateIds: [...currentlyEligibleCandidateIds],
              eligibleSubmissionIds: [...new Set(eligible
                .filter(({ candidate: eligibleCandidate }) => currentlyEligibleCandidateIds.has(eligibleCandidate.id))
                .flatMap(({ sourceIds: eligibleSourceIds }) => eligibleSourceIds))],
              scrubValue(value, fieldName = "") {
                const scrubbed = scrubCopied(value, copiedValues, copiedUrlValues, sourceIdSet, {
                  independentValuesByField: independentlySupportedByField,
                  fieldName,
                });
                return scrubbed === REMOVE ? undefined : scrubbed;
              },
            });
          } catch (_error) {
            artifactRedaction = { ok: false };
          }
          if (artifactRedaction && artifactRedaction.ok !== true) {
            skippedCandidates += 1;
            continue;
          }
        }
        const title = scrubText(candidate.title, copiedValues, copiedUrlValues, sourceIdSet, {
          independentValuesByField: independentlySupportedByField, fieldName: "title",
        });
        const creatorName = scrubText(candidate.creator_name, copiedValues, copiedUrlValues, sourceIdSet, {
          independentValuesByField: independentlySupportedByField, fieldName: "creatorName",
        });
        const canonicalId = title && creatorName ? scrubText(candidate.canonical_id, copiedValues, copiedUrlValues, sourceIdSet, {
          independentValuesByField: independentlySupportedByField,
        }) : "";
        const changed = updateCandidate.run(
          title,
          creatorName,
          canonicalId,
          scrubText(candidate.primary_source_key, copiedValues, copiedUrlValues, sourceIdSet, {
            independentValuesByField: independentlySupportedByField,
          }),
          scrubText(candidate.primary_source_url, copiedValues, copiedUrlValues, sourceIdSet, {
            independentValuesByField: independentlySupportedByField, fieldName: "rssUrl",
          }),
          scrubText(candidate.seed_query, copiedValues, copiedUrlValues, sourceIdSet, {
            independentValuesByField: independentlySupportedByField,
          }),
          ...scrubbedJson,
          scrubText(candidate.last_error, copiedValues, copiedUrlValues, sourceIdSet, { exactMatches: false }),
          scrubText(candidate.review_notes, copiedValues, copiedUrlValues, sourceIdSet, { exactMatches: false }),
          candidate.reviewed_by,
          candidate.facts_reviewed_by,
          nowDate.toISOString(),
          candidate.id,
        ).changes;
        if (!changed) continue;
        redactedEvidenceRows += redactSubmissionEvidence.run(candidate.id).changes;
        clearNonSubmissionEvidenceIds.run(candidate.id);
        for (const retained of privacySafeSourceEvidence) retainSubmissionEvidenceId.run(retained.sourceId, retained.id, candidate.id);
        for (const source of db.prepare(`
          SELECT id, source_key, source_url, payload_json, normalized_json FROM catalog_import_sources WHERE candidate_id=?
        `).all(candidate.id)) {
          redactSources.run(
            scrubText(source.source_key, copiedValues, copiedUrlValues, sourceIdSet, {
              independentValuesByField: independentlySupportedByField,
            }),
            scrubText(source.source_url, copiedValues, copiedUrlValues, sourceIdSet, {
              independentValuesByField: independentlySupportedByField, fieldName: "rssUrl",
            }),
            scrubJson(source.payload_json, { redacted: true }, copiedValues, copiedUrlValues, sourceIdSet, {
              independentValuesByField: independentlySupportedByField,
            }) || '{"redacted":true}',
            scrubJson(source.normalized_json, {}, copiedValues, copiedUrlValues, sourceIdSet, {
              independentValuesByField: independentlySupportedByField,
            }) || "{}",
            source.id,
          );
        }
        for (const job of redactJobs.all(candidate.id)) {
          updateJobCopies.run(
            scrubJson(job.payload_json, {}, copiedValues, copiedUrlValues, sourceIdSet, {
              independentValuesByField: independentlySupportedByField,
            }) || "{}",
            scrubJson(job.result_json, {}, copiedValues, copiedUrlValues, sourceIdSet, {
              independentValuesByField: independentlySupportedByField,
            }) || "{}",
            scrubText(job.error_text, copiedValues, copiedUrlValues, sourceIdSet, { exactMatches: false }),
            job.id,
          );
        }
        for (const event of redactEvents.all(candidate.id)) {
          updateEventCopy.run(scrubJson(event.payload_json, {}, copiedValues, copiedUrlValues, sourceIdSet, {
            independentValuesByField: independentlySupportedByField,
          }) || "{}", event.id);
        }
        for (const identity of getCandidateIdentities.all(candidate.id)) {
          if (identity.existing_show_id) continue;
          const value = scrubText(identity.identity_value, copiedValues, copiedUrlValues, sourceIdSet);
          if (value !== identity.identity_value) {
            deleteCandidateIdentity.run(identity.identity_type, identity.identity_value, candidate.id);
          }
        }
        for (const cacheKey of candidateCacheKeys.get(candidate.id) || []) {
          const separator = cacheKey.indexOf("\u0000");
          const sourceType = cacheKey.slice(0, separator);
          const sourceKey = cacheKey.slice(separator + 1);
          if (!sourceCacheExists.get(sourceType, sourceKey)) continue;
          const cacheValueRedacted = sourceType === "rss"
            ? copiedUrlValues.has(sourceKey)
            : sourceType === "apple-search"
              ? sensitiveCacheKeys.has(cacheKey)
              : false;
          if (!cacheValueRedacted) continue;
          if (!redactedCacheOwners.has(cacheKey)) redactedCacheOwners.set(cacheKey, new Set());
          redactedCacheOwners.get(cacheKey).add(candidate.id);
          const releasedOwners = redactedCacheOwners.get(cacheKey);
          const currentOwnerIds = getCurrentCacheOwners.all(sourceType, sourceKey).map((row) => row.candidate_id);
          const hasUnredactedCandidateOwner = currentOwnerIds.some((ownerId) => !releasedOwners.has(ownerId));
          const otherCandidateUsesKey = hasOtherSourceOwner.get(sourceType, sourceKey, candidate.id);
          const otherIdentityUsesKey = hasOtherIdentity.get(sourceKey, candidate.id);
          if (!hasUnredactedCandidateOwner && !otherCandidateUsesKey && !otherIdentityUsesKey) {
            deleteUnsharedSourceCache.run(sourceType, sourceKey);
          }
        }
        for (const run of runUpdates) {
          updateRunCopies.run(JSON.stringify(run.input ?? {}), JSON.stringify(run.summary ?? {}), nowDate.toISOString(), run.id);
        }
        refreshImportRetentionCacheOwners(candidate.id);
        recordRedaction.run(randomUUID(), candidate.id, JSON.stringify({ retainedSourceIdCount: privacySafeSourceEvidence.length }), nowDate.toISOString());
        redactedCandidates += 1;
      }
      return {
        redactedCandidates,
        redactedEvidenceRows,
        skippedCandidates,
        skippedReason: eligibleForPage.length > eligibleBatch.length
          ? "batch-limit-reached"
          : pageCandidates.length >= maxCandidatesPerScan ? "scan-page-limit-reached" : "",
        scannedCandidates: pageCandidates.length,
      };
      };
    })();
    if (typeof applyRedactions !== "function") return applyRedactions;
    return db.transaction(() => applyRedactions()).immediate();
  }

  function withTransaction(callback) {
    return db.transaction(callback)();
  }

  function publicationSnapshot(candidates) {
    const candidateSnapshots = candidates.map((candidate) => ({
      id: candidate.id,
      fields: Object.fromEntries(["status", "publishedShowId", "preparedRecord", "coverStage", "reviewedAt", "reviewedBy", "lastError"].map((key) => [key, candidate[key]])),
      identities: listIdentities(candidate.id),
    }));
    const submissions = candidates.flatMap((candidate) => listLinkedSubmissionsForCandidate.all(candidate.id).map((submission) => ({
      id: submission.id,
      candidateId: candidate.id,
      fields: {
        status: submission.status,
        reviewedBy: submission.reviewed_by || "",
        reviewedAt: submission.reviewed_at || null,
        importResolvedShowId: submission.import_resolved_show_id || "",
      },
    })));
    return JSON.parse(JSON.stringify({ schema: 2, candidates: candidateSnapshots, submissions }));
  }

  function restorePublicationSnapshot(snapshot) {
    if (![1, 2].includes(snapshot?.schema) || !Array.isArray(snapshot.candidates) || snapshot.candidates.some((item) =>
      typeof item?.id !== "string" || !item.id || !item.fields || typeof item.fields !== "object" || !Array.isArray(item.identities))) {
      throw new Error("Malformed import publication recovery snapshot.");
    }
    if (snapshot.schema === 2 && (!Array.isArray(snapshot.submissions) || snapshot.submissions.some((item) =>
      typeof item?.id !== "string" || !item.id || typeof item?.candidateId !== "string" || !item.candidateId ||
      !item.fields || typeof item.fields !== "object" || typeof item.fields.status !== "string"))) {
      throw new Error("Malformed import submission recovery snapshot.");
    }
    const restoreIdentity = db.prepare(`UPDATE catalog_import_identities SET existing_show_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE identity_type = ? AND identity_value = ? AND candidate_id = ?`);
    const restoreSubmission = db.prepare(`
      UPDATE show_submissions
      SET status = ?, reviewed_by = ?, reviewed_at = ?, import_resolved_show_id = ?
      WHERE id = ? AND import_candidate_id = ? AND status = 'accepted' AND import_resolved_show_id = ?
        AND (status <> ? OR reviewed_by <> ? OR reviewed_at IS NOT ? OR import_resolved_show_id <> ?)
    `);
    db.transaction(() => {
      for (const item of snapshot.candidates) {
        if (!getCandidate(item.id)) continue;
        const fields = Object.fromEntries(["status", "publishedShowId", "preparedRecord", "coverStage", "reviewedAt", "reviewedBy", "lastError"]
          .filter((key) => Object.hasOwn(item.fields, key)).map((key) => [key, item.fields[key]]));
        updateCandidate(item.id, fields);
        for (const identity of item.identities) restoreIdentity.run(identity.existingShowId || "", identity.identityType, identity.identityValue, item.id);
        recordEvent(item.id, "publication-recovered", "startup-recovery", { restoredStatus: fields.status });
      }
      for (const item of snapshot.submissions || []) {
        const candidate = snapshot.candidates.find((entry) => entry.id === item.candidateId);
        const publishedShowId = candidate?.fields?.preparedRecord?.id || candidate?.fields?.publishedShowId || "";
        if (!publishedShowId) continue;
        const previous = getSubmissionHandoff(item.id);
        const restored = restoreSubmission.run(
          item.fields.status,
          item.fields.reviewedBy || "",
          item.fields.reviewedAt || null,
          item.fields.importResolvedShowId || "",
          item.id,
          item.candidateId,
          publishedShowId,
          item.fields.status,
          item.fields.reviewedBy || "",
          item.fields.reviewedAt || null,
          item.fields.importResolvedShowId || "",
        );
        if (restored.changes === 1) {
          submissionEvents.record({
            submissionId: item.id,
            eventType: "publication-restored",
            actorKind: "system",
            actorLabel: "startup-recovery",
            previousStatus: previous?.status || "accepted",
            nextStatus: item.fields.status,
            candidateId: item.candidateId,
            showId: publishedShowId,
          });
        }
      }
    })();
  }

  function withImmediateTransaction(callback) {
    return db.transaction(callback).immediate();
  }

  return {
    withTransaction,
    publicationSnapshot,
    restorePublicationSnapshot,
    appendCandidateSources,
    appendFieldEvidence,
    bindIdentitiesToShow,
    claimIdentity,
    claimNextDiscoveryJob,
    claimNextJob,
    cancelActiveJobsForCandidate,
    claimSubmissionHandoff,
    completeDiscoveryJob,
    completeJob,
    compactPublishedSnapshots,
    redactExpiredClosedSubmissionCopies,
    createCandidate,
    createDiscoveryRun,
    createDiscoverySource,
    createRun,
    enqueueDiscoveryJob,
    enqueueJob,
    failDiscoveryJob,
    failJob,
    findIdentity,
    getCandidate,
    getSubmissionHandoff,
    getLatestPublishedCandidateForShow,
    getDiscoveryItem,
    getDiscoveryRun,
    getDiscoverySource,
    getRun,
    isCoverStageReferenced,
    isCoverStageInUseByWorker,
    getSourceCache,
    compactExpiredSourceCache,
    listCandidateBasics,
    listCandidates,
    listCandidateIdsByStatuses,
    listDiscoveryRuns,
    listDiscoverySources,
    listDueDiscoverySources,
    listIdentities,
    putSourceCache,
    recordEvent,
    releaseSubmissionHandoff,
    resolveSubmissionLinksForCandidate,
    linkSubmissionToCandidate,
    replaceCandidateSources: appendCandidateSources,
    selectEvidence,
    updateDiscoveryRun,
    updateDiscoverySource,
    updateCandidate,
    updateRun,
    upsertDiscoveryItem,
    withTransaction,
    withImmediateTransaction,
    withDiscoveryJobLease,
    withJobLease,
  };
}

module.exports = {
  createImportStore,
};

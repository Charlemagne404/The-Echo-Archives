const fs = require("node:fs");

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_JSON_BYTES = 16 * 1024 * 1024;
const MAX_WALK_DEPTH = 20;
const MAX_WALK_NODES = 200_000;
const MAX_JSON_FILES = 10_000;
const MAX_RUNTIME_WALK_ENTRIES = 50_000;
const MAX_RUNTIME_JSON_BYTES = 64 * 1024 * 1024;
const MAX_RUNTIME_REFERENCE_NODES = 500_000;
const AGE_BUCKET_KEYS = ["under30Days", "30To89Days", "90To179Days", "180DaysOrMore", "future", "unknown"];
const CANDIDATE_STATUSES = ["queued", "processing", "ready", "needs-review", "failed", "published", "duplicate", "rejected"];
const SUBMISSION_STATUSES = ["new", "in-review", "needs-follow-up", "accepted", "rejected"];
const JOB_STATUSES = ["queued", "retry", "processing", "completed", "failed"];
const RUN_STATUSES = ["queued", "processing", "completed", "failed"];
const JOURNAL_PHASES = ["preparing", "prepared", "restored", "committed", "unknown"];
const REQUIRED_TABLE_COLUMNS = {
  catalog_import_candidates: ["id", "status", "created_at", "updated_at", "closed_at", "submission_copies_redacted_at", "objective_json", "ai_suggestions_json", "provenance_json", "dedupe_json", "prepared_record_json", "readiness_json", "conflicts_json", "source_health_json", "locked_fields_json", "cover_stage_json", "published_show_id", "duplicate_of_candidate_id", "last_run_id"],
  show_submissions: ["id", "status", "submitted_at", "import_candidate_id", "import_resolved_show_id"],
  catalog_import_field_evidence: ["id", "candidate_id", "field_name", "value_json", "source_type", "method", "observed_at"],
  catalog_import_jobs: ["id", "candidate_id", "run_id", "status", "created_at", "completed_at"],
  catalog_import_runs: ["id", "run_type", "status", "input_json", "created_at", "completed_at"],
  catalog_import_sources: ["id", "candidate_id", "fetched_at", "raw_compacted", "payload_gzip", "payload_json", "normalized_json"],
  catalog_import_events: ["id", "candidate_id", "event_type", "payload_json", "created_at"],
  catalog_import_identities: ["candidate_id", "existing_show_id"],
  catalog_import_source_cache: ["source_type", "source_key", "payload_gzip", "normalized_json", "fetched_at", "expires_at"],
};

function tableColumns(db, tableName) {
  return new Set(db.prepare(`PRAGMA table_info(${tableName})`).all().map((column) => column.name));
}

function assertSupportedSchema(db) {
  const tableNames = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").pluck().all());
  for (const [table, requiredColumns] of Object.entries(REQUIRED_TABLE_COLUMNS)) {
    if (!tableNames.has(table)) throw new Error("The supplied database snapshot is missing required importer tables.");
    const columns = tableColumns(db, table);
    if (requiredColumns.some((column) => !columns.has(column))) {
      throw new Error("The supplied database snapshot has an unsupported importer schema.");
    }
  }
}

function parseTimestamp(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})?$/.exec(text);
  if (!match || (text.includes("T") && !match[8])) return null;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , zone] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  if (year < 1000 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
  if (day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  if (zone && /^[+-]/.test(zone)) {
    const offsetHours = Number(zone.slice(1, 3));
    const offsetMinutes = Number(zone.slice(4, 6));
    if (offsetHours > 23 || offsetMinutes > 59) return null;
  }
  const normalized = text.includes(" ") ? `${text.replace(" ", "T")}${zone ? "" : "Z"}` : text;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function emptyAgeBuckets() {
  return Object.fromEntries(AGE_BUCKET_KEYS.map((key) => [key, 0]));
}

function ageBucket(timestamp, asOfMs) {
  if (!Number.isFinite(timestamp)) return "unknown";
  const ageDays = (asOfMs - timestamp) / DAY_MS;
  if (ageDays < 0) return "future";
  if (ageDays < 30) return "under30Days";
  if (ageDays < 90) return "30To89Days";
  if (ageDays < 180) return "90To179Days";
  return "180DaysOrMore";
}

function summarizeAges(records, getTimestamp, asOfMs) {
  const counts = emptyAgeBuckets();
  let invalidDates = 0;
  for (const record of records) {
    const timestamp = parseTimestamp(getTimestamp(record));
    if (timestamp === null) invalidDates += 1;
    counts[ageBucket(timestamp, asOfMs)] += 1;
  }
  return { counts, invalidDates };
}

function summarizeStatuses(records, getStatus, allowedStatuses) {
  const counts = Object.fromEntries(allowedStatuses.map((status) => [status, 0]));
  let unknownCount = 0;
  for (const record of records) {
    const status = String(getStatus(record) || "");
    if (Object.hasOwn(counts, status)) counts[status] += 1;
    else unknownCount += 1;
  }
  return { counts, unknownCount };
}

function parseStoredJson(value, expect = "any") {
  try {
    const parsed = JSON.parse(String(value ?? ""));
    if (expect === "object" && (!parsed || typeof parsed !== "object" || Array.isArray(parsed))) return { ok: false, value: null };
    return { ok: true, value: parsed };
  } catch (_error) {
    return { ok: false, value: null };
  }
}

function collectArtifactReferences(root, { maxWorkNodes = MAX_WALK_NODES } = {}) {
  const workNodeLimit = Number.isSafeInteger(maxWorkNodes) && maxWorkNodes >= 0
    ? maxWorkNodes
    : MAX_WALK_NODES;
  const candidateIds = new Set();
  const submissionIds = new Set();
  let candidateReferenceCount = 0;
  let submissionReferenceCount = 0;
  let complete = true;
  let limitReached = false;
  let visitedNodes = 0;
  let referenceItems = 0;
  const pending = [{ value: root, key: "", depth: 0 }];
  function addStringRefs(value, add) {
    if (value === undefined || value === null || value === "") return;
    const values = Array.isArray(value) ? value : [value];
    for (let index = 0; index < values.length; index += 1) {
      if (visitedNodes + pending.length + referenceItems >= workNodeLimit) {
        complete = false;
        limitReached = true;
        break;
      }
      referenceItems += 1;
      const entry = values[index];
      if (typeof entry !== "string") {
        complete = false;
        continue;
      }
      if (entry.trim()) add(entry);
    }
  }
  const addCandidate = (id) => addStringRefs(id, (value) => { candidateReferenceCount += 1; candidateIds.add(value); });
  const addSubmission = (id) => addStringRefs(id, (value) => { submissionReferenceCount += 1; submissionIds.add(value); });
  const candidateKeys = new Set(["candidateId", "candidateIds", "candidate_id"]);
  const submissionKeys = new Set(["submissionId", "submissionIds", "sourceSubmissionId", "sourceSubmissionIds", "submission_id"]);
  function queueNode(value, key, depth) {
    if (depth > MAX_WALK_DEPTH) {
      complete = false;
      return false;
    }
    if (visitedNodes + pending.length + referenceItems >= workNodeLimit) {
      complete = false;
      limitReached = true;
      return false;
    }
    pending.push({ value, key, depth });
    return true;
  }
  while (pending.length > 0) {
    const { value, key, depth } = pending.pop();
    visitedNodes += 1;
    if (visitedNodes > workNodeLimit) {
      complete = false;
      limitReached = true;
      break;
    }
    if (depth > MAX_WALK_DEPTH) {
      complete = false;
      continue;
    }
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index += 1) {
        const item = value[index];
        if (key === "candidates" && item && typeof item === "object") addCandidate(item.id);
        if (key === "submissions" && item && typeof item === "object") addSubmission(item.id);
        if (!queueNode(value[index], key, depth + 1)) break;
      }
      continue;
    }
    if (!value || typeof value !== "object") continue;
    if (key === "candidate") addCandidate(value.id);
    for (const childKey in value) {
      if (!Object.hasOwn(value, childKey)) continue;
      const child = value[childKey];
      if (candidateKeys.has(childKey)) addCandidate(child);
      if (submissionKeys.has(childKey)) addSubmission(child);
      if (!queueNode(child, childKey, depth + 1)) break;
    }
  }
  return {
    complete,
    candidateReferenceCount,
    uniqueCandidateCount: candidateIds.size,
    submissionReferenceCount,
    uniqueSubmissionCount: submissionIds.size,
    workNodeCount: visitedNodes + referenceItems,
    limitReached,
    candidateIds,
    submissionIds,
  };
}

function createReferenceTotals() {
  return { candidateReferenceCount: 0, uniqueCandidateIds: new Set(), submissionReferenceCount: 0, uniqueSubmissionIds: new Set() };
}

function createEmptyReferences() {
  return { candidateReferenceCount: 0, candidateIds: new Set(), submissionReferenceCount: 0, submissionIds: new Set() };
}

function addReferences(totals, references) {
  totals.candidateReferenceCount += references.candidateReferenceCount;
  references.candidateIds.forEach((id) => totals.uniqueCandidateIds.add(id));
  totals.submissionReferenceCount += references.submissionReferenceCount;
  references.submissionIds.forEach((id) => totals.uniqueSubmissionIds.add(id));
}

function addReferenceSets(target, references) {
  target.candidateReferenceCount += references.candidateReferenceCount;
  references.candidateIds.forEach((id) => target.candidateIds.add(id));
  target.submissionReferenceCount += references.submissionReferenceCount;
  references.submissionIds.forEach((id) => target.submissionIds.add(id));
}

function publicReferenceCounts(totals) {
  const candidateIds = totals.uniqueCandidateIds || totals.candidateIds || new Set();
  const submissionIds = totals.uniqueSubmissionIds || totals.submissionIds || new Set();
  return {
    candidateReferenceCount: totals.candidateReferenceCount,
    uniqueCandidateCount: candidateIds.size,
    submissionReferenceCount: totals.submissionReferenceCount,
    uniqueSubmissionCount: submissionIds.size,
  };
}

function optionalStat(target) {
  try { return fs.lstatSync(target); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

module.exports = {
  AGE_BUCKET_KEYS, CANDIDATE_STATUSES, DAY_MS, JOB_STATUSES, JOURNAL_PHASES,
  MAX_JSON_BYTES, MAX_JSON_FILES, MAX_RUNTIME_JSON_BYTES, MAX_RUNTIME_REFERENCE_NODES,
  MAX_RUNTIME_WALK_ENTRIES, MAX_WALK_DEPTH, MAX_WALK_NODES, REQUIRED_TABLE_COLUMNS,
  RUN_STATUSES, SUBMISSION_STATUSES, addReferences, addReferenceSets, ageBucket,
  assertSupportedSchema, collectArtifactReferences, createEmptyReferences,
  createReferenceTotals, emptyAgeBuckets, optionalStat, parseStoredJson,
  parseTimestamp, publicReferenceCounts, summarizeAges, summarizeStatuses, tableColumns,
};

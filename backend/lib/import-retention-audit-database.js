const {
  CANDIDATE_STATUSES, JOB_STATUSES, RUN_STATUSES, SUBMISSION_STATUSES,
  assertSupportedSchema, parseStoredJson, summarizeAges, summarizeStatuses, tableColumns,
} = require("./import-retention-audit-common");

function collectDatabaseInventory(db, asOfMs) {
  const quality = { malformedJsonRecords: 0, invalidDateRecords: 0, unknownStatusRecords: 0, orphanReferenceCount: 0 };
  const candidates = db.prepare(`
    SELECT id, status, created_at, updated_at, closed_at, submission_copies_redacted_at, objective_json, ai_suggestions_json,
      provenance_json, dedupe_json, prepared_record_json, readiness_json, conflicts_json,
      source_health_json, locked_fields_json, cover_stage_json, published_show_id,
      duplicate_of_candidate_id, last_run_id
    FROM catalog_import_candidates
  `).all();
  const candidateIds = new Set(candidates.map((row) => row.id));
  const candidateStatuses = summarizeStatuses(candidates, (row) => row.status, CANDIDATE_STATUSES);
  quality.unknownStatusRecords += candidateStatuses.unknownCount;
  const candidateCreatedAges = summarizeAges(candidates, (row) => row.created_at, asOfMs);
  const candidateUpdatedAges = summarizeAges(candidates, (row) => row.updated_at, asOfMs);
  quality.invalidDateRecords += candidateCreatedAges.invalidDates + candidateUpdatedAges.invalidDates;
  const closedCandidates = candidates.filter((row) => ["duplicate", "rejected"].includes(row.status));
  const candidateClosedAges = summarizeAges(closedCandidates, (row) => row.closed_at, asOfMs);
  quality.invalidDateRecords += candidateClosedAges.invalidDates;

  let candidateJsonBytes = 0;
  const candidateObjectiveSubmissionIds = new Set();
  let candidateObjectiveSubmissionReferences = 0;
  for (const row of candidates) {
    for (const field of ["objective_json", "ai_suggestions_json", "provenance_json", "dedupe_json", "prepared_record_json", "readiness_json", "conflicts_json", "source_health_json", "locked_fields_json", "cover_stage_json"]) {
      const raw = row[field];
      candidateJsonBytes += Buffer.byteLength(String(raw ?? ""));
      const parsed = parseStoredJson(raw, field === "objective_json" ? "object" : "any");
      if (!parsed.ok) {
        quality.malformedJsonRecords += 1;
        continue;
      }
      if (field === "objective_json" && Object.hasOwn(parsed.value, "sourceSubmissionIds")) {
        if (!Array.isArray(parsed.value.sourceSubmissionIds)) {
          quality.malformedJsonRecords += 1;
          continue;
        }
        for (const id of parsed.value.sourceSubmissionIds) {
          if (typeof id !== "string" || !id.trim()) {
            quality.malformedJsonRecords += 1;
            continue;
          }
          candidateObjectiveSubmissionReferences += 1;
          candidateObjectiveSubmissionIds.add(id);
        }
      }
    }
  }

  const submissions = db.prepare(`
    SELECT id, status, submitted_at, import_candidate_id, import_resolved_show_id
    FROM show_submissions
  `).all();
  const submissionIds = new Set(submissions.map((row) => row.id));
  const submissionStatuses = summarizeStatuses(submissions, (row) => row.status, SUBMISSION_STATUSES);
  quality.unknownStatusRecords += submissionStatuses.unknownCount;
  const submissionAges = summarizeAges(submissions, (row) => row.submitted_at, asOfMs);
  quality.invalidDateRecords += submissionAges.invalidDates;
  const linkedSubmissions = submissions.filter((row) => String(row.import_candidate_id || "").trim());
  const linkedStatuses = summarizeStatuses(linkedSubmissions, (row) => row.status, SUBMISSION_STATUSES);
  const candidateSubmissionCounts = new Map();
  let orphanSubmissionCandidateLinks = 0;
  for (const row of linkedSubmissions) {
    if (!candidateIds.has(row.import_candidate_id)) {
      orphanSubmissionCandidateLinks += 1;
      quality.orphanReferenceCount += 1;
      continue;
    }
    candidateSubmissionCounts.set(row.import_candidate_id, (candidateSubmissionCounts.get(row.import_candidate_id) || 0) + 1);
  }
  let matchedObjectiveSubmissionIds = 0;
  let orphanObjectiveSubmissionIds = 0;
  for (const id of candidateObjectiveSubmissionIds) {
    if (submissionIds.has(id)) matchedObjectiveSubmissionIds += 1;
    else {
      orphanObjectiveSubmissionIds += 1;
      quality.orphanReferenceCount += 1;
    }
  }

  const evidenceColumns = tableColumns(db, "catalog_import_field_evidence");
  const provenanceAvailable = evidenceColumns.has("source_submission_id");
  const evidenceRows = db.prepare(`
    SELECT id, candidate_id, value_json, source_type, method, observed_at${provenanceAvailable ? ", source_submission_id" : ""}
    FROM catalog_import_field_evidence
  `).all();
  const evidenceAges = summarizeAges(evidenceRows, (row) => row.observed_at, asOfMs);
  quality.invalidDateRecords += evidenceAges.invalidDates;
  let submissionEvidenceRows = 0;
  let evidenceValueJsonBytes = 0;
  const evidenceSubmissionIds = new Set();
  let evidenceSubmissionReferences = 0;
  for (const row of evidenceRows) {
    evidenceValueJsonBytes += Buffer.byteLength(String(row.value_json ?? ""));
    if (!parseStoredJson(row.value_json).ok) quality.malformedJsonRecords += 1;
    if (row.source_type === "submission") submissionEvidenceRows += 1;
    if (provenanceAvailable && String(row.source_submission_id || "").trim()) {
      evidenceSubmissionReferences += 1;
      evidenceSubmissionIds.add(row.source_submission_id);
    }
  }
  let matchedEvidenceSubmissionIds = 0;
  let orphanEvidenceSubmissionIds = 0;
  for (const id of evidenceSubmissionIds) {
    if (submissionIds.has(id)) matchedEvidenceSubmissionIds += 1;
    else {
      orphanEvidenceSubmissionIds += 1;
      quality.orphanReferenceCount += 1;
    }
  }

  const jobs = db.prepare("SELECT id, candidate_id, run_id, status, created_at, completed_at FROM catalog_import_jobs").all();
  const jobStatuses = summarizeStatuses(jobs, (row) => row.status, JOB_STATUSES);
  quality.unknownStatusRecords += jobStatuses.unknownCount;
  const activeJobs = jobs.filter((row) => ["queued", "retry", "processing"].includes(row.status));
  const candidateActiveJobIds = new Set(activeJobs.map((row) => row.candidate_id).filter((id) => candidateIds.has(id)));
  const orphanJobCandidateReferences = jobs.filter((row) => !candidateIds.has(row.candidate_id)).length;
  quality.orphanReferenceCount += orphanJobCandidateReferences;
  const runs = db.prepare("SELECT id, run_type, status, input_json, created_at, completed_at FROM catalog_import_runs").all();
  const runIds = new Set(runs.map((row) => row.id));
  const runStatuses = summarizeStatuses(runs, (row) => row.status, RUN_STATUSES);
  quality.unknownStatusRecords += runStatuses.unknownCount;
  const runAges = summarizeAges(runs, (row) => row.created_at, asOfMs);
  quality.invalidDateRecords += runAges.invalidDates;
  let runInputJsonBytes = 0;
  let contentBearingSeedRuns = 0;
  let metadataOnlySubmissionRuns = 0;
  let unclassifiedSeedRuns = 0;
  for (const run of runs) {
    runInputJsonBytes += Buffer.byteLength(String(run.input_json ?? ""));
    const parsed = parseStoredJson(run.input_json, "object");
    if (!parsed.ok) {
      quality.malformedJsonRecords += 1;
      if (run.run_type === "seed") unclassifiedSeedRuns += 1;
      continue;
    }
    if (run.run_type !== "seed") continue;
    const input = parsed.value;
    const hasContentEntries = ["entries", "searchResults"].some((key) => Array.isArray(input[key]) && input[key].length > 0);
    if (hasContentEntries) contentBearingSeedRuns += 1;
    else if (input.source === "show-submission-handoff"
      && Number.isInteger(input.seedCount)
      && Object.keys(input).length === 2
      && Object.hasOwn(input, "source")
      && Object.hasOwn(input, "seedCount")) metadataOnlySubmissionRuns += 1;
    else unclassifiedSeedRuns += 1;
  }
  const jobsWithMissingRun = jobs.filter((row) => row.run_id && !runIds.has(row.run_id)).length;
  quality.orphanReferenceCount += jobsWithMissingRun;

  const sourceRows = db.prepare(`
    SELECT id, candidate_id, fetched_at, raw_compacted, payload_gzip, payload_json, normalized_json
    FROM catalog_import_sources
  `).all();
  const sourceAges = summarizeAges(sourceRows, (row) => row.fetched_at, asOfMs);
  quality.invalidDateRecords += sourceAges.invalidDates;
  for (const row of sourceRows) {
    if (!parseStoredJson(row.payload_json).ok || !parseStoredJson(row.normalized_json).ok) quality.malformedJsonRecords += 1;
  }
  const sourceCacheRows = db.prepare(`
    SELECT fetched_at, expires_at, payload_gzip, normalized_json
    FROM catalog_import_source_cache
  `).all();
  const cacheAges = summarizeAges(sourceCacheRows, (row) => row.fetched_at, asOfMs);
  quality.invalidDateRecords += cacheAges.invalidDates;
  let expiredSourceCacheBodies = 0;
  let sourceCacheBodiesWithoutExpiry = 0;
  for (const row of sourceCacheRows) {
    if (!parseStoredJson(row.normalized_json).ok) quality.malformedJsonRecords += 1;
    if (row.payload_gzip !== null && row.payload_gzip !== undefined) {
      const expiresAt = parseTimestamp(row.expires_at);
      if (expiresAt === null) {
        sourceCacheBodiesWithoutExpiry += 1;
        quality.invalidDateRecords += 1;
      }
      else if (expiresAt <= asOfMs) expiredSourceCacheBodies += 1;
    }
  }

  const events = db.prepare("SELECT id, candidate_id, payload_json, created_at FROM catalog_import_events").all();
  const eventAges = summarizeAges(events, (row) => row.created_at, asOfMs);
  quality.invalidDateRecords += eventAges.invalidDates;
  let eventPayloadJsonBytes = 0;
  for (const row of events) {
    eventPayloadJsonBytes += Buffer.byteLength(String(row.payload_json ?? ""));
    if (!parseStoredJson(row.payload_json).ok) quality.malformedJsonRecords += 1;
  }
  const identities = db.prepare("SELECT candidate_id, existing_show_id FROM catalog_import_identities").all();
  const identitiesByCandidate = new Set(identities.map((row) => row.candidate_id).filter((id) => candidateIds.has(id)));
  const orphanIdentityCandidateReferences = identities.filter((row) => row.candidate_id && !candidateIds.has(row.candidate_id)).length;
  quality.orphanReferenceCount += orphanIdentityCandidateReferences;
  const duplicateReferences = new Set(candidates.map((row) => row.duplicate_of_candidate_id).filter((id) => id && candidateIds.has(id)));
  const missingDuplicateReferences = candidates.filter((row) => row.duplicate_of_candidate_id && !candidateIds.has(row.duplicate_of_candidate_id)).length;
  quality.orphanReferenceCount += missingDuplicateReferences;

  const candidateSourceCounts = new Set(sourceRows.map((row) => row.candidate_id).filter((id) => candidateIds.has(id)));
  const candidateEvidenceCounts = new Set(evidenceRows.map((row) => row.candidate_id).filter((id) => candidateIds.has(id)));
  const candidateEventCounts = new Set(events.map((row) => row.candidate_id).filter((id) => candidateIds.has(id)));
  const candidateWithLastRunId = new Set(candidates.map((row) => row.last_run_id).filter((id) => id && runIds.has(id)));
  const missingLastRunIdCount = candidates.filter((row) => row.last_run_id && !runIds.has(row.last_run_id)).length;
  quality.orphanReferenceCount += missingLastRunIdCount;

  return {
    candidates: {
      total: candidates.length,
      byStatus: candidateStatuses.counts,
      unknownStatusCount: candidateStatuses.unknownCount,
      ageByCreatedAt: candidateCreatedAges.counts,
      idleAgeByUpdatedAt: candidateUpdatedAges.counts,
      closedByAge: candidateClosedAges.counts,
      submissionCopiesRedactedCount: candidates.filter((row) => Boolean(row.submission_copies_redacted_at)).length,
      jsonPayloadBytes: candidateJsonBytes,
      sourceSubmissionReferences: {
        referenceCount: candidateObjectiveSubmissionReferences,
        uniqueSubmissionCount: candidateObjectiveSubmissionIds.size,
        matchedSubmissionCount: matchedObjectiveSubmissionIds,
        missingSubmissionCount: orphanObjectiveSubmissionIds,
      },
      dependencyCounts: {
        withLinkedSubmissions: candidateSubmissionCounts.size,
        withActiveJobs: candidateActiveJobIds.size,
        withPublishedShowReference: candidates.filter((row) => String(row.published_show_id || "").trim()).length,
        publishedStatus: candidateStatuses.counts.published,
        referencedByAnotherCandidate: duplicateReferences.size,
        withIdentityRows: identitiesByCandidate.size,
        withSourceSnapshots: candidateSourceCounts.size,
        withFieldEvidence: candidateEvidenceCounts.size,
        withEvents: candidateEventCounts.size,
        withExistingLastRunId: candidateWithLastRunId.size,
      },
    },
    submissions: {
      total: submissions.length,
      byStatus: submissionStatuses.counts,
      ageBySubmittedAt: submissionAges.counts,
      linkedToCandidate: linkedSubmissions.length,
      linkedByStatus: linkedStatuses.counts,
      orphanCandidateLinkCount: orphanSubmissionCandidateLinks,
      withResolvedShowReference: submissions.filter((row) => String(row.import_resolved_show_id || "").trim()).length,
    },
    fieldEvidence: {
      total: evidenceRows.length,
      submissionOriginRows: submissionEvidenceRows,
      sourceSubmissionProvenanceAvailable: provenanceAvailable,
      ...(provenanceAvailable ? {
        rowsWithSourceSubmissionId: evidenceRows.filter((row) => String(row.source_submission_id || "").trim()).length,
        rowsWithoutSourceSubmissionId: evidenceRows.filter((row) => !String(row.source_submission_id || "").trim()).length,
        sourceSubmissionReferences: {
          referenceCount: evidenceSubmissionReferences,
          uniqueSubmissionCount: evidenceSubmissionIds.size,
          matchedSubmissionCount: matchedEvidenceSubmissionIds,
          missingSubmissionCount: orphanEvidenceSubmissionIds,
        },
      } : {}),
      valueJsonBytes: evidenceValueJsonBytes,
      ageByObservedAt: evidenceAges.counts,
    },
    jobs: {
      total: jobs.length,
      byStatus: jobStatuses.counts,
      activeCount: activeJobs.length,
      activeCandidateCount: candidateActiveJobIds.size,
      orphanCandidateReferenceCount: orphanJobCandidateReferences,
      orphanRunReferenceCount: jobsWithMissingRun,
    },
    runs: {
      total: runs.length,
      byStatus: runStatuses.counts,
      ageByCreatedAt: runAges.counts,
      inputJsonBytes: runInputJsonBytes,
      contentBearingSeedRuns,
      metadataOnlySubmissionRuns,
      unclassifiedSeedRuns,
    },
    sourceSnapshots: {
      total: sourceRows.length,
      rawBodiesRetained: sourceRows.filter((row) => row.payload_gzip !== null && row.payload_gzip !== undefined).length,
      markedCompacted: sourceRows.filter((row) => Boolean(row.raw_compacted)).length,
      ageByFetchedAt: sourceAges.counts,
    },
    sourceCache: {
      total: sourceCacheRows.length,
      rawBodiesRetained: sourceCacheRows.filter((row) => row.payload_gzip !== null && row.payload_gzip !== undefined).length,
      expiredRawBodies: expiredSourceCacheBodies,
      rawBodiesWithoutValidExpiry: sourceCacheBodiesWithoutExpiry,
      ageByFetchedAt: cacheAges.counts,
    },
    events: {
      total: events.length,
      payloadJsonBytes: eventPayloadJsonBytes,
      ageByCreatedAt: eventAges.counts,
    },
    identities: {
      total: identities.length,
      linkedToCandidate: identities.filter((row) => row.candidate_id).length,
      linkedToShow: identities.filter((row) => String(row.existing_show_id || "").trim()).length,
      orphanCandidateReferenceCount: orphanIdentityCandidateReferences,
    },
    quality,
  };
}

module.exports = { collectDatabaseInventory };

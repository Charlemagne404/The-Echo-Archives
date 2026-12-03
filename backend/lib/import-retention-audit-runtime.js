const fs = require("node:fs");
const path = require("node:path");
const {
  AGE_BUCKET_KEYS, JOURNAL_PHASES, MAX_JSON_BYTES, MAX_JSON_FILES, MAX_RUNTIME_JSON_BYTES,
  MAX_RUNTIME_REFERENCE_NODES, MAX_RUNTIME_WALK_ENTRIES, MAX_WALK_DEPTH, MAX_WALK_NODES,
  addReferences, addReferenceSets, ageBucket, collectArtifactReferences,
  createEmptyReferences, createReferenceTotals, emptyAgeBuckets, optionalStat, publicReferenceCounts,
} = require("./import-retention-audit-common");
const { readManifest: readCatalogPublicationManifest } = require("../../tools/lib/catalog-publication-transaction");
const { hashValue } = require("./import/publisher-hash");

function isRecord(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function hasOnlyKeys(value, allowedKeys) {
  return isRecord(value) && Object.keys(value).every((key) => allowedKeys.includes(key));
}

function hasValidRedactionDigest(value) {
  if (!/^[0-9a-f]{64}$/.test(String(value?.retentionRedactedSha256 || ""))) return false;
  const content = { ...value };
  delete content.retentionRedactedSha256;
  return hashValue(content) === value.retentionRedactedSha256;
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isStringList(value, { allowEmpty = true } = {}) {
  return Array.isArray(value) && (allowEmpty || value.length > 0) && value.every(isNonEmptyString);
}

function isRedactedValue(value) {
  return hasOnlyKeys(value, ["redacted", "redactedAt", "originalContentSha256"])
    && value.redacted === true
    && isNonEmptyString(value.redactedAt)
    && /^[0-9a-f]{64}$/.test(String(value.originalContentSha256 || ""));
}

function isValidExistingUpdates(value, redactedPlan) {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  return value.every((update) => {
    if (!hasOnlyKeys(update, ["showId", "title", "objectiveUpdate"])
      || !isNonEmptyString(update.showId)
      || !isNonEmptyString(update.title)) return false;
    if (!Object.hasOwn(update, "objectiveUpdate")) return true;
    return typeof update.objectiveUpdate === "string"
      || (redactedPlan && isRedactedValue(update.objectiveUpdate));
  });
}

function isPublisherArtifact(category, relativePath, value) {
  if (!isRecord(value)) return false;
  if (category === "plans") {
    const planKeys = [
      "schemaVersion", "planId", "createdAt", "createdBy", "operationPolicy", "target",
      "packageSha256", "sourceArchiveSha256", "noOpExcluded", "seedRunId", "packageInput",
      "counts", "entries", "approvalSha256", "retentionRedactedAt", "retentionOriginalSha256",
      "retentionRedactedEntryCount", "retentionRedactedSha256",
    ];
    const packageInputKeys = ["packageVersion", "sourceArchiveSha256", "publicationPolicy", "noOpExcluded", "existingUpdates", "searchResults"];
    if (!hasOnlyKeys(value, planKeys) || !hasOnlyKeys(value.packageInput, packageInputKeys)
      || (value.target !== undefined && !hasOnlyKeys(value.target, [
        "environment", "databasePath", "runtimeOverlay", "plannedReleaseId", "siteUrl",
      ]))
      || (value.packageInput.publicationPolicy !== undefined
        && (!isRecord(value.packageInput.publicationPolicy) || Object.keys(value.packageInput.publicationPolicy).length > 0))
      || !isValidExistingUpdates(value.packageInput.existingUpdates, Boolean(value.retentionRedactedAt))
      ) return false;
    if (value.retentionRedactedAt) {
      return hasValidRedactionDigest(value)
        && value.schemaVersion === 1
        && isNonEmptyString(value.operationPolicy)
        && isNonEmptyString(value.planId)
        && isNonEmptyString(value.approvalSha256)
        && /^[0-9a-f]{64}$/.test(String(value.retentionOriginalSha256 || ""))
        && value.retentionOriginalSha256 === value.approvalSha256
        && Array.isArray(value.entries)
        && isRecord(value.packageInput)
        && Array.isArray(value.packageInput.searchResults)
        && value.packageInput.searchResults.length === value.entries.length
        && value.entries.every((entry, index) => {
          if (entry?.redacted !== true) {
            return isRecord(entry)
              && isNonEmptyString(entry.entryId)
              && isStringList(entry.submissionIds, { allowEmpty: false })
              && Object.hasOwn(entry, "candidate")
              && (entry.candidate === null || (isRecord(entry.candidate) && isNonEmptyString(entry.candidate.id)));
          }
          const packageEntry = value.packageInput.searchResults[index];
          return isRecord(entry.candidate)
            && isNonEmptyString(entry.candidate.id)
            && /^[0-9a-f]{64}$/.test(String(entry.originalContentSha256 || ""))
            && Array.isArray(entry.submissionIdSha256s)
            && entry.submissionIdSha256s.every((item) => /^[0-9a-f]{64}$/.test(String(item)))
            && isRecord(packageEntry)
            && packageEntry.redacted === true
            && /^[0-9a-f]{64}$/.test(String(packageEntry.originalContentSha256 || ""))
            && Array.isArray(packageEntry.submissionIdSha256s)
            && packageEntry.submissionIdSha256s.every((item) => /^[0-9a-f]{64}$/.test(String(item)));
        });
    }
    return value.schemaVersion === 1
      && Array.isArray(value.entries)
      && value.entries.length > 0
      && isRecord(value.packageInput)
      && Array.isArray(value.packageInput.searchResults)
      && value.packageInput.searchResults.length === value.entries.length
      && value.entries.every((entry) => isRecord(entry)
        && isNonEmptyString(entry.entryId)
        && isStringList(entry.submissionIds, { allowEmpty: false })
        && Object.hasOwn(entry, "candidate")
        && (entry.candidate === null || (isRecord(entry.candidate) && isNonEmptyString(entry.candidate.id))));
  }
  if (category === "approvals") {
    return hasOnlyKeys(value, ["planId", "planHash", "actor", "authorizedAt", "reviewFacts", "factualReviewer", "reviewStamps"])
      && Array.isArray(value.reviewStamps)
      && value.reviewStamps.every((stamp) => hasOnlyKeys(stamp, ["candidateId", "reviewedAt", "inputRevision"])
        && isNonEmptyString(stamp.candidateId));
  }
  if (category === "receipts") {
    if (relativePath.startsWith(`public-verification${path.sep}`)) {
      return hasOnlyKeys(value, [
        "verificationId", "receiptId", "checkedAt", "status", "endpoint", "httpStatus", "bodySha256",
        "expectedShowIds", "foundShowIds", "contentMismatches", "expectedRecordHashes", "error",
        "retentionRedactedAt", "retentionOriginalSha256", "retentionRedactedSha256",
      ])
        && isNonEmptyString(value.verificationId)
        && isNonEmptyString(value.receiptId)
        && isNonEmptyString(value.checkedAt)
        && (value.error === undefined || typeof value.error === "string")
        && isStringList(value.expectedShowIds)
        && (value.retentionRedactedAt
          ? hasValidRedactionDigest(value) && /^[0-9a-f]{64}$/.test(String(value.retentionOriginalSha256 || ""))
          : true);
    }
    return hasOnlyKeys(value, [
      "receiptId", "attemptId", "planId", "planSha256", "packageSha256", "environment", "plannedReleaseId",
      "appliedReleaseId", "transactionPolicy", "authorizedBy", "factualReviewer", "authorizedAt", "reviewedCandidateIds",
      "startedAt", "completedAt", "recoveredFromPublicationEvents", "catalogueWrite", "verification", "candidates",
      "error", "publicSiteVerification", "retentionRedactedAt", "retentionOriginalSha256", "retentionRedactedSha256",
    ])
      && isNonEmptyString(value.receiptId)
      && Array.isArray(value.candidates)
      && (value.error === undefined || typeof value.error === "string")
      && (value.catalogueWrite === undefined || (
        hasOnlyKeys(value.catalogueWrite, ["status", "showIds", "buildCount", "error"])
        && (value.catalogueWrite.error === undefined || typeof value.catalogueWrite.error === "string")
      ))
      && (value.verification === undefined || hasOnlyKeys(value.verification, [
        "status", "checkedAt", "showIds", "errors", "runtimeSource", "generatedArtifacts", "liveProcessCatalog", "publicRecordHashes",
      ]) && (value.verification.errors === undefined || isStringList(value.verification.errors)))
      && (value.publicSiteVerification === undefined || (
        hasOnlyKeys(value.publicSiteVerification, ["status", "checkedAt", "showIds", "errors"])
        && (value.publicSiteVerification.errors === undefined || isStringList(value.publicSiteVerification.errors))
      ))
      && (value.retentionRedactedAt
        ? hasValidRedactionDigest(value) && /^[0-9a-f]{64}$/.test(String(value.retentionOriginalSha256 || ""))
        : true)
      && value.candidates.every((candidate) => candidate?.redacted === true
        ? hasOnlyKeys(candidate, [
          "redacted", "redactedAt", "candidateId", "action", "status", "originalContentSha256", "submissionIdSha256s",
        ])
          && /^[0-9a-f]{64}$/.test(String(candidate.originalContentSha256 || ""))
          && (candidate.candidateId === "" || isNonEmptyString(candidate.candidateId))
          && Array.isArray(candidate.submissionIdSha256s)
          && candidate.submissionIdSha256s.every((item) => /^[0-9a-f]{64}$/.test(String(item)))
        : isRecord(candidate)
          && typeof candidate.candidateId === "string"
          && isNonEmptyString(candidate.entryId)
          && isStringList(candidate.submissionIds, { allowEmpty: false }));
  }
  if (category === "reviews") {
    return hasOnlyKeys(value, [
      "reviewId", "priorPlanId", "priorPlanSha256", "reviewedBy", "authorizedBy", "reviewedAt", "decisions",
      "retentionRedactedAt", "retentionOriginalSha256", "retentionRedactedSha256",
    ])
      && isNonEmptyString(value.reviewId)
      && Array.isArray(value.decisions)
      && (value.retentionRedactedAt
        ? hasValidRedactionDigest(value) && /^[0-9a-f]{64}$/.test(String(value.retentionOriginalSha256 || ""))
        : true)
      && value.decisions.every((decision) => decision?.redacted === true
        ? hasOnlyKeys(decision, ["redacted", "redactedAt", "candidateId", "status", "originalContentSha256", "submissionIdSha256"])
          && /^[0-9a-f]{64}$/.test(String(decision.originalContentSha256 || ""))
          && isNonEmptyString(decision.candidateId)
          && /^[0-9a-f]{64}$/.test(String(decision.submissionIdSha256 || ""))
        : isRecord(decision) && isNonEmptyString(decision.submissionId));
  }
  return false;
}

function isRecoveryData(value) {
  if (!isRecord(value) || ![1, 2].includes(value.schema) || !Array.isArray(value.candidates)) return false;
  const validCandidates = value.candidates.every((candidate) => isRecord(candidate)
    && isNonEmptyString(candidate.id)
    && isRecord(candidate.fields)
    && Array.isArray(candidate.identities)
    && candidate.identities.every((identity) => isRecord(identity)
      && isNonEmptyString(identity.identityType)
      && isNonEmptyString(identity.identityValue)
      && typeof identity.candidateId === "string"));
  if (!validCandidates) return false;
  if (value.schema === 2 && !Array.isArray(value.submissions)) return false;
  if (Object.hasOwn(value, "submissions") && (!Array.isArray(value.submissions) || value.submissions.some((submission) =>
    !isRecord(submission)
    || !isNonEmptyString(submission.id)
    || !isNonEmptyString(submission.candidateId)
    || !isRecord(submission.fields)
    || typeof submission.fields.status !== "string"))) return false;
  return true;
}

function makeScanBudget(options = {}) {
  const limit = (name, fallback) => Number.isSafeInteger(options[name]) && options[name] >= 0
    ? options[name]
    : fallback;
  return {
    maxWalkEntries: limit("maxWalkEntries", MAX_RUNTIME_WALK_ENTRIES),
    maxJsonFiles: limit("maxJsonFiles", MAX_JSON_FILES),
    maxJsonBytes: limit("maxJsonBytes", MAX_RUNTIME_JSON_BYTES),
    maxReferenceNodes: limit("maxReferenceNodes", MAX_RUNTIME_REFERENCE_NODES),
    walkEntriesInspected: 0,
    jsonFilesInspected: 0,
    jsonBytesInspected: 0,
    referenceNodesInspected: 0,
    limitReached: false,
    limitReason: "",
  };
}

function markScanLimit(budget, reason) {
  if (budget.limitReached) return;
  budget.limitReached = true;
  budget.limitReason = reason;
}

function reserveJsonRead(stat, budget) {
  if (budget.limitReached) return false;
  if (budget.jsonFilesInspected >= budget.maxJsonFiles) {
    markScanLimit(budget, "json-file-limit");
    return false;
  }
  if (budget.jsonBytesInspected + stat.size > budget.maxJsonBytes) {
    markScanLimit(budget, "json-byte-limit");
    return false;
  }
  budget.jsonFilesInspected += 1;
  budget.jsonBytesInspected += stat.size;
  return true;
}

function reserveWalkEntries(count, budget) {
  if (budget.limitReached || !Number.isSafeInteger(count) || count < 0
    || budget.walkEntriesInspected + count > budget.maxWalkEntries) {
    markScanLimit(budget, "walk-entry-limit");
    return false;
  }
  budget.walkEntriesInspected += count;
  return true;
}

function visitDirectoryEntries(directory, quality, budget, visit) {
  if (budget.limitReached) return false;
  let handle;
  try { handle = fs.opendirSync(directory, { bufferSize: 64 }); } catch (_error) {
    quality.unsafeEntries += 1;
    return false;
  }
  let complete = true;
  try {
    while (!budget.limitReached) {
      const entry = handle.readSync();
      if (!entry) break;
      if (!reserveWalkEntries(1, budget)) {
        complete = false;
        break;
      }
      visit(entry);
    }
    if (budget.limitReached) complete = false;
  } catch (_error) {
    quality.unsafeEntries += 1;
    complete = false;
  } finally {
    try { handle.closeSync(); } catch (_error) { /* The directory may have closed at EOF. */ }
  }
  return complete;
}

function scanJsonDirectory(root, category, asOfMs, quality, budget, artifactFiles, receiptReferences) {
  const result = { fileCount: 0, bytes: 0, ageByModifiedAt: emptyAgeBuckets(), references: createEmptyReferences() };
  const rootStat = optionalStat(root);
  if (!rootStat) return result;
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    quality.unsafeEntries += 1;
    return result;
  }
  const pending = [{ directory: root, depth: 0 }];
  while (pending.length > 0 && !budget.limitReached) {
    const { directory, depth } = pending.pop();
    if (depth > MAX_WALK_DEPTH) {
      quality.unsafeEntries += 1;
      continue;
    }
    visitDirectoryEntries(directory, quality, budget, (entry) => {
      const target = path.join(directory, entry.name);
      let stat;
      try { stat = fs.lstatSync(target); } catch (_error) { quality.unsafeEntries += 1; return; }
      if (stat.isSymbolicLink()) {
        quality.unsafeEntries += 1;
        return;
      }
      if (stat.isDirectory()) {
        pending.push({ directory: target, depth: depth + 1 });
        return;
      }
      if (!stat.isFile()) {
        quality.unsafeEntries += 1;
        return;
      }
      if (!entry.name.toLowerCase().endsWith(".json")) {
        quality.unclassifiedFiles += 1;
        return;
      }
      if (stat.size > MAX_JSON_BYTES) {
        quality.unclassifiedFiles += 1;
        return;
      }
      if (!reserveJsonRead(stat, budget)) {
        return;
      }
      let parsed;
      try { parsed = JSON.parse(fs.readFileSync(target, "utf8")); } catch (_error) {
        quality.malformedJsonRecords += 1;
        return;
      }
      result.fileCount += 1;
      result.bytes += stat.size;
      result.ageByModifiedAt[ageBucket(stat.mtimeMs, asOfMs)] += 1;
      const remainingReferenceNodes = Math.max(0, budget.maxReferenceNodes - budget.referenceNodesInspected);
      if (remainingReferenceNodes === 0) {
        markScanLimit(budget, "reference-node-limit");
        return;
      }
      const references = collectArtifactReferences(parsed, {
        maxWorkNodes: Math.min(MAX_WALK_NODES, remainingReferenceNodes),
      });
      budget.referenceNodesInspected += references.workNodeCount;
      const relativePath = path.relative(root, target);
      if (!isPublisherArtifact(category, relativePath, parsed) || !references.complete) quality.unclassifiedFiles += 1;
      else {
        if (category === "receipts") {
          const isPublicVerification = relativePath.startsWith(`public-verification${path.sep}`);
          if (isPublicVerification) receiptReferences.publicVerification.add(parsed.receiptId);
          else receiptReferences.known.add(parsed.receiptId);
        }
        if (artifactFiles) {
          artifactFiles.push({
            category,
            path: target,
            relativePath,
            receiptId: category === "receipts" && isNonEmptyString(parsed.receiptId) ? parsed.receiptId : "",
            candidateIds: [...references.candidateIds],
            submissionIds: [...references.submissionIds],
          });
        }
      }
      addReferenceSets(result.references, references);
      if (budget.referenceNodesInspected >= budget.maxReferenceNodes) markScanLimit(budget, "reference-node-limit");
    });
  }
  return result;
}

function scanJournalDirectory(runtimeRoot, relativeDirectory, asOfMs, quality, budget) {
  const directory = path.join(runtimeRoot, relativeDirectory);
  const stat = optionalStat(directory);
  if (!stat) return null;
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    quality.unsafeEntries += 1;
    return { state: "unsafe", phase: "unknown", mayRequireRecovery: true, references: createEmptyReferences(), fileCount: 0, backupBytes: 0, backupFileCount: 0 };
  }
  const manifestPath = path.join(directory, "manifest.json");
  const manifestStat = optionalStat(manifestPath);
  if (!manifestStat || !manifestStat.isFile() || manifestStat.isSymbolicLink() || manifestStat.size > MAX_JSON_BYTES) {
    quality.unsafeEntries += 1;
    return { state: "unreadable", phase: "unknown", mayRequireRecovery: true, references: createEmptyReferences(), fileCount: 0, backupBytes: 0, backupFileCount: 0 };
  }
  if (!reserveJsonRead(manifestStat, budget)) {
    return { state: "unreadable", phase: "unknown", mayRequireRecovery: true, references: createEmptyReferences(), fileCount: 0, backupBytes: 0, backupFileCount: 0 };
  }
  let manifest;
  try { manifest = readCatalogPublicationManifest(runtimeRoot, directory); } catch (_error) {
    quality.malformedJsonRecords += 1;
    return { state: "malformed", phase: "unknown", mayRequireRecovery: true, references: createEmptyReferences(), fileCount: 0, backupBytes: 0, backupFileCount: 0 };
  }
  if (Object.hasOwn(manifest, "recoveryData") && manifest.recoveryData !== null && !isRecoveryData(manifest.recoveryData)) {
    quality.malformedJsonRecords += 1;
    return { state: "malformed", phase: "unknown", mayRequireRecovery: true, references: createEmptyReferences(), fileCount: 0, backupBytes: 0, backupFileCount: 0 };
  }
  if (!reserveWalkEntries(manifest.files.length + manifest.absentDirectories.length, budget)) {
    return { state: "unreadable", phase: "unknown", mayRequireRecovery: true, references: createEmptyReferences(), fileCount: 0, backupBytes: 0, backupFileCount: 0 };
  }
  let backupBytes = 0;
  let backupFileCount = 0;
  const actualBackupNames = new Set();
  let unexpectedEntries = 0;
  let fileCount = 0;
  visitDirectoryEntries(directory, quality, budget, (entry) => {
    fileCount += 1;
    const name = entry.name;
    if (name === "manifest.json" || name === "legacy-source.json") return;
    const target = path.join(directory, name);
    let fileStat;
    try { fileStat = fs.lstatSync(target); } catch (_error) { quality.unsafeEntries += 1; return; }
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
      quality.unsafeEntries += 1;
      return;
    }
    if (/^\d+\.bin$/.test(name)) {
      backupBytes += fileStat.size;
      backupFileCount += 1;
      actualBackupNames.add(name);
    }
    else unexpectedEntries += 1;
  });
  if (budget.limitReached) {
    return { state: "unreadable", phase: "unknown", mayRequireRecovery: true, references: createEmptyReferences(), fileCount, backupBytes, backupFileCount };
  }
  const expectedBackupNames = new Set(manifest.files.map((file, index) => {
    if (!file || file.backup !== `${index}.bin`) quality.malformedJsonRecords += 1;
    return `${index}.bin`;
  }));
  if ([...expectedBackupNames].some((name) => !actualBackupNames.has(name)) || [...actualBackupNames].some((name) => !expectedBackupNames.has(name))) {
    quality.malformedJsonRecords += 1;
  }
  quality.unclassifiedFiles += unexpectedEntries;
  const phase = JOURNAL_PHASES.includes(manifest.phase) ? manifest.phase : "unknown";
  if (phase === "unknown") quality.unclassifiedFiles += 1;
  const remainingReferenceNodes = Math.max(0, budget.maxReferenceNodes - budget.referenceNodesInspected);
  if (remainingReferenceNodes === 0) {
    markScanLimit(budget, "reference-node-limit");
    return { state: "unreadable", phase: "unknown", mayRequireRecovery: true, references: createEmptyReferences(), fileCount, backupBytes, backupFileCount };
  }
  const references = collectArtifactReferences(manifest.recoveryData || {}, {
    maxWorkNodes: Math.min(MAX_WALK_NODES, remainingReferenceNodes),
  });
  budget.referenceNodesInspected += references.workNodeCount;
  if (!references.complete) quality.unclassifiedFiles += 1;
  if (budget.referenceNodesInspected >= budget.maxReferenceNodes) markScanLimit(budget, "reference-node-limit");
  const hasRecoveryData = Object.hasOwn(manifest, "recoveryData") && manifest.recoveryData !== null;
  const mayRequireRecovery = phase !== "committed" || hasRecoveryData;
  return {
    state: "read",
    phase,
    mayRequireRecovery,
    hasRecoveryData,
    referenceCounts: publicReferenceCounts(references),
    references,
    fileCount,
    backupFileCount,
    backupBytes,
    modifiedAgeBucket: ageBucket(manifestStat.mtimeMs, asOfMs),
  };
}

function scanRuntimeArtifacts(runtimeRoot, asOfMs, options = {}) {
  const { includeReferenceIds = false, includeArtifactFiles = false } = options;
  const budget = makeScanBudget(options);
  const quality = { malformedJsonRecords: 0, invalidDateRecords: 0, unsafeEntries: 0, unclassifiedFiles: 0 };
  const stagingRoot = path.join(runtimeRoot, "import-staging");
  const stagingStat = optionalStat(stagingRoot);
  const stagingRootSafe = !stagingStat || (stagingStat.isDirectory() && !stagingStat.isSymbolicLink());
  if (!stagingRootSafe) quality.unsafeEntries += 1;
  const publisherRoot = path.join(runtimeRoot, "import-staging", "echo-publisher");
  const publisherStat = stagingRootSafe ? optionalStat(publisherRoot) : null;
  if (publisherStat && (!publisherStat.isDirectory() || publisherStat.isSymbolicLink())) quality.unsafeEntries += 1;
  const knownCategories = ["plans", "approvals", "receipts", "reviews"];
  const categoryRoots = new Map(knownCategories.map((category) => [category, path.join(publisherRoot, category)]));
  if (publisherStat?.isDirectory() && !publisherStat.isSymbolicLink()) {
    visitDirectoryEntries(publisherRoot, quality, budget, (entry) => {
      if (!knownCategories.includes(entry.name)) quality.unclassifiedFiles += 1;
    });
  }
  const publisherByDirectory = {};
  const publisherTotals = createReferenceTotals();
  let publisherFileCount = 0;
  let publisherBytes = 0;
  const publisherAges = emptyAgeBuckets();
  const publisherArtifactFiles = includeArtifactFiles ? [] : null;
  const receiptReferences = { known: new Set(), publicVerification: new Set() };
  for (const [category, directory] of (publisherStat?.isDirectory() && !publisherStat.isSymbolicLink() ? categoryRoots : [])) {
    if (budget.limitReached) break;
    const scanned = scanJsonDirectory(directory, category, asOfMs, quality, budget, publisherArtifactFiles, receiptReferences);
    publisherByDirectory[category] = {
      fileCount: scanned.fileCount,
      bytes: scanned.bytes,
      ageByModifiedAt: scanned.ageByModifiedAt,
      references: publicReferenceCounts(scanned.references),
    };
    publisherFileCount += scanned.fileCount;
    publisherBytes += scanned.bytes;
    for (const key of AGE_BUCKET_KEYS) publisherAges[key] += scanned.ageByModifiedAt[key];
    addReferences(publisherTotals, scanned.references);
  }
  receiptReferences.publicVerification.forEach((receiptId) => {
    if (!receiptReferences.known.has(receiptId)) quality.unclassifiedFiles += 1;
  });

  const journals = [
    ...(stagingRootSafe ? [scanJournalDirectory(runtimeRoot, path.join("import-staging", ".echo-catalog-transaction"), asOfMs, quality, budget)] : []),
    scanJournalDirectory(runtimeRoot, ".echo-catalog-transaction", asOfMs, quality, budget),
  ].filter(Boolean);
  const recoveryTotals = createReferenceTotals();
  journals.forEach((journal) => { if (journal.references) addReferences(recoveryTotals, journal.references); });
  const markerPath = path.join(runtimeRoot, "import-staging", ".echo-catalog-transaction-legacy.json");
  const markerStat = stagingRootSafe ? optionalStat(markerPath) : null;
  let legacyJournalMarkerPresent = Boolean(markerStat);
  if (markerStat) {
    if (!markerStat.isFile() || markerStat.isSymbolicLink() || markerStat.size > MAX_JSON_BYTES) quality.unsafeEntries += 1;
    else if (reserveJsonRead(markerStat, budget)) {
      try {
        const marker = JSON.parse(fs.readFileSync(markerPath, "utf8"));
        if (marker.schema !== 1 || !/^[0-9a-f]{64}$/.test(String(marker.fingerprint || ""))) quality.malformedJsonRecords += 1;
      } catch (_error) { quality.malformedJsonRecords += 1; }
    }
  }
  const journalByPhase = Object.fromEntries(JOURNAL_PHASES.map((phase) => [phase, 0]));
  journals.forEach((journal) => { journalByPhase[journal.phase] = (journalByPhase[journal.phase] || 0) + 1; });
  const inventory = {
    publisherRootPresent: Boolean(publisherStat),
    publisherArtifacts: {
      fileCount: publisherFileCount,
      jsonBytes: publisherBytes,
      ageByModifiedAt: publisherAges,
      byDirectory: publisherByDirectory,
      references: publicReferenceCounts(publisherTotals),
    },
    publicationRecovery: {
      journalCount: journals.length,
      byPhase: journalByPhase,
      withRecoveryData: journals.filter((journal) => journal.hasRecoveryData).length,
      mayRequireRecoveryCount: journals.filter((journal) => journal.mayRequireRecovery).length,
      backupFileCount: journals.reduce((sum, journal) => sum + journal.backupFileCount, 0),
      backupBytes: journals.reduce((sum, journal) => sum + journal.backupBytes, 0),
      references: publicReferenceCounts(recoveryTotals),
      legacyMarkerPresent: legacyJournalMarkerPresent,
    },
    scanBudget: {
      walkEntriesInspected: budget.walkEntriesInspected,
      maxWalkEntries: budget.maxWalkEntries,
      jsonFilesInspected: budget.jsonFilesInspected,
      maxJsonFiles: budget.maxJsonFiles,
      jsonBytesInspected: budget.jsonBytesInspected,
      maxJsonBytes: budget.maxJsonBytes,
      referenceNodesInspected: budget.referenceNodesInspected,
      maxReferenceNodes: budget.maxReferenceNodes,
      limitReached: budget.limitReached,
      limitReason: budget.limitReason,
    },
    quality,
  };
  if (includeReferenceIds) {
    inventory.protectedCandidateIds = new Set([
      ...recoveryTotals.uniqueCandidateIds,
    ]);
    inventory.protectedSubmissionIds = new Set([
      ...recoveryTotals.uniqueSubmissionIds,
    ]);
  }
  if (includeArtifactFiles) {
    Object.defineProperty(inventory, "publisherArtifactFiles", { value: publisherArtifactFiles });
  }
  return inventory;
}

module.exports = { isPublisherArtifact, scanRuntimeArtifacts };

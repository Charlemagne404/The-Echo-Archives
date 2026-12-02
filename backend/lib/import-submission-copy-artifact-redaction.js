const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const { collectArtifactReferences } = require("./import-retention-audit-common");
const { isPublisherArtifact } = require("./import-retention-audit-runtime");
const { hashValue } = require("./import/publisher-hash");

function includesAny(values, candidates) {
  const set = new Set(values || []);
  return candidates.some((candidate) => set.has(candidate));
}

function hashSourceIds(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value))]
    .map((value) => hashValue(value))
    .sort();
}

function candidateEntryMatches(entry, candidateId, sourceIds) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
  return entry.candidate?.id === candidateId
    || entry.candidateId === candidateId
    || includesAny(entry.submissionIds, sourceIds)
    || sourceIds.includes(entry.entryId)
    || sourceIds.includes(entry.submissionId);
}

function redactedEntry(entry, candidateId, redactedAt, scrubbedSourceIds) {
  const sourceIds = [
    ...(Array.isArray(entry?.submissionIds) ? entry.submissionIds : []),
    entry?.entryId,
    entry?.submissionId,
  ].filter((value) => typeof value === "string" && value);
  return {
    redacted: true,
    redactedAt,
    candidate: { id: candidateId },
    originalContentSha256: hashValue(entry),
    submissionIdSha256s: hashSourceIds([...sourceIds, ...scrubbedSourceIds]),
  };
}

function scrubNoOpExcluded(record, key, redactedAt, scrubValue) {
  if (!Object.hasOwn(record, key)) return;
  const original = record[key];
  const scrubbed = scrubValue(original, key);
  record[key] = scrubbed === undefined
    ? { redacted: true, redactedAt, originalContentSha256: hashValue(original) }
    : scrubbed;
}

function redactedValue(value, redactedAt) {
  return { redacted: true, redactedAt, originalContentSha256: hashValue(value) };
}

function redactOptionalError(record, key, message) {
  if (typeof record?.[key] !== "string" || !record[key] || record[key] === message) return false;
  record[key] = message;
  return true;
}

function redactErrorList(record, key, message) {
  if (!Array.isArray(record?.[key]) || record[key].every((value) => value === message)) return false;
  record[key] = record[key].map(() => message);
  return true;
}

function addRedactionDigest(record, originalDigest, redactedAt) {
  record.retentionRedactedAt ||= redactedAt;
  record.retentionOriginalSha256 ||= originalDigest;
  delete record.retentionRedactedSha256;
  record.retentionRedactedSha256 = hashValue(record);
}

function redactPlan(plan, candidateId, sourceIds, redactedAt, scrubValue) {
  if (!Array.isArray(plan.entries) || !Array.isArray(plan.packageInput?.searchResults)
    || plan.entries.length !== plan.packageInput.searchResults.length) return false;
  const targets = [];
  for (let index = 0; index < plan.entries.length; index += 1) {
    if (plan.entries[index]?.redacted === true) continue;
    if (candidateEntryMatches(plan.entries[index], candidateId, sourceIds)
      || candidateEntryMatches(plan.packageInput.searchResults[index], candidateId, sourceIds)) {
      targets.push(index);
    }
  }
  if (targets.length === 0) return false;

  const originalDigest = plan.retentionOriginalSha256 || plan.approvalSha256 || hashValue(plan);
  const planShowIds = new Set(plan.entries.map((entry) => entry?.targetShowId).filter(Boolean));
  if ((plan.packageInput.existingUpdates || []).some((update) => !planShowIds.has(update.showId))) return false;
  const targetShowIds = new Set(targets.map((index) => plan.entries[index]?.targetShowId).filter(Boolean));
  for (const update of plan.packageInput.existingUpdates || []) {
    if (!targetShowIds.has(update.showId)) continue;
    if (typeof update.objectiveUpdate === "string" && update.objectiveUpdate) {
      update.objectiveUpdate = redactedValue(update.objectiveUpdate, redactedAt);
    }
  }
  for (const index of targets) {
    const originalPlanEntry = plan.entries[index];
    const originalPackageEntry = plan.packageInput.searchResults[index];
    plan.entries[index] = redactedEntry(originalPlanEntry, candidateId, redactedAt, sourceIds);
    plan.packageInput.searchResults[index] = {
      redacted: true,
      redactedAt,
      originalContentSha256: hashValue(originalPackageEntry),
      submissionIdSha256s: hashSourceIds(sourceIds),
    };
  }
  scrubNoOpExcluded(plan, "noOpExcluded", redactedAt, scrubValue);
  scrubNoOpExcluded(plan.packageInput, "noOpExcluded", redactedAt, scrubValue);
  plan.retentionRedactedEntryCount = Number(plan.retentionRedactedEntryCount || 0) + targets.length;
  plan.retentionOriginalSha256 ||= originalDigest;
  addRedactionDigest(plan, originalDigest, redactedAt);
  return true;
}

function redactReceipt(receipt, candidateId, sourceIds, redactedAt) {
  if (!Array.isArray(receipt.candidates)) return false;
  const originalDigest = receipt.retentionOriginalSha256 || hashValue(receipt);
  let matched = false;
  let changed = false;
  receipt.candidates = receipt.candidates.map((entry) => {
    if (!candidateEntryMatches(entry, candidateId, sourceIds)) return entry;
    matched = true;
    if (entry?.redacted === true) return entry;
    changed = true;
    return {
      redacted: true,
      redactedAt,
      candidateId: candidateId || entry.candidateId || "",
      action: String(entry.action || ""),
      status: String(entry.status || "unknown"),
      originalContentSha256: hashValue(entry),
      submissionIdSha256s: hashSourceIds([
        ...(Array.isArray(entry.submissionIds) ? entry.submissionIds : []),
        entry.entryId,
        ...sourceIds,
      ]),
    };
  });
  if (!matched) return false;
  changed = redactOptionalError(
    receipt,
    "error",
    "Publication details redacted after candidate retention.",
  ) || changed;
  changed = redactOptionalError(
    receipt.catalogueWrite,
    "error",
    "Publication details redacted after candidate retention.",
  ) || changed;
  changed = redactErrorList(
    receipt.verification,
    "errors",
    "Verification details redacted after candidate retention.",
  ) || changed;
  changed = redactErrorList(
    receipt.publicSiteVerification,
    "errors",
    "Verification details redacted after candidate retention.",
  ) || changed;
  if (!changed) return false;
  addRedactionDigest(receipt, originalDigest, redactedAt);
  return true;
}

function redactPublicVerification(verification, redactedAt) {
  if (typeof verification.error !== "string" || !verification.error) return false;
  const originalDigest = verification.retentionOriginalSha256 || hashValue(verification);
  verification.error = "Verification details redacted after candidate retention.";
  addRedactionDigest(verification, originalDigest, redactedAt);
  return true;
}

function redactReview(review, candidateId, sourceIds, redactedAt) {
  if (!Array.isArray(review.decisions)) return false;
  const originalDigest = review.retentionOriginalSha256 || hashValue(review);
  let changed = false;
  review.decisions = review.decisions.map((decision) => {
    if (decision?.redacted === true || !candidateEntryMatches(decision, candidateId, sourceIds)) return decision;
    changed = true;
    return {
      redacted: true,
      redactedAt,
      candidateId: candidateId || decision.candidateId || "",
      status: String(decision.status || "unknown"),
      originalContentSha256: hashValue(decision),
      submissionIdSha256: hashValue(String(decision.submissionId || "")),
    };
  });
  if (!changed) return false;
  addRedactionDigest(review, originalDigest, redactedAt);
  return true;
}

function artifactAlreadyRedactedForCandidate(category, value, candidateId) {
  if (category === "plans") {
    return value.entries?.some((entry) => entry?.redacted === true && entry.candidate?.id === candidateId) === true;
  }
  if (category === "receipts") {
    return value.candidates?.some((entry) => entry?.redacted === true && entry.candidateId === candidateId) === true;
  }
  if (category === "reviews") {
    return value.decisions?.some((entry) => entry?.redacted === true && entry.candidateId === candidateId) === true;
  }
  if (category === "receipts" && value.retentionRedactedAt && value.retentionRedactedSha256) return true;
  return false;
}

function containsRawSourceId(value, sourceIds) {
  const serialized = JSON.stringify(value);
  return sourceIds.some((sourceId) => typeof sourceId === "string" && sourceId && serialized.includes(sourceId));
}

function planHasOnlyEligibleCandidates(plan, candidateId, sourceIds, eligibleCandidateIds, eligibleSubmissionIds) {
  const redactedCandidates = new Set(plan.entries
    .filter((entry) => entry?.redacted === true)
    .map((entry) => entry.candidate?.id)
    .filter(Boolean));
  const eligible = new Set([candidateId, ...redactedCandidates, ...(eligibleCandidateIds || [])]);
  const eligibleSources = new Set([...(sourceIds || []), ...(eligibleSubmissionIds || [])]);
  const references = collectArtifactReferences(plan);
  if (!references.complete
    || [...references.candidateIds].some((id) => !eligible.has(id))
    || [...references.submissionIds].some((id) => !eligibleSources.has(id))) return false;
  for (let index = 0; index < plan.entries.length; index += 1) {
    const entry = plan.entries[index];
    const packageEntry = plan.packageInput.searchResults[index];
    if (entry?.redacted === true && packageEntry?.redacted === true) continue;
    const linkedIds = [
      entry?.candidate?.id,
      entry?.candidateId,
      packageEntry?.candidate?.id,
      packageEntry?.candidateId,
    ].filter((id) => typeof id === "string" && id);
    const matchesCurrent = candidateEntryMatches(entry, candidateId, sourceIds)
      || candidateEntryMatches(packageEntry, candidateId, sourceIds);
    if (!matchesCurrent && linkedIds.length === 0) return false;
    if (linkedIds.some((id) => id !== candidateId && !eligible.has(id))) return false;
    if (linkedIds.some((id) => id === candidateId) || matchesCurrent) continue;
    if (linkedIds.some((id) => !eligible.has(id))) return false;
  }
  return true;
}

function artifactHasOnlyEligibleReferences(value, candidateId, sourceIds, eligibleCandidateIds, eligibleSubmissionIds) {
  const references = collectArtifactReferences(value);
  if (!references.complete) return false;
  const redactedCandidates = new Set();
  for (const key of ["candidates", "decisions", "entries"]) {
    for (const item of Array.isArray(value[key]) ? value[key] : []) {
      if (item?.redacted !== true) continue;
      const id = item.candidateId || item.candidate?.id;
      if (typeof id === "string" && id) redactedCandidates.add(id);
    }
  }
  const candidateIds = new Set([candidateId, ...redactedCandidates, ...(eligibleCandidateIds || [])]);
  const submissionIds = new Set([...(sourceIds || []), ...(eligibleSubmissionIds || [])]);
  return [...references.candidateIds].every((id) => candidateIds.has(id))
    && [...references.submissionIds].every((id) => submissionIds.has(id));
}

function atomicReplaceJson(filePath, value) {
  const directory = path.dirname(filePath);
  const temporaryPath = path.join(directory, `.${path.basename(filePath)}.retention-${crypto.randomUUID()}.tmp`);
  let descriptor;
  try {
    descriptor = fs.openSync(temporaryPath, "wx", 0o600);
    fs.writeFileSync(descriptor, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temporaryPath, filePath);
    const directoryDescriptor = fs.openSync(directory, "r");
    try { fs.fsyncSync(directoryDescriptor); } finally { fs.closeSync(directoryDescriptor); }
  } catch (error) {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch (_closeError) { /* best effort after write failure */ }
    }
    try { fs.unlinkSync(temporaryPath); } catch (_unlinkError) { /* absent after successful rename */ }
    throw error;
  }
}

function createPublisherArtifactRedactor({ runtimeRoot, artifactFiles = [] } = {}) {
  const publisherRoot = path.resolve(runtimeRoot, "import-staging", "echo-publisher");
  const publisherRootReal = fs.existsSync(publisherRoot) ? fs.realpathSync(publisherRoot) : "";

  function getRelatedReferences({ candidateId, sourceIds = [] } = {}) {
    const candidateIds = new Set(typeof candidateId === "string" && candidateId ? [candidateId] : []);
    const submissionIds = new Set((Array.isArray(sourceIds) ? sourceIds : [])
      .filter((id) => typeof id === "string" && id));
    for (const file of artifactFiles) {
      if (!(["plans", "receipts", "reviews"].includes(file.category)
        && (file.candidateIds.includes(candidateId) || includesAny(file.submissionIds, sourceIds)))) continue;
      file.candidateIds.forEach((id) => candidateIds.add(id));
      file.submissionIds.forEach((id) => submissionIds.add(id));
    }
    return { candidateIds: [...candidateIds], submissionIds: [...submissionIds] };
  }

  function redactCandidate({
    candidateId,
    sourceIds = [],
    redactedAt,
    scrubValue = () => undefined,
    eligibleCandidateIds = [],
    eligibleSubmissionIds = [],
  } = {}) {
    const candidateReceiptIds = new Set(artifactFiles
      .filter((file) => file.category === "receipts"
        && !file.relativePath.startsWith(`public-verification${path.sep}`)
        && (file.candidateIds.includes(candidateId) || includesAny(file.submissionIds, sourceIds))
        && file.receiptId)
      .map((file) => file.receiptId));
    const files = artifactFiles.filter((file) =>
      file.category === "plans" || file.category === "reviews"
        ? file.candidateIds.includes(candidateId) || includesAny(file.submissionIds, sourceIds)
        : file.category === "receipts"
          && (file.candidateIds.includes(candidateId) || includesAny(file.submissionIds, sourceIds)
            || (file.relativePath.startsWith(`public-verification${path.sep}`) && candidateReceiptIds.has(file.receiptId))));
    let filesRedacted = 0;
    for (const file of files) {
      try {
        const absolutePath = path.resolve(file.path);
        if (!publisherRootReal || !absolutePath.startsWith(`${publisherRootReal}${path.sep}`)) {
          return { ok: false, filesRedacted };
        }
        const stat = fs.lstatSync(absolutePath);
        if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(absolutePath) !== absolutePath) {
          return { ok: false, filesRedacted };
        }
        const value = JSON.parse(fs.readFileSync(absolutePath, "utf8"));
        const references = collectArtifactReferences(value);
        if (!references.complete || !isPublisherArtifact(file.category, file.relativePath, value)) {
          return { ok: false, filesRedacted };
        }
        const isPublicVerification = file.category === "receipts" && file.relativePath.startsWith(`public-verification${path.sep}`);
        const referencesCandidate = references.candidateIds.has(candidateId)
          || includesAny([...references.submissionIds], sourceIds)
          || (isPublicVerification && candidateReceiptIds.has(value.receiptId));
        if (!referencesCandidate) continue;
        if (file.category === "plans"
          && !planHasOnlyEligibleCandidates(value, candidateId, sourceIds, eligibleCandidateIds, eligibleSubmissionIds)) {
          return { ok: false, filesRedacted };
        }
        if (!isPublicVerification && file.category !== "plans"
          && !artifactHasOnlyEligibleReferences(value, candidateId, sourceIds, eligibleCandidateIds, eligibleSubmissionIds)) {
          return { ok: false, filesRedacted };
        }
        const changed = file.category === "plans"
          ? redactPlan(value, candidateId, sourceIds, redactedAt, scrubValue)
          : file.category === "receipts"
            ? isPublicVerification
              ? redactPublicVerification(value, redactedAt)
              : redactReceipt(value, candidateId, sourceIds, redactedAt)
            : redactReview(value, candidateId, sourceIds, redactedAt);
        const remainingReferences = collectArtifactReferences(value);
        const sourceIdRemains = containsRawSourceId(value, sourceIds);
        if (!changed && (artifactAlreadyRedactedForCandidate(file.category, value, candidateId)
          || (isPublicVerification && !value.error)) && !sourceIdRemains) continue;
        if (!changed || !isPublisherArtifact(file.category, file.relativePath, value)) {
          return { ok: false, filesRedacted };
        }
        if (!remainingReferences.complete || sourceIdRemains) return { ok: false, filesRedacted };
        atomicReplaceJson(absolutePath, value);
        filesRedacted += 1;
      } catch (_error) {
        return { ok: false, filesRedacted };
      }
    }
    return { ok: true, filesRedacted };
  }

  redactCandidate.getRelatedReferences = getRelatedReferences;
  return { redactCandidate };
}

module.exports = { createPublisherArtifactRedactor };

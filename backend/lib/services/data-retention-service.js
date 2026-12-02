const { scanRuntimeArtifacts } = require("../import-retention-audit-runtime");
const { createPublisherArtifactRedactor } = require("../import-submission-copy-artifact-redaction");

function createDataRetentionService({
  communityStore,
  rateLimitStore,
  submissionStore,
  analyticsStore = null,
  importStore = null,
  importRuntimeRoot = "",
  withPublisherLock = null,
  runtimeArtifactScanner = scanRuntimeArtifacts,
  policy,
}) {
  async function run({ now = new Date() } = {}) {
    const nowDate = now instanceof Date ? new Date(now.getTime()) : new Date(now);
    if (!Number.isFinite(nowDate.getTime())) {
      throw new TypeError("Data retention requires a valid timestamp.");
    }
    const rateLimitRowsPruned = rateLimitStore.pruneExpired({
      nowMs: nowDate.getTime(),
      scopeWindows: policy.rateLimitWindows,
    });
    const community = communityStore.purgePersonalData({
      now: nowDate,
      abuseRetentionDays: policy.communityAbuseRetentionDays,
      profileMetadataRetentionDays: policy.communityProfileMetadataRetentionDays,
      orphanProfileRetentionDays: policy.communityOrphanProfileRetentionDays,
    });
    const submissions = submissionStore.purgePersonalData({
      now: nowDate,
      networkRetentionDays: policy.submissionNetworkDataRetentionDays,
      personalRetentionDays: policy.submissionPersonalDataRetentionDays,
      idempotencyRetentionDays: policy.submissionIdempotencyRetentionDays ?? policy.submissionNetworkDataRetentionDays,
    });
    const analytics = analyticsStore
      ? analyticsStore.purgeExpiredEvents({ now: nowDate })
      : { eventsDeleted: 0, visitorsDeleted: 0 };
    let importCopies = { redactedCandidates: 0, redactedEvidenceRows: 0, skippedCandidates: 0, skippedReason: "disabled", scannedCandidates: 0 };
    if (importStore && policy.importSubmissionCopyRetentionEnabled === true) {
      const redactWithCompleteInventory = () => {
        let runtime = null;
        try {
          if (importRuntimeRoot) {
            runtime = runtimeArtifactScanner(importRuntimeRoot, nowDate.getTime(), {
              includeReferenceIds: true,
              includeArtifactFiles: true,
            });
          }
        } catch (_error) {
          runtime = null;
        }
        const inventoryComplete = runtime
          && runtime.quality
          && runtime.scanBudget?.limitReached !== true
          && runtime.quality.malformedJsonRecords === 0
          && runtime.quality.invalidDateRecords === 0
          && runtime.quality.unsafeEntries === 0
          && runtime.quality.unclassifiedFiles === 0;
        const recoveryPending = !runtime || !runtime.publicationRecovery
          || runtime.publicationRecovery.mayRequireRecoveryCount !== 0;
        if (!inventoryComplete || recoveryPending) {
          return {
            redactedCandidates: 0,
            redactedEvidenceRows: 0,
            skippedCandidates: 0,
            skippedReason: recoveryPending ? "publisher-recovery-pending-or-unknown" : "runtime-inventory-incomplete",
            scannedCandidates: 0,
          };
        }
        const publisherArtifactRedactor = createPublisherArtifactRedactor({
          runtimeRoot: importRuntimeRoot,
          artifactFiles: runtime.publisherArtifactFiles || [],
        });
        return importStore.redactExpiredClosedSubmissionCopies({
          now: nowDate,
          protectedCandidateIds: runtime.protectedCandidateIds || [],
          protectedSubmissionIds: runtime.protectedSubmissionIds || [],
          publisherArtifactRedactor: publisherArtifactRedactor.redactCandidate,
        });
      };
      if (typeof withPublisherLock === "function") {
        try {
          importCopies = await withPublisherLock(redactWithCompleteInventory);
        } catch (_error) {
          importCopies = {
            redactedCandidates: 0,
            redactedEvidenceRows: 0,
            skippedCandidates: 0,
            skippedReason: "publisher-lock-unavailable",
            scannedCandidates: 0,
          };
        }
      } else {
        importCopies = {
          redactedCandidates: 0,
          redactedEvidenceRows: 0,
          skippedCandidates: 0,
          skippedReason: "publisher-lock-unavailable",
          scannedCandidates: 0,
        };
      }
    }

    return {
      rateLimitRowsPruned,
      community,
      submissions,
      analytics,
      importCopies,
    };
  }

  return { run };
}

module.exports = {
  createDataRetentionService,
};

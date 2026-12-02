import {
  findPrimaryOfficialSite,
  normalizeLinkRows,
  pickPrimaryListenLink,
} from "./utils.js";
import { getDiscoveryAnalyticsHeaders } from "../discovery-analytics.js";
import { createSubmissionIdempotencyManager } from "./idempotency.js";

const LEGAL_DOCUMENT_VERSION = "2026-09-15";
const submissionIdempotency = createSubmissionIdempotencyManager();

function legalAcknowledgementFields(draft) {
  return {
    legalAcknowledged: draft.legalAcknowledged === true,
    legalVersion: LEGAL_DOCUMENT_VERSION,
  };
}

function buildCorrectionDetails(draft) {
  switch (draft.correctionType) {
    case "broken-link":
      return {
        action: draft.linkAction,
        affectedUrl: draft.affectedUrl,
        ...(draft.linkAction === "replace" ? { replacementUrl: draft.replacementUrl } : {}),
      };
    case "metadata":
      if (draft.metadataField === "tags") {
        return { field: "other", proposedValue: `Tags/categories: ${draft.proposedMetadataValue}` };
      }
      return { field: draft.metadataField, proposedValue: draft.proposedMetadataValue };
    case "status":
      return {
        proposedStatus: draft.proposedStatus,
        ...(draft.statusContext ? { effectiveDateOrNote: draft.statusContext } : {}),
      };
    case "credits":
      return { action: draft.creditAction, name: draft.creditName, role: draft.creditRole };
    case "creator-page":
      return {
        creatorPageName: draft.creatorPageName,
        creatorPageIssue: draft.creatorPageIssue,
        ...(draft.creatorPageId ? { creatorPageId: draft.creatorPageId } : {}),
        proposedValue: draft.creatorPageProposedValue,
      };
    case "artwork":
      return {
        artworkUrl: draft.artworkUrl,
        ...(draft.artworkCredit ? { credit: draft.artworkCredit } : {}),
      };
    default:
      return { issue: draft.otherIssue, proposedValue: draft.otherProposedValue };
  }
}

export function buildPayload(mode, draft, showMap) {
  const selectedShow = draft.existingShowId ? showMap.get(draft.existingShowId) || null : null;

  if (mode === "show") {
    const listenLinks = normalizeLinkRows(draft.listenLinks, false);
    return {
      intakeVersion: 2,
      submissionType: "show",
      showTitle: draft.showTitle,
      creatorName: draft.creatorName,
      contactEmail: draft.contactEmail,
      officialSite: findPrimaryOfficialSite(listenLinks),
      rssOrListenLink: pickPrimaryListenLink(listenLinks),
      notes: draft.verificationNotes,
      listenLinks,
      selectedTags: [...draft.selectedTags],
      suggestedDescriptors: draft.suggestedDescriptors,
      completionStatus: draft.completionStatus || "unknown",
      shortDescription: draft.shortDescription,
      verificationNotes: draft.verificationNotes,
      ...legalAcknowledgementFields(draft),
      website: readHoneypotValue(),
    };
  }

  if (mode === "correction") {
    const sourceLinks = normalizeLinkRows(draft.sourceLinks, true).map((row) => row.url);
    return {
      intakeVersion: 2,
      submissionType: "correction",
      existingShowId: draft.existingShowId,
      showTitle: selectedShow?.title || (draft.correctionType === "creator-page" ? draft.creatorPageName : draft.showSearch),
      contactEmail: draft.contactEmail,
      notes: draft.optionalNotes,
      correctionType: draft.correctionType,
      correctionDetails: buildCorrectionDetails(draft),
      sourceLinks,
      ...legalAcknowledgementFields(draft),
      website: readHoneypotValue(),
    };
  }

  if (mode === "listener-review") {
    return {
      intakeVersion: 2,
      submissionType: "listener-review",
      existingShowId: draft.existingShowId,
      showTitle: selectedShow?.title || draft.showSearch,
      contactEmail: draft.contactEmail,
      listenerRating: String(draft.ratingStars * 2),
      ratingStars: draft.ratingStars,
      categoryScores: { ...draft.categoryScores },
      spoilerLevel: draft.spoilerLevel,
      reviewTitle: draft.reviewTitle,
      reviewText: draft.reviewText,
      whoWouldLikeThis: draft.whoWouldLikeThis,
      bestFor: [...draft.bestFor],
      workedBest: [...draft.workedBest],
      similarShows: draft.similarShows,
      alias: draft.alias,
      ...legalAcknowledgementFields(draft),
      website: readHoneypotValue(),
    };
  }

  const officialLinks = normalizeLinkRows(draft.officialLinks, false);
  const usesContactEmail = ["official-domain-email", "other"].includes(draft.verificationMethod);
  const usesProofUrl = ["website", "social-account", "press-kit", "other"].includes(draft.verificationMethod);
  const usesEvidenceDescription = draft.verificationMethod === "other";
  const evidenceEmail = usesContactEmail ? draft.contactEmail : "";
  const evidenceUrl = usesProofUrl ? draft.proofUrl : "";
  const evidenceDescription = usesEvidenceDescription ? draft.evidenceDescription : "";
  return {
    intakeVersion: 2,
    submissionType: "creator-verification",
    existingShowId: draft.existingShowId,
    showTitle: selectedShow?.title || draft.showSearch,
    creatorName: draft.creatorName,
    contactEmail: evidenceEmail,
    officialSite: findPrimaryOfficialSite(officialLinks),
    notes: draft.optionalNotes,
    role: draft.role,
    verificationEvidence: {
      method: draft.verificationMethod,
      ...(evidenceEmail ? { email: evidenceEmail } : {}),
      ...(evidenceUrl ? { url: evidenceUrl } : {}),
      ...(evidenceDescription ? { description: evidenceDescription } : {}),
    },
    requestedUpdates: draft.requestedUpdates,
    preferredDescription: draft.preferredDescription,
    officialLinks,
    ...legalAcknowledgementFields(draft),
    website: readHoneypotValue(),
  };
}

export async function loadShowContext(showId) {
  const response = await fetch(`/api/submissions/shows/${encodeURIComponent(showId)}/context`, {
    headers: { Accept: "application/json" },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.show) {
    throw new Error(result.error || "Current archive details could not be loaded.");
  }
  return result.show;
}

export async function submitSubmission(payload) {
  const body = JSON.stringify(payload);
  const { key: idempotencyKey, fingerprint } = await submissionIdempotency.getKey(body);
  let response;
  try {
    response = await fetch("/api/submissions/shows", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
        ...getDiscoveryAnalyticsHeaders(),
      },
      body,
    });
  } catch (_error) {
    throw new Error("The submission could not be sent. Check your connection and try again.");
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const retryAfter = Number.parseInt(response.headers.get("Retry-After") || "", 10);
    const retryMessage = response.status === 429 && Number.isInteger(retryAfter)
      ? ` Try again in ${retryAfter} seconds.`
      : " Your entries are still here; try again.";
    const baseMessage = result.error || `Submission failed with ${response.status}`;
    const separator = /[.!?]$/.test(baseMessage) ? "" : ".";
    throw new Error(`${baseMessage}${separator}${retryMessage}`);
  }
  if (result.accepted === true) {
    submissionIdempotency.clearKey(body, idempotencyKey, fingerprint);
  }
  return result;
}

export function getPendingCopy(mode) {
  switch (mode) {
    case "correction": return "Submitting correction…";
    case "listener-review": return "Submitting listener review…";
    case "creator-verification": return "Submitting verification request…";
    default: return "Submitting new show…";
  }
}

export function getSuccessDetails(mode, submissionId = "") {
  const details = {
    correction: {
      title: "Correction received for review",
      message: "A maintainer will review the facts and sources you provided. Receipt does not mean the requested change has been approved.",
    },
    "listener-review": {
      title: "Listener review received",
      message: "The review is in the moderation queue. Receipt does not mean it will be published; reviews are checked before they appear.",
    },
    "creator-verification": {
      title: "Verification request received",
      message: "This request concerns the selected show and the role you described. A maintainer will review the evidence; receipt does not mean the connection has been verified.",
    },
    show: {
      title: "Show submission received",
      message: "A maintainer will screen the show for archive fit and duplicates. If it appears suitable, a maintainer may prepare source-backed details for editorial review. Publication is a separate decision, and receipt does not guarantee inclusion.",
    },
  }[mode] || {
    title: "Submission received",
    message: "A maintainer will review the information you sent. Receipt does not mean it has been approved.",
  };
  const safeSubmissionId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(submissionId || ""))
    ? String(submissionId)
    : "";

  return { ...details, submissionId: safeSubmissionId };
}

function readHoneypotValue() {
  const honeypot = document.querySelector('.hp-field input[name="website"]');
  return honeypot instanceof HTMLInputElement ? honeypot.value : "";
}

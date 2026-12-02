const EVENT_TYPES = new Set([
  "submission-created",
  "review-updated",
  "status-changed",
  "submission-accepted",
  "submission-rejected",
  "priority-changed",
  "import-linked",
  "submission-resolved",
  "publication-restored",
  "listener-review-saved",
  "listener-review-published",
  "listener-review-unpublished",
]);

const ACTOR_KINDS = new Set(["public", "maintainer-session", "system"]);
const MODERATION_STATUSES = new Set(["", "new", "in-review", "needs-follow-up", "accepted", "rejected"]);
const PRIORITIES = new Set(["", "high", "normal", "low"]);

function cleanText(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function createSubmissionEventStore({ db }) {
  const insertEvent = db.prepare(`
    INSERT INTO submission_events (
      submission_id,
      event_type,
      actor_kind,
      actor_label,
      previous_status,
      next_status,
      previous_priority,
      next_priority,
      candidate_id,
      show_id,
      created_at
    ) VALUES (
      @submissionId,
      @eventType,
      @actorKind,
      @actorLabel,
      @previousStatus,
      @nextStatus,
      @previousPriority,
      @nextPriority,
      @candidateId,
      @showId,
      @createdAt
    )
  `);
  const selectEvents = db.prepare(`
    SELECT id, event_type, actor_kind, actor_label,
      previous_status, next_status, previous_priority, next_priority,
      candidate_id, show_id, created_at
    FROM submission_events
    WHERE submission_id = ?
    ORDER BY id DESC
    LIMIT ?
  `);

  function record(event = {}) {
    const submissionId = cleanText(event.submissionId, 80);
    const eventType = cleanText(event.eventType, 80);
    const actorKind = cleanText(event.actorKind || "system", 40);
    const previousStatus = cleanText(event.previousStatus, 80);
    const nextStatus = cleanText(event.nextStatus, 80);
    const previousPriority = cleanText(event.previousPriority, 40);
    const nextPriority = cleanText(event.nextPriority, 40);
    if (!submissionId || !EVENT_TYPES.has(eventType) || !ACTOR_KINDS.has(actorKind) ||
        !MODERATION_STATUSES.has(previousStatus) || !MODERATION_STATUSES.has(nextStatus) ||
        !PRIORITIES.has(previousPriority) || !PRIORITIES.has(nextPriority)) {
      throw new TypeError("Submission event contains an invalid typed field.");
    }

    return insertEvent.run({
      submissionId,
      eventType,
      actorKind,
      actorLabel: actorKind === "system" ? cleanText(event.actorLabel, 160) : "",
      previousStatus,
      nextStatus,
      previousPriority,
      nextPriority,
      candidateId: cleanText(event.candidateId, 120),
      showId: cleanText(event.showId, 120),
      createdAt: new Date().toISOString(),
    }).changes === 1;
  }

  function listForSubmission(submissionId, { limit = 50 } = {}) {
    const id = cleanText(submissionId, 80);
    if (!id) return [];
    const safeLimit = Math.min(100, Math.max(1, Math.trunc(Number(limit) || 50)));
    return selectEvents.all(id, safeLimit).map((row) => ({
      id: Number(row.id),
      eventType: row.event_type,
      actorKind: row.actor_kind,
      actorLabel: row.actor_label,
      previousStatus: row.previous_status,
      nextStatus: row.next_status,
      previousPriority: row.previous_priority,
      nextPriority: row.next_priority,
      candidateId: row.candidate_id,
      showId: row.show_id,
      createdAt: row.created_at,
    }));
  }

  return { listForSubmission, record };
}

module.exports = { createSubmissionEventStore };

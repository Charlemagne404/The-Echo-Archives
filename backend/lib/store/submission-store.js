const { randomUUID } = require("node:crypto");
const { createSubmissionEventStore } = require("./submission-event-store");

const PRIORITY_ORDER_SQL = `
  CASE priority
    WHEN 'high' THEN 0
    WHEN 'normal' THEN 1
    WHEN 'low' THEN 2
    ELSE 3
  END
`;

function escapeLikePattern(value = "") {
  return String(value).replace(/[\\%_]/g, "\\$&");
}

function createSubmissionStore({ db }) {
  const submissionEvents = createSubmissionEventStore({ db });
  const statements = {
    insertShowSubmission: db.prepare(`
      INSERT INTO show_submissions (
        id,
        status,
        priority,
        submission_type,
        existing_show_id,
        show_title,
        creator_name,
        contact_email,
        official_site,
        rss_or_listen_link,
        genres,
        notes,
        payload_json,
        provenance_json,
        review_notes,
        reviewed_by,
        reviewed_at,
        source_ip,
        user_agent
      ) VALUES (
        @id,
        @status,
        @priority,
        @submissionType,
        @existingShowId,
        @showTitle,
        @creatorName,
        @contactEmail,
        @officialSite,
        @rssOrListenLink,
        @genres,
        @notes,
        @payloadJson,
        @provenanceJson,
        @reviewNotes,
        @reviewedBy,
        @reviewedAt,
        @sourceIp,
        @userAgent
      )
    `),
    getSubmissionIdempotency: db.prepare(`
      SELECT payload_hash, submission_id
      FROM submission_idempotency
      WHERE idempotency_key = ?
    `),
    insertSubmissionIdempotency: db.prepare(`
      INSERT INTO submission_idempotency (idempotency_key, payload_hash, submission_id)
      VALUES (?, ?, ?)
    `),
    getShowSubmission: db.prepare(`
      SELECT
        id,
        status,
        priority,
        submission_type,
        existing_show_id,
        submitted_at,
        show_title,
        creator_name,
        contact_email,
        official_site,
        rss_or_listen_link,
        genres,
        notes,
        payload_json,
        provenance_json,
        review_notes,
        reviewed_by,
        reviewed_at,
        import_candidate_id,
        import_handoff_started_at,
        import_resolved_show_id,
        (SELECT status FROM catalog_import_candidates WHERE id = show_submissions.import_candidate_id) AS import_candidate_status,
        (SELECT published_show_id FROM catalog_import_candidates WHERE id = show_submissions.import_candidate_id) AS import_published_show_id,
        source_ip,
        user_agent
      FROM show_submissions
      WHERE id = ?
    `),
    redactSubmissionNetworkData: db.prepare(`
      UPDATE show_submissions
      SET source_ip = '',
          user_agent = ''
      WHERE (source_ip <> '' OR user_agent <> '')
        AND datetime(submitted_at) <= datetime(@cutoff)
    `),
    deleteExpiredSubmissions: db.prepare(`
      DELETE FROM show_submissions
      WHERE datetime(COALESCE(reviewed_at, submitted_at)) <= datetime(@cutoff)
        AND NOT EXISTS (
          SELECT 1
          FROM published_listener_reviews
          WHERE published_listener_reviews.submission_id = show_submissions.id
            AND published_listener_reviews.is_published = 1
        )
    `),
    deleteExpiredSubmissionIdempotency: db.prepare(`
      DELETE FROM submission_idempotency
      WHERE datetime(created_at) <= datetime(@cutoff)
    `),
    deleteRedactedSubmissionIdempotency: db.prepare(`
      DELETE FROM submission_idempotency
      WHERE submission_id IN (
        SELECT show_submissions.id
        FROM show_submissions
        WHERE datetime(COALESCE(show_submissions.reviewed_at, show_submissions.submitted_at)) <= datetime(@cutoff)
          AND EXISTS (
            SELECT 1
            FROM published_listener_reviews
            WHERE published_listener_reviews.submission_id = show_submissions.id
              AND published_listener_reviews.is_published = 1
          )
      )
    `),
    deleteExpiredSubmissionEvents: db.prepare(`
      DELETE FROM submission_events
      WHERE submission_id IN (
        SELECT id FROM show_submissions
        WHERE datetime(COALESCE(reviewed_at, submitted_at)) <= datetime(@cutoff)
      )
    `),
    redactExpiredPublishedSubmissions: db.prepare(`
      UPDATE show_submissions
      SET contact_email = '',
          creator_name = '',
          notes = '',
          payload_json = '{}',
          provenance_json = '{}',
          review_notes = '',
          reviewed_by = '',
          source_ip = '',
          user_agent = ''
      WHERE datetime(COALESCE(reviewed_at, submitted_at)) <= datetime(@cutoff)
        AND EXISTS (
          SELECT 1
          FROM published_listener_reviews
          WHERE published_listener_reviews.submission_id = show_submissions.id
            AND published_listener_reviews.is_published = 1
        )
    `),
  };

  function buildListFilters(filters = {}) {
    const clauses = [];
    const params = [];
    const trimmedStatus = String(filters.status || "").trim();
    const trimmedType = String(filters.submissionType || "").trim();
    const trimmedPriority = String(filters.priority || "").trim();
    const trimmedQuery = String(filters.q || "").trim().toLowerCase();
    const openStatuses = Array.isArray(filters.openStatuses) ? filters.openStatuses.filter(Boolean) : [];

    if (trimmedStatus) {
      clauses.push("status = ?");
      params.push(trimmedStatus);
    } else if (filters.includeClosed !== true && openStatuses.length > 0) {
      clauses.push(`status IN (${openStatuses.map(() => "?").join(", ")})`);
      params.push(...openStatuses);
    }

    if (trimmedType) {
      clauses.push("submission_type = ?");
      params.push(trimmedType);
    }

    if (trimmedPriority) {
      clauses.push("priority = ?");
      params.push(trimmedPriority);
    }

    if (trimmedQuery) {
      const likeValue = `%${escapeLikePattern(trimmedQuery)}%`;
      const searchClause = `
        (
          LOWER(id) LIKE ? ESCAPE '\\'
          OR LOWER(show_title) LIKE ? ESCAPE '\\'
          OR LOWER(existing_show_id) LIKE ? ESCAPE '\\'
          OR LOWER(creator_name) LIKE ? ESCAPE '\\'
          OR LOWER(contact_email) LIKE ? ESCAPE '\\'
          OR LOWER(notes) LIKE ? ESCAPE '\\'
          OR LOWER(review_notes) LIKE ? ESCAPE '\\'
          OR LOWER(payload_json) LIKE ? ESCAPE '\\'
          OR LOWER(provenance_json) LIKE ? ESCAPE '\\'
        )
      `;
      clauses.push(searchClause);
      params.push(
        likeValue,
        likeValue,
        likeValue,
        likeValue,
        likeValue,
        likeValue,
        likeValue,
        likeValue,
        likeValue,
      );
    }

    return {
      whereSql: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
      params,
    };
  }

  function hydrateSubmission(row) {
    if (!row) {
      return null;
    }

    return {
      ...row,
      payload_json: JSON.parse(row.payload_json || "{}"),
      provenance_json: JSON.parse(row.provenance_json || "{}"),
    };
  }

  function createShowSubmission(payload) {
    const idempotencyKey = String(payload.idempotencyKey || "");
    const payloadHash = String(payload.idempotencyHash || "");
    if (Boolean(idempotencyKey) !== Boolean(payloadHash)) {
      throw new TypeError("Submission idempotency requires both a key and payload hash.");
    }

    const create = db.transaction(() => {
      if (idempotencyKey) {
        const existing = findIdempotentSubmission(idempotencyKey, payloadHash);
        if (existing) return existing;
      }

      const id = randomUUID();
      statements.insertShowSubmission.run({
        id,
        status: payload.status || "new",
        priority: payload.priority || "normal",
        submissionType: payload.submissionType || "show",
        existingShowId: payload.existingShowId || "",
        showTitle: payload.showTitle,
        creatorName: payload.creatorName || "",
        contactEmail: payload.contactEmail,
        officialSite: payload.officialSite || "",
        rssOrListenLink: payload.rssOrListenLink || "",
        genres: payload.genres || "",
        notes: payload.notes || "",
        payloadJson: JSON.stringify(payload.payload || {}),
        provenanceJson: JSON.stringify(payload.provenance || {}),
        reviewNotes: payload.reviewNotes || "",
        reviewedBy: payload.reviewedBy || "",
        reviewedAt: payload.reviewedAt || null,
        sourceIp: payload.sourceIp || "",
        userAgent: payload.userAgent || "",
      });

      if (idempotencyKey) {
        statements.insertSubmissionIdempotency.run(idempotencyKey, payloadHash, id);
      }

      submissionEvents.record({
        submissionId: id,
        eventType: "submission-created",
        actorKind: "public",
        nextStatus: payload.status || "new",
        nextPriority: payload.priority || "normal",
      });

      return hydrateSubmission(statements.getShowSubmission.get(id));
    });

    return create.immediate();
  }

  function findIdempotentSubmission(idempotencyKey, payloadHash) {
    if (!idempotencyKey) return null;
    const existing = statements.getSubmissionIdempotency.get(idempotencyKey);
    if (!existing) return null;
    if (existing.payload_hash !== payloadHash) {
      const error = new Error("This submission retry key was already used for different form data.");
      error.statusCode = 409;
      error.code = "idempotency_key_reused";
      throw error;
    }

    const submission = getShowSubmission(existing.submission_id);
    if (submission) {
      Object.defineProperty(submission, "idempotentReplay", { value: true });
    }
    return submission;
  }

  function getIdempotentSubmission(idempotencyKey, payloadHash) {
    return findIdempotentSubmission(String(idempotencyKey || ""), String(payloadHash || ""));
  }

  function getShowSubmission(id) {
    return hydrateSubmission(statements.getShowSubmission.get(id));
  }

  function listShowSubmissions(filters = {}) {
    const page = Math.max(1, Number.parseInt(String(filters.page || "1"), 10) || 1);
    const pageSize = Math.min(200, Math.max(1, Number.parseInt(String(filters.pageSize || "20"), 10) || 20));
    const offset = (page - 1) * pageSize;
    const { whereSql, params } = buildListFilters(filters);

    const items = db.prepare(`
      SELECT
        id,
        status,
        priority,
        submission_type,
        existing_show_id,
        submitted_at,
        show_title,
        creator_name,
        contact_email,
        official_site,
        rss_or_listen_link,
        genres,
        notes,
        payload_json,
        provenance_json,
        review_notes,
        reviewed_by,
        reviewed_at,
        import_candidate_id,
        import_handoff_started_at,
        import_resolved_show_id,
        (SELECT status FROM catalog_import_candidates WHERE id = show_submissions.import_candidate_id) AS import_candidate_status,
        (SELECT published_show_id FROM catalog_import_candidates WHERE id = show_submissions.import_candidate_id) AS import_published_show_id,
        source_ip,
        user_agent
      FROM show_submissions
      ${whereSql}
      ORDER BY ${PRIORITY_ORDER_SQL}, datetime(submitted_at) DESC, id DESC
      LIMIT ? OFFSET ?
    `).all(...params, pageSize, offset).map(hydrateSubmission);

    const totalRow = db.prepare(`
      SELECT COUNT(*) AS count
      FROM show_submissions
      ${whereSql}
    `).get(...params);

    const statusRows = db.prepare(`
      SELECT status AS key, COUNT(*) AS count
      FROM show_submissions
      ${whereSql}
      GROUP BY status
    `).all(...params);

    const typeRows = db.prepare(`
      SELECT submission_type AS key, COUNT(*) AS count
      FROM show_submissions
      ${whereSql}
      GROUP BY submission_type
    `).all(...params);

    const priorityRows = db.prepare(`
      SELECT priority AS key, COUNT(*) AS count
      FROM show_submissions
      ${whereSql}
      GROUP BY priority
    `).all(...params);

    return {
      items,
      total: totalRow?.count || 0,
      page,
      pageSize,
      counts: {
        status: Object.fromEntries(statusRows.map((row) => [row.key, row.count])),
        submissionType: Object.fromEntries(typeRows.map((row) => [row.key, row.count])),
        priority: Object.fromEntries(priorityRows.map((row) => [row.key, row.count])),
      },
    };
  }

  function updateShowSubmissionReview(id, updates = {}) {
    const update = db.transaction(() => {
      const previous = getShowSubmission(id);
      if (!previous) return null;

      const fields = [];
      const values = [];
      if (Object.hasOwn(updates, "status")) {
        fields.push("status = ?");
        values.push(updates.status || "new");
      }
      if (Object.hasOwn(updates, "priority")) {
        fields.push("priority = ?");
        values.push(updates.priority || "normal");
      }
      if (Object.hasOwn(updates, "reviewNotes")) {
        fields.push("review_notes = ?");
        values.push(updates.reviewNotes || "");
      }
      if (Object.hasOwn(updates, "reviewedBy")) {
        fields.push("reviewed_by = ?");
        values.push(updates.reviewedBy || "");
      }
      if (fields.length === 0) return previous;

      fields.push("reviewed_at = ?");
      values.push(new Date().toISOString(), id);
      const result = db.prepare(`
        UPDATE show_submissions
        SET ${fields.join(", ")}
        WHERE id = ?
      `).run(...values);
      if (result.changes === 0) return null;

      const submission = getShowSubmission(id);
      const statusChanged = previous.status !== submission.status;
      const priorityChanged = previous.priority !== submission.priority;
      const eventType = statusChanged
        ? submission.status === "rejected" ? "submission-rejected"
          : submission.status === "accepted" ? "submission-accepted"
            : "status-changed"
        : priorityChanged ? "priority-changed" : "review-updated";
      submissionEvents.record({
        submissionId: id,
        eventType,
        actorKind: "maintainer-session",
        actorLabel: Object.hasOwn(updates, "reviewedBy") ? updates.reviewedBy : "",
        previousStatus: previous.status,
        nextStatus: submission.status,
        previousPriority: previous.priority,
        nextPriority: submission.priority,
        candidateId: submission.import_candidate_id,
        showId: submission.import_resolved_show_id,
      });
      return submission;
    });

    return update.immediate();
  }

  function purgePersonalData({
    now = new Date(),
    networkRetentionDays = 30,
    personalRetentionDays = 180,
    idempotencyRetentionDays = 30,
  } = {}) {
    const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
    const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
    const networkCutoff = new Date(safeNowMs - Math.max(1, networkRetentionDays) * 24 * 60 * 60 * 1000).toISOString();
    const personalCutoff = new Date(safeNowMs - Math.max(1, personalRetentionDays) * 24 * 60 * 60 * 1000).toISOString();
    const idempotencyCutoff = new Date(safeNowMs - Math.max(1, idempotencyRetentionDays) * 24 * 60 * 60 * 1000).toISOString();

    return db.transaction(() => {
      const idempotencyRowsExpired = statements.deleteExpiredSubmissionIdempotency.run({ cutoff: idempotencyCutoff }).changes;
      const idempotencyRowsRedacted = statements.deleteRedactedSubmissionIdempotency.run({ cutoff: personalCutoff }).changes;
      const submissionEventsDeleted = statements.deleteExpiredSubmissionEvents.run({ cutoff: personalCutoff }).changes;
      return {
        networkRowsRedacted: statements.redactSubmissionNetworkData.run({ cutoff: networkCutoff }).changes,
        submissionsDeleted: statements.deleteExpiredSubmissions.run({ cutoff: personalCutoff }).changes,
        publishedSubmissionRowsRedacted: statements.redactExpiredPublishedSubmissions.run({ cutoff: personalCutoff }).changes,
        submissionEventsDeleted,
        idempotencyRowsExpired,
        idempotencyRowsRedacted,
      };
    })();
  }

  return {
    createShowSubmission,
    getIdempotentSubmission,
    getShowSubmission,
    listSubmissionEvents: submissionEvents.listForSubmission,
    listShowSubmissions,
    purgePersonalData,
    updateShowSubmissionReview,
  };
}

module.exports = {
  createSubmissionStore,
};

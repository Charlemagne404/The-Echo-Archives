const fs = require("node:fs");
const path = require("node:path");
const { assertNativeRuntime } = require("./native-runtime");

assertNativeRuntime();

const Database = require("better-sqlite3");

const DEFAULT_SYNCHRONOUS_MODE = "FULL";
const SUPPORTED_SYNCHRONOUS_MODES = new Set(["FULL", "NORMAL"]);

function resolveSynchronousMode(value) {
  const mode = String(value || DEFAULT_SYNCHRONOUS_MODE).trim().toUpperCase();
  if (!SUPPORTED_SYNCHRONOUS_MODES.has(mode)) {
    throw new Error("SQLITE_SYNCHRONOUS must be FULL or NORMAL.");
  }

  return mode;
}

function ensureColumn(db, tableName, columnName, definition) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all();
  const hasColumn = columns.some((column) => column.name === columnName);

  if (!hasColumn) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${definition}`);
  }
}

function applyMigrationOnce(db, id, callback) {
  const existing = db.prepare("SELECT id FROM app_migrations WHERE id = ?").get(id);
  if (existing) {
    return;
  }

  const runMigration = db.transaction(() => {
    callback();
    db.prepare("INSERT INTO app_migrations (id) VALUES (?)").run(id);
  });

  runMigration();
}

function migrate(db) {
  // Schema creation, legacy column backfills, and marker-backed migrations must commit together.
  const runMigrations = db.transaction(() => {
    db.exec(`
    CREATE TABLE IF NOT EXISTS app_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS podcasts (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      href TEXT NOT NULL DEFAULT '',
      image TEXT NOT NULL DEFAULT '',
      has_page INTEGER NOT NULL DEFAULT 0,
      staff_rating REAL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS community_profiles (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'anonymous',
      voter_hash TEXT,
      display_name TEXT,
      last_user_agent TEXT,
      last_abuse_hash TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS rating_submissions (
      id TEXT PRIMARY KEY,
      podcast_id TEXT NOT NULL REFERENCES podcasts(id) ON DELETE CASCADE,
      profile_id TEXT NOT NULL REFERENCES community_profiles(id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 10),
      source TEXT NOT NULL DEFAULT 'web',
      verified_at TEXT,
      abuse_hash TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (podcast_id, profile_id)
    );

    CREATE TABLE IF NOT EXISTS rating_events (
      id TEXT PRIMARY KEY,
      submission_id TEXT REFERENCES rating_submissions(id) ON DELETE SET NULL,
      podcast_id TEXT NOT NULL REFERENCES podcasts(id) ON DELETE CASCADE,
      profile_id TEXT NOT NULL REFERENCES community_profiles(id) ON DELETE CASCADE,
      previous_rating INTEGER,
      next_rating INTEGER NOT NULL CHECK (next_rating BETWEEN 1 AND 10),
      event_type TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'web',
      abuse_hash TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS community_abuse_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope TEXT NOT NULL,
      abuse_hash TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS show_submissions (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'new',
      priority TEXT NOT NULL DEFAULT 'normal',
      submission_type TEXT NOT NULL DEFAULT 'show',
      existing_show_id TEXT NOT NULL DEFAULT '',
      submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      show_title TEXT NOT NULL,
      creator_name TEXT NOT NULL DEFAULT '',
      contact_email TEXT NOT NULL,
      official_site TEXT NOT NULL DEFAULT '',
      rss_or_listen_link TEXT NOT NULL DEFAULT '',
      genres TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      provenance_json TEXT NOT NULL DEFAULT '{}',
      review_notes TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT NOT NULL DEFAULT '',
      reviewed_at TEXT,
      import_candidate_id TEXT NOT NULL DEFAULT '',
      import_handoff_started_at TEXT,
      import_resolved_show_id TEXT NOT NULL DEFAULT '',
      source_ip TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS submission_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      submission_id TEXT NOT NULL REFERENCES show_submissions(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL CHECK (event_type IN (
        'submission-created', 'review-updated', 'status-changed',
        'submission-accepted', 'submission-rejected', 'priority-changed',
        'import-linked',
        'submission-resolved', 'publication-restored', 'listener-review-saved',
        'listener-review-published', 'listener-review-unpublished'
      )),
      actor_kind TEXT NOT NULL DEFAULT 'system' CHECK (actor_kind IN ('public', 'maintainer-session', 'system')),
      actor_label TEXT NOT NULL DEFAULT '',
      previous_status TEXT NOT NULL DEFAULT '' CHECK (previous_status IN ('', 'new', 'in-review', 'needs-follow-up', 'accepted', 'rejected')),
      next_status TEXT NOT NULL DEFAULT '' CHECK (next_status IN ('', 'new', 'in-review', 'needs-follow-up', 'accepted', 'rejected')),
      previous_priority TEXT NOT NULL DEFAULT '' CHECK (previous_priority IN ('', 'high', 'normal', 'low')),
      next_priority TEXT NOT NULL DEFAULT '' CHECK (next_priority IN ('', 'high', 'normal', 'low')),
      candidate_id TEXT NOT NULL DEFAULT '',
      show_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS submission_idempotency (
      idempotency_key TEXT PRIMARY KEY,
      payload_hash TEXT NOT NULL,
      submission_id TEXT NOT NULL UNIQUE REFERENCES show_submissions(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS published_listener_reviews (
      id TEXT PRIMARY KEY,
      submission_id TEXT NOT NULL UNIQUE REFERENCES show_submissions(id) ON DELETE CASCADE,
      show_id TEXT NOT NULL,
      author_name TEXT NOT NULL DEFAULT 'Anonymous listener',
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      rating_stars INTEGER NOT NULL CHECK (rating_stars BETWEEN 1 AND 5),
      voice_acting_score INTEGER CHECK (voice_acting_score IS NULL OR voice_acting_score BETWEEN 1 AND 10),
      sound_design_score INTEGER CHECK (sound_design_score IS NULL OR sound_design_score BETWEEN 1 AND 10),
      story_score INTEGER CHECK (story_score IS NULL OR story_score BETWEEN 1 AND 10),
      characters_score INTEGER CHECK (characters_score IS NULL OR characters_score BETWEEN 1 AND 10),
      ads_score INTEGER CHECK (ads_score IS NULL OR ads_score BETWEEN 1 AND 10),
      length_score INTEGER CHECK (length_score IS NULL OR length_score BETWEEN 1 AND 10),
      spoiler_level TEXT NOT NULL DEFAULT 'spoiler-free',
      best_for_json TEXT NOT NULL DEFAULT '[]',
      worked_best_json TEXT NOT NULL DEFAULT '[]',
      is_published INTEGER NOT NULL DEFAULT 0,
      published_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS listener_review_helpful_votes (
      review_id TEXT NOT NULL REFERENCES published_listener_reviews(id) ON DELETE CASCADE,
      profile_id TEXT NOT NULL REFERENCES community_profiles(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (review_id, profile_id)
    );

    CREATE TABLE IF NOT EXISTS catalog_import_candidates (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'discovered',
      scope_status TEXT NOT NULL DEFAULT 'in-scope',
      has_duplicate_match INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL DEFAULT '',
      creator_name TEXT NOT NULL DEFAULT '',
      canonical_id TEXT NOT NULL DEFAULT '',
      primary_source_type TEXT NOT NULL DEFAULT '',
      primary_source_key TEXT NOT NULL DEFAULT '',
      primary_source_url TEXT NOT NULL DEFAULT '',
      seed_query TEXT NOT NULL DEFAULT '',
      objective_json TEXT NOT NULL DEFAULT '{}',
      ai_suggestions_json TEXT NOT NULL DEFAULT '{}',
      provenance_json TEXT NOT NULL DEFAULT '{}',
      dedupe_json TEXT NOT NULL DEFAULT '{}',
      review_notes TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT NOT NULL DEFAULT '',
      reviewed_at TEXT,
      drafted_show_id TEXT NOT NULL DEFAULT '',
      published_show_id TEXT NOT NULL DEFAULT '',
      duplicate_of_show_id TEXT NOT NULL DEFAULT '',
      duplicate_of_candidate_id TEXT NOT NULL DEFAULT '',
      discovery_source_id TEXT NOT NULL DEFAULT '',
      discovery_run_id TEXT NOT NULL DEFAULT '',
      closed_at TEXT,
      submission_copies_redacted_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS catalog_import_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      candidate_id TEXT NOT NULL REFERENCES catalog_import_candidates(id) ON DELETE CASCADE,
      source_type TEXT NOT NULL,
      source_key TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      fetch_status TEXT NOT NULL DEFAULT 'fetched',
      payload_json TEXT NOT NULL DEFAULT '{}',
      normalized_json TEXT NOT NULL DEFAULT '{}',
      raw_compacted INTEGER NOT NULL DEFAULT 0,
      fetched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS catalog_import_events (
      id TEXT PRIMARY KEY,
      candidate_id TEXT NOT NULL REFERENCES catalog_import_candidates(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS catalog_import_runs (
      id TEXT PRIMARY KEY,
      run_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed',
      input_json TEXT NOT NULL DEFAULT '{}',
      summary_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS catalog_import_identities (
      identity_type TEXT NOT NULL,
      identity_value TEXT NOT NULL,
      candidate_id TEXT REFERENCES catalog_import_candidates(id) ON DELETE CASCADE,
      existing_show_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (identity_type, identity_value)
    );

    CREATE TABLE IF NOT EXISTS catalog_import_field_evidence (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      candidate_id TEXT NOT NULL REFERENCES catalog_import_candidates(id) ON DELETE CASCADE,
      field_name TEXT NOT NULL,
      value_json TEXT NOT NULL DEFAULT 'null',
      normalized_value TEXT NOT NULL DEFAULT '',
      source_snapshot_id INTEGER REFERENCES catalog_import_sources(id) ON DELETE SET NULL,
      source_type TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      confidence REAL NOT NULL DEFAULT 0,
      method TEXT NOT NULL DEFAULT 'direct',
      evidence_status TEXT NOT NULL DEFAULT 'candidate',
      selected INTEGER NOT NULL DEFAULT 0,
      source_submission_id TEXT NOT NULL DEFAULT '',
      observed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS catalog_import_jobs (
      id TEXT PRIMARY KEY,
      candidate_id TEXT NOT NULL REFERENCES catalog_import_candidates(id) ON DELETE CASCADE,
      run_id TEXT REFERENCES catalog_import_runs(id) ON DELETE SET NULL,
      job_type TEXT NOT NULL DEFAULT 'prepare',
      status TEXT NOT NULL DEFAULT 'queued',
      attempt_count INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 4,
      next_attempt_at TEXT,
      lease_owner TEXT NOT NULL DEFAULT '',
      lease_expires_at TEXT,
      input_revision INTEGER NOT NULL DEFAULT 1,
      payload_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT NOT NULL DEFAULT '{}',
      error_text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      started_at TEXT,
      completed_at TEXT,
      UNIQUE (candidate_id, job_type, input_revision)
    );

    CREATE TABLE IF NOT EXISTS catalog_import_source_cache (
      source_type TEXT NOT NULL,
      source_key TEXT NOT NULL,
      source_url TEXT NOT NULL DEFAULT '',
      fetch_status TEXT NOT NULL DEFAULT 'fetched',
      http_status INTEGER,
      etag TEXT NOT NULL DEFAULT '',
      last_modified TEXT NOT NULL DEFAULT '',
      payload_gzip BLOB,
      payload_hash TEXT NOT NULL DEFAULT '',
      raw_truncated INTEGER NOT NULL DEFAULT 0,
      normalized_json TEXT NOT NULL DEFAULT '{}',
      error_text TEXT NOT NULL DEFAULT '',
      fetched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at TEXT,
      PRIMARY KEY (source_type, source_key)
    );

    CREATE TABLE IF NOT EXISTS catalog_discovery_sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      source_type TEXT NOT NULL,
      query_text TEXT NOT NULL DEFAULT '',
      config_json TEXT NOT NULL DEFAULT '{}',
      enabled INTEGER NOT NULL DEFAULT 1,
      interval_minutes INTEGER NOT NULL DEFAULT 1440,
      last_checked_at TEXT,
      next_run_at TEXT,
      last_status TEXT NOT NULL DEFAULT 'idle',
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS catalog_discovery_runs (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES catalog_discovery_sources(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'queued',
      summary_json TEXT NOT NULL DEFAULT '{}',
      error_text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      started_at TEXT,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS catalog_discovery_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id TEXT NOT NULL REFERENCES catalog_discovery_sources(id) ON DELETE CASCADE,
      source_item_key TEXT NOT NULL,
      candidate_id TEXT REFERENCES catalog_import_candidates(id) ON DELETE SET NULL,
      existing_show_id TEXT NOT NULL DEFAULT '',
      disposition TEXT NOT NULL DEFAULT 'new',
      identity_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT NOT NULL DEFAULT '{}',
      first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_run_id TEXT REFERENCES catalog_discovery_runs(id) ON DELETE SET NULL,
      UNIQUE (source_id, source_item_key)
    );

    CREATE TABLE IF NOT EXISTS catalog_discovery_jobs (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES catalog_discovery_sources(id) ON DELETE CASCADE,
      run_id TEXT NOT NULL REFERENCES catalog_discovery_runs(id) ON DELETE CASCADE,
      job_type TEXT NOT NULL DEFAULT 'discover',
      status TEXT NOT NULL DEFAULT 'queued',
      attempt_count INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 4,
      next_attempt_at TEXT,
      lease_owner TEXT NOT NULL DEFAULT '',
      lease_expires_at TEXT,
      payload_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT NOT NULL DEFAULT '{}',
      error_text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      started_at TEXT,
      completed_at TEXT,
      UNIQUE (source_id, run_id, job_type)
    );

    CREATE TABLE IF NOT EXISTS collection_candidates (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'proposed',
      collection_type TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      definition_json TEXT NOT NULL DEFAULT '{}',
      matching_show_ids_json TEXT NOT NULL DEFAULT '[]',
      evidence_json TEXT NOT NULL DEFAULT '{}',
      confidence REAL NOT NULL DEFAULT 0,
      review_notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT NOT NULL DEFAULT '',
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS collection_memberships (
      collection_id TEXT NOT NULL,
      show_id TEXT NOT NULL,
      membership_state TEXT NOT NULL DEFAULT 'active',
      source_type TEXT NOT NULL,
      confidence REAL,
      reason_json TEXT NOT NULL DEFAULT '{}',
      rank INTEGER NOT NULL DEFAULT 0,
      generated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (collection_id, show_id)
    );

    CREATE TABLE IF NOT EXISTS collection_membership_overrides (
      collection_id TEXT NOT NULL,
      show_id TEXT NOT NULL,
      decision TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      actor TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (collection_id, show_id)
    );

    CREATE TABLE IF NOT EXISTS collection_events (
      id TEXT PRIMARY KEY,
      collection_id TEXT NOT NULL DEFAULT '',
      candidate_id TEXT NOT NULL DEFAULT '',
      show_id TEXT NOT NULL DEFAULT '',
      event_type TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS collection_runs (
      id TEXT PRIMARY KEY,
      run_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'completed',
      input_json TEXT NOT NULL DEFAULT '{}',
      summary_json TEXT NOT NULL DEFAULT '{}',
      error_text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS rate_limit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope TEXT NOT NULL,
      client_ip TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS maintainer_sessions (
      session_id TEXT PRIMARY KEY,
      expires_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS maintainer_sessions_expiry_idx ON maintainer_sessions(expires_at_ms);

    CREATE TABLE IF NOT EXISTS analytics_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS analytics_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      event_name TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      visitor_key TEXT NOT NULL DEFAULT '',
      session_key TEXT NOT NULL DEFAULT '',
      page_path TEXT NOT NULL DEFAULT '',
      show_id TEXT NOT NULL DEFAULT '',
      collection_id TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'direct',
      properties_json TEXT NOT NULL DEFAULT '{}',
      is_server_event INTEGER NOT NULL DEFAULT 0,
      dedupe_key TEXT
    );

    CREATE TABLE IF NOT EXISTS analytics_visitors (
      visitor_key TEXT PRIMARY KEY,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      first_source TEXT NOT NULL DEFAULT 'direct',
      last_source TEXT NOT NULL DEFAULT 'direct'
    );

    CREATE TABLE IF NOT EXISTS discord_notification_outbox (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      claimed_at TEXT,
      delivered_at TEXT,
      last_error_code TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_discord_notification_due
      ON discord_notification_outbox (status, next_attempt_at, created_at);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_analytics_events_dedupe
      ON analytics_events (dedupe_key)
      WHERE dedupe_key IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_analytics_events_time_name
      ON analytics_events (occurred_at, event_name);

    CREATE INDEX IF NOT EXISTS idx_analytics_events_show_time
      ON analytics_events (show_id, occurred_at);

    CREATE INDEX IF NOT EXISTS idx_analytics_events_path_time
      ON analytics_events (page_path, occurred_at);

    CREATE TABLE IF NOT EXISTS popularity_event_daily (
      show_id TEXT NOT NULL,
      event_day TEXT NOT NULL,
      signal TEXT NOT NULL,
      event_count INTEGER NOT NULL DEFAULT 0 CHECK (event_count >= 0),
      PRIMARY KEY (show_id, event_day, signal)
    );

    CREATE TABLE IF NOT EXISTS popularity_event_raw_daily (
      show_id TEXT NOT NULL,
      event_day TEXT NOT NULL,
      signal TEXT NOT NULL,
      event_count INTEGER NOT NULL DEFAULT 0 CHECK (event_count >= 0),
      PRIMARY KEY (show_id, event_day, signal)
    );

    CREATE TABLE IF NOT EXISTS popularity_contribution_limits (
      limit_key TEXT PRIMARY KEY,
      last_contributed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS analytics_event_classifications (
      event_id TEXT PRIMARY KEY,
      traffic_class TEXT NOT NULL CHECK (traffic_class IN ('normal', 'suspected_automation', 'high_confidence_automated', 'legacy_unclassified')),
      reason_codes_json TEXT NOT NULL DEFAULT '[]',
      popularity_eligible INTEGER NOT NULL DEFAULT 1 CHECK (popularity_eligible IN (0, 1)),
      policy_version TEXT NOT NULL DEFAULT '',
      classified_at TEXT NOT NULL,
      show_id TEXT NOT NULL DEFAULT '',
      event_day TEXT NOT NULL DEFAULT '',
      popularity_signal TEXT NOT NULL DEFAULT '',
      contribution_counted INTEGER NOT NULL DEFAULT 0 CHECK (contribution_counted IN (0, 1))
    );

    CREATE INDEX IF NOT EXISTS idx_analytics_event_classifications_class_time
      ON analytics_event_classifications (traffic_class, classified_at);

    CREATE TABLE IF NOT EXISTS analytics_event_eligibility_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL,
      previous_eligible INTEGER NOT NULL CHECK (previous_eligible IN (0, 1)),
      next_eligible INTEGER NOT NULL CHECK (next_eligible IN (0, 1)),
      reason TEXT NOT NULL,
      actor TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS popularity_event_eligible_daily (
      show_id TEXT NOT NULL,
      event_day TEXT NOT NULL,
      signal TEXT NOT NULL,
      event_count INTEGER NOT NULL DEFAULT 0 CHECK (event_count >= 0),
      PRIMARY KEY (show_id, event_day, signal)
    );

    CREATE INDEX IF NOT EXISTS idx_popularity_event_daily_day
      ON popularity_event_daily (event_day, show_id);

    CREATE INDEX IF NOT EXISTS idx_popularity_event_raw_daily_day
      ON popularity_event_raw_daily (event_day, show_id);

    CREATE INDEX IF NOT EXISTS idx_popularity_event_eligible_daily_day
      ON popularity_event_eligible_daily (event_day, show_id);

    CREATE INDEX IF NOT EXISTS idx_analytics_visitors_last_seen
      ON analytics_visitors (last_seen_at);

    CREATE INDEX IF NOT EXISTS idx_rating_submissions_podcast
      ON rating_submissions (podcast_id);

    CREATE INDEX IF NOT EXISTS idx_rating_submissions_profile
      ON rating_submissions (profile_id);

    CREATE INDEX IF NOT EXISTS idx_rating_events_podcast
      ON rating_events (podcast_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_community_abuse_hash_created
      ON community_abuse_events (abuse_hash, created_at_ms);

    CREATE INDEX IF NOT EXISTS idx_show_submissions_status
      ON show_submissions (status, submitted_at DESC);

    CREATE INDEX IF NOT EXISTS idx_published_listener_reviews_show
      ON published_listener_reviews (show_id, is_published, published_at DESC);

    CREATE INDEX IF NOT EXISTS idx_listener_review_helpful_votes_review
      ON listener_review_helpful_votes (review_id);

    CREATE INDEX IF NOT EXISTS idx_catalog_import_candidates_status
      ON catalog_import_candidates (status, updated_at DESC);

    CREATE INDEX IF NOT EXISTS idx_catalog_import_candidates_scope
      ON catalog_import_candidates (scope_status, updated_at DESC);

    CREATE INDEX IF NOT EXISTS idx_catalog_import_candidates_source
      ON catalog_import_candidates (primary_source_type, updated_at DESC);

    CREATE INDEX IF NOT EXISTS idx_catalog_import_sources_candidate
      ON catalog_import_sources (candidate_id, fetched_at DESC);

    CREATE INDEX IF NOT EXISTS idx_catalog_import_events_candidate
      ON catalog_import_events (candidate_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_catalog_import_source_cache_expiry
      ON catalog_import_source_cache (expires_at);

    CREATE INDEX IF NOT EXISTS idx_catalog_import_identities_candidate
      ON catalog_import_identities (candidate_id);

    CREATE INDEX IF NOT EXISTS idx_catalog_import_identities_show
      ON catalog_import_identities (existing_show_id);

    CREATE INDEX IF NOT EXISTS idx_catalog_import_evidence_candidate_field
      ON catalog_import_field_evidence (candidate_id, field_name, confidence DESC);

    CREATE INDEX IF NOT EXISTS idx_catalog_import_jobs_claim
      ON catalog_import_jobs (status, next_attempt_at, lease_expires_at, created_at);

    CREATE INDEX IF NOT EXISTS idx_catalog_import_jobs_candidate
      ON catalog_import_jobs (candidate_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_catalog_discovery_sources_due
      ON catalog_discovery_sources (enabled, next_run_at);

    CREATE INDEX IF NOT EXISTS idx_catalog_discovery_items_candidate
      ON catalog_discovery_items (candidate_id, last_seen_at DESC);

    CREATE INDEX IF NOT EXISTS idx_catalog_discovery_runs_source
      ON catalog_discovery_runs (source_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_catalog_discovery_jobs_claim
      ON catalog_discovery_jobs (status, next_attempt_at, lease_expires_at, created_at);

    CREATE INDEX IF NOT EXISTS idx_collection_candidates_status
      ON collection_candidates (status, updated_at DESC);

    CREATE INDEX IF NOT EXISTS idx_collection_memberships_collection
      ON collection_memberships (collection_id, membership_state, rank, updated_at DESC);

    CREATE INDEX IF NOT EXISTS idx_collection_memberships_show
      ON collection_memberships (show_id, membership_state);

    CREATE INDEX IF NOT EXISTS idx_collection_events_collection
      ON collection_events (collection_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_collection_events_candidate
      ON collection_events (candidate_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_rate_limit_scope_ip_created
      ON rate_limit_events (scope, client_ip, created_at_ms);
    `);

  ensureColumn(db, "show_submissions", "submission_type", "submission_type TEXT NOT NULL DEFAULT 'show'");
  ensureColumn(db, "show_submissions", "priority", "priority TEXT NOT NULL DEFAULT 'normal'");
  ensureColumn(db, "show_submissions", "existing_show_id", "existing_show_id TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "show_submissions", "payload_json", "payload_json TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, "show_submissions", "provenance_json", "provenance_json TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, "show_submissions", "review_notes", "review_notes TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "show_submissions", "reviewed_by", "reviewed_by TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "show_submissions", "reviewed_at", "reviewed_at TEXT");
  ensureColumn(db, "show_submissions", "import_candidate_id", "import_candidate_id TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "show_submissions", "import_handoff_started_at", "import_handoff_started_at TEXT");
  ensureColumn(db, "show_submissions", "import_resolved_show_id", "import_resolved_show_id TEXT NOT NULL DEFAULT ''");
  db.exec("CREATE INDEX IF NOT EXISTS idx_show_submissions_import_candidate ON show_submissions (import_candidate_id, status, submitted_at DESC)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_submission_events_timeline ON submission_events (submission_id, id DESC)");
  ensureColumn(
    db,
    "catalog_import_candidates",
    "scope_status",
    "scope_status TEXT NOT NULL DEFAULT 'in-scope'",
  );
  ensureColumn(
    db,
    "catalog_import_candidates",
    "has_duplicate_match",
    "has_duplicate_match INTEGER NOT NULL DEFAULT 0",
  );
  ensureColumn(db, "catalog_import_candidates", "title", "title TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_candidates", "creator_name", "creator_name TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_candidates", "canonical_id", "canonical_id TEXT NOT NULL DEFAULT ''");
  ensureColumn(
    db,
    "catalog_import_candidates",
    "primary_source_type",
    "primary_source_type TEXT NOT NULL DEFAULT ''",
  );
  ensureColumn(
    db,
    "catalog_import_candidates",
    "primary_source_key",
    "primary_source_key TEXT NOT NULL DEFAULT ''",
  );
  ensureColumn(
    db,
    "catalog_import_candidates",
    "primary_source_url",
    "primary_source_url TEXT NOT NULL DEFAULT ''",
  );
  ensureColumn(db, "catalog_import_candidates", "seed_query", "seed_query TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_candidates", "objective_json", "objective_json TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(
    db,
    "catalog_import_candidates",
    "ai_suggestions_json",
    "ai_suggestions_json TEXT NOT NULL DEFAULT '{}'",
  );
  ensureColumn(
    db,
    "catalog_import_candidates",
    "provenance_json",
    "provenance_json TEXT NOT NULL DEFAULT '{}'",
  );
  ensureColumn(db, "catalog_import_candidates", "dedupe_json", "dedupe_json TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, "catalog_import_candidates", "review_notes", "review_notes TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_candidates", "reviewed_by", "reviewed_by TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_candidates", "reviewed_at", "reviewed_at TEXT");
  ensureColumn(db, "catalog_import_candidates", "facts_reviewed_by", "facts_reviewed_by TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_candidates", "facts_reviewed_at", "facts_reviewed_at TEXT");
  ensureColumn(db, "catalog_import_candidates", "facts_reviewed_revision", "facts_reviewed_revision INTEGER");
  ensureColumn(
    db,
    "catalog_import_candidates",
    "drafted_show_id",
    "drafted_show_id TEXT NOT NULL DEFAULT ''",
  );
  ensureColumn(
    db,
    "catalog_import_candidates",
    "published_show_id",
    "published_show_id TEXT NOT NULL DEFAULT ''",
  );
  ensureColumn(
    db,
    "catalog_import_candidates",
    "duplicate_of_show_id",
    "duplicate_of_show_id TEXT NOT NULL DEFAULT ''",
  );
  ensureColumn(
    db,
    "catalog_import_candidates",
    "duplicate_of_candidate_id",
    "duplicate_of_candidate_id TEXT NOT NULL DEFAULT ''",
  );
  ensureColumn(db, "catalog_import_candidates", "discovery_source_id", "discovery_source_id TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_candidates", "discovery_run_id", "discovery_run_id TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_candidates", "closed_at", "closed_at TEXT");
  ensureColumn(db, "catalog_import_candidates", "submission_copies_redacted_at", "submission_copies_redacted_at TEXT");
  ensureColumn(db, "catalog_import_candidates", "mode", "mode TEXT NOT NULL DEFAULT 'create'");
  ensureColumn(db, "catalog_import_candidates", "existing_show_id", "existing_show_id TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_candidates", "prepared_record_json", "prepared_record_json TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, "catalog_import_candidates", "readiness_json", "readiness_json TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, "catalog_import_candidates", "conflicts_json", "conflicts_json TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, "catalog_import_candidates", "source_health_json", "source_health_json TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, "catalog_import_candidates", "locked_fields_json", "locked_fields_json TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(db, "catalog_import_candidates", "cover_stage_json", "cover_stage_json TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, "catalog_import_candidates", "pipeline_version", "pipeline_version TEXT NOT NULL DEFAULT '2'");
  ensureColumn(db, "catalog_import_candidates", "input_revision", "input_revision INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "catalog_import_candidates", "last_run_id", "last_run_id TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_candidates", "last_error", "last_error TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_sources", "http_status", "http_status INTEGER");
  ensureColumn(db, "catalog_import_sources", "etag", "etag TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_sources", "last_modified", "last_modified TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_sources", "payload_hash", "payload_hash TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_sources", "payload_gzip", "payload_gzip BLOB");
  ensureColumn(db, "catalog_import_sources", "raw_truncated", "raw_truncated INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "catalog_import_sources", "raw_compacted", "raw_compacted INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "catalog_import_field_evidence", "source_submission_id", "source_submission_id TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "catalog_import_runs", "updated_at", "updated_at TEXT");
  ensureColumn(db, "catalog_import_runs", "started_at", "started_at TEXT");
  ensureColumn(db, "catalog_import_runs", "completed_at", "completed_at TEXT");
  ensureColumn(db, "community_profiles", "voter_hash", "voter_hash TEXT");
  ensureColumn(db, "community_profiles", "last_abuse_hash", "last_abuse_hash TEXT");
  ensureColumn(db, "rating_submissions", "verified_at", "verified_at TEXT");
  ensureColumn(db, "rating_submissions", "abuse_hash", "abuse_hash TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "rating_events", "abuse_hash", "abuse_hash TEXT NOT NULL DEFAULT ''");

  applyMigrationOnce(db, "catalog-import-copy-retention-owners-2026-12-02", () => {
    db.exec(`
      CREATE TABLE catalog_import_retention_queue (
        candidate_id TEXT PRIMARY KEY REFERENCES catalog_import_candidates(id) ON DELETE CASCADE
      );

      CREATE TABLE catalog_import_retention_state (
        policy TEXT PRIMARY KEY,
        last_candidate_id TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE catalog_import_retention_source_owners (
        candidate_id TEXT NOT NULL REFERENCES catalog_import_candidates(id) ON DELETE CASCADE,
        source_submission_id TEXT NOT NULL,
        owner_kind TEXT NOT NULL CHECK (owner_kind IN ('objective', 'evidence')),
        owner_key TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (candidate_id, source_submission_id, owner_kind, owner_key)
      );

      CREATE TABLE catalog_import_retention_cache_owners (
        candidate_id TEXT NOT NULL REFERENCES catalog_import_candidates(id) ON DELETE CASCADE,
        source_type TEXT NOT NULL,
        source_key TEXT NOT NULL,
        PRIMARY KEY (candidate_id, source_type, source_key)
      );

      CREATE TABLE catalog_import_retention_unsafe_candidates (
        candidate_id TEXT NOT NULL REFERENCES catalog_import_candidates(id) ON DELETE CASCADE,
        reason TEXT NOT NULL,
        PRIMARY KEY (candidate_id, reason)
      );

      CREATE INDEX idx_catalog_import_retention_queue_candidate
        ON catalog_import_retention_queue (candidate_id);
      CREATE INDEX idx_catalog_import_retention_source_owner_id
        ON catalog_import_retention_source_owners (source_submission_id, candidate_id);
      CREATE INDEX idx_catalog_import_retention_cache_owner_key
        ON catalog_import_retention_cache_owners (source_type, source_key, candidate_id);
      CREATE INDEX idx_catalog_import_candidates_duplicate_ref
        ON catalog_import_candidates (duplicate_of_candidate_id);
      CREATE INDEX idx_catalog_import_candidates_last_run
        ON catalog_import_candidates (last_run_id);
      CREATE INDEX idx_catalog_import_jobs_run
        ON catalog_import_jobs (run_id);
      CREATE INDEX idx_catalog_import_evidence_submission_owner
        ON catalog_import_field_evidence (source_submission_id, candidate_id)
        WHERE source_type = 'submission' AND source_submission_id <> '';
      CREATE INDEX idx_catalog_import_sources_key_candidate
        ON catalog_import_sources (source_type, source_key, candidate_id);

      INSERT INTO catalog_import_retention_state (policy, last_candidate_id)
      VALUES ('closed-submission-copies-v1', '');

      CREATE TRIGGER catalog_import_retention_queue_insert
      AFTER INSERT ON catalog_import_candidates
      WHEN NEW.status IN ('duplicate', 'rejected') AND NEW.closed_at IS NOT NULL
        AND NEW.submission_copies_redacted_at IS NULL
      BEGIN
        INSERT OR IGNORE INTO catalog_import_retention_queue (candidate_id) VALUES (NEW.id);
      END;

      CREATE TRIGGER catalog_import_retention_queue_update
      AFTER UPDATE OF status, closed_at, submission_copies_redacted_at ON catalog_import_candidates
      BEGIN
        DELETE FROM catalog_import_retention_queue
        WHERE candidate_id = NEW.id
          AND (NEW.status NOT IN ('duplicate', 'rejected') OR NEW.closed_at IS NULL
            OR NEW.submission_copies_redacted_at IS NOT NULL);
        INSERT OR IGNORE INTO catalog_import_retention_queue (candidate_id)
        SELECT NEW.id
        WHERE NEW.status IN ('duplicate', 'rejected') AND NEW.closed_at IS NOT NULL
          AND NEW.submission_copies_redacted_at IS NULL;
      END;

      CREATE TRIGGER catalog_import_retention_objective_owner_insert
      AFTER INSERT ON catalog_import_candidates
      BEGIN
        INSERT OR IGNORE INTO catalog_import_retention_source_owners
          (candidate_id, source_submission_id, owner_kind, owner_key)
        SELECT NEW.id, item.value, 'objective', ''
        FROM json_each(
          CASE WHEN json_valid(NEW.objective_json) THEN NEW.objective_json ELSE '{}' END,
          '$.sourceSubmissionIds'
        ) AS item
        WHERE json_type(CASE WHEN json_valid(NEW.objective_json) THEN NEW.objective_json ELSE '{}' END,
            '$.sourceSubmissionIds') = 'array'
          AND item.type = 'text' AND trim(item.value) <> '';
        INSERT OR IGNORE INTO catalog_import_retention_unsafe_candidates (candidate_id, reason)
        SELECT NEW.id, 'malformed-objective-json'
        WHERE NOT json_valid(NEW.objective_json)
          OR json_type(CASE WHEN json_valid(NEW.objective_json) THEN NEW.objective_json ELSE '{}' END, '$') <> 'object';
        INSERT OR IGNORE INTO catalog_import_retention_unsafe_candidates (candidate_id, reason)
        SELECT NEW.id, 'malformed-source-id-list'
        WHERE json_valid(NEW.objective_json)
          AND json_type(NEW.objective_json, '$.sourceSubmissionIds') IS NOT NULL
          AND (json_type(NEW.objective_json, '$.sourceSubmissionIds') <> 'array'
            OR EXISTS (
              SELECT 1 FROM json_each(NEW.objective_json, '$.sourceSubmissionIds') AS item
              WHERE item.type <> 'text' OR trim(item.value) = ''
            ));
      END;

      CREATE TRIGGER catalog_import_retention_objective_owner_update
      AFTER UPDATE OF objective_json ON catalog_import_candidates
      BEGIN
        DELETE FROM catalog_import_retention_source_owners
        WHERE candidate_id = NEW.id AND owner_kind = 'objective';
        DELETE FROM catalog_import_retention_unsafe_candidates
        WHERE candidate_id = NEW.id AND reason IN ('malformed-objective-json', 'malformed-source-id-list');
        INSERT OR IGNORE INTO catalog_import_retention_source_owners
          (candidate_id, source_submission_id, owner_kind, owner_key)
        SELECT NEW.id, item.value, 'objective', ''
        FROM json_each(
          CASE WHEN json_valid(NEW.objective_json) THEN NEW.objective_json ELSE '{}' END,
          '$.sourceSubmissionIds'
        ) AS item
        WHERE json_type(CASE WHEN json_valid(NEW.objective_json) THEN NEW.objective_json ELSE '{}' END,
            '$.sourceSubmissionIds') = 'array'
          AND item.type = 'text' AND trim(item.value) <> '';
        INSERT OR IGNORE INTO catalog_import_retention_unsafe_candidates (candidate_id, reason)
        SELECT NEW.id, 'malformed-objective-json'
        WHERE NOT json_valid(NEW.objective_json)
          OR json_type(CASE WHEN json_valid(NEW.objective_json) THEN NEW.objective_json ELSE '{}' END, '$') <> 'object';
        INSERT OR IGNORE INTO catalog_import_retention_unsafe_candidates (candidate_id, reason)
        SELECT NEW.id, 'malformed-source-id-list'
        WHERE json_valid(NEW.objective_json)
          AND json_type(NEW.objective_json, '$.sourceSubmissionIds') IS NOT NULL
          AND (json_type(NEW.objective_json, '$.sourceSubmissionIds') <> 'array'
            OR EXISTS (
              SELECT 1 FROM json_each(NEW.objective_json, '$.sourceSubmissionIds') AS item
              WHERE item.type <> 'text' OR trim(item.value) = ''
            ));
      END;

      CREATE TRIGGER catalog_import_retention_evidence_owner_insert
      AFTER INSERT ON catalog_import_field_evidence
      BEGIN
        INSERT OR IGNORE INTO catalog_import_retention_source_owners
          (candidate_id, source_submission_id, owner_kind, owner_key)
        SELECT NEW.candidate_id, NEW.source_submission_id, 'evidence', CAST(NEW.id AS TEXT)
        WHERE NEW.source_type = 'submission' AND trim(NEW.source_submission_id) <> '';
        INSERT OR IGNORE INTO catalog_import_retention_unsafe_candidates (candidate_id, reason)
        SELECT NEW.candidate_id, 'malformed-evidence-json' WHERE NOT json_valid(NEW.value_json);
      END;

      CREATE TRIGGER catalog_import_retention_evidence_owner_update
      AFTER UPDATE OF candidate_id, source_type, source_submission_id, value_json ON catalog_import_field_evidence
      BEGIN
        DELETE FROM catalog_import_retention_source_owners
        WHERE owner_kind = 'evidence' AND owner_key = CAST(OLD.id AS TEXT);
        INSERT OR IGNORE INTO catalog_import_retention_source_owners
          (candidate_id, source_submission_id, owner_kind, owner_key)
        SELECT NEW.candidate_id, NEW.source_submission_id, 'evidence', CAST(NEW.id AS TEXT)
        WHERE NEW.source_type = 'submission' AND trim(NEW.source_submission_id) <> '';
        DELETE FROM catalog_import_retention_unsafe_candidates
        WHERE candidate_id IN (OLD.candidate_id, NEW.candidate_id) AND reason = 'malformed-evidence-json';
        INSERT OR IGNORE INTO catalog_import_retention_unsafe_candidates (candidate_id, reason)
        SELECT candidate_id, 'malformed-evidence-json'
        FROM catalog_import_field_evidence
        WHERE candidate_id IN (OLD.candidate_id, NEW.candidate_id) AND NOT json_valid(value_json)
        GROUP BY candidate_id;
      END;

      CREATE TRIGGER catalog_import_retention_evidence_owner_delete
      AFTER DELETE ON catalog_import_field_evidence
      BEGIN
        DELETE FROM catalog_import_retention_source_owners
        WHERE owner_kind = 'evidence' AND owner_key = CAST(OLD.id AS TEXT);
        DELETE FROM catalog_import_retention_unsafe_candidates
        WHERE candidate_id = OLD.candidate_id AND reason = 'malformed-evidence-json';
        INSERT OR IGNORE INTO catalog_import_retention_unsafe_candidates (candidate_id, reason)
        SELECT candidate_id, 'malformed-evidence-json'
        FROM catalog_import_field_evidence
        WHERE candidate_id = OLD.candidate_id AND NOT json_valid(value_json)
        GROUP BY candidate_id;
      END;

      INSERT OR IGNORE INTO catalog_import_retention_queue (candidate_id)
      SELECT id FROM catalog_import_candidates
      WHERE status IN ('duplicate', 'rejected') AND closed_at IS NOT NULL
        AND submission_copies_redacted_at IS NULL;

      INSERT OR IGNORE INTO catalog_import_retention_source_owners
        (candidate_id, source_submission_id, owner_kind, owner_key)
      SELECT candidate_id, source_submission_id, 'evidence', CAST(id AS TEXT)
      FROM catalog_import_field_evidence
      WHERE source_type = 'submission' AND trim(source_submission_id) <> '';

      INSERT OR IGNORE INTO catalog_import_retention_source_owners
        (candidate_id, source_submission_id, owner_kind, owner_key)
      SELECT candidate.id, item.value, 'objective', ''
      FROM catalog_import_candidates AS candidate,
        json_each(
          CASE WHEN json_valid(candidate.objective_json) THEN candidate.objective_json ELSE '{}' END,
          '$.sourceSubmissionIds'
        ) AS item
      WHERE json_type(CASE WHEN json_valid(candidate.objective_json) THEN candidate.objective_json ELSE '{}' END,
          '$.sourceSubmissionIds') = 'array'
        AND item.type = 'text' AND trim(item.value) <> '';

      INSERT OR IGNORE INTO catalog_import_retention_unsafe_candidates (candidate_id, reason)
      SELECT id, 'malformed-objective-json'
      FROM catalog_import_candidates
      WHERE NOT json_valid(objective_json)
        OR json_type(CASE WHEN json_valid(objective_json) THEN objective_json ELSE '{}' END, '$') <> 'object';

      INSERT OR IGNORE INTO catalog_import_retention_unsafe_candidates (candidate_id, reason)
      SELECT candidate.id, 'malformed-source-id-list'
      FROM catalog_import_candidates AS candidate
      WHERE json_valid(candidate.objective_json)
        AND json_type(candidate.objective_json, '$.sourceSubmissionIds') IS NOT NULL
        AND (json_type(candidate.objective_json, '$.sourceSubmissionIds') <> 'array'
          OR EXISTS (
            SELECT 1 FROM json_each(candidate.objective_json, '$.sourceSubmissionIds') AS item
            WHERE item.type <> 'text' OR trim(item.value) = ''
          ));

      INSERT OR IGNORE INTO catalog_import_retention_unsafe_candidates (candidate_id, reason)
      SELECT candidate_id, 'malformed-evidence-json'
      FROM catalog_import_field_evidence
      WHERE NOT json_valid(value_json)
      GROUP BY candidate_id;
    `);
  });

  applyMigrationOnce(db, "first-party-analytics-2026-09-15", () => {
    db.prepare(
      "INSERT OR IGNORE INTO analytics_meta (key, value) VALUES ('tracking_started_at', ?)",
    ).run(new Date().toISOString());
  });
  ensureColumn(
    db,
    "published_listener_reviews",
    "voice_acting_score",
    "voice_acting_score INTEGER CHECK (voice_acting_score IS NULL OR voice_acting_score BETWEEN 1 AND 10)",
  );
  ensureColumn(
    db,
    "published_listener_reviews",
    "sound_design_score",
    "sound_design_score INTEGER CHECK (sound_design_score IS NULL OR sound_design_score BETWEEN 1 AND 10)",
  );
  ensureColumn(
    db,
    "published_listener_reviews",
    "story_score",
    "story_score INTEGER CHECK (story_score IS NULL OR story_score BETWEEN 1 AND 10)",
  );
  ensureColumn(
    db,
    "published_listener_reviews",
    "characters_score",
    "characters_score INTEGER CHECK (characters_score IS NULL OR characters_score BETWEEN 1 AND 10)",
  );
  ensureColumn(
    db,
    "published_listener_reviews",
    "ads_score",
    "ads_score INTEGER CHECK (ads_score IS NULL OR ads_score BETWEEN 1 AND 10)",
  );
  ensureColumn(
    db,
    "published_listener_reviews",
    "length_score",
    "length_score INTEGER CHECK (length_score IS NULL OR length_score BETWEEN 1 AND 10)",
  );

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_community_profiles_voter_hash
      ON community_profiles (voter_hash)
      WHERE voter_hash IS NOT NULL;
  `);

  applyMigrationOnce(db, "community-device-voting-reset-2026-06-21", () => {
    db.prepare("DELETE FROM rating_events").run();
    db.prepare("DELETE FROM rating_submissions").run();
  });

  applyMigrationOnce(db, "catalog-import-v2-statuses-2026-07-14", () => {
    db.exec(`
      UPDATE catalog_import_candidates SET status = 'queued' WHERE status = 'discovered';
      UPDATE catalog_import_candidates SET status = 'needs-review' WHERE status IN ('hydrated', 'drafted');
    `);
  });

  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS catalog_import_candidates_fts USING fts5(
      title,
      creator_name,
      seed_query,
      review_notes,
      content='catalog_import_candidates',
      content_rowid='rowid'
    );

    CREATE TRIGGER IF NOT EXISTS catalog_import_candidates_fts_insert AFTER INSERT ON catalog_import_candidates BEGIN
      INSERT INTO catalog_import_candidates_fts(rowid, title, creator_name, seed_query, review_notes)
      VALUES (new.rowid, new.title, new.creator_name, new.seed_query, new.review_notes);
    END;

    CREATE TRIGGER IF NOT EXISTS catalog_import_candidates_fts_delete AFTER DELETE ON catalog_import_candidates BEGIN
      INSERT INTO catalog_import_candidates_fts(catalog_import_candidates_fts, rowid, title, creator_name, seed_query, review_notes)
      VALUES ('delete', old.rowid, old.title, old.creator_name, old.seed_query, old.review_notes);
    END;

    CREATE TRIGGER IF NOT EXISTS catalog_import_candidates_fts_update AFTER UPDATE ON catalog_import_candidates BEGIN
      INSERT INTO catalog_import_candidates_fts(catalog_import_candidates_fts, rowid, title, creator_name, seed_query, review_notes)
      VALUES ('delete', old.rowid, old.title, old.creator_name, old.seed_query, old.review_notes);
      INSERT INTO catalog_import_candidates_fts(rowid, title, creator_name, seed_query, review_notes)
      VALUES (new.rowid, new.title, new.creator_name, new.seed_query, new.review_notes);
    END;
  `);

    applyMigrationOnce(db, "catalog-import-v2-fts-backfill-2026-07-14", () => {
      db.prepare("INSERT INTO catalog_import_candidates_fts(catalog_import_candidates_fts) VALUES ('rebuild')").run();
    });
  });

  runMigrations();
}

function openDatabase(dbPath, {
  synchronous = process.env.SQLITE_SYNCHRONOUS,
  onMigrationsComplete,
} = {}) {
  const synchronousMode = resolveSynchronousMode(synchronous);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma(`synchronous = ${synchronousMode}`);
  db.pragma("busy_timeout = 5000");
  try {
    const migrationStartedAt = process.hrtime.bigint();
    migrate(db);
    const migrationLockDurationMs = Number(process.hrtime.bigint() - migrationStartedAt) / 1_000_000;
    if (typeof onMigrationsComplete === "function") onMigrationsComplete(migrationLockDurationMs);
    // better-sqlite3 waits synchronously: a long competing maintenance writer
    // must not stall every public request on this process's event loop.
    // Startup migration retains the larger allowance above.
    db.pragma("busy_timeout = 100");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

module.exports = {
  openDatabase,
};

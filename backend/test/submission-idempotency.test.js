const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { webcrypto } = require("node:crypto");
const express = require("express");

const { createSubmissionRouter } = require("../lib/routes/submission-routes");
const { openDatabase } = require("../lib/store/database");
const { createSubmissionStore } = require("../lib/store/submission-store");
const { createSubmissionService } = require("../lib/services/submission-service");

const IDEMPOTENCY_KEY = "3c3a80a8-771a-4f4e-9f4b-866686144e59";
const TEST_PAYLOAD = {
  intakeVersion: 2,
  submissionType: "show",
  showTitle: "The Retry Signal",
  listenLinks: [{ label: "RSS Feed", url: "https://example.com/retry-signal.xml" }],
  website: "",
};

async function createRuntime(t, { rateLimiter = null } = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-submission-idempotency-"));
  const db = openDatabase(path.join(tempDir, "community.sqlite"));
  const store = createSubmissionStore({ db });
  const service = createSubmissionService({ store, rateLimiter });
  const analytics = [];
  const notifications = [];
  const notificationState = { attempts: 0, failNext: false, eventIds: new Set() };
  const app = express();
  app.use(express.json({ limit: "32kb" }));
  app.use("/api/submissions", createSubmissionRouter({
    submissionService: service,
    analyticsStore: { recordServerInteraction: (event) => analytics.push(event) },
    discordNotifications: {
      enqueueContribution(event) {
        notificationState.attempts += 1;
        if (notificationState.failNext) {
          notificationState.failNext = false;
          return false;
        }
        if (!notificationState.eventIds.has(event.eventId)) {
          notificationState.eventIds.add(event.eventId);
          notifications.push(event);
        }
        return true;
      },
    },
  }));
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    return res.status(error.statusCode || 500).json({ error: error.message || "Request failed." });
  });

  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  return {
    analytics,
    baseUrl,
    db,
    notifications,
    notificationState,
  };
}

async function postSubmission(runtime, payload, idempotencyKey = "") {
  return fetch(`${runtime.baseUrl}/api/submissions/shows`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: JSON.stringify(payload),
  });
}

async function postSubmissionBody(runtime, body, idempotencyKey = "") {
  return fetch(`${runtime.baseUrl}/api/submissions/shows`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body,
  });
}

function submissionCount(db) {
  return db.prepare("SELECT COUNT(*) AS count FROM show_submissions").get().count;
}

function submissionEventCount(db, submissionId) {
  return db.prepare("SELECT COUNT(*) AS count FROM submission_events WHERE submission_id = ?").get(submissionId).count;
}

test("concurrent retries return one receipt and emit side effects once", async (t) => {
  let rateLimitChecks = 0;
  const runtime = await createRuntime(t, {
    rateLimiter: {
      check() {
        rateLimitChecks += 1;
      },
    },
  });
  runtime.notificationState.failNext = true;

  const responses = await Promise.all([
    postSubmission(runtime, TEST_PAYLOAD, IDEMPOTENCY_KEY),
    postSubmission(runtime, TEST_PAYLOAD, IDEMPOTENCY_KEY),
  ]);
  const results = await Promise.all(responses.map((response) => response.json()));

  assert.deepEqual(responses.map((response) => response.status), [201, 201]);
  assert.equal(results[0].submissionId, results[1].submissionId);
  assert.equal(submissionCount(runtime.db), 1);
  assert.equal(submissionEventCount(runtime.db, results[0].submissionId), 1);
  assert.equal(rateLimitChecks, 1);
  assert.equal(runtime.analytics.length, 1);
  assert.equal(runtime.notifications.length, 1);
  assert.equal(runtime.notificationState.attempts, 2);
  assert.equal(runtime.analytics[0].properties.submission_type, "show");
});

test("reusing a key for changed form data conflicts without creating another row", async (t) => {
  const runtime = await createRuntime(t);
  const first = await postSubmission(runtime, TEST_PAYLOAD, IDEMPOTENCY_KEY);
  const changed = await postSubmission(runtime, {
    ...TEST_PAYLOAD,
    showTitle: "A Different Signal",
  }, IDEMPOTENCY_KEY);
  const body = await changed.json();

  assert.equal(first.status, 201);
  assert.equal(changed.status, 409);
  assert.match(body.error, /already used for different form data/i);
  assert.equal(submissionCount(runtime.db), 1);
  const submissionId = (await first.json()).submissionId;
  assert.equal(submissionEventCount(runtime.db, submissionId), 1);
  assert.equal(runtime.analytics.length, 1);
  assert.equal(runtime.notifications.length, 1);
  assert.equal(runtime.notificationState.attempts, 1);
});

test("deeply nested unknown submission JSON returns a bounded client error before persistence", async (t) => {
  let rateLimitChecks = 0;
  const runtime = await createRuntime(t, {
    rateLimiter: { check() { rateLimitChecks += 1; } },
  });
  const nestedBody = `${JSON.stringify(TEST_PAYLOAD).slice(0, -1)},"unknown":${"[".repeat(150)}0${"]".repeat(150)}}`;
  const response = await postSubmissionBody(runtime, nestedBody, IDEMPOTENCY_KEY);
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.match(body.error, /nesting is too deep/i);
  assert.equal(submissionCount(runtime.db), 0);
  assert.equal(rateLimitChecks, 0);
  assert.equal(runtime.analytics.length, 0);
  assert.equal(runtime.notifications.length, 0);
});

test("idempotency hashing treats reordered object properties as the same request", async (t) => {
  const runtime = await createRuntime(t);
  const first = await postSubmission(runtime, TEST_PAYLOAD, IDEMPOTENCY_KEY);
  const reordered = Object.fromEntries(Object.entries(TEST_PAYLOAD).reverse());
  const retry = await postSubmission(runtime, reordered, IDEMPOTENCY_KEY);
  const firstBody = await first.json();
  const retryBody = await retry.json();

  assert.equal(first.status, 201);
  assert.equal(retry.status, 201);
  assert.equal(retryBody.submissionId, firstBody.submissionId);
  assert.equal(submissionCount(runtime.db), 1);
});

test("different keys allow a deliberate second submission and legacy clients remain supported", async (t) => {
  const runtime = await createRuntime(t);
  const first = await postSubmission(runtime, TEST_PAYLOAD, IDEMPOTENCY_KEY);
  const second = await postSubmission(runtime, TEST_PAYLOAD, "9ff1a48e-bf14-4a60-bcb8-908fb9cd5ca1");
  const legacy = await postSubmission(runtime, {
    showTitle: "A Legacy Show",
    listenLinks: [{ label: "Website", url: "https://example.com/legacy" }],
    website: "",
  });

  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.equal(legacy.status, 201);
  assert.equal(submissionCount(runtime.db), 3);
});

test("unsupported explicit types and malformed idempotency keys fail closed", async (t) => {
  const runtime = await createRuntime(t);
  const honeypot = await postSubmission(runtime, {
    ...TEST_PAYLOAD,
    submissionType: "invalid-but-hidden",
    website: "bot-filled-field",
  });
  const invalidType = await postSubmission(runtime, {
    ...TEST_PAYLOAD,
    submissionType: "creator-verifcation",
  });
  const invalidKey = await postSubmission(runtime, TEST_PAYLOAD, "not-a-uuid");
  const honeypotBody = await honeypot.json();
  const invalidTypeBody = await invalidType.json();
  const invalidKeyBody = await invalidKey.json();

  assert.equal(honeypot.status, 202);
  assert.deepEqual(honeypotBody, { accepted: true });
  assert.equal(invalidType.status, 400);
  assert.match(invalidTypeBody.error, /valid submission type/i);
  assert.equal(invalidKey.status, 400);
  assert.match(invalidKeyBody.error, /idempotency-key must be a uuid/i);
  assert.equal(submissionCount(runtime.db), 0);
});

test("browser retry keys survive a page reload and are cleared after success", async () => {
  const { createSubmissionIdempotencyManager } = await import(pathToFileURL(
    path.resolve(__dirname, "../../shared/app/submit/idempotency.js"),
  ).href);
  const values = new Map();
  const storage = {
    getItem(key) { return values.get(key) || null; },
    setItem(key, value) { values.set(key, String(value)); },
  };
  const options = { storage, cryptoImpl: webcrypto, encoder: new TextEncoder() };
  const body = JSON.stringify(TEST_PAYLOAD);
  const firstManager = createSubmissionIdempotencyManager(options);
  const first = await firstManager.getKey(body);
  const reloadedManager = createSubmissionIdempotencyManager(options);
  const replay = await reloadedManager.getKey(body);
  const edited = await reloadedManager.getKey(JSON.stringify({ ...TEST_PAYLOAD, showTitle: "Edited Signal" }));

  assert.equal(replay.key, first.key);
  assert.equal(replay.fingerprint, first.fingerprint);
  assert.notEqual(edited.key, first.key);
  reloadedManager.clearKey(body, replay.key, replay.fingerprint);
  const afterSuccess = await createSubmissionIdempotencyManager(options).getKey(body);
  assert.notEqual(afterSuccess.key, first.key);
});

test("expired and implausibly future-dated browser fingerprints are pruned", async () => {
  const { createSubmissionIdempotencyManager } = await import(pathToFileURL(
    path.resolve(__dirname, "../../shared/app/submit/idempotency.js"),
  ).href);
  const values = new Map();
  const storage = {
    getItem(key) { return values.get(key) || null; },
    setItem(key, value) { values.set(key, String(value)); },
  };
  let nowMs = Date.UTC(2026, 11, 1);
  const options = { storage, cryptoImpl: webcrypto, encoder: new TextEncoder(), clock: () => nowMs };
  const body = JSON.stringify(TEST_PAYLOAD);
  const manager = createSubmissionIdempotencyManager(options);
  const first = await manager.getKey(body);
  nowMs += 31 * 24 * 60 * 60 * 1000;
  const afterExpiry = await manager.getKey(body);
  assert.notEqual(afterExpiry.key, first.key);

  const storageKey = "echo-archives-submission-idempotency-v1";
  const expiredEntries = JSON.parse(storage.getItem(storageKey));
  assert.deepEqual(expiredEntries.map((entry) => entry.key), [afterExpiry.key]);

  const futureKey = "44444444-4444-4444-8444-444444444444";
  storage.setItem(storageKey, JSON.stringify([
    ...expiredEntries,
    { key: futureKey, fingerprint: "d".repeat(64), createdAt: nowMs + (24 * 60 * 60 * 1000) },
  ]));
  await createSubmissionIdempotencyManager(options).getKey(JSON.stringify({ title: "A separate body" }));
  const currentEntries = JSON.parse(storage.getItem(storageKey));
  assert.equal(currentEntries.some((entry) => entry.key === futureKey), false);
});

test("idle browser storage is pruned when an entry reaches its retention limit", async () => {
  const { createSubmissionIdempotencyManager } = await import(pathToFileURL(
    path.resolve(__dirname, "../../shared/app/submit/idempotency.js"),
  ).href);
  const storageKey = "echo-archives-submission-idempotency-v1";
  const values = new Map();
  const storage = {
    getItem(key) { return values.get(key) || null; },
    setItem(key, value) { values.set(key, String(value)); },
  };
  let nowMs = Date.UTC(2026, 11, 1);
  let scheduled;
  const expiringKey = "55555555-5555-4555-8555-555555555555";
  const staleKey = "66666666-6666-4666-8666-666666666666";
  storage.setItem(storageKey, JSON.stringify([
    {
      key: expiringKey,
      fingerprint: "a".repeat(64),
      createdAt: nowMs - (30 * 24 * 60 * 60 * 1000) + 1_000,
    },
    {
      key: staleKey,
      fingerprint: "b".repeat(64),
      createdAt: nowMs - (31 * 24 * 60 * 60 * 1000),
    },
  ]));

  createSubmissionIdempotencyManager({
    storage,
    clock: () => nowMs,
    setTimeoutImpl(callback, delay) {
      scheduled = { callback, delay };
      return 1;
    },
    clearTimeoutImpl() {},
  });

  assert.deepEqual(JSON.parse(storage.getItem(storageKey)).map((entry) => entry.key), [expiringKey]);
  assert.ok(scheduled.delay > 0 && scheduled.delay <= 1_000);

  nowMs += 1_001;
  scheduled.callback();
  assert.deepEqual(JSON.parse(storage.getItem(storageKey)), []);
});

test("blocked session storage still reuses a key while the page remains open", async () => {
  const blockedStorage = {
    getItem() { throw new Error("storage blocked"); },
    setItem() { throw new Error("storage blocked"); },
  };
  const { createSubmissionIdempotencyManager } = await import(pathToFileURL(
    path.resolve(__dirname, "../../shared/app/submit/idempotency.js"),
  ).href);
  const manager = createSubmissionIdempotencyManager({
    storage: blockedStorage,
    cryptoImpl: webcrypto,
    encoder: new TextEncoder(),
  });
  const body = JSON.stringify(TEST_PAYLOAD);

  assert.equal((await manager.getKey(body)).key, (await manager.getKey(body)).key);
});

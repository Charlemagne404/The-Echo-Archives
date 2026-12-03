const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { pathToFileURL } = require("node:url");

const { openDatabase } = require("../lib/store/database");
const { createSubmissionStore } = require("../lib/store/submission-store");
const { createSubmissionService } = require("../lib/services/submission-service");
const Database = require("better-sqlite3");
const { findFreePort } = require("./helpers/free-port");
const { createVisibleStaticRoot } = require("./helpers/visible-static-root");

const projectRoot = path.resolve(__dirname, "..");
const siteRoot = path.resolve(projectRoot, "..");

function createTempContext() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-archives-maintainer-"));
  const dbPath = path.join(tempDir, "community.sqlite");
  const db = openDatabase(dbPath);
  const store = createSubmissionStore({ db });
  const service = createSubmissionService({ store });
  return { tempDir, dbPath, db, store, service };
}

function cleanupTempContext(context) {
  context.db.close();
  fs.rmSync(context.tempDir, { recursive: true, force: true });
}

function seedSubmission(store, overrides = {}) {
  return store.createShowSubmission({
    status: overrides.status || "new",
    priority: overrides.priority || "normal",
    submissionType: overrides.submissionType || "show",
    existingShowId: overrides.existingShowId || "",
    showTitle: overrides.showTitle || "Seed Show",
    creatorName: overrides.creatorName || "",
    contactEmail: overrides.contactEmail || "seed@example.com",
    officialSite: overrides.officialSite || "",
    rssOrListenLink: overrides.rssOrListenLink || "",
    genres: overrides.genres || "",
    notes: overrides.notes || "",
    payload: overrides.payload || {},
    provenance: overrides.provenance || {},
    reviewNotes: overrides.reviewNotes || "",
    reviewedBy: overrides.reviewedBy || "",
    reviewedAt: overrides.reviewedAt || null,
    sourceIp: overrides.sourceIp || "127.0.0.1",
    userAgent: overrides.userAgent || "test-agent",
  });
}

async function waitForServer(url, timeoutMs = 20_000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return;
      }
    } catch (_error) {
      // Retry until the process is ready.
    }

    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  throw new Error(`Timed out waiting for ${url}`);
}

async function startMaintainerServer({ enabled = true, envOverrides = {} } = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-archives-maintainer-server-"));
  const staticRoot = createVisibleStaticRoot(tempDir, siteRoot);
  const dbPath = path.join(tempDir, "community.sqlite");
  const db = openDatabase(dbPath);
  const store = createSubmissionStore({ db });
  const seeded = seedSubmission(store, {
    status: "new",
    priority: "high",
    submissionType: "listener-review",
    existingShowId: "impact-winter",
    showTitle: "Impact Winter",
    payload: {
      ratingStars: 5,
      rating: 10,
      categoryScores: {
        voiceActing: 10,
        soundDesign: 9,
        story: 9,
        characters: 8,
        ads: 7,
        length: 8,
      },
      reviewTitle: "Excellent tension",
      review: "Very sharp pacing and atmosphere throughout.",
      spoilerLevel: "spoiler-free",
    },
    notes: "Flag this for a spoiler check.",
  });
  db.close();

  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const serverProcess = spawn(process.execPath, ["server.js"], {
    cwd: projectRoot,
    env: {
      ...process.env,
      PORT: String(port),
      SERVE_STATIC: "true",
      STATIC_ROOT: staticRoot,
      DB_PATH: dbPath,
      OLLAMA_URL: "http://127.0.0.1:9/api/generate",
      MAINTAINER_REVIEW_PASSPHRASE: enabled ? "archive-test-passphrase" : "",
      MAINTAINER_REVIEW_COOKIE_SECRET: enabled ? "archive-test-secret" : "",
      MAINTAINER_REVIEW_SESSION_TTL_HOURS: "12",
      IMPORT_AUTO_WORKER: "false",
      ...envOverrides,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  await waitForServer(`${baseUrl}/api/health`);

  return {
    tempDir,
    dbPath,
    baseUrl,
    serverProcess,
    seededId: seeded.id,
  };
}

async function stopMaintainerServer(context) {
  if (context.serverProcess && !context.serverProcess.killed) {
    context.serverProcess.kill("SIGTERM");
    await new Promise((resolve) => context.serverProcess.once("exit", resolve));
  }
  fs.rmSync(context.tempDir, { recursive: true, force: true });
}

async function readJson(response) {
  return response.json().catch(() => ({}));
}

test("maintainer list defaults to open statuses, searches payload text, and persists review updates", () => {
  const context = createTempContext();

  const first = seedSubmission(context.store, {
    showTitle: "Show Submission",
    status: "new",
    priority: "normal",
    submissionType: "show",
    payload: { shortDescription: "A grounded thriller." },
  });
  const second = seedSubmission(context.store, {
    showTitle: "Correction Case",
    status: "needs-follow-up",
    priority: "high",
    submissionType: "correction",
    payload: { issueDescription: "Broken website link", correctedInformation: "Use the official domain." },
  });
  seedSubmission(context.store, {
    showTitle: "Archived Review",
    status: "accepted",
    priority: "low",
    submissionType: "listener-review",
    payload: { review: "Closed out already." },
  });

  const openResult = context.service.listForMaintainer({});
  assert.equal(openResult.total, 2);
  assert.deepEqual(openResult.items.map((item) => item.id), [second.id, first.id]);
  assert.equal(openResult.counts.status.accepted, undefined);

  context.db.prepare(`
    UPDATE show_submissions
    SET import_candidate_id = 'candidate-test', import_resolved_show_id = 'show-test'
    WHERE id = ?
  `).run(first.id);
  const linked = context.service.getForMaintainer(first.id);
  assert.equal(linked.importCandidateId, "candidate-test");
  assert.equal(linked.importResolvedShowId, "show-test");
  const linkedList = context.service.listForMaintainer({ includeClosed: true });
  assert.equal(linkedList.items.find((item) => item.id === first.id).importCandidateId, "candidate-test");

  const searchResult = context.service.listForMaintainer({ q: "official domain", includeClosed: true });
  assert.equal(searchResult.total, 1);
  assert.equal(searchResult.items[0].submissionType, "correction");

  const updated = context.service.reviewForMaintainer(second.id, {
    status: "in-review",
    priority: "normal",
    reviewedBy: "maintainer@example.org",
    reviewNotes: "Confirmed the replacement URL.",
  });
  assert.equal(updated.status, "in-review");
  assert.equal(updated.priority, "normal");
  assert.equal(updated.reviewedBy, "maintainer@example.org");
  assert.match(updated.reviewNotes, /replacement url/i);
  assert.match(updated.reviewedAt || "", /^\d{4}-\d{2}-\d{2}T/);
  const events = context.service.getForMaintainer(second.id).events;
  assert.equal(events[0].eventType, "status-changed");
  assert.equal(events[0].actorKind, "maintainer-session");
  assert.equal(events[0].actorLabel, "");
  assert.equal(events[0].previousStatus, "needs-follow-up");
  assert.equal(events[0].nextStatus, "in-review");
  assert.equal(events[0].previousPriority, "high");
  assert.equal(events[0].nextPriority, "normal");
  assert.doesNotMatch(JSON.stringify(events), /Confirmed the replacement URL/i);
  assert.doesNotMatch(JSON.stringify(events), /maintainer@example\.org/i);

  cleanupTempContext(context);
});

test("submission history escapes untrusted labels in the maintainer view", async () => {
  if (!globalThis.EchoArchiveRecord) {
    await import(pathToFileURL(path.resolve(siteRoot, "shared/archive-record.js")).href);
  }
  const { renderDetailPane } = await import(pathToFileURL(
    path.resolve(siteRoot, "shared/app/maintainer/render.js"),
  ).href);
  const html = renderDetailPane({
    submission: {
      id: "submission-history-test",
      showTitle: "History Test Show",
      status: "rejected",
      priority: "high",
      submissionType: "show",
      submittedAt: "2026-12-02T00:00:00.000Z",
      existingShowId: "",
      creatorName: "",
      genres: "",
      contactEmail: "",
      officialSite: "",
      rssOrListenLink: "",
      sourceIp: "",
      userAgent: "",
      payload: {},
      provenance: {},
      reviewNotes: "",
      events: [{
        id: 1,
        eventType: "submission-rejected",
        actorKind: "maintainer-session",
        actorLabel: "<img src=x onerror=alert(1)>",
        previousStatus: "in-review",
        nextStatus: "rejected",
        previousPriority: "normal",
        nextPriority: "normal",
        candidateId: "",
        showId: "",
        createdAt: "2026-12-02T00:01:00.000Z",
      }],
    },
  });

  assert.match(html, /Submission history/);
  assert.match(html, /claimed label \(not verified\): &lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img src=x/);
});

test("maintainer session and queue routes enforce auth and allow queue updates after login", async () => {
  const context = await startMaintainerServer({
    envOverrides: {
      ANALYTICS_HMAC_SECRET: "maintainer-test-analytics-hmac-secret-2026",
      ANALYTICS_INGEST_HARDENING_ENABLED: "true",
    },
  });

  try {
    const maintainerPageRoutes = [
      "/maintainer/submissions.html",
      "/maintainer/submissions/report.html",
      "/maintainer/imports.html",
      "/maintainer/imports/report.html",
      "/maintainer/collections.html",
      "/maintainer/analytics.html",
    ];
    for (const route of maintainerPageRoutes) {
      const response = await fetch(`${context.baseUrl}${route}`);
      assert.equal(response.status, 200, `${route} is served`);
      assert.match(response.headers.get("x-robots-tag") || "", /noindex, nofollow, noarchive/i);
      if (route === "/maintainer/submissions.html") {
        assert.match(await response.text(), /maintainer passphrase/i);
      } else if (route === "/maintainer/analytics.html") {
        assert.match(await response.text(), /archive pulse/i);
      }
    }

    const unauthorizedList = await fetch(`${context.baseUrl}/api/maintainer/submissions`);
    assert.equal(unauthorizedList.status, 401);
    const unauthorizedAnalytics = await fetch(`${context.baseUrl}/api/maintainer/analytics`);
    assert.equal(unauthorizedAnalytics.status, 401);
    const unauthorizedEligibility = await fetch(`${context.baseUrl}/api/maintainer/analytics/event-eligibility`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId: "collector-event-test-1234567890", eligible: false, reason: "test" }),
    });
    assert.equal(unauthorizedEligibility.status, 401);
    const unauthorizedPopularity = await fetch(`${context.baseUrl}/api/maintainer/popularity`);
    assert.equal(unauthorizedPopularity.status, 401);

    const rejectedLogin = await fetch(`${context.baseUrl}/api/maintainer/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passphrase: "wrong" }),
    });
    assert.equal(rejectedLogin.status, 401);

    const loginResponse = await fetch(`${context.baseUrl}/api/maintainer/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passphrase: "archive-test-passphrase" }),
    });
    assert.equal(loginResponse.status, 204);
    const cookie = loginResponse.headers.get("set-cookie") || "";
    assert.match(cookie, /echo-maintainer-session=/);

    const collectorResponse = await fetch(`${context.baseUrl}/api/analytics/events`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0",
        "X-Echo-Analytics-Visitor": "browser-visitor-test-1234567890",
        "X-Echo-Analytics-Session": "browser-session-test-1234567890",
        "X-Echo-Analytics-Event-Id": "collector-event-test-1234567890",
        "X-Echo-Analytics-Path": "/shows/impact-winter",
        "X-Echo-Analytics-Source": "direct",
      },
      body: JSON.stringify({
        eventId: "collector-event-test-1234567890",
        eventName: "Page Viewed",
        properties: { page_kind: "show", show_id: "impact-winter" },
      }),
    });
    assert.equal(collectorResponse.status, 204);

    const publicPopularity = await fetch(`${context.baseUrl}/api/popularity/scores`);
    assert.equal(publicPopularity.status, 200);
    assert.match(publicPopularity.headers.get("cache-control") || "", /max-age=60/);
    const publicPopularityPayload = await publicPopularity.json();
    assert.ok(Number.isFinite(publicPopularityPayload.scores["impact-winter"]));
    assert.equal(Object.hasOwn(publicPopularityPayload, "diagnostics"), false);
    assert.equal(Object.hasOwn(publicPopularityPayload, "rankingHealth"), false);

    const authenticatedAnalytics = await fetch(`${context.baseUrl}/api/maintainer/analytics?range=7d`, {
      headers: { Cookie: cookie },
    });
    assert.equal(authenticatedAnalytics.status, 200);
    const analyticsPayload = await authenticatedAnalytics.json();
    assert.ok(analyticsPayload.metrics.pageViews.value >= 1);
    assert.ok(analyticsPayload.metrics.showPageViews.value >= 1);
    assert.equal(analyticsPayload.privacy.rawIpStored, false);
    assert.equal(analyticsPayload.privacy.browserIdsStored, false);
    assert.ok(analyticsPayload.coverage.trackingStartedAt);
    const authenticatedPopularity = await fetch(`${context.baseUrl}/api/maintainer/popularity`, {
      headers: { Cookie: cookie },
    });
    assert.equal(authenticatedPopularity.status, 200);
    const popularityPayload = await authenticatedPopularity.json();
    const impactPopularity = popularityPayload.diagnostics["impact-winter"];
    assert.equal(impactPopularity.score, publicPopularityPayload.scores["impact-winter"]);
    assert.ok(Number.isInteger(impactPopularity.rank));
    assert.equal(impactPopularity.components.windows.lifetime.showPageViews, 1);
    assert.equal(impactPopularity.components.windows.lifetime.rawEventCounts.showPageViews, 1);
    assert.equal(impactPopularity.components.windows.lifetime.rankingEffectiveEventCounts.showPageViews, 1);
    assert.ok(Number.isFinite(impactPopularity.components.coldStart.archiveRatingPoints));
    assert.ok(Number.isInteger(impactPopularity.windowRanks.days28));
    assert.ok(Number.isFinite(popularityPayload.scoreSemantics.compositeMaximum));
    assert.ok(Number.isFinite(popularityPayload.rankingHealth.zeroMeaningfulBehaviorPercent));
    assert.ok(popularityPayload.rankingHealth.browsePositionBuckets);

    const reviewedEligibility = await fetch(`${context.baseUrl}/api/maintainer/analytics/event-eligibility`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        eventId: "collector-event-test-1234567890",
        eligible: false,
        reason: "controlled maintainer review fixture",
        trafficClass: "high_confidence_automated",
      }),
    });
    assert.equal(reviewedEligibility.status, 200);
    const reviewedPayload = await reviewedEligibility.json();
    assert.equal(reviewedPayload.review.previousEligible, true);
    assert.equal(reviewedPayload.review.eligible, false);

    const diagnosticsAfterReview = await fetch(`${context.baseUrl}/api/maintainer/analytics?range=7d`, {
      headers: { Cookie: cookie },
    });
    assert.equal(diagnosticsAfterReview.status, 200);
    const reviewedDiagnostics = await diagnosticsAfterReview.json();
    assert.equal(reviewedDiagnostics.trafficDiagnostics.classifiedEvents.byClass.high_confidence_automated.popularityEligiblePageViews, 0);

    const authenticatedList = await fetch(`${context.baseUrl}/api/maintainer/submissions`, {
      headers: { Cookie: cookie },
    });
    assert.equal(authenticatedList.status, 200);
    const listPayload = await authenticatedList.json();
    assert.equal(listPayload.total, 1);
    assert.equal(listPayload.items[0].priority, "high");

    const detailResponse = await fetch(`${context.baseUrl}/api/maintainer/submissions/${context.seededId}`, {
      headers: { Cookie: cookie },
    });
    assert.equal(detailResponse.status, 200);
    assert.equal(detailResponse.headers.get("cache-control"), "no-store");
    const detailPayload = await detailResponse.json();
    assert.equal(detailPayload.submission.showTitle, "Impact Winter");
    assert.equal(detailPayload.submission.events[0].eventType, "submission-created");

    const patchResponse = await fetch(`${context.baseUrl}/api/maintainer/submissions/${context.seededId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
      },
      body: JSON.stringify({
        status: "accepted",
        priority: "normal",
        reviewedBy: "CA",
        reviewNotes: "Safe to archive as a listener review quote candidate.",
      }),
    });
    assert.equal(patchResponse.status, 200);
    const patchPayload = await patchResponse.json();
    assert.equal(patchPayload.submission.status, "accepted");
    assert.equal(patchPayload.submission.reviewedBy, "CA");
    const updatedDetail = await fetch(`${context.baseUrl}/api/maintainer/submissions/${context.seededId}`, {
      headers: { Cookie: cookie },
    });
    const updatedDetailPayload = await updatedDetail.json();
    assert.equal(updatedDetailPayload.submission.events[0].eventType, "submission-accepted");
    assert.equal(updatedDetailPayload.submission.events[0].actorLabel, "");

    const invalidStatusResponse = await fetch(`${context.baseUrl}/api/maintainer/submissions/${context.seededId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ status: "published", priority: "normal" }),
    });
    assert.equal(invalidStatusResponse.status, 400, "moderation transitions reject statuses outside the queue contract");

    const publishResponse = await fetch(`${context.baseUrl}/api/maintainer/submissions/${context.seededId}/listener-review/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ authorName: "Queue listener", body: "Edited and approved public copy." }),
    });
    assert.equal(publishResponse.status, 200);
    const publishPayload = await publishResponse.json();
    assert.equal(publishPayload.review.published, true);

    const publicReviewResponse = await fetch(`${context.baseUrl}/api/reviews/shows/impact-winter`);
    assert.equal(publicReviewResponse.status, 200);
    const publicReviewPayload = await publicReviewResponse.json();
    assert.equal(publicReviewPayload.reviews.length, 1);
    assert.equal(publicReviewPayload.reviews[0].authorName, "Queue listener");
    assert.doesNotMatch(JSON.stringify(publicReviewPayload), /sourceIp|userAgent|reviewNotes/i);

    const renderedShowResponse = await fetch(`${context.baseUrl}/shows/impact-winter`);
    assert.equal(renderedShowResponse.status, 200);
    const renderedShow = await renderedShowResponse.text();
    assert.match(renderedShow, /data-listener-total="1"/);
    assert.doesNotMatch(renderedShow, /Queue listener/);
    assert.doesNotMatch(renderedShow, /Edited and approved public copy/);

    const unpublishResponse = await fetch(`${context.baseUrl}/api/maintainer/submissions/${context.seededId}/listener-review`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    assert.equal(unpublishResponse.status, 200);
    assert.equal((await unpublishResponse.json()).review.published, false);

    const closedList = await fetch(`${context.baseUrl}/api/maintainer/submissions?includeClosed=true`, {
      headers: { Cookie: cookie },
    });
    assert.equal(closedList.status, 200);
    const closedPayload = await closedList.json();
    assert.equal(closedPayload.total, 1);
    assert.equal(closedPayload.items[0].status, "accepted");

    const logoutResponse = await fetch(`${context.baseUrl}/api/maintainer/session`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    assert.equal(logoutResponse.status, 204);
    assert.match(logoutResponse.headers.get("set-cookie") || "", /echo-maintainer-session=;/);

    const postLogoutList = await fetch(`${context.baseUrl}/api/maintainer/submissions`, {
      headers: { Cookie: cookie },
    });
    assert.equal(postLogoutList.status, 401);
  } finally {
    await stopMaintainerServer(context);
  }
});

test("same-site maintainer form mutation is rejected before route handler", async () => {
  const context = await startMaintainerServer();

  try {
    const login = await fetch(`${context.baseUrl}/api/maintainer/session`, {
      method: "POST",
      headers: {
        Origin: context.baseUrl,
        "Sec-Fetch-Site": "same-origin",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ passphrase: "archive-test-passphrase" }),
    });
    assert.equal(login.status, 204);
    const cookie = login.headers.get("set-cookie") || "";
    assert.match(cookie, /echo-maintainer-session=/);

    const beforeResponse = await fetch(`${context.baseUrl}/api/maintainer/imports/discovery`, {
      headers: { Cookie: cookie },
    });
    assert.equal(beforeResponse.status, 200);
    const before = await readJson(beforeResponse);

    const attack = await fetch(`${context.baseUrl}/api/maintainer/imports/discovery/run`, {
      method: "POST",
      headers: {
        Cookie: cookie,
        Origin: "https://sibling.echoarchives.net",
        "Sec-Fetch-Site": "same-site",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "",
    });
    assert.equal(attack.status, 403);

    const afterResponse = await fetch(`${context.baseUrl}/api/maintainer/imports/discovery`, {
      headers: { Cookie: cookie },
    });
    assert.equal(afterResponse.status, 200);
    const after = await readJson(afterResponse);
    assert.deepEqual(after.sources.map((source) => source.id), before.sources.map((source) => source.id));
  } finally {
    await stopMaintainerServer(context);
  }
});

test("cross-origin maintainer external search GET is rejected before outbound search", async () => {
  const context = await startMaintainerServer();

  try {
    const login = await fetch(`${context.baseUrl}/api/maintainer/session`, {
      method: "POST",
      headers: {
        Origin: context.baseUrl,
        "Sec-Fetch-Site": "same-origin",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ passphrase: "archive-test-passphrase" }),
    });
    assert.equal(login.status, 204);
    const cookie = login.headers.get("set-cookie") || "";
    assert.match(cookie, /echo-maintainer-session=/);

    const attack = await fetch(`${context.baseUrl}/api/maintainer/imports/search?q=attacker-selected-term&source=apple`, {
      headers: {
        Cookie: cookie,
        Origin: "https://sibling.echoarchives.net",
        "Sec-Fetch-Site": "same-site",
      },
    });
    assert.equal(attack.status, 403);

    const metadataFree = await fetch(`${context.baseUrl}/api/maintainer/imports/search?q=attacker-selected-term&source=apple`, {
      headers: { Cookie: cookie },
    });
    assert.equal(metadataFree.status, 403);
  } finally {
    await stopMaintainerServer(context);
  }
});

test("cross-origin maintainer collection detail GET is rejected before lazy membership writes", async () => {
  const context = await startMaintainerServer();

  try {
    const login = await fetch(`${context.baseUrl}/api/maintainer/session`, {
      method: "POST",
      headers: {
        Origin: context.baseUrl,
        "Sec-Fetch-Site": "same-origin",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ passphrase: "archive-test-passphrase" }),
    });
    assert.equal(login.status, 204);
    const cookie = login.headers.get("set-cookie") || "";

    const attack = await fetch(`${context.baseUrl}/api/maintainer/collections/completed-sci-fi`, {
      headers: {
        Cookie: cookie,
        Origin: "https://sibling.echoarchives.net",
        "Sec-Fetch-Site": "same-site",
      },
    });
    assert.equal(attack.status, 403);
  } finally {
    await stopMaintainerServer(context);
  }
});

test("metadata-free maintainer collection detail GET does not persist lazy membership rows", async () => {
  const context = await startMaintainerServer();

  try {
    const login = await fetch(`${context.baseUrl}/api/maintainer/session`, {
      method: "POST",
      headers: {
        Origin: context.baseUrl,
        "Sec-Fetch-Site": "same-origin",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ passphrase: "archive-test-passphrase" }),
    });
    assert.equal(login.status, 204);
    const cookie = login.headers.get("set-cookie") || "";
    const db = new Database(context.dbPath, { readonly: true, fileMustExist: true });
    try {
      const before = db.prepare("SELECT COUNT(*) AS count FROM collection_memberships WHERE collection_id = ?")
        .get("completed-sci-fi").count;
      const response = await fetch(`${context.baseUrl}/api/maintainer/collections/completed-sci-fi`, {
        headers: { Cookie: cookie },
      });
      const detail = await response.json();
      const after = db.prepare("SELECT COUNT(*) AS count FROM collection_memberships WHERE collection_id = ?")
        .get("completed-sci-fi").count;

      assert.equal(response.status, 200);
      assert.equal(before, 0);
      assert.ok(detail.memberships.length > 0);
      assert.equal(after, 0);
    } finally {
      db.close();
    }
  } finally {
    await stopMaintainerServer(context);
  }
});

test("maintainer import routes enforce auth and allow candidate seeding and review after login", async () => {
  const context = await startMaintainerServer();

  try {
    const pageResponse = await fetch(`${context.baseUrl}/maintainer/imports.html`);
    assert.equal(pageResponse.status, 200);
    assert.match(await pageResponse.text(), /catalog imports/i);

    const publicVerificationAsset = await fetch(`${context.baseUrl}/shared/app/maintainer-import/external-verification.js`);
    assert.equal(publicVerificationAsset.status, 404);
    const unauthorizedVerificationAsset = await fetch(`${context.baseUrl}/api/maintainer/assets/external-verification.js`);
    assert.equal(unauthorizedVerificationAsset.status, 401);

    const unauthorizedList = await fetch(`${context.baseUrl}/api/maintainer/imports`);
    assert.equal(unauthorizedList.status, 401);
    const unauthorizedExternalIdentity = await fetch(`${context.baseUrl}/api/maintainer/imports/not-a-candidate/external-identity`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "amazon-music", url: "https://music.amazon.co.uk/podcasts/3c2ab8bc-6eda-429e-b320-01d6bdcf5a61", confirmedMatch: true }),
    });
    assert.equal(unauthorizedExternalIdentity.status, 401);

    const loginResponse = await fetch(`${context.baseUrl}/api/maintainer/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passphrase: "archive-test-passphrase" }),
    });
    assert.equal(loginResponse.status, 204);
    const cookie = loginResponse.headers.get("set-cookie") || "";

    const authorizedVerificationAsset = await fetch(`${context.baseUrl}/api/maintainer/assets/external-verification.js`, {
      headers: { Cookie: cookie },
    });
    assert.equal(authorizedVerificationAsset.status, 200);
    assert.match(authorizedVerificationAsset.headers.get("cache-control") || "", /no-store/i);
    assert.match(await authorizedVerificationAsset.text(), /Verify details with ChatGPT/);

    const seedResponse = await fetch(`${context.baseUrl}/api/maintainer/imports`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
      },
      body: JSON.stringify({
        entries: ["Signal Lost"],
        reviewedBy: "CA",
      }),
    });
    assert.equal(seedResponse.status, 202);
    const seedPayload = await seedResponse.json();
    assert.equal(seedPayload.candidates.length, 1);
    const candidateId = seedPayload.candidates[0].id;
    assert.ok(seedPayload.runId);

    const runResponse = await fetch(`${context.baseUrl}/api/maintainer/imports/runs/${seedPayload.runId}`, {
      headers: { Cookie: cookie },
    });
    assert.equal(runResponse.status, 200);
    const runPayload = await runResponse.json();
    assert.equal(runPayload.run.progress.total, 1);
    assert.equal(runPayload.run.jobs[0].candidateId, candidateId);

    const prepareResponse = await fetch(`${context.baseUrl}/api/maintainer/imports/${candidateId}/draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ reviewedBy: "CA" }),
    });
    assert.equal(prepareResponse.status, 202);
    assert.ok((await prepareResponse.json()).runId);

    const authenticatedList = await fetch(`${context.baseUrl}/api/maintainer/imports`, {
      headers: { Cookie: cookie },
    });
    assert.equal(authenticatedList.status, 200);
    const listPayload = await authenticatedList.json();
    assert.equal(listPayload.total, 1);
    assert.equal(listPayload.items[0].status, "queued");

    const detailResponse = await fetch(`${context.baseUrl}/api/maintainer/imports/${candidateId}`, {
      headers: { Cookie: cookie },
    });
    assert.equal(detailResponse.status, 200);
    const detailPayload = await detailResponse.json();
    assert.equal(detailPayload.candidate.seedQuery, "Signal Lost");

    const reviewResponse = await fetch(`${context.baseUrl}/api/maintainer/imports/${candidateId}/review`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
      },
      body: JSON.stringify({
        status: "needs-review",
        scopeStatus: "in-scope",
        reviewedBy: "reviewer@example.org",
        reviewNotes: "Contact reviewer@example.org about metadata hydration.",
      }),
    });
    assert.equal(reviewResponse.status, 200);
    const reviewPayload = await reviewResponse.json();
    assert.equal(reviewPayload.candidate.status, "needs-review");
    assert.equal(reviewPayload.candidate.reviewedBy, "reviewer@example.org", "the existing editable review-label field remains separate from action identity");
    const reviewedDetailResponse = await fetch(`${context.baseUrl}/api/maintainer/imports/${candidateId}`, {
      headers: { Cookie: cookie },
    });
    const reviewedDetail = await reviewedDetailResponse.json();
    const reviewEvent = reviewedDetail.candidate.events.find((event) => event.eventType === "reviewed");
    assert.equal(reviewEvent.actor, "authenticated-maintainer");
    assert.deepEqual(reviewEvent.payload, { status: "needs-review", scopeStatus: "in-scope" });
    assert.doesNotMatch(JSON.stringify(reviewEvent), /reviewer@example\.org|Contact reviewer/);

    const missingTierResponse = await fetch(`${context.baseUrl}/api/maintainer/imports/${candidateId}/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ reviewedBy: "CA" }),
    });
    assert.equal(missingTierResponse.status, 400);
    assert.match((await missingTierResponse.json()).error, /publicationTier must be imported or indexed-only/i);

    const factualReviewResponse = await fetch(`${context.baseUrl}/api/maintainer/imports/${candidateId}/factual-review`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ reviewedBy: "CA" }),
    });
    assert.equal(factualReviewResponse.status, 409);

    const promotionResponse = await fetch(`${context.baseUrl}/api/maintainer/imports/${candidateId}/promote`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ reviewedBy: "CA" }),
    });
    assert.equal(promotionResponse.status, 409);
  } finally {
    await stopMaintainerServer(context);
  }
});

test("maintainer collection routes keep automation review private and expose membership provenance after login", async () => {
  const context = await startMaintainerServer();

  try {
    const unauthorized = await fetch(`${context.baseUrl}/api/maintainer/collections`);
    assert.equal(unauthorized.status, 401);

    const loginResponse = await fetch(`${context.baseUrl}/api/maintainer/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passphrase: "archive-test-passphrase" }),
    });
    const cookie = loginResponse.headers.get("set-cookie") || "";

    const listResponse = await fetch(`${context.baseUrl}/api/maintainer/collections`, { headers: { Cookie: cookie } });
    assert.equal(listResponse.status, 200);
    const list = await listResponse.json();
    const completedSciFi = list.collections.find((entry) => entry.id === "completed-sci-fi");
    assert.equal(completedSciFi.kind, "rule");
    assert.ok(completedSciFi.memberCount >= 4);

    const detailResponse = await fetch(`${context.baseUrl}/api/maintainer/collections/completed-sci-fi`, { headers: { Cookie: cookie } });
    assert.equal(detailResponse.status, 200);
    const detail = await detailResponse.json();
    assert.equal(detail.collection.automation.mode, "rule");
    assert.ok(detail.memberships.some((entry) => entry.showId === "solar"));

    const generationResponse = await fetch(`${context.baseUrl}/api/maintainer/collections/candidates/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ reviewedBy: "CA", includeSemantic: false }),
    });
    assert.equal(generationResponse.status, 202);
    const generation = await generationResponse.json();
    assert.ok(generation.proposed.length > 0);
    assert.equal(generation.semanticEnabled, false);
  } finally {
    await stopMaintainerServer(context);
  }
});

test("maintainer routes return 404 when the maintainer passphrase is disabled", async () => {
  const context = await startMaintainerServer({ enabled: false });

  try {
    const pageResponse = await fetch(`${context.baseUrl}/maintainer/submissions.html`);
    assert.equal(pageResponse.status, 404);

    const apiResponse = await fetch(`${context.baseUrl}/api/maintainer/submissions`);
    assert.equal(apiResponse.status, 404);
    assert.deepEqual(await readJson(apiResponse), {});
  } finally {
    await stopMaintainerServer(context);
  }
});

test("maintainer auth handles malformed cookies and throttles repeated failed logins", async () => {
  const context = await startMaintainerServer({
    envOverrides: {
      MAINTAINER_LOGIN_MAX: "2",
      // Keep sequential HTTP requests comfortably inside the throttle window on loaded CI runners.
      MAINTAINER_LOGIN_WINDOW_MS: "10000",
    },
  });

  try {
    const malformedCookie = await fetch(`${context.baseUrl}/api/maintainer/submissions`, {
      headers: { Cookie: "echo-maintainer-session=%E0%A4%A" },
    });
    assert.equal(malformedCookie.status, 401);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const rejected = await fetch(`${context.baseUrl}/api/maintainer/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passphrase: "wrong" }),
      });
      assert.equal(rejected.status, 401);
    }

    const throttled = await fetch(`${context.baseUrl}/api/maintainer/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passphrase: "wrong" }),
    });
    assert.equal(throttled.status, 429);
    assert.match(throttled.headers.get("retry-after") || "", /^[1-9]\d*$/);

    const correctWhileThrottled = await fetch(`${context.baseUrl}/api/maintainer/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passphrase: "archive-test-passphrase" }),
    });
    assert.equal(correctWhileThrottled.status, 204);

    await new Promise((resolve) => setTimeout(resolve, 10_100));
    const rejectedAfterWindow = await fetch(`${context.baseUrl}/api/maintainer/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passphrase: "wrong" }),
    });
    assert.equal(rejectedAfterWindow.status, 401);
  } finally {
    await stopMaintainerServer(context);
  }
});

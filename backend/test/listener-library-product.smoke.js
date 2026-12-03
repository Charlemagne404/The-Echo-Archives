const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { after, before, test } = require("node:test");
const browserTypes = require("playwright");
const browserName = String(process.env.SMOKE_BROWSER || "chromium").trim().toLowerCase();
const browserType = browserTypes[browserName];
if (!browserType) {
  throw new Error(`Unsupported SMOKE_BROWSER "${browserName}". Use chromium, firefox, or webkit.`);
}
const { findFreePort } = require("./helpers/free-port");
const { createVisibleStaticRoot } = require("./helpers/visible-static-root");

const repositoryRoot = path.resolve(__dirname, "../..");
const backendRoot = path.join(repositoryRoot, "backend");
let serverProcess;
let serverOutput = "";
let tempDirectory;
let browser;
let baseUrl;

async function waitFor(url, timeoutMs = 20_000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for ${url}. Server output: ${serverOutput}`);
}

before(async () => {
  const port = await findFreePort();
  tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "echo-library-product-"));
  const staticRoot = createVisibleStaticRoot(tempDirectory, repositoryRoot);
  serverProcess = spawn(process.execPath, ["server.js"], {
    cwd: backendRoot,
    env: {
      ...process.env,
      PORT: String(port),
      SERVE_STATIC: "true",
      STATIC_ROOT: staticRoot,
      DB_PATH: path.join(tempDirectory, "community.sqlite"),
      SITE_URL: `http://127.0.0.1:${port}`,
      NODE_ENV: "test",
      PUBLIC_ANALYTICS_ENABLED: "true",
      ACCESS_LOG_ENABLED: "true",
      ACCESS_LOG_HMAC_SECRET: "echo-library-test-privacy-hmac-secret-2026",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverProcess.stdout.on("data", (data) => { serverOutput += data.toString(); });
  serverProcess.stderr.on("data", (data) => { serverOutput += data.toString(); });
  baseUrl = `http://127.0.0.1:${port}`;
  await waitFor(`${baseUrl}/api/health`);
  browser = await browserType.launch();
});

after(async () => {
  await browser?.close();
  if (serverProcess && serverProcess.exitCode === null) {
    serverProcess.kill("SIGTERM");
    await new Promise((resolve) => serverProcess.once("exit", resolve));
  }
  if (tempDirectory) fs.rmSync(tempDirectory, { recursive: true, force: true });
});

async function newContext() {
  const context = await browser.newContext({ serviceWorkers: "block" });
  context.setDefaultTimeout(5_000);
  context.setDefaultNavigationTimeout(8_000);
  return context;
}

async function assertEventually(assertion, timeoutMs = 5_000) {
  const startedAt = Date.now();
  let lastError;
  while (Date.now() - startedAt < timeoutMs) {
    try {
      await assertion();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  throw lastError || new Error("Expected condition did not become true.");
}

async function callLibraryService(page, method, ...args) {
  return page.evaluate(async ({ methodName, methodArgs }) => {
    const { getLibraryService } = await import("/shared/app/library/runtime.js");
    return getLibraryService()[methodName](...methodArgs);
  }, { methodName: method, methodArgs: args });
}

function analyticsEventsFor(requests, eventName, showId) {
  return requests.flatMap(({ url, body }) => {
    if (!/\/api\/analytics\/events(?:\/batch)?(?:\?|$)/.test(url)) return [];
    try {
      const payload = JSON.parse(body);
      const events = Array.isArray(payload.events) ? payload.events : [payload];
      return events.filter((event) => event.eventName === eventName && event.properties?.show_id === showId);
    } catch {
      return [];
    }
  });
}

test("the dedicated Library route, page modules, styles, and navigation are gone", async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(repositoryRoot, "site-src/page-manifest.json"), "utf8"));
  assert.equal(manifest.some((entry) => entry.canonicalUrl === "/library"), false);
  for (const relativePath of [
    "site-src/pages/library.html",
    "shared/app/pages/library",
    "shared/styles/home/library.css",
    "library.html",
    "library/index.html",
    "library.css",
  ]) {
    assert.equal(fs.existsSync(path.join(repositoryRoot, relativePath)), false, `${relativePath} should be removed`);
  }

  for (const route of ["/library", "/library/", "/library.html", "/library.css"]) {
    assert.equal((await fetch(`${baseUrl}${route}`)).status, 404, `${route} should not resolve publicly`);
  }
  const home = await (await fetch(`${baseUrl}/`)).text();
  assert.doesNotMatch(home, /href="\/library(?:\/|["?])/);
  assert.doesNotMatch(home, /data-library-state=/);
  assert.doesNotMatch(await (await fetch(`${baseUrl}/sitemap.xml`)).text(), /\/library(?:<|\/)/);
  assert.doesNotMatch(await fs.promises.readFile(path.join(repositoryRoot, "sw.js"), "utf8"), /library\.css|shared\/app\/pages\/library/);
});

test("quick-save cards and show controls persist and synchronize without exposing Library state", async () => {
  const context = await newContext();
  const requests = [];
  const privacyCanary = "EchoLibraryPrivateStateCanary-2026-09-29";
  context.on("request", (request) => requests.push({
    method: request.method(),
    url: request.url(),
    body: request.postData() || "",
    referer: request.headers().referer || "",
  }));
  try {
    const browse = await context.newPage();
    const popularityReady = browse.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/popularity/scores",
    );
    const compactSummariesReady = new Promise((resolve) => {
      browse.on("response", (response) => {
        const url = new URL(response.url());
        if (url.pathname === "/api/community/ratings/summary" && url.searchParams.get("view") === "compact") {
          resolve();
        }
      });
    });
    await browse.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
    const popularity = await (await popularityReady).json();
    if (Object.keys(popularity?.scores || {}).length < 4) await compactSummariesReady;
    await browse.waitForLoadState("networkidle");
    await browse.waitForSelector("#podcast-grid a[data-discovery-show-id]");
    await browse.waitForSelector('[data-library-control="card"]');
    const repeatedShow = await browse.evaluate(() => {
      const archiveCards = [...document.querySelectorAll("#podcast-grid a[data-discovery-show-id]")];
      const popularIds = new Set([...document.querySelectorAll(".popular-card-shell a[data-discovery-show-id]")].map((anchor) => anchor.dataset.discoveryShowId));
      const anchor = archiveCards.find((candidate) => popularIds.has(candidate.dataset.discoveryShowId));
      return anchor ? { id: anchor.dataset.discoveryShowId, href: anchor.href, title: anchor.querySelector("h2")?.textContent?.trim() || "" } : null;
    });
    assert.ok(repeatedShow?.id, "the home page repeats at least one show across its existing card surfaces");

    const quickSaveControls = browse.locator(`button.library-card-quick-save[data-library-show-id="${repeatedShow.id}"]`);
    const cards = quickSaveControls;
    const archiveHosts = browse.locator("#podcast-grid [data-library-show-card][data-library-show-id]");
    const archiveControls = browse.locator("#podcast-grid button.library-card-quick-save");
    const popularHosts = browse.locator("#popularGrid [data-library-show-card][data-library-show-id]");
    const popularControls = browse.locator("#popularGrid button.library-card-quick-save");
    const recentHosts = browse.locator("#recentlyAddedGrid [data-library-show-card][data-library-show-id]");
    const recentControls = browse.locator("#recentlyAddedGrid button.library-card-quick-save");
    await assertEventually(async () => {
      assert.ok(await quickSaveControls.count() >= 2, "a repeated show has controls in the archive and Popular rail");
      assert.ok(await popularHosts.count() > 0, "Popular contains individual show-card hosts");
      assert.ok(await recentHosts.count() > 0, "Recently Added contains individual show-card hosts");
      assert.equal(await archiveControls.count(), await archiveHosts.count(), "archive show cards each expose quick save");
      assert.equal(await popularControls.count(), await popularHosts.count(), "Popular show cards each expose quick save");
      assert.equal(await recentControls.count(), await recentHosts.count(), "Recently Added show cards each expose quick save");
    });
    assert.equal(await cards.locator("[data-library-rating-select]").count(), 0, "cards do not expose private rating controls");
    const archiveSave = browse.locator(`#podcast-grid button.library-card-quick-save[data-library-show-id="${repeatedShow.id}"]`).first();
    const quickSaveControl = browse.locator(`#popularGrid button.library-card-quick-save[data-library-show-id="${repeatedShow.id}"]`).first();
    let controlSize = null;
    await assertEventually(async () => {
      controlSize = await quickSaveControl.boundingBox();
      assert.ok(controlSize, "the Popular quick-save control is present before measuring it");
    });
    assert.ok(controlSize.height <= 44, `card quick-save affordance stays compact (${controlSize.height}px)`);
    assert.equal(await quickSaveControl.evaluate((node) => node.getAttribute("aria-pressed")), "false");
    assert.equal(await quickSaveControl.evaluate((node) => node.closest("a") !== null), false, "the control is a sibling of the show link");
    assert.ok(await archiveSave.count(), "the repeated show also has an archive quick-save control");

    const browseUrl = browse.url();
    await browse.locator(`#popularGrid a[data-discovery-show-id="${repeatedShow.id}"]`).hover();
    const quickSaveBounds = await quickSaveControl.boundingBox();
    assert.ok(quickSaveBounds, "the quick-save control has a measurable hit target");
    await browse.mouse.move(quickSaveBounds.x + quickSaveBounds.width / 2, quickSaveBounds.y + quickSaveBounds.height / 2);
    await browse.waitForTimeout(220);
    const hoverPresentation = await quickSaveControl.evaluate((button) => {
      const shell = button.closest(".popular-card-shell");
      const card = shell?.querySelector(":scope > .popular-card");
      return {
        shellHovered: shell?.matches(":hover") || false,
        controlHovered: button.matches(":hover"),
        cardHovered: card?.matches(":hover") || false,
        transform: card ? getComputedStyle(card).transform : "none",
      };
    });
    assert.ok(hoverPresentation.shellHovered && hoverPresentation.controlHovered && hoverPresentation.transform !== "none",
      `hovering the quick-save control retains the parent card presentation: ${JSON.stringify(hoverPresentation)}`);
    await quickSaveControl.click();
    await assertEventually(async () => {
      const quickSaveLabels = await quickSaveControls.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
      assert.ok(quickSaveLabels.length > 0 && quickSaveLabels.every((label) => label.includes("Current status: Saved.")), JSON.stringify(quickSaveLabels));
      const savedStates = await quickSaveControls.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-pressed")));
      assert.ok(savedStates.every((saved) => saved === "true"), JSON.stringify(savedStates));
      assert.equal(browse.url(), browseUrl, "quick save does not navigate through the parent show card");
      assert.equal(analyticsEventsFor(requests, "Show Saved", repeatedShow.id).length, 0, "Library saves are not sent to analytics");
      assert.equal(analyticsEventsFor(requests, "Show Opened", repeatedShow.id).length, 0, "saving does not emit Show Opened");
    });
    const savedVisual = await quickSaveControl.evaluate((button) => ({
      opacity: Number.parseFloat(getComputedStyle(button).opacity) || 0,
      fill: getComputedStyle(button.querySelector(".library-card-quick-save-icon")).fill,
      label: button.getAttribute("aria-label"),
    }));
    assert.ok(savedVisual.opacity > 0.99 && savedVisual.fill !== "none" && savedVisual.label.includes("Current status: Saved."),
      `saved state remains visible and labeled: ${JSON.stringify(savedVisual)}`);

    await quickSaveControl.click();
    await assertEventually(async () => {
      const savedStates = await quickSaveControls.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-pressed")));
      assert.ok(savedStates.every((saved) => saved === "false"), JSON.stringify(savedStates));
    });
    await browse.mouse.move(1, 1);
    await assertEventually(async () => {
      const pointerState = await quickSaveControl.evaluate((button) => ({
        opacity: Number.parseFloat(getComputedStyle(button).opacity) || 0,
        hovered: button.closest("[data-library-show-card]")?.matches(":hover") || false,
      }));
      assert.ok(pointerState.opacity < 0.01 && !pointerState.hovered,
        `an unsaved pointer-focused bookmark hides after leaving its card: ${JSON.stringify(pointerState)}`);
    });

    await browse.locator(`#popularGrid a[data-discovery-show-id="${repeatedShow.id}"]`).hover();
    await quickSaveControl.click();
    await assertEventually(async () => {
      const savedStates = await quickSaveControls.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-pressed")));
      assert.ok(savedStates.every((saved) => saved === "true"), JSON.stringify(savedStates));
      assert.equal(analyticsEventsFor(requests, "Show Saved", repeatedShow.id).length, 0,
        "Library save changes remain private across state synchronization");
    });

    await browse.locator(`#popularGrid a[data-discovery-show-id="${repeatedShow.id}"]`).focus();
    await browse.keyboard.press("Tab");
    await assertEventually(async () => assert.equal(await quickSaveControl.evaluate((node) => node === document.activeElement), true,
      "Tab moves focus from the show link to its sibling quick-save button"));
    const keyboardFocusState = await quickSaveControl.evaluate((node) => ({
      visible: node.matches(":focus-visible"),
      outline: getComputedStyle(node).outlineStyle,
    }));
    assert.ok(keyboardFocusState.visible && keyboardFocusState.outline !== "none", `keyboard focus is visible: ${JSON.stringify(keyboardFocusState)}`);
    await quickSaveControl.press("Space");
    await assertEventually(async () => {
      const savedStates = await quickSaveControls.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-pressed")));
      assert.ok(savedStates.every((saved) => saved === "false"), JSON.stringify(savedStates));
      assert.equal(await quickSaveControl.evaluate((node) => node === document.activeElement), true, "state synchronization keeps keyboard focus on the save button");
      assert.equal(browse.url(), browseUrl, "Space activation does not navigate through the show card");
      assert.equal(analyticsEventsFor(requests, "Show Saved", repeatedShow.id).length, 0, "Library removals are not sent to analytics");
      assert.equal(analyticsEventsFor(requests, "Show Opened", repeatedShow.id).length, 0, "keyboard save controls do not emit Show Opened");
    });
    await quickSaveControl.press("Enter");
    await assertEventually(async () => {
      assert.equal(await quickSaveControl.getAttribute("aria-pressed"), "true", "Enter activates the quick-save button");
      assert.equal(analyticsEventsFor(requests, "Show Saved", repeatedShow.id).length, 0, "keyboard Library changes are not sent to analytics");
      assert.equal(browse.url(), browseUrl, "Enter activation does not navigate through the show card");
    });

    await browse.evaluate(({ showId, title }) => {
      const host = document.createElement("article");
      host.id = "library-contract-test-card";
      host.dataset.libraryShowCard = "true";
      host.dataset.libraryShowId = showId;
      const heading = document.createElement("h3");
      heading.textContent = title;
      host.append(heading);
      document.body.append(host);
    }, { showId: repeatedShow.id, title: `${repeatedShow.title} future rail` });
    const genericHostControl = browse.locator("#library-contract-test-card > button.library-card-quick-save");
    await genericHostControl.waitFor({ state: "attached" });
    await assertEventually(async () => assert.equal(await genericHostControl.getAttribute("aria-pressed"), "true", "a new host following the show-card contract receives synchronized state"));

    const collections = await context.newPage();
    await collections.goto(`${baseUrl}/collections`);
    await collections.waitForSelector(".collections-directory-card");
    assert.ok(await collections.locator(".collections-directory-card").count() > 0, "collection cards are rendered");
    assert.equal(await collections.locator(".collections-directory-card [data-library-show-card], .collections-directory-card [data-library-control='card']").count(), 0, "collection cards do not receive show-save controls");
    await collections.close();

    const recommendations = await context.newPage();
    await recommendations.goto(`${baseUrl}/shows/derelict`);
    await recommendations.waitForSelector(".detail-similar-card[data-library-show-card][data-library-show-id]");
    const recommendationHosts = recommendations.locator(".detail-similar-card[data-library-show-card][data-library-show-id]");
    const recommendationControls = recommendations.locator(".detail-similar-card > button.library-card-quick-save");
    assert.ok(await recommendationHosts.count() > 0, "similar-show recommendation cards are present");
    assert.equal(await recommendationControls.count(), 0, "similar-show recommendations remain navigation-only and do not add a competing save target");
    await recommendations.close();

    const navigation = await context.newPage();
    await navigation.goto(`${baseUrl}/`);
    const popularLink = navigation.locator(`#popularGrid a[data-discovery-show-id="${repeatedShow.id}"]`);
    await popularLink.waitFor({ state: "visible" });
    await popularLink.click();
    await navigation.waitForLoadState("domcontentloaded");
    assert.equal(new URL(navigation.url()).pathname, new URL(repeatedShow.href).pathname, "the Popular show link still navigates to its detail page");
    await assertEventually(async () => assert.equal(analyticsEventsFor(requests, "Show Opened", repeatedShow.id).length, 1, "show-card activation emits one Show Opened event"));
    await navigation.close();

    const detail = await context.newPage();
    await detail.goto(repeatedShow.href);
    await detail.waitForSelector(".podcast-detail .detail-actions");
    const factsComparison = await detail.evaluate(async () => {
      const response = await fetch(location.href, { headers: { Accept: "text/html" } });
      const serverDocument = new DOMParser().parseFromString(await response.text(), "text/html");
      return {
        server: serverDocument.querySelector("#facts-links")?.innerHTML || "",
        hydrated: document.querySelector("#facts-links")?.innerHTML || "",
      };
    });
    assert.ok(factsComparison.server, "the show detail route includes server-rendered facts");
    assert.equal(factsComparison.hydrated, factsComparison.server, "the hydrated facts match server-rendered source dates and correction actions");
    assert.doesNotMatch(factsComparison.hydrated, /Last checked/i, "record-wide checked dates are removed");
    assert.match(factsComparison.hydrated, /Suggest a correction/, "the Facts & Links card offers a direct correction action");
    const detailControl = detail.locator('button[data-library-control="detail-quick-save"]');
    await detailControl.waitFor();
    const manageLibraryControl = detail.locator('details[data-library-control="detail"] > summary');
    await manageLibraryControl.waitFor();
    assert.equal((await manageLibraryControl.innerText()).trim(), "Manage Library");
    assert.match(await manageLibraryControl.getAttribute("aria-label"), /Current state: Saved\./);
    assert.match(await detailControl.getAttribute("aria-label"), /(?:Save .* for later to|Remove .* from) your local Library/);
    const similarHosts = detail.locator(".detail-similar-card[data-library-show-card][data-library-show-id]");
    const similarControls = detail.locator(".detail-similar-card > button.library-card-quick-save");
    await assertEventually(async () => {
      const hostCount = await similarHosts.count();
      assert.ok(hostCount > 0, "similar-show recommendations are present");
      assert.equal(await similarControls.count(), 0, "similar-show recommendations do not add a competing save target");
    });
    assert.equal(await detailControl.evaluate((node) => node.parentElement.matches(".detail-action-secondary-group")), true,
      "the detail quick-save control lives with secondary show actions");
    assert.equal(await detailControl.evaluate((node) => node.closest(".detail-actions") !== null), true,
      "the detail quick-save remains inside the listening action area");
    assert.ok(await detail.locator(".detail-actions a").count() > 0, "existing listen actions remain present");
    await assertEventually(async () => {
      assert.equal(await detailControl.getAttribute("aria-pressed"), "true");
      assert.match(await detailControl.getAttribute("aria-label"), /Current status: Saved\./);
      assert.equal((await manageLibraryControl.innerText()).trim(), "Manage Library");
      assert.match(await manageLibraryControl.getAttribute("aria-label"), /Current state: Saved\./);
    });
    assert.equal(await detailControl.locator("[data-library-state-select], [data-library-rating-select]").count(), 0,
      "public show actions expose quick-save without private management fields");

    const ratingResult = await callLibraryService(detail, "setRating", repeatedShow.id, 4);
    assert.equal(ratingResult.ok, true, "private ratings remain stored by the local Library service");
    const privacySnapshot = await callLibraryService(detail, "setState", repeatedShow.id, "hidden", { titleSnapshot: privacyCanary });
    assert.equal(privacySnapshot.ok, true);
    await assertEventually(async () => {
      const quickSaveLabels = await quickSaveControls.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
      assert.ok(quickSaveLabels.length >= 2 && quickSaveLabels.every((label) => label.includes("Current status: Hidden / Not Interested.")), JSON.stringify(quickSaveLabels));
    });
    assert.equal(await browse.locator(`#podcast-grid a[data-discovery-show-id="${repeatedShow.id}"]`).isVisible(), true, "Hidden does not change ordinary browse visibility");

    await detail.reload();
    await detailControl.waitFor();
    await assertEventually(async () => {
      assert.equal(await detailControl.getAttribute("aria-pressed"), "true");
      assert.match(await detailControl.getAttribute("aria-label"), /Current status: Hidden \/ Not Interested\./);
    });

    await detail.setViewportSize({ width: 390, height: 844 });
    const detailControlBounds = await detailControl.boundingBox();
    const manageLibraryBounds = await manageLibraryControl.boundingBox();
    assert.ok(
      detailControlBounds.x >= 0 && detailControlBounds.x + detailControlBounds.width <= 390
        && detailControlBounds.y >= 0 && detailControlBounds.y + detailControlBounds.height <= 844
        && manageLibraryBounds.x >= 0 && manageLibraryBounds.x + manageLibraryBounds.width <= 390
        && manageLibraryBounds.y >= 0 && manageLibraryBounds.y + manageLibraryBounds.height <= 844,
      `the quick-save and Library management controls remain visible at a 390px viewport (${JSON.stringify({ detailControlBounds, manageLibraryBounds })})`,
    );
    const urlAndHistory = await detail.evaluate(() => `${location.href}\n${JSON.stringify(history.state)}`);
    assert.doesNotMatch(urlAndHistory, /personalContext|personalDiscovery|privateRating|"rating"|"state"|hidden|listening|saved/i);

    const secondDetail = await context.newPage();
    await secondDetail.goto(repeatedShow.href);
    const secondControl = secondDetail.locator('button.library-detail-quick-save[data-library-control="detail-quick-save"]');
    await secondControl.waitFor();
    await assertEventually(async () => {
      assert.equal(await secondControl.getAttribute("aria-pressed"), "true");
      assert.match(await secondControl.getAttribute("aria-label"), /Current status: Hidden \/ Not Interested\./);
    }, 8_000);
    await secondDetail.close();

    const tryNextPage = await context.newPage();
    await tryNextPage.goto(`${baseUrl}/shows/midnight-burger`);
    const computedGroup = tryNextPage.locator('.detail-similar-group[data-recommendation-source="computed"]');
    const computedRecommendations = computedGroup.locator('a[data-discovery-show-id]');
    await computedRecommendations.first().waitFor();
    const hiddenTarget = await computedRecommendations.evaluateAll((links, excludedId) => {
      const link = links.find((candidate) => candidate.dataset.discoveryShowId !== excludedId);
      return link ? { id: link.dataset.discoveryShowId, href: link.href } : null;
    }, repeatedShow.id);
    assert.ok(hiddenTarget?.id, "the Try Next fixture has a computed candidate besides the previously hidden show");
    const targetPage = await context.newPage();
    await targetPage.goto(hiddenTarget.href);
    const enablePersonalDiscovery = await callLibraryService(detail, "setPersonalDiscoveryEnabled", true);
    assert.equal(enablePersonalDiscovery.ok, true);
    const hideRecommendation = await callLibraryService(targetPage, "setState", hiddenTarget.id, "hidden");
    assert.equal(hideRecommendation.ok, true);
    const hiddenRecommendation = computedGroup.locator(`a[data-discovery-show-id="${hiddenTarget.id}"]`);
    await assertEventually(async () => assert.equal(await hiddenRecommendation.count(), 0), 8_000);
    assert.ok(await targetPage.locator(".podcast-detail h1").textContent(), "the direct route for a Hidden show still renders");

    const removeHiddenRecommendation = await callLibraryService(targetPage, "removeEntry", hiddenTarget.id);
    assert.equal(removeHiddenRecommendation.ok, true);
    await assertEventually(async () => assert.equal(await hiddenRecommendation.count(), 1), 8_000);
    const disablePersonalDiscovery = await callLibraryService(detail, "setPersonalDiscoveryEnabled", false);
    assert.equal(disablePersonalDiscovery.ok, true);
    await assertEventually(async () => {
      const contextState = await tryNextPage.evaluate(async () => {
        const { getLibraryRuntimeState } = await import("/shared/app/library/runtime.js");
        return getLibraryRuntimeState().personalContext;
      });
      assert.equal(contextState.enabled, false);
    }, 8_000);
    await targetPage.close();
    await tryNextPage.close();

    const publicArtifacts = await Promise.all([
      `${baseUrl}/`,
      `${baseUrl}/sitemap.xml`,
      `${baseUrl}/data/search-index.json`,
      `${baseUrl}/data/runtime-evidence.json`,
      repeatedShow.href,
    ].map(async (url) => `${url}\n${await (await fetch(url)).text()}`));
    for (const artifact of publicArtifacts) {
      assert.doesNotMatch(artifact, /data-library-state=["'](?:hidden|listening|saved|finished|dropped)|private listener rating|personalContext|personalDiscoveryEnabled/i);
      assert.doesNotMatch(artifact, new RegExp(privacyCanary));
    }
    const analyticsEndpoint = /\/api\/analytics\/events(?:\/batch)?(?:\?|$)/;
    const writeRequests = requests.filter(({ method, url }) => method !== "GET" && !url.endsWith("/api/health") && !analyticsEndpoint.test(url));
    assert.deepEqual(writeRequests, [], "Library actions do not write personal state to the server");
    const analyticsRequests = requests.filter(({ url }) => analyticsEndpoint.test(url));
    for (const { body } of analyticsRequests) {
      assert.doesNotMatch(body, /libraryState|personalContext|privateRating|"state"\s*:|"rating"\s*:/i);
    }
    const requestsContainingPrivateValues = requests.filter(({ url, body, referer }) => {
      const hasPrivateQueryKey = (value) => {
        try {
          return [...new URL(value).searchParams.keys()].some((key) => /^(?:state|rating|libraryState|privateRating|personalDiscoveryEnabled)$/i.test(key));
        } catch {
          return false;
        }
      };
      const queryHasPrivateKey = hasPrivateQueryKey(url) || hasPrivateQueryKey(referer);
      const bodyHasPrivateField = /"(?:state|rating|libraryState|privateRating|personalDiscoveryEnabled)"\s*:/i.test(body)
        || /(?:^|[?&])(?:state|rating|libraryState|privateRating|personalDiscoveryEnabled)=/i.test(body);
      const privateMarkerPresent = /EchoLibraryPrivateStateCanary|personalContext|personalDiscovery|privateRating/i.test([url, body, referer].join("\n"));
      return queryHasPrivateKey || bodyHasPrivateField || privateMarkerPresent;
    });
    assert.deepEqual(requestsContainingPrivateValues, [], "Library state and private rating do not enter request URLs, bodies, or referrers");
    const accessLogs = serverOutput.split("\n")
      .filter((line) => line.includes(JSON.stringify({ event: "http_request" }).slice(1, -1)))
      .map((line) => JSON.parse(line));
    assert.ok(accessLogs.length > 0, "the disposable server emitted inspectable access-log events");
    assert.ok(accessLogs.every((entry) => !/EchoLibraryPrivateStateCanary|personalContext|personalDiscovery|privateRating|"state"\s*:|"rating"\s*:/i.test(JSON.stringify(entry))));
    assert.ok(accessLogs.every((entry) => !Object.hasOwn(entry, "query") && !Object.hasOwn(entry, "body") && !Object.hasOwn(entry, "referer")));
  } finally {
    await context.close();
  }
});

test("Personal Discovery refines existing search locally and restores public order when disabled or cleared", async () => {
  const context = await newContext();
  const requests = [];
  context.on("request", (request) => requests.push({
    method: request.method(),
    url: request.url(),
    body: request.postData() || "",
    referer: request.headers().referer || "",
  }));
  try {
    const home = await context.newPage();
    await home.setViewportSize({ width: 390, height: 844 });
    await home.goto(`${baseUrl}/`);
    await home.waitForSelector("#podcast-grid a[data-discovery-show-id]");
    await home.waitForSelector('[data-library-control="card"]');

    const search = async (query) => {
      const input = home.locator("#search");
      await input.fill(query);
      await input.press("Enter");
      await assertEventually(async () => {
        assert.ok((await home.locator("#resultsSummary").innerText()).includes(`results for "${query}"`));
      });
      return home.locator("#podcast-grid a[data-discovery-show-id]").evaluateAll((links) => links.map((link) => ({
        id: link.dataset.discoveryShowId,
        positionBucket: link.dataset.discoveryResultPositionBucket,
      })));
    };
    const baselineRows = await search("sci-fi");
    const baselineIds = baselineRows.map((row) => row.id);
    const baselinePositions = new Map(baselineRows.map((row) => [row.id, row.positionBucket]));
    assert.ok(baselineIds.includes("ars-paradoxica"), "the fixture Hidden show begins in the ordinary public search");
    assert.equal(baselinePositions.get("midnight-burger"), "25+", "the personalization fixture begins after the public top 24");

    const kingFallsDetail = await context.newPage();
    await kingFallsDetail.setViewportSize({ width: 390, height: 844 });
    await kingFallsDetail.goto(`${baseUrl}/shows/king-falls-am`);
    const kingFallsControl = kingFallsDetail.locator('details[data-library-control="detail"]');
    await kingFallsControl.waitFor();
    const preference = kingFallsControl.locator("[data-library-discovery-preference]");
    await preference.waitFor({ state: "attached" });
    const savedKingFalls = await callLibraryService(kingFallsDetail, "setState", "king-falls-am", "saved");
    const ratedKingFalls = await callLibraryService(kingFallsDetail, "setRating", "king-falls-am", 5);
    const enablePersonalDiscovery = await callLibraryService(kingFallsDetail, "setPersonalDiscoveryEnabled", true);
    assert.equal(savedKingFalls.ok, true);
    assert.equal(ratedKingFalls.ok, true);
    assert.equal(enablePersonalDiscovery.ok, true);
    let homeRuntimeState;
    await assertEventually(async () => {
      homeRuntimeState = await home.evaluate(async () => {
        const { getLibraryRuntimeState } = await import("/shared/app/library/runtime.js");
        const runtimeState = getLibraryRuntimeState();
        return {
          loading: runtimeState.loading,
          available: runtimeState.storageAvailable,
          personalDiscoveryError: runtimeState.personalDiscoveryError?.code || null,
          personalContext: runtimeState.personalContext,
        };
      });
      assert.equal(homeRuntimeState.loading, false);
      assert.equal(homeRuntimeState.available, true);
      assert.equal(homeRuntimeState.personalContext.enabled, true, "the other tab receives the local Personal Discovery setting");
      assert.ok(homeRuntimeState.personalContext.entries.some((entry) => entry.showId === "king-falls-am" && entry.rating === 5), "the other tab receives the local rating anchor");
    }, 10_000);
    await assertEventually(async () => {
      const ids = await home.locator("#podcast-grid a[data-discovery-show-id]").evaluateAll((links) => links.map((link) => link.dataset.discoveryShowId));
      const reason = await home.locator("#personalDiscoveryReason").textContent();
      assert.match(reason, /tone .+ tags .+ King Falls AM \(rated 5\/5\)/i, `the moved candidate has a grounded reason (${JSON.stringify({ homeRuntimeState, reason })})`);
      assert.notDeepEqual(ids, baselineIds, "the existing result order updates in the other tab");
      assert.ok(ids.indexOf("midnight-burger") < baselineIds.indexOf("midnight-burger"), "a public-similarity match moves up modestly");
    });
    assert.equal(await home.locator("#personalDiscoveryReason").getAttribute("role"), "note");
    assert.equal(await home.locator("#personalDiscoveryReason").getAttribute("aria-live"), "off");
    assert.equal(await home.locator("#personalDiscoveryReason").isVisible(), true, "the grounded explanation is available without hover");
    const mobileReasonBounds = await home.locator("#personalDiscoveryReason").boundingBox();
    assert.ok(mobileReasonBounds && mobileReasonBounds.x >= 0 && mobileReasonBounds.x + mobileReasonBounds.width <= 390, "the reason stays inside the mobile viewport");

    const arsDetail = await context.newPage();
    await arsDetail.goto(`${baseUrl}/shows/ars-paradoxica`);
    await arsDetail.waitForFunction(() => document.body.dataset.appReady === "true", undefined, { timeout: 15_000 });
    const arsControl = arsDetail.locator('details[data-library-control="detail"]');
    await arsControl.waitFor();
    const hideArs = await callLibraryService(arsDetail, "setState", "ars-paradoxica", "hidden");
    assert.equal(hideArs.ok, true);
    await assertEventually(async () => {
      const ids = await home.locator("#podcast-grid a[data-discovery-show-id]").evaluateAll((links) => links.map((link) => link.dataset.discoveryShowId));
      assert.equal(ids.includes("ars-paradoxica"), false, "Hidden suppresses that exact result in the existing broad search");
    });

    const directTitleRows = await search("Ars Paradoxica");
    assert.ok(directTitleRows.some((row) => row.id === "ars-paradoxica"), "an explicit exact-title search still finds a Hidden show");
    await search("sci-fi");
    await home.reload();
    await assertEventually(async () => {
      const ids = await home.locator("#podcast-grid a[data-discovery-show-id]").evaluateAll((links) => links.map((link) => link.dataset.discoveryShowId));
      assert.equal(ids.includes("ars-paradoxica"), false, "the enabled Hidden preference survives reload");
      assert.match(await home.locator("#personalDiscoveryReason").textContent(), /King Falls AM \(rated 5\/5\)/i);
    });

    await kingFallsDetail.bringToFront();
    await kingFallsControl.locator("summary").click();
    await preference.uncheck();
    await assertEventually(async () => {
      assert.equal(await preference.isChecked(), false);
      assert.match(await kingFallsControl.locator(".library-control-status").textContent(), /Personal Discovery disabled/i);
    });
    const disabledRows = await search("sci-fi");
    assert.deepEqual(disabledRows, baselineRows, "disabling restores exact public result IDs, order, and position buckets");
    assert.equal(await home.locator("#personalDiscoveryReason").isVisible(), false, "disabling clears the personal reason");

    const reEnablePersonalDiscovery = await callLibraryService(kingFallsDetail, "setPersonalDiscoveryEnabled", true);
    assert.equal(reEnablePersonalDiscovery.ok, true);
    await assertEventually(async () => {
      const ids = await home.locator("#podcast-grid a[data-discovery-show-id]").evaluateAll((links) => links.map((link) => link.dataset.discoveryShowId));
      assert.equal(ids.includes("ars-paradoxica"), false);
    });
    await arsDetail.bringToFront();
    await arsControl.locator("summary").click();
    await arsControl.locator("[data-library-remove]").click();
    await assertEventually(async () => {
      const ids = await home.locator("#podcast-grid a[data-discovery-show-id]").evaluateAll((links) => links.map((link) => link.dataset.discoveryShowId));
      assert.ok(ids.includes("ars-paradoxica"), "removing the Hidden entry restores that exact result while opt-in remains on");
    });
    await kingFallsDetail.goto(`${baseUrl}/shows/king-falls-am`);
    const kingFallsRemoveControl = kingFallsDetail.locator('[data-library-control="detail"]');
    await kingFallsRemoveControl.waitFor();
    await kingFallsDetail.bringToFront();
    await kingFallsRemoveControl.locator("summary").click();
    await kingFallsRemoveControl.locator("[data-library-remove]").click();
    await assertEventually(async () => {
      const homeRuntime = await home.evaluate(async () => {
        const { getLibraryRuntimeState } = await import("/shared/app/library/runtime.js");
        const state = getLibraryRuntimeState();
        return { loading: state.loading, enabled: state.personalContext?.enabled, entries: state.personalContext?.entries?.length };
      });
      assert.equal(homeRuntime.loading, false);
      assert.equal(homeRuntime.entries, 0, "the final cross-tab Library removal reaches the search tab");
      const clearedRows = await home.locator("#podcast-grid a[data-discovery-show-id]").evaluateAll((links) => links.map((link) => ({
        id: link.dataset.discoveryShowId,
        positionBucket: link.dataset.discoveryResultPositionBucket,
      })));
      assert.deepEqual(clearedRows, baselineRows, "clearing the final Library entry restores exact public search order");
    });
    assert.equal(await home.locator("#personalDiscoveryReason").isVisible(), false, "clearing removes stale explanation text");

    const urlAndHistory = await home.evaluate(() => `${location.href}\n${JSON.stringify(history.state)}`);
    assert.doesNotMatch(urlAndHistory, /personalContext|personalDiscovery|privateRating|"rating"|"state"|hidden|listening|saved/i);
    const nonAnalyticsWrites = requests.filter(({ method, url }) => method !== "GET" && !/\/api\/analytics\/events(?:\/batch)?(?:\?|$)/.test(url));
    assert.deepEqual(nonAnalyticsWrites, [], "Library state and preference do not write to the server");
    const privateNetworkRequests = requests.filter(({ url, body, referer }) => (
      /personalContext|personalDiscovery|privateRating|libraryState/i.test(`${url}\n${body}\n${referer}`)
        || /(?:[?&])(?:personalDiscoveryEnabled|state|rating)=(?:true|false|hidden|listening|saved|finished|dropped|[1-5])(?:&|$)/i.test(url)
        || /"(?:state|rating)"\s*:\s*(?:"(?:hidden|listening|saved|finished|dropped)"|[1-5])\b/i.test(body)
    ));
    assert.deepEqual(privateNetworkRequests, [], "local statuses, preference, and private ratings do not enter request URLs, bodies, or referrers");
  } finally {
    await context.close();
  }
});

test("My Shows filters the local Library without putting private state in URLs or analytics", async () => {
  const context = await newContext();
  const analyticsEvents = [];
  context.on("request", (request) => {
    if (!/\/api\/analytics\/events(?:\/batch)?(?:\?|$)/.test(request.url())) return;
    try {
      const payload = JSON.parse(request.postData() || "{}");
      analyticsEvents.push(...(Array.isArray(payload.events) ? payload.events : [payload]));
    } catch {}
  });

  try {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
    await page.waitForSelector("#podcast-grid [data-library-show-card][data-library-show-id]");
    await page.waitForSelector('[data-home-view-mode="my-shows"]');

    await page.locator('[data-home-view-mode="my-shows"]').click();
    await assertEventually(async () => assert.match(await page.locator("#noResultsMsg").innerText(), /Your Library is empty/i));
    assert.ok(await page.locator("#noResultsMsg a[href='/collections']").count(), "empty My Shows links to existing collections");
    await page.locator('#homeLibraryControls [data-home-view-mode="all-shows"]').click();
    await assertEventually(async () => assert.ok(await page.locator("#podcast-grid [data-library-show-card][data-library-show-id]").count() > 0));

    const candidates = await page.locator("#podcast-grid [data-library-show-card][data-library-show-id]").evaluateAll((hosts) =>
      hosts.slice(0, 4).map((host) => ({
        id: host.dataset.libraryShowId,
        title: host.querySelector("h2, h3")?.textContent?.trim() || host.dataset.libraryShowId,
      })),
    );
    assert.equal(candidates.length, 4, "the fixture catalogue has four shows for local status coverage");
    const [olderSaved, newerSaved, listening, hidden] = candidates;

    assert.equal((await callLibraryService(page, "setState", olderSaved.id, "saved", { titleSnapshot: olderSaved.title })).ok, true);
    await page.waitForTimeout(25);
    assert.equal((await callLibraryService(page, "setState", newerSaved.id, "saved", { titleSnapshot: newerSaved.title })).ok, true);
    assert.equal((await callLibraryService(page, "setState", listening.id, "listening", { titleSnapshot: listening.title })).ok, true);
    assert.equal((await callLibraryService(page, "setState", hidden.id, "hidden", { titleSnapshot: hidden.title })).ok, true);
    await assertEventually(async () => {
      const localStates = await page.evaluate(async (showIds) => {
        const { getLibraryRuntimeState } = await import("/shared/app/library/runtime.js");
        const entriesById = getLibraryRuntimeState().entriesById;
        return showIds.map((showId) => entriesById?.get(showId)?.state || "");
      }, candidates.map(({ id }) => id));
      assert.deepEqual(localStates, ["saved", "saved", "listening", "hidden"]);
    });

    await page.waitForTimeout(850);
    analyticsEvents.splice(0);
    const publicUrl = page.url();
    await page.locator('[data-home-view-mode="my-shows"]').focus();
    await page.keyboard.press("Space");
    await assertEventually(async () => {
      assert.equal(await page.locator("body").getAttribute("data-home-view-mode"), "my-shows");
      assert.equal(await page.locator("#archiveHeading").innerText(), "My Shows");
    });
    assert.equal(page.url(), publicUrl, "the in-memory view switch does not change the shared URL");
    assert.equal(await page.locator("#browseSort").inputValue(), "recently-saved");
    await assertEventually(async () => {
      const initiallyVisibleIds = await page.locator("#podcast-grid a[data-discovery-show-id]").evaluateAll((links) => links.map((link) => link.dataset.discoveryShowId));
      assert.deepEqual(initiallyVisibleIds, [listening.id, newerSaved.id, olderSaved.id], "Recently saved ordering applies across visible statuses and excludes Hidden");
    });
    assert.equal(await page.locator("#podcast-grid .library-personal-status:not([hidden])").count(), 3, "local cards display a separate status cue");
    assert.match(await page.locator("#libraryLocalPrivacy").innerText(), /saved in this browser and do not sync/i);
    assert.equal(await page.locator("#libraryBackupTools").isVisible(), true);
    assert.equal(await page.locator("#libraryImportMode").inputValue(), "merge", "Merge is the default restore method");
    const screenshotDirectory = String(process.env.ECHO_UI_SCREENSHOT_DIR || "").trim();
    if (screenshotDirectory) {
      await fs.promises.mkdir(screenshotDirectory, { recursive: true });
      await page.screenshot({ path: path.join(screenshotDirectory, "my-shows-desktop.png"), fullPage: true });
    }

    const savedFilter = page.locator('[data-library-status-filter="saved"]');
    const listeningFilter = page.locator('[data-library-status-filter="listening"]');
    await listeningFilter.click();
    await assertEventually(async () => assert.equal(await listeningFilter.getAttribute("aria-pressed"), "false"));
    await page.locator('[data-library-status-filter="finished"]').click();
    await assertEventually(async () => assert.equal(await page.locator('[data-library-status-filter="finished"]').getAttribute("aria-pressed"), "false"));
    await page.locator('[data-library-status-filter="dropped"]').click();
    await assertEventually(async () => assert.equal(await page.locator('[data-library-status-filter="dropped"]').getAttribute("aria-pressed"), "false"));
    await assertEventually(async () => {
      assert.deepEqual(
        await page.locator("#podcast-grid a[data-discovery-show-id]").evaluateAll((links) => links.map((link) => link.dataset.discoveryShowId)),
        [newerSaved.id, olderSaved.id],
      );
    });
    const privateModeUrl = page.url();
    await savedFilter.click();
    await assertEventually(async () => {
      assert.equal(await page.locator("#podcast-grid a[data-discovery-show-id]").count(), 0);
      assert.match(await page.locator("#noResultsMsg").innerText(), /No saved shows match/i);
    });
    assert.equal(page.url(), privateModeUrl, "status filters stay in page memory");
    await page.locator('#homeLibraryControls [data-library-status-filter="all"]').click();
    await assertEventually(async () => assert.equal(await page.locator("#podcast-grid a[data-discovery-show-id]").count(), 3));
    if (screenshotDirectory) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: path.join(screenshotDirectory, "my-shows-mobile.png"), fullPage: true });
      await page.setViewportSize({ width: 1440, height: 844 });
    }

    const search = page.locator("#search");
    await search.fill(newerSaved.title);
    await search.press("Enter");
    await assertEventually(async () => {
      const ids = await page.locator("#podcast-grid a[data-discovery-show-id]").evaluateAll((links) => links.map((link) => link.dataset.discoveryShowId));
      assert.ok(ids.includes(newerSaved.id), `My Shows search retains the matching saved show: ${JSON.stringify(ids)}`);
      assert.ok(ids.every((id) => [newerSaved.id, olderSaved.id, listening.id].includes(id)), "public search results are intersected with visible local entries");
    });
    const myShowsSearchUrl = new URL(page.url());
    assert.equal(myShowsSearchUrl.searchParams.has("q"), false, "My Shows search text stays in page memory");
    assert.doesNotMatch(page.url(), /my-shows|library-status|recently-saved/i, "private mode and status choices do not enter the URL");
    assert.ok((await search.inputValue()).includes(newerSaved.title), "the local search remains visible while filtering saved entries");
    await page.waitForTimeout(500);
    const prohibitedEvents = new Set([
      "Search Used",
      "Filter Changed",
      "Filters Cleared",
      "Show Card Impression",
      "Show Opened",
      "Collection Opened",
    ]);
    assert.deepEqual(analyticsEvents.filter((event) => prohibitedEvents.has(event.eventName)), [], "My Shows search, filters, impressions, and opens remain private");

    await page.locator('#homeLibraryControls [data-home-view-mode="all-shows"]').click();
    await assertEventually(async () => assert.equal(await page.locator("body").getAttribute("data-home-view-mode"), "all-shows"));
    await assertEventually(async () => {
      assert.equal(new URL(page.url()).searchParams.get("q"), newerSaved.title, "the same query becomes shareable after returning to All Shows");
    });

    for (const width of [320, 375, 390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await assertEventually(async () => {
        const dimensions = await page.evaluate(() => ({
          viewport: document.documentElement.clientWidth,
          document: document.documentElement.scrollWidth,
        }));
        assert.ok(dimensions.document <= dimensions.viewport, `My Shows has no horizontal page overflow at ${width}px: ${JSON.stringify(dimensions)}`);
      });
    }

    const sharedUrlPage = await context.newPage();
    await sharedUrlPage.setViewportSize({ width: 390, height: 844 });
    await sharedUrlPage.goto(page.url(), { waitUntil: "networkidle" });
    await assertEventually(async () => assert.equal(await sharedUrlPage.locator("body").getAttribute("data-home-view-mode"), "all-shows"));
    assert.equal(await sharedUrlPage.locator("#search").inputValue(), newerSaved.title);
    assert.equal(await sharedUrlPage.locator("#libraryStatusFilters").isVisible(), false, "a shared search URL opens in All Shows");

    const intentRoutes = await sharedUrlPage.locator(".home-hero-actions .home-hero-route").evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    assert.deepEqual(intentRoutes, ["/collections/serious-sci-fi", "/collections/finished-arcs", "/collections/quick-first-listens"]);
    for (const route of intentRoutes) {
      assert.equal((await fetch(`${baseUrl}${route}`)).status, 200, `${route} resolves to an existing collection`);
    }

    for (const width of [320, 375, 390, 1440]) {
      await sharedUrlPage.setViewportSize({ width, height: 844 });
      await assertEventually(async () => {
        const dimensions = await sharedUrlPage.evaluate(() => ({
          viewport: document.documentElement.clientWidth,
          document: document.documentElement.scrollWidth,
        }));
        assert.ok(dimensions.document <= dimensions.viewport, `no horizontal page overflow at ${width}px: ${JSON.stringify(dimensions)}`);
      });
    }

    await sharedUrlPage.setViewportSize({ width: 390, height: 844 });
    const mobileNav = sharedUrlPage.locator("#siteNavToggle");
    assert.equal(await mobileNav.getAttribute("aria-label"), "Open full site navigation");
    assert.equal(await sharedUrlPage.locator(".site-mobile-primary-nav").getAttribute("aria-label"), "Quick navigation");
    await mobileNav.click();
    await assertEventually(async () => assert.equal(await sharedUrlPage.locator("#siteNavShell").getAttribute("data-state"), "open"));
    assert.equal(await sharedUrlPage.locator("#siteNavDrawerTitle").innerText(), "Full site navigation");
    await sharedUrlPage.keyboard.press("Escape");
    await assertEventually(async () => assert.equal(await sharedUrlPage.locator("#siteNavShell").getAttribute("data-state"), "closed"));

  } finally {
    await context.close();
  }
});

test("storage denial stays visible and disables Library changes without blocking browse", async () => {
  const context = await newContext();
  try {
    await context.addInitScript(() => {
      Object.defineProperty(window, "indexedDB", { configurable: true, value: undefined });
    });
    const page = await context.newPage();
    await page.goto(`${baseUrl}/`);
    const quickSave = page.locator("button.library-card-quick-save").first();
    await assertEventually(async () => assert.equal(await quickSave.isDisabled(), true));
    assert.match(await quickSave.getAttribute("aria-label"), /unavailable/i);
    assert.equal(await quickSave.getAttribute("aria-pressed"), "false");
    await assertEventually(async () => assert.match(await page.locator("#libraryGlobalStatus").textContent(), /Local Library unavailable/i));
    assert.ok(await page.locator("#podcast-grid .podcast-card-shell").count() > 0, "ordinary browsing remains available");
  } finally {
    await context.close();
  }
});

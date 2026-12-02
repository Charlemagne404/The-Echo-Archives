const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildSummaryPayload,
  countDistinctRows,
  createEmptyDistribution,
  createSummary,
  getArchiveGridMotionState,
  getCenteredVisibleCollectionCard,
  getCollectionCarouselFocusState,
  getMostPopularBandState,
  getOverlayMetrics,
  getPreviewOverlapPoint,
  getSmokeContext,
  gotoSmokePage,
  homeMostPopularIds,
  legacyRedirectManifest,
  scoreCatalog,
  setupSmoke,
  teardownSmoke,
  waitForAppReady,
  waitForMostPopularBandIds,
} = require("./helpers/browser-smoke");

let browser;
let baseUrl;
let showFixtures;
let collectionFixtures;
let firstCollectionId;
let firstShowId;
let homeMostPopularTitles;

test.before(async () => {
  await setupSmoke();

  ({
    browser,
    baseUrl,
    showFixtures,
    collectionFixtures,
    firstCollectionId,
    firstShowId,
    homeMostPopularTitles,
  } = getSmokeContext());
});

test.after(async () => {
  await teardownSmoke();
});

test("for creators page is reachable from nav and its primary interactions work", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1800 } });

  try {
    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    await page.locator('.site-nav a[href="/for-creators"]').click();
    await page.waitForURL(`${baseUrl}/for-creators`);
    await waitForAppReady(page);
    await page.waitForFunction(
      () => {
        const creatorCount = document.getElementById("creatorsCreatorCount");
        return Boolean(creatorCount && creatorCount.textContent && creatorCount.textContent.trim() !== "-");
      },
      undefined,
      { timeout: 5_000 },
    );

    const initialState = await page.evaluate(() => ({
      activeNavHref: document.querySelector(".site-nav a.is-active")?.getAttribute("href") || "",
      creatorCount: document.getElementById("creatorsCreatorCount")?.textContent?.trim() || "",
      showCount: document.getElementById("creatorsShowCount")?.textContent?.trim() || "",
      metadataCount: document.getElementById("creatorsMetadataCount")?.textContent?.trim() || "",
      reviewCount: document.getElementById("creatorsReviewCount")?.textContent?.trim() || "",
      feedbackHref: document.querySelector('#help-shape-echo a[href="/contact"]')?.getAttribute("href") || "",
      feedbackCopy: document.querySelector("#help-shape-echo")?.textContent?.replace(/\s+/g, " ").trim() || "",
      spotlightPresent: Boolean(document.getElementById("creator-spotlight")),
      submitHref:
        document.querySelector('.creator-action-card a[href^="/submit?submissionType=show"]')?.getAttribute("href") || "",
      correctionHref:
        document.querySelector('.creator-action-card a[href^="/submit?submissionType=correction"]')?.getAttribute("href") || "",
      verificationHref:
        document.querySelector('.creator-action-card a[href^="/submit?submissionType=creator-verification"]')?.getAttribute("href") || "",
      standardsHref:
        document.querySelector('.creator-action-card a[href="/creator-standards"]')?.getAttribute("href") || "",
      updatesStandardsHref:
        document.querySelector('.creator-list-card-updates .creator-list-footer-link')?.getAttribute("href") || "",
      independentStandardsHref:
        document.querySelector('.creator-list-card-independent .creator-list-footer-link')?.getAttribute("href") || "",
      independentGridColumnCount: (() => {
        const grid = document.querySelector(".creator-list-grid-independent");
        if (!(grid instanceof HTMLElement)) {
          return 0;
        }

        const template = window.getComputedStyle(grid).gridTemplateColumns.trim();
        return template ? template.split(" ").length : 0;
      })(),
      faqExpanded: document.getElementById("creatorFaqQuestion1")?.getAttribute("aria-expanded") || "",
      faqHidden: Boolean(document.getElementById("creatorFaqAnswer1")?.hidden),
    }));

    assert.equal(initialState.activeNavHref, "/for-creators");
    assert.ok(Number.parseInt(initialState.creatorCount, 10) > 0);
    assert.ok(Number.parseInt(initialState.showCount, 10) > 0);
    assert.ok(Number.parseInt(initialState.metadataCount, 10) > 0);
    assert.ok(Number.parseInt(initialState.reviewCount, 10) >= 0);
    assert.equal(initialState.feedbackHref, "/contact");
    assert.match(initialState.feedbackCopy, /individual creator or organization pages/i);
    assert.match(initialState.feedbackCopy, /Feature request/i);
    assert.match(initialState.feedbackCopy, /ratings, reviews, recommendations, and editorial decisions remain independent/i);
    assert.equal(initialState.spotlightPresent, false);
    assert.equal(initialState.submitHref, "/submit?submissionType=show");
    assert.equal(initialState.correctionHref, "/submit?submissionType=correction");
    assert.equal(initialState.verificationHref, "/submit?submissionType=creator-verification");
    assert.equal(initialState.standardsHref, "/creator-standards");
    assert.equal(initialState.updatesStandardsHref, "/creator-standards");
    assert.equal(initialState.independentStandardsHref, "/creator-standards#creatorStandardsIndependence");
    assert.equal(initialState.independentGridColumnCount, 1);
    assert.equal(initialState.faqExpanded, "false");
    assert.equal(initialState.faqHidden, true);

    await page.locator("#creatorFaqQuestion1").click();
    await page.waitForFunction(
      () => document.getElementById("creatorFaqQuestion1")?.getAttribute("aria-expanded") === "true",
      undefined,
      { timeout: 5_000 },
    );
    let faqState = await page.evaluate(() => ({
      expanded: document.getElementById("creatorFaqQuestion1")?.getAttribute("aria-expanded") || "",
      hidden: Boolean(document.getElementById("creatorFaqAnswer1")?.hidden),
      answerText: document.getElementById("creatorFaqAnswer1")?.textContent?.trim() || "",
    }));
    assert.equal(faqState.expanded, "true");
    assert.equal(faqState.hidden, false);
    assert.match(faqState.answerText, /manual|nothing auto-publishes|sources/i);

    await page.locator("#creatorFaqQuestion1").click();
    await page.waitForFunction(
      () => document.getElementById("creatorFaqQuestion1")?.getAttribute("aria-expanded") === "false",
      undefined,
      { timeout: 5_000 },
    );
    faqState = await page.evaluate(() => ({
      expanded: document.getElementById("creatorFaqQuestion1")?.getAttribute("aria-expanded") || "",
      hidden: Boolean(document.getElementById("creatorFaqAnswer1")?.hidden),
    }));
    assert.equal(faqState.expanded, "false");
    assert.equal(faqState.hidden, true);

    await page.locator('.creator-action-card a[href="/creator-standards"]').click();
    await page.waitForURL(`${baseUrl}/creator-standards`);
    assert.equal(await page.title(), "Creator Standards - The Echo Archives");
  } finally {
    await page.close();
  }
});

test("creator feedback invitation stays visible, in bounds, and keyboard reachable on phone widths", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });

  try {
    await gotoSmokePage(page, `${baseUrl}/for-creators`, { waitUntil: "networkidle" });
    const feedbackLink = page.locator('#help-shape-echo a[href="/contact"]');
    await feedbackLink.waitFor();

    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      const layout = await page.evaluate(() => {
        const section = document.getElementById("help-shape-echo");
        const link = section?.querySelector('a[href="/contact"]');
        const sectionRect = section?.getBoundingClientRect();
        const linkRect = link?.getBoundingClientRect();
        return {
          viewport: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          sectionInBounds: Boolean(sectionRect && sectionRect.left >= -1 && sectionRect.right <= window.innerWidth + 1),
          linkInBounds: Boolean(linkRect && linkRect.left >= -1 && linkRect.right <= window.innerWidth + 1),
          linkVisible: Boolean(linkRect && linkRect.width > 0 && linkRect.height > 0),
          tabIndex: link?.tabIndex ?? -1,
        };
      });
      assert.equal(layout.viewport, width);
      assert.ok(layout.scrollWidth <= width + 1, `creator page overflowed at ${width}px`);
      assert.equal(layout.sectionInBounds, true);
      assert.equal(layout.linkInBounds, true);
      assert.equal(layout.linkVisible, true);
      assert.equal(layout.tabIndex, 0);
    }

    await page.evaluate(() => document.body.focus());
    let reachedByKeyboard = false;
    for (let index = 0; index < 40; index += 1) {
      await page.keyboard.press("Tab");
      if (await feedbackLink.evaluate((node) => node === document.activeElement)) {
        reachedByKeyboard = true;
        break;
      }
    }
    assert.equal(reachedByKeyboard, true, "feedback link should be reachable with Tab");
    const focusStyle = await feedbackLink.evaluate((node) => ({
      outlineStyle: window.getComputedStyle(node).outlineStyle,
      outlineWidth: window.getComputedStyle(node).outlineWidth,
    }));
    assert.notEqual(focusStyle.outlineStyle, "none");
    assert.notEqual(focusStyle.outlineWidth, "0px");
  } finally {
    await page.close();
  }
});

test("show credits lead to individual and organization records with honest source context", async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

  try {
    await gotoSmokePage(page, `${baseUrl}/shows/the-white-vault`, { waitUntil: "networkidle" });
    const creditLink = page.locator('a[data-discovery-surface="show_page_credit"][href="/creators/travis-vengroff"]');
    await creditLink.waitFor();
    assert.equal(await creditLink.innerText(), "Travis Vengroff");
    await creditLink.click();
    await page.waitForURL(`${baseUrl}/creators/travis-vengroff`);
    await page.locator("#entityTitle").waitFor();
    const individualProfile = await page.evaluate(() => ({
      title: document.getElementById("entityTitle")?.textContent?.trim() || "",
      reviewed: document.querySelector(".entity-detail-reviewed")?.textContent?.trim() || "",
      officialSiteLinks: document.querySelectorAll('.entity-detail-hero a[rel="external"]').length,
      shows: document.querySelectorAll("#entityShowGrid .podcast-card-shell").length,
    }));
    assert.equal(individualProfile.title, "Travis Vengroff");
    assert.match(individualProfile.reviewed, /Sep 5, 2026/);
    assert.equal(individualProfile.officialSiteLinks, 0);
    assert.ok(individualProfile.shows > 0);

    await page.goto(`${baseUrl}/creators/fool-and-scholar-productions`, { waitUntil: "networkidle" });
    const organizationProfile = await page.evaluate(() => ({
      title: document.getElementById("entityTitle")?.textContent?.trim() || "",
      correctionHref: document.querySelector('.entity-detail-correction a[href^="/submit?"]')?.getAttribute("href") || "",
      correctionEntityId: new URL(document.querySelector('.entity-detail-correction a[href^="/submit?"]')?.href || window.location.href).searchParams.get("entityId") || "",
      correctionEntityName: new URL(document.querySelector('.entity-detail-correction a[href^="/submit?"]')?.href || window.location.href).searchParams.get("entityName") || "",
      sourceTrailCount: document.querySelectorAll(".entity-detail-source-trail li").length,
      relatedShow: Array.from(document.querySelectorAll("#entityShowGrid a"))
        .some((link) => link.textContent.includes("The White Vault")),
    }));
    assert.equal(organizationProfile.title, "Fool & Scholar Productions");
    assert.equal(organizationProfile.correctionEntityId, "fool-and-scholar-productions");
    assert.equal(organizationProfile.correctionEntityName, "Fool & Scholar Productions");
    assert.ok(organizationProfile.sourceTrailCount > 0);
    assert.equal(organizationProfile.relatedShow, true);
  } finally {
    await page.close();
  }
});

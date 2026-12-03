const test = require("node:test");
const assert = require("node:assert/strict");
const { getSmokeContext, setupSmoke, teardownSmoke } = require("./helpers/browser-smoke");

let browser;
let baseUrl;
let showFixtures;
let collectionFixtures;
let firstCollectionId;
let firstSimilarityCollectionId;

function getCollectionAggregateValue(collection, catalogById, selector) {
  const values = (collection.showIds || [])
    .map((showId) => catalogById.get(showId))
    .filter(Boolean)
    .map((show) => selector(show))
    .filter((value) => Number.isFinite(value));

  if (values.length === 0) {
    return Number.NEGATIVE_INFINITY;
  }

  return values.reduce((total, value) => total + value, 0) / values.length;
}

function getExpectedCollectionOrder(sortMode, collections, shows) {
  const catalogById = new Map(shows.map((show) => [show.id, show]));
  return [...collections]
    .sort((left, right) => {
      if (sortMode === "newest") {
        return String(right.updatedAt || "").localeCompare(String(left.updatedAt || "")) || left.order - right.order;
      }
      if (sortMode === "rating") {
        return (
          getCollectionAggregateValue(right, catalogById, (show) => show.finalRating) -
            getCollectionAggregateValue(left, catalogById, (show) => show.finalRating) ||
          left.order - right.order ||
          left.title.localeCompare(right.title)
        );
      }
      if (sortMode === "popularity") {
        return (
          getCollectionAggregateValue(right, catalogById, (show) => show.popularity?.score) -
            getCollectionAggregateValue(left, catalogById, (show) => show.popularity?.score) ||
          left.order - right.order ||
          left.title.localeCompare(right.title)
        );
      }

      return left.order - right.order || left.title.localeCompare(right.title);
    })
    .map((collection) => collection.id);
}

async function ensureFilterMenuOpen(page) {
  const isOpen = await page.evaluate(() => {
    const dropdown = document.getElementById("filterDropdown");
    return Boolean(dropdown && !dropdown.hidden && dropdown.dataset.state === "open");
  });

  if (isOpen) {
    return;
  }

  await page.locator("#filterToggle").click();
  await page.waitForFunction(() => {
    const dropdown = document.getElementById("filterDropdown");
    return Boolean(dropdown && !dropdown.hidden && dropdown.dataset.state === "open");
  });
}

async function openFilterBucket(page, bucketId) {
  await ensureFilterMenuOpen(page);
  await page.locator(`#filterDropdown [data-filter-bucket-id="${bucketId}"]`).click();
  await page.waitForFunction(
    (currentBucketId) => {
      const detail = document.querySelector("#filterDropdown .filter-menu-detail");
      return Boolean(detail && detail.dataset.filterBucket === currentBucketId);
    },
    bucketId,
  );
}

function assertUrlSearchParams(url, expected) {
  const parsed = new URL(url, "https://echo-archives.test");
  Object.entries(expected).forEach(([name, value]) => {
    assert.equal(parsed.searchParams.get(name), value, `Expected URL parameter ${name}=${value} in ${parsed.href}`);
  });
}

test.before(async () => {
  await setupSmoke();
  ({ browser, baseUrl, showFixtures, collectionFixtures, firstCollectionId } = getSmokeContext());
  firstSimilarityCollectionId = collectionFixtures.find((collection) => collection.kind === "similarity")?.id || "";
});

test.after(async () => {
  await teardownSmoke();
});

test("home browse keeps shareable state, restores scroll, highlights typo-tolerant matches, and falls back broken images", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1600 } });

  try {
    await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.body.dataset.homeReady === "true");
    await page.waitForFunction(() => document.querySelectorAll("#podcast-grid .podcast-card-shell").length > 0);

    const homeSurfaceState = await page.evaluate(() => ({
      creatorSpotlightExists: Boolean(document.getElementById("homeCreatorSpotlight")),
      recentlyAddedHidden: document.getElementById("recentlyAdded")?.hidden ?? false,
      recentlyAddedCardCount: document.querySelectorAll("#recentlyAddedGrid .podcast-card-shell").length,
      skeletonCount: document.querySelectorAll("#podcast-grid .archive-skeleton-card").length,
    }));
    assert.equal(homeSurfaceState.creatorSpotlightExists, false);
    assert.equal(homeSurfaceState.recentlyAddedHidden, false);
    assert.ok(homeSurfaceState.recentlyAddedCardCount > 0);
    assert.equal(homeSurfaceState.skeletonCount, 0);

    await page.waitForFunction(
      () =>
        document.getElementById("filterToggle")?.disabled === false &&
        Array.from(document.querySelectorAll("#podcast-grid img")).some(
          (image) =>
            image instanceof HTMLImageElement &&
            image.dataset.imageFallbackBound === "true" &&
            !image.src.includes("/images/Circle2-Logo-S.png"),
        ),
    );
    const fallbackState = await page.evaluate(() => {
      const image = Array.from(document.querySelectorAll("#podcast-grid img")).find(
        (candidate) =>
          candidate instanceof HTMLImageElement &&
          candidate.dataset.imageFallbackBound === "true" &&
          !candidate.src.includes("/images/Circle2-Logo-S.png"),
      );
      if (!(image instanceof HTMLImageElement)) {
        return null;
      }

      image.removeAttribute("srcset");
      image.src = "/images/missing-cover.png";
      image.dispatchEvent(new Event("error"));
      return {
        applied: image.dataset.imageFallbackApplied === "true",
        attributeSrc: image.getAttribute("src") || "",
        currentSrc: image.currentSrc,
      };
    });
    assert.equal(fallbackState?.applied, true);
    assert.equal(fallbackState?.attributeSrc, "/images/Circle2-Logo-S.png");

    await page.locator("#search").fill("derelct");
    await page.waitForFunction(
      () =>
        (document.querySelector("#resultsSummary")?.textContent || "").includes('results for "derelct"') &&
        document.querySelector('#podcast-grid [data-library-show-id="derelict"] [data-card-title]')?.textContent?.includes("Derelict") &&
        document.querySelector("#browseSort")?.value === "search-relevance",
    );

    await openFilterBucket(page, "storyType");
    await page.locator('.filter-option[data-filter-group="genres"][data-filter-value="sci-fi"]').click();
    await page.waitForFunction(() => document.getElementById("filterCount")?.textContent?.trim() === "1");
    await page.locator("#browseSort").selectOption("recently-updated");
    await page.waitForFunction(
      () =>
        document.querySelector("#browseSort")?.value === "recently-updated" &&
        document.querySelector('#podcast-grid [data-library-show-id="derelict"] [data-card-title] mark'),
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("filterDropdown")?.hidden === true);

    const stateBeforeNavigate = await page.evaluate(() => {
      const maxScrollTop = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const scrollTarget = Math.min(960, maxScrollTop);
      window.scrollTo({ top: scrollTarget, behavior: "auto" });
      return {
        url: window.location.href,
        scrollTarget,
      };
    });
    await page.waitForFunction((scrollTarget) => window.scrollY >= Math.max(0, scrollTarget - 8), stateBeforeNavigate.scrollTarget);

    await page.locator('#podcast-grid [data-library-show-id="derelict"] a[href="/shows/derelict"]').click();
    await page.waitForURL(/\/shows\/[^/?#]+$/);
    await page.goBack({ waitUntil: "networkidle" });

    await page.waitForFunction(
      (scrollTarget) =>
        (document.getElementById("search")?.value || "") === "derelct" &&
        document.getElementById("filterCount")?.textContent?.trim() === "1" &&
        document.querySelector("#browseSort")?.value === "recently-updated" &&
        document.querySelector('#podcast-grid [data-library-show-id="derelict"] [data-card-title] mark') &&
        window.scrollY >= Math.max(0, scrollTarget - 8),
      stateBeforeNavigate.scrollTarget,
      { timeout: 10_000 },
    );

    const restoredState = await page.evaluate(() => ({
      url: window.location.href,
      scrollY: window.scrollY,
      title: document.querySelector('#podcast-grid [data-library-show-id="derelict"] [data-card-title]')?.textContent?.trim() || "",
      hasHighlight: Boolean(document.querySelector('#podcast-grid [data-library-show-id="derelict"] [data-card-title] mark')),
    }));

    assert.match(restoredState.url, /q=derelct/);
    assert.match(restoredState.url, /genre=sci-fi/);
    assert.match(restoredState.url, /sort=recently-updated/);
    assert.equal(restoredState.url, stateBeforeNavigate.url);
    assert.ok(restoredState.scrollY >= Math.max(0, stateBeforeNavigate.scrollTarget - 8));
    assert.equal(restoredState.title, "Derelict");
    assert.equal(restoredState.hasHighlight, true);
  } finally {
    await page.close();
  }
});

test("browse empty states match their results on desktop and mobile", async () => {
  const viewports = [
    { label: "desktop", width: 1440, height: 1200 },
    { label: "mobile", width: 390, height: 844 },
  ];

  for (const viewport of viewports) {
    const page = await browser.newPage({ viewport });

    try {
      await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => document.querySelectorAll("#podcast-grid .podcast-card-shell").length > 0);

      const initialState = await page.evaluate(() => {
        const noResults = document.getElementById("noResultsMsg");
        return {
          resultCount: document.querySelectorAll("#podcast-grid .podcast-card-shell").length,
          noResultsExists: Boolean(noResults),
          noResultsMountChildCount: document.getElementById("noResultsMount")?.childElementCount ?? -1,
        };
      });
      assert.ok(initialState.resultCount > 0, `${viewport.label}: initial browse should contain shows`);
      assert.equal(initialState.noResultsExists, false, `${viewport.label}: initial no-results state should not be mounted`);
      assert.equal(initialState.noResultsMountChildCount, 0, `${viewport.label}: inactive no-results mount should be empty`);

      await page.locator("#search").fill("space station");
      await page.waitForFunction(
        () =>
          (document.getElementById("resultsSummary")?.textContent || "").includes('results for "space station"') &&
          document.querySelectorAll("#podcast-grid .podcast-card-shell").length > 0,
      );
      await page.locator("#noResultsMsg").waitFor({ state: "hidden" });

      const matchingState = await page.evaluate(() => {
        const noResults = document.getElementById("noResultsMsg");
        return {
          resultCount: document.querySelectorAll("#podcast-grid .podcast-card-shell").length,
          noResultsExists: Boolean(noResults),
          noResultsMountChildCount: document.getElementById("noResultsMount")?.childElementCount ?? -1,
        };
      });
      assert.ok(matchingState.resultCount > 0, `${viewport.label}: "space station" should return shows`);
      assert.equal(matchingState.noResultsExists, false, `${viewport.label}: matching search should unmount no-results state`);
      assert.equal(matchingState.noResultsMountChildCount, 0, `${viewport.label}: matching search should leave an empty mount`);

      await page.locator("#search").fill("no-such-echo-archive-show-9f65d2");
      await page.waitForFunction(
        () =>
          (document.getElementById("resultsSummary")?.textContent || "").startsWith("0 results") &&
          document.querySelectorAll("#podcast-grid .podcast-card-shell").length === 0,
      );
      await page.locator("#noResultsMsg").waitFor({ state: "visible" });

      const emptyState = await page.evaluate(() => {
        const noResults = document.getElementById("noResultsMsg");
        return {
          hidden: noResults?.hidden ?? true,
          display: noResults ? window.getComputedStyle(noResults).display : "",
          height: noResults?.getBoundingClientRect().height || 0,
        };
      });
      assert.equal(emptyState.hidden, false, `${viewport.label}: empty search should expose no-results state`);
      assert.equal(emptyState.display, "grid", `${viewport.label}: empty search should render no-results state`);
      assert.ok(emptyState.height > 0, `${viewport.label}: empty search should give no-results state a visible height`);

      await page.locator("#clearResultsState").click();
      await page.waitForFunction(
        () =>
          (document.getElementById("search")?.value || "") === "" &&
          document.querySelectorAll("#podcast-grid .podcast-card-shell").length > 0,
      );
      await page.locator("#noResultsMsg").waitFor({ state: "hidden" });

      const clearedState = await page.evaluate(() => {
        const noResults = document.getElementById("noResultsMsg");
        return {
          resultCount: document.querySelectorAll("#podcast-grid .podcast-card-shell").length,
          noResultsExists: Boolean(noResults),
          noResultsMountChildCount: document.getElementById("noResultsMount")?.childElementCount ?? -1,
        };
      });
      assert.ok(clearedState.resultCount > 0, `${viewport.label}: clearing should restore shows`);
      assert.equal(clearedState.noResultsExists, false, `${viewport.label}: clearing should unmount no-results state`);
      assert.equal(clearedState.noResultsMountChildCount, 0, `${viewport.label}: clearing should leave an empty mount`);

      await page.goto(`${baseUrl}/collections`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => document.querySelectorAll("#collectionsDirectory .collections-directory-card").length > 0);
      await page.locator("#collectionsSearch").fill("no-such-collection-9f65d2");
      await page.waitForFunction(
        () =>
          document.querySelectorAll("#collectionsDirectory .collections-directory-card").length === 0 &&
          (document.getElementById("collectionsDirectorySummary")?.textContent || "").startsWith("0 collections"),
      );
      await page.locator("#collectionsEmptyState").waitFor({ state: "visible" });

      const collectionEmptyState = await page.evaluate(() => {
        const emptyState = document.getElementById("collectionsEmptyState");
        return {
          hidden: emptyState?.hidden ?? true,
          display: emptyState ? window.getComputedStyle(emptyState).display : "",
          height: emptyState?.getBoundingClientRect().height || 0,
        };
      });
      assert.equal(collectionEmptyState.hidden, false, `${viewport.label}: empty collection search should expose its empty state`);
      assert.equal(collectionEmptyState.display, "grid", `${viewport.label}: collection empty state should render`);
      assert.ok(collectionEmptyState.height > 0, `${viewport.label}: collection empty state should have a visible height`);

      await page.locator("#collectionsClearSearch").click();
      await page.waitForFunction(() => document.querySelectorAll("#collectionsDirectory .collections-directory-card").length > 0);
      await page.locator("#collectionsEmptyState").waitFor({ state: "hidden" });
      const clearedCollectionState = await page.evaluate(() => {
        const emptyState = document.getElementById("collectionsEmptyState");
        return {
          hidden: emptyState?.hidden ?? false,
          display: emptyState ? window.getComputedStyle(emptyState).display : "",
          height: emptyState?.getBoundingClientRect().height || 0,
        };
      });
      assert.equal(clearedCollectionState.hidden, true, `${viewport.label}: clearing collection search should hide its empty state`);
      assert.equal(clearedCollectionState.display, "none", `${viewport.label}: cleared collection empty state should not render`);
      assert.equal(clearedCollectionState.height, 0, `${viewport.label}: cleared collection empty state should not occupy space`);
    } finally {
      await page.close();
    }
  }
});

test("collections page supports newest, rating, and popularity sorting", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });
  const expectedNewestOrder = getExpectedCollectionOrder("newest", collectionFixtures, showFixtures).slice(0, 6);
  const expectedRatingOrder = getExpectedCollectionOrder("rating", collectionFixtures, showFixtures).slice(0, 6);
  const expectedPopularityOrder = getExpectedCollectionOrder("popularity", collectionFixtures, showFixtures).slice(0, 6);

  try {
    await page.goto(`${baseUrl}/collections`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelectorAll("#collectionsDirectory .collections-directory-card").length > 0);
    const initialSkeletonCount = await page.evaluate(() => document.querySelectorAll("#collectionsDirectory .archive-skeleton-card").length);
    assert.equal(initialSkeletonCount, 0);

    await page.locator("#collectionsSort").selectOption("newest");
    await page.waitForFunction(() => new URL(window.location.href).searchParams.get("sort") === "newest");
    const newestOrder = await page.evaluate(() =>
      Array.from(document.querySelectorAll("#collectionsDirectory .collections-directory-card")).map((node) => node.dataset.collectionId || "").slice(0, 6),
    );
    assert.deepEqual(newestOrder, expectedNewestOrder);

    await page.locator("#collectionsSort").selectOption("rating");
    await page.waitForFunction(() => new URL(window.location.href).searchParams.get("sort") === "rating");
    const ratingOrder = await page.evaluate(() =>
      Array.from(document.querySelectorAll("#collectionsDirectory .collections-directory-card")).map((node) => node.dataset.collectionId || "").slice(0, 6),
    );
    assert.deepEqual(ratingOrder, expectedRatingOrder);

    await page.locator("#collectionsSort").selectOption("popularity");
    await page.waitForFunction(() => new URL(window.location.href).searchParams.get("sort") === "popularity");
    const popularityOrder = await page.evaluate(() =>
      Array.from(document.querySelectorAll("#collectionsDirectory .collections-directory-card")).map((node) => node.dataset.collectionId || "").slice(0, 6),
    );
    assert.deepEqual(popularityOrder, expectedPopularityOrder);
  } finally {
    await page.close();
  }
});

test("collections page reveals similarity routes five at a time and keeps the anchor show attached", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });
  const similarityCollections = collectionFixtures.filter((collection) => collection.kind === "similarity");
  const expectedOrder = getExpectedCollectionOrder("editorial", similarityCollections, showFixtures);
  const collectionPageSize = 5;
  const initialVisibleCount = Math.min(collectionPageSize, expectedOrder.length);
  const expandedVisibleCount = Math.min(collectionPageSize * 2, expectedOrder.length);
  const fullyExpandedVisibleCount = expectedOrder.length;

  try {
    await page.goto(`${baseUrl}/collections`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelectorAll("#collectionsSimilarityGrid .collections-feature-card").length > 0);

    const initialState = await page.evaluate(() => ({
      ids: Array.from(document.querySelectorAll("#collectionsSimilarityGrid .collections-feature-card")).map(
        (node) => node.dataset.collectionId || "",
      ),
      anchors: Array.from(document.querySelectorAll("#collectionsSimilarityGrid .collections-feature-card")).map(
        (node) => node.dataset.anchorShowId || "",
      ),
      hasMoreButton: !document.getElementById("collectionsSimilarityMore")?.hidden,
    }));

    assert.deepEqual(initialState.ids, expectedOrder.slice(0, initialVisibleCount));
    assert.deepEqual(
      initialState.anchors,
      expectedOrder.slice(0, initialVisibleCount).map(
        (collectionId) => similarityCollections.find((collection) => collection.id === collectionId)?.anchorShowId || "",
      ),
    );
    assert.equal(initialState.hasMoreButton, expectedOrder.length > initialVisibleCount);

    if (expectedOrder.length > initialVisibleCount) {
      await page.locator("#collectionsSimilarityMore").click();
      await page.waitForFunction(
        (count) => document.querySelectorAll("#collectionsSimilarityGrid .collections-feature-card").length === count,
        expandedVisibleCount,
      );
    }

    const expandedState = await page.evaluate(() => ({
      ids: Array.from(document.querySelectorAll("#collectionsSimilarityGrid .collections-feature-card")).map(
        (node) => node.dataset.collectionId || "",
      ),
      buttonLabel: document.getElementById("collectionsSimilarityMore")?.textContent?.trim() || "",
      hasMoreButton: !document.getElementById("collectionsSimilarityMore")?.hidden,
    }));

    assert.deepEqual(expandedState.ids, expectedOrder.slice(0, expandedVisibleCount));
    assert.equal(expandedState.hasMoreButton, expectedOrder.length > expandedVisibleCount);
    let visibleCount = expandedVisibleCount;
    while (visibleCount < fullyExpandedVisibleCount) {
      const nextRevealCount = Math.min(collectionPageSize, fullyExpandedVisibleCount - visibleCount);
      const buttonLabel = await page.locator("#collectionsSimilarityMore").textContent();
      assert.equal(buttonLabel?.trim(), `Show ${nextRevealCount} more collections`);
      await page.locator("#collectionsSimilarityMore").click();
      visibleCount = Math.min(visibleCount + collectionPageSize, fullyExpandedVisibleCount);
      await page.waitForFunction(
        (count) => document.querySelectorAll("#collectionsSimilarityGrid .collections-feature-card").length === count,
        visibleCount,
      );
    }

    const finalState = await page.evaluate(() => ({
      ids: Array.from(document.querySelectorAll("#collectionsSimilarityGrid .collections-feature-card")).map(
        (node) => node.dataset.collectionId || "",
      ),
      hasMoreButton: !document.getElementById("collectionsSimilarityMore")?.hidden,
    }));

    assert.deepEqual(finalState.ids, expectedOrder.slice(0, fullyExpandedVisibleCount));
    assert.equal(finalState.hasMoreButton, false);
  } finally {
    await page.close();
  }
});

test("collections page exposes every live intent tag and limits mood filtering to featured and directory sections", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });
  const expectedIntentTags = [...new Set(collectionFixtures.flatMap((collection) => collection.intentTags || []))].sort();
  const expectedFinishedOrder = getExpectedCollectionOrder(
    "editorial",
    collectionFixtures.filter((collection) => (collection.intentTags || []).includes("finished")),
    showFixtures,
  );

  try {
    await page.goto(`${baseUrl}/collections`, { waitUntil: "networkidle" });
    await page.waitForFunction(
      () =>
        document.querySelectorAll("#collectionsMoodChips .collections-mood-chip").length > 0 &&
        document.querySelectorAll("#collectionsStickyMoodChips .collections-mood-chip").length > 0 &&
        document.querySelectorAll("#collectionsSimilarityGrid .collections-feature-card").length > 0,
    );

    const initialState = await page.evaluate(() => ({
      heroIntentIds: Array.from(document.querySelectorAll("#collectionsMoodChips .collections-mood-chip"))
        .map((node) => node.getAttribute("data-intent") || "")
        .sort(),
      stickyIntentIds: Array.from(document.querySelectorAll("#collectionsStickyMoodChips .collections-mood-chip"))
        .map((node) => node.getAttribute("data-intent") || "")
        .sort(),
      similarityIds: Array.from(document.querySelectorAll("#collectionsSimilarityGrid .collections-feature-card")).map(
        (node) => node.dataset.collectionId || "",
      ),
    }));

    assert.deepEqual(initialState.heroIntentIds, expectedIntentTags);
    assert.deepEqual(initialState.stickyIntentIds, expectedIntentTags);

    await page.locator('#collectionsMoodChips .collections-mood-chip[data-intent="finished"]').click();
    await page.waitForFunction(
      (expectedCount) =>
        new URL(window.location.href).searchParams.get("intent") === "finished" &&
        document.querySelector('#collectionsMoodChips .collections-mood-chip[aria-pressed="true"]')?.getAttribute("data-intent") === "finished" &&
        document.querySelectorAll("#collectionsDirectory .collections-directory-card").length === expectedCount,
      expectedFinishedOrder.length,
    );

    const filteredState = await page.evaluate(() => ({
      heroActiveIntent:
        document.querySelector('#collectionsMoodChips .collections-mood-chip[aria-pressed="true"]')?.getAttribute("data-intent") || "",
      stickyActiveIntent:
        document.querySelector('#collectionsStickyMoodChips .collections-mood-chip[aria-pressed="true"]')?.getAttribute("data-intent") || "",
      featuredIds: Array.from(document.querySelectorAll("#collectionsFeaturedGrid .collections-feature-card")).map(
        (node) => node.dataset.collectionId || "",
      ),
      directoryIds: Array.from(document.querySelectorAll("#collectionsDirectory .collections-directory-card")).map(
        (node) => node.dataset.collectionId || "",
      ),
      similarityIds: Array.from(document.querySelectorAll("#collectionsSimilarityGrid .collections-feature-card")).map(
        (node) => node.dataset.collectionId || "",
      ),
    }));

    assert.equal(filteredState.heroActiveIntent, "finished");
    assert.equal(filteredState.stickyActiveIntent, "finished");
    assert.deepEqual(filteredState.featuredIds, expectedFinishedOrder.slice(0, 5));
    assert.deepEqual(filteredState.directoryIds, expectedFinishedOrder);
    assert.deepEqual(filteredState.similarityIds, initialState.similarityIds);
  } finally {
    await page.close();
  }
});

test("show and collection pages expose honest empty states and working copy-link actions", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });

  try {
    await page.goto(`${baseUrl}/shows/solar`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => Boolean(document.querySelector(".detail-first-review-card")));
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (value) => {
            window.__copiedValue = value;
          },
        },
      });
    });
    await page.locator("[data-copy-link]").click();
    await page.waitForFunction(() => document.querySelector("[data-copy-link-status]")?.textContent?.includes("copied"));

    const showState = await page.evaluate(() => ({
      copiedValue: window.__copiedValue || "",
      emptyCopy: document.querySelector(".detail-first-review-card")?.textContent || "",
      reviewHref: document.querySelector('.detail-first-review-card a[href*="submissionType=listener-review"]')?.getAttribute("href") || "",
      hasReviewSection: Boolean(document.querySelector(".detail-review-section")),
    }));
    assert.equal(showState.copiedValue, `${baseUrl}/shows/solar`);
    assert.match(showState.emptyCopy, /Add your take to help listeners find their next show/i);
    assert.match(showState.emptyCopy, /Be the first to review/i);
    assert.equal(showState.reviewHref, "/submit?submissionType=listener-review&showId=solar");
    assert.equal(showState.hasReviewSection, false);

    await page.goto(`${baseUrl}/collections/${encodeURIComponent(firstCollectionId)}`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => Boolean(document.getElementById("collectionCopyLink")));
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: undefined,
      });
      Object.defineProperty(document, "execCommand", {
        configurable: true,
        value: (command) => {
          window.__legacyCommand = command;
          return true;
        },
      });
    });
    await page.locator("#collectionCopyLink").click();
    await page.waitForFunction(() => document.querySelector("[data-copy-link-status]")?.textContent?.includes("copied"));

    const collectionState = await page.evaluate(() => ({
      legacyCommand: window.__legacyCommand || "",
      status: document.querySelector("[data-copy-link-status]")?.textContent?.trim() || "",
      metaLine: document.getElementById("collectionOverviewMetaLine")?.textContent?.trim() || "",
      detachedReasons: document.querySelectorAll(".collection-card-reason").length,
      inlineNoteCount: document.querySelectorAll(".collection-show-card-note").length,
      relatedCollectionIds: Array.from(document.querySelectorAll("#collectionRelatedGrid .collections-directory-card")).map(
        (node) => node.getAttribute("data-collection-id") || "",
      ),
      currentCollectionId: window.location.pathname.split("/").filter(Boolean).at(-1) || "",
    }));

    assert.equal(collectionState.legacyCommand, "copy");
    assert.match(collectionState.status, /Link copied/i);
    assert.match(collectionState.metaLine, /\d+\s+shows?/i);
    assert.match(collectionState.metaLine, /\bCollection\b/i);
    assert.equal(collectionState.detachedReasons, 0);
    assert.ok(collectionState.inlineNoteCount > 0);
    assert.ok(collectionState.relatedCollectionIds.length > 0);
    assert.ok(collectionState.relatedCollectionIds.every((id) => id && id !== collectionState.currentCollectionId));
  } finally {
    await page.close();
  }
});

test("collection detail exposes intent-filter routes", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });

  try {
    await page.goto(`${baseUrl}/collections/serious-sci-fi`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelectorAll("#collectionShowGrid .podcast-card").length > 0);
    const state = await page.evaluate(() => ({
      intentHref: document.querySelector("#collectionHeroTags .collection-intent-tag-link")?.getAttribute("href") || "",
      nestedIntentLinks: document.querySelectorAll(".collections-directory-card .collection-intent-tag-link").length,
    }));

    assert.match(state.intentHref, /^\/collections\?intent=/);
    assert.match(state.intentHref, /#collectionsDirectorySection$/);
    assert.equal(state.nestedIntentLinks, 0);
  } finally {
    await page.close();
  }
});

test("similarity collection pages render anchor context in the overview panel", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });
  const similarityCollection = collectionFixtures.find((collection) => collection.id === firstSimilarityCollectionId);
  const anchorShow = showFixtures.find((show) => show.id === similarityCollection?.anchorShowId);

  try {
    await page.goto(`${baseUrl}/collections/${encodeURIComponent(firstSimilarityCollectionId)}`, { waitUntil: "networkidle" });
    await page.waitForFunction(
      () =>
        document.getElementById("collectionTitle")?.textContent?.trim() !== "Collection" &&
        document.querySelector("#collectionOverviewMetaLine .collection-detail-anchor-link") &&
        document.querySelector("#collectionHeroArt .collection-cover-frame[data-cover-index=\"1\"] img"),
      undefined,
      { timeout: 5_000 },
    );

    const state = await page.evaluate(() => ({
      anchorLabel: document.querySelector("#collectionOverviewMetaLine .collection-detail-anchor-link")?.textContent?.trim() || "",
      anchorHref: document.querySelector("#collectionOverviewMetaLine .collection-detail-anchor-link")?.getAttribute("href") || "",
      metaLine: document.getElementById("collectionOverviewMetaLine")?.textContent?.trim() || "",
      overviewSignals: Array.from(document.querySelectorAll("#collectionOverviewChips .collection-detail-signal-chip")).map(
        (node) => node.textContent?.trim() || "",
      ),
      heroLeadSrc: document
        .querySelector("#collectionHeroArt .collection-cover-frame[data-cover-index=\"1\"] img")
        ?.getAttribute("src") || "",
      relatedAnchors: Array.from(document.querySelectorAll("#collectionRelatedGrid .collections-directory-card")).map((node) => ({
        collectionId: node.getAttribute("data-collection-id") || "",
        anchorShowId: node.getAttribute("data-anchor-show-id") || "",
      })),
    }));

    assert.ok(state.anchorLabel.length > 0);
    assert.match(state.anchorHref, /^\/shows\//);
    assert.match(state.metaLine, /Similar shows/i);
    assert.ok(state.overviewSignals.length > 0);
    assert.ok(anchorShow?.cover);
    const expectedHeroSources = (anchorShow.coverVariants || []).map((variant) => variant.src);
    expectedHeroSources.push(anchorShow.cover);
    assert.ok(expectedHeroSources.some((source) => state.heroLeadSrc.endsWith(source)));
    assert.ok(state.relatedAnchors.length > 0);
    state.relatedAnchors.forEach(({ collectionId, anchorShowId }) => {
      const relatedCollection = collectionFixtures.find((collection) => collection.id === collectionId);
      if (relatedCollection?.kind === "similarity") {
        assert.equal(anchorShowId, relatedCollection.anchorShowId);
      } else {
        assert.equal(anchorShowId, "");
      }
    });
  } finally {
    await page.close();
  }
});

test("home discovery history restores combined states, empty results, and forward navigation", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1200 }, reducedMotion: "reduce" });

  const readHomeState = () => page.evaluate(() => {
    const params = new URLSearchParams(window.location.search);
    const activeFilters = Array.from(document.querySelectorAll('.filter-option[aria-pressed="true"]'))
      .map((button) => `${button.dataset.filterGroup || ""}:${button.dataset.filterValue || ""}`)
      .filter(Boolean);
    const resultIds = Array.from(document.querySelectorAll('#podcast-grid > [data-library-show-card="true"][data-library-show-id]'))
      .filter((shell) => !shell.classList.contains("is-grid-exiting"))
      .map((shell) => shell.dataset.libraryShowId || "");
    return {
      url: `${window.location.pathname}${window.location.search}${window.location.hash}`,
      query: document.getElementById("search")?.value || "",
      filterCount: document.getElementById("filterCount")?.textContent?.trim() || "0",
      activeFilters: [...new Set(activeFilters)].sort(),
      sort: document.querySelector("#browseSort")?.value || "",
      sortLabel: document.querySelector("#browseSort option:checked")?.textContent?.trim() || "",
      explicitSort: params.has("sort"),
      collectionId: params.get("collection") || "",
      resultIds,
      resultCards: resultIds.length,
      summary: document.getElementById("resultsSummary")?.textContent?.trim() || "",
      empty: Boolean(document.getElementById("noResultsMsg")),
    };
  });

  const waitForHomeState = (expected) => page.waitForFunction((expectedState) => {
    const params = new URLSearchParams(window.location.search);
    const activeFilters = Array.from(document.querySelectorAll('.filter-option[aria-pressed="true"]'))
      .map((button) => `${button.dataset.filterGroup || ""}:${button.dataset.filterValue || ""}`)
      .filter(Boolean);
    const resultIds = Array.from(document.querySelectorAll('#podcast-grid > [data-library-show-card="true"][data-library-show-id]'))
      .filter((shell) => !shell.classList.contains("is-grid-exiting"))
      .map((shell) => shell.dataset.libraryShowId || "");
    return `${window.location.pathname}${window.location.search}${window.location.hash}` === expectedState.url &&
      (document.getElementById("search")?.value || "") === expectedState.query &&
      (document.getElementById("filterCount")?.textContent?.trim() || "0") === expectedState.filterCount &&
      JSON.stringify([...new Set(activeFilters)].sort()) === JSON.stringify(expectedState.activeFilters) &&
      (document.querySelector("#browseSort")?.value || "") === expectedState.sort &&
      (document.querySelector("#browseSort option:checked")?.textContent?.trim() || "") === expectedState.sortLabel &&
      params.has("sort") === expectedState.explicitSort &&
      (params.get("collection") || "") === expectedState.collectionId &&
      JSON.stringify(resultIds) === JSON.stringify(expectedState.resultIds) &&
      Boolean(document.getElementById("noResultsMsg")) === expectedState.empty &&
      (document.getElementById("resultsSummary")?.textContent?.trim() || "") === expectedState.summary;
  }, expected);

  try {
    await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.body.dataset.homeReady === "true");
    await page.waitForFunction(() => document.querySelectorAll("#podcast-grid .podcast-card-shell").length > 0);
    const initialHistoryLength = await page.evaluate(() => history.length);
    const initialState = await readHomeState();
    assert.equal(initialState.sort, "popular");
    assert.equal(initialState.sortLabel, "Popular");
    assert.equal(initialState.explicitSort, false);

    await page.locator("#search").fill("space");
    await page.waitForFunction(() => (document.getElementById("resultsSummary")?.textContent || "").includes('results for "space"'));
    await page.waitForFunction(
      (expectedLength) => history.length === expectedLength && new URLSearchParams(window.location.search).get("q") === "space",
      initialHistoryLength + 1,
    );
    const searchState = await readHomeState();
    assertUrlSearchParams(searchState.url, { q: "space" });
    assert.equal(searchState.sort, "search-relevance");
    assert.equal(searchState.sortLabel, "Search relevance");
    assert.equal(searchState.explicitSort, false);

    await openFilterBucket(page, "storyType");
    await page.locator('.filter-option[data-filter-group="genres"][data-filter-value="sci-fi"]').click();
    await page.waitForFunction(() =>
      document.getElementById("filterCount")?.textContent?.trim() === "1" &&
      new URLSearchParams(window.location.search).get("genre") === "sci-fi" &&
      document.querySelector('.filter-option[data-filter-group="genres"][data-filter-value="sci-fi"]')?.getAttribute("aria-pressed") === "true",
    );
    const filteredState = await readHomeState();
    assert.equal(filteredState.sort, "search-relevance");
    assert.deepEqual(filteredState.activeFilters, ["genres:sci-fi"]);
    await page.locator("#browseSort").selectOption("recently-updated");
    await page.waitForFunction(
      () => document.querySelector("#browseSort")?.value === "recently-updated" &&
        new URLSearchParams(window.location.search).get("sort") === "recently-updated" &&
        (document.getElementById("resultsSummary")?.textContent || "").includes("Recently updated"),
    );
    const combinedState = await readHomeState();
    assertUrlSearchParams(combinedState.url, {
      q: "space",
      genre: "sci-fi",
      sort: "recently-updated",
    });

    await page.locator("#search").fill("no-such-echo-history-state");
    await page.waitForFunction(() =>
      Boolean(document.getElementById("noResultsMsg")) &&
      new URLSearchParams(window.location.search).get("q") === "no-such-echo-history-state" &&
      new URLSearchParams(window.location.search).get("genre") === "sci-fi" &&
      new URLSearchParams(window.location.search).get("sort") === "recently-updated",
    );
    await page.waitForFunction((expectedLength) => history.length === expectedLength, initialHistoryLength + 4);
    const emptyState = await readHomeState();
    assert.equal(emptyState.empty, true);
    assert.deepEqual(emptyState.activeFilters, ["genres:sci-fi"]);
    assert.equal(emptyState.sort, "recently-updated");
    assertUrlSearchParams(emptyState.url, {
      q: "no-such-echo-history-state",
      genre: "sci-fi",
      sort: "recently-updated",
    });

    await page.goBack();
    await waitForHomeState(combinedState);
    const restoredCombined = await readHomeState();
    assert.deepEqual(restoredCombined, combinedState);

    await page.goBack();
    await waitForHomeState(filteredState);
    const restoredFiltered = await readHomeState();
    assert.deepEqual(restoredFiltered, filteredState);

    await page.goBack();
    await waitForHomeState(searchState);
    const restoredSearch = await readHomeState();
    assert.deepEqual(restoredSearch, searchState);

    await page.goBack();
    await waitForHomeState(initialState);
    const restoredInitial = await readHomeState();
    assert.deepEqual(restoredInitial, initialState);

    await page.goForward();
    await waitForHomeState(searchState);
    await page.goForward();
    await waitForHomeState(filteredState);
    const restoredForwardFiltered = await readHomeState();
    assert.deepEqual(restoredForwardFiltered, filteredState);
    await page.goForward();
    await waitForHomeState(combinedState);
    const restoredForward = await readHomeState();
    assert.deepEqual(restoredForward, combinedState);

    await page.goForward();
    await waitForHomeState(emptyState);
    assert.deepEqual(await readHomeState(), emptyState);
    assert.equal(await page.evaluate(() => history.length), initialHistoryLength + 4);
  } finally {
    await page.close();
  }
});

test("home Back cancels a sort that is still loading listener ratings", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  let releaseSortResponse;
  let sortRequestStarted;
  const sortResponseGate = new Promise((resolve) => { releaseSortResponse = resolve; });
  const sortRequestSeen = new Promise((resolve) => { sortRequestStarted = resolve; });
  let delayedSummaryUrl = "";
  let delayedOneRequest = true;

  try {
    await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelectorAll("#podcast-grid .podcast-card-shell").length > 0);
    await page.locator("#search").fill("space");
    await page.locator("#search").press("Enter");
    await page.waitForFunction(() =>
      new URLSearchParams(window.location.search).get("q") === "space" &&
      document.querySelector("#browseSort")?.value === "search-relevance" &&
      (document.getElementById("resultsSummary")?.textContent || "").includes('results for "space"'),
    );
    const committedSearchHistoryLength = await page.evaluate(() => history.length);

    await page.evaluate(async () => {
      const { dataCache } = await import("/shared/app/constants.js");
      await Promise.all(new Set(dataCache.communitySummaryRequests.values()));
      dataCache.communitySummaries.clear();
      dataCache.communitySummaryRequests.clear();
    });
    await page.route("**/api/community/ratings/summary?*", async (route) => {
      if (!delayedOneRequest) return route.continue();
      delayedOneRequest = false;
      delayedSummaryUrl = route.request().url();
      sortRequestStarted();
      await sortResponseGate;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ summaries: {} }),
      });
    });

    await page.locator("#browseSort").selectOption("most-rated");
    await sortRequestSeen;
    const delayedSummaryResponse = page.waitForResponse((response) => response.url() === delayedSummaryUrl);

    await page.goBack();
    await page.waitForFunction(() =>
      window.location.pathname === "/" &&
      !window.location.search &&
      document.getElementById("search")?.value === "" &&
      document.querySelector("#browseSort")?.value === "popular" &&
      !document.getElementById("noResultsMsg"),
    );

    releaseSortResponse();
    await delayedSummaryResponse;
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const restoredState = await page.evaluate(() => ({
      url: `${window.location.pathname}${window.location.search}${window.location.hash}`,
      query: document.getElementById("search")?.value || "",
      sort: document.querySelector("#browseSort")?.value || "",
      summary: document.getElementById("resultsSummary")?.textContent || "",
      historyLength: history.length,
    }));
    assert.equal(restoredState.url, "/");
    assert.equal(restoredState.query, "");
    assert.equal(restoredState.sort, "popular");
    assert.doesNotMatch(restoredState.summary, /Loading listener rating counts/i);
    assert.equal(restoredState.historyLength, committedSearchHistoryLength, "the stale async sort does not append a history entry");
  } finally {
    releaseSortResponse?.();
    await page.close();
  }
});

test("home search typing settles into one history entry instead of one entry per character", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });

  try {
    await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelectorAll("#podcast-grid .podcast-card-shell").length > 0);
    const initialHistoryLength = await page.evaluate(() => history.length);
    await page.locator("#search").pressSequentially("midnight", { delay: 12 });
    await page.waitForFunction((expectedLength) =>
      history.length === expectedLength && new URLSearchParams(window.location.search).get("q") === "midnight",
      initialHistoryLength + 1,
    );
    assert.equal(await page.evaluate(() => history.length), initialHistoryLength + 1, "typing settles into one history entry");
    assert.equal(await page.locator("#search").inputValue(), "midnight");
  } finally {
    await page.close();
  }
});

test("home Discovery 2 integration keeps rich criteria public, strict, and on existing result surfaces", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, reducedMotion: "reduce" });
  const showsById = new Map(showFixtures.map((show) => [show.id, show]));
  const search = async (query, { preserveFocus = false } = {}) => {
    const input = page.locator(preserveFocus ? "#stickySearch" : "#search");
    await input.fill(query);
    if (preserveFocus) await page.keyboard.press("Enter");
    else await input.press("Enter");
    await page.waitForFunction(
      (currentQuery) => (document.getElementById("resultsSummary")?.textContent || "").includes(`results for "${currentQuery}"`),
      query,
    );
  };

  try {
    await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelectorAll("#podcast-grid .podcast-card-shell").length > 0);

    await search("Midnight Burger");
    assert.ok(await page.locator('#podcast-grid .podcast-card-shell[data-podcast-id="midnight-burger"]').count());
    assert.equal(await page.locator("#resultsSummary .discovery-query-feedback").count(), 0);
    assertUrlSearchParams(await page.evaluate(() => window.location.href), { q: "Midnight Burger" });

    await search("finished sci-fi");
    const finished = await page.evaluate(() => ({
      summary: document.getElementById("resultsSummary")?.textContent || "",
      url: window.location.href,
      ids: Array.from(document.querySelectorAll("#podcast-grid .podcast-card-shell")).map((shell) => shell.dataset.podcastId || ""),
    }));
    assert.match(finished.summary, /Sci-fi.*Finished|Finished.*Sci-fi/i);
    assertUrlSearchParams(finished.url, { q: "finished sci-fi", genre: "sci-fi", completionStatus: "finished" });
    assert.ok(finished.ids.length > 0);
    finished.ids.forEach((id) => {
      const show = showsById.get(id);
      assert.ok(show?.genres?.includes("sci-fi"), `${id} should satisfy the typed sci-fi requirement`);
      assert.equal(show?.completionStatus, "finished", `${id} should satisfy the typed finished requirement`);
    });

    const shareableUrl = await page.evaluate(() => window.location.href);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(
      () => document.getElementById("search")?.value === "finished sci-fi" &&
        (document.getElementById("resultsSummary")?.textContent || "").includes('results for "finished sci-fi"'),
    );
    const reloadedState = await page.evaluate(() => ({
      url: window.location.href,
      ids: Array.from(document.querySelectorAll("#podcast-grid .podcast-card-shell")).map((shell) => shell.dataset.podcastId || ""),
    }));
    assert.equal(reloadedState.url, shareableUrl);
    assert.ok(reloadedState.ids.length > 0);
    reloadedState.ids.forEach((id) => {
      const show = showsById.get(id);
      assert.ok(show?.genres?.includes("sci-fi"), `${id} should retain the bookmarked sci-fi requirement`);
      assert.equal(show?.completionStatus, "finished", `${id} should retain the bookmarked finished requirement`);
    });

    await page.evaluate(() => window.scrollTo(0, 720));
    await page.waitForFunction(() => document.getElementById("stickyBrowseBar")?.dataset.visibility === "visible");
    const savedScroll = await page.evaluate(() => window.scrollY);
    await search("sci-fi but not comedy", { preserveFocus: true });
    const excluded = await page.evaluate(() => ({
      summary: document.getElementById("resultsSummary")?.textContent || "",
      url: window.location.href,
      ids: Array.from(document.querySelectorAll("#podcast-grid .podcast-card-shell")).map((shell) => shell.dataset.podcastId || ""),
    }));
    assert.match(excluded.summary, /Not Comedy/i);
    assertUrlSearchParams(excluded.url, { q: "sci-fi but not comedy", genre: "sci-fi", avoidGenre: "comedy" });
    excluded.ids.forEach((id) => {
      const show = showsById.get(id);
      assert.ok(show?.genres?.includes("sci-fi"), `${id} should satisfy the typed sci-fi requirement`);
      assert.ok(!show?.genres?.includes("comedy"), `${id} should satisfy the typed comedy exclusion`);
    });
    const savedPreviousEntryScroll = await page.evaluate((href) => {
      const previousUrl = new URL(href);
      const key = `echo-scroll:${previousUrl.pathname}${previousUrl.search}${previousUrl.hash}`;
      return JSON.parse(window.sessionStorage.getItem(key) || "null")?.y ?? null;
    }, shareableUrl);
    assert.equal(savedPreviousEntryScroll, savedScroll, "committing a rich query should preserve the prior entry's scroll snapshot");

    await page.goBack();
    await page.waitForFunction(
      () => document.getElementById("search")?.value === "finished sci-fi" &&
        (document.getElementById("resultsSummary")?.textContent || "").includes('results for "finished sci-fi"'),
      undefined,
      { timeout: 5_000 },
    );
    try {
      await page.waitForFunction(
        (scrollTarget) => {
          const maxScrollTop = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
          const expectedScroll = Math.min(scrollTarget, maxScrollTop);
          return Math.abs(window.scrollY - expectedScroll) < 8;
        },
        savedScroll,
        { timeout: 5_000 },
      );
    } catch (error) {
      const actualState = await page.evaluate(() => {
        const key = `echo-scroll:${window.location.pathname}${window.location.search}${window.location.hash}`;
        return {
          url: window.location.href,
          query: document.getElementById("search")?.value || "",
          scrollY: window.scrollY,
          maxScrollTop: Math.max(0, document.documentElement.scrollHeight - window.innerHeight),
          savedPosition: window.sessionStorage.getItem(key),
          restoration: window.history.scrollRestoration,
        };
      });
      throw new Error(`${error.message}; saved scroll ${savedScroll}, restored state ${JSON.stringify(actualState)}`);
    }
    const expectedRestoredScroll = await page.evaluate(
      (scrollTarget) => Math.min(scrollTarget, Math.max(0, document.documentElement.scrollHeight - window.innerHeight)),
      savedScroll,
    );
    assert.ok(
      Math.abs((await page.evaluate(() => window.scrollY)) - expectedRestoredScroll) < 8,
      "Back should restore or clamp the saved results scroll position",
    );
    await page.goForward();
    await page.waitForFunction(() => document.getElementById("search")?.value === "sci-fi but not comedy");

    await search("something like The White Vault but sci-fi");
    const similarity = await page.evaluate(() => ({
      summary: document.getElementById("resultsSummary")?.textContent || "",
      url: window.location.href,
      provenance: Array.from(document.querySelectorAll("#podcast-grid .podcast-card")).map((card) => ({
        section: card.dataset.discoveryCandidateSection || "",
        kind: card.dataset.discoveryCandidateProvenance || "",
      })),
    }));
    assert.match(similarity.summary, /archive picks.*more similar shows/i);
    assertUrlSearchParams(similarity.url, { seed: "the-white-vault", genre: "sci-fi" });
    const computedIndex = similarity.provenance.findIndex((entry) => entry.section === "computedSimilarity");
    assert.ok(similarity.provenance.some((entry) => entry.section === "authoredSimilarity" && entry.kind === "authored"));
    assert.ok(computedIndex > 0, "authored similarity should precede computed candidates");
    assert.ok(similarity.provenance.slice(computedIndex).every((entry) => entry.section === "computedSimilarity"));

    await search("shows by the people behind The White Vault");
    assert.ok(await page.locator(".archive-entity-results [data-discovery-entity-id]").count());
    assertUrlSearchParams(await page.evaluate(() => window.location.href), { q: "shows by the people behind The White Vault" });

    await search("around 10 hours");
    const runtime = await page.evaluate(() => ({
      summary: document.getElementById("resultsSummary")?.textContent || "",
      request: performance.getEntriesByType("resource").some((entry) => new URL(entry.name).pathname === "/data/runtime-evidence.json"),
    }));
    assert.match(runtime.summary, /Runtime: (observed|reported|estimated)/i);
    assert.equal(runtime.request, true);

    await search("something like The White Vault but darker");
    assert.match(await page.locator("#resultsSummary").innerText(), /“darker” wasn’t used as a filter/);

    await search("Best for long walks");
    assert.ok(await page.locator('#noResultsMsg a[data-discovery-collection-id="best-for-long-walks"]').count());

    await search("shows I have finished");
    const privateIntent = await page.evaluate(() => ({ url: window.location.href, summary: document.getElementById("resultsSummary")?.textContent || "" }));
    assert.doesNotMatch(privateIntent.url, /shows(?:\+|%20)i(?:\+|%20)have(?:\+|%20)finished/i);
    assert.match(privateIntent.summary, /Private listening history is not used in public search/i);

    for (const privateQuery of ["shows I've finished", "shows I’ve finished"]) {
      await search(privateQuery);
      const contractedPrivateIntent = await page.evaluate(() => ({
        url: window.location.href,
        summary: document.getElementById("resultsSummary")?.textContent || "",
      }));
      const contractedParams = new URL(contractedPrivateIntent.url).searchParams;
      assert.equal(contractedParams.has("q"), false, `${privateQuery} must not be copied into the public URL`);
      assert.match(contractedPrivateIntent.summary, /Private listening history is not used in public search/i);
    }

    await search("horror");
    assert.match(await page.locator("#resultsSummary").innerText(), /can be a genre or title fragment; using genre/i);

    await search("at least 100000 hours");
    assert.match(await page.locator("#noResultsMsg").innerText(), /kept those conditions strict/i);

    const mobilePage = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    try {
      await mobilePage.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
      await mobilePage.locator("#search").fill("finished sci-fi");
      await mobilePage.waitForFunction(() => (document.getElementById("resultsSummary")?.textContent || "").includes('results for "finished sci-fi"'));
      const mobileMetrics = await mobilePage.evaluate(() => ({
        viewport: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        cardWidth: document.querySelector("#podcast-grid .podcast-card-shell")?.getBoundingClientRect().width || 0,
        cardCount: document.querySelectorAll("#podcast-grid .podcast-card-shell").length,
      }));
      assert.ok(mobileMetrics.documentWidth <= mobileMetrics.viewport, "rich search should not create horizontal overflow on mobile");
      assert.ok(mobileMetrics.cardWidth >= 150 && mobileMetrics.cardWidth < 200, "rich results should retain the compact mobile card width");
      assert.ok(mobileMetrics.cardCount > 0);
    } finally {
      await mobilePage.close();
    }
  } finally {
    await page.close();
  }
});

test("collections discovery history restores mood, sort, search, and empty states", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1200 }, reducedMotion: "reduce" });

  try {
    await page.goto(`${baseUrl}/collections`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelectorAll("#collectionsDirectory .collections-directory-card").length > 0);
    const mood = page.locator('#collectionsMoodChips [data-intent="finished"]');
    await mood.click();
    await page.waitForFunction(() => document.querySelector('#collectionsMoodChips [data-intent="finished"]')?.getAttribute("aria-pressed") === "true");
    await page.locator("#collectionsSort").selectOption("rating");
    await page.locator("#collectionsSearch").fill("no-such-collection-history-state");
    await page.waitForFunction(() => document.getElementById("collectionsEmptyState")?.hidden === false);
    await page.waitForTimeout(650);
    assert.match(await page.evaluate(() => window.location.search), /intent=finished/);
    assert.match(await page.evaluate(() => window.location.search), /sort=rating/);
    assert.match(await page.evaluate(() => window.location.search), /q=no-such-collection-history-state/);

    await page.goBack();
    await page.waitForFunction(
      () =>
        document.getElementById("collectionsSearch")?.value === "" &&
        document.getElementById("collectionsSort")?.value === "rating" &&
        document.querySelector('#collectionsMoodChips [data-intent="finished"]')?.getAttribute("aria-pressed") === "true" &&
        document.getElementById("collectionsEmptyState")?.hidden === true,
    );
    await page.goBack();
    await page.waitForFunction(
      () =>
        document.getElementById("collectionsSort")?.value === "editorial" &&
        document.querySelector('#collectionsMoodChips [data-intent="finished"]')?.getAttribute("aria-pressed") === "true",
    );
    await page.goForward();
    await page.waitForFunction(() => document.getElementById("collectionsSort")?.value === "rating");
  } finally {
    await page.close();
  }
});

test("collections search matches terms across collection and member-show fields regardless of order", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1200 }, reducedMotion: "reduce" });

  try {
    await page.goto(`${baseUrl}/collections`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelectorAll("#collectionsDirectory .collections-directory-card").length > 0);
    const target = page.locator('#collectionsDirectory .collections-directory-card[data-collection-id="best-for-long-walks"]');
    const initialCount = await page.locator("#collectionsDirectory .collections-directory-card").count();

    for (const query of ["impact walks", "walks impact"]) {
      await page.locator("#collectionsSearch").fill(query);
      await page.waitForFunction((count) => {
        const cards = [...document.querySelectorAll("#collectionsDirectory .collections-directory-card")];
        return cards.length > 0 && cards.length < count && cards.some((card) => card.dataset.collectionId === "best-for-long-walks");
      }, initialCount);
      await target.waitFor({ state: "visible" });
      assert.match(await target.locator("h3").innerText(), /Best for long walks/);
    }

  } finally {
    await page.close();
  }
});

test("creator directory history restores filter, sort, query, and forward navigation", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1200 }, reducedMotion: "reduce" });

  try {
    await page.goto(`${baseUrl}/creators`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelectorAll("#entityGrid .entity-card").length > 0);
    await page.locator('[data-entity-filter="network"]').click();
    await page.locator("#entitySort").selectOption("shows");
    await page.locator("#entitySearch").fill("no-such-creator-history-state");
    await page.waitForFunction(() => document.getElementById("entityEmpty")?.hidden === false);
    await page.waitForTimeout(650);

    await page.goBack();
    await page.waitForFunction(
      () =>
        document.getElementById("entitySearch")?.value === "" &&
        document.querySelector('[data-entity-filter="network"]')?.getAttribute("aria-pressed") === "true" &&
        document.getElementById("entitySort")?.value === "shows" &&
        document.getElementById("entityEmpty")?.hidden === true,
    );
    await page.goBack();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-entity-filter="network"]')?.getAttribute("aria-pressed") === "true" &&
        document.getElementById("entitySort")?.value === "name",
    );
    await page.goBack();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-entity-filter="all"]')?.getAttribute("aria-pressed") === "true" &&
        document.getElementById("entitySort")?.value === "name",
    );
    await page.goForward();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-entity-filter="network"]')?.getAttribute("aria-pressed") === "true" &&
        document.getElementById("entitySort")?.value === "name",
    );
    await page.goForward();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-entity-filter="network"]')?.getAttribute("aria-pressed") === "true" &&
        document.getElementById("entitySort")?.value === "shows",
    );
    await page.goForward();
    await page.waitForFunction(
      () =>
        document.getElementById("entitySearch")?.value === "no-such-creator-history-state" &&
        document.getElementById("entityEmpty")?.hidden === false,
    );
  } finally {
    await page.close();
  }
});

test("public search remains usable when only the runtime evidence projection is unavailable", async () => {
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width: 1280, height: 720 },
  });
  const page = await context.newPage();
  let runtimeEvidenceRequests = 0;
  const runtimeEvidenceResponse = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/data/runtime-evidence.json",
    { timeout: 20_000 },
  );
  await page.route("**/data/runtime-evidence.json*", async (route) => {
    runtimeEvidenceRequests += 1;
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "runtime evidence temporarily unavailable" }),
    });
  });

  try {
    await page.goto(`${baseUrl}/`, { waitUntil: "domcontentloaded" });
    assert.equal((await runtimeEvidenceResponse).status(), 503, "the runtime projection request should receive the simulated failure");
    await page.waitForFunction(() => document.body.dataset.homeReady === "true", undefined, { timeout: 20_000 });
    assert.equal(runtimeEvidenceRequests, 1, "only the optional runtime projection should fail");

    await page.locator("#search").fill("Midnight Burger");
    await page.locator("#search").press("Enter");
    await page.waitForFunction(
      () => document.querySelector('#podcast-grid a[data-discovery-show-id="midnight-burger"]') !== null,
      undefined,
      { timeout: 10_000 },
    );
    const result = await page.locator('#podcast-grid a[data-discovery-show-id="midnight-burger"]').innerText();
    assert.match(result, /Midnight Burger/i, "ordinary exact-title discovery should remain available");
  } finally {
    await context.close();
  }
});

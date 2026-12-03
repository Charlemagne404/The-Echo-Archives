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
  setupSmoke,
  teardownSmoke,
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

async function ensureFilterMenuOpen(page, { dropdownId = "filterDropdown", toggleSelector = "#filterToggle" } = {}) {
  const isOpen = await page.evaluate((id) => {
    const dropdown = document.getElementById(id);
    return Boolean(dropdown && !dropdown.hidden && dropdown.dataset.state === "open");
  }, dropdownId);

  if (isOpen) {
    return;
  }

  await page.locator(toggleSelector).click();
  await page.waitForFunction((id) => {
    const dropdown = document.getElementById(id);
    return Boolean(dropdown && !dropdown.hidden && dropdown.dataset.state === "open");
  }, dropdownId);
}

async function openFilterBucket(
  page,
  bucketId,
  { dropdownId = "filterDropdown", interaction = "dispatch", toggleSelector = "#filterToggle" } = {},
) {
  await ensureFilterMenuOpen(page, { dropdownId, toggleSelector });
  if (interaction === "click") {
    await page.locator(`#${dropdownId} [data-filter-bucket-id="${bucketId}"]`).click();
  } else {
    await page.evaluate(
      ({ currentBucketId, currentDropdownId }) => {
        document
          .querySelector(`#${currentDropdownId} [data-filter-bucket-id="${currentBucketId}"]`)
          ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      },
      { currentBucketId: bucketId, currentDropdownId: dropdownId },
    );
  }
  await page.waitForFunction(
    ({ currentDropdownId, currentBucketId }) => {
      const detail = document.querySelector(`#${currentDropdownId} .filter-menu-detail`);
      return Boolean(detail && detail.dataset.filterBucket === currentBucketId);
    },
    { currentBucketId: bucketId, currentDropdownId: dropdownId },
  );
}

async function returnToFilterLauncher(page, { dropdownId = "filterDropdown" } = {}) {
  await page.evaluate((id) => {
    document.querySelector(`#${id} .filter-back-button`)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  }, dropdownId);
  await page.waitForFunction((id) => Boolean(document.querySelector(`#${id} .filter-menu-launcher`)), dropdownId);
}

async function clickFilterOption(page, groupId, value, { dropdownId = "filterDropdown" } = {}) {
  await page.evaluate(
    ({ currentDropdownId, currentGroupId, currentValue }) => {
      document
        .querySelector(
          `#${currentDropdownId} .filter-option[data-filter-group="${currentGroupId}"][data-filter-value="${currentValue}"]`,
        )
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    },
    { currentDropdownId: dropdownId, currentGroupId: groupId, currentValue: value },
  );
}

async function waitForHydratedHomeLayout(page) {
  await page.waitForFunction(
    () =>
      document.getElementById("filterToggle")?.disabled === false &&
      !document.getElementById("podcast-grid")?.dataset.loading &&
      document.querySelectorAll("#podcast-grid > .podcast-card-shell").length > 0,
  );
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        window.requestAnimationFrame(() => window.requestAnimationFrame(resolve));
      }),
  );
}

async function waitForInitialHomeResultPage(page, expectedTotal) {
  const expectedVisibleCount = Math.min(60, expectedTotal);
  await page.waitForFunction(
    (expected) => document.querySelectorAll("#podcast-grid .podcast-card-shell").length === expected,
    expectedVisibleCount,
  );
  assert.equal(await page.locator("#archiveLoadMore").isVisible(), expectedTotal > expectedVisibleCount);
}

test("homepage supports structured filtering, recently updated mode, and no-result recovery", async () => {
  const page = await browser.newPage();
  const midnightBurger = showFixtures.find((show) => show.id === "midnight-burger");
  const expectedAuthoredSimilarId = midnightBurger?.similarTo?.[0] || "";
  const expectedSimilarTitle = showFixtures.find((show) => show.id === expectedAuthoredSimilarId)?.title || "";

  try {
    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    assert.equal(await page.locator("#activeBrowseState").isVisible(), false);
    await page.locator("#recentlyAdded .recently-added-grid .podcast-card").first().waitFor();
    const browsePolishMetrics = await page.evaluate(() => {
      const recentGrid = document.querySelector("#recentlyAddedGrid");
      const recentCard = recentGrid?.querySelector(".podcast-card");
      const archiveCard = document.querySelector("#podcast-grid .podcast-card");
      const title = recentCard?.querySelector("h2");
      const metadata = recentCard?.querySelector(".tags");
      const art = recentCard?.querySelector(":scope > img");
      const collection = document.querySelector("#collectionGrid .collection-card");
      const columns = recentGrid ? getComputedStyle(recentGrid).gridTemplateColumns.trim().split(/\s+/).length : 0;
      return {
        recentHeight: recentCard?.getBoundingClientRect().height || 0,
        archiveHeight: archiveCard?.getBoundingClientRect().height || 0,
        recentColumns: columns,
        artLeft: art?.getBoundingClientRect().left || 0,
        titleLeft: title?.getBoundingClientRect().left || 0,
        titleWhiteSpace: title ? getComputedStyle(title).whiteSpace : "",
        metadataWhiteSpace: metadata ? getComputedStyle(metadata).whiteSpace : "",
        collectionIsLink: collection instanceof HTMLAnchorElement,
        collectionOpenPills: document.querySelectorAll(".collection-card-cta").length,
      };
    });
    assert.equal(browsePolishMetrics.recentColumns, 4, "Recently Added uses a four-up desktop grid");
    assert.ok(browsePolishMetrics.recentHeight > 0 && browsePolishMetrics.recentHeight <= 140);
    assert.ok(browsePolishMetrics.archiveHeight > browsePolishMetrics.recentHeight * 2, "Recently Added remains much shorter than standard show cards");
    assert.ok(browsePolishMetrics.artLeft < browsePolishMetrics.titleLeft, "Recently Added cover art sits to the left of its show information");
    assert.equal(browsePolishMetrics.titleWhiteSpace, "nowrap");
    assert.equal(browsePolishMetrics.metadataWhiteSpace, "nowrap");
    assert.equal(browsePolishMetrics.collectionIsLink, true, "collection cards remain whole-card links");
    assert.equal(browsePolishMetrics.collectionOpenPills, 0, "collection cards no longer render a redundant Open pill");
    const collectionLink = page.locator("#collectionGrid .collection-card").first();
    await collectionLink.focus();
    assert.equal(await collectionLink.evaluate((node) => node === document.activeElement), true, "collection cards remain keyboard focusable links");
    const defaultGridState = await getArchiveGridMotionState(page);
    const defaultVisibleIds = defaultGridState.visibleIds;

    await page.locator("#filterToggle").click();
    await page.waitForFunction(() => {
      const dropdown = document.getElementById("filterDropdown");
      return Boolean(dropdown && !dropdown.hidden && dropdown.dataset.state === "open");
    });
    const openState = await page.evaluate(() => ({
      hidden: document.getElementById("filterDropdown")?.hidden ?? true,
      state: document.getElementById("filterDropdown")?.dataset.state || "",
      expanded: document.getElementById("filterToggle")?.getAttribute("aria-expanded") || "false",
      bucketCount: document.querySelectorAll("#filterOptionGrid .filter-bucket-card").length,
      launcherScrollable: (() => {
        const launcher = document.querySelector("#filterOptionGrid .filter-menu-launcher");
        return launcher ? launcher.scrollHeight > launcher.clientHeight : true;
      })(),
    }));
    assert.equal(openState.hidden, false);
    assert.equal(openState.state, "open");
    assert.equal(openState.expanded, "true");
    assert.equal(openState.bucketCount, 5);
    assert.equal(openState.launcherScrollable, false);

    await page.mouse.click(4, 4);
    await page.waitForFunction(() => document.getElementById("filterDropdown")?.hidden === true);

    await page.locator("#filterToggle").click();
    await page.waitForFunction(() => {
      const dropdown = document.getElementById("filterDropdown");
      return Boolean(dropdown && !dropdown.hidden && dropdown.dataset.state === "open");
    });
    await page.keyboard.press("Escape");
    await page.waitForFunction(
      () => document.getElementById("filterDropdown")?.hidden === true && document.activeElement?.id === "filterToggle",
    );

    await openFilterBucket(page, "archiveStatus", { interaction: "click" });
    await page.waitForFunction(
      () =>
        document.getElementById("filterDropdown")?.hidden === false &&
        document.getElementById("filterDropdown")?.dataset.state === "open",
    );
    await page.evaluate(() => {
      document
        .querySelector('.filter-option[data-filter-group="completionStatus"][data-filter-value="finished"]')
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      document
        .querySelector('.filter-option[data-filter-group="reviewStatus"][data-filter-value="indexed-only"]')
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await page.waitForFunction(() => document.getElementById("filterCount")?.textContent?.trim() === "2");
    const filterMotionState = await getArchiveGridMotionState(page);
    const capturedGridMotion = filterMotionState.shells.some((shell) => shell.isExiting || shell.isFlipping);
    if (capturedGridMotion) {
      assert.equal(filterMotionState.reason, "explicit");
      assert.equal(filterMotionState.flipDuration, 230);
      assert.equal(filterMotionState.enterDuration, 170);
      assert.equal(filterMotionState.exitDuration, 150);
    }
    await page.getByText("results", { exact: false }).waitFor();

    const filterCount = page.locator("#filterCount");
    await assert.doesNotReject(() => filterCount.waitFor());
    assert.equal(await filterCount.textContent(), "2");
    assert.equal(await page.locator("#activeBrowseState").isVisible(), true);
    assert.match((await page.locator("#activeBrowseState").textContent()) || "", /Completion:\s*Finished/i);
    assert.match((await page.locator("#activeBrowseState").textContent()) || "", /Coverage:\s*Indexed Only/i);
    const chipState = await page.evaluate(() => {
      const chips = Array.from(document.querySelectorAll("#activeBrowseChips .active-browse-chip:not(.is-exiting)"));
      return {
        ids: chips.map((chip) => chip.dataset.activeBrowseId || ""),
        visibleClear: !(document.getElementById("activeBrowseClear")?.hidden ?? true),
      };
    });
    assert.equal(new Set(chipState.ids).size, chipState.ids.length);
    assert.equal(chipState.ids.length, 2);
    assert.equal(chipState.visibleClear, true);

    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("filterDropdown")?.hidden === true);
    await page.locator("#activeBrowseChips .active-browse-chip").nth(0).click();
    await page.waitForFunction(() => document.getElementById("filterCount")?.textContent?.trim() === "1");
    const afterChipRemoval = await page.evaluate(() => {
      const chips = Array.from(document.querySelectorAll("#activeBrowseChips .active-browse-chip:not(.is-exiting)"));
      return chips.map((chip) => chip.dataset.activeBrowseId || "");
    });
    assert.equal(afterChipRemoval.length, 1);
    assert.equal(new Set(afterChipRemoval).size, afterChipRemoval.length);

    await page.locator("#activeBrowseClear").click();
    await page.waitForFunction(() => {
      const grid = document.getElementById("podcast-grid");
      const shells = Array.from(document.querySelectorAll("#podcast-grid .podcast-card-shell"));
      return (
        grid?.dataset.gridMotionReason === "explicit" &&
        document.getElementById("filterCount")?.hidden === true &&
        (shells.some((shell) => shell.classList.contains("is-grid-entering")) ||
          (document.getElementById("activeBrowseState")?.hidden === true &&
            document.getElementById("filterCount")?.hidden === true))
      );
    });
    const clearMotionState = await getArchiveGridMotionState(page);
    const clearUiState = await page.evaluate(() => ({
      activeBrowseHidden: document.getElementById("activeBrowseState")?.hidden === true,
      filterCountHidden: document.getElementById("filterCount")?.hidden === true,
    }));
    assert.equal(clearMotionState.reason, "explicit");
    assert.equal(
      clearMotionState.shells.some((shell) => shell.isEntering && shell.animationDurations.includes(170)) ||
        (clearUiState.activeBrowseHidden &&
          clearUiState.filterCountHidden &&
          clearMotionState.shells.every((shell) => !shell.isEntering)),
      true,
    );
    await waitForInitialHomeResultPage(page, showFixtures.length);
    await page.waitForFunction(
      () => document.getElementById("activeBrowseState")?.hidden === true && document.getElementById("filterCount")?.hidden === true,
    );

    await openFilterBucket(page, "archiveStatus");
    await page.evaluate(() => {
      document
        .querySelector('.filter-option[data-filter-group="completionStatus"][data-filter-value="finished"]')
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      document
        .querySelector('.filter-option[data-filter-group="reviewStatus"][data-filter-value="indexed-only"]')
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await page.waitForFunction(() => document.getElementById("filterCount")?.textContent?.trim() === "2");
    const reappliedChipState = await page.evaluate(() =>
      Array.from(document.querySelectorAll("#activeBrowseChips .active-browse-chip:not(.is-exiting)")).map((chip) => chip.dataset.activeBrowseId || ""),
    );
    assert.equal(new Set(reappliedChipState).size, reappliedChipState.length);
    assert.equal(reappliedChipState.length, 2);

    await returnToFilterLauncher(page);
    await openFilterBucket(page, "findTags");
    const tagFinderState = await page.evaluate(() => ({
      renderedOptions: document.querySelectorAll("#filterDropdown .filter-tag-results .filter-option").length,
      hasMatchingSection: Boolean(
        Array.from(document.querySelectorAll("#filterDropdown .filter-group-title")).find((node) => node.textContent?.includes("Matching")),
      ),
    }));
    assert.ok(tagFinderState.renderedOptions <= 8);
    assert.equal(tagFinderState.hasMatchingSection, false);

    await page.locator("#filterDropdown .filter-tag-search-input").fill("horror");
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll("#filterDropdown .filter-group-title")).some((node) => node.textContent?.includes("Matching")),
    );
    await clickFilterOption(page, "tags", "horror");
    await page.waitForFunction(
      () =>
        document.getElementById("filterCount")?.textContent?.trim() === "3" &&
        document.querySelector('.quick-filter[data-chip-filter="horror"]')?.classList.contains("is-active") &&
        (document.getElementById("activeBrowseState")?.textContent || "").includes("Tags: Horror"),
    );

    await page.evaluate(() => {
      document.querySelector("#filterDropdown .filter-bucket-clear")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await page.waitForFunction(
      () =>
        document.getElementById("filterCount")?.textContent?.trim() === "2" &&
        !document.querySelector('.quick-filter[data-chip-filter="horror"]')?.classList.contains("is-active"),
    );

    await page.evaluate(() => {
      window.scrollTo({ top: window.innerHeight * 2 });
    });
    await page.waitForFunction(() => document.getElementById("stickyBrowseBar")?.dataset.visibility === "visible");
    await page.waitForFunction(() => document.getElementById("stickyBrowseBar")?.dataset.mode === "collapsed");
    const collapsedToolbarMetrics = await page.evaluate(() => {
      const bar = document.getElementById("stickyBrowseBar");
      const inner = bar?.querySelector(".sticky-browse-bar-inner");
      const toggle = bar?.querySelector("#stickySearchToggle");
      return {
        height: inner?.getBoundingClientRect().height || 0,
        searchIcon: toggle ? getComputedStyle(toggle.querySelector(".sticky-search-toggle-search-icon")).display : "none",
        collapseIcon: toggle ? getComputedStyle(toggle.querySelector(".sticky-search-toggle-arrow")).display : "none",
      };
    });
    assert.ok(collapsedToolbarMetrics.height <= 60, `collapsed floating bar stays compact (${collapsedToolbarMetrics.height}px)`);
    assert.notEqual(collapsedToolbarMetrics.searchIcon, "none");
    assert.equal(collapsedToolbarMetrics.collapseIcon, "none");
    await ensureFilterMenuOpen(page, { dropdownId: "stickyFilterDropdown", toggleSelector: "#stickyFilterToggle" });
    await page.waitForFunction(() => {
      const summary = document.querySelector('#stickyFilterDropdown [data-filter-bucket-status="archiveStatus"]');
      return Boolean(summary && !summary.textContent?.includes("none"));
    });
    await openFilterBucket(page, "archiveStatus", {
      dropdownId: "stickyFilterDropdown",
      toggleSelector: "#stickyFilterToggle",
    });
    await page.waitForFunction(
      () =>
        document
          .querySelector('#stickyFilterDropdown .filter-option[data-filter-group="completionStatus"][data-filter-value="finished"]')
          ?.classList.contains("is-active") &&
        document
          .querySelector('#stickyFilterDropdown .filter-option[data-filter-group="reviewStatus"][data-filter-value="indexed-only"]')
          ?.classList.contains("is-active"),
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("stickyFilterDropdown")?.hidden === true);

    await page.locator("#browseSort").selectOption("recently-updated");
    await page.waitForTimeout(20);
    const sortMotionState = await getArchiveGridMotionState(page);
    assert.equal(sortMotionState.reason, "explicit");
    assert.notDeepEqual(sortMotionState.visibleIds.slice(0, 8), defaultVisibleIds.slice(0, 8));
    assert.ok([0, 230].includes(sortMotionState.flipDuration));
    await page.locator("#resultsSummary").waitFor();
    await page.waitForFunction(
      () => /Recently updated/i.test(document.getElementById("resultsSummary")?.textContent || ""),
      undefined,
      { timeout: 5_000 },
    );
    assert.match((await page.locator("#resultsSummary").textContent()) || "", /Recently updated/i);

    await page.locator("#activeBrowseClear").click();
    await waitForInitialHomeResultPage(page, showFixtures.length);
    await page.waitForFunction(
      () => document.getElementById("activeBrowseState")?.hidden === true && document.getElementById("filterCount")?.hidden === true,
    );
    await page.evaluate(() => {
      window.scrollTo({ top: window.innerHeight * 2 });
    });
    await page.waitForFunction(() => document.getElementById("stickyBrowseBar")?.dataset.visibility === "visible");
    await page.waitForFunction(() => document.getElementById("stickyBrowseBar")?.dataset.mode === "collapsed");

    const gridTopBeforeExpansion = await page.locator("#podcast-grid").evaluate((grid) => grid.getBoundingClientRect().top);
    await page.locator("#stickySearchToggle").click();
    await page.waitForFunction(
      () =>
        document.getElementById("stickyBrowseBar")?.dataset.mode === "expanded" &&
        document.activeElement?.id === "stickySearch",
    );
    const expandedToolbarMetrics = await page.evaluate(() => {
      const bar = document.getElementById("stickyBrowseBar");
      const inner = bar?.querySelector(".sticky-browse-bar-inner");
      const toggle = bar?.querySelector("#stickySearchToggle");
      const search = bar?.querySelector("#stickySearch");
      const field = bar?.querySelector("#stickySearchField");
      const filter = bar?.querySelector("#stickyFilterToggle");
      const grid = document.getElementById("podcast-grid");
      const gridRect = grid?.getBoundingClientRect();
      const barRect = bar?.getBoundingClientRect();
      return {
        height: inner?.getBoundingClientRect().height || 0,
        searchHeight: search?.getBoundingClientRect().height || 0,
        filterHeight: filter?.getBoundingClientRect().height || 0,
        toggleHeight: toggle?.getBoundingClientRect().height || 0,
        fieldWidth: field?.getBoundingClientRect().width || 0,
        searchIcon: toggle ? getComputedStyle(toggle.querySelector(".sticky-search-toggle-search-icon")).display : "none",
        collapseIcon: toggle ? getComputedStyle(toggle.querySelector(".sticky-search-toggle-arrow")).display : "none",
        barLeft: barRect?.left || 0,
        barRight: barRect?.right || 0,
        gridLeft: gridRect?.left || 0,
        gridRight: gridRect?.right || 0,
        gridTop: gridRect?.top || 0,
      };
    });
    assert.ok(expandedToolbarMetrics.height <= 60, `expanded floating bar stays slim (${expandedToolbarMetrics.height}px)`);
    assert.ok(expandedToolbarMetrics.searchHeight <= 44);
    assert.ok(expandedToolbarMetrics.filterHeight <= 44);
    assert.ok(expandedToolbarMetrics.toggleHeight <= 44);
    assert.ok(expandedToolbarMetrics.fieldWidth >= 400, "expanded search keeps its generous width");
    assert.equal(expandedToolbarMetrics.searchIcon, "none", "the expanded collapse control does not repeat the search icon");
    assert.notEqual(expandedToolbarMetrics.collapseIcon, "none");
    assert.ok(Math.abs(expandedToolbarMetrics.barLeft - expandedToolbarMetrics.gridLeft) <= 1);
    assert.ok(Math.abs(expandedToolbarMetrics.barRight - expandedToolbarMetrics.gridRight) <= 1);
    assert.ok(Math.abs(expandedToolbarMetrics.gridTop - gridTopBeforeExpansion) <= 1, "expanding the floating bar does not shift the grid");
    await page.locator("#stickySearch").fill("midnight");
    await page.waitForFunction(
      () =>
        (document.querySelector("#resultsSummary")?.textContent || "").includes('results for "midnight"') &&
        (document.querySelector("#search")?.value || "") === "midnight",
    );
    const liveSearchMotionState = await getArchiveGridMotionState(page);
    assert.equal(liveSearchMotionState.reason, "live-search");
    assert.equal(liveSearchMotionState.flipDuration, 0);
    assert.equal(liveSearchMotionState.enterDuration, 0);
    assert.equal(liveSearchMotionState.exitDuration, 0);
    assert.equal(
      liveSearchMotionState.shells.some((shell) => shell.isEntering || shell.isExiting || shell.isFlipping),
      false,
    );
    const restoredCardId = defaultVisibleIds.find((id) => !liveSearchMotionState.visibleIds.includes(id));
    assert.ok(restoredCardId);
    await page.mouse.click(20, 220);
    await page.waitForFunction(
      () =>
        document.activeElement?.id !== "stickySearch" &&
        document.getElementById("stickyBrowseBar")?.dataset.mode === "expanded",
    );
    await page.locator("#stickySearch").fill("");
    await page.waitForFunction(
      () =>
        (document.querySelector("#stickySearch")?.value || "") === "" &&
        document.getElementById("stickyBrowseBar")?.dataset.mode === "expanded" &&
        !(document.querySelector("#resultsSummary")?.textContent || "").includes('results for "midnight"') &&
        document.getElementById("podcast-grid")?.dataset.gridMotionReason === "live-search",
    );
    const restoredGridState = await getArchiveGridMotionState(page);
    assert.equal(restoredGridState.reason, "live-search");
    assert.equal(restoredGridState.enterDuration, 0);
    assert.equal(restoredGridState.shells.filter((shell) => shell.id === restoredCardId).length, 1);
    assert.equal(
      restoredGridState.shells.some((shell) => shell.id === restoredCardId && shell.isExiting),
      false,
    );
    await page.mouse.click(20, 220);
    await page.waitForFunction(() => document.getElementById("stickyBrowseBar")?.dataset.mode === "collapsed");
    await page.locator("#stickySearchToggle").click();
    await page.waitForFunction(
      () =>
        document.getElementById("stickyBrowseBar")?.dataset.mode === "expanded" &&
        document.activeElement?.id === "stickySearch",
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(
      () =>
        document.getElementById("stickyBrowseBar")?.dataset.mode === "collapsed" &&
        document.activeElement?.id === "stickySearchToggle",
    );

    await page.locator("#search").fill("zzzzzz-not-in-archive");
    await page.locator("#noResultsMsg").waitFor();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await page.waitForFunction(
      () =>
        document.querySelectorAll("#podcast-grid .podcast-card-shell").length > 0 &&
        (document.querySelector("#search")?.value || "") === "" &&
        document.getElementById("stickyBrowseBar")?.dataset.mode === "collapsed",
    );

    const cardCount = await page.locator("#podcast-grid .podcast-card-shell").count();
    assert.ok(cardCount > 0);

    const searchCases = [
      { query: "easy entry" },
      { query: "long walks" },
      { query: "completed sci fi" },
      { query: "like Midnight Burger", expectedTopTitle: expectedSimilarTitle, expectedProvenance: "authoredSimilarity" },
    ];

    for (const searchCase of searchCases) {
      await page.locator("#search").fill(searchCase.query);
      await page.waitForFunction(
        (query) => (document.querySelector("#resultsSummary")?.textContent || "").includes(`results for "${query}"`),
        searchCase.query,
      );

      const searchState = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll("#podcast-grid .podcast-card-shell")).slice(0, 5);
        return {
          allActive: document.querySelector('.quick-filter[data-chip-filter="all"]')?.classList.contains("is-active") || false,
          summary: document.querySelector("#resultsSummary")?.textContent?.trim() || "",
          titles: cards
            .map((card) => card.querySelector(".podcast-card-title, h2, h3")?.textContent?.trim() || "")
            .filter(Boolean),
          provenance: cards[0]?.querySelector(".podcast-card")?.dataset.discoveryCandidateSection || "",
        };
      });

      assert.equal(searchState.allActive, false);
      assert.match(searchState.summary, new RegExp(`results for "${searchCase.query}"`, "i"));
      assert.ok(searchState.titles.length > 0, `${searchCase.query} should retain browse results: ${searchState.summary}`);

      if (searchCase.expectedTopTitle) {
        assert.equal(searchState.titles[0], searchCase.expectedTopTitle);
      }
      if (searchCase.expectedProvenance) {
        assert.equal(searchState.provenance, searchCase.expectedProvenance);
      }
    }

    await page.locator('.quick-filter[data-chip-filter="all"]').click();
    await waitForInitialHomeResultPage(page, showFixtures.length);
    await page.waitForFunction(
      () => (document.querySelector("#search")?.value || "") === "" && document.getElementById("activeBrowseState")?.hidden === true,
    );
  } finally {
    await page.close();
  }
});

test("homepage sort and filter controls retain their styles and sort the complete catalogue", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });

  try {
    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    await waitForInitialHomeResultPage(page, showFixtures.length);

    const readControlStyles = () => page.evaluate(() => {
      const read = (element) => {
        if (!element) return null;
        const style = getComputedStyle(element);
        return {
          className: element.className,
          background: style.backgroundColor,
          borderStyle: style.borderStyle,
          borderWidth: Number.parseFloat(style.borderWidth) || 0,
          borderRadius: Number.parseFloat(style.borderRadius) || 0,
          minHeight: Number.parseFloat(style.minHeight) || 0,
        };
      };
      return {
        sort: read(document.getElementById("browseSort")),
        filter: read(document.getElementById("filterToggle")),
        quickFilter: read(document.querySelector("#quickFilters .quick-filter")),
        homeStylesheetLoaded: Array.from(document.styleSheets).some((sheet) => {
          try {
            return new URL(sheet.href || "", window.location.href).pathname === "/home.css";
          } catch (_error) {
            return false;
          }
        }),
      };
    });

    const initialStyles = await readControlStyles();
    assert.equal(initialStyles.sort.className, "browse-sort-select");
    assert.equal(initialStyles.homeStylesheetLoaded, true);
    for (const style of [initialStyles.sort, initialStyles.filter, initialStyles.quickFilter]) {
      assert.ok(style, "the control exists after hydration");
      assert.notEqual(style.background, "rgba(0, 0, 0, 0)", "the dark control surface is present");
      assert.equal(style.borderStyle, "solid", "the control has a visible border");
      assert.ok(style.borderWidth >= 1);
      assert.ok(style.borderRadius >= 10);
      assert.ok(style.minHeight >= 44);
    }

    await page.locator("#browseSort").selectOption("recently-updated");
    await page.waitForFunction(() => /Recently updated/i.test(document.getElementById("resultsSummary")?.textContent || ""));

    const dateValue = (value) => {
      const timestamp = Date.parse(String(value || "").trim());
      return Number.isFinite(timestamp) ? timestamp : Number.NEGATIVE_INFINITY;
    };
    const expectedIds = showFixtures
      .slice()
      .sort((left, right) => dateValue(right.updatedAt) - dateValue(left.updatedAt) ||
        String(left.title || "Untitled show").localeCompare(String(right.title || "Untitled show"), "en", { sensitivity: "base" }) ||
        String(left.id || "").localeCompare(String(right.id || "")))
      .slice(0, 60)
      .map((show) => show.id);
    const actualIds = await page.locator("#podcast-grid .podcast-card-shell")
      .evaluateAll((cards) => cards.map((card) => card.dataset.podcastId));
    assert.deepEqual(actualIds, expectedIds, "Recently updated orders all matching shows before showing page one");

    const postSortStyles = await readControlStyles();
    assert.equal(postSortStyles.sort.className, "browse-sort-select", "hydration keeps the sort styling hook");
    assert.equal(postSortStyles.sort.borderStyle, "solid");
    assert.notEqual(postSortStyles.sort.background, "rgba(0, 0, 0, 0)");
    assert.equal(postSortStyles.filter.borderStyle, "solid");

    await page.locator("#filterToggle").click();
    await page.waitForFunction(() => document.getElementById("filterDropdown")?.dataset.state === "open");
    assert.equal(await page.locator("#filterToggle").getAttribute("aria-expanded"), "true");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("filterDropdown")?.hidden === true);
    assert.equal(await page.locator("#filterToggle").getAttribute("aria-expanded"), "false");
  } finally {
    await page.close();
  }
});

test("most listener ratings sorts the complete catalogue before pagination", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1200 }, reducedMotion: "reduce" });
  const targetShow = showFixtures.at(-1);
  assert.ok(targetShow?.id, "the smoke catalog should include a show beyond the first page");

  await page.route("**/api/community/ratings/summary?*", async (route) => {
    const url = new URL(route.request().url());
    const ids = (url.searchParams.get("podcastIds") || "").split(",").filter(Boolean);
    const summaries = Object.fromEntries(ids.map((id) => [id, {
      averageRating: id === targetShow.id ? 9 : null,
      ratingCount: id === targetShow.id ? 9 : 0,
      minimumRatingCount: 3,
    }]));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ profileId: null, summaries }),
    });
  });

  try {
    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    await waitForInitialHomeResultPage(page, showFixtures.length);
    await page.locator("#browseSort").selectOption("most-rated");
    await page.waitForFunction(
      (showId) => document.querySelector("#podcast-grid .podcast-card-shell")?.dataset.podcastId === showId,
      targetShow.id,
      { timeout: 10_000 },
    );
    assert.match(page.url(), /(?:\?|&)sort=most-rated(?:&|#|$)/);
    assert.match((await page.locator("#resultsSummary").textContent()) || "", /Most listener ratings/i);
  } finally {
    await page.close();
  }
});

test("Popular is the default and scores the complete catalogue before pagination", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1200 }, reducedMotion: "reduce" });
  const targetShow = showFixtures.at(-1);
  assert.ok(targetShow?.id, "the smoke catalog should include a show beyond the first page");
  const finishedShows = showFixtures.filter((show) => show.completionStatus === "finished");
  assert.ok(finishedShows.length > 1, "the smoke catalog should contain multiple finished shows");
  const filteredHighScoreShow = finishedShows.at(-1);
  const popularityScores = Object.fromEntries(showFixtures.map((show) => [
    show.id,
    show.id === targetShow.id ? 1000 : show.id === filteredHighScoreShow.id ? 200 : 0,
  ]));
  await page.route("**/api/popularity/scores", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        modelVersion: 1,
        scores: popularityScores,
      }),
    });
  });

  try {
    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    await waitForInitialHomeResultPage(page, showFixtures.length);
    assert.equal(await page.locator("#browseSort").inputValue(), "popular");
    assert.equal(await page.locator("#podcast-grid .podcast-card-shell").first().getAttribute("data-podcast-id"), targetShow.id);
    assert.doesNotMatch(page.url(), /(?:\?|&)sort=/);
    assert.match((await page.locator("#resultsSummary").textContent()) || "", /Popular/i);

    await openFilterBucket(page, "archiveStatus");
    await clickFilterOption(page, "completionStatus", "finished");
    const highestScoredFinished = finishedShows.slice().sort((left, right) =>
      popularityScores[right.id] - popularityScores[left.id] ||
      String(left.title || "Untitled show").localeCompare(String(right.title || "Untitled show"), "en", { sensitivity: "base" }) ||
      left.id.localeCompare(right.id),
    )[0];
    await page.waitForFunction(
      (showId) => document.querySelector("#podcast-grid .podcast-card-shell")?.dataset.podcastId === showId,
      highestScoredFinished.id,
      { timeout: 10_000 },
    );
  } finally {
    await page.close();
  }
});

test("default search preserves relevance instead of applying the global Popular order", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1200 }, reducedMotion: "reduce" });
  await page.route("**/api/popularity/scores", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        modelVersion: 1,
        scores: Object.fromEntries(showFixtures.map((show) => [show.id, show.id === "midnight-burger" ? 0 : 100])),
      }),
    });
  });

  try {
    await gotoSmokePage(page, `${baseUrl}/?q=midnight%20burger`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelectorAll("#podcast-grid .podcast-card-shell").length > 0);
    const initialIds = await page.locator("#podcast-grid .podcast-card-shell").evaluateAll((cards) => cards.map((card) => card.dataset.podcastId));
    assert.ok(initialIds.length > 1, "the query should have multiple relevance-ranked results");
    assert.equal(initialIds[0], "midnight-burger");
    assert.equal(await page.locator("#browseSort").inputValue(), "search-relevance");

    await page.locator("#browseSort").selectOption("title");
    await page.waitForFunction(() => new URL(window.location.href).searchParams.get("sort") === "title");
    await page.locator("#browseSort").selectOption("search-relevance");
    await page.waitForFunction(() => !new URL(window.location.href).searchParams.has("sort"));
    const restoredIds = await page.locator("#podcast-grid .podcast-card-shell").evaluateAll((cards) => cards.map((card) => card.dataset.podcastId));
    assert.deepEqual(restoredIds, initialIds);
  } finally {
    await page.close();
  }
});

test("homepage keeps Recently Added and the floating search compact on narrow screens", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });

  try {
    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    await page.locator("#recentlyAdded .recently-added-grid .podcast-card").first().waitFor();
    const recentMetrics = await page.evaluate(() => {
      const grid = document.getElementById("recentlyAddedGrid");
      const card = grid?.querySelector(".podcast-card");
      const title = card?.querySelector("h2");
      const tags = card?.querySelector(".tags");
      const art = card?.querySelector(":scope > img");
      return {
        columns: grid ? getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length : 0,
        height: card?.getBoundingClientRect().height || 0,
        artLeft: art?.getBoundingClientRect().left || 0,
        titleLeft: title?.getBoundingClientRect().left || 0,
        titleWhiteSpace: title ? getComputedStyle(title).whiteSpace : "",
        tagsWhiteSpace: tags ? getComputedStyle(tags).whiteSpace : "",
      };
    });
    assert.equal(recentMetrics.columns, 1, "Recently Added stacks into one compact horizontal card per row on phones");
    assert.ok(recentMetrics.height > 0 && recentMetrics.height <= 130);
    assert.ok(recentMetrics.artLeft < recentMetrics.titleLeft);
    assert.equal(recentMetrics.titleWhiteSpace, "nowrap");
    assert.equal(recentMetrics.tagsWhiteSpace, "nowrap");

    await page.mouse.wheel(0, 1600);
    await page.waitForFunction(() => window.scrollY >= window.innerHeight * 1.5);
    await page.mouse.wheel(0, -48);
    await page.waitForFunction(() => window.scrollY < window.innerHeight * 1.9);
    await page.waitForFunction(() => document.getElementById("stickyBrowseBar")?.dataset.visibility === "visible");
    const toolbar = await page.evaluate(() => {
      const bar = document.getElementById("stickyBrowseBar");
      const inner = bar?.querySelector(".sticky-browse-bar-inner");
      const input = bar?.querySelector("#stickySearch");
      const field = bar?.querySelector("#stickySearchField");
      const filter = bar?.querySelector("#stickyFilterToggle");
      const mainGrid = document.getElementById("podcast-grid");
      return {
        mode: bar?.dataset.mode || "",
        height: inner?.getBoundingClientRect().height || 0,
        inputHeight: input?.getBoundingClientRect().height || 0,
        filterHeight: filter?.getBoundingClientRect().height || 0,
        fieldWidth: field?.getBoundingClientRect().width || 0,
        barLeft: bar?.getBoundingClientRect().left || 0,
        gridLeft: mainGrid?.getBoundingClientRect().left || 0,
      };
    });
    assert.equal(toolbar.mode, "expanded", "the existing always-expanded phone search remains intact");
    assert.ok(toolbar.height <= 60, `phone floating bar stays slim (${toolbar.height}px)`);
    assert.ok(toolbar.inputHeight <= 44);
    assert.ok(toolbar.filterHeight >= 44 && toolbar.filterHeight <= 48);
    assert.ok(toolbar.fieldWidth >= 200, "the phone search input retains practical width");
    assert.ok(Math.abs(toolbar.barLeft - toolbar.gridLeft) <= 1);
  } finally {
    await page.close();
  }
});

test("homepage mobile filter popover drills into a bucket and returns to the toggle", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });

  try {
    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });

    await ensureFilterMenuOpen(page);
    const launcherState = await page.evaluate(() => {
      const dropdown = document.getElementById("filterDropdown");
      const launcher = document.querySelector("#filterOptionGrid .filter-menu-launcher");
      const styles = dropdown ? window.getComputedStyle(dropdown) : null;
      return {
        bodyLocked: document.body.classList.contains("filter-sheet-open"),
        bucketCount: document.querySelectorAll("#filterOptionGrid .filter-bucket-card").length,
        groupRole: dropdown?.getAttribute("role") || "",
        ariaModal: dropdown?.getAttribute("aria-modal") || "",
        mainInert: document.querySelector("main")?.inert || false,
        expanded: document.getElementById("filterToggle")?.getAttribute("aria-expanded") || "false",
        launcherScrollable: launcher ? launcher.scrollHeight > launcher.clientHeight : true,
        position: styles?.position || "",
      };
    });

    assert.equal(launcherState.bodyLocked, true);
    assert.equal(launcherState.bucketCount, 5);
    assert.equal(launcherState.groupRole, "dialog");
    assert.equal(launcherState.ariaModal, "true");
    assert.equal(launcherState.mainInert, true);
    assert.equal(launcherState.expanded, "true");
    assert.equal(launcherState.launcherScrollable, false);
    assert.equal(launcherState.position, "fixed");

    await openFilterBucket(page, "tone", { interaction: "click" });
    const detailState = await page.evaluate(() => {
      const detail = document.querySelector("#filterDropdown .filter-menu-detail");
      const scroll = document.querySelector("#filterDropdown .filter-detail-scroll");
      return {
        activeBucket: detail?.getAttribute("data-filter-bucket") || "",
        overflowY: scroll ? window.getComputedStyle(scroll).overflowY : "",
      };
    });
    assert.equal(detailState.activeBucket, "tone");
    assert.equal(detailState.overflowY, "auto");

    await page.keyboard.press("Escape");
    await page.waitForFunction(
      () =>
        document.getElementById("filterDropdown")?.hidden === true &&
        !document.body.classList.contains("filter-sheet-open") &&
        document.activeElement?.id === "filterToggle",
    );
  } finally {
    await page.close();
  }
});

test("homepage rapid filter toggles fall back to a stable grid when animations overlap", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });

  try {
    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    await waitForHydratedHomeLayout(page);

    const readStableGridState = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll("#podcast-grid > .podcast-card-shell")).map((shell) => ({
          id: shell.dataset.podcastId || "",
          top: Math.round(shell.getBoundingClientRect().top),
          left: Math.round(shell.getBoundingClientRect().left),
          position: window.getComputedStyle(shell).position,
          opacity: window.getComputedStyle(shell).opacity,
          isEntering: shell.classList.contains("is-grid-entering"),
          isExiting: shell.classList.contains("is-grid-exiting"),
          isFlipping: shell.classList.contains("is-grid-flipping"),
        })),
      );
    const toRelativeLayout = (shells) => {
      const topOffset = Math.min(...shells.map((shell) => shell.top));
      const leftOffset = Math.min(...shells.map((shell) => shell.left));
      return shells.map((shell) => ({
        id: shell.id,
        top: shell.top - topOffset,
        left: shell.left - leftOffset,
      }));
    };

    const baselineShells = await readStableGridState();

    await openFilterBucket(page, "archiveStatus");
    await page.evaluate(() => {
      [
        ["completionStatus", "finished"],
        ["reviewStatus", "indexed-only"],
        ["completionStatus", "finished"],
        ["reviewStatus", "indexed-only"],
      ].forEach(([group, value]) => {
        document
          .querySelector(`.filter-option[data-filter-group="${group}"][data-filter-value="${value}"]`)
          ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    });

    await page.waitForTimeout(40);

    const afterSpamState = await page.evaluate(() => ({
      activeFilters: Array.from(document.querySelectorAll(".filter-option.is-active")).map(
        (button) => `${button.dataset.filterGroup || ""}:${button.dataset.filterValue || ""}`,
      ),
    }));
    const stableShells = await readStableGridState();

    assert.deepEqual(afterSpamState.activeFilters, []);
    assert.deepEqual(
      stableShells.map((shell) => shell.id),
      baselineShells.map((shell) => shell.id),
    );
    stableShells.forEach((shell, index) => {
      assert.equal(shell.position, "relative");
      assert.equal(shell.opacity, "1");
      assert.equal(shell.isEntering, false);
      assert.equal(shell.isExiting, false);
      assert.equal(shell.isFlipping, false);
      assert.equal(shell.top, baselineShells[index].top);
      assert.equal(shell.left, baselineShells[index].left);
    });
  } finally {
    await page.close();
  }
});

test("homepage filter reversals during in-flight grid motion recover to the baseline layout", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });

  try {
    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    await waitForHydratedHomeLayout(page);

    const readStableGridState = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll("#podcast-grid > .podcast-card-shell")).map((shell) => ({
          id: shell.dataset.podcastId || "",
          top: Math.round(shell.getBoundingClientRect().top),
          left: Math.round(shell.getBoundingClientRect().left),
          position: window.getComputedStyle(shell).position,
          opacity: window.getComputedStyle(shell).opacity,
          isEntering: shell.classList.contains("is-grid-entering"),
          isExiting: shell.classList.contains("is-grid-exiting"),
          isFlipping: shell.classList.contains("is-grid-flipping"),
        })),
      );
    const toRelativeLayout = (shells) => {
      const topOffset = Math.min(...shells.map((shell) => shell.top));
      const leftOffset = Math.min(...shells.map((shell) => shell.left));
      return shells.map((shell) => ({
        id: shell.id,
        top: shell.top - topOffset,
        left: shell.left - leftOffset,
      }));
    };

    const baselineShells = await readStableGridState();

    await openFilterBucket(page, "archiveStatus");

    await clickFilterOption(page, "completionStatus", "finished");
    await page.waitForFunction(
      () =>
        Boolean(
          document.querySelector("#podcast-grid .podcast-card-shell.is-grid-exiting") ||
            document.querySelector("#podcast-grid .podcast-card-shell.is-grid-flipping"),
        ),
    );

    await returnToFilterLauncher(page);
    await openFilterBucket(page, "storyType");
    await clickFilterOption(page, "formats", "full-cast");
    await page.waitForFunction(
      () =>
        document.getElementById("filterCount")?.textContent?.trim() === "2" &&
        (document.getElementById("activeBrowseState")?.textContent || "").includes("Format: Full Cast"),
    );

    await returnToFilterLauncher(page);
    await openFilterBucket(page, "archiveStatus");
    await clickFilterOption(page, "completionStatus", "finished");
    await page.waitForFunction(
      () =>
        document.getElementById("filterCount")?.textContent?.trim() === "1" &&
        !(document.getElementById("activeBrowseState")?.textContent || "").includes("Completion: Finished"),
    );
    await returnToFilterLauncher(page);
    await openFilterBucket(page, "storyType");
    await clickFilterOption(page, "formats", "full-cast");
    await page.waitForFunction(
      () => document.getElementById("filterCount")?.hidden === true && document.getElementById("activeBrowseState")?.hidden === true,
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("filterDropdown")?.hidden === true);
    await page.waitForFunction(
      (expectedCount) => document.querySelectorAll("#podcast-grid > .podcast-card-shell").length === expectedCount,
      baselineShells.length,
    );
    await page.waitForTimeout(320);

    const stableShells = await readStableGridState();
    const baselineLayout = toRelativeLayout(baselineShells);
    const stableLayout = toRelativeLayout(stableShells);
    assert.deepEqual(
      stableShells.map((shell) => shell.id),
      baselineShells.map((shell) => shell.id),
    );
    stableShells.forEach((shell, index) => {
      assert.equal(shell.position, "relative");
      assert.equal(shell.opacity, "1");
      assert.equal(shell.isEntering, false);
      assert.equal(shell.isExiting, false);
      assert.equal(shell.isFlipping, false);
      assert.ok(Math.abs(stableLayout[index].top - baselineLayout[index].top) <= 1);
      assert.ok(Math.abs(stableLayout[index].left - baselineLayout[index].left) <= 1);
    });
  } finally {
    await page.close();
  }
});

test("homepage most popular band renders a valid 4-card band and hides outside the default archive state", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });

  try {
    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    await page.locator("#popularGrid .popular-card").first().waitFor();

    const defaultState = await getMostPopularBandState(page);
    const uniqueCardIds = new Set(defaultState.cardIds);

    assert.equal(defaultState.sectionHidden, false);
    assert.equal(defaultState.cardIds.length, 4);
    assert.equal(uniqueCardIds.size, 4);
    assert.equal(defaultState.shellCount, 0);
    assert.equal(defaultState.previewCount, 0);
    defaultState.titles.forEach((title) => {
      assert.ok(title);
    });
    defaultState.hrefs.forEach((href, index) => {
      assert.equal(href, `/shows/${defaultState.cardIds[index]}`);
    });

    const gridCounts = await page.evaluate(
      (cardIds) =>
        cardIds.map((id) => ({
          id,
          count: document.querySelectorAll(`#podcast-grid .podcast-card-shell[data-podcast-id="${id}"]`).length,
        })),
      defaultState.cardIds,
    );
    gridCounts.forEach(({ count }) => {
      assert.equal(count, 1);
    });

    await page.locator("#search").fill("midnight");
    await page.waitForFunction(() => document.getElementById("mostPopular")?.hidden === true);

    await page.locator("#search").fill("");
    await page.waitForFunction(() => document.getElementById("mostPopular")?.hidden === false);

    await openFilterBucket(page, "archiveStatus");
    await page.evaluate(() => {
      document
        .querySelector('.filter-option[data-filter-group="completionStatus"][data-filter-value="finished"]')
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await page.waitForFunction(() => document.getElementById("mostPopular")?.hidden === true);

    await page.locator('.quick-filter[data-chip-filter="all"]').click();
    await page.waitForFunction(() => document.getElementById("mostPopular")?.hidden === false);

    await page.locator("#browseSort").selectOption("recently-updated");
    await page.waitForFunction(() => document.getElementById("mostPopular")?.hidden === true);

    await page.locator("#browseSort").selectOption("archive-order");
    await page.waitForFunction(() => document.getElementById("mostPopular")?.hidden === true);

    await gotoSmokePage(page, `${baseUrl}/?collection=${firstCollectionId}#archive`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.getElementById("mostPopular")?.hidden === true);
  } finally {
    await page.close();
  }
});

test("homepage most popular band keeps the hardcoded fallback when community summaries are unavailable", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });

  try {
    await page.route("**/api/popularity/scores", async (route) => {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "offline" }) });
    });
    await page.route("**/api/community/ratings/summary?*", async (route) => {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "offline" }),
      });
    });

    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    await waitForMostPopularBandIds(page, homeMostPopularIds);

    const fallbackState = await getMostPopularBandState(page);
    assert.equal(fallbackState.sectionHidden, false);
    assert.equal(fallbackState.sectionTitle, "Archive picks");
    assert.deepEqual(fallbackState.cardIds, homeMostPopularIds);
    assert.deepEqual(fallbackState.titles, homeMostPopularTitles);
  } finally {
    await page.close();
  }
});

test("homepage most popular band reorders by community rating volume and average", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });
  const summaryMap = {
    "midnight-burger": createSummary({ averageRating: 8.7, ratingCount: 12 }),
    derelict: createSummary({ averageRating: 9.4, ratingCount: 10 }),
    "were-alive": createSummary({ averageRating: 8.9, ratingCount: 10 }),
    "red-valley": createSummary({ averageRating: 9.8, ratingCount: 3 }),
  };
  const expectedIds = ["midnight-burger", "derelict", "were-alive", "red-valley"];

  try {
    await page.route("**/api/popularity/scores", async (route) => {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "offline" }) });
    });
    await page.route("**/api/community/ratings/summary?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(buildSummaryPayload(summaryMap, route.request().url())),
      });
    });

    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    await waitForMostPopularBandIds(page, expectedIds);

    const rankedState = await getMostPopularBandState(page);
    assert.deepEqual(rankedState.cardIds, expectedIds);
    assert.equal(rankedState.sectionTitle, "Popular in the archive");
  } finally {
    await page.close();
  }
});

test("homepage labels ranked shows with unranked fallback cards as archive picks", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });
  const summaryMap = {
    story: createSummary({ averageRating: 8.6, ratingCount: 7 }),
    "station-151": createSummary({ averageRating: 9.2, ratingCount: 3 }),
  };
  const expectedIds = ["story", "station-151", ...homeMostPopularIds].filter((id, index, ids) => ids.indexOf(id) === index).slice(0, 4);

  try {
    await page.route("**/api/popularity/scores", async (route) => {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "offline" }) });
    });
    await page.route("**/api/community/ratings/summary?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(buildSummaryPayload(summaryMap, route.request().url())),
      });
    });

    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    await waitForMostPopularBandIds(page, expectedIds);

    const mixedState = await getMostPopularBandState(page);
    assert.deepEqual(mixedState.cardIds, expectedIds);
    assert.equal(mixedState.sectionTitle, "Archive picks");
  } finally {
    await page.close();
  }
});

test("homepage most popular band fills remaining slots from popularity metadata before the hardcoded fallback", async () => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1400 },
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  const summaryMap = {
    story: createSummary({ averageRating: 8.6, ratingCount: 7 }),
    "station-151": createSummary({ averageRating: 9.2, ratingCount: 3 }),
  };
  const expectedIds = ["story", "station-151", "impact-winter", "ars-paradoxica"];

  try {
    await context.route("**/api/popularity/scores", async (route) => {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "offline" }) });
    });
    await context.route("**/data/search-index.json*", async (route) => {
      const records = showFixtures.map((show) => {
        if (show.id === "impact-winter") {
          return {
            ...show,
            popularity: { ...(show.popularity || {}), score: 98 },
          };
        }

        if (show.id === "ars-paradoxica") {
          return {
            ...show,
            popularity: { ...(show.popularity || {}), score: 97 },
          };
        }

        return show;
      });

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(records),
      });
    });

    await context.route("**/api/community/ratings/summary?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(buildSummaryPayload(summaryMap, route.request().url())),
      });
    });

    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    await waitForMostPopularBandIds(page, expectedIds);

    const rankedState = await getMostPopularBandState(page);
    assert.deepEqual(rankedState.cardIds, expectedIds);
    assert.equal(rankedState.sectionTitle, "Popular in the archive");
  } finally {
    await context.close();
  }
});

test("homepage popular band uses full-catalogue popularity scores before community or hardcoded fallbacks", async () => {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1400 },
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  const winners = showFixtures.slice(-4).reverse();
  const winnerIds = winners.map((show) => show.id);
  const scoreMap = Object.fromEntries(showFixtures.map((show) => [show.id, 1]));
  winners.forEach((show, index) => {
    scoreMap[show.id] = 100 - index;
  });
  let popularityRequests = 0;

  try {
    assert.ok(showFixtures.findIndex((show) => show.id === winnerIds[0]) >= 100);
    await context.route("**/api/popularity/scores", async (route) => {
      popularityRequests += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ scores: scoreMap }),
      });
    });
    await context.route("**/api/community/ratings/summary?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(buildSummaryPayload({
          "midnight-burger": createSummary({ averageRating: 10, ratingCount: 500 }),
        }, route.request().url())),
      });
    });

    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    await waitForMostPopularBandIds(page, winnerIds);

    const rankedState = await getMostPopularBandState(page);
    assert.ok(popularityRequests > 0);
    assert.deepEqual(rankedState.cardIds, winnerIds);
    assert.equal(rankedState.sectionTitle, "Popular in the archive");
  } finally {
    await context.close();
  }
});

test("homepage most popular band uses 4-up on desktop and 2-up at narrower widths", async () => {
  const desktopPage = await browser.newPage({ viewport: { width: 1440, height: 1400 } });

  try {
    await gotoSmokePage(desktopPage, `${baseUrl}/`, { waitUntil: "networkidle" });
    await desktopPage.locator("#popularGrid .popular-card").first().waitFor();

    const desktopLayout = await desktopPage.evaluate(() =>
      Array.from(document.querySelectorAll("#popularGrid .popular-card")).map((card) => {
        const rect = card.getBoundingClientRect();
        return { top: Math.round(rect.top), left: Math.round(rect.left) };
      }),
    );

    assert.equal(countDistinctRows(desktopLayout), 1);
    assert.ok(desktopLayout[1].left > desktopLayout[0].left);
    assert.ok(desktopLayout[2].left > desktopLayout[1].left);
    assert.ok(desktopLayout[3].left > desktopLayout[2].left);
  } finally {
    await desktopPage.close();
  }

  const tabletPage = await browser.newPage({ viewport: { width: 980, height: 1400 } });

  try {
    await gotoSmokePage(tabletPage, `${baseUrl}/`, { waitUntil: "networkidle" });
    await tabletPage.locator("#popularGrid .popular-card").first().waitFor();

    const tabletLayout = await tabletPage.evaluate(() =>
      Array.from(document.querySelectorAll("#popularGrid .popular-card")).map((card) => {
        const rect = card.getBoundingClientRect();
        return { top: Math.round(rect.top), left: Math.round(rect.left) };
      }),
    );

    assert.equal(countDistinctRows(tabletLayout), 2);
    assert.ok(Math.abs(tabletLayout[0].top - tabletLayout[1].top) <= 8);
    assert.ok(tabletLayout[2].top > tabletLayout[0].top + 8);
  } finally {
    await tabletPage.close();
  }

  const mobilePage = await browser.newPage({ viewport: { width: 390, height: 1400 } });

  try {
    await gotoSmokePage(mobilePage, `${baseUrl}/`, { waitUntil: "networkidle" });
    await mobilePage.locator("#popularGrid .popular-card").first().waitFor();

    const mobileLayout = await mobilePage.evaluate(() =>
      Array.from(document.querySelectorAll("#popularGrid .popular-card")).map((card) => {
        const rect = card.getBoundingClientRect();
        return { top: Math.round(rect.top), left: Math.round(rect.left) };
      }),
    );

    assert.equal(countDistinctRows(mobileLayout), 2);
    assert.ok(Math.abs(mobileLayout[0].top - mobileLayout[1].top) <= 8);
    assert.ok(mobileLayout[1].left > mobileLayout[0].left);
    assert.ok(mobileLayout[2].top > mobileLayout[0].top + 8);
    assert.ok(Math.abs(mobileLayout[2].top - mobileLayout[3].top) <= 8);
  } finally {
    await mobilePage.close();
  }
});

test("back-to-top stays out of browse and show reading paths across desktop and narrow widths", async () => {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    hasTouch: true,
    reducedMotion: "reduce",
  });
  const widths = [1440, 1024, 600, 390, 375, 360];
  const routes = ["/", `/shows/${encodeURIComponent(firstShowId)}`];

  try {
    for (const route of routes) {
      for (const width of widths) {
        await page.setViewportSize({ width, height: width <= 600 ? 844 : 900 });
        await gotoSmokePage(page, `${baseUrl}${route}`, { waitUntil: "networkidle" });
        await page.evaluate(() => window.scrollTo({ top: 900, behavior: "instant" }));
        await page.waitForFunction(() => window.scrollY > 420);
        if (width <= 959) {
          await page.waitForFunction(
            () => document.getElementById("backToTop")?.classList.contains("is-mobile-reading-hidden"),
            undefined,
            { timeout: 3_000 },
          );
          await page.waitForFunction(
            () => {
              const button = document.getElementById("backToTop");
              return button && Number.parseFloat(getComputedStyle(button).opacity) === 0;
            },
            undefined,
            { timeout: 3_000 },
          );
        } else {
          await page.waitForFunction(
            () => {
              const button = document.getElementById("backToTop");
              return button && Number.parseFloat(getComputedStyle(button).opacity) > 0;
            },
            undefined,
            { timeout: 3_000 },
          );
        }

        const state = await page.locator("#backToTop").evaluate((button) => ({
          hiddenForReading: button.classList.contains("is-mobile-reading-hidden"),
          opacity: Number.parseFloat(getComputedStyle(button).opacity) || 0,
          visibility: getComputedStyle(button).visibility,
          pointerEvents: getComputedStyle(button).pointerEvents,
        }));

        if (width <= 959) {
          assert.equal(state.hiddenForReading, true, `${route} at ${width}px should hide the floating control while scrolling down`);
          assert.equal(state.opacity, 0, `${route} at ${width}px should not cover browse content`);
          assert.equal(state.pointerEvents, "none", `${route} at ${width}px should not intercept card controls`);
          assert.notEqual(state.visibility, "hidden", `${route} at ${width}px keeps the control available to keyboard focus`);
        } else {
          assert.equal(state.hiddenForReading, false, `${route} at ${width}px keeps desktop back-to-top behavior`);
          assert.ok(state.opacity > 0);
        }

        if (route === "/" && width === 390) {
          const button = page.locator("#backToTop");
          await button.focus();
          assert.equal(await button.evaluate((node) => document.activeElement === node), true);
          await page.waitForFunction(
            () => Number.parseFloat(getComputedStyle(document.querySelector("#backToTop")).opacity) > 0,
            undefined,
            { timeout: 3_000 },
          );
          await button.press("Enter");
          await page.waitForFunction(() => window.scrollY <= 1);
        }
      }
    }
  } finally {
    await page.close();
  }
});

test("show hero keeps alternate listening services discoverable on desktop and mobile", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });

  try {
    await gotoSmokePage(page, `${baseUrl}/shows/derelict`, { waitUntil: "networkidle" });
    const providerGroup = page.getByRole("group", { name: "More ways to listen" });
    await providerGroup.waitFor({ state: "visible" });
    assert.equal(await page.getByRole("link", { name: "Listen on Spotify" }).count(), 1);
    assert.equal(await page.getByRole("link", { name: "Open the official website" }).count(), 1);
    assert.equal(await page.getByRole("link", { name: "Open the RSS feed" }).count(), 1);
    assert.equal(await providerGroup.locator("a").count(), 3, "the primary Apple URL and duplicate provider URLs are omitted");

    const desktop = await page.evaluate(() => {
      const primary = document.querySelector(".detail-listen-action");
      const row = document.querySelector(".detail-listen-alternates");
      const primaryRect = primary?.getBoundingClientRect();
      const rowRect = row?.getBoundingClientRect();
      return {
        primaryBottom: primaryRect?.bottom || 0,
        primaryHeight: primaryRect?.height || 0,
        rowTop: rowRect?.top || 0,
        alternateHeights: Array.from(row?.querySelectorAll("a") || []).map((link) => link.getBoundingClientRect().height),
        hrefs: Array.from(row?.querySelectorAll("a") || []).map((link) => link.href),
        primaryHref: primary?.href || "",
      };
    });
    assert.ok(desktop.rowTop >= desktop.primaryBottom, "alternates sit below the dominant primary listening action");
    assert.ok(desktop.primaryHeight >= Math.max(...desktop.alternateHeights));
    assert.equal(new Set(desktop.hrefs).size, desktop.hrefs.length);
    assert.ok(desktop.hrefs.every((href) => href && href !== desktop.primaryHref));

    await page.setViewportSize({ width: 390, height: 844 });
    const mobile = await providerGroup.evaluate((group) => {
      const row = group.getBoundingClientRect();
      return {
        rowLeft: row.left,
        rowRight: row.right,
        alternateBounds: Array.from(group.querySelectorAll("a")).map((link) => {
          const rect = link.getBoundingClientRect();
          return { left: rect.left, right: rect.right, height: rect.height };
        }),
        scrollWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
      };
    });
    assert.ok(mobile.rowLeft >= 0 && mobile.rowRight <= 390);
    assert.ok(mobile.alternateBounds.every((bounds) => bounds.height >= 44 && bounds.left >= 0 && bounds.right <= 390));
    assert.ok(mobile.scrollWidth <= mobile.viewportWidth + 1, "the provider row does not cause horizontal page overflow");
  } finally {
    await page.close();
  }
});

test("show search stays usable when homepage collection data is unavailable", async () => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  const targetShow = showFixtures.find((show) => show.title === "Midnight Burger");
  assert.ok(targetShow, "the fixture includes Midnight Burger for the search regression");

  try {
    await context.route("**/data/collections.json*", async (route) => {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "unavailable" }) });
    });
    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "networkidle" });
    await waitForHydratedHomeLayout(page);

    assert.equal(await page.locator("#filterToggle").isDisabled(), false);
    assert.equal(await page.locator("#search").isDisabled(), false);
    assert.equal(await page.locator("#collectionDataUnavailableNote").isVisible(), true);
    assert.equal(await page.locator("#collectionDataUnavailableNote").getAttribute("role"), "status");
    assert.equal(await page.locator("#collectionDataUnavailableNote").getAttribute("aria-live"), "polite");
    assert.match(await page.locator("#collectionDataUnavailableNote").innerText(), /collections are temporarily unavailable/i);
    assert.notEqual(await page.locator("#homeCollectionCount").innerText(), "0", "the outage must not be reported as an empty catalogue");
    assert.equal(await page.locator("#collections").isHidden(), true);
    assert.equal(await page.locator("#favoriteRoutes").isHidden(), true);

    await page.locator("#search").fill("midnight burger");
    const targetCard = page.locator(`#podcast-grid a[data-discovery-show-id="${targetShow.id}"]:visible`).first();
    await targetCard.waitFor({ state: "visible" });
    assert.match(await targetCard.innerText(), /Midnight Burger/i);
    assert.equal(await page.locator("#filterToggle").isDisabled(), false);
  } finally {
    await page.close();
    await context.close();
  }
});

test("homepage reports a search-index failure without waiting for slow collections", async () => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  let markCollectionsRequested;
  const collectionsRequested = new Promise((resolve) => {
    markCollectionsRequested = resolve;
  });
  let releaseCollections;
  const collectionsGate = new Promise((resolve) => {
    releaseCollections = resolve;
  });
  let collectionResponseReleased = false;

  try {
    await context.route("**/data/search-index.json*", async (route) => {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "unavailable" }) });
    });
    await context.route("**/data/collections.json*", async (route) => {
      markCollectionsRequested();
      await collectionsGate;
      collectionResponseReleased = true;
      await route.continue();
    });
    await gotoSmokePage(page, `${baseUrl}/`, { waitUntil: "domcontentloaded", waitForAppReady: false });
    await collectionsRequested;
    await page.waitForFunction(
      () => /could not load right now|archive data could not load/i.test(document.getElementById("resultsSummary")?.textContent || ""),
      undefined,
      { timeout: 2_000 },
    );
    assert.equal(collectionResponseReleased, false, "the error state renders while the collections request is still pending");
  } finally {
    releaseCollections();
    await page.close();
    await context.close();
  }
});

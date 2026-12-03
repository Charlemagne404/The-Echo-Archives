import { DEFAULT_SOCIAL_IMAGE, HOME_CARD_HOVER_EXPAND_ENABLED, HOME_FAVORITE_ROUTE_IDS, archiveSearch } from "../constants.js";
import { createDebouncedHistoryCommit } from "../discovery-history.js";
import { createScrollRestoration } from "../scroll-restoration.js";
import {
  applyArchiveStats,
  buildCollectionMap,
  buildShowMap,
  getArchiveStats,
  getFilterMenuBuckets,
  getQuickFilters,
  getStructuredFilterGroups,
  getVisibleFilterTags,
} from "../data.js";
import { initializeHomePreviewController } from "../home-preview.js";
import { buildWebsiteStructuredData } from "../structured-data.js";
import { BRAND_DESCRIPTOR, DEFAULT_SEO_DESCRIPTION } from "../seo.js";
import { updateDocumentMetadata } from "../utils.js";
import { renderCollectionsRail } from "./home/collections.js";
import { loadHomePageData, renderCollectionsAvailabilityNote } from "./home/data-load.js";
import { getHomeElements } from "./home/elements.js";
import { getActiveBrowseDescriptors, renderQuickFilters } from "./home/filters.js";
import { createHomeBrowseModeController } from "./home/filter-controls.js";
import { createHomeFilterSurfaceController } from "./home/filter-surfaces.js";
import { getHomeGridLayoutBucket } from "./home/layout.js";
import { renderHomeLoadingState, setBrowseControlsDisabled } from "./home/loading.js";
import { createMostPopularController } from "./home/most-popular.js";
import { buildArchiveCardShellsById, hasPrerenderedHomeContent } from "./home/prerender.js";
import { createRecentlyAddedController } from "./home/recently-added.js";
import { createHomeResultsController } from "./home/results.js";
import { syncResultsSurfaceVisibility } from "./home/results-motion.js";
import { createHomeSearchPerformanceCache } from "./home/search-cache.js";
import { createHomeState, hasMeaningfulHomeState } from "./home/state.js";
import { createStickyBrowseController } from "./home/sticky-search.js";
import { createStickyBrowseVisibilityController } from "./home/sticky-visibility.js";
import { seedHomeStateFromParams } from "./home/url-state.js";
import { createHomePersonalContext } from "./home/personal-context.js";
import { createHomeSortController } from "./home/sort-controller.js";
import { initializeHomeLibraryView } from "./home/library-view.js";
import { createHomeDiscoveryAnalytics } from "./home/analytics.js";

const SHOW_HOME_RECENTLY_ADDED_BAND = true;

export async function initializeHomePage() {
  const elements = getHomeElements();
  if (!elements) {
    return;
  }
  setBrowseControlsDisabled(elements, true);
  const hasPrerenderedHome = hasPrerenderedHomeContent(elements);
  if (!hasPrerenderedHome) {
    renderHomeLoadingState(elements);
  }
  const scrollRestoration = createScrollRestoration();
  scrollRestoration.enable();

  const [shows, collections, runtimeEvidencePromise, collectionsAvailable] = await loadHomePageData(elements);
  if (!shows || !collections) return;
  const showMap = buildShowMap(shows);

  updateDocumentMetadata({
    title: BRAND_DESCRIPTOR,
    description: DEFAULT_SEO_DESCRIPTION,
    path: "/",
    image: DEFAULT_SOCIAL_IMAGE,
    structuredData: buildWebsiteStructuredData(DEFAULT_SEO_DESCRIPTION),
  });
  applyArchiveStats("home", getArchiveStats(shows, collections), {
    preserveCollectionMetadata: !collectionsAvailable,
  });
  renderCollectionsAvailabilityNote(elements, collectionsAvailable);

  const filterTags = getVisibleFilterTags(shows);
  const structuredFilterGroups = getStructuredFilterGroups(shows);
  const filterMenuBuckets = getFilterMenuBuckets(structuredFilterGroups);
  const quickFilters = getQuickFilters(filterTags);
  const featuredCollections = collections.filter((collection) => collection.featured);
  const publishedShows = shows.filter((show) => show.status === "published");
  const collectionsById = buildCollectionMap(collections);
  const favoriteCollections = HOME_FAVORITE_ROUTE_IDS.map((collectionId) => collectionsById.get(collectionId)).filter(Boolean);
  const searchPerformanceCache = createHomeSearchPerformanceCache({ shows, archiveSearch, collections, runtimeEvidencePromise });
  const personalContextController = createHomePersonalContext(runtimeEvidencePromise);
  const filterGroupsById = new Map(structuredFilterGroups.map((group) => [group.id, group]));
  const filterOptionsByGroup = new Map(
    structuredFilterGroups.map((group) => [group.id, new Map(group.options.map((option) => [option.id, option.label]))]),
  );
  const state = createHomeState(structuredFilterGroups);
  seedHomeStateFromParams({ state, shows, collectionsById, structuredFilterGroups });
  const searchInputs = [elements.searchInput, elements.stickySearchInput];
  const homeAnalytics = createHomeDiscoveryAnalytics({ state, publishedShows });

  const previewMode = HOME_CARD_HOVER_EXPAND_ENABLED ? "inline-expand" : "";
  const previewController = HOME_CARD_HOVER_EXPAND_ENABLED
    ? initializeHomePreviewController({ archiveGrid: elements.archiveGrid, archiveSection: elements.archiveSection })
    : { closeActivePreview() {} };
  const archiveCardShellsById = buildArchiveCardShellsById({
    shows,
    archiveGrid: elements.archiveGrid,
    previewMode,
  });
  const syncCollectionSectionVisibility = (section, sectionCollections, shouldShowMostPopular) => {
    section.hidden = sectionCollections.length === 0 || !shouldShowMostPopular;
  };
  const recentlyAddedController = createRecentlyAddedController({
    publishedShows,
    recentlyAddedSection: elements.recentlyAddedSection,
    recentlyAddedGrid: elements.recentlyAddedGrid,
    state,
  });
  const mostPopularController = createMostPopularController({
    showMap,
    publishedShows,
    popularSection: elements.popularSection,
    popularGrid: elements.popularGrid,
    state,
    onVisibilityChange: (shouldShowMostPopular) => {
      const keepPublicCollectionsVisible = state.homeViewMode === "my-shows"
        && !state.query
        && Object.values(state.filters).every((values) => values.size === 0)
        && !state.selectedCollectionId
        && ["recently-saved", "popular"].includes(state.librarySortMode);
      const showBrowseRails = shouldShowMostPopular || keepPublicCollectionsVisible;
      syncResultsSurfaceVisibility(elements.popularSection, shouldShowMostPopular, {
        openDurationMs: 250,
        closeDurationMs: 180,
        enterOffsetY: 16,
      });
      syncCollectionSectionVisibility(elements.favoriteRoutesSection, favoriteCollections, showBrowseRails);
      syncCollectionSectionVisibility(elements.collectionsSection, featuredCollections, showBrowseRails);
      recentlyAddedController.setVisible(SHOW_HOME_RECENTLY_ADDED_BAND && showBrowseRails);
      return true;
    },
  });
  let collectionCarouselControls = null;
  let favoriteRoutesCarouselControls = null;
  let searchRenderTimer = 0;
  let searchHistoryCommit = null;
  let homeSortController = null;
  let commitPendingSearchHistory = () => false;
  if (elements.activeBrowseClear) {
    elements.activeBrowseClear.hidden = true;
  }
  let filterSurfaceController;

  const syncSearchInputs = (nextValue, sourceInput = null) => {
    searchInputs.forEach((input) => {
      if (input !== sourceInput && input.value !== nextValue) {
        input.value = nextValue;
      }
    });
  };

  const clearAllFilters = () => {
    homeSortController?.cancelPendingChanges();
    if (searchRenderTimer) {
      window.clearTimeout(searchRenderTimer);
      searchRenderTimer = 0;
    }
    searchHistoryCommit?.cancel();
    const activeFilterCount = homeAnalytics.getActiveFilterCount();
    const hadSearch = Boolean(state.query.trim());
    const hadMeaningfulState = hasMeaningfulHomeState(state);
    homeAnalytics.recordFilterClear({
      clearScope: "all",
      count: activeFilterCount,
      hadSearch,
    });
    Object.values(state.filters).forEach((values) => values.clear());
    state.selectedCollectionId = "";
    state.sortMode = "popular";
    state.sortModeExplicit = false;
    state.query = "";
    syncSearchInputs("");
    filterSurfaceController?.renderAll();
    scheduleHomeResults("explicit", hadMeaningfulState ? "push" : "replace");
  };

  const clearBucketFilters = (bucketId) => {
    const bucket = filterMenuBuckets.find((entry) => entry.id === bucketId);
    if (!bucket) {
      return;
    }

    commitPendingSearchHistory();
    const hadMeaningfulState = Boolean(
      state.selectedCollectionId || bucket.groups.some((group) => (state.filters[group.id]?.size || 0) > 0),
    );
    const hadSearch = Boolean(state.query.trim());
    bucket.groups.forEach((group) => {
      const selectedCount = state.filters[group.id]?.size || 0;
      if (selectedCount > 0) {
        homeAnalytics.recordFilterClear({
          clearScope: "group",
          filterGroup: group.id,
          count: selectedCount,
          hadSearch,
        });
      }
      state.filters[group.id]?.clear();
    });
    state.selectedCollectionId = "";
    scheduleHomeResults("explicit", hadMeaningfulState ? "push" : "replace");
  };

  const toggleFilter = (groupId, filterId) => {
    const selectedValues = state.filters[groupId];
    if (!selectedValues) {
      return;
    }

    commitPendingSearchHistory();
    const action = selectedValues.has(filterId) ? "removed" : "added";
    if (action === "removed") {
      selectedValues.delete(filterId);
    } else {
      selectedValues.add(filterId);
    }

    homeAnalytics.recordFilterChange(groupId, action, filterId);
    state.selectedCollectionId = "";
    scheduleHomeResults("explicit", "push");
  };

  const getSelectedCollection = () => (state.selectedCollectionId ? collectionsById.get(state.selectedCollectionId) : null);
  const removeFilter = (groupId, value) => {
    commitPendingSearchHistory();
    state.filters[groupId]?.delete(value);
  };
  const getDescriptors = () =>
    getActiveBrowseDescriptors({
      filters: state.filters,
      structuredFilterGroups,
      filterOptionsByGroup,
      filterGroupsById,
      removeFilter,
    });

  filterSurfaceController = createHomeFilterSurfaceController({
    elements,
    filters: state.filters,
    filterMenuBuckets,
    filterOptionsByGroup,
    onToggleFilter: toggleFilter,
    onClearBucketFilters: clearBucketFilters,
  });
  const stickyBrowseController = createStickyBrowseController({
    elements,
    state,
    stickyFilterDropdownController: filterSurfaceController.stickyFilterDropdownController,
  });
  const { commitCurrentUrlState, renderHomeResults, restoreHomeResults, scheduleHomeResults } = createHomeResultsController({
    archiveCardShellsById,
    elements,
    filterMenuBuckets,
    filterOptionsByGroup,
    getDescriptors,
    getSelectedCollection,
    collectionsAvailable,
    mostPopularController,
    recentlyAddedController,
    previewController,
    searchPerformanceCache,
    shows,
    state,
    stickyBrowseController,
    getPersonalContext: () => state.homeViewMode === "my-shows"
      ? { enabled: false, entries: [] }
      : personalContextController.getCurrentContext(),
    onBeforeUrlSync: ({ changeReason } = {}) => changeReason !== "live-search" && scrollRestoration.save(),
    onResultsRendered: homeAnalytics.onResultsRendered,
  });
  personalContextController.subscribe(() => scheduleHomeResults("personal-context"));

  searchHistoryCommit = createDebouncedHistoryCommit({
    onCommit: () => commitCurrentUrlState(),
  });
  commitPendingSearchHistory = () => searchHistoryCommit.commitNow();
  homeSortController = createHomeSortController({
    elements,
    publishedShows,
    state,
    commitPendingSearchHistory,
    scheduleHomeResults,
  });
  const browseModeController = createHomeBrowseModeController({
    browseModesRoot: elements.browseModesRoot,
    state,
    homeSortController,
    scheduleHomeResults,
  });
  const renderBrowseSort = browseModeController.render;
  const stickyBrowseVisibilityController = createStickyBrowseVisibilityController({
    elements,
    state,
    stickyBrowseController,
    stickyFilterDropdownController: filterSurfaceController.stickyFilterDropdownController,
  });

  filterSurfaceController.renderAll();
  renderQuickFilters({
    quickFiltersRoot: elements.quickFiltersRoot,
    quickFilters,
    onClearAllFilters: clearAllFilters,
    onToggleTagFilter: (tagId) => {
      state.selectedCollectionId = "";
      toggleFilter("tags", tagId);
    },
  });
  renderBrowseSort();
  recentlyAddedController.render();
  mostPopularController.renderMostPopularSection();
  void mostPopularController.resolveMostPopularShows();
  favoriteRoutesCarouselControls = renderCollectionsRail({
    featuredCollections: favoriteCollections,
    showMap,
    collectionsSection: elements.favoriteRoutesSection,
    collectionCarousel: elements.favoriteRoutesCarousel,
    collectionViewport: elements.favoriteRoutesViewport,
    collectionGrid: elements.favoriteRoutesGrid,
    collectionPrev: elements.favoriteRoutesPrev,
    collectionNext: elements.favoriteRoutesNext,
    currentControls: favoriteRoutesCarouselControls,
  });
  collectionCarouselControls = renderCollectionsRail({
    featuredCollections,
    showMap,
    collectionsSection: elements.collectionsSection,
    collectionCarousel: elements.collectionCarousel,
    collectionViewport: elements.collectionViewport,
    collectionGrid: elements.collectionGrid,
    collectionPrev: elements.collectionPrev,
    collectionNext: elements.collectionNext,
    currentControls: collectionCarouselControls,
  });
  syncSearchInputs(state.query);
  stickyBrowseController.syncStickySearchMode();
  initializeHomeLibraryView({
    controlsRoot: elements.libraryControlsRoot,
    archiveSection: elements.archiveSection,
    state,
    renderBrowseSort,
    scheduleHomeResults,
  });
  await homeSortController.initialize();
  renderHomeResults("initial");
  document.body.dataset.homePopularityReady = "true";
  document.dispatchEvent(new Event("echo:home-popularity-ready"));

  const handleSearchInput = (event) => {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) {
      return;
    }

    if (input === elements.stickySearchInput) {
      stickyBrowseController.markExpanded();
    }
    syncSearchInputs(input.value, input);
    const nextQuery = input.value.trim();
    if (nextQuery !== state.query) {
      scrollRestoration.save();
      state.query = nextQuery;
      searchHistoryCommit?.schedule();
    }
    stickyBrowseVisibilityController.sync();
    if (searchRenderTimer) {
      window.clearTimeout(searchRenderTimer);
    }
    searchRenderTimer = window.setTimeout(() => {
      searchRenderTimer = 0;
      scheduleHomeResults("live-search");
    }, 150);
  };

  searchInputs.forEach((input) => {
    input.addEventListener("input", handleSearchInput);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        searchHistoryCommit?.commitNow();
      }
    });
  });

  elements.stickySearchToggle.addEventListener("click", stickyBrowseController.handleStickySearchToggle);

  filterSurfaceController.bindToggles();
  stickyBrowseVisibilityController.bind();

  // Close on pointerdown so inside clicks are classified before the menu rerenders.
  document.addEventListener("pointerdown", (event) => {
    filterSurfaceController.closeOnOutsidePointerDown(event);
    stickyBrowseVisibilityController.queueSync();
  });

  document.addEventListener("keydown", (event) => {
    if (filterSurfaceController.closeOnEscape(event)) {
      stickyBrowseVisibilityController.queueSync();
      return;
    }

    if (
      event.key === "Escape" &&
      !state.query &&
      stickyBrowseController.isStickySearchFocused() &&
      elements.stickyBrowseBar.dataset.mode === "expanded"
    ) {
      event.preventDefault();
      stickyBrowseController.collapseStickySearch({ returnFocus: true });
    }
  });

  elements.filterClear?.addEventListener("click", clearAllFilters);
  elements.stickyFilterClear?.addEventListener("click", clearAllFilters);
  elements.noResultsMount?.addEventListener("click", (event) => {
    if (event.target.closest("#clearResultsState")) clearAllFilters();
  });
  elements.activeBrowseClear?.addEventListener("click", clearAllFilters);
  stickyBrowseVisibilityController.observe();

  window.addEventListener("popstate", () => {
    homeSortController?.cancelPendingChanges();
    searchHistoryCommit?.cancel();
    if (searchRenderTimer) {
      window.clearTimeout(searchRenderTimer);
      searchRenderTimer = 0;
    }
    seedHomeStateFromParams({ state, shows, collectionsById, structuredFilterGroups });
    syncSearchInputs(state.query);
    filterSurfaceController.renderAll();
    stickyBrowseController.syncStickySearchMode();
    restoreHomeResults();
    stickyBrowseVisibilityController.sync();
    scrollRestoration.restore({ force: true });
  });

  window.addEventListener("resize", () => {
    previewController.closeActivePreview({ immediate: true });
    favoriteRoutesCarouselControls?.refresh();
    collectionCarouselControls?.refresh();
    const nextGridLayoutBucket = getHomeGridLayoutBucket();
    if (state.gridLayoutBucket !== nextGridLayoutBucket) {
      state.gridLayoutBucket = nextGridLayoutBucket;
      renderHomeResults("layout-change");
    }
    stickyBrowseController.syncStickySearchMode();
    stickyBrowseVisibilityController.sync();
  });

  setBrowseControlsDisabled(elements, false);
}

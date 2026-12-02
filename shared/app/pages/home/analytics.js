import { archiveSearch } from "../../constants.js";
import {
  bucketDiscoveryClearedFilterCount,
  bucketDiscoveryFilterCount,
  bucketDiscoveryResultCount,
  trackDiscoveryEvent,
} from "../../discovery-analytics.js";
import { getHomeFilterStateSignature } from "./state.js";

export function createHomeDiscoveryAnalytics({ state, publishedShows }) {
  const homeAnalytics = {
    hasRendered: false,
    previousResultCountBucket: "unknown",
    lastResultCount: 0,
    seenSearchStates: new Set(),
    pendingFilterChanges: [],
    pendingClears: [],
    searchAnalyticsTimer: 0,
    pendingSearch: null,
  };

  const getActiveFilterCount = () =>
    Object.values(state.filters).reduce((count, values) => count + values.size, 0) + Number(Boolean(state.selectedCollectionId));

  const recordFilterClear = ({ clearScope = "all", filterGroup = "", count, hadSearch }) => {
    if (count <= 0 && !hadSearch) return;
    homeAnalytics.pendingClears.push({
      clearScope,
      filterGroup,
      count: Math.max(1, count),
      hadSearch,
      resultCountBefore: homeAnalytics.lastResultCount,
    });
  };

  const recordFilterChange = (groupId, action, filterValue) => {
    homeAnalytics.pendingFilterChanges.push({ groupId, action, filterValue });
  };

  const clearPendingEvents = () => {
    homeAnalytics.pendingSearch = null;
    if (homeAnalytics.searchAnalyticsTimer) window.clearTimeout(homeAnalytics.searchAnalyticsTimer);
    homeAnalytics.searchAnalyticsTimer = 0;
    homeAnalytics.pendingFilterChanges.splice(0);
    homeAnalytics.pendingClears.splice(0);
  };

  const onResultsRendered = ({ changeReason, resultCount }) => {
    if (state.homeViewMode === "my-shows" || state.suppressNextHomeAnalytics === true) {
      clearPendingEvents();
      homeAnalytics.lastResultCount = resultCount;
      homeAnalytics.previousResultCountBucket = bucketDiscoveryResultCount(resultCount);
      homeAnalytics.hasRendered = true;
      if (state.homeViewMode !== "my-shows") state.suppressNextHomeAnalytics = false;
      return;
    }

    const resultCountBucket = bucketDiscoveryResultCount(resultCount);
    const activeFilterCount = getActiveFilterCount();
    const recoveryContext = homeAnalytics.previousResultCountBucket === "0"
      ? "after_zero_results"
      : homeAnalytics.hasRendered ? "none" : "unknown";

    if (changeReason === "history-restore") {
      clearPendingEvents();
      homeAnalytics.lastResultCount = resultCount;
      homeAnalytics.previousResultCountBucket = resultCountBucket;
      homeAnalytics.hasRendered = true;
      return;
    }

    if (state.query.trim()) {
      homeAnalytics.pendingSearch = {
        signature: getHomeFilterStateSignature(state),
        query: state.query,
        resultCountBucket,
        activeFilterCountBucket: bucketDiscoveryFilterCount(activeFilterCount),
        recoveryContext,
      };
      if (homeAnalytics.searchAnalyticsTimer) window.clearTimeout(homeAnalytics.searchAnalyticsTimer);
      homeAnalytics.searchAnalyticsTimer = window.setTimeout(() => {
        homeAnalytics.searchAnalyticsTimer = 0;
        const pendingSearch = homeAnalytics.pendingSearch;
        homeAnalytics.pendingSearch = null;
        if (!pendingSearch || homeAnalytics.seenSearchStates.has(pendingSearch.signature)) return;
        homeAnalytics.seenSearchStates.add(pendingSearch.signature);
        const queryShape = archiveSearch.classifyQueryShape(publishedShows, pendingSearch.query);
        trackDiscoveryEvent("Search Used", {
          discovery_surface: "home_archive",
          query_kind: queryShape.queryKind,
          structured_clause_group: queryShape.structuredClauseGroup,
          result_count_bucket: pendingSearch.resultCountBucket,
          active_filter_count_bucket: pendingSearch.activeFilterCountBucket,
          recovery_context: pendingSearch.recoveryContext,
        });
      }, 350);
    } else {
      homeAnalytics.pendingSearch = null;
      if (homeAnalytics.searchAnalyticsTimer) window.clearTimeout(homeAnalytics.searchAnalyticsTimer);
      homeAnalytics.searchAnalyticsTimer = 0;
    }

    homeAnalytics.pendingFilterChanges.splice(0).forEach(({ groupId, action, filterValue }) => {
      trackDiscoveryEvent("Filter Changed", {
        discovery_surface: "home_archive",
        filter_group: groupId,
        filter_action: action,
        filter_value: archiveSearch.normalizeTag(filterValue),
        active_filter_count_bucket: bucketDiscoveryFilterCount(activeFilterCount),
        result_count_bucket: resultCountBucket,
        recovery_context: recoveryContext,
      });
    });

    homeAnalytics.pendingClears.splice(0).forEach(({ clearScope, filterGroup, count, hadSearch, resultCountBefore }) => {
      const props = {
        discovery_surface: "home_archive",
        clear_scope: clearScope,
        cleared_filter_count_bucket: bucketDiscoveryClearedFilterCount(count),
        had_search: hadSearch,
        result_count_bucket_before: bucketDiscoveryResultCount(resultCountBefore),
      };
      if (clearScope === "group") props.filter_group = filterGroup;
      trackDiscoveryEvent("Filters Cleared", props);
    });

    homeAnalytics.lastResultCount = resultCount;
    homeAnalytics.previousResultCountBucket = resultCountBucket;
    homeAnalytics.hasRendered = true;
  };

  return { getActiveFilterCount, onResultsRendered, recordFilterChange, recordFilterClear };
}

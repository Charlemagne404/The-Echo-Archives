const MY_SHOW_STATUSES = new Set(["saved", "listening", "finished", "dropped"]);

export function getEligibleLibraryShowIds(state) {
  if (state.homeViewMode !== "my-shows") return null;
  const runtimeState = state.libraryRuntimeState;
  if (runtimeState?.loading || !runtimeState?.storageAvailable || !Array.isArray(runtimeState.entries)) return new Set();
  const selectedStatuses = state.libraryStatusFilters instanceof Set ? state.libraryStatusFilters : MY_SHOW_STATUSES;
  return new Set(runtimeState.entries
    .filter((entry) => MY_SHOW_STATUSES.has(entry.state) && selectedStatuses.has(entry.state))
    .map((entry) => entry.showId));
}

export function sortShowsByRecentlySaved(shows, entriesById) {
  return [...shows].sort((left, right) => {
    const leftTime = Date.parse(entriesById?.get(left.id)?.createdAt || "") || 0;
    const rightTime = Date.parse(entriesById?.get(right.id)?.createdAt || "") || 0;
    return rightTime - leftTime || String(left.title || "").localeCompare(String(right.title || ""), "en", { sensitivity: "base" });
  });
}

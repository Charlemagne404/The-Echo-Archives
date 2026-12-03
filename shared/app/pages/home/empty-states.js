import { ARCHIVIST_ENABLED } from "../../constants.js";
import { createCollectionHref } from "../../urls.js";

export function renderNoResultsState({ elements, state, isActive, discoveryResult = null, collectionRoutes = [] }) {
  const mount = elements.noResultsMount;
  if (!(mount instanceof HTMLElement)) return;
  const existing = mount.querySelector("#noResultsMsg");
  if (!isActive) {
    existing?.remove();
    return;
  }
  existing?.remove();
  const emptyState = document.createElement("div");
  emptyState.id = "noResultsMsg";
  emptyState.className = "empty-state-card";
  const archivistAction = ARCHIVIST_ENABLED
    ? '<button class="quick-filter" type="button" data-open-chat data-chat-initial-prompt="Help me find something finished or easy to jump into.">Ask the Archivist</button>'
    : "";
  const runtimeState = state.libraryRuntimeState;
  if (state.homeViewMode === "my-shows") {
    if (runtimeState?.loading) {
      emptyState.innerHTML = '<p>Checking your Library in this browser…</p>';
    } else if (!runtimeState?.storageAvailable || runtimeState?.entries === null) {
      const recoverable = runtimeState?.error?.code === "malformed_stored_data";
      emptyState.innerHTML = `<p>${recoverable ? "Your saved Library could not be read safely. The stored data has been left untouched." : "My Shows is unavailable because this browser could not open local Library storage."}</p><div class="empty-state-actions"><button class="quick-filter" type="button" data-home-view-mode="all-shows">Browse All Shows</button>${recoverable ? '<button class="library-backup-button library-recovery-action" type="button" data-library-recovery-export>Download raw recovery snapshot</button>' : ""}<a class="collection-action" href="/privacy">Privacy details</a></div>`;
    } else if (runtimeState.entries.length === 0) {
      emptyState.innerHTML = '<p>Your Library is empty. Save a show from any card or show page and it will appear here.</p><div class="empty-state-actions"><button class="quick-filter" type="button" data-home-view-mode="all-shows">Explore All Shows</button><a class="collection-action" href="/collections">Browse collections</a><a class="collection-action" href="/privacy">Privacy details</a></div>';
    } else {
      emptyState.innerHTML = '<p>No saved shows match these status filters and search conditions.</p><div class="empty-state-actions"><button class="quick-filter" type="button" data-library-status-filter="all">Show all statuses</button><button class="quick-filter" type="button" data-home-view-mode="all-shows">Browse All Shows</button><a class="collection-action" href="/privacy">Privacy details</a></div>';
    }
    mount.appendChild(emptyState);
    return;
  }
  const message = discoveryResult?.outcome === "requires-personal-context"
    ? "This request depends on private listening history, which public search does not use."
    : discoveryResult?.outcome === "needs-clarification"
      ? "That request needs a clearer choice. Edit the search or filters to choose what you mean."
      : discoveryResult?.outcome === "no-results"
        ? "No shows met every requested condition. Edit the search or filters to broaden it; Echo kept those conditions strict."
        : collectionRoutes.length
          ? "That query matches a curated collection. Open its existing listening path."
          : "Nothing matched that search. Try a broader term, clear a filter, or browse collections.";
  emptyState.innerHTML = `
    <p>${message}</p>
    <div class="empty-state-actions">
      <button id="clearResultsState" class="quick-filter" type="button">Clear filters</button>
      <a class="collection-action" href="/collections">Browse collections</a>
      ${archivistAction}
      <a class="collection-action" href="/submit">Submit or correct a show</a>
    </div>`;
  const actions = emptyState.querySelector(".empty-state-actions");
  collectionRoutes.slice(0, 3).forEach((collection) => {
    const link = document.createElement("a");
    link.className = "collection-action";
    link.href = createCollectionHref(collection.id);
    link.textContent = `Open ${collection.title}`;
    link.dataset.discoveryCollectionId = collection.id;
    link.dataset.discoverySurface = "home_collection_results";
    actions?.prepend(link);
  });
  mount.appendChild(emptyState);
}

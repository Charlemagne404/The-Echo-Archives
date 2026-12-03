import { ARCHIVIST_ENABLED } from "../../constants.js";
import { createCollectionHref } from "../../urls.js";

export function createNoResultsStateController({ elements, collectionsAvailable = true }) {
  return function syncNoResultsState(isActive, discoveryResult = null, collectionRoutes = []) {
    const mount = elements.noResultsMount;
    if (!(mount instanceof HTMLElement)) return;
    const existing = mount.querySelector("#noResultsMsg");
    if (!isActive) {
      existing?.remove();
      return;
    }
    existing?.remove();
    const state = document.createElement("div");
    state.id = "noResultsMsg";
    state.className = "empty-state-card";
    const archivistAction = ARCHIVIST_ENABLED
      ? '<button class="quick-filter" type="button" data-open-chat data-chat-initial-prompt="Help me find something finished or easy to jump into.">Ask the Archivist</button>'
      : "";
    const message = discoveryResult?.outcome === "requires-personal-context"
      ? "This request depends on private listening history, which public search does not use."
      : discoveryResult?.outcome === "needs-clarification"
        ? "That request needs a clearer choice. Edit the search or filters to choose what you mean."
        : discoveryResult?.outcome === "no-results"
          ? "No shows met every requested condition. Edit the search or filters to broaden it; Echo kept those conditions strict."
          : collectionRoutes.length
            ? "That query matches a curated collection. Open its existing listening path."
            : collectionsAvailable
              ? "Nothing matched that search. Try a broader term, clear a filter, or browse collections."
              : "Nothing matched the show search. Curated collection results are temporarily unavailable.";
    const browseCollectionsAction = collectionsAvailable
      ? '<a class="collection-action" href="/collections">Browse collections</a>'
      : "";
    state.innerHTML = `
      <p>${message}</p>
      <div class="empty-state-actions">
        <button id="clearResultsState" class="quick-filter" type="button">Clear filters</button>
        ${browseCollectionsAction}
        ${archivistAction}
        <a class="collection-action" href="/submit">Submit or correct a show</a>
      </div>`;
    const actions = state.querySelector(".empty-state-actions");
    collectionRoutes.slice(0, 3).forEach((collection) => {
      const link = document.createElement("a");
      link.className = "collection-action";
      link.href = createCollectionHref(collection.id);
      link.textContent = `Open ${collection.title}`;
      link.dataset.discoveryCollectionId = collection.id;
      link.dataset.discoverySurface = "home_collection_results";
      actions?.prepend(link);
    });
    mount.appendChild(state);
  };
}

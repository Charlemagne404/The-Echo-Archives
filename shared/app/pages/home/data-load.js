import { loadCollections, loadRuntimeEvidence, loadSearchIndex } from "../../data.js";
import { createRouteErrorSurface } from "../../route-error.js";
import { renderHomeErrorState } from "./loading.js";
import { hasPrerenderedHomeContent } from "./prerender.js";

function renderSearchIndexError(elements, preserveExistingContent) {
  renderHomeErrorState(
    elements,
    () =>
      createRouteErrorSurface({
        title: "Archive data did not load",
        explanation: "Search, filters, and collections need the public catalog data before they can work.",
        primaryAction: { href: "/collections", label: "Browse collections" },
        secondaryAction: { href: "/help-center", label: "Get help" },
        onRetry: () => window.location.reload(),
      }),
    { preserveExistingContent },
  );
}

export function renderCollectionsAvailabilityNote(elements, collectionsAvailable) {
  let note = document.getElementById("collectionDataUnavailableNote");
  if (!collectionsAvailable && !note) {
    note = document.createElement("p");
    note.id = "collectionDataUnavailableNote";
    note.className = "personal-discovery-result-reason";
    note.setAttribute("role", "status");
    note.setAttribute("aria-live", "polite");
    note.textContent = "Curated collections are temporarily unavailable. Show search and filters remain available.";
    elements.resultsSummary.after(note);
  }
  if (note) note.hidden = collectionsAvailable;
}

export async function loadHomePageData(elements) {
  const preserveExistingContent = hasPrerenderedHomeContent(elements);
  const runtimeEvidencePromise = loadRuntimeEvidence().catch(() => []);

  const [showsPromise, collectionsPromise] = [loadSearchIndex(), loadCollections()];
  const showsResultPromise = showsPromise.then(
    (value) => ({ status: "fulfilled", value }),
    (reason) => ({ status: "rejected", reason }),
  );
  const collectionsResultPromise = collectionsPromise.then(
    (value) => ({ status: "fulfilled", value }),
    (reason) => ({ status: "rejected", reason }),
  );
  const firstResult = await Promise.race([
    showsResultPromise.then((result) => ({ source: "shows", result })),
    collectionsResultPromise.then((result) => ({ source: "collections", result })),
  ]);
  if (firstResult.source === "shows" && firstResult.result.status === "rejected") {
    renderSearchIndexError(elements, preserveExistingContent);
    return [null, null, runtimeEvidencePromise, false];
  }

  const [showsResult, collectionsResult] = await Promise.all([
    showsResultPromise,
    collectionsResultPromise,
  ]);
  if (showsResult.status === "rejected") {
    renderSearchIndexError(elements, preserveExistingContent);
    return [null, null, runtimeEvidencePromise, false];
  }

  const collectionsAvailable = collectionsResult.status === "fulfilled";
  return [
    showsResult.value,
    collectionsAvailable ? collectionsResult.value : [],
    runtimeEvidencePromise,
    collectionsAvailable,
  ];
}

import { getLibraryRuntimeState, getLibraryService, refreshLibraryRuntime, subscribeToLibraryRuntime } from "../../library/runtime.js";

const LIBRARY_VIEW_STATUSES = ["saved", "listening", "finished", "dropped"];

export function syncHomeLibraryControls({ controlsRoot, state }) {
  if (!(controlsRoot instanceof HTMLElement)) return;
  const isMyShows = state.homeViewMode === "my-shows";
  const runtime = state.libraryRuntimeState;
  const hasHealthyLibrary = !runtime?.loading && runtime?.storageAvailable === true && Array.isArray(runtime.entries);
  document.body.dataset.homeViewMode = isMyShows ? "my-shows" : "all-shows";

  controlsRoot.querySelectorAll("[data-home-view-mode]").forEach((button) => {
    const active = button.dataset.homeViewMode === state.homeViewMode;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  controlsRoot.querySelectorAll("[data-library-status-filter]").forEach((button) => {
    const status = button.dataset.libraryStatusFilter || "";
    const active = status === "all"
      ? LIBRARY_VIEW_STATUSES.every((value) => state.libraryStatusFilters.has(value))
      : state.libraryStatusFilters.has(status);
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });

  const statusFilters = controlsRoot.querySelector("#libraryStatusFilters");
  const backupTools = controlsRoot.querySelector("#libraryBackupTools");
  const privacyNote = controlsRoot.querySelector("#libraryLocalPrivacy");
  const archiveHeading = document.getElementById("archiveHeading");
  const archiveGridLabel = document.getElementById("archiveGridLabel");
  const archiveDivider = archiveGridLabel?.closest(".archive-grid-divider");
  if (statusFilters) statusFilters.hidden = !isMyShows;
  if (backupTools) backupTools.hidden = !isMyShows || !hasHealthyLibrary;
  if (privacyNote) privacyNote.hidden = !isMyShows;
  if (archiveHeading) archiveHeading.textContent = isMyShows ? "My Shows" : "Browse the archive";
  if (archiveGridLabel) archiveGridLabel.textContent = isMyShows ? "Shows in your Library" : "All shows in the archive";
  if (archiveDivider) archiveDivider.setAttribute("aria-label", isMyShows ? "Shows in your Library" : "All archive shows");
}

export function initializeHomeLibraryView({ controlsRoot, archiveSection, state, renderBrowseSort, scheduleHomeResults }) {
  state.libraryRuntimeState = getLibraryRuntimeState();
  syncHomeLibraryControls({ controlsRoot, state });
  const libraryRecoveryDownload = bindLibraryBackupControls({
    controlsRoot,
    library: getLibraryService(),
    refreshRuntime: refreshLibraryRuntime,
  });
  const setHomeViewMode = (mode) => {
    if (!["all-shows", "my-shows"].includes(mode) || state.homeViewMode === mode) return;
    state.homeViewMode = mode;
    state.suppressNextHomeAnalytics = true;
    syncHomeLibraryControls({ controlsRoot, state });
    renderBrowseSort();
    document.dispatchEvent(new Event("echo:home-view-mode-change"));
    scheduleHomeResults("view-mode", "replace");
  };
  controlsRoot.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const modeButton = event.target.closest("[data-home-view-mode]");
    if (modeButton) setHomeViewMode(modeButton.dataset.homeViewMode || "");
  });
  controlsRoot.querySelectorAll("[data-library-status-filter]").forEach((statusButton) => {
    statusButton.addEventListener("click", () => {
      const status = statusButton.dataset.libraryStatusFilter || "";
      if (status === "all") {
        state.libraryStatusFilters = new Set(LIBRARY_VIEW_STATUSES);
      } else if (state.libraryStatusFilters.has(status)) {
        state.libraryStatusFilters.delete(status);
      } else if (LIBRARY_VIEW_STATUSES.includes(status)) {
        state.libraryStatusFilters.add(status);
      }
      syncHomeLibraryControls({ controlsRoot, state });
      scheduleHomeResults("library-status-filter", "replace");
    });
  });
  archiveSection.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const modeButton = event.target.closest("[data-home-view-mode]");
    if (modeButton && !controlsRoot.contains(modeButton)) {
      setHomeViewMode(modeButton.dataset.homeViewMode || "");
      return;
    }
    const statusButton = event.target.closest("[data-library-status-filter='all']");
    if (statusButton && !controlsRoot.contains(statusButton)) {
      state.libraryStatusFilters = new Set(LIBRARY_VIEW_STATUSES);
      syncHomeLibraryControls({ controlsRoot, state });
      scheduleHomeResults("library-status-filter", "replace");
      return;
    }
    if (event.target.closest("[data-library-recovery-export]")) void libraryRecoveryDownload();
  });
  subscribeToLibraryRuntime((runtimeState) => {
    state.libraryRuntimeState = runtimeState;
    syncHomeLibraryControls({ controlsRoot, state });
    if (state.homeViewMode === "my-shows") scheduleHomeResults("library-change", "replace");
  });
  const latestLibraryState = getLibraryRuntimeState();
  if (state.libraryRuntimeState !== latestLibraryState) {
    state.libraryRuntimeState = latestLibraryState;
    syncHomeLibraryControls({ controlsRoot, state });
  }
}

export function bindLibraryBackupControls({ controlsRoot, library, refreshRuntime }) {
  if (!(controlsRoot instanceof HTMLElement)) return () => {};
  const exportButton = controlsRoot.querySelector("#libraryExportBackup");
  const fileInput = controlsRoot.querySelector("#libraryImportFile");
  const modeSelect = controlsRoot.querySelector("#libraryImportMode");
  const previewNode = controlsRoot.querySelector("#libraryImportPreview");
  const commitButton = controlsRoot.querySelector("#libraryImportCommit");
  if (!(exportButton instanceof HTMLButtonElement) || !(fileInput instanceof HTMLInputElement)
    || !(modeSelect instanceof HTMLSelectElement) || !(previewNode instanceof HTMLElement)
    || !(commitButton instanceof HTMLButtonElement)) return () => {};

  let backupText = "";
  let currentPreview = null;

  const showMessage = (message) => {
    previewNode.replaceChildren(document.createTextNode(message));
    previewNode.hidden = false;
  };

  const clearPreview = () => {
    currentPreview = null;
    previewNode.replaceChildren();
    previewNode.hidden = true;
    commitButton.disabled = true;
    commitButton.textContent = "Preview a backup first";
  };

  const createDownload = (json, filename) => {
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const previewSelectedBackup = async () => {
    if (!backupText) return clearPreview();
    commitButton.disabled = true;
    commitButton.textContent = "Checking backup…";
    const result = await library.previewImport(backupText, { mode: modeSelect.value });
    if (!result.ok) {
      currentPreview = null;
      showMessage(result.error.message || "This backup could not be previewed.");
      commitButton.textContent = "Preview a backup first";
      return;
    }
    currentPreview = result.value;
    if (!currentPreview.valid) {
      const issueCount = currentPreview.invalidData?.length || 0;
      showMessage(`This file is not a valid Library backup${issueCount ? ` (${issueCount} validation issue${issueCount === 1 ? "" : "s"})` : ""}. Your stored data has not changed.`);
      commitButton.textContent = "Choose a valid backup";
      return;
    }

    const mode = currentPreview.operationMode;
    const added = mode === "merge" ? currentPreview.addedEntryCount : currentPreview.totalEntries;
    const conflicts = mode === "merge" ? currentPreview.sameIdConflicts.length : 0;
    const unknownCount = currentPreview.unknownCatalogueIds?.length || 0;
    const details = [
      `${currentPreview.totalEntries} entries in this backup`,
      mode === "merge" ? `${added} new entries will be added` : `${added} entries will replace the current set`,
      mode === "merge" ? `${conflicts} existing entries will be kept on ID conflicts` : "Current entries will be removed",
      `${currentPreview.resultingEntryCount} entries after restore`,
      unknownCount ? `${unknownCount} IDs are not in the current catalogue and will be kept` : "",
    ].filter(Boolean).join(" · ");
    showMessage(details);
    commitButton.disabled = false;
    commitButton.textContent = mode === "replace" ? "Replace all Library entries…" : "Import backup (Merge)";
  };

  exportButton.addEventListener("click", async () => {
    exportButton.disabled = true;
    const result = await library.exportLibrary();
    exportButton.disabled = false;
    if (!result.ok) {
      showMessage(`Backup could not be created: ${result.error.message}`);
      return;
    }
    createDownload(result.value.json, result.value.filename);
    showMessage("Readable JSON backup downloaded by this browser. Keep the file somewhere private.");
  });

  fileInput.addEventListener("change", async () => {
    currentPreview = null;
    backupText = "";
    if (!fileInput.files?.length) return clearPreview();
    try {
      backupText = await fileInput.files[0].text();
      await previewSelectedBackup();
    } catch {
      showMessage("This browser could not read the selected file. Your Library has not changed.");
      commitButton.disabled = true;
    }
  });
  modeSelect.addEventListener("change", () => { void previewSelectedBackup(); });

  commitButton.addEventListener("click", async () => {
    if (!currentPreview?.valid || !currentPreview.previewId) return;
    const replace = currentPreview.operationMode === "replace";
    if (replace && !window.confirm("Replace every current Library entry with the entries in this backup? This cannot be undone.")) return;
    commitButton.disabled = true;
    const result = await library.commitImport(currentPreview.previewId, { confirmed: replace });
    if (!result.ok) {
      showMessage(`Restore did not complete: ${result.error.message}`);
      commitButton.disabled = false;
      return;
    }
    await refreshRuntime();
    const count = result.value.resultingEntryCount;
    backupText = "";
    fileInput.value = "";
    clearPreview();
    showMessage(`Restore complete. Your Library now has ${count} ${count === 1 ? "entry" : "entries"}.`);
  });

  return async () => {
    const result = await library.exportRecoverySnapshot();
    if (!result.ok) {
      showMessage(`Recovery snapshot could not be created: ${result.error.message}`);
      return;
    }
    createDownload(result.value.json, result.value.filename);
    showMessage("Raw recovery snapshot downloaded. It includes local rows and settings and cannot be restored through normal import. Keep it private.");
  };
}

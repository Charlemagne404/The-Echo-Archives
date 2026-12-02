const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;
const CATALOG_ENDPOINTS = {
  show: "/data/shows.json",
  similar: "/data/shows.json",
  collection: "/data/collections.json",
};

function normalize(text) {
  return String(text || "").normalize("NFKC").trim().toLocaleLowerCase("en");
}

function escapeAttribute(value) {
  return String(value || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function fetchRecords(type) {
  const endpoint = CATALOG_ENDPOINTS[type];
  if (!endpoint) return [];
  const response = await fetch(endpoint, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("The public catalog could not be loaded.");
  const records = await response.json();
  return Array.isArray(records) ? records : [];
}

function iframeMarkup({ src, title, height }) {
  return `<iframe src="${escapeAttribute(src)}" title="${escapeAttribute(title)}" width="100%" height="${height}" loading="lazy" style="border:0;max-width:100%;" referrerpolicy="strict-origin-when-cross-origin" sandbox="allow-popups allow-popups-to-escape-sandbox"></iframe>`;
}

export async function initializeEmbedGenerator() {
  const root = document.querySelector("[data-embed-builder]");
  if (!root) return;
  const typeControl = root.querySelector("#embedType");
  const recordInput = root.querySelector("#embedRecord");
  const optionList = root.querySelector("#embedRecordOptions");
  const attributionControl = root.querySelector("#embedAttribution");
  const codeField = root.querySelector("#embedCode");
  const preview = root.querySelector("#embedPreview");
  const status = root.querySelector("#embedBuilderStatus");
  const copyButton = root.querySelector("#copyEmbedCode");
  let records = [];

  async function loadTypeRecords() {
    try {
      records = await fetchRecords(typeControl.value);
      optionList.replaceChildren();
      records.forEach((record) => {
        if (!record || typeof record.id !== "string" || !ID_PATTERN.test(record.id)) return;
        const option = document.createElement("option");
        option.value = record.title || record.name || record.id;
        option.label = record.id;
        option.dataset.recordId = record.id;
        optionList.append(option);
      });
      recordInput.disabled = typeControl.value === "recent";
      recordInput.placeholder = typeControl.value === "recent" ? "Not needed for this widget" : typeControl.value === "collection" ? "Search curated collections" : "Search published shows";
      status.textContent = typeControl.value === "recent" ? "Recently added widgets need no selected record." : `Loaded ${records.length.toLocaleString("en-US")} public ${typeControl.value === "collection" ? "collections" : "shows"}.`;
      update();
    } catch (error) {
      records = [];
      optionList.replaceChildren();
      status.textContent = error.message || "The public catalog could not be loaded.";
      codeField.value = "";
      preview.removeAttribute("src");
    }
  }

  function selectedRecord() {
    const value = recordInput.value.trim();
    if (!value) return null;
    return records.find((record) => record.id === value && ID_PATTERN.test(record.id))
      || records.find((record) => normalize(record.title || record.name) === normalize(value) && ID_PATTERN.test(record.id))
      || null;
  }

  function update() {
    const type = typeControl.value;
    const record = selectedRecord();
    if (type !== "recent" && (!record || !ID_PATTERN.test(record.id))) {
      codeField.value = "";
      preview.removeAttribute("src");
      if (recordInput.value.trim()) status.textContent = "Choose a published title from the suggestions.";
      return;
    }
    const route = type === "recent" ? "/embed/recent" : `/embed/${type}/${encodeURIComponent(record.id)}`;
    const url = new URL(route, window.location.origin);
    if (!attributionControl.checked) url.searchParams.set("attribution", "off");
    const height = type === "collection" ? 470 : type === "recent" ? 460 : type === "similar" ? 440 : 150;
    const title = type === "show" ? `${record.title || record.id} · The Echo Archives` : type === "collection" ? `${record.title || record.id} · The Echo Archives collection` : type === "similar" ? `Shows similar to ${record.title || record.id} · The Echo Archives` : "Recently added shows · The Echo Archives";
    codeField.value = iframeMarkup({ src: url.href, title, height });
    preview.title = title;
    preview.src = url.href;
    status.textContent = "Embed code is ready.";
  }

  typeControl.addEventListener("change", () => { recordInput.value = ""; void loadTypeRecords(); });
  recordInput.addEventListener("input", update);
  attributionControl.addEventListener("change", update);
  copyButton.addEventListener("click", async () => {
    if (!codeField.value) {
      status.textContent = "Choose a published record before copying.";
      return;
    }
    try {
      await navigator.clipboard.writeText(codeField.value);
      status.textContent = "Embed code copied.";
    } catch (_error) {
      codeField.focus();
      codeField.select();
      const copied = document.execCommand("copy");
      status.textContent = copied ? "Embed code copied." : "Select and copy the embed code.";
    }
  });

  await loadTypeRecords();
}

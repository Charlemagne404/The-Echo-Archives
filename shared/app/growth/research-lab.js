const SVG_NS = "http://www.w3.org/2000/svg";

function svgElement(name, attributes = {}, text = "") {
  const node = document.createElementNS(SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, String(value)));
  if (text) node.textContent = text;
  return node;
}

function clippedLabel(value, maxLength = 28) {
  const text = String(value || "");
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

export async function initializeResearchLab() {
  const root = document.querySelector("[data-entity-graph-explorer]");
  if (!root) return;
  const select = root.querySelector("#entitySelect");
  const search = root.querySelector("#entitySearch");
  const status = root.querySelector("#entityGraphStatus");
  const svg = root.querySelector("#entityGraphSvg");
  const details = root.querySelector("#entityGraphDetails");
  try {
    const response = await fetch("/data/entity-graph.json", { headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error("The public credit graph could not be loaded.");
    const graph = await response.json();
    const entities = Array.isArray(graph.entities) ? graph.entities : [];
    const shows = new Map((Array.isArray(graph.shows) ? graph.shows : []).map((show) => [show.id, show]));
    const allOptions = entities.slice().sort((a, b) => a.name.localeCompare(b.name, "en"));
    const edges = Array.isArray(graph.edges) ? graph.edges : [];
    const connections = Array.isArray(graph.entityConnections) ? graph.entityConnections : [];

    function matchingEntities() {
      const query = search.value.trim().toLocaleLowerCase("en");
      return allOptions.filter((entity) => !query || `${entity.name} ${entity.type} ${(entity.aliases || []).join(" ")}`.toLocaleLowerCase("en").includes(query));
    }

    function updateOptions(preferredId = select.value) {
      const matches = matchingEntities();
      select.replaceChildren();
      matches.forEach((entity) => {
        const option = document.createElement("option");
        option.value = entity.id;
        option.textContent = `${entity.name} · ${entity.showCount || 0} shows`;
        select.append(option);
      });
      if (matches.some((entity) => entity.id === preferredId)) select.value = preferredId;
      if (!select.value && matches.length) select.value = matches[0].id;
      draw();
    }

    function draw() {
      const entity = allOptions.find((entry) => entry.id === select.value);
      svg.replaceChildren(
        svgElement("title", { id: "entityGraphTitle" }, entity ? `Public show credits for ${entity.name}` : "Creator credit relationships"),
        svgElement("desc", { id: "entityGraphDescription" }, "Authored source-backed entity credits connect to shows. Nearby entity links represent derived shared-show co-occurrence."),
      );
      details.replaceChildren();
      if (!entity) {
        status.textContent = "No public entity matched this search.";
        return;
      }

      const authored = edges.filter((edge) => edge.entityId === entity.id);
      const showIds = [...new Set(authored.map((edge) => edge.showId))].slice(0, 7);
      const centerX = 155;
      const centerY = 166;
      svg.append(svgElement("line", { x1: centerX, y1: centerY, x2: 250, y2: centerY, class: "graph-edge" }));
      svg.append(svgElement("circle", { cx: centerX, cy: centerY, r: 14, class: "graph-node" }));
      svg.append(svgElement("text", { x: 28, y: 207, class: "graph-center-label" }, clippedLabel(entity.name, 22)));
      svg.append(svgElement("text", { x: 28, y: 230, class: "graph-node-label" }, entity.type));
      showIds.forEach((showId, index) => {
        const y = showIds.length === 1 ? centerY : 42 + (index * 248) / (showIds.length - 1);
        const show = shows.get(showId);
        if (!show) return;
        svg.append(svgElement("line", { x1: 250, y1: centerY, x2: 355, y2: y, class: "graph-edge" }));
        svg.append(svgElement("line", { x1: 355, y1: y, x2: 390, y2: y, class: "graph-edge" }));
        svg.append(svgElement("circle", { cx: 405, cy: y, r: 8, class: "graph-show-node" }));
        svg.append(svgElement("text", { x: 425, y: y + 4, class: "graph-node-label" }, clippedLabel(show.title, 36)));
      });

      const related = connections
        .filter((edge) => edge.fromEntityId === entity.id || edge.toEntityId === entity.id)
        .sort((a, b) => b.showCount - a.showCount || a.fromEntityId.localeCompare(b.fromEntityId, "en"))
        .slice(0, 6);
      const relatedNames = related.map((edge) => {
        const otherId = edge.fromEntityId === entity.id ? edge.toEntityId : edge.fromEntityId;
        const other = allOptions.find((entry) => entry.id === otherId);
        return other ? { other, edge } : null;
      }).filter(Boolean);

      const heading = document.createElement("strong");
      heading.textContent = `${authored.length} authored show-credit edge${authored.length === 1 ? "" : "s"}`;
      const list = document.createElement("ul");
      authored.slice(0, 12).forEach((edge) => {
        const show = shows.get(edge.showId);
        if (!show) return;
        const item = document.createElement("li");
        const link = document.createElement("a");
        link.href = `/shows/${encodeURIComponent(show.id)}`;
        link.textContent = show.title;
        item.append(link, document.createTextNode(` · ${edge.role}`));
        list.append(item);
      });
      const relatedHeading = document.createElement("p");
      relatedHeading.textContent = relatedNames.length ? "Derived shared-show co-occurrence (not direct affiliation):" : "No derived shared-show connections recorded.";
      details.append(heading, list, relatedHeading);
      if (relatedNames.length) {
        const relatedList = document.createElement("ul");
        relatedNames.forEach(({ other, edge }) => {
          const item = document.createElement("li");
          item.textContent = `${other.name} · shares ${edge.showCount} ${edge.showCount === 1 ? "show" : "shows"}`;
          relatedList.append(item);
        });
        details.append(relatedList);
      }
      status.textContent = `Showing ${showIds.length} of ${authored.length} authored credit edges for ${entity.name}.`;
    }

    search.addEventListener("input", () => updateOptions());
    select.addEventListener("change", draw);
    updateOptions();
    status.dataset.ready = "true";
  } catch (error) {
    status.textContent = error.message || "The public credit graph could not be loaded.";
    select.replaceChildren();
  }
}

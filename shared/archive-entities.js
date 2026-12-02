(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.EchoArchiveEntities = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const TYPES = ["person", "production-company", "studio", "network"];
  const ROLES = ["creator", "production-company", "studio", "network"];
  const ORGANIZATION_ROLES = Object.freeze([...ROLES]);
  const ROLE_COMPATIBILITY = Object.freeze({
    person: Object.freeze(["creator"]),
    "production-company": ORGANIZATION_ROLES,
    studio: ORGANIZATION_ROLES,
    network: ORGANIZATION_ROLES,
  });
  const ENTITY_IDENTITY_SUFFIXES = new Set([
    "audio",
    "company",
    "companies",
    "corporation",
    "corp",
    "co",
    "entertainment",
    "inc",
    "limited",
    "llc",
    "ltd",
    "media",
    "network",
    "networks",
    "podcast",
    "podcasts",
    "production",
    "productions",
    "show",
    "shows",
    "studio",
    "studios",
  ]);
  const TYPE_LABELS = { person: "Creator", "production-company": "Production company", studio: "Studio", network: "Network" };
  const ROLE_LABELS = { creator: "Created by", "production-company": "Produced by", studio: "Studio", network: "Network" };
  const ROLE_PRIORITY = ["production-company", "studio", "creator", "network"];
  const entityShowIndexByCatalogue = new WeakMap();
  const publicEntityIndexByRegistry = new WeakMap();
  const entityPath = (id) => `/creators/${encodeURIComponent(id)}`;
  const normalizeEntityName = (value) => String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const normalizeEntityIdentityKey = (value) => normalizeEntityName(value)
    .split(" ")
    .filter((token) => token && !ENTITY_IDENTITY_SUFFIXES.has(token))
    .join(" ");
  const isEntityRoleCompatible = (type, role) => ROLE_COMPATIBILITY[type]?.includes(role) === true;
  const escapeHtml = (value) => String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

  function getEntityShows(entityId, shows = []) {
    return [...(getEntityShowIndex(shows).get(entityId) || [])];
  }

  function getEntityShowIndex(shows = []) {
    const records = Array.isArray(shows) ? shows : [];
    const cached = entityShowIndexByCatalogue.get(records);
    if (cached) return cached;

    const showsByEntityId = new Map();
    records.forEach((show) => {
      if (show.status !== "published" || !Array.isArray(show.entityLinks)) return;
      const seenEntityIds = new Set();
      show.entityLinks.forEach((link) => {
        const entityId = String(link?.entityId || "");
        if (!entityId || seenEntityIds.has(entityId)) return;
        seenEntityIds.add(entityId);
        const members = showsByEntityId.get(entityId) || [];
        members.push(show);
        showsByEntityId.set(entityId, members);
      });
    });

    entityShowIndexByCatalogue.set(records, showsByEntityId);
    return showsByEntityId;
  }

  function getPublicEntityIndex(entities = []) {
    const records = Array.isArray(entities) ? entities : [];
    const cached = publicEntityIndexByRegistry.get(records);
    if (cached) return cached;
    const index = new Map(records.filter((entity) => entity?.publication === "public").map((entity) => [entity.id, entity]));
    publicEntityIndexByRegistry.set(records, index);
    return index;
  }

  function getPublicEntities(entities = [], shows = []) {
    const showIdsByEntity = getEntityShowIndex(shows);
    return (Array.isArray(entities) ? entities : [])
      .filter((entity) => entity.publication === "public" && showIdsByEntity.has(entity.id));
  }

  // The public directory is an organization-led discovery surface. People can
  // remain public, searchable, and linked from shows without becoming equal
  // directory cards. An explicit opt-in keeps the rule useful for exceptional
  // creator brands that happen to be represented as people.
  function isPublicDirectoryEntity(entity) {
    return entity.directory === true || (entity.directory !== false && entity.type !== "person");
  }

  function getPublicDirectoryEntities(entities = [], shows = []) {
    return getPublicEntities(entities, shows).filter(isPublicDirectoryEntity);
  }

  function getEntityConnections(entityId, entities = [], shows = [], { limit = 12 } = {}) {
    const publicEntities = new Map(entities
      .filter((entity) => entity?.publication === "public")
      .map((entity) => [entity.id, entity]));
    const connections = new Map();

    getEntityShows(entityId, shows).forEach((show) => {
      (Array.isArray(show.entityLinks) ? show.entityLinks : []).forEach((link) => {
        if (!link || link.entityId === entityId) return;
        const entity = publicEntities.get(link.entityId);
        if (!entity) return;
        if (!connections.has(entity.id)) {
          connections.set(entity.id, { entity, showIds: new Set(), roles: new Set() });
        }
        const connection = connections.get(entity.id);
        connection.showIds.add(show.id);
        if (link.role) connection.roles.add(link.role);
      });
    });

    return [...connections.values()]
      .map(({ entity, showIds, roles }) => ({
        entity,
        showIds: [...showIds].sort(),
        showCount: showIds.size,
        roles: [...roles].sort(),
      }))
      .sort((left, right) => right.showCount - left.showCount || left.entity.name.localeCompare(right.entity.name, "en") || left.entity.id.localeCompare(right.entity.id, "en"))
      .slice(0, Math.max(0, limit));
  }

  function isIndexableEntity(entity, shows = []) {
    return entity.publication === "public" && entity.indexable === true && (getEntityShowIndex(shows).get(entity.id)?.length || 0) >= 2;
  }

  function resolveShowEntities(show, entities = []) {
    const byId = getPublicEntityIndex(entities);
    return (show.entityLinks || []).flatMap((link) => {
      const entity = byId.get(link.entityId);
      return entity ? [{ id: entity.id, name: entity.name, type: entity.type, aliases: entity.aliases, role: link.role }] : [];
    });
  }

  function matchesEntityQuery(entity, query) {
    const tokens = normalizeEntityName(query).split(" ").filter(Boolean);
    return tokens.length > 0 && [entity.name, ...(entity.aliases || [])].some((name) => {
      const normalized = normalizeEntityName(name);
      return tokens.every((token) => normalized.includes(token));
    });
  }

  function selectMoreFrom(show, shows = []) {
    return (show.resolvedEntities || []).map((entity) => ({
      entity,
      shows: getEntityShows(entity.id, shows).filter((candidate) => candidate.id !== show.id)
        .sort((a, b) => a.title.localeCompare(b.title, "en") || a.id.localeCompare(b.id, "en")),
    })).filter((entry) => entry.shows.length >= 3)
      .sort((a, b) => ROLE_PRIORITY.indexOf(a.entity.role) - ROLE_PRIORITY.indexOf(b.entity.role) || b.shows.length - a.shows.length || a.entity.id.localeCompare(b.entity.id, "en"))[0] || null;
  }

  function splitCompoundCreatorCredit(value) {
    const text = String(value || "").trim();
    if (!text || /^(?:https?:\/\/|www\.)/i.test(text) || !/(?:,|;|&|\band\b|\||\/)/i.test(text)) return null;
    const parts = text.split(/\s*(?:,|;|&|\band\b|\||\/)\s*/i)
      .map((part) => part.trim().replace(/[.,;:!?]+\s*$/, "").trim())
      .filter(Boolean);
    return parts.length > 1 ? parts : null;
  }

  function getCreatorCredits(show, entities) {
    const creatorEntities = entities.filter((entity) => entity.role === "creator");
    const creatorNames = new Map();
    creatorEntities.forEach((entity) => {
      [entity.name, ...(entity.aliases || [])].forEach((name) => {
        const key = normalizeEntityName(name);
        if (key && !creatorNames.has(key)) creatorNames.set(key, entity);
      });
    });
    const knownNames = new Set();
    entities.forEach((entity) => {
      [entity.name, ...(entity.aliases || [])].forEach((name) => {
        const key = normalizeEntityName(name);
        if (key) knownNames.add(key);
      });
    });
    const source = show.credits?.creatorName || show.creators || [];
    const values = Array.isArray(source) ? source : [source];
    const credits = [];
    const seenCreatorIds = new Set();
    const seenNames = new Set();

    const addCreator = (entity) => {
      const key = entity.id || normalizeEntityName(entity.name);
      if (!key || seenCreatorIds.has(key)) return;
      seenCreatorIds.add(key);
      credits.push({ entity });
    };

    values.forEach((value) => {
      const rawName = String(value || "").trim();
      if (!rawName || /^(?:https?:\/\/|www\.)/i.test(rawName) || /^(unknown|not verified)$/i.test(rawName)) return;
      const parsedParts = splitCompoundCreatorCredit(rawName);
      // Split only when a complete part matches a linked creator; otherwise keep the source credit intact.
      const hasLinkedPart = parsedParts?.some((part) => creatorNames.has(normalizeEntityName(part)));
      if (/[|/]/.test(rawName) && !hasLinkedPart) return;
      const names = hasLinkedPart ? parsedParts : [rawName];

      names.forEach((name) => {
        const key = normalizeEntityName(name);
        if (!key) return;
        const linkedEntity = creatorNames.get(key);
        if (linkedEntity) {
          addCreator(linkedEntity);
          return;
        }
        if (knownNames.has(key) || seenNames.has(key)) return;
        seenNames.add(key);
        credits.push({ name });
      });
    });

    creatorEntities.forEach(addCreator);
    return credits;
  }

  function renderEntityFacts(show) {
    const entities = show.resolvedEntities || [];
    if (!entities.length) return "";
    const creatorCredits = getCreatorCredits(show, entities);
    const rows = ROLES.flatMap((role) => {
      const related = entities.filter((entity) => entity.role === role);
      if (role === "creator") {
        if (!creatorCredits.length) return [];
        const html = creatorCredits.map((credit) => credit.entity
          ? `<a href="${entityPath(credit.entity.id)}" data-discovery-entity-id="${escapeHtml(credit.entity.id)}" data-discovery-entity-type="${escapeHtml(credit.entity.type || "unknown")}" data-discovery-surface="show_page_credit">${escapeHtml(credit.entity.name)}</a>`
          : escapeHtml(credit.name)).join(" · ");
        return [{ label: ROLE_LABELS.creator, html }];
      }
      return related.length ? [{ label: ROLE_LABELS[role], html: related.map((entity) => `<a href="${entityPath(entity.id)}" data-discovery-entity-id="${escapeHtml(entity.id)}" data-discovery-entity-type="${escapeHtml(entity.type || "unknown")}" data-discovery-surface="show_page_credit">${escapeHtml(entity.name)}</a>`).join(" · ") }] : [];
    });
    return rows.map((row) => `<div class="detail-fact-row"><dt>${row.label}</dt><dd class="detail-fact-value">${row.html}</dd></div>`).join("");
  }

  function renderMoreFrom(show, shows, renderCard) {
    const selected = selectMoreFrom(show, shows);
    if (!selected) return "";
    return `<section class="detail-section detail-more-from" aria-labelledby="more-from-title"><div class="detail-section-header"><h2 id="more-from-title">From ${escapeHtml(selected.entity.name)}</h2><a class="detail-archive-link" href="${entityPath(selected.entity.id)}" data-discovery-entity-id="${escapeHtml(selected.entity.id)}" data-discovery-entity-type="${escapeHtml(selected.entity.type || "unknown")}" data-discovery-surface="entity_page_related">View all ${selected.shows.length}</a></div><div class="podcast-card-grid">${selected.shows.slice(0, 4).map((entry) => renderCard(entry, selected.entity)).join("")}</div></section>`;
  }

  function entityStructuredData(entity, siteUrl) {
    const url = new URL(entityPath(entity.id), siteUrl).toString();
    const aliases = Array.isArray(entity.aliases) ? entity.aliases.filter(Boolean) : [];
    return {
      "@type": entity.type === "person" ? "Person" : "Organization",
      "@id": `${url}#entity`,
      identifier: entity.id,
      name: entity.name,
      url,
      ...(aliases.length ? { alternateName: aliases } : {}),
      ...(entity.description ? { description: entity.description } : {}),
      ...(entity.website ? { sameAs: [entity.website] } : {}),
    };
  }

  function showEntityStructuredData(show, siteUrl) {
    const entities = show.resolvedEntities || [];
    if (!entities.length) return {};
    const producers = entities.filter((entity) => ["production-company", "studio"].includes(entity.role));
    const providers = entities.filter((entity) => entity.role === "network");
    const creatorCredits = getCreatorCredits(show, entities);
    return {
      creator: creatorCredits.length ? creatorCredits.map((credit) => credit.entity ? entityStructuredData(credit.entity, siteUrl) : credit.name) : undefined,
      ...(producers.length ? { producer: producers.map((entity) => entityStructuredData(entity, siteUrl)) } : {}),
      ...(providers.length ? { provider: providers.map((entity) => entityStructuredData(entity, siteUrl)) } : {}),
    };
  }

  return { TYPES, ROLES, ROLE_COMPATIBILITY, TYPE_LABELS, ROLE_LABELS, entityPath, normalizeEntityName, normalizeEntityIdentityKey, isEntityRoleCompatible, escapeHtml, getEntityShows, getEntityShowIndex, getPublicEntities, isPublicDirectoryEntity, getPublicDirectoryEntities, getEntityConnections, isIndexableEntity, resolveShowEntities, matchesEntityQuery, selectMoreFrom, renderEntityFacts, renderMoreFrom, entityStructuredData, showEntityStructuredData };
});

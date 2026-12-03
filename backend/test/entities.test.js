const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadEntities, validateEntities, publicEntityRecords } = require("../lib/entities");
const { loadCatalog } = require("../lib/catalog");
const { readCatalogSource } = require("../../tools/lib/catalog-source");
const { createSearchIndexRecord, serializeRuntimeShow } = require("../../tools/lib/catalog-artifacts");
const { hydrateCatalogSearch, scoreCatalog } = require("../../shared/archive-search");
const { normalizeShowRecord } = require("../../shared/archive-record");
const { getEntityShows, getPublicEntities, getPublicDirectoryEntities, resolveShowEntities, selectMoreFrom, renderEntityFacts, matchesEntityQuery, entityPath, showEntityStructuredData } = require("../../shared/archive-entities");
const { buildSitemapEntries } = require("../lib/sitemap");
const { buildEntityPageData, renderEntityPage } = require("../lib/entity-page-render");
const { createShowPageMarkup } = require("../lib/show-page-render");

const root = path.resolve(__dirname, "../..");
const source = readCatalogSource(root);
const entities = loadEntities(root, source.shows);
const shows = source.shows.map((show) => normalizeShowRecord({ ...show, resolvedEntities: resolveShowEntities(show, entities) }));
const byId = new Map(shows.map((show) => [show.id, show]));
const fixture = () => ({ id: "sample-studio", name: "Sample Studio", type: "studio", aliases: ["Sample Audio"], publication: "public", indexable: true, reviewedAt: "2026-09-05", sources: ["https://example.com/studio"] });

test("7 Lamb catalogue includes all six explicit shows despite compound legacy IDs", () => {
  assert.deepEqual(getEntityShows("7-lamb-productions", shows).map((show) => show.id).sort(), ["atlas-avenue-beat", "crystal-blue", "end-of-all-hope", "paralyzed", "story", "tower-4"]);
  const atlas = byId.get("atlas-avenue-beat");
  assert.notEqual(atlas.creatorId, "7-lamb-productions");
  const facts = renderEntityFacts(atlas);
  assert.match(facts, /Produced by/);
  assert.match(facts, /Network/);
  assert.doesNotMatch(facts, /Spreaker|\|/);
  assert.equal(atlas.resolvedEntities.length, 2);
});

test("Fool & Scholar preserves both individual creators and the production company", () => {
  assert.equal(getEntityShows("fool-and-scholar-productions", shows).length, 4);
  for (const id of ["the-white-vault", "vast-horizon"]) {
    const show = byId.get(id);
    assert.deepEqual(show.resolvedEntities.filter((entity) => entity.role === "creator").map((entity) => entity.id), ["k-a-statz", "travis-vengroff"]);
    assert.equal(show.resolvedEntities.find((entity) => entity.id === "fool-and-scholar-productions").role, "production-company");
    assert.doesNotMatch(renderEntityFacts(show), /<dt>Network/);
  }
  assert.match(renderEntityFacts(byId.get("from-now")), /Rhys Wakefield · William Day Frank/);
  assert.match(renderEntityFacts(byId.get("borrasca")), /Rebecca Klingel/);
});

test("partial creator entity links preserve the remaining names in grouped credits and structured data", () => {
  const source = byId.get("hubris-a-24-hour-podcast-project");
  const talMinear = { id: "tal-minear", name: "Tal Minear", type: "person", aliases: [], role: "creator" };
  const groupedCredits = [
    "Caroline Mincks, Anne Baird, and Tal Minear.",
    "Caroline Mincks | Anne Baird | Tal Minear",
    "Caroline Mincks / Anne Baird / Tal Minear",
  ];

  for (const creatorName of groupedCredits) {
    const show = { ...source, credits: { ...source.credits, creatorName }, resolvedEntities: [talMinear] };
    const facts = renderEntityFacts(show);
    const markup = createShowPageMarkup(show, new Map([[show.id, show]]));
    const structured = showEntityStructuredData(show, "https://example.com");

    for (const name of ["Caroline Mincks", "Anne Baird", "Tal Minear"]) {
      assert.equal((facts.match(new RegExp(name, "g")) || []).length, 1);
      assert.equal((markup.match(new RegExp(name, "g")) || []).length, 1);
    }
    assert.deepEqual(structured.creator.map((creator) => typeof creator === "string" ? creator : creator.name), [
      "Caroline Mincks",
      "Anne Baird",
      "Tal Minear",
    ]);
    assert.equal(structured.creator[2].identifier, "tal-minear");
  }
});

test("unmigrated show retains legacy facts and gets no inferred More from section", () => {
  const show = shows.find((candidate) => candidate.status === "published" && !candidate.resolvedEntities?.length && !candidate.creatorId && !candidate.networkId);
  assert.ok(show, "the catalog should retain at least one intentionally unmigrated show");
  assert.equal(renderEntityFacts(show), "");
  assert.equal(selectMoreFrom(show, shows), null);
  const html = createShowPageMarkup(show, byId);
  assert.match(html, /Creator \/ network/);
  assert.doesNotMatch(html, /detail-more-from/);
});

test("More from is deterministic, requires three alternatives, and excludes self and drafts", () => {
  for (const show of shows) {
    const result = selectMoreFrom(show, shows);
    if (result) {
      assert.ok(result.shows.length >= 3);
      assert.ok(result.shows.every((candidate) => candidate.id !== show.id && candidate.status === "published"));
    }
  }
  const show = byId.get("tower-4");
  assert.equal(selectMoreFrom(show, shows).entity.id, "7-lamb-productions");
  assert.deepEqual(selectMoreFrom(show, [...shows].reverse()), selectMoreFrom(show, shows));
  assert.equal(selectMoreFrom(show, [show, { ...byId.get("paralyzed"), status: "draft" }]), null);
});

test("More from uses concise creator copy and keeps the full catalogue count", () => {
  const html = createShowPageMarkup(byId.get("the-white-vault"), byId);
  assert.match(html, /<h2 id="more-from-title">From Fool &amp; Scholar Productions<\/h2>/);
  assert.match(html, /View all 3/);
  assert.doesNotMatch(html, /Explore more of their shows in the archive/);
});

test("invalid entities and relationships fail instead of being repaired", () => {
  const badEntities = [
    [null, /Malformed/],
    [{ ...fixture(), id: "../escape" }, /stable entity id/],
    [{ ...fixture(), id: "Sample" }, /stable entity id/],
    [{ ...fixture(), type: "host" }, /Malformed/],
    [{ ...fixture(), name: "" }, /Malformed/],
    [{ ...fixture(), indexable: "yes" }, /Malformed/],
    [{ ...fixture(), directory: "yes" }, /directory visibility/],
    [{ ...fixture(), website: "javascript:alert(1)" }, /website/],
    [{ ...fixture(), sources: [] }, /source URLs/],
    [{ ...fixture(), reviewedAt: "2026-02-31" }, /reviewedAt/],
    [{ ...fixture(), aliases: ["Audio", "audio"] }, /Duplicate entity alias/],
    [{ ...fixture(), aliases: ["Sample Studio"] }, /Duplicate entity alias or canonical name/],
    [{ ...fixture(), publication: "draft" }, /Draft entity/],
  ];
  for (const [entity, error] of badEntities) assert.throws(() => validateEntities([entity]), error);
  assert.throws(() => validateEntities({}), /array/);
  assert.throws(() => validateEntities([fixture(), fixture()]), /Duplicate entity id/);
  assert.throws(() => validateEntities([fixture(), { ...fixture(), id: "another", name: "Other", aliases: ["Sample Audio"] }]), /Ambiguous entity alias/);
  assert.throws(() => validateEntities([fixture(), { ...fixture(), id: "another", name: "Sample Studio", aliases: [] }]), /Ambiguous entity alias/);
  for (const [entityLinks, error] of [
    [[{ entityId: "missing", role: "creator" }], /unknown entity id/],
    [[{ entityId: "sample-studio", role: "writer" }], /invalid entity relationship role/],
    [[{ entityId: "sample-studio", role: "studio" }, { entityId: "sample-studio", role: "studio" }], /duplicate entity relationship/],
    ["sample-studio", /must be an array/],
  ]) assert.throws(() => validateEntities([fixture()], [{ id: "show", entityLinks }]), error);

  const person = { ...fixture(), id: "sample-person", name: "Sample Person", type: "person" };
  assert.throws(
    () => validateEntities([person], [{ id: "show", entityLinks: [{ entityId: person.id, role: "studio" }] }]),
    /cannot use the "studio" relationship role/,
  );

  const draftEntity = { ...fixture(), id: "draft-studio", publication: "draft", indexable: false };
  assert.throws(
    () => validateEntities([draftEntity], [{ id: "published-show", status: "published", entityLinks: [{ entityId: draftEntity.id, role: "studio" }] }]),
    /Published show "published-show" cannot reference draft entity "draft-studio"/,
  );
});

test("catalog loader rejects broken IDs before cover work, and authored removal does not use stale output", async () => {
  const show = { ...source.shows[0], entityLinks: [{ entityId: "broken-id", role: "creator" }] };
  await assert.rejects(loadCatalog(root, { sourceData: { ...source, shows: [show] } }), /unknown entity id "broken-id"/);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "echo-entity-test-"));
  try {
    fs.mkdirSync(path.join(temp, "data"));
    fs.writeFileSync(path.join(temp, "data/entities.json"), JSON.stringify([fixture()]));
    assert.equal(loadEntities(temp).length, 1);
    fs.mkdirSync(path.join(temp, "catalog-src"));
    assert.deepEqual(loadEntities(temp), []);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test("aliases find one canonical entity and enrich existing show search", () => {
  const company = entities.find((entity) => entity.id === "fool-and-scholar-productions");
  assert.equal(matchesEntityQuery(company, "Fool & Scholar"), true);
  assert.equal(matchesEntityQuery(company, "Fool and Scholar Productions : Podcasts"), true);
  assert.equal(entityPath({ ...company, name: "Renamed" }.id), "/creators/fool-and-scholar-productions");
  const index = hydrateCatalogSearch(shows.map(createSearchIndexRecord).map(normalizeShowRecord));
  for (const query of ["Fool & Scholar", "Fool and Scholar"]) {
    const results = scoreCatalog(index, query);
    for (const id of ["dont-mind", "the-liberty-podcast", "the-white-vault", "vast-horizon"]) assert.ok(results.some((result) => result.id === id), `${query}: ${id}`);
  }
  assert.ok(scoreCatalog(index, "7 Lamb").some((result) => result.id === "atlas-avenue-beat"));
  assert.ok(scoreCatalog(index, "Rebecca Klingel").some((result) => result.id === "borrasca"));
  assert.equal(matchesEntityQuery(entities.find((entity) => entity.id === "gzm-shows"), "Gen-Z Media"), true);
  assert.equal(matchesEntityQuery(entities.find((entity) => entity.id === "rust-belt-studio"), "Rust Belt Studios"), true);
});

test("public output and sitemap exclude drafts, unresolved labels and thin index entries", () => {
  const directory = getPublicDirectoryEntities(entities, shows);
  assert.ok(entities.length >= directory.length);
  assert.ok(directory.length > 0);
  assert.ok(getPublicEntities(entities, shows).some((entity) => entity.id === "k-a-statz"));
  assert.ok(getPublicEntities(entities, shows).some((entity) => entity.id === "travis-vengroff"));
  assert.ok(getPublicDirectoryEntities(entities, shows).every((entity) => entity.type !== "person"));
  assert.ok(!getPublicDirectoryEntities(entities, shows).some((entity) => ["k-a-statz", "travis-vengroff"].includes(entity.id)));
  assert.ok(entities.every((entity) => !/art19|buzzsprout|rss.com|spreaker/i.test(entity.name)));
  const privateEntity = { ...fixture(), publication: "draft", indexable: false };
  const unpublished = { id: "draft-show", status: "draft", entityLinks: [{ entityId: privateEntity.id, role: "studio" }] };
  assert.ok(!publicEntityRecords([...entities, privateEntity], [...shows, unpublished]).some((entity) => entity.id === privateEntity.id));
  assert.deepEqual(serializeRuntimeShow({ ...unpublished, resolvedEntities: [] }).entityLinks, []);
  const single = { ...fixture(), id: "single" };
  const singleShow = { id: "one", status: "published", entityLinks: [{ entityId: "single", role: "studio" }] };
  const sitemap = buildSitemapEntries({ siteUrl: "https://example.com", catalog: [...shows, unpublished, singleShow], collections: [], entities: [...entities, privateEntity, single] });
  assert.equal(sitemap.filter((entry) => entry.loc.includes("/creators/")).length, entities.filter((entity) => entity.publication === "public" && entity.indexable && getEntityShows(entity.id, [...shows, unpublished, singleShow]).length >= 2).length);
  assert.ok(sitemap.some((entry) => entry.loc.endsWith("/creators/7-lamb-productions")));
  assert.ok(!sitemap.some((entry) => /sample-studio|\/single$|fool-scholar-productions-podcasts/.test(entry.loc)));
});

test("directory visibility hides people without hiding their explicit show relationships", () => {
  const directory = getPublicDirectoryEntities(entities, shows);
  assert.ok(directory.some((entity) => entity.id === "fool-and-scholar-productions"));
  assert.ok(!directory.some((entity) => entity.id === "k-a-statz" || entity.id === "travis-vengroff"));
  assert.equal(selectMoreFrom(byId.get("the-white-vault"), shows).entity.id, "fool-and-scholar-productions");
  const template = fs.readFileSync(path.join(root, "creators.html"), "utf8");
  const html = renderEntityPage(template, { entities, shows, siteUrl: "https://example.com" });
  assert.equal((html.match(/class="entity-card"/g) || []).length, directory.length);
  assert.doesNotMatch(html, /data-entity-id="(?:k-a-statz|travis-vengroff)"/);
});

test("server renderer escapes data, uses Person or Organization and canonical entity references", () => {
  const template = fs.readFileSync(path.join(root, "creators.html"), "utf8");
  const entity = { ...entities[0], name: '</script><script>alert("x")</script>' };
  const html = renderEntityPage(template, { entity, entities, shows, siteUrl: "https://example.com" });
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /rel="canonical" href="https:\/\/example.com\/creators\/7-lamb-productions"/);
  assert.doesNotMatch(html, /id="entitySearch"/);
  const data = showEntityStructuredData(byId.get("the-white-vault"), "https://example.com");
  const atlasData = showEntityStructuredData(byId.get("atlas-avenue-beat"), "https://example.com");
  assert.equal(atlasData.creator, undefined);
  assert.equal(atlasData.publisher, undefined, "Network affiliation must not imply publishing ownership");
  assert.equal(data.creator[0]["@type"], "Person");
  assert.equal(data.creator[0].identifier, "k-a-statz");
  assert.equal(data.producer[0]["@type"], "Organization");
  assert.ok(data.producer[0]["@id"].endsWith("/creators/fool-and-scholar-productions#entity"));
});

test("sparse creator pages keep the record useful without dashboard statistics", () => {
  const template = fs.readFileSync(path.join(root, "creators.html"), "utf8");
  const sparseEntity = entities.find((entity) => entity.id === "j-barton-mitchell");
  const sparseHtml = renderEntityPage(template, { entity: sparseEntity, entities, shows, siteUrl: "https://example.com" });

  assert.match(sparseHtml, /entity-detail-overview--compact/);
  assert.match(sparseHtml, /Sources reviewed/);
  assert.match(sparseHtml, /J\. Barton Mitchell/);
  assert.doesNotMatch(sparseHtml, /Listening routes|Genres represented/);

  const richEntity = entities.find((entity) => entity.id === "7-lamb-productions");
  const richHtml = renderEntityPage(template, { entity: richEntity, entities, shows, siteUrl: "https://example.com" });
  assert.doesNotMatch(richHtml, /entity-detail-overview--compact/);
  assert.match(richHtml, /Listening routes/);
  assert.match(richHtml, /Genres represented/);
  assert.match(richHtml, /Filter connected shows/);
  assert.match(richHtml, /data-entity-show-search=/);
  assert.match(richHtml, /Source trail/);
  assert.match(richHtml, /Other entities on these shows/);
});

test("creator SEO exposes unique intent, rich catalogue lists, social images, and review dates", () => {
  const directory = buildEntityPageData({ entities, shows, siteUrl: "https://example.com" });
  const directoryEntities = getPublicDirectoryEntities(entities, shows);
  const connectedShowCount = shows.filter((show) => show.status === "published" && (show.entityLinks || []).some((link) => directoryEntities.some((entity) => entity.id === link.entityId))).length;
  assert.equal(directory.metadata.title, "Audio Drama Production Companies, Studios & Networks | The Echo Archives");
  assert.match(directory.metadata.description, new RegExp(`These ${directoryEntities.length} production companies, studios, and networks connect to archive shows`, "i"));
  assert.match(directory.metadata.description, /credited writers, actors, and narrators in search and show credits/i);
  assert.match(directory.metadata.imageUrl, /\/images\/generated\/social\/default\.png$/);

  const directoryList = directory.structuredData["@graph"].find((entry) => entry["@type"] === "ItemList");
  assert.equal(directoryList.numberOfItems, directoryEntities.length);
  assert.equal(directoryList.itemListOrder, "https://schema.org/ItemListOrderAscending");
  assert.equal(directoryList.itemListElement[0].item["@type"], "Organization");
  assert.equal(directoryList.itemListElement[0].item.sameAs[0], entities.find((entity) => entity.id === "7-lamb-productions").website);

  const entity = entities.find((record) => record.id === "7-lamb-productions");
  const detail = buildEntityPageData({ entity, entities, shows, collections: [], siteUrl: "https://example.com" });
  assert.equal(detail.metadata.title, "7 Lamb Productions — Audio Drama Production Company | The Echo Archives");
  assert.match(detail.metadata.description, /6 shows/i);
  assert.match(detail.metadata.description, /Atlas Avenue Beat/i);
  assert.equal(detail.metadata.imageUrl, `https://example.com/images/generated/social/creators/${entity.id}.png`);

  const graph = detail.structuredData["@graph"];
  const page = graph.find((entry) => entry["@type"] === "CollectionPage");
  const list = graph.find((entry) => entry["@type"] === "ItemList");
  const entityData = graph.find((entry) => entry["@type"] === "Organization");
  assert.equal(page.mainEntity["@id"], "https://example.com/creators/7-lamb-productions#entity");
  assert.equal(page.dateModified, entity.reviewedAt);
  assert.equal(entityData.mainEntityOfPage["@id"], page["@id"]);
  assert.equal(entityData.dateModified, entity.reviewedAt);
  assert.equal(list.itemListElement.length, 6);
  assert.equal(list.itemListElement[0].item["@type"], "PodcastSeries");
  assert.match(list.itemListElement[0].item.description, /audio drama|podcast|detective/i);
});

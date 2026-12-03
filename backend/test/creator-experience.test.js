const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const projectRoot = path.resolve(__dirname, "../..");
let createDrafts;
let seedStateFromParams;
let buildPayload;
let getSuccessDetails;

test.before(async () => {
  const stateModule = await import(pathToFileURL(path.join(projectRoot, "shared/app/submit/state.js")));
  const apiModule = await import(pathToFileURL(path.join(projectRoot, "shared/app/submit/api.js")));
  createDrafts = stateModule.createDrafts;
  seedStateFromParams = stateModule.seedStateFromParams;
  buildPayload = apiModule.buildPayload;
  getSuccessDetails = apiModule.getSuccessDetails;
});

function seedCorrection(search, showMap = new Map([["impact-winter", { id: "impact-winter", title: "Impact Winter" }]])) {
  const priorWindow = global.window;
  const state = {
    activeMode: "show",
    drafts: createDrafts(),
    showMap,
    searchOpen: true,
  };
  global.window = { location: { search } };
  try {
    const route = seedStateFromParams(state);
    return { state, route };
  } finally {
    if (priorWindow === undefined) delete global.window;
    else global.window = priorWindow;
  }
}

test("existing creator profile context selects a correction and retains its record identity", () => {
  const { state, route } = seedCorrection(
    "?submissionType=correction&correctionType=creator-page&entityId=fool-and-scholar-productions&entityName=Fool%20%26%20Scholar%20Productions",
  );

  assert.equal(state.activeMode, "correction");
  assert.equal(state.drafts.correction.correctionType, "creator-page");
  assert.equal(state.drafts.correction.creatorPageId, "fool-and-scholar-productions");
  assert.equal(state.drafts.correction.creatorPageName, "Fool & Scholar Productions");
  assert.equal(state.drafts.correction.creatorPageIssue, "other");
  assert.equal(route.requestedEntityId, "fool-and-scholar-productions");
  assert.equal(route.requestedEntityName, "Fool & Scholar Productions");
});

test("missing creator records remain available from direct correction visits", () => {
  const { state } = seedCorrection(
    "?submissionType=correction&correctionType=creator-page&entityName=New%20Studio",
  );

  assert.equal(state.drafts.correction.correctionType, "creator-page");
  assert.equal(state.drafts.correction.creatorPageId, "");
  assert.equal(state.drafts.correction.creatorPageName, "New Studio");
  assert.equal(state.drafts.correction.creatorPageIssue, "missing-page");
});

test("show context without an explicit issue defaults to factual metadata correction", () => {
  const { state, route } = seedCorrection("?submissionType=correction&showId=impact-winter");

  assert.equal(state.drafts.correction.correctionType, "metadata");
  assert.equal(state.drafts.correction.existingShowId, "impact-winter");
  assert.equal(state.drafts.correction.showSearch, "Impact Winter");
  assert.equal(route.requestedShowId, "impact-winter");

  const whileLookupLoads = seedCorrection("?submissionType=correction&showId=impact-winter", new Map());
  assert.equal(whileLookupLoads.state.drafts.correction.correctionType, "metadata");
  assert.equal(whileLookupLoads.route.requestedShowId, "impact-winter");
});

test("invalid or conflicting entity parameters do not attach unrelated records", () => {
  const { state, route } = seedCorrection(
    "?submissionType=correction&correctionType=metadata&entityId=fool-and-scholar-productions&entityName=Unrelated",
  );

  assert.equal(state.drafts.correction.correctionType, "metadata");
  assert.equal(state.drafts.correction.creatorPageId, "");
  assert.equal(state.drafts.correction.creatorPageName, "");
  assert.equal(route.requestedEntityId, "");
  assert.equal(route.requestedEntityName, "");

  const invalidId = seedCorrection(
    "?submissionType=correction&correctionType=creator-page&entityId=not%2Fa%2Fvalid%2Fid&entityName=New%20Studio",
  );
  assert.equal(invalidId.state.drafts.correction.creatorPageId, "");
  assert.equal(invalidId.state.drafts.correction.creatorPageName, "New Studio");
  assert.equal(invalidId.state.drafts.correction.creatorPageIssue, "missing-page");
});

test("tag and category corrections use the existing generic metadata schema", () => {
  const priorDocument = global.document;
  const priorInputClass = global.HTMLInputElement;
  global.document = { querySelector: () => null };
  global.HTMLInputElement = class HTMLInputElement {};
  try {
    const draft = createDrafts().correction;
    draft.correctionType = "metadata";
    draft.metadataField = "tags";
    draft.proposedMetadataValue = "Horror, mystery";
    draft.sourceLinks = [{ url: "https://example.com/official-show" }];

    const payload = buildPayload("correction", draft, new Map());
    assert.deepEqual(payload.correctionDetails, {
      field: "other",
      proposedValue: "Tags/categories: Horror, mystery",
    });
  } finally {
    if (priorDocument === undefined) delete global.document;
    else global.document = priorDocument;
    if (priorInputClass === undefined) delete global.HTMLInputElement;
    else global.HTMLInputElement = priorInputClass;
  }
});

test("submission receipts show only safe references and never imply approval", () => {
  const validId = "2aef29f6-bbb2-4b60-9c67-20f37bb323dc";
  const showReceipt = getSuccessDetails("show", validId);
  assert.equal(showReceipt.submissionId, validId);
  assert.match(showReceipt.message, /receipt does not guarantee inclusion/i);

  const verificationReceipt = getSuccessDetails("creator-verification", "not-a-uuid");
  assert.equal(verificationReceipt.submissionId, "");
  assert.match(verificationReceipt.message, /selected show and the role you described/i);
  assert.doesNotMatch(verificationReceipt.message, /verified successfully/i);

  const filteredReceipt = getSuccessDetails("correction");
  assert.equal(filteredReceipt.submissionId, "");
  assert.doesNotMatch(filteredReceipt.message, /email|status update/i);
});

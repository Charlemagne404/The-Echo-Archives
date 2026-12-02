const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { readBenchmarkContext } = require("../lib/discovery-golden-benchmark");
const {
  buildBlindReviewBundle,
  renderReviewerHtml,
  resolveReviewResponses,
  writeBlindReviewBundle,
  writeResolvedJudgments,
} = require("../lib/discovery-relevance-packets");
const { parseArguments: parsePrepareArguments } = require("../prepare-discovery-relevance");
const { assertOutsideRepository, parseArguments: parseResolveArguments } = require("../resolve-discovery-relevance-responses");

const siteRoot = path.resolve(__dirname, "../..");
const corpusPath = path.join(siteRoot, "docs/2.0/discovery-benchmark/golden-queries.v1.json");
const corpusBytes = fs.readFileSync(corpusPath);
const corpus = JSON.parse(corpusBytes.toString("utf8"));
const judgmentSchema = JSON.parse(fs.readFileSync(path.join(siteRoot, "docs/2.0/discovery-benchmark/relevance-judgments.v1.schema.json"), "utf8"));
const context = readBenchmarkContext(siteRoot);
const generation = {
  siteRoot,
  corpus,
  corpusBytes,
  context,
  reviewers: 3,
  seed: "cathedral-packet-test-seed-2026",
  generatedAt: "2026-12-02T12:00:00.000Z",
};

function buildBundle() {
  return buildBlindReviewBundle(generation);
}

function buildResponse(bundle, overrides = {}) {
  const packet = bundle.reviewerPackets[0];
  let index = 0;
  const judgments = packet.cases.flatMap((caseEntry) => caseEntry.candidates.map((candidate) => {
    index += 1;
    return {
      judgmentId: `judgment-${String(index).padStart(8, "0")}`,
      candidateSetId: caseEntry.candidateSetId,
      queryCaseId: caseEntry.queryCaseId,
      queryText: caseEntry.queryText,
      surface: caseEntry.surface,
      candidateType: candidate.candidateType,
      candidateCode: candidate.candidateCode,
      status: "judged",
      grade: 2,
      confidence: 3,
      rationale: "The public details support this fit for the stated query.",
      judgedAt: "2026-12-02T12:00:00.000Z",
    };
  }));
  return {
    schemaVersion: 1,
    protocolVersion: "1.0.0",
    catalogueRevision: packet.catalogueRevision,
    reviewerCode: packet.reviewerCode,
    reviewerType: "listener",
    judgments,
    ...overrides,
  };
}

function assertSchemaValue(value, rule, label) {
  if (rule.const !== undefined) assert.equal(value, rule.const, `${label} must equal its schema const`);
  if (rule.enum) assert.ok(rule.enum.includes(value), `${label} must be in its schema enum`);
  if (rule.type) {
    const types = Array.isArray(rule.type) ? rule.type : [rule.type];
    const matchesType = (type) => {
      if (type === "null") return value === null;
      if (type === "array") return Array.isArray(value);
      if (type === "object") return value !== null && typeof value === "object" && !Array.isArray(value);
      if (type === "integer") return Number.isInteger(value);
      if (type === "number") return typeof value === "number" && Number.isFinite(value);
      return typeof value === type;
    };
    assert.ok(types.some(matchesType), `${label} must match its schema type`);
  }
  if (typeof value === "string") {
    if (rule.pattern) assert.match(value, new RegExp(rule.pattern), `${label} must match its schema pattern`);
    if (rule.minLength !== undefined) assert.ok(Array.from(value).length >= rule.minLength, `${label} is shorter than its schema minimum`);
    if (rule.maxLength !== undefined) assert.ok(Array.from(value).length <= rule.maxLength, `${label} is longer than its schema maximum`);
    if (rule.format === "date-time") assert.ok(Number.isFinite(Date.parse(value)), `${label} must be a date-time`);
  }
  if (typeof value === "number") {
    if (rule.minimum !== undefined) assert.ok(value >= rule.minimum, `${label} is below its schema minimum`);
    if (rule.maximum !== undefined) assert.ok(value <= rule.maximum, `${label} is above its schema maximum`);
  }
}

function assertResolvedDocumentMatchesSchema(document, schema) {
  assert.deepEqual(Object.keys(document).sort(), [...schema.required].sort());
  for (const [key, rule] of Object.entries(schema.properties)) assertSchemaValue(document[key], rule, key);

  const judgmentDefinition = schema.$defs.judgment;
  const judgmentKeys = Object.keys(judgmentDefinition.properties).sort();
  for (const [index, judgment] of document.judgments.entries()) {
    assert.deepEqual(Object.keys(judgment).sort(), judgmentKeys, `judgment ${index} must have only declared schema fields`);
    for (const requiredKey of judgmentDefinition.required) assert.ok(Object.hasOwn(judgment, requiredKey), `judgment ${index} is missing ${requiredKey}`);
    for (const [key, rule] of Object.entries(judgmentDefinition.properties)) assertSchemaValue(judgment[key], rule, `judgment ${index}.${key}`);
    if (judgment.status === "judged") {
      assert.ok(Number.isInteger(judgment.grade) && judgment.grade >= 0 && judgment.grade <= 3);
    } else {
      assert.equal(judgment.grade, null);
    }
  }
}

test("preparation CLI requires a private external output directory and validates reviewer count", () => {
  assert.throws(() => parsePrepareArguments([]), /--output-dir PATH is required/);
  assert.throws(() => parsePrepareArguments(["--output-dir", "/tmp/review", "--reviewers", "0"]), /between 1 and 30/);
  assert.deepEqual(parsePrepareArguments(["--output-dir=/tmp/review", "--reviewers=4"]), {
    outputDirectory: "/tmp/review",
    reviewers: 4,
    seed: "",
  });
  assert.throws(() => assertOutsideRepository(path.join(siteRoot, "review-output.json")), /outside the repository/);
  assert.doesNotThrow(() => assertOutsideRepository(path.join(os.tmpdir(), "review-output.json")));
});

test("review packets are reproducible, randomized, and separate from ranking details", () => {
  const first = buildBundle();
  const second = buildBundle();
  assert.deepEqual(first.reviewerPackets, second.reviewerPackets);
  assert.deepEqual(first.evaluationManifest, second.evaluationManifest);
  assert.equal(first.reviewerPackets.length, 3);
  assert.equal(first.evaluationManifest.cases.length, corpus.cases.length);
  assert.ok(first.evaluationManifest.cases.some((entry) => entry.candidates.length > 0));

  const nonemptyCase = first.reviewerPackets[0].cases.find((entry) => entry.candidates.length > 1);
  assert.ok(nonemptyCase);
  const reviewerOneOrder = nonemptyCase.candidates.map((candidate) => candidate.candidateCode);
  const reviewerTwoOrder = first.reviewerPackets[1].cases.find((entry) => entry.candidateSetId === nonemptyCase.candidateSetId).candidates.map((candidate) => candidate.candidateCode);
  assert.notDeepEqual(reviewerOneOrder, reviewerTwoOrder);
  assert.deepEqual(reviewerOneOrder, second.reviewerPackets[0].cases.find((entry) => entry.candidateSetId === nonemptyCase.candidateSetId).candidates.map((candidate) => candidate.candidateCode));

  const publicJson = JSON.stringify(first.reviewerPackets);
  assert.equal(publicJson.includes("candidateId"), false);
  assert.equal(publicJson.includes("currentV1Rank"), false);
  assert.equal(publicJson.includes("discoveryV2Rank"), false);
  assert.equal(publicJson.includes("privateSeed"), false);
  assert.equal(publicJson.includes("current-v1"), false);
  assert.equal(publicJson.includes("discovery-v2"), false);
  for (const packet of first.reviewerPackets) {
    for (const caseEntry of packet.cases) {
      for (const candidate of caseEntry.candidates) {
        const forbiddenKeys = ["candidateId", "currentV1Rank", "discoveryV2Rank", "ratings", "showIds", "coverShowIds", "showReasons", "archiveTake", "similarReasons"];
        assert.ok(!Object.keys(candidate).some((key) => forbiddenKeys.includes(key)));
        assert.ok(["show", "collection"].includes(candidate.candidateType));
        if (candidate.candidateType === "collection") assert.equal(Object.hasOwn(candidate, "coverAsset"), false);
      }
    }
  }
});

test("collection review cards omit member artwork and candidate data from packet fields", () => {
  const bundle = buildBundle();
  const collectionPacket = bundle.reviewerPackets[0].cases.find((entry) => entry.surface === "collections-search" && entry.candidates.length);
  assert.ok(collectionPacket);
  for (const candidate of collectionPacket.candidates) {
    assert.equal(candidate.candidateType, "collection");
    assert.equal(Object.hasOwn(candidate, "coverAsset"), false);
    assert.equal(Object.hasOwn(candidate, "showIds"), false);
    assert.equal(Object.hasOwn(candidate, "coverShowIds"), false);
    assert.equal(Object.hasOwn(candidate, "showReasons"), false);
  }
});

test("review HTML escapes catalogue text and contains no retrieval labels or remote fetches", () => {
  const bundle = buildBundle();
  const packet = JSON.parse(JSON.stringify(bundle.reviewerPackets[0]));
  packet.cases[0].candidates[0].title = "<script>alert('x')</script>";
  const html = renderReviewerHtml(packet);
  assert.ok(html.includes("&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;"));
  assert.equal(html.includes("<script>alert('x')</script>"), false);
  assert.equal(html.includes("current-v1"), false);
  assert.equal(html.includes("discovery-v2"), false);
  assert.equal(html.includes("fetch("), false);
  assert.equal(/\b(?:src|href)\s*=\s*["']https?:\/\//iu.test(html), false);
  assert.ok(html.includes("aria-live=\"assertive\""));
  assert.ok(html.includes("Download completed judgments"));
});

test("blind responses resolve through the private manifest only after complete validation", () => {
  const bundle = buildBundle();
  const response = buildResponse(bundle);
  const resolved = resolveReviewResponses(response, bundle.evaluationManifest);
  const expectedCount = bundle.evaluationManifest.cases.reduce((count, item) => count + item.candidates.length, 0);
  assert.equal(resolved.judgments.length, expectedCount);
  assert.ok(resolved.judgments.every((judgment) => typeof judgment.candidateId === "string" && !Object.hasOwn(judgment, "candidateCode")));
  assert.ok(resolved.judgments.every((judgment) => !Object.hasOwn(judgment, "rank") && !Object.hasOwn(judgment, "score")));

  const unknownCode = buildResponse(bundle);
  unknownCode.judgments[0].candidateCode = "candidate-ffffffffffffffffffff";
  assert.throws(() => resolveReviewResponses(unknownCode, bundle.evaluationManifest), /not in the private manifest/);

  const incomplete = buildResponse(bundle);
  incomplete.judgments.pop();
  assert.throws(() => resolveReviewResponses(incomplete, bundle.evaluationManifest), /exactly one judgment/);

  const injectedRank = buildResponse(bundle);
  injectedRank.judgments[0].rank = 1;
  assert.throws(() => resolveReviewResponses(injectedRank, bundle.evaluationManifest), /unsupported field/);
  assert.throws(() => resolveReviewResponses(buildResponse(bundle, { rank: 1 }), bundle.evaluationManifest), /unsupported top-level field/);
});

test("resolved canonical judgments match the declared schema for both packet surfaces", () => {
  const bundle = buildBundle();
  const resolved = resolveReviewResponses(buildResponse(bundle), bundle.evaluationManifest);
  assertResolvedDocumentMatchesSchema(resolved, judgmentSchema);
  assert.deepEqual(
    [...new Set(resolved.judgments.map((judgment) => judgment.surface))].sort(),
    [...judgmentSchema.$defs.judgment.properties.surface.enum].sort(),
  );
});

test("resolved judgment files are private and cannot overwrite existing files", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "echo-discovery-resolved-"));
  try {
    const output = path.join(temp, "judgments.json");
    const document = { schemaVersion: 1, protocolVersion: "1.0.0", catalogueRevision: "sha256:" + "a".repeat(64), judgments: [] };
    assert.equal(writeResolvedJudgments(output, document), output);
    assert.equal(fs.statSync(output).mode & 0o777, 0o600);
    assert.throws(() => writeResolvedJudgments(output, document), /already exists/);
    assert.deepEqual(parseResolveArguments(["--manifest", "manifest.json", "--responses", "response.json", "--output", output]), {
      manifestPath: "manifest.json",
      responsesPath: "response.json",
      outputPath: output,
    });
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("review bundle writes private manifest separately and refuses overwrite", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "echo-discovery-bundle-"));
  try {
    const output = path.join(temp, "review-bundle");
    const bundle = {
      reviewerPackets: [{
        schemaVersion: 1,
        protocolVersion: "1.0.0",
        packetType: "blind-discovery-relevance-review",
        generatedAt: "2026-12-02T12:00:00.000Z",
        catalogueRevision: "sha256:" + "b".repeat(64),
        corpusVersion: "1.2.0",
        reviewerCode: "reviewer-01",
        instructions: { gradeScale: [], judgment: "Judge candidates.", privacy: "Do not add personal data." },
        cases: [],
      }],
      evaluationManifest: { manifestVersion: 1, privateSeed: "private-test-seed", cases: [] },
      copiedAssets: new Map(),
    };
    assert.equal(writeBlindReviewBundle(output, bundle, siteRoot), output);
    assert.equal(fs.statSync(path.join(output, "private/evaluation-manifest.json")).mode & 0o777, 0o600);
    assert.ok(fs.existsSync(path.join(output, "reviewers/reviewer-01.html")));
    assert.ok(fs.readFileSync(path.join(output, "SHARING.txt"), "utf8").includes("Never share private/evaluation-manifest.json"));
    assert.throws(() => writeBlindReviewBundle(output, bundle, siteRoot), /already exists/);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("packet and judgment writers reject symlinked parents that alias repository directories", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "echo-discovery-symlink-output-"));
  try {
    const repositoryAlias = path.join(temp, "repository-tools");
    fs.symlinkSync(path.join(siteRoot, "tools"), repositoryAlias, "dir");
    const bundleName = `review-${path.basename(temp)}`;
    const judgmentsName = `judgments-${path.basename(temp)}.json`;
    const bundleOutput = path.join(repositoryAlias, bundleName);
    const judgmentsOutput = path.join(repositoryAlias, judgmentsName);
    assert.throws(() => assertOutsideRepository(judgmentsOutput), /symlinked parent directory/);
    assert.throws(() => writeBlindReviewBundle(bundleOutput, {
      reviewerPackets: [],
      evaluationManifest: { manifestVersion: 1 },
      copiedAssets: new Map(),
    }, siteRoot), /symlinked parent directory/);
    assert.throws(() => writeResolvedJudgments(judgmentsOutput, { schemaVersion: 1, judgments: [] }), /symlinked parent directory/);
    assert.equal(fs.existsSync(path.join(siteRoot, "tools", bundleName)), false);
    assert.equal(fs.existsSync(path.join(siteRoot, "tools", judgmentsName)), false);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("private writers refuse a parent directory that other users can replace", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "echo-discovery-unprotected-output-"));
  const unsafeParent = path.join(temp, "unsafe-parent");
  fs.mkdirSync(unsafeParent, { mode: 0o700 });
  fs.chmodSync(unsafeParent, 0o777);
  try {
    const output = path.join(unsafeParent, "judgments.json");
    assert.throws(() => writeResolvedJudgments(output, { schemaVersion: 1, judgments: [] }), /writable by other users without sticky-directory protection/);
    assert.equal(fs.existsSync(output), false);
  } finally {
    fs.chmodSync(unsafeParent, 0o700);
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test("private writers refuse an attacker-owned sticky output parent", {
  skip: typeof process.getuid !== "function" || process.getuid() !== 0,
}, () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "echo-discovery-foreign-owner-"));
  const attackerParent = path.join(temp, "attacker-parent");
  fs.mkdirSync(attackerParent, { mode: 0o1777 });
  fs.chownSync(attackerParent, 65534, 65534);
  try {
    assert.throws(
      () => writeResolvedJudgments(path.join(attackerParent, "judgments.json"), { schemaVersion: 1, judgments: [] }),
      /not controlled by the current user or root/,
    );
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

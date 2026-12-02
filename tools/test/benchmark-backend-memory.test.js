const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");

const { parseArgs, summarizeCpuProfile } = require("../benchmark-backend-memory");
const similarityFileUrl = pathToFileURL(path.resolve(__dirname, "../../shared/archive-similarity.js")).href;

test("backend memory benchmark defaults to a bounded local mixed profile", () => {
  assert.deepEqual(parseArgs([]), {
    profile: "mixed",
    concurrency: 16,
    requests: 500,
    idleSeconds: 30,
    cpuProfile: false,
  });
});

test("backend memory benchmark accepts bounded crawler and idle controls", () => {
  assert.deepEqual(parseArgs(["crawler", "128", "0", "300"]), {
    profile: "crawler",
    concurrency: 128,
    requests: 0,
    idleSeconds: 300,
    cpuProfile: false,
  });
});

test("backend memory benchmark accepts the opt-in CPU profile flag", () => {
  assert.deepEqual(parseArgs(["browse", "32", "500", "0", "--cpu-profile"]), {
    profile: "browse",
    concurrency: 32,
    requests: 500,
    idleSeconds: 0,
    cpuProfile: true,
  });
});

test("CPU profile summary aggregates sampled self time by function and source location", () => {
  const summary = summarizeCpuProfile({
    nodes: [
      { id: 1, callFrame: { functionName: "compareShows", url: similarityFileUrl, lineNumber: 8 } },
      { id: 2, callFrame: { functionName: "getPublicSimilarityMatches", url: similarityFileUrl, lineNumber: 19 } },
    ],
    samples: [1, 2, 1, 1],
    timeDeltas: [1000, 2000, 3000, 4000],
  });
  assert.deepEqual(summary, {
    samples: 4,
    sampledDurationMs: 10,
    topFunctions: [
      { functionName: "compareShows", file: "shared/archive-similarity.js", line: 9, samples: 3, selfTimeMs: 8 },
      { functionName: "getPublicSimilarityMatches", file: "shared/archive-similarity.js", line: 20, samples: 1, selfTimeMs: 2 },
    ],
  });
});

test("backend memory benchmark rejects invalid profiles and unbounded samples", () => {
  for (const args of [
    ["unknown"],
    ["mixed", "0"],
    ["mixed", "129"],
    ["mixed", "16", "10001"],
    ["mixed", "16", "0"],
    ["crawler", "16", "1", "301"],
    ["mixed", "16", "10", "30", "unexpected"],
    ["mixed", "16", "10", "30", "--cpu-profile", "--cpu-profile"],
  ]) {
    assert.throws(() => parseArgs(args), /Usage:/, args.join(" "));
  }
});

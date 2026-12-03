const assert = require("node:assert/strict");
const test = require("node:test");

const {
  DEFAULT_ITERATIONS,
  DEFAULT_SHOW_IDS,
  estimateSelectionCandidateVisits,
  parseArgs,
  percentile,
  summarizeMeasurements,
} = require("../benchmark-show-detail");

test("show-detail benchmark defaults to a reproducible authored route sample", () => {
  assert.deepEqual(parseArgs([]), { showIds: DEFAULT_SHOW_IDS, iterations: DEFAULT_ITERATIONS });
});

test("show-detail benchmark accepts explicit unique route IDs", () => {
  assert.deepEqual(parseArgs(["--shows=unwell,mirrors,unwell"]), {
    showIds: ["unwell", "mirrors"],
    iterations: DEFAULT_ITERATIONS,
  });
  assert.deepEqual(parseArgs(["--shows", "unwell,mirrors", "--iterations=2"]), {
    showIds: ["unwell", "mirrors"],
    iterations: 2,
  });
});

test("show-detail benchmark rejects unknown or empty controls", () => {
  assert.throws(() => parseArgs(["--unknown"]), /Usage:/);
  assert.throws(() => parseArgs(["--shows="]), /at least one show ID/);
  assert.throws(() => parseArgs(["--iterations=0"]), /integer from 1 to 10/);
  assert.throws(() => parseArgs(["--iterations=1.5"]), /integer from 1 to 10/);
  assert.equal(percentile([], 0.95), null);
});

test("show-detail benchmark reports nearest-rank percentiles and empty samples", () => {
  assert.equal(percentile([5, 1, 4, 2, 3], 0.95), 5);
  assert.deepEqual(summarizeMeasurements([10, 20, 30]), { count: 3, p50Ms: 20, p95Ms: 30, maxMs: 30 });
  assert.deepEqual(summarizeMeasurements([]), { count: 0, p50Ms: null, p95Ms: null, maxMs: null });
});

test("show-detail benchmark estimates remaining-candidate visits for the selection limit", () => {
  assert.equal(estimateSelectionCandidateVisits(0), 0);
  assert.equal(estimateSelectionCandidateVisits(3), 6);
  assert.equal(estimateSelectionCandidateVisits(10), 34);
  assert.equal(estimateSelectionCandidateVisits(10, 2), 19);
  assert.equal(estimateSelectionCandidateVisits(Number.NaN), 0);
});

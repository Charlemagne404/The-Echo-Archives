const assert = require("node:assert/strict");
const test = require("node:test");

const { parseArgs, percentile, summarize } = require("../benchmark-show-route");

test("show-route benchmark defaults to a reproducible synthetic request sample", () => {
  assert.deepEqual(parseArgs([]), {
    size: 25_000,
    warmupRequests: 3,
    requests: 20,
    concurrency: 1,
    json: false,
  });
});

test("show-route benchmark parses and validates route sample controls", () => {
  assert.deepEqual(parseArgs([
    "--size=1000",
    "--warmup-requests", "0",
    "--requests=5",
    "--concurrency", "3",
    "--json",
  ]), {
    size: 1000,
    warmupRequests: 0,
    requests: 5,
    concurrency: 3,
    json: true,
  });

  assert.throws(() => parseArgs(["--size", "0"]), /positive integer/);
  assert.throws(() => parseArgs(["--warmup-requests", "-1"]), /non-negative integer/);
  assert.throws(() => parseArgs(["--requests", "0"]), /positive integer/);
  assert.throws(() => parseArgs(["--concurrency", "0"]), /positive integer/);
  assert.throws(() => parseArgs(["--unknown"]), /Unknown argument/);
});

test("show-route benchmark reports nearest-rank percentiles and explicit units", () => {
  assert.equal(percentile([5, 1, 4, 2, 3], 0.95), 5);
  assert.deepEqual(summarize([10, 20, 30]), {
    count: 3,
    averageMs: 20,
    medianMs: 20,
    p95Ms: 30,
    minMs: 10,
    maxMs: 30,
  });
  assert.equal(summarize([100, 200], "Bytes").averageBytes, 150);
});

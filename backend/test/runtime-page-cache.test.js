const test = require("node:test");
const assert = require("node:assert/strict");
const { RuntimePageCache } = require("../lib/runtime-page-cache");

test("runtime page cache promotes hits and evicts the least recently used entry", () => {
  const cache = new RuntimePageCache({ maxEntries: 2, maxBytes: 100 });
  cache.set("rev:one", "one");
  cache.set("rev:two", "two");
  assert.equal(cache.get("rev:one"), "one");
  cache.set("rev:three", "three");
  assert.equal(cache.get("rev:two"), undefined);
  assert.equal(cache.get("rev:one"), "one");
  assert.equal(cache.size, 2);
});

test("runtime page cache stays within its byte limit and drops old revisions", () => {
  const cache = new RuntimePageCache({ maxEntries: 5, maxBytes: 8 });
  cache.set("old:one", "1234");
  cache.set("old:two", "5678");
  cache.get("old:one");
  cache.set("new:one", "abcd");
  assert.equal(cache.bytes <= 8, true);
  cache.retainRevision("new");
  assert.equal(cache.get("old:one"), undefined);
  assert.equal(cache.get("new:one"), "abcd");
  assert.equal(cache.set("new:oversized", "123456789"), false);
  assert.equal(cache.bytes <= 8, true);
});

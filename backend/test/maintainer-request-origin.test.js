const test = require("node:test");
const assert = require("node:assert/strict");

const { isSameOriginMaintainerRequest } = require("../lib/maintainer-request-origin");

function makeRequest(headers = {}) {
  const normalizedHeaders = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  );
  return {
    protocol: "https",
    headers: normalizedHeaders,
    get(name) {
      return normalizedHeaders[name.toLowerCase()] || "";
    },
  };
}

test("maintainer mutations accept matching Origin and same-origin Fetch Metadata", () => {
  assert.equal(isSameOriginMaintainerRequest(makeRequest({
    host: "echoarchives.net",
    origin: "https://echoarchives.net",
    "sec-fetch-site": "same-origin",
  })), true);
});

test("maintainer mutations reject same-site sibling and cross-site browser origins", () => {
  assert.equal(isSameOriginMaintainerRequest(makeRequest({
    host: "echoarchives.net",
    origin: "https://sibling.echoarchives.net",
    "sec-fetch-site": "same-site",
  })), false);
  assert.equal(isSameOriginMaintainerRequest(makeRequest({
    host: "echoarchives.net",
    origin: "https://attacker.example",
    "sec-fetch-site": "cross-site",
  })), false);
});

test("maintainer origin checks support same-origin Referer and legacy non-browser clients", () => {
  assert.equal(isSameOriginMaintainerRequest(makeRequest({
    host: "echoarchives.net",
    referer: "https://echoarchives.net/maintainer/imports.html",
  })), true);
  assert.equal(isSameOriginMaintainerRequest(makeRequest({ host: "echoarchives.net" })), true);
});

test("side-effecting maintainer reads can require browser-origin metadata", () => {
  assert.equal(isSameOriginMaintainerRequest(makeRequest({ host: "echoarchives.net" }), {
    requireBrowserOriginMetadata: true,
  }), false);
  assert.equal(isSameOriginMaintainerRequest(makeRequest({
    host: "echoarchives.net",
    "sec-fetch-site": "same-origin",
  }), { requireBrowserOriginMetadata: true }), true);
});

test("maintainer origin checks fail closed on opaque and malformed origins", () => {
  assert.equal(isSameOriginMaintainerRequest(makeRequest({
    host: "echoarchives.net",
    origin: "null",
  })), false);
  assert.equal(isSameOriginMaintainerRequest(makeRequest({
    host: "echoarchives.net",
    origin: "not an origin",
  })), false);
  assert.equal(isSameOriginMaintainerRequest(makeRequest({
    host: "echoarchives.net",
    "sec-fetch-site": "none",
  })), false);
});

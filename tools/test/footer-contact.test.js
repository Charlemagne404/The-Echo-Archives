const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveBusinessContactLink } = require("../build-pages");

test("footer business enquiries use an explicit configured email or the official fallback", () => {
  assert.equal(
    resolveBusinessContactLink(""),
    '<a href="https://contact.continental-hub.com/">Business enquiries</a>',
  );
  assert.equal(
    resolveBusinessContactLink("archive@example.com"),
    '<a href="mailto:archive@example.com">Business enquiries</a>',
  );
  assert.throws(() => resolveBusinessContactLink("not-an-email"), /must be a valid email address/);
});

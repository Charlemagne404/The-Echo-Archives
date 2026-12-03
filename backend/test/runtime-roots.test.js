const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { resolveRuntimeRoots } = require("../lib/runtime-roots");

test("runtime roots remain pinned to the selected release after current switches", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-runtime-roots-"));
  try {
    const releaseA = path.join(tempDir, "release-a");
    const releaseB = path.join(tempDir, "release-b");
    const current = path.join(tempDir, "current");
    fs.mkdirSync(releaseA, { recursive: true });
    fs.mkdirSync(releaseB, { recursive: true });
    fs.symlinkSync(releaseA, current, "dir");

    const roots = resolveRuntimeRoots(current, path.join(current, "import-staging"));
    const nextLink = path.join(tempDir, "current.next");
    fs.symlinkSync(releaseB, nextLink, "dir");
    fs.renameSync(nextLink, current);

    assert.equal(fs.realpathSync(current), releaseB);
    assert.deepEqual(roots, {
      staticRoot: releaseA,
      stagingRoot: path.join(releaseA, "import-staging"),
    });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("in-release staging resolution rejects an intermediate symlink before creating through it", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-runtime-roots-"));
  try {
    const staticRoot = path.join(tempDir, "release");
    const externalStaging = path.join(tempDir, "external-staging");
    fs.mkdirSync(staticRoot, { recursive: true });
    fs.mkdirSync(externalStaging, { recursive: true });
    fs.symlinkSync(externalStaging, path.join(staticRoot, "import-staging"), "dir");

    assert.throws(
      () => resolveRuntimeRoots(staticRoot, path.join(staticRoot, "import-staging", "nested")),
      /symlink or non-directory component/,
    );
    assert.equal(fs.existsSync(path.join(externalStaging, "nested")), false);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

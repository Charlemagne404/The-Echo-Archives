const fs = require("node:fs");
const path = require("node:path");

function isWithin(parentPath, childPath) {
  const relativePath = path.relative(parentPath, childPath);
  return relativePath === ""
    || (relativePath !== ".." && !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath));
}

function ensureDirectoryPath(parentPath, relativePath) {
  let currentPath = parentPath;
  for (const component of relativePath.split(path.sep).filter(Boolean)) {
    if (component === "." || component === "..") throw new Error("The import staging path escapes the selected runtime release.");
    currentPath = path.join(currentPath, component);
    try {
      fs.mkdirSync(currentPath);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const stats = fs.lstatSync(currentPath);
    if (stats.isSymbolicLink() || !stats.isDirectory() || fs.realpathSync(currentPath) !== currentPath) {
      throw new Error("The import staging path contains a symlink or non-directory component.");
    }
  }
  return currentPath;
}

function resolveRuntimeRoots(staticRoot, stagingRoot) {
  if (!staticRoot || !stagingRoot) throw new Error("Runtime roots require a static root and an import staging root.");

  const configuredStaticRoot = path.resolve(staticRoot);
  const configuredStagingRoot = path.resolve(stagingRoot);
  const canonicalStaticRoot = fs.realpathSync(configuredStaticRoot);
  const relativeStagingRoot = path.relative(configuredStaticRoot, configuredStagingRoot);
  let canonicalStagingRoot;

  if (isWithin(configuredStaticRoot, configuredStagingRoot)) {
    const staticRootStats = fs.lstatSync(canonicalStaticRoot);
    if (!staticRootStats.isDirectory() || staticRootStats.isSymbolicLink()) {
      throw new Error("The selected runtime root must be a regular directory.");
    }
    canonicalStagingRoot = ensureDirectoryPath(canonicalStaticRoot, relativeStagingRoot);
    if (fs.realpathSync(configuredStagingRoot) !== canonicalStagingRoot) {
      throw new Error("The import staging root does not resolve within the selected runtime release.");
    }
  } else {
    fs.mkdirSync(configuredStagingRoot, { recursive: true });
    canonicalStagingRoot = fs.realpathSync(configuredStagingRoot);
  }

  if (fs.realpathSync(configuredStaticRoot) !== canonicalStaticRoot
    || fs.realpathSync(configuredStagingRoot) !== canonicalStagingRoot) {
    throw new Error("Runtime roots changed while selecting the active release.");
  }

  return { staticRoot: canonicalStaticRoot, stagingRoot: canonicalStagingRoot };
}

module.exports = { resolveRuntimeRoots };

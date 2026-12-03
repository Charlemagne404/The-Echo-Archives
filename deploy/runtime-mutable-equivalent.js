#!/usr/bin/env node
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const MUTABLE_PATHS_FILE = path.join(__dirname, "runtime-mutable-paths.sh");

function mutablePaths() {
  const contents = fs.readFileSync(MUTABLE_PATHS_FILE, "utf8");
  return [...contents.matchAll(/^\s{2}([A-Za-z0-9._/-]+)\s*$/gm)].map((match) => match[1]);
}

function assertRuntimeRoot(root) {
  if (!path.isAbsolute(root)) throw new Error("runtime root must be absolute");
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(root) !== root) {
    throw new Error("runtime root must be a regular directory");
  }
}

function regularFileDigest(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

async function compareCandidateNode(candidatePath, activePath) {
  let candidateStat;
  try {
    candidateStat = fs.lstatSync(candidatePath);
  } catch (error) {
    if (error.code === "ENOENT") return 0;
    throw error;
  }

  let activeStat;
  try {
    activeStat = fs.lstatSync(activePath);
  } catch (error) {
    if (error.code === "ENOENT") return 1;
    throw error;
  }

  if (candidateStat.isSymbolicLink() || activeStat.isSymbolicLink()) {
    return candidateStat.isSymbolicLink()
      && activeStat.isSymbolicLink()
      && fs.readlinkSync(candidatePath) === fs.readlinkSync(activePath)
      ? 0
      : 1;
  }
  if (candidateStat.isDirectory() || activeStat.isDirectory()) {
    if (!candidateStat.isDirectory() || !activeStat.isDirectory()) return 1;
    let unique = 0;
    const names = fs.readdirSync(candidatePath).sort();
    for (const name of names) {
      unique += await compareCandidateNode(
        path.join(candidatePath, name),
        path.join(activePath, name),
      );
    }
    return unique;
  }
  if (!candidateStat.isFile() || !activeStat.isFile()) return 1;
  if (candidateStat.size !== activeStat.size) return 1;
  return (await regularFileDigest(candidatePath)) === (await regularFileDigest(activePath)) ? 0 : 1;
}

async function main() {
  const [activeRoot, candidateRoot] = process.argv.slice(2);
  if (process.argv.length !== 4) throw new Error("usage: runtime-mutable-equivalent.js <active-runtime> <candidate-runtime>");
  assertRuntimeRoot(activeRoot);
  assertRuntimeRoot(candidateRoot);
  if (activeRoot === candidateRoot) throw new Error("active and candidate runtime roots must differ");

  const result = await compareRuntimeMutable(activeRoot, candidateRoot);
  process.stdout.write(JSON.stringify(result) + "\n");
  if (!result.equivalent) process.exitCode = 10;
}

async function compareRuntimeMutable(activeRoot, candidateRoot) {
  assertRuntimeRoot(activeRoot);
  assertRuntimeRoot(candidateRoot);
  if (activeRoot === candidateRoot) throw new Error("active and candidate runtime roots must differ");
  let uniquePaths = 0;
  const uniqueCategories = [];
  for (const relativePath of mutablePaths()) {
    const categoryUniquePaths = await compareCandidateNode(
      path.join(candidateRoot, relativePath),
      path.join(activeRoot, relativePath),
    );
    uniquePaths += categoryUniquePaths;
    if (categoryUniquePaths > 0) uniqueCategories.push({ category: relativePath, uniquePaths: categoryUniquePaths });
  }
  return { equivalent: uniquePaths === 0, uniquePaths, uniqueCategories };
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write("Could not compare runtime mutable state: " + (error.message || String(error)) + "\n");
    process.exitCode = 2;
  });
}

module.exports = { compareRuntimeMutable };

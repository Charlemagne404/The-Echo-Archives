#!/usr/bin/env node
"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { beginCatalogRuntimeSnapshot } = require("../tools/lib/catalog-publication-transaction");
const { compareRuntimeMutable } = require("./runtime-mutable-equivalent");

function safeDirectory(directory, label) {
  if (!path.isAbsolute(directory)) throw new Error(`${label} must be absolute`);
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(directory) !== directory) {
    throw new Error(`${label} must be a regular directory`);
  }
}

function serviceOwner(environment) {
  const service = environment === "production"
    ? "echo-archives.service"
    : "echo-archives-staging.service";
  const user = execFileSync("/usr/bin/systemctl", ["show", service, "-p", "User", "--value"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
  const allowed = environment === "production"
    ? new Set(["echo-archives"])
    : new Set(["echo-archives", "echo-archives-staging"]);
  if (!allowed.has(user)) throw new Error("runtime service identity is not an allowed Echo account");
  const passwdLine = execFileSync("/usr/bin/getent", ["passwd", user], { encoding: "utf8" }).trim();
  const fields = passwdLine.split(":");
  const uid = Number(fields[2]);
  const gid = Number(fields[3]);
  if (fields.length < 7 || !Number.isInteger(uid) || uid < 1 || !Number.isInteger(gid) || gid < 1) {
    throw new Error("runtime service account metadata is invalid");
  }
  return { ownerUid: uid, ownerGid: gid };
}

async function pruneRuntimeMutable({
  environment,
  activeRoot,
  candidateRoot,
  apply = false,
  runtimeRoot = "/srv/echo-archives/runtime",
  ownerUid,
  ownerGid,
  onLockAcquired,
}) {
  if (environment !== "production" && environment !== "staging") {
    throw new Error("runtime environment must be production or staging");
  }
  if (typeof apply !== "boolean") throw new Error("apply must be a boolean");
  safeDirectory(activeRoot, "active runtime");
  safeDirectory(candidateRoot, "candidate runtime");
  if (
    path.dirname(activeRoot) !== path.dirname(candidateRoot) ||
    path.basename(activeRoot) === path.basename(candidateRoot) ||
    !/^[0-9a-f]{40}$/.test(path.basename(activeRoot)) ||
    !(/^[0-9a-f]{40}$/.test(path.basename(candidateRoot)) ||
      /^runtime-[0-9a-f]{40}\.[A-Za-z0-9]+$/.test(path.basename(candidateRoot)))
  ) {
    throw new Error("active and candidate runtimes must be safe sibling release or temporary runtime directories");
  }
  const expectedParent = path.join(runtimeRoot, environment);
  if (path.dirname(activeRoot) !== expectedParent) {
    throw new Error("runtime directories are outside the selected environment");
  }
  if ((ownerUid === undefined) !== (ownerGid === undefined)) {
    throw new Error("snapshot owner uid and gid must be provided together");
  }

  const snapshot = beginCatalogRuntimeSnapshot(activeRoot, ownerUid === undefined ? {} : { ownerUid, ownerGid });
  try {
    if (typeof onLockAcquired === "function") await onLockAcquired();
    const comparison = await compareRuntimeMutable(activeRoot, candidateRoot);
    if (!comparison.equivalent || !apply) {
      return { ...comparison, removed: false };
    }
    safeDirectory(candidateRoot, "candidate runtime");
    if (fs.realpathSync(candidateRoot) !== candidateRoot) {
      throw new Error("candidate runtime path changed before deletion");
    }
    fs.rmSync(candidateRoot, { recursive: true, force: false });
    return { ...comparison, removed: true };
  } finally {
    snapshot.release();
  }
}

async function main() {
  const [environment, activeRoot, candidateRoot, mode] = process.argv.slice(2);
  if (process.argv.length !== 6 || (mode !== "preview" && mode !== "apply")) {
    throw new Error("usage: runtime-mutable-prune.js <production|staging> <active-root> <candidate-root> <preview|apply>");
  }
  if (process.getuid?.() !== 0) throw new Error("runtime pruning must run as root under the deployment workflow");
  const owner = serviceOwner(environment);
  const result = await pruneRuntimeMutable({
    environment,
    activeRoot,
    candidateRoot,
    apply: mode === "apply",
    ...owner,
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write("Could not safely prune runtime mutable state: " + (error.message || String(error)) + "\n");
    process.exitCode = 1;
  });
}

module.exports = { pruneRuntimeMutable };

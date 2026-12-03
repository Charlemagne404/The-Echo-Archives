#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const SNAPSHOT_ID_PATTERN = /^[0-9a-f]{64}$/;
const MAX_RESTIC_OUTPUT_BYTES = 8 * 1024 * 1024;
const OUTPUT_FAILURE_TERMINATION_GRACE_MS = 1_000;
const ACTIVE_CHILDREN = new Set();
let CLI_SIGNAL_CODE = 0;
const RETENTION_AUTHORIZATION_CONTENT = [
  "[Service]",
  "# Install this drop-in only after the first no-prune run and its restore drill",
  "# have passed and the owner has explicitly approved retention.",
  "Environment=ECHO_APPLY_RETENTION=1",
].join("\n") + "\n";
const RETENTION = [
  "--group-by", "host,tags",
  "--keep-daily", "7",
  "--keep-weekly", "5",
  "--keep-monthly", "12",
  "--keep-yearly", "2",
];

function safeError(message) {
  return new Error(message);
}

function readRetentionAuthorizationFileState(filePath) {
  try {
    const stat = fs.lstatSync(filePath);
    return {
      isFile: stat.isFile(),
      isSymbolicLink: stat.isSymbolicLink(),
      uid: stat.uid,
      gid: stat.gid,
      mode: stat.mode & 0o7777,
      contents: stat.isFile() && !stat.isSymbolicLink() ? fs.readFileSync(filePath, "utf8") : "",
    };
  } catch {
    return null;
  }
}

function isRetentionAuthorized({ request = "0", fileState = null } = {}) {
  if (request !== "0" && request !== "1") {
    throw safeError("ECHO_APPLY_RETENTION must be exactly 0 or 1.");
  }
  if (request !== "1") return false;
  return Boolean(
    fileState &&
      fileState.isFile === true &&
      fileState.isSymbolicLink === false &&
      fileState.uid === 0 &&
      fileState.gid === 0 &&
      fileState.mode === 0o644 &&
      fileState.contents === RETENTION_AUTHORIZATION_CONTENT,
  );
}

function isRetentionAuthorizedAtPath({ request = "0", authorizationPath, readFileState = readRetentionAuthorizationFileState } = {}) {
  const fileState = request === "1" ? readFileState(authorizationPath) : null;
  return isRetentionAuthorized({ request, fileState });
}

function assertRetentionAuthorizationAbsent(authorizationPath) {
  if (typeof authorizationPath !== "string" || authorizationPath.length === 0) {
    throw safeError("Retention authorization path is required.");
  }
  try {
    fs.lstatSync(authorizationPath);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw safeError("Could not safely check for an existing retention authorization drop-in.");
  }
  throw safeError("A retention authorization drop-in already exists or is a symlink.");
}

function assertNotInterrupted() {
  if (CLI_SIGNAL_CODE) throw safeError("Off-site backup was interrupted; no success marker was published.");
}

function runProcess(command, args, { stdoutFile = "", maxOutputBytes = MAX_RESTIC_OUTPUT_BYTES } = {}) {
  assertNotInterrupted();
  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 0 || maxOutputBytes > MAX_RESTIC_OUTPUT_BYTES) {
    return Promise.reject(safeError("Command output limit is invalid."));
  }
  return new Promise((resolve, reject) => {
    let output = "";
    let outputBytes = 0;
    let outputLimitExceeded = false;
    let outputWriteFailed = false;
    let outputFd = null;
    try {
      if (stdoutFile) outputFd = fs.openSync(stdoutFile, "wx", 0o600);
    } catch {
      reject(safeError("Could not create a protected command output file."));
      return;
    }

    let child;
    try {
      child = spawn(command, args, {
        stdio: ["ignore", "pipe", "ignore"],
        env: process.env,
      });
    } catch {
      if (outputFd !== null) fs.closeSync(outputFd);
      reject(safeError(`${path.basename(command)} could not be started.`));
      return;
    }
    ACTIVE_CHILDREN.add(child);
    let forceKillTimer = null;
    let outputFailureTerminationStarted = false;
    const terminateAfterOutputFailure = () => {
      if (outputFailureTerminationStarted) return;
      outputFailureTerminationStarted = true;
      child.kill("SIGTERM");
      forceKillTimer = setTimeout(() => child.kill("SIGKILL"), OUTPUT_FAILURE_TERMINATION_GRACE_MS);
      forceKillTimer.unref?.();
    };

    child.stdout.on("data", (chunk) => {
      if (outputLimitExceeded || outputWriteFailed) return;
      outputBytes += chunk.length;
      if (outputBytes > maxOutputBytes) {
        outputLimitExceeded = true;
        terminateAfterOutputFailure();
        return;
      }
      if (stdoutFile) {
        try {
          let offset = 0;
          while (offset < chunk.length) {
            offset += fs.writeSync(outputFd, chunk, offset, chunk.length - offset);
          }
        } catch {
          outputWriteFailed = true;
          terminateAfterOutputFailure();
        }
        return;
      }
      output += chunk.toString("utf8");
    });

    let spawnError = false;
    child.on("error", () => { spawnError = true; });
    child.on("close", (code) => {
      if (forceKillTimer !== null) clearTimeout(forceKillTimer);
      ACTIVE_CHILDREN.delete(child);
      if (outputFd !== null) {
        try { fs.closeSync(outputFd); } catch { /* close is best effort after child exit */ }
      }
      if (spawnError) {
        reject(safeError(`${path.basename(command)} could not be started.`));
      } else if (outputLimitExceeded) {
        reject(safeError(`${path.basename(command)} output exceeded the safe limit.`));
      } else if (outputWriteFailed) {
        reject(safeError(`${path.basename(command)} output could not be stored safely.`));
      } else if (code !== 0) {
        reject(safeError(`${path.basename(command)} ${args[0] ?? "command"} failed (exit ${code ?? "unknown"}).`));
      } else {
        resolve(output);
      }
    });
  });
}

function runRestic(args, options) {
  return runProcess(process.env.RESTIC_BIN || "/usr/bin/restic", args, options);
}

function parseBackupSummary(resultFile, minimumBytes, maxOutputBytes = MAX_RESTIC_OUTPUT_BYTES) {
  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 0 || maxOutputBytes > MAX_RESTIC_OUTPUT_BYTES) {
    throw safeError("Restic backup output limit is invalid.");
  }
  let outputFd = null;
  let summary = null;
  try {
    const pathStat = fs.lstatSync(resultFile);
    if (!pathStat.isFile() || pathStat.isSymbolicLink() || pathStat.size > maxOutputBytes) {
      throw safeError("Restic backup output exceeded the safe limit.");
    }
    const noFollow = fs.constants.O_NOFOLLOW || 0;
    outputFd = fs.openSync(resultFile, fs.constants.O_RDONLY | noFollow);
    const openedStat = fs.fstatSync(outputFd);
    if (!openedStat.isFile() || openedStat.size > maxOutputBytes) {
      throw safeError("Restic backup output exceeded the safe limit.");
    }
    const buffer = Buffer.alloc(maxOutputBytes + 1);
    let bytesRead = 0;
    while (bytesRead < buffer.length) {
      const count = fs.readSync(outputFd, buffer, bytesRead, buffer.length - bytesRead, null);
      if (count === 0) break;
      bytesRead += count;
    }
    if (bytesRead > maxOutputBytes) {
      throw safeError("Restic backup output exceeded the safe limit.");
    }
    const contents = buffer.subarray(0, bytesRead).toString("utf8");
    let lineStart = 0;
    while (lineStart < contents.length) {
      const newline = contents.indexOf("\n", lineStart);
      const lineEnd = newline < 0 ? contents.length : newline;
      const line = contents.slice(lineStart, lineEnd).trim();
      if (line) {
        const entry = JSON.parse(line);
        if (entry?.message_type === "summary") summary = entry;
      }
      lineStart = lineEnd + 1;
    }
  } catch (error) {
    if (outputFd !== null) {
      try { fs.closeSync(outputFd); } catch { /* close is best effort after a read failure */ }
      outputFd = null;
    }
    if (error?.message === "Restic backup output exceeded the safe limit.") throw error;
    throw safeError("Restic backup output was missing or invalid.");
  } finally {
    if (outputFd !== null) {
      try { fs.closeSync(outputFd); } catch { /* close is best effort after parsing */ }
    }
  }
  if (
    !SNAPSHOT_ID_PATTERN.test(summary?.snapshot_id ?? "") ||
    !Number.isSafeInteger(summary?.total_files_processed) || summary.total_files_processed < 2 ||
    !Number.isSafeInteger(summary?.total_bytes_processed) || summary.total_bytes_processed < minimumBytes
  ) {
    throw safeError("Restic did not confirm the expected recovery inventory in a new snapshot.");
  }
  return summary.snapshot_id;
}

function parseSnapshots(output, snapshotId, expectedHost, expectedRoot) {
  let snapshots;
  try {
    snapshots = JSON.parse(output);
  } catch {
    throw safeError("Restic returned invalid snapshot metadata.");
  }
  if (
    !Array.isArray(snapshots) || snapshots.length !== 1 ||
    snapshots[0]?.id !== snapshotId ||
    snapshots[0]?.hostname !== expectedHost ||
    !Array.isArray(snapshots[0]?.tags) || !snapshots[0].tags.includes("echo-archives") ||
    !Array.isArray(snapshots[0]?.paths) || snapshots[0].paths.length !== 1 ||
    snapshots[0].paths[0] !== expectedRoot
  ) {
    throw safeError("New Restic snapshot metadata did not match this Echo recovery inventory.");
  }
  return snapshots[0];
}

function assertSnapshotId(snapshotId) {
  if (!SNAPSHOT_ID_PATTERN.test(snapshotId ?? "")) {
    throw safeError("A full 64-character Restic snapshot ID is required.");
  }
}

function parseResticLsJsonLines(output, snapshotId, snapshotRoot) {
  if (typeof output !== "string" || output.length === 0) {
    throw safeError("Restic returned an empty snapshot inventory.");
  }
  const entries = [];
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let entry;
    try { entry = JSON.parse(line); } catch {
      throw safeError("Restic returned an invalid snapshot inventory.");
    }
    entries.push(entry);
  }
  const snapshots = entries.filter((entry) => (entry?.struct_type || entry?.message_type) === "snapshot");
  if (
    snapshots.length !== 1 || snapshots[0]?.id !== snapshotId ||
    !Array.isArray(snapshots[0]?.paths) || snapshots[0].paths.length !== 1 ||
    path.posix.resolve(snapshots[0].paths[0]) !== snapshotRoot
  ) {
    throw safeError("Restic snapshot inventory did not match the selected recovery snapshot.");
  }
  const nodes = entries.filter((entry) => (entry?.struct_type || entry?.message_type) === "node");
  let databaseFiles = 0;
  let archiveStatsFiles = 0;
  for (const node of nodes) {
    if (typeof node.path !== "string" || !path.posix.isAbsolute(node.path)) {
      throw safeError("Restic snapshot inventory contained an unsafe path.");
    }
    const nodePath = path.posix.resolve(node.path);
    const isSnapshotRoot = nodePath === snapshotRoot;
    const isWithinSnapshotRoot = nodePath.startsWith(`${snapshotRoot}/`);
    const isAncestor = nodePath !== snapshotRoot &&
      (nodePath === "/" || snapshotRoot.startsWith(`${nodePath}/`));
    if (!isSnapshotRoot && !isWithinSnapshotRoot && !isAncestor) {
      throw safeError("Restic snapshot inventory escaped the selected recovery root.");
    }
    if (!isWithinSnapshotRoot) continue;
    const relative = path.posix.relative(snapshotRoot, nodePath);
    if (node.type !== "file") continue;
    if (/^database\/[^/]+\.sqlite$/.test(relative)) databaseFiles += 1;
    if (relative === "publication/data/archive-stats.json") archiveStatsFiles += 1;
  }
  return {
    databasePresent: databaseFiles === 1,
    archiveStatsPresent: archiveStatsFiles === 1,
  };
}

async function inspectResticSnapshotInventory({
  expectedHost,
  runResticCommand = runRestic,
} = {}) {
  if (typeof expectedHost !== "string" || !expectedHost || typeof runResticCommand !== "function") {
    throw safeError("Restic snapshot inventory configuration is incomplete.");
  }
  let snapshots;
  try {
    snapshots = JSON.parse(await runResticCommand(["snapshots", "--json", "--tag", "echo-archives"]));
  } catch (error) {
    if (error?.message?.startsWith("Restic ")) throw error;
    throw safeError("Restic returned invalid snapshot inventory metadata.");
  }
  if (!Array.isArray(snapshots)) throw safeError("Restic snapshot inventory metadata was not an array.");

  const eligible = snapshots
    .filter((snapshot) => SNAPSHOT_ID_PATTERN.test(snapshot?.id ?? "") &&
      typeof snapshot?.time === "string" && Number.isFinite(Date.parse(snapshot.time)) &&
      Array.isArray(snapshot.tags) && snapshot.tags.includes("echo-archives"))
    .sort((left, right) => Date.parse(right.time) - Date.parse(left.time));

  const inventory = [];
  for (const snapshot of eligible) {
    const row = {
      snapshotId: snapshot.id,
      time: snapshot.time,
      hostMatches: snapshot.hostname === expectedHost,
      databasePresent: false,
      archiveStatsPresent: false,
    };
    const roots = snapshot.paths;
    if (
      row.hostMatches && Array.isArray(roots) && roots.length === 1 &&
      typeof roots[0] === "string" && path.posix.isAbsolute(roots[0]) &&
      path.posix.basename(path.posix.resolve(roots[0])) === "recovery"
    ) {
      const root = path.posix.resolve(roots[0]);
      let listing;
      try {
        listing = await runResticCommand(["ls", "--json", snapshot.id]);
      } catch (error) {
        if (error?.message?.startsWith("Restic ")) throw error;
        throw safeError("Restic could not inspect a tagged recovery snapshot.");
      }
      Object.assign(row, parseResticLsJsonLines(listing, snapshot.id, root));
    }
    inventory.push(row);
  }
  return inventory;
}

function assertSafeDirectory(directory, description) {
  let stat;
  try { stat = fs.lstatSync(directory); } catch {
    throw safeError(`${description} directory is unavailable.`);
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw safeError(`${description} directory is not a regular directory.`);
  }
  return fs.realpathSync(directory);
}

function findDatabaseFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sqlite"))
    .map((entry) => path.join(directory, entry.name));
}

async function verifyResticRecovery({
  snapshotId,
  stateDir,
  sourceRoot = "",
  expectedHost = os.hostname(),
  expectedDatabaseName = "",
  databaseCheckPath,
  runResticCommand = runRestic,
  runApplicationCheck = null,
  runDatabaseCheck = async (databasePath) => {
    const output = await runProcess(process.execPath, [
      databaseCheckPath,
      "--file", databasePath,
      "--max-age-hours", "876000",
    ]);
    let result;
    try { result = JSON.parse(output); } catch {
      throw safeError("Restored SQLite check returned invalid output.");
    }
    if (
      result.ok !== true || result.integrity !== "ok" ||
      result.foreignKeyViolations !== 0 ||
      !result.counts || !Number.isInteger(result.counts.podcasts) || result.counts.podcasts < 1
    ) {
      throw safeError("Restored SQLite database failed integrity or foreign-key verification.");
    }
    return result;
  },
}) {
  const drillStartedAt = process.hrtime.bigint();
  assertSnapshotId(snapshotId);
  if (!path.isAbsolute(stateDir) || !databaseCheckPath) {
    throw safeError("Restore verification configuration is incomplete.");
  }
  const stateReal = assertSafeDirectory(stateDir, "Restore state");
  let tempRoot = "";
  try {
    const output = await runResticCommand([
      "snapshots", "--json", "--tag", "echo-archives", snapshotId,
    ]);
    let snapshots;
    try { snapshots = JSON.parse(output); } catch {
      throw safeError("Restic returned invalid snapshot metadata for restore verification.");
    }
    if (
      !Array.isArray(snapshots) || snapshots.length !== 1 || snapshots[0]?.id !== snapshotId ||
      snapshots[0]?.hostname !== expectedHost ||
      !Array.isArray(snapshots[0]?.tags) || !snapshots[0].tags.includes("echo-archives") ||
      !Array.isArray(snapshots[0]?.paths) || snapshots[0].paths.length !== 1
    ) {
      throw safeError("The selected snapshot is not a single-path Echo Archives recovery snapshot.");
    }
    const selectedRoot = snapshots[0].paths[0];
    if (!path.isAbsolute(selectedRoot) || path.basename(selectedRoot) !== "recovery") {
      throw safeError("The selected snapshot does not use the reviewed Echo recovery layout.");
    }
    if (sourceRoot && path.resolve(sourceRoot) !== path.resolve(selectedRoot)) {
      throw safeError("The selected snapshot root differs from the expected recovery inventory.");
    }

    tempRoot = fs.mkdtempSync(path.join(stateReal, "restore-verify."));
    fs.chmodSync(tempRoot, 0o700);
    await runResticCommand([
      "restore", "--verify", "--quiet", "--target", tempRoot,
      `${snapshotId}:${selectedRoot}`,
      "--include", "database/*.sqlite",
      "--include", "publication/data/archive-stats.json",
    ]);

    const databaseDirectory = path.join(tempRoot, "database");
    const databaseStat = fs.lstatSync(databaseDirectory);
    if (!databaseStat.isDirectory() || databaseStat.isSymbolicLink()) {
      throw safeError("The selected snapshot did not restore a safe SQLite directory.");
    }
    const databaseFiles = findDatabaseFiles(databaseDirectory);
    if (databaseFiles.length !== 1 || (expectedDatabaseName && path.basename(databaseFiles[0]) !== expectedDatabaseName)) {
      throw safeError("Restore verification expected exactly the selected SQLite backup.");
    }
    const databaseFileStat = fs.lstatSync(databaseFiles[0]);
    if (!databaseFileStat.isFile() || databaseFileStat.isSymbolicLink()) {
      throw safeError("The restored SQLite backup is not a regular file.");
    }

    const publicationDirectory = path.join(tempRoot, "publication");
    const publicationStat = fs.lstatSync(publicationDirectory);
    if (!publicationStat.isDirectory() || publicationStat.isSymbolicLink()) {
      throw safeError("The restored publication directory is unsafe.");
    }
    const publicationDataDirectory = path.join(publicationDirectory, "data");
    const publicationDataStat = fs.lstatSync(publicationDataDirectory);
    if (!publicationDataStat.isDirectory() || publicationDataStat.isSymbolicLink()) {
      throw safeError("The restored publication data directory is unsafe.");
    }
    const statsPath = path.join(publicationDataDirectory, "archive-stats.json");
    const statsStat = fs.lstatSync(statsPath);
    if (!statsStat.isFile() || statsStat.isSymbolicLink()) {
      throw safeError("Restore verification did not produce archive-stats.json as a regular file.");
    }
    let archiveStats;
    try { archiveStats = JSON.parse(fs.readFileSync(statsPath, "utf8")); } catch {
      throw safeError("Restored archive-stats.json is not valid JSON.");
    }
    if (!archiveStats || typeof archiveStats !== "object" || Array.isArray(archiveStats)) {
      throw safeError("Restored archive-stats.json has an unexpected JSON shape.");
    }
    const databaseResult = await runDatabaseCheck(databaseFiles[0]);
    let application = null;
    if (typeof runApplicationCheck === "function") {
      application = await runApplicationCheck(
        databaseFiles[0],
        databaseResult.counts.podcasts,
        tempRoot,
      );
      if (!application || application.ok !== true) {
        throw safeError("Restored database application compatibility check failed.");
      }
    }
    return {
      snapshotId,
      database: `database/${path.basename(databaseFiles[0])}`,
      databaseIntegrity: databaseResult.integrity,
      foreignKeyViolations: databaseResult.foreignKeyViolations,
      publicationFile: "publication/data/archive-stats.json",
      publicationJson: "valid",
      restoreDrillDurationMs: Number((process.hrtime.bigint() - drillStartedAt) / 1_000_000n),
      ...(application ? { application } : {}),
    };
  } catch (error) {
    if (error && /^Restic /.test(error.message)) throw error;
    if (error && /Restic|SQLite|snapshot|restore|JSON|directory|regular file|layout|configuration|expected/i.test(error.message)) {
      throw error;
    }
    throw safeError("Selected Restic restore verification failed.");
  } finally {
    if (tempRoot) {
      const expectedPrefix = `${stateReal}${path.sep}restore-verify.`;
      const tempStat = fs.lstatSync(tempRoot);
      if (
        !tempRoot.startsWith(expectedPrefix) ||
        !tempStat.isDirectory() || tempStat.isSymbolicLink() ||
        fs.realpathSync(tempRoot) !== tempRoot
      ) {
        throw safeError("Refusing unsafe restore-test directory cleanup.");
      }
      fs.rmSync(tempRoot, { recursive: true, force: false });
    }
  }
}

function assertRestoreApplicationRelease(releaseRoot) {
  if (!path.isAbsolute(releaseRoot) || !/^\/srv\/echo-archives\/releases\/[0-9a-f]{40}$/.test(releaseRoot)) {
    throw safeError("Restore application must use an exact release directory under /srv/echo-archives/releases.");
  }
  let releaseStat;
  try { releaseStat = fs.lstatSync(releaseRoot); } catch {
    throw safeError("Selected restore application release is unavailable.");
  }
  if (!releaseStat.isDirectory() || releaseStat.isSymbolicLink() || fs.realpathSync(releaseRoot) !== releaseRoot) {
    throw safeError("Selected restore application release directory is unsafe.");
  }
  const expectedCommit = path.basename(releaseRoot);
  let metadata;
  try { metadata = JSON.parse(fs.readFileSync(path.join(releaseRoot, "release.json"), "utf8")); } catch {
    throw safeError("Selected restore application release metadata is unavailable.");
  }
  if (metadata.commit !== expectedCommit) {
    throw safeError("Selected restore application release metadata does not match the requested SHA.");
  }
  const appCheckPath = path.join(releaseRoot, "deploy", "run-isolated-restored-application.sh");
  const appCheckStat = fs.lstatSync(appCheckPath);
  if (!appCheckStat.isFile() || appCheckStat.isSymbolicLink()) {
    throw safeError("Selected release does not contain the isolated application restore runner.");
  }
  return appCheckPath;
}

function runRestoredApplicationCheck({ releaseRoot, appCheckPath, databasePath, expectedPodcasts, restoreRoot }) {
  const result = spawnSync("/bin/bash", [
    appCheckPath,
    databasePath,
    String(expectedPodcasts),
    restoreRoot,
  ], {
    encoding: "utf8",
    env: { PATH: "/usr/bin:/bin" },
    maxBuffer: 256 * 1024,
  });
  if (result.error || result.status !== 0) {
    throw safeError("Isolated restored application failed its health, catalogue, or show-page check.");
  }
  const output = String(result.stdout || "");
  const measurements = output.match(/startup_ms=(\d+); migration_lock_ms=(\d+); database_bytes_before=(\d+); database_bytes_after=(\d+)/);
  if (!measurements) throw safeError("Restored application did not provide its redacted startup measurements.");
  return {
    ok: true,
    releaseCommit: path.basename(releaseRoot),
    startupMs: Number(measurements[1]),
    migrationLockMs: Number(measurements[2]),
    databaseBytesBefore: Number(measurements[3]),
    databaseBytesAfter: Number(measurements[4]),
  };
}

function writeSuccessMarker(markerPath, snapshotId) {
  assertSnapshotId(snapshotId);
  const parent = path.dirname(markerPath);
  const parentReal = assertSafeDirectory(parent, "Success marker parent");
  if (parentReal !== parent) throw safeError("Success marker parent must not traverse a symlink.");
  const temporaryPath = path.join(parent, `.${path.basename(markerPath)}.${process.pid}.${Date.now()}.tmp`);
  let fd;
  let created = false;
  try {
    fd = fs.openSync(temporaryPath, "wx", 0o600);
    created = true;
    fs.writeFileSync(fd, `completed_at=${new Date().toISOString()}\nsnapshot_id=${snapshotId}\n`);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.chmodSync(temporaryPath, 0o644);
    if (typeof process.getuid === "function" && process.getuid() === 0) fs.chownSync(temporaryPath, 0, 0);
    fs.renameSync(temporaryPath, markerPath);
    const directoryFd = fs.openSync(parent, "r");
    try { fs.fsyncSync(directoryFd); } finally { fs.closeSync(directoryFd); }
  } catch {
    if (fd !== null && fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* best effort */ }
    }
    if (created) {
      try { fs.unlinkSync(temporaryPath); } catch { /* best effort */ }
    }
    throw safeError("Could not atomically publish the verified off-site success marker.");
  }
}

async function runOffsiteBackupWorkflow(options) {
  const {
    runResticCommand = runRestic,
    acquireLock = async () => () => {},
    verifyRestore = verifyResticRecovery,
    removeRecoveryInventory = async () => {},
    pruneLocal = async () => {},
    publishSuccessMarker = writeSuccessMarker,
    log = () => {},
  } = options;
  const {
    recoveryRoot,
    stagedDatabase,
    backupDir,
    stateDir,
    successMarker,
    expectedHost,
    databaseCheckPath,
    retentionEnabled = false,
  } = options;
  if (
    !path.isAbsolute(recoveryRoot ?? "") || !path.isAbsolute(stagedDatabase ?? "") ||
    !path.isAbsolute(backupDir ?? "") || !path.isAbsolute(stateDir ?? "") ||
    !path.isAbsolute(successMarker ?? "") || !expectedHost || !databaseCheckPath
  ) {
    throw safeError("Off-site workflow configuration is incomplete.");
  }

  const releaseLock = await acquireLock();
  if (typeof releaseLock !== "function") throw safeError("Off-site backup lock could not be acquired.");

  let resultFile = "";
  try {
    // Repository probes and snapshots share the host-local lock with restore verification.
    await runResticCommand(["cat", "config"]);
    const stateReal = assertSafeDirectory(stateDir, "Backup state");
    const backupStat = fs.lstatSync(stagedDatabase);
    if (!backupStat.isFile() || backupStat.isSymbolicLink()) {
      throw safeError("The staged SQLite backup is not a regular file.");
    }
    resultFile = path.join(stateReal, `restic-result.${process.pid}.${Date.now()}`);
    log("Uploading the protected Echo recovery inventory to the encrypted Restic repository.");
    await runResticCommand([
      "backup", "--json", "--tag", "echo-archives", "--", recoveryRoot,
    ], { stdoutFile: resultFile });
    const snapshotId = parseBackupSummary(resultFile, backupStat.size);

    log("Checking Restic repository integrity before any retention operation.");
    await runResticCommand(["check", "--quiet"]);
    const snapshotOutput = await runResticCommand(["snapshots", "--json", snapshotId]);
    parseSnapshots(snapshotOutput, snapshotId, expectedHost, recoveryRoot);

    const restored = await verifyRestore({
      snapshotId,
      stateDir,
      sourceRoot: recoveryRoot,
      expectedDatabaseName: path.basename(stagedDatabase),
      databaseCheckPath,
      runResticCommand,
    });
    log(`Restore verification passed for ${restored.database} and ${restored.publicationFile}.`);

    await removeRecoveryInventory();
    if (retentionEnabled) {
      log("Applying the explicitly authorized Restic and local-backup retention policies.");
      await runResticCommand([
        "forget", "--tag", "echo-archives", ...RETENTION, "--prune",
      ]);
      await pruneLocal({
        directory: backupDir,
        retentionDays: 30,
        minimumKeep: 7,
        offsiteVerified: true,
      });
    } else {
      log("Retention is disabled; all existing Restic snapshots and local backups are preserved.");
    }

    assertNotInterrupted();
    await publishSuccessMarker(successMarker, snapshotId);
    log(`Verified off-site snapshot ${snapshotId} completed successfully.`);
    return { snapshotId, retentionEnabled, restored };
  } finally {
    if (resultFile) {
      try { fs.unlinkSync(resultFile); } catch { /* a missing protected temp file is harmless */ }
    }
    releaseLock();
  }
}

async function runAuthorizedOffsiteBackupWorkflow({
  retentionMode,
  retentionRequest = "0",
  authorizationPath = "",
  readAuthorizationFileState = readRetentionAuthorizationFileState,
  ...workflowOptions
} = {}) {
  if (retentionMode !== "0" && retentionMode !== "1") {
    throw safeError("Retention mode must be the previously checked value 0 or 1.");
  }
  const retentionAuthorized = isRetentionAuthorizedAtPath({
    request: retentionRequest,
    authorizationPath,
    readFileState: readAuthorizationFileState,
  });
  if (retentionAuthorized !== (retentionMode === "1")) {
    throw safeError("Retention authorization changed after the shell preflight; refusing backup workflow execution.");
  }
  return runOffsiteBackupWorkflow({ ...workflowOptions, retentionEnabled: retentionAuthorized });
}

function parseCli(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key.startsWith("--") || !value || value.startsWith("--")) {
      throw safeError("Usage: offsite-backup-workflow.js --stage-root PATH --staged-database PATH --backup-dir PATH --state-dir PATH --success-marker PATH --host HOST --retention-mode 0|1 --retention-request 0|1 --retention-authorization PATH --database-check PATH");
    }
    options[key.slice(2)] = value;
    index += 1;
  }
  return options;
}

async function runLocalPrune({ directory, retentionDays, minimumKeep }) {
  const script = path.join(process.env.APP_RELEASE_ROOT || "/srv/echo-archives/current", "tools", "prune-local-backups.js");
  await runProcess(process.execPath, [
    script,
    "--directory", directory,
    "--retention-days", String(retentionDays),
    "--minimum-keep", String(minimumKeep),
    "--apply", "--offsite-verified",
  ]);
}

async function runCli(argv) {
  if (argv[0] === "assert-retention-authorization-absent") {
    if (argv.length !== 2 || !argv[1]) {
      throw safeError("Usage: offsite-backup-workflow.js assert-retention-authorization-absent PATH");
    }
    assertRetentionAuthorizationAbsent(argv[1]);
    return;
  }
  if (argv[0] === "check-retention-authorization") {
    if (argv.length !== 2 || !argv[1]) {
      throw safeError("Usage: offsite-backup-workflow.js check-retention-authorization PATH");
    }
    const request = process.env.ECHO_APPLY_RETENTION ?? "0";
    const authorized = isRetentionAuthorizedAtPath({ request, authorizationPath: argv[1] });
    process.stdout.write(`${authorized ? "1" : "0"}\n`);
    return;
  }
  const forwardSignal = (signal, status) => {
    CLI_SIGNAL_CODE = status;
    for (const child of ACTIVE_CHILDREN) child.kill(signal);
  };
  process.on("SIGINT", () => forwardSignal("SIGINT", 130));
  process.on("SIGTERM", () => forwardSignal("SIGTERM", 143));
  if (argv[0] === "verify-restore") {
    const snapshotId = argv[1] ?? "";
    const stateDir = argv[2] ?? "/var/lib/echo-archives-monitoring";
    const appReleaseRoot = process.env.ECHO_RESTORE_APP_ROOT || "";
    const databaseCheckPath = argv[3] ?? path.join(
      appReleaseRoot,
      "tools", "check-database-backup.js",
    );
    if (argv.length !== 4 || process.getuid?.() !== 0 || process.env.ECHO_OFFSITE_LOCK_HELD !== "1") {
      throw safeError(
        "Use verify-echo-archives-offsite-restore.sh SNAPSHOT_ID RELEASE_SHA (run as root under the off-site lock).",
      );
    }
    const appCheckPath = assertRestoreApplicationRelease(appReleaseRoot);
    const restored = await verifyResticRecovery({
      snapshotId,
      stateDir,
      databaseCheckPath,
      expectedHost: os.hostname(),
      runApplicationCheck: (databasePath, expectedPodcasts, restoreRoot) => runRestoredApplicationCheck({
        releaseRoot: appReleaseRoot,
        appCheckPath,
        databasePath,
        expectedPodcasts,
        restoreRoot,
      }),
    });
    process.stdout.write(
      `Restore verified from ${restored.snapshotId}: ${restored.database} (integrity=${restored.databaseIntegrity}, foreign-key-violations=${restored.foreignKeyViolations}); ${restored.publicationFile} (${restored.publicationJson}); application_release=${restored.application.releaseCommit}; application_startup_ms=${restored.application.startupMs}; migration_lock_ms=${restored.application.migrationLockMs}; database_bytes=${restored.application.databaseBytesBefore}->${restored.application.databaseBytesAfter}; restore_drill_duration_ms=${restored.restoreDrillDurationMs}.\n`,
    );
    return;
  }
  if (argv[0] === "inventory-restores") {
    if (argv.length !== 1 || process.getuid?.() !== 0 || process.env.ECHO_OFFSITE_LOCK_HELD !== "1") {
      throw safeError("Run inventory-restores as root under the off-site backup lock.");
    }
    const inventory = await inspectResticSnapshotInventory({ expectedHost: os.hostname() });
    for (const row of inventory) {
      process.stdout.write(
        `${row.snapshotId}\t${row.time}\thost_match=${row.hostMatches ? "true" : "false"}` +
        `\tdatabase=${row.databasePresent ? "true" : "false"}` +
        `\tarchive_stats=${row.archiveStatsPresent ? "true" : "false"}\n`,
      );
    }
    if (inventory.length === 0) process.stdout.write("No tagged Echo Archives snapshots found.\n");
    return;
  }
  const cli = parseCli(argv);
  if (process.getuid?.() !== 0 || process.env.ECHO_OFFSITE_LOCK_HELD !== "1") {
    throw safeError("Run through the root-owned, locked off-site systemd service.");
  }
  const retentionMode = cli["retention-mode"];
  const retentionRequest = cli["retention-request"];
  const authorizationPath = cli["retention-authorization"];
  if ((retentionRequest !== "0" && retentionRequest !== "1") || !authorizationPath) {
    throw safeError("Retention authorization request and path are required.");
  }
  const stateDir = cli["state-dir"];
  const recoveryRoot = cli["stage-root"];
  const expectedStage = path.dirname(recoveryRoot);
  const expectedState = path.resolve(stateDir);
  const removeRecoveryInventory = async () => {
    const recoveryParent = path.resolve(expectedStage);
    const stageReal = assertSafeDirectory(recoveryParent, "Recovery staging");
    if (
      path.dirname(stageReal) !== expectedState ||
      !path.basename(stageReal).startsWith("recovery-staging.") ||
      path.basename(recoveryRoot) !== "recovery" ||
      fs.realpathSync(recoveryRoot) !== recoveryRoot
    ) {
      throw safeError("Refusing unsafe recovery inventory cleanup.");
    }
    fs.rmSync(stageReal, { recursive: true, force: false });
  };
  const result = await runAuthorizedOffsiteBackupWorkflow({
    retentionMode,
    retentionRequest,
    authorizationPath,
    recoveryRoot,
    stagedDatabase: cli["staged-database"],
    backupDir: cli["backup-dir"],
    stateDir,
    successMarker: cli["success-marker"],
    expectedHost: cli.host,
    databaseCheckPath: cli["database-check"],
    acquireLock: async () => () => {},
    removeRecoveryInventory,
    pruneLocal: runLocalPrune,
    log: (message) => process.stdout.write(`[${new Date().toISOString()}] ${message}\n`),
  });
  process.stdout.write(`snapshot_id=${result.snapshotId}\nretention=${result.retentionEnabled ? "enabled" : "disabled"}\n`);
}

if (require.main === module) {
  runCli(process.argv.slice(2)).catch((error) => {
    const message = error instanceof Error ? error.message : "Off-site backup failed.";
    process.stderr.write(`[${new Date().toISOString()}] ERROR: ${message}\n`);
    process.exitCode = CLI_SIGNAL_CODE || 1;
  });
}

module.exports = {
  RETENTION,
  assertRetentionAuthorizationAbsent,
  isRetentionAuthorized,
  isRetentionAuthorizedAtPath,
  inspectResticSnapshotInventory,
  parseBackupSummary,
  parseSnapshots,
  runAuthorizedOffsiteBackupWorkflow,
  runOffsiteBackupWorkflow,
  runRestic,
  verifyResticRecovery,
  writeSuccessMarker,
};

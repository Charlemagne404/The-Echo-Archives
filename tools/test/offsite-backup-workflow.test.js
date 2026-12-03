const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const {
  RETENTION,
  inspectResticSnapshotInventory,
  isRetentionAuthorized,
  runAuthorizedOffsiteBackupWorkflow,
  runOffsiteBackupWorkflow,
  runRestic,
  verifyResticRecovery,
  writeSuccessMarker,
} = require("../../deploy/offsite-backup-workflow.js");

const SNAPSHOT_ID = "a".repeat(64);
const EXISTING_IDS = ["b".repeat(64), "c".repeat(64)];
const HOST = "echo-test-host";
const APPROVED_RETENTION_CONTENT = [
  "[Service]",
  "# Install this drop-in only after the first no-prune run and its restore drill",
  "# have passed and the owner has explicitly approved retention.",
  "Environment=ECHO_APPLY_RETENTION=1",
  "",
].join("\n");
const APPROVED_RETENTION_STATE = {
  isFile: true,
  isSymbolicLink: false,
  uid: 0,
  gid: 0,
  mode: 0o644,
  contents: APPROVED_RETENTION_CONTENT,
};

test("retention authorization requires an exact request and reviewed root-owned drop-in", () => {
  assert.equal(isRetentionAuthorized({ request: "1", fileState: APPROVED_RETENTION_STATE }), true);
  assert.equal(isRetentionAuthorized({ request: "0", fileState: APPROVED_RETENTION_STATE }), false);

  const rejectedStates = [
    ["missing file", null],
    ["symbolic link", { ...APPROVED_RETENTION_STATE, isFile: false, isSymbolicLink: true }],
    ["non-regular file", { ...APPROVED_RETENTION_STATE, isFile: false }],
    ["wrong owner", { ...APPROVED_RETENTION_STATE, uid: 1000 }],
    ["wrong group", { ...APPROVED_RETENTION_STATE, gid: 1000 }],
    ["wrong mode", { ...APPROVED_RETENTION_STATE, mode: 0o600 }],
    ["altered contents", { ...APPROVED_RETENTION_STATE, contents: APPROVED_RETENTION_CONTENT.replace("owner has explicitly", "owner has not") }],
    ["extra line", { ...APPROVED_RETENTION_STATE, contents: `${APPROVED_RETENTION_CONTENT}unexpected\n` }],
    ["missing final newline", { ...APPROVED_RETENTION_STATE, contents: APPROVED_RETENTION_CONTENT.trimEnd() }],
  ];
  for (const [label, fileState] of rejectedStates) {
    assert.equal(isRetentionAuthorized({ request: "1", fileState }), false, label);
  }
  assert.throws(() => isRetentionAuthorized({ request: "yes", fileState: APPROVED_RETENTION_STATE }), /exactly 0 or 1/);
});

test("retention authorization CLI defaults to no-prune and rejects invalid requests", () => {
  const workflowPath = path.resolve(__dirname, "../../deploy/offsite-backup-workflow.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-retention-authorization-"));
  const authorizationPath = path.join(root, "missing.conf");
  const checkAuthorization = (request, targetPath = authorizationPath) => spawnSync(
    process.execPath,
    [workflowPath, "check-retention-authorization", targetPath],
    { encoding: "utf8", env: { ...process.env, ECHO_APPLY_RETENTION: request } },
  );

  try {
    const disabled = checkAuthorization("0");
    assert.equal(disabled.status, 0, disabled.stderr);
    assert.equal(disabled.stdout, "0\n");

    const requestedButMissing = checkAuthorization("1");
    assert.equal(requestedButMissing.status, 0, requestedButMissing.stderr);
    assert.equal(requestedButMissing.stdout, "0\n");

    const targetPath = path.join(root, "target.conf");
    const symlinkPath = path.join(root, "retention.conf");
    fs.writeFileSync(targetPath, APPROVED_RETENTION_CONTENT, { mode: 0o644 });
    fs.symlinkSync(targetPath, symlinkPath);
    const symlink = checkAuthorization("1", symlinkPath);
    assert.equal(symlink.status, 0, symlink.stderr);
    assert.equal(symlink.stdout, "0\n");

    const invalid = checkAuthorization("true");
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /ECHO_APPLY_RETENTION must be exactly 0 or 1/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Restic stdoutFile output is capped while it is streamed to disk", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-restic-output-limit-"));
  const stdoutFile = path.join(root, "restic-result.jsonl");
  const originalResticBin = process.env.RESTIC_BIN;
  const maxOutputBytes = 64 * 1024;
  const startedAt = Date.now();
  process.env.RESTIC_BIN = process.execPath;

  try {
    await assert.rejects(
      runRestic(["-e", [
        "process.on('SIGTERM', () => {});",
        "setInterval(() => process.stdout.write('x'.repeat(4096)), 1);",
        "setTimeout(() => process.exit(0), 5000);",
      ].join(" ")], { stdoutFile, maxOutputBytes }),
      /output exceeded the safe limit/i,
    );
    assert.ok(Date.now() - startedAt < 4000, "an output-producing child that ignores SIGTERM should be force-killed");
    assert.ok(fs.statSync(stdoutFile).size <= maxOutputBytes);
  } finally {
    if (originalResticBin === undefined) delete process.env.RESTIC_BIN;
    else process.env.RESTIC_BIN = originalResticBin;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Restic summary parser refuses an oversized result file before parsing it", () => {
  const { parseBackupSummary } = require("../../deploy/offsite-backup-workflow.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-restic-summary-limit-"));
  const resultFile = path.join(root, "restic-result.jsonl");

  try {
    fs.writeFileSync(resultFile, "x".repeat(1024), { mode: 0o600 });
    assert.throws(() => parseBackupSummary(resultFile, 1, 128), /output exceeded the safe limit/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("bootstrap blocks an existing or symlinked retention drop-in before host mutations", () => {
  const root = path.resolve(__dirname, "../..");
  const workflowPath = path.join(root, "deploy/offsite-backup-workflow.js");
  const bootstrapPath = path.join(root, "deploy/bootstrap-echo-archives.sh");
  const bootstrap = fs.readFileSync(bootstrapPath, "utf8");
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "echo-bootstrap-retention-"));
  const missingPath = path.join(fixture, "missing.conf");
  const regularPath = path.join(fixture, "retention.conf");
  const symlinkPath = path.join(fixture, "retention-link.conf");
  const checkAbsent = (targetPath) => spawnSync(
    process.execPath,
    [workflowPath, "assert-retention-authorization-absent", targetPath],
    { encoding: "utf8" },
  );

  try {
    const absent = checkAbsent(missingPath);
    assert.equal(absent.status, 0, absent.stderr);

    fs.writeFileSync(regularPath, APPROVED_RETENTION_CONTENT);
    const regular = checkAbsent(regularPath);
    assert.notEqual(regular.status, 0);
    assert.match(regular.stderr, /already exists or is a symlink/);

    fs.symlinkSync(path.join(fixture, "missing-target.conf"), symlinkPath);
    const symlink = checkAbsent(symlinkPath);
    assert.notEqual(symlink.status, 0);
    assert.match(symlink.stderr, /already exists or is a symlink/);

    const guardIndex = bootstrap.indexOf("assert-retention-authorization-absent");
    const firstMutationIndex = bootstrap.indexOf("  useradd --system");
    assert.ok(guardIndex >= 0 && firstMutationIndex > guardIndex,
      "bootstrap must run the retention guard before creating host users or later mutating host state");
    assert.match(bootstrap, /RETENTION_AUTHORIZATION_DROPIN=\/etc\/systemd\/system\/echo-archives-offsite-backup\.service\.d\/retention\.conf/);
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

function makeFixture(overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "echo-offsite-workflow-"));
  const stateDir = path.join(root, "state");
  const recoveryRoot = path.join(stateDir, "recovery-staging.fixture", "recovery");
  const databaseDir = path.join(recoveryRoot, "database");
  const backupDir = path.join(root, "backups");
  fs.mkdirSync(databaseDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const stagedDatabase = path.join(databaseDir, "echo-test.sqlite");
  fs.writeFileSync(stagedDatabase, "verified fixture database bytes\n", { mode: 0o600 });
  fs.writeFileSync(path.join(recoveryRoot, "REQUIRED_PATHS"), "REQUIRED_PATHS\n", { mode: 0o600 });
  const successMarker = path.join(stateDir, "offsite-backup-success");
  fs.writeFileSync(successMarker, "previous success marker\n", { mode: 0o600 });
  const beforeMarker = fs.readFileSync(successMarker, "utf8");
  const events = [];
  const remoteSnapshots = [...EXISTING_IDS];
  const flags = { ...overrides };

  async function runRestic(args, options = {}) {
    events.push(`restic:${args[0]}`);
    if (args[0] === "cat" && flags.missingDestination) {
      throw new Error("fixture destination unavailable");
    }
    if (args[0] === "backup") {
      if (flags.backupFailure) throw new Error("backup failed RESTIC_PASSWORD=fixture-secret");
      const fd = fs.openSync(options.stdoutFile, "wx", 0o600);
      fs.writeFileSync(fd, [
        JSON.stringify({ message_type: "summary", snapshot_id: SNAPSHOT_ID, total_files_processed: 2, total_bytes_processed: fs.statSync(stagedDatabase).size }),
        "",
      ].join("\n"));
      fs.closeSync(fd);
      remoteSnapshots.push(SNAPSHOT_ID);
      return "";
    }
    if (args[0] === "check" && flags.checkFailure) throw new Error("repository check failed");
    if (args[0] === "snapshots") {
      const id = args.at(-1);
      return JSON.stringify([{
        id,
        hostname: HOST,
        tags: ["echo-archives"],
        paths: [recoveryRoot],
      }]);
    }
    if (args[0] === "forget") remoteSnapshots.splice(0, remoteSnapshots.length, SNAPSHOT_ID);
    return "{}";
  }

  const options = {
    recoveryRoot,
    stagedDatabase,
    backupDir,
    stateDir,
    successMarker,
    expectedHost: HOST,
    databaseCheckPath: "/fixture/check-database-backup.js",
    runResticCommand: runRestic,
    acquireLock: async () => {
      events.push("lock:acquired");
      if (flags.lockContention) throw new Error("lock busy");
      return () => events.push("lock:released");
    },
    verifyRestore: async ({ snapshotId, sourceRoot, expectedDatabaseName }) => {
      events.push("restore:verified");
      if (flags.restoreFailure) throw new Error("selected restore verification failed");
      assert.equal(snapshotId, SNAPSHOT_ID);
      assert.equal(sourceRoot, recoveryRoot);
      assert.equal(expectedDatabaseName, "echo-test.sqlite");
      return {
        snapshotId,
        database: "database/echo-test.sqlite",
        databaseIntegrity: "ok",
        foreignKeyViolations: 0,
        publicationFile: "publication/data/archive-stats.json",
      };
    },
    removeRecoveryInventory: async () => events.push("stage:removed"),
    pruneLocal: async () => {
      events.push("local:prune");
      if (flags.localPruneFailure) throw new Error("local retention failed");
    },
    publishSuccessMarker: async (_path, id) => {
      events.push("marker:published");
      assert.equal(id, SNAPSHOT_ID);
    },
    log: (message) => events.push(`log:${message}`),
    ...("retentionEnabled" in flags ? { retentionEnabled: flags.retentionEnabled } : {}),
  };

  return { root, options, events, remoteSnapshots, beforeMarker, successMarker };
}

async function runAndClean(fixture, operation = () => runOffsiteBackupWorkflow(fixture.options)) {
  try { return await operation(); } finally { fs.rmSync(fixture.root, { recursive: true, force: true }); }
}

test("successful default run verifies and preserves pre-existing snapshots without retention", async () => {
  const fixture = makeFixture();
  await runAndClean(fixture, async () => {
    const result = await runOffsiteBackupWorkflow(fixture.options);
    assert.equal(result.retentionEnabled, false);
    assert.deepEqual(fixture.remoteSnapshots, [...EXISTING_IDS, SNAPSHOT_ID]);
    assert.equal(fixture.events.includes("restic:forget"), false);
    assert.equal(fixture.events.includes("local:prune"), false);
    assert.equal(fs.readFileSync(fixture.successMarker, "utf8"), fixture.beforeMarker);
    const lockIndex = fixture.events.indexOf("lock:acquired");
    assert.ok(lockIndex >= 0, "expected the workflow to acquire its lock");
    fixture.events.forEach((event, index) => {
      if (event.startsWith("restic:")) assert.ok(lockIndex < index, `${event} ran before the lock`);
    });
    assert.ok(fixture.events.indexOf("restic:check") < fixture.events.indexOf("restic:snapshots"));
    assert.ok(fixture.events.indexOf("restore:verified") < fixture.events.indexOf("marker:published"));
  });
});

for (const [name, failure] of [
  ["backup failure", { backupFailure: true }],
  ["repository verification failure", { checkFailure: true }],
  ["restore verification failure", { restoreFailure: true }],
]) {
  test(`${name} never runs retention or local pruning and leaves the prior marker intact`, async () => {
    const fixture = makeFixture({ ...failure, retentionEnabled: true });
    await runAndClean(fixture, async () => {
      await assert.rejects(runOffsiteBackupWorkflow(fixture.options));
      assert.equal(fixture.events.includes("restic:forget"), false);
      assert.equal(fixture.events.includes("local:prune"), false);
      assert.equal(fixture.events.includes("marker:published"), false);
      assert.equal(fs.readFileSync(fixture.successMarker, "utf8"), fixture.beforeMarker);
    });
  });
}

test("missing destination fails under the lock and before backup", async () => {
  const fixture = makeFixture({ missingDestination: true, retentionEnabled: true });
  await runAndClean(fixture, async () => {
    await assert.rejects(runOffsiteBackupWorkflow(fixture.options));
    assert.deepEqual(fixture.events, ["lock:acquired", "restic:cat", "lock:released"]);
  });
});

test("lock contention prevents backup and all later operations", async () => {
  const fixture = makeFixture({ lockContention: true });
  await runAndClean(fixture, async () => {
    await assert.rejects(runOffsiteBackupWorkflow(fixture.options), /lock busy/);
    assert.deepEqual(fixture.events, ["lock:acquired"]);
    assert.equal(fixture.events.some((entry) => entry.startsWith("restic:")), false);
  });
});

test("explicit retention uses the reviewed policy after verification and before local pruning", async () => {
  const fixture = makeFixture({ retentionEnabled: true });
  await runAndClean(fixture, async () => {
    const result = await runOffsiteBackupWorkflow(fixture.options);
    const forgetIndex = fixture.events.indexOf("restic:forget");
    const localIndex = fixture.events.indexOf("local:prune");
    assert.equal(result.retentionEnabled, true);
    assert.ok(fixture.events.indexOf("restic:check") < forgetIndex);
    assert.ok(fixture.events.indexOf("restore:verified") < forgetIndex);
    assert.ok(forgetIndex < localIndex);
    assert.ok(localIndex < fixture.events.indexOf("marker:published"));
    assert.deepEqual(RETENTION, [
      "--group-by", "host,tags", "--keep-daily", "7", "--keep-weekly", "5",
      "--keep-monthly", "12", "--keep-yearly", "2",
    ]);
  });
});

test("the checked retention mode remains bound to authorization through remote and local pruning", async () => {
  const cases = [
    { name: "default request", request: "0", mode: "0", fileState: APPROVED_RETENTION_STATE, expected: false },
    { name: "missing authorization", request: "1", mode: "0", fileState: null, expected: false },
    { name: "malformed authorization", request: "1", mode: "0", fileState: { ...APPROVED_RETENTION_STATE, mode: 0o600 }, expected: false },
    { name: "exact reviewed authorization", request: "1", mode: "1", fileState: APPROVED_RETENTION_STATE, expected: true },
  ];

  for (const scenario of cases) {
    const fixture = makeFixture();
    await runAndClean(fixture, async () => {
      const result = await runAuthorizedOffsiteBackupWorkflow({
        retentionMode: scenario.mode,
        retentionRequest: scenario.request,
        authorizationPath: path.join(fixture.root, "retention.conf"),
        readAuthorizationFileState: () => scenario.fileState,
        ...fixture.options,
      });
      assert.equal(result.retentionEnabled, scenario.expected, scenario.name);
      assert.equal(fixture.events.includes("restic:forget"), scenario.expected, scenario.name);
      assert.equal(fixture.events.includes("local:prune"), scenario.expected, scenario.name);
      assert.equal(fixture.events.includes("marker:published"), true, scenario.name);
      if (!scenario.expected) assert.equal(fs.readFileSync(fixture.successMarker, "utf8"), fixture.beforeMarker, scenario.name);
    });
  }
});

test("a checked-mode mismatch aborts before backup or pruning side effects", async () => {
  const fixture = makeFixture();
  await runAndClean(fixture, async () => {
    await assert.rejects(runAuthorizedOffsiteBackupWorkflow({
      retentionMode: "0",
      retentionRequest: "1",
      authorizationPath: path.join(fixture.root, "retention.conf"),
      readAuthorizationFileState: () => APPROVED_RETENTION_STATE,
      ...fixture.options,
    }), /authorization changed after the shell preflight/);
    assert.deepEqual(fixture.events, []);
    assert.deepEqual(fixture.remoteSnapshots, EXISTING_IDS);
    assert.equal(fs.readFileSync(fixture.successMarker, "utf8"), fixture.beforeMarker);
  });
});

test("local-prune failure leaves the prior marker intact after remote retention has applied", async () => {
  const fixture = makeFixture({ retentionEnabled: true, localPruneFailure: true });
  await runAndClean(fixture, async () => {
    await assert.rejects(runOffsiteBackupWorkflow(fixture.options), /local retention failed/);
    const remoteRetentionIndex = fixture.events.indexOf("restic:forget");
    const localRetentionIndex = fixture.events.indexOf("local:prune");
    assert.ok(remoteRetentionIndex >= 0);
    assert.ok(remoteRetentionIndex < localRetentionIndex);
    assert.equal(fixture.events.includes("marker:published"), false);
    assert.equal(fs.readFileSync(fixture.successMarker, "utf8"), fixture.beforeMarker);
    assert.deepEqual(fixture.remoteSnapshots, [SNAPSHOT_ID]);
  });
});

test("secret-bearing Restic diagnostics are not copied to workflow logs", async () => {
  const fixture = makeFixture({ backupFailure: true, retentionEnabled: true });
  await runAndClean(fixture, async () => {
    await assert.rejects(runOffsiteBackupWorkflow(fixture.options));
    assert.doesNotMatch(fixture.events.join("\n"), /fixture-secret/);
    assert.equal(fixture.events.includes("restic:forget"), false);
    assert.equal(fixture.events.includes("local:prune"), false);
  });
});

test("restore verification selects only the SQLite and archive-stats files and removes its own temp tree", async () => {
  const fixture = makeFixture();
  await runAndClean(fixture, async () => {
    let restoredRoot = "";
    let applicationChecks = 0;
    const result = await verifyResticRecovery({
      snapshotId: SNAPSHOT_ID,
      stateDir: fixture.options.stateDir,
      sourceRoot: fixture.options.recoveryRoot,
      expectedHost: HOST,
      expectedDatabaseName: "echo-test.sqlite",
      databaseCheckPath: "/fixture/check-database-backup.js",
      runResticCommand: async (args) => {
        if (args[0] === "snapshots") {
          return JSON.stringify([{
            id: SNAPSHOT_ID,
            hostname: HOST,
            tags: ["echo-archives"],
            paths: [fixture.options.recoveryRoot],
          }]);
        }
        assert.deepEqual(args.slice(-4), [
          "--include", "database/*.sqlite", "--include", "publication/data/archive-stats.json",
        ]);
        restoredRoot = args[args.indexOf("--target") + 1];
        fs.mkdirSync(path.join(restoredRoot, "database"), { recursive: true });
        fs.mkdirSync(path.join(restoredRoot, "publication", "data"), { recursive: true });
        fs.writeFileSync(path.join(restoredRoot, "database", "echo-test.sqlite"), "restored database");
        fs.writeFileSync(path.join(restoredRoot, "publication", "data", "archive-stats.json"), "{\"total\":1}\n");
        return "";
      },
      runDatabaseCheck: async () => ({
        ok: true,
        integrity: "ok",
        foreignKeyViolations: 0,
        counts: { podcasts: 1 },
      }),
      runApplicationCheck: async (databasePath, expectedPodcasts, restoreRoot) => {
        applicationChecks += 1;
        assert.equal(fs.existsSync(databasePath), true);
        assert.equal(expectedPodcasts, 1);
        assert.equal(restoreRoot, restoredRoot);
        return { ok: true, startupMs: 120, migrationLockMs: 25 };
      },
    });
    assert.equal(result.database, "database/echo-test.sqlite");
    assert.equal(result.publicationJson, "valid");
    assert.equal(result.application.startupMs, 120);
    assert.ok(Number.isSafeInteger(result.restoreDrillDurationMs) && result.restoreDrillDurationMs >= 0);
    assert.equal(applicationChecks, 1);
    assert.equal(fs.existsSync(restoredRoot), false);
  });
});

test("offsite snapshot inventory validates required files and emits only sanitized summaries", async () => {
  const newestId = "d".repeat(64);
  const olderId = "e".repeat(64);
  const recoveryRoot = "/var/lib/echo-archives-monitoring/recovery";
  const calls = [];
  const inventory = await inspectResticSnapshotInventory({
    expectedHost: HOST,
    runResticCommand: async (args) => {
      calls.push(args);
      if (args[0] === "snapshots") {
        return JSON.stringify([
          { id: olderId, time: "2026-12-01T04:05:00Z", hostname: "old-host", tags: ["echo-archives"], paths: [recoveryRoot] },
          { id: newestId, time: "2026-12-03T04:05:00Z", hostname: HOST, tags: ["echo-archives"], paths: [recoveryRoot] },
        ]);
      }
      assert.deepEqual(args, ["ls", "--json", newestId]);
      return [
        { struct_type: "snapshot", id: newestId, paths: [recoveryRoot] },
        { struct_type: "node", type: "file", path: `${recoveryRoot}/database/community-2026-12-03.sqlite` },
        { struct_type: "node", type: "file", path: `${recoveryRoot}/publication/data/archive-stats.json` },
      ].map((entry) => JSON.stringify(entry)).join("\n");
    },
  });
  assert.deepEqual(inventory, [
    {
      snapshotId: newestId,
      time: "2026-12-03T04:05:00Z",
      hostMatches: true,
      databasePresent: true,
      archiveStatsPresent: true,
    },
    {
      snapshotId: olderId,
      time: "2026-12-01T04:05:00Z",
      hostMatches: false,
      databasePresent: false,
      archiveStatsPresent: false,
    },
  ]);
  assert.equal(calls.filter((args) => args[0] === "ls").length, 1);
  assert.doesNotMatch(JSON.stringify(inventory), /community-|archive-stats|hostname|recoveryRoot|\/var\/lib/);
});

test("offsite inventory refuses a snapshot listing that escapes its recovery root", async () => {
  const recoveryRoot = "/var/lib/echo-archives-monitoring/recovery";
  await assert.rejects(inspectResticSnapshotInventory({
    expectedHost: HOST,
    runResticCommand: async (args) => {
      if (args[0] === "snapshots") {
        return JSON.stringify([{
          id: SNAPSHOT_ID,
          time: "2026-12-03T04:05:00Z",
          hostname: HOST,
          tags: ["echo-archives"],
          paths: [recoveryRoot],
        }]);
      }
      return [
        { struct_type: "snapshot", id: SNAPSHOT_ID, paths: [recoveryRoot] },
        { struct_type: "node", type: "file", path: "/etc/private.sqlite" },
      ].map((entry) => JSON.stringify(entry)).join("\n");
    },
  }), /escaped the selected recovery root/);
});

test("selected restore verifier works with an isolated local Restic repository", async (context) => {
  const version = spawnSync("restic", ["version"], { encoding: "utf8" });
  if (version.status !== 0) {
    context.skip("restic is not installed in this test environment");
    return;
  }
  const fixture = makeFixture();
  const repository = path.join(fixture.root, "restic-repository");
  const cache = path.join(fixture.root, "restic-cache");
  fs.mkdirSync(cache, { mode: 0o700 });
  fs.mkdirSync(path.join(fixture.options.recoveryRoot, "publication", "data"), { recursive: true });
  fs.writeFileSync(
    path.join(fixture.options.recoveryRoot, "publication", "data", "archive-stats.json"),
    "{\"total\":1}\n",
    { mode: 0o600 },
  );
  const prior = {
    RESTIC_REPOSITORY: process.env.RESTIC_REPOSITORY,
    RESTIC_PASSWORD: process.env.RESTIC_PASSWORD,
    RESTIC_CACHE_DIR: process.env.RESTIC_CACHE_DIR,
  };
  process.env.RESTIC_REPOSITORY = repository;
  process.env.RESTIC_PASSWORD = "disposable-fixture-only";
  process.env.RESTIC_CACHE_DIR = cache;
  try {
    const initialize = spawnSync("restic", ["init"], { encoding: "utf8", env: process.env });
    assert.equal(initialize.status, 0, initialize.stderr);
    const backup = spawnSync(
      "restic",
      ["backup", "--json", "--tag", "echo-archives", "--", fixture.options.recoveryRoot],
      { encoding: "utf8", env: process.env },
    );
    assert.equal(backup.status, 0, backup.stderr);
    const summary = backup.stdout.trim().split(/\n+/).map((line) => JSON.parse(line))
      .findLast((entry) => entry.message_type === "summary");
    assert.match(summary.snapshot_id, /^[a-f0-9]{64}$/);
    const restored = await verifyResticRecovery({
      snapshotId: summary.snapshot_id,
      stateDir: fixture.options.stateDir,
      sourceRoot: fixture.options.recoveryRoot,
      expectedHost: os.hostname(),
      expectedDatabaseName: "echo-test.sqlite",
      databaseCheckPath: "/fixture/check-database-backup.js",
      runResticCommand: runRestic,
      runDatabaseCheck: async (databasePath) => {
        assert.equal(fs.readFileSync(databasePath, "utf8"), "verified fixture database bytes\n");
        return {
          ok: true,
          integrity: "ok",
          foreignKeyViolations: 0,
          counts: { podcasts: 1 },
        };
      },
    });
    assert.equal(restored.databaseIntegrity, "ok");
    assert.equal(restored.publicationJson, "valid");
    assert.ok(Number.isSafeInteger(restored.restoreDrillDurationMs) && restored.restoreDrillDurationMs >= 0);
    const inventory = await inspectResticSnapshotInventory({
      expectedHost: os.hostname(),
      runResticCommand: runRestic,
    });
    assert.equal(inventory.length, 1);
    assert.equal(inventory[0].snapshotId, summary.snapshot_id);
    assert.match(inventory[0].time, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(inventory[0].hostMatches, true);
    assert.equal(inventory[0].databasePresent, true);
    assert.equal(inventory[0].archiveStatsPresent, true);
    assert.deepEqual(Object.keys(inventory[0]).sort(), [
      "archiveStatsPresent", "databasePresent", "hostMatches", "snapshotId", "time",
    ]);
    assert.equal(fs.readdirSync(fixture.options.stateDir).some((entry) => entry.startsWith("restore-verify.")), false);
  } finally {
    for (const [name, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("success marker is atomically replaced only with a full snapshot ID", () => {
  const fixture = makeFixture();
  try {
    writeSuccessMarker(fixture.successMarker, SNAPSHOT_ID);
    const text = fs.readFileSync(fixture.successMarker, "utf8");
    assert.match(text, /^completed_at=.*\nsnapshot_id=[a-f0-9]{64}\n$/);
    assert.equal(fs.statSync(fixture.successMarker).mode & 0o777, 0o644);
    assert.throws(() => writeSuccessMarker(fixture.successMarker, "bad"), /64-character/);
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test("privileged setup is install-only and retention remains a separate opt-in file", () => {
  const root = path.resolve(__dirname, "../..");
  const installer = fs.readFileSync(path.join(root, "deploy/complete-pi-backup-setup.sh"), "utf8");
  const backupScript = fs.readFileSync(path.join(root, "deploy/echo-archives-offsite-backup.sh"), "utf8");
  const offsiteWorkflow = fs.readFileSync(path.join(root, "deploy/offsite-backup-workflow.js"), "utf8");
  const retentionDropIn = fs.readFileSync(
    path.join(root, "deploy/echo-archives-offsite-backup-retention.conf"),
    "utf8",
  );
  const timer = fs.readFileSync(path.join(root, "deploy/echo-archives-offsite-backup.timer"), "utf8");
  assert.match(installer, /--install-only/);
  assert.match(installer, /preinstall-manifest\.tsv/);
  assert.match(installer, /installed\.sha256/);
  assert.match(installer, /A retention authorization drop-in already exists/);
  assert.doesNotMatch(installer, /restic (?:backup|forget|prune|restore|init)/);
  assert.doesNotMatch(installer, /systemctl (?:start|enable|stop|restart)/);
  assert.match(installer, /bash -n "\$\{BACKUP_SCRIPT_SOURCE\}"\nbash -n "\$\{RESTORE_SOURCE\}"/);
  assert.doesNotMatch(installer, /bash -n "\$\{BACKUP_SCRIPT_SOURCE\}" "\$\{RESTORE_SOURCE\}"/);
  assert.match(backupScript, /RETENTION_AUTHORIZATION=.*retention\.conf/);
  assert.match(backupScript, /check-retention-authorization "\$\{RETENTION_AUTHORIZATION\}"/);
  assert.match(backupScript, /--retention-mode "\$\{RETENTION_MODE\}"/);
  assert.match(backupScript, /--retention-request "\$\{RETENTION_REQUEST\}"/);
  assert.match(backupScript, /--retention-authorization "\$\{RETENTION_AUTHORIZATION\}"/);
  assert.match(offsiteWorkflow, /const result = await runAuthorizedOffsiteBackupWorkflow\(/);
  assert.doesNotMatch(backupScript, /Install this drop-in only after the first no-prune/);
  assert.match(backupScript, /forcing no-prune mode/);
  const lockIndex = backupScript.indexOf("flock -n 9");
  const retentionCheckIndex = backupScript.indexOf('check-retention-authorization "${RETENTION_AUTHORIZATION}"');
  const retentionProbeIndex = backupScript.indexOf('mktemp "${BACKUP_DIR}/.retention-write-probe.XXXXXX"');
  const workflowIndex = backupScript.indexOf('/usr/bin/node "${WORKFLOW_SCRIPT}" \\\n  --stage-root');
  assert.ok(lockIndex >= 0 && lockIndex < retentionCheckIndex && retentionCheckIndex < workflowIndex,
    "retention authorization and workflow helper must run under the lock");
  assert.ok(lockIndex < retentionProbeIndex && retentionProbeIndex < workflowIndex,
    "retention write probe must run under the lock and before the workflow helper");
  assert.doesNotMatch(backupScript, /\brestic\s+(?:cat|backup|check|snapshots|forget|restore)\b/);
  assert.equal(retentionDropIn, APPROVED_RETENTION_CONTENT);
  assert.match(timer, /OnCalendar=\*-\*-\* 04:00:00/);
});

test("backup-install rollback restores a safely partial install and rejects unrelated edits", () => {
  const root = path.resolve(__dirname, "../..");
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-backup-install-rollback-"));
  const hostBackupRoot = path.join(fixtureRoot, "host-units");
  const backupDir = path.join(hostBackupRoot, "offsite-install-partial-test");
  const targetRoot = path.join(fixtureRoot, "installed");
  const targets = [
    path.join(targetRoot, "echo-archives-offsite-backup.sh"),
    path.join(targetRoot, "offsite-backup-workflow.js"),
    path.join(targetRoot, "echo-archives-offsite-restore"),
    path.join(targetRoot, "echo-archives-offsite-backup.service"),
    path.join(targetRoot, "echo-archives-offsite-backup.timer"),
  ];
  const statuses = ["present", "present", "absent", "present", "absent"];
  const priorContents = targets.map((_, index) => `prior-${index}\n`);
  const installedContents = targets.map((_, index) => `installed-${index}\n`);
  const crypto = require("node:crypto");
  const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
  const groupResult = spawnSync("id", ["-gn"], { encoding: "utf8" });
  assert.equal(groupResult.status, 0, groupResult.stderr);
  const ownerGroup = `${os.userInfo().username}:${groupResult.stdout.trim()}`;

  try {
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(targetRoot, { recursive: true });
    fs.chmodSync(backupDir, 0o700);
    const manifest = [];
    const installedHashes = [];
    targets.forEach((target, index) => {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      manifest.push(`${statuses[index]}\t${target}`);
      installedHashes.push(`${sha256(installedContents[index])}  ${target}`);
      if (statuses[index] === "present") {
        const prior = path.join(backupDir, `${path.basename(target)}.before`);
        fs.writeFileSync(prior, priorContents[index], { mode: 0o600 });
        fs.chmodSync(prior, 0o600);
      }
    });
    fs.writeFileSync(path.join(backupDir, "preinstall-manifest.tsv"), `${manifest.join("\n")}\n`, { mode: 0o600 });
    fs.writeFileSync(path.join(backupDir, "installed.sha256"), `${installedHashes.join("\n")}\n`, { mode: 0o600 });
    for (const metadataPath of ["preinstall-manifest.tsv", "installed.sha256"]) {
      fs.chmodSync(path.join(backupDir, metadataPath), 0o600);
    }

    // Model an installer stopped after targets 0 and 3, while target 1 still
    // contains its valid pre-install bytes and target 2 was never created.
    fs.writeFileSync(targets[0], installedContents[0]);
    fs.writeFileSync(targets[1], priorContents[1]);
    fs.writeFileSync(targets[3], installedContents[3]);

    const shimRoot = path.join(fixtureRoot, "bin");
    fs.mkdirSync(shimRoot);
    fs.writeFileSync(path.join(shimRoot, "systemctl"), [
      "#!/usr/bin/env bash",
      'if [[ "$1" == "is-active" || "$1" == "is-enabled" ]]; then exit 1; fi',
      "exit 0",
      "",
    ].join("\n"), { mode: 0o755 });

    const source = fs.readFileSync(path.join(root, "deploy/rollback-pi-backup-install.sh"), "utf8");
    const fixtureTargets = `targets=(\n${targets.map((target) => `  ${target}`).join("\n")}\n)`;
    const fixtureSource = source
      .replace('readonly HOST_BACKUP_ROOT="/var/backups/echo-archives/host-units"', `readonly HOST_BACKUP_ROOT="${hostBackupRoot}"`)
      .replace('[[ "${EUID}" -eq 0 ]] || fail "Run as root."', '[[ "${EUID}" -ge 0 ]] || fail "Run as root."')
      .replaceAll("root:root", ownerGroup)
      .replace(/targets=\([\s\S]*?\n\)/, fixtureTargets);
    const rollbackPath = path.join(fixtureRoot, "rollback.sh");
    fs.writeFileSync(rollbackPath, fixtureSource, { mode: 0o700 });
    const runRollback = () => spawnSync("bash", [rollbackPath, backupDir], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${shimRoot}${path.delimiter}${process.env.PATH || ""}` },
    });

    fs.writeFileSync(targets[2], "unrelated edit\n");
    const refused = runRollback();
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /Installed target changed after setup/);
    assert.equal(fs.readFileSync(targets[0], "utf8"), installedContents[0], "preflight refusal must not partially restore earlier targets");
    fs.rmSync(targets[2]);

    const rolledBack = runRollback();
    assert.equal(rolledBack.status, 0, rolledBack.stderr);
    assert.equal(fs.readFileSync(targets[0], "utf8"), priorContents[0]);
    assert.equal(fs.readFileSync(targets[1], "utf8"), priorContents[1]);
    assert.equal(fs.existsSync(targets[2]), false);
    assert.equal(fs.readFileSync(targets[3], "utf8"), priorContents[3]);
    assert.equal(fs.existsSync(targets[4]), false);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

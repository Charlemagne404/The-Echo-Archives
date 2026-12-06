const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const test = require("node:test");
const { summarizeEffectiveConfig } = require("../../deploy/effective-config-report");
const { checkStagingDatabase } = require("../check-staging-database");

const ROOT = path.resolve(__dirname, "../..");
const BACKEND_ROOT = path.join(ROOT, "backend");

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

function getDatabaseConstructor() {
  return require(require.resolve("better-sqlite3", { paths: [BACKEND_ROOT] }));
}

function assertOrdered(contents, fragments) {
  let previousIndex = -1;
  fragments.forEach((fragment) => {
    const index = contents.indexOf(fragment);
    assert.notEqual(index, -1, `Missing expected fragment: ${fragment}`);
    assert.ok(index > previousIndex, `Expected fragment in a later position: ${fragment}`);
    previousIndex = index;
  });
}

function waitFor(predicate, message, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) assert.fail(message);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
}

function writeReleaseCommandShims(shimRoot) {
  fs.mkdirSync(shimRoot, { recursive: true });
  fs.writeFileSync(
    path.join(shimRoot, "sudo"),
    `#!/usr/bin/env bash
exec "$@"
`,
    { mode: 0o755 },
  );
  fs.writeFileSync(
    path.join(shimRoot, "readlink"),
    `#!/usr/bin/env bash
if [[ "$1" == "-f" ]]; then
  shift
  [[ "$1" == "--" ]] && shift
  "$TEST_NODE_BINARY" -e 'console.log(require("node:fs").realpathSync.native(process.argv[1]))' "$1"
else
  exec /usr/bin/readlink "$@"
fi
`,
    { mode: 0o755 },
  );
  fs.writeFileSync(
    path.join(shimRoot, "mv"),
    `#!/usr/bin/env bash
if [[ "$1" == "-Tf" ]]; then
  shift
  [[ "$1" == "--" ]] && shift
  "$TEST_NODE_BINARY" -e 'require("node:fs").renameSync(process.argv[1], process.argv[2])' "$1" "$2"
else
  exec /bin/mv "$@"
fi
`,
    { mode: 0o755 },
  );
}

function createRuntimePreservationFixture() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-runtime-preservation-"));
  const runtimeRoot = path.join(fixtureRoot, "runtime");
  const environmentRoot = path.join(runtimeRoot, "production");
  const sourceRoot = path.join(environmentRoot, "a".repeat(40));
  const targetRoot = path.join(environmentRoot, "b".repeat(40));
  fs.mkdirSync(sourceRoot, { recursive: true });
  fs.mkdirSync(targetRoot, { recursive: true });
  fs.symlinkSync(path.basename(sourceRoot), path.join(environmentRoot, "current"), "dir");

  const files = [
    ["import-staging/echo-publisher/private-state.json", "private publisher state\n", 0o600],
    ["import-staging/artwork-repair-backups/backup.bin", "private artwork backup\n", 0o600],
    ["import-staging/publish.lock", "", 0o600],
    ["catalog-src/shows/fixture-show.json", "{\"id\":\"fixture-show\",\"title\":\"preserved\"}\n", 0o640],
    ["catalog-src/shows/_order.json", "[\"fixture-show\"]\n", 0o640],
    ["images/covers/fixture.webp", "cover asset\n", 0o640],
    ["images/generated/covers/fixture.webp", "generated cover\n", 0o640],
    ["data/shows.json", "[{\"id\":\"fixture-show\",\"title\":\"preserved\"}]\n", 0o640],
    ["data/collections.json", "{\"collections\":[]}\n", 0o640],
    ["data/search-index.json", "{\"search\":[]}\n", 0o640],
    ["data/archive-stats.json", "{\"stats\":{}}\n", 0o640],
    ["data/tag-taxonomy.json", "{\"tags\":[]}\n", 0o640],
    ["data/reviews/fixture-review.md", "review content\n", 0o640],
    ["docs/generated/catalog-status.md", "status\n", 0o640],
  ];

  for (const [relativePath, contents, mode] of files) {
    const sourcePath = path.join(sourceRoot, relativePath);
    fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
    fs.writeFileSync(sourcePath, contents, { mode });
    const targetParent = path.join(targetRoot, path.dirname(relativePath));
    fs.mkdirSync(targetParent, { recursive: true });
  }
  fs.mkdirSync(path.join(sourceRoot, "import-staging/echo-publisher"), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(sourceRoot, "import-staging/artwork-repair-backups"), { recursive: true, mode: 0o700 });
  fs.chmodSync(path.join(sourceRoot, "import-staging/echo-publisher"), 0o700);
  fs.chmodSync(path.join(sourceRoot, "import-staging/artwork-repair-backups"), 0o700);
  fs.writeFileSync(path.join(targetRoot, "import-staging/stale.txt"), "stale target content\n");

  return { fixtureRoot, runtimeRoot, environmentRoot, sourceRoot, targetRoot, files };
}

test("production monitor warns above 75 percent and fails only above 80 before other checks", () => {
  const runAtPercent = (diskPercent) => {
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "echo-monitor-disk-threshold-"));
    const fakeBin = path.join(fixture, "bin");
    fs.mkdirSync(fakeBin);
    const fakeDf = path.join(fakeBin, "df");
    fs.writeFileSync(fakeDf, `#!/usr/bin/env bash
case "$1" in
  --output=pcent) printf 'Use%%\\n%s%%\\n' "$DISK_PERCENT" ;;
  --output=avail) printf 'Avail\\n20000000000\\n' ;;
  *) exit 2 ;;
esac
`);
    fs.chmodSync(fakeDf, 0o755);
    try {
      return spawnSync("bash", [path.join(ROOT, "deploy/check-echo-archives-production.sh")], {
        cwd: ROOT,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${fakeBin}:${process.env.PATH}`,
          APP_RELEASE_ROOT: path.join(fixture, "missing-release"),
          WARN_DISK_PERCENT: "75",
          MAX_DISK_PERCENT: "80",
          MIN_FREE_GIB: "10",
          DISK_PERCENT: String(diskPercent),
        },
      });
    } finally {
      fs.rmSync(fixture, { recursive: true, force: true });
    }
  };

  const atWarningBoundary = runAtPercent(75);
  assert.notEqual(atWarningBoundary.status, 0);
  assert.doesNotMatch(atWarningBoundary.stdout, /WARN: Root filesystem usage/);
  assert.match(atWarningBoundary.stdout, /FAIL: Application release is missing/);

  for (const diskPercent of [76, 80]) {
    const result = runAtPercent(diskPercent);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, new RegExp(`WARN: Root filesystem usage is ${diskPercent}%`));
    assert.doesNotMatch(result.stdout, /FAIL: Production filesystem usage/);
    assert.match(result.stdout, /FAIL: Application release is missing/);
  }

  const overLimit = runAtPercent(81);
  assert.notEqual(overLimit.status, 0);
  assert.match(overLimit.stdout, /WARN: Root filesystem usage is 81%/);
  assert.match(overLimit.stdout, /FAIL: Production filesystem usage is 81%/);
  assert.doesNotMatch(overLimit.stdout, /FAIL: Application release is missing/);
});

test("database backup creates a private, integrity-checked copy and refuses overwrite", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-archives-backup-test-"));
  const sourcePath = path.join(tempRoot, "source.sqlite");
  const destinationPath = path.join(tempRoot, "backup.sqlite");
  const Database = getDatabaseConstructor();

  try {
    const source = new Database(sourcePath);
    source.exec("CREATE TABLE launch_check (id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
    source.prepare("INSERT INTO launch_check (value) VALUES (?)").run("ready");
    source.close();

    const firstRun = spawnSync(
      process.execPath,
      [path.join(ROOT, "tools", "backup-database.js"), "--source", sourcePath, "--destination", destinationPath],
      { cwd: ROOT, encoding: "utf8", env: { ...process.env, DB_PATH: "" } },
    );

    assert.equal(firstRun.status, 0, firstRun.stderr);
    assert.match(firstRun.stdout, /Database backup verified/);
    assert.equal(fs.statSync(destinationPath).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(tempRoot).filter((name) => name.startsWith(".echo-archives-backup-")), []);

    const backup = new Database(destinationPath, { readonly: true, fileMustExist: true });
    assert.equal(backup.pragma("integrity_check", { simple: true }), "ok");
    assert.equal(backup.prepare("SELECT value FROM launch_check").pluck().get(), "ready");
    backup.close();

    const secondRun = spawnSync(
      process.execPath,
      [path.join(ROOT, "tools", "backup-database.js"), "--source", sourcePath, "--destination", destinationPath],
      { cwd: ROOT, encoding: "utf8", env: { ...process.env, DB_PATH: "" } },
    );

    assert.notEqual(secondRun.status, 0);
    assert.match(secondRun.stderr, /Refusing to overwrite an existing backup/);

    const invalidSourcePath = path.join(tempRoot, "invalid.sqlite");
    const incompleteDestinationPath = path.join(tempRoot, "incomplete.sqlite");
    fs.writeFileSync(invalidSourcePath, "not a SQLite database");
    const failedRun = spawnSync(
      process.execPath,
      [path.join(ROOT, "tools", "backup-database.js"), "--source", invalidSourcePath, "--destination", incompleteDestinationPath],
      { cwd: ROOT, encoding: "utf8", env: { ...process.env, DB_PATH: "" } },
    );

    assert.notEqual(failedRun.status, 0);
    assert.equal(fs.existsSync(incompleteDestinationPath), false);
    assert.deepEqual(fs.readdirSync(tempRoot).filter((name) => name.startsWith(".echo-archives-backup-")), []);
  } finally {
    fs.rmSync(tempRoot, { force: true, recursive: true });
  }
});

test("database backup keeps a destination created during publication and removes its staging copy", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-archives-backup-race-test-"));
  const sourcePath = path.join(tempRoot, "source.sqlite");
  const destinationPath = path.join(tempRoot, "backup.sqlite");
  const hookPath = path.join(tempRoot, "publish-race-hook.cjs");
  const competingContents = "created by a competing backup process\n";
  const Database = getDatabaseConstructor();

  try {
    const source = new Database(sourcePath);
    source.exec("CREATE TABLE launch_check (id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
    source.prepare("INSERT INTO launch_check (value) VALUES (?)").run("ready");
    source.close();

    fs.writeFileSync(hookPath, `
      const fs = require("node:fs");
      const linkSync = fs.linkSync;
      fs.linkSync = function (source, destination) {
        fs.writeFileSync(destination, ${JSON.stringify(competingContents)}, { flag: "wx", mode: 0o600 });
        return linkSync.call(fs, source, destination);
      };
    `);

    const racedRun = spawnSync(
      process.execPath,
      [path.join(ROOT, "tools", "backup-database.js"), "--source", sourcePath, "--destination", destinationPath],
      {
        cwd: ROOT,
        encoding: "utf8",
        env: { ...process.env, DB_PATH: "", NODE_OPTIONS: `--require=${hookPath}` },
      },
    );

    assert.notEqual(racedRun.status, 0);
    assert.match(racedRun.stderr, /EEXIST/);
    assert.equal(fs.readFileSync(destinationPath, "utf8"), competingContents);
    assert.deepEqual(fs.readdirSync(tempRoot).filter((name) => name.startsWith(".echo-archives-backup-")), []);
  } finally {
    fs.rmSync(tempRoot, { force: true, recursive: true });
  }
});

test("database backup checker enforces integrity, schema, privacy, and freshness", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-archives-backup-check-"));
  const backupPath = path.join(tempRoot, "community-test.sqlite");
  const Database = getDatabaseConstructor();

  try {
    const database = new Database(backupPath);
    for (const table of [
      "catalog_discovery_sources",
      "catalog_import_candidates",
      "community_profiles",
      "podcasts",
    ]) {
      database.exec(`CREATE TABLE "${table}" (id INTEGER PRIMARY KEY)`);
    }
    database.close();
    fs.chmodSync(backupPath, 0o600);

    const fresh = spawnSync(
      process.execPath,
      [path.join(ROOT, "tools", "check-database-backup.js"), "--file", backupPath, "--max-age-hours", "1"],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(fresh.status, 0, fresh.stderr);
    assert.equal(JSON.parse(fresh.stdout).ok, true);

    const staleTime = new Date(Date.now() - 2 * 60 * 60 * 1000);
    fs.utimesSync(backupPath, staleTime, staleTime);
    const stale = spawnSync(
      process.execPath,
      [path.join(ROOT, "tools", "check-database-backup.js"), "--file", backupPath, "--max-age-hours", "1"],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.notEqual(stale.status, 0);
    assert.match(stale.stderr, /outside the allowed 1h window/);
  } finally {
    fs.rmSync(tempRoot, { force: true, recursive: true });
  }
});

test("database backup checker reports a missing backup directory clearly", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-archives-backup-missing-"));
  const missingDirectory = path.join(tempRoot, "backups");
  try {
    const result = spawnSync(
      process.execPath,
      [path.join(ROOT, "tools", "check-database-backup.js"), "--directory", missingDirectory, "--max-age-hours", "1"],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, new RegExp(`Backup directory does not exist: ${missingDirectory.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  } finally {
    fs.rmSync(tempRoot, { force: true, recursive: true });
  }
});

test("off-site backup handles optional recovery configurations safely", () => {
  const offsiteBackup = read("deploy/echo-archives-offsite-backup.sh");
  const functionSource = offsiteBackup.match(
    /^stage_private_configuration\(\) \{\n[\s\S]*?^\}/m,
  );
  assert.ok(functionSource, "stage_private_configuration function was not found");

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-optional-config-test-"));
  try {
    const runFixture = (mode) => spawnSync(
      "bash",
      [
        "-c",
        `set -Eeuo pipefail
fixture_root="$1/$2"
recovery_root="$fixture_root/recovery"
mkdir -p "$recovery_root/configuration"
log() { :; }
fail() { exit 97; }
${functionSource[0]}
case "$2" in
  absent)
    stage_private_configuration "$fixture_root/absent.env" "absent.env"
    test ! -e "$recovery_root/configuration/absent.env"
    ;;
  regular)
    printf 'fixture\n' > "$fixture_root/source.env"
    stage_private_configuration "$fixture_root/source.env" "copied.env"
    cmp "$fixture_root/source.env" "$recovery_root/configuration/copied.env"
    if mode="$(stat -c %a "$recovery_root/configuration/copied.env" 2>/dev/null)"; then
      :
    else
      mode="$(stat -f %Lp "$recovery_root/configuration/copied.env")"
    fi
    test "$mode" = 600
    ;;
  symlink)
    ln -s "$fixture_root/missing-target" "$fixture_root/source.env"
    stage_private_configuration "$fixture_root/source.env" "copied.env"
    ;;
  directory)
    mkdir "$fixture_root/source.env"
    stage_private_configuration "$fixture_root/source.env" "copied.env"
    ;;
esac
`,
        "bash",
        tempRoot,
        mode,
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    for (const mode of ["absent", "regular"]) {
      const result = runFixture(mode);
      assert.equal(result.status, 0, `${mode}: ${result.stderr}`);
    }
    for (const mode of ["symlink", "directory"]) {
      const result = runFixture(mode);
      assert.equal(result.status, 97, `${mode}: ${result.stderr}`);
    }
  } finally {
    fs.rmSync(tempRoot, { force: true, recursive: true });
  }
});

test("runtime overlay keeps import staging as a real mutable directory", () => {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-runtime-import-staging-"));
  try {
    const releaseRoot = path.join(fixtureRoot, "releases", "release-a");
    const runtimeRoot = path.join(fixtureRoot, "runtime", "staging", "release-a");
    const releaseStagingRoot = path.join(releaseRoot, "import-staging");
    fs.mkdirSync(path.join(releaseRoot, "catalog-src"), { recursive: true });
    fs.mkdirSync(path.join(releaseRoot, "images", "covers"), { recursive: true });
    fs.mkdirSync(path.join(releaseRoot, "data", "reviews"), { recursive: true });
    fs.mkdirSync(path.join(releaseRoot, "docs", "generated"), { recursive: true });
    fs.mkdirSync(releaseStagingRoot, { recursive: true });
    fs.writeFileSync(path.join(releaseStagingRoot, "release-fixture.txt"), "release staging stays in the release\n");

    const copyResult = spawnSync("bash", ["-c", String.raw`
set -Eeuo pipefail
source "$REPOSITORY_ROOT/deploy/release-common.sh"
copy_runtime_mutable_tree "$RELEASE_ROOT" "$RUNTIME_ROOT"
`], {
      env: {
        ...process.env,
        REPOSITORY_ROOT: ROOT,
        SOURCE_REPO: ROOT,
        DEPLOY_ROOT: path.join(fixtureRoot, "deploy"),
        RELEASE_ROOT: releaseRoot,
        RUNTIME_ROOT: runtimeRoot,
      },
      encoding: "utf8",
    });
    assert.equal(copyResult.status, 0, copyResult.stderr);

    const runtimeStagingRoot = path.join(runtimeRoot, "import-staging");
    const runtimeStagingStat = fs.lstatSync(runtimeStagingRoot);
    assert.equal(runtimeStagingStat.isSymbolicLink(), false);
    assert.equal(runtimeStagingStat.isDirectory(), true);
    assert.equal(fs.existsSync(path.join(runtimeStagingRoot, "release-fixture.txt")), false);
    assert.equal(fs.readFileSync(path.join(releaseStagingRoot, "release-fixture.txt"), "utf8"), "release staging stays in the release\n");

    const currentRoot = path.join(fixtureRoot, "runtime", "staging", "current");
    fs.symlinkSync(runtimeRoot, currentRoot, "dir");
    const runtimeRootsModule = path.join(BACKEND_ROOT, "lib", "runtime-roots.js");
    const resolveResult = spawnSync(process.execPath, ["-e", `
const { resolveRuntimeRoots } = require(${JSON.stringify(runtimeRootsModule)});
process.stdout.write(JSON.stringify(resolveRuntimeRoots(process.argv[1], process.argv[2])));
`, currentRoot, path.join(currentRoot, "import-staging")], { encoding: "utf8" });
    assert.equal(resolveResult.status, 0, resolveResult.stderr);
    assert.deepEqual(JSON.parse(resolveResult.stdout), {
      staticRoot: runtimeRoot,
      stagingRoot: runtimeStagingRoot,
    });

    const unsafeRuntimeRoot = path.join(fixtureRoot, "runtime", "staging", "release-b");
    fs.mkdirSync(path.dirname(unsafeRuntimeRoot), { recursive: true });
    fs.mkdirSync(unsafeRuntimeRoot, { recursive: true });
    fs.symlinkSync(releaseStagingRoot, path.join(unsafeRuntimeRoot, "import-staging"), "dir");
    const rejectSymlinkResult = spawnSync("bash", ["-c", String.raw`
set -Eeuo pipefail
source "$REPOSITORY_ROOT/deploy/release-common.sh"
copy_runtime_mutable_tree "$RELEASE_ROOT" "$RUNTIME_ROOT"
`], {
      env: {
        ...process.env,
        REPOSITORY_ROOT: ROOT,
        SOURCE_REPO: ROOT,
        DEPLOY_ROOT: path.join(fixtureRoot, "deploy"),
        RELEASE_ROOT: releaseRoot,
        RUNTIME_ROOT: unsafeRuntimeRoot,
      },
      encoding: "utf8",
    });
    assert.notEqual(rejectSymlinkResult.status, 0, "pre-existing mutable-path symlink must be rejected");
  } finally {
    fs.rmSync(fixtureRoot, { force: true, recursive: true });
  }
});

test("deployment shell scripts parse and preserve the required safety order", (context) => {
  for (const relativePath of [
    "deploy/check-echo-archives-production.sh",
    "deploy/check-cloudflare-proxy-ranges.sh",
    "deploy/bootstrap-echo-archives.sh",
    "deploy/complete-launch-maintenance.sh",
    "deploy/complete-local-launch-readiness.sh",
    "deploy/complete-pi-backup-setup.sh",
    "deploy/diagnose-restored-database-access.sh",
    "deploy/echo-archives-offsite-backup.sh",
    "deploy/final-production-launch-maintenance.sh",
    "deploy/install-echo-archives-system.sh",
    "deploy/migrate-echo-archives-runtime-account.sh",
    "deploy/migrate-echoarchives-domain.sh",
    "deploy/production-host-maintenance.sh",
    "deploy/staging-smoke.sh",
    "deploy/deep-validate.sh",
    "deploy/preflight.sh",
    "deploy/echo",
    "deploy/release-common.sh",
    "deploy/install-staging-isolation.sh",
    "deploy/update-echo-archives.sh",
    "deploy/verify-deployment-rollback-invariants.sh",
    "deploy/verify-restored-application.sh",
    "deploy/run-isolated-restored-application.sh",
    "update-echo-archives.sh",
  ]) {
    const result = spawnSync("bash", ["-n", path.join(ROOT, relativePath)], { encoding: "utf8" });
    assert.equal(result.status, 0, `${relativePath}: ${result.stderr}`);
  }
  const isolationProbeCheck = spawnSync(process.execPath, ["--check", path.join(ROOT, "deploy/verify-staging-isolation.js")], { encoding: "utf8" });
  assert.equal(isolationProbeCheck.status, 0, isolationProbeCheck.stderr);
  const configReportCheck = spawnSync(process.execPath, ["--check", path.join(ROOT, "deploy/effective-config-report.js")], { encoding: "utf8" });
  assert.equal(configReportCheck.status, 0, configReportCheck.stderr);
  const runtimePruneCheck = spawnSync(process.execPath, ["--check", path.join(ROOT, "deploy/runtime-mutable-prune.js")], { encoding: "utf8" });
  assert.equal(runtimePruneCheck.status, 0, runtimePruneCheck.stderr);

  const updateScript = read("deploy/update-echo-archives.sh");
  assert.match(updateScript, /CANONICAL_WORKFLOW=.*SCRIPT_ROOT.*echo/);
  assert.match(updateScript, /if \[\[ "\$#" -eq 0 \]\]; then[\s\S]*set -- deploy/);
  assert.match(updateScript, /exec "\$\{CANONICAL_WORKFLOW\}" "\$@"/);
  assert.doesNotMatch(updateScript, /git (?:fetch|merge|reset)|npm (?:install|ci)|systemctl (?:reload|restart|start|stop)/);

  const releaseWorkflow = read("deploy/echo");
  const stagingDeployment = releaseWorkflow.slice(releaseWorkflow.indexOf("deploy_staging() {"));
  assertOrdered(stagingDeployment, [
    "fetch_source",
    "build_release",
    "atomic_switch \"${STAGING_LINK}\" \"${commit}\"",
    "start_and_check_staging \"${commit}\"",
    "record_staging_test",
  ]);
  const stagingRollback = releaseWorkflow.slice(
    releaseWorkflow.indexOf("rollback_staging() {"),
    releaseWorkflow.indexOf("deploy_release() {"),
  );
  assertOrdered(stagingRollback, [
    "assert_staging_isolation || die",
    'verify_release "${target_release}"',
    'atomic_switch "${STAGING_LINK}" "${target_release}"',
    'atomic_runtime_switch "staging" "${target_release}"',
    'start_and_check_staging "${target_commit}"',
    'record_staging_test "${target_release}" "${target_commit}"',
  ]);
  assert.doesNotMatch(stagingRollback, /rollback_production|promote_staging|start_and_check_production|backup_production_database|CURRENT_LINK|fetch_source|build_release/);
  assert.match(releaseWorkflow, /staging-rollback\) rollback_staging "\$@"/);
  assert.match(releaseWorkflow, /staging-rollback requires exactly one existing release SHA/);
  assertOrdered(stagingRollback, [
    'if [[ "${RUN_STAGING_SMOKE:-true}" == "true" ]]; then',
    'record_staging_test "${target_release}" "${target_commit}"',
    'else',
    'RUN_STAGING_SMOKE=false; the rolled back release is health-checked but not promotion-eligible.',
  ]);
  const stagingHealth = releaseWorkflow.slice(releaseWorkflow.indexOf("start_and_check_staging() {"));
  assertOrdered(stagingHealth, [
    "restart_service \"${STAGING_SERVICE}\"",
    "health_check \"staging\"",
    "run_staging_smoke",
  ]);
  const stagingSmokeBoundary = releaseWorkflow.slice(
    releaseWorkflow.indexOf("run_staging_smoke() {"),
    releaseWorkflow.indexOf("validate_release_build() {"),
  );
  assert.match(stagingSmokeBoundary, /link_release_id "\$\{STAGING_LINK\}"/);
  assert.match(stagingSmokeBoundary, /release_path "\$\{staging_release\}"\)\/deploy\/staging-smoke\.js/);
  assert.match(stagingSmokeBoundary, /run_staging_probe \/usr\/bin\/node "\$\{smoke_script\}"/);
  assert.match(releaseWorkflow, /release_path "\$\{staging_release\}"\)\/deploy\/verify-staging-isolation\.js/);
  const fastRelease = releaseWorkflow.slice(
    releaseWorkflow.indexOf("deploy_release() {"),
    releaseWorkflow.indexOf("promote_staging() {"),
  );
  assert.match(fastRelease, /local requested="\$\{1:-\$\{GIT_REMOTE\}\/main\}"/);
  assertOrdered(fastRelease, [
    "deploy_staging \"${requested}\"",
    "promote_staging",
  ]);
  assert.match(releaseWorkflow, /health_check \"production\"/);
  const releaseCommon = read("deploy/release-common.sh");
  assert.match(releaseCommon, /run_release_node\(\) \{\n  \/usr\/bin\/node "\$@"\n\}/);
  assert.match(releaseCommon, /run_release_node - "\$\{path\}\/release\.json"/);
  assert.match(releaseCommon, /DEPLOYMENT_LOCK_HELD=false/);
  assert.match(releaseCommon, /if \[\[ "\$\{DEPLOYMENT_LOCK_HELD:-false\}" == "true" \]\]/);
  assert.match(releaseCommon, /verify_running_release \"\$\{expected_environment\}" \"\$\{expected_commit\}"/);
  assert.match(releaseWorkflow, /atomic_switch \"\$\{CURRENT_LINK\}\" \"\$\{staging_release\}\"/);
  assert.match(releaseWorkflow, /automatic-rollback/);
  assert.match(releaseWorkflow, /Production was not touched/);
  assert.match(releaseWorkflow, /adopt-current/);
  assert.match(releaseWorkflow, /preflight_legacy_worktree_status/);
  assert.match(releaseWorkflow, /legacy checkout was dirty during preflight/);
  const promotionWorkflow = releaseWorkflow.slice(releaseWorkflow.indexOf("promote_staging() {"), releaseWorkflow.indexOf("adopt_current() {"));
  assert.doesNotMatch(promotionWorkflow, /require_recent_preflight|preflight-latest/);
  assert.match(promotionWorkflow, /backup_production_database/);
  assert.match(releaseWorkflow, /npm --prefix "\$\{temporary_path\}\/backend" ci --include=dev/);
  assert.match(releaseWorkflow, /npm --prefix "\$\{temporary_path\}\/backend" prune --omit=dev/);
  assert.doesNotMatch(releaseWorkflow, /git merge|git reset --hard/);

  const fastDeploy = spawnSync(
    "bash",
    [
      "-c",
      String.raw`
        set -Eeuo pipefail
        source "$1" help >/dev/null
        GIT_REMOTE=fixture-origin
        calls=()
        deploy_staging() { calls+=("staging:$1"); }
        promote_staging() { calls+=("promote"); }
        deploy_release
        printf 'CALL=%s\n' "${"$"}{calls[@]}"
      `,
      "fast-deploy-fixture",
      path.join(ROOT, "deploy", "echo"),
    ],
    { cwd: ROOT, encoding: "utf8" },
  );
  assert.equal(fastDeploy.status, 0, fastDeploy.stderr);
  assert.match(fastDeploy.stdout, /CALL=staging:fixture-origin\/main\nCALL=promote/);

  const testEnvironmentRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-release-test-env-probe-"));
  const stagingEnvironment = {
    ...process.env,
    NODE_ENV: "production",
    DEPLOYMENT_ENV: "staging",
    SITE_URL: "http://127.0.0.1:3011",
    STATIC_ROOT: "/srv/echo-archives/runtime/staging/current",
    DB_PATH: "/var/lib/echo-archives-staging/community.sqlite",
    IMPORT_STAGING_ROOT: "/srv/echo-archives/runtime/staging/current/import-staging",
    PORT: "3011",
    INTERNAL_HEALTH_PORT: "4011",
    SERVE_STATIC: "true",
    ECHO_ENV_FILE: "/srv/echo-archives/shared/env/staging.env",
    MAINTAINER_REVIEW_PASSPHRASE: "",
    MAINTAINER_REVIEW_COOKIE_SECRET: "",
  };

  try {
    const probe = spawnSync(
      "bash",
      [
        "-c",
        'set -Eeuo pipefail; source "$1"; run_in_test_environment "$2" /usr/bin/env',
        "release-test-environment-probe",
        path.join(ROOT, "deploy", "release-common.sh"),
        testEnvironmentRoot,
      ],
      { cwd: ROOT, env: stagingEnvironment, encoding: "utf8" },
    );

    assert.equal(probe.status, 0, probe.stderr);
    const isolatedEnvironment = Object.fromEntries(
      probe.stdout
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((entry) => {
          const separator = entry.indexOf("=");
          return [entry.slice(0, separator), entry.slice(separator + 1)];
        }),
    );

    assert.equal(isolatedEnvironment.NODE_ENV, "test");
    assert.equal(isolatedEnvironment.DEPLOYMENT_ENV, undefined);
    assert.equal(isolatedEnvironment.SITE_URL, "http://127.0.0.1");
    assert.equal(isolatedEnvironment.HOST, "127.0.0.1");
    assert.equal(isolatedEnvironment.STATIC_ROOT, testEnvironmentRoot);
    assert.match(isolatedEnvironment.DB_PATH, /^\/tmp\/echo-release-test-env\.[^/]+\/community\.sqlite$/);
    assert.notEqual(isolatedEnvironment.DB_PATH, stagingEnvironment.DB_PATH);
    assert.match(
      isolatedEnvironment.IMPORT_STAGING_ROOT,
      /^\/tmp\/echo-release-test-env\.[^/]+\/import-staging$/,
    );
    assert.equal(isolatedEnvironment.INTERNAL_HEALTH_PORT, "0");
    assert.equal(isolatedEnvironment.SERVE_STATIC, "true");
    assert.equal(isolatedEnvironment.IMPORT_AUTO_WORKER, "false");
    assert.equal(isolatedEnvironment.IMPORT_AUTO_DISCOVERY, "false");

    for (const key of [
      "PORT",
      "ECHO_ENV_FILE",
      "NODE_OPTIONS",
      "MAINTAINER_REVIEW_PASSPHRASE",
      "MAINTAINER_REVIEW_COOKIE_SECRET",
    ]) {
      assert.equal(isolatedEnvironment[key], undefined, `${key} leaked into release tests`);
    }
  } finally {
    fs.rmSync(testEnvironmentRoot, { recursive: true, force: true });
  }

  const realValidationRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-real-release-validation-"));
  const releaseCommit = "0".repeat(40);
  // The deployed Linux contract deliberately uses /usr/bin/node. This local
  // release fixture exercises portable isolation with the developer's Node
  // executable and keeps that production-host assumption under static checks.
  const developerNode = process.execPath;
  try {
    const validation = spawnSync(
      "bash",
      [
        "-c",
        String.raw`
          set -Eeuo pipefail
          deploy_root="$2/deploy-root"
          export DEPLOY_ROOT="$deploy_root"
          source "$1" help >/dev/null
          ensure_layout
          release_root="$(create_temporary_release_path "$4")"
          tar -C "$3" --exclude='./.git' --exclude='./node_modules' --exclude='./backend/node_modules' -cf - . | tar -x -C "$release_root"
          printf 'RELEASE_ROOT=%s\n' "$release_root"
          test_port="$("$6" -e 'const net = require("node:net"); const server = net.createServer(); server.listen(0, "127.0.0.1", () => { console.log(server.address().port); server.close(); });')"
          server_log="$2/server.log"
          run_in_test_environment "$release_root" bash -c '
            set -Eeuo pipefail
            server_log="$1"
            test_port="$2"
            server_script="$3"
            node_binary="$4"
            env PORT="$test_port" MAINTAINER_REVIEW_PASSPHRASE=archive-test-passphrase MAINTAINER_REVIEW_COOKIE_SECRET=archive-test-cookie-secret-0123456789 OLLAMA_URL=http://127.0.0.1:9/api/generate "$node_binary" "$server_script" >"$server_log" 2>&1 &
            server_pid=$!
            cleanup() {
              if kill -0 "$server_pid" 2>/dev/null; then
                kill "$server_pid" 2>/dev/null || true
              fi
              wait "$server_pid" 2>/dev/null || true
            }
            trap cleanup EXIT
            ready=false
            for attempt in $(seq 1 100); do
              if curl --silent --show-error --fail --max-time 2 "http://127.0.0.1:$test_port/api/health" >/dev/null; then
                ready=true
                break
              fi
              sleep 0.1
            done
            [[ "$ready" == true ]] || { sed -n "1,120p" "$server_log" >&2; exit 1; }
            for route in /style.css /maintainer/submissions.html /maintainer/imports.html; do
              status="$(curl --silent --show-error --output /dev/null --write-out "%{http_code}" --max-time 5 "http://127.0.0.1:$test_port$route")"
              [[ "$status" == 200 ]] || { echo "$route returned $status" >&2; sed -n "1,120p" "$server_log" >&2; exit 1; }
            done
          ' _ "$server_log" "$test_port" "$5" "$6"
          printf 'TEST_ENV=isolated\n'
          printf 'STATIC_ROOT=%s\n' "$release_root"
          printf 'ROUTES=style.css,maintainer/submissions.html,maintainer/imports.html\n'
        `,
        "real-release-validation-regression",
        path.join(ROOT, "deploy", "echo"),
        realValidationRoot,
        ROOT,
        releaseCommit,
        path.join(ROOT, "backend", "server.js"),
        developerNode,
      ],
      { cwd: ROOT, env: stagingEnvironment, encoding: "utf8" },
    );

    assert.equal(validation.status, 0, validation.stderr);
    const releaseRootLine = validation.stdout.split("\n").find((line) => line.startsWith("RELEASE_ROOT="));
    assert.ok(releaseRootLine, validation.stdout);
    const releaseRoot = releaseRootLine.slice("RELEASE_ROOT=".length);
    assert.equal(
      path.dirname(releaseRoot),
      path.join(realValidationRoot, "deploy-root", "releases"),
    );
    assert.match(path.basename(releaseRoot), new RegExp(`^release-${releaseCommit}\.[A-Za-z0-9]+$`));
    assert.notEqual(path.basename(releaseRoot).startsWith("."), true);
    assert.match(validation.stdout, /TEST_ENV=isolated/);
    assert.match(validation.stdout, /STATIC_ROOT=.*release-/);
    assert.match(validation.stdout, /ROUTES=style\.css,maintainer\/submissions\.html,maintainer\/imports\.html/);
  } finally {
    fs.rmSync(realValidationRoot, { recursive: true, force: true });
  }

  if (process.platform !== "linux") {
    context.skip(
      "Linux production-host readiness fixture requires GNU coreutils, flock, and /usr/bin/node; run it in Linux CI or on the production-like host.",
    );
    return;
  }

  const readinessFixtureScript = String.raw`
set -Eeuo pipefail
source "$1" help >/dev/null
TEST_NODE_BINARY="$4"
run_release_node() { "$TEST_NODE_BINARY" "$@"; }
SCENARIO="$3"
FIXTURE_NOW_MS=1000
health_now_milliseconds() { printf '%s\n' "$FIXTURE_NOW_MS"; }
sleep() {
  local milliseconds
  milliseconds="$(health_duration_milliseconds "$1")"
  FIXTURE_NOW_MS=$((FIXTURE_NOW_MS + milliseconds))
}
NEW_COMMIT=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
OLD_COMMIT=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
STAGING_SERVICE=fixture-staging.service
STAGING_HEALTH_URL=http://127.0.0.1:4011/api/health
RUN_STAGING_SMOKE=false

ensure_layout

write_release() {
  local release_id="$1"
  local release_dir
  release_dir="$(release_path "$release_id")"
  mkdir -p "$release_dir/backend/node_modules"
  printf '{"releaseId":"%s","commit":"%s"}\n' "$release_id" "$release_id" > "$release_dir/release.json"
  : > "$release_dir/backend/server.js"
}

write_release "$NEW_COMMIT"
write_release "$OLD_COMMIT"
ln -s "releases/$OLD_COMMIT" "$STAGING_LINK"

require_deployment_user() { :; }
require_common_commands() { :; }
validate_environment_file() { :; }
assert_release_service() { :; }
assert_staging_isolation() { :; }
run_staging_probe() {
  if [[ "$1" == /usr/bin/curl ]]; then
    shift
    curl --output "$output" "$@"
  else
    "$@"
  fi
}
fetch_source() { :; }
resolve_commit() { printf '%s\n' "$NEW_COMMIT"; }
build_release() { :; }
prepare_runtime_tree() { :; }
atomic_runtime_switch() { :; }
grant_active_runtime_write_paths() { :; }

RESTART_COUNT=0
PHASE_CALLS=0
HEALTH_PHASE=none
restart_service() {
  RESTART_COUNT=$((RESTART_COUNT + 1))
  PHASE_CALLS=0
  if [[ "$RESTART_COUNT" -eq 1 ]]; then
    HEALTH_PHASE=forward
    printf 'FIXTURE_FORWARD_RESTART_MS=%s\n' "$FIXTURE_NOW_MS"
  else
    HEALTH_PHASE=rollback
    printf 'FIXTURE_ROLLBACK_RESTART_MS=%s\n' "$FIXTURE_NOW_MS"
  fi
}

systemctl() {
  case "$1" in
    is-active) printf 'active\n' ;;
    show)
      if [[ "$*" == *MainPID* ]]; then
        printf '4242\n'
      elif [[ "$*" == *WorkingDirectory* ]]; then
        printf '%s/backend\n' "$STAGING_LINK"
      else
        printf 'active\n'
      fi
      ;;
    status) printf 'fixture status phase=%s\n' "$HEALTH_PHASE" ;;
    *) return 0 ;;
  esac
}

journalctl() {
  printf 'fixture journal phase=%s token=fixture-secret\n' "$HEALTH_PHASE"
}

curl() {
  local output=""
  while (($#)); do
    case "$1" in
      --output) output="$2"; shift 2 ;;
      *) shift ;;
    esac
  done
  PHASE_CALLS=$((PHASE_CALLS + 1))
  local response_mode=healthy
  local response_commit="$NEW_COMMIT"
  case "$SCENARIO" in
    forward-delayed)
      if [[ "$PHASE_CALLS" -eq 1 ]]; then response_mode=unavailable; fi
      ;;
    forward-fails-rollback-delayed)
      if [[ "$HEALTH_PHASE" == forward || "$PHASE_CALLS" -eq 1 ]]; then response_mode=unavailable; fi
      if [[ "$HEALTH_PHASE" == rollback ]]; then response_commit="$OLD_COMMIT"; fi
      ;;
    forward-fails-rollback-never)
      response_mode=unavailable
      ;;
    mismatch)
      response_mode=mismatch
      ;;
    *)
      printf 'unknown fixture scenario: %s\n' "$SCENARIO" >&2
      return 2
      ;;
  esac
  if [[ "$response_mode" == unavailable ]]; then return 7; fi
  if [[ "$response_mode" == mismatch ]]; then
    printf '{"ok":true,"status":"ok","environment":"production","release":{"id":"%s","commit":"%s"}}\n' "$OLD_COMMIT" "$OLD_COMMIT" > "$output"
  else
    printf '{"ok":true,"status":"ok","environment":"staging","release":{"id":"%s","commit":"%s"}}\n' "$response_commit" "$response_commit" > "$output"
  fi
}

if [[ "$SCENARIO" == invalid-release ]]; then
  printf '{"releaseId":"%s","commit":"%s"}\n' "$NEW_COMMIT" "$OLD_COMMIT" > "$(release_path "$NEW_COMMIT")/release.json"
  verify_release "$NEW_COMMIT" "$NEW_COMMIT"
  printf 'RESULT=invalid-release-accepted\n'
  exit 1
fi

if [[ "$SCENARIO" == mismatch ]]; then
  HEALTH_PHASE=forward
  if health_check mismatch "$STAGING_HEALTH_URL" staging "$NEW_COMMIT"; then
    printf 'RESULT=mismatch-accepted\n'
    exit 1
  fi
  [[ "$PHASE_CALLS" -gt 1 ]]
  printf 'RESULT=mismatch-rejected\n'
  exit 0
fi

deploy_staging "$NEW_COMMIT"
printf 'RESULT=forward-success\n'
printf 'FIXTURE_RESTART_COUNT=%s\n' "$RESTART_COUNT"
`;

  const runReadinessFixture = (scenario) => {
    const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-release-health-race-"));
    const fixtureNode = path.join(fixtureRoot, "node");
    fs.symlinkSync(process.execPath, fixtureNode);
    try {
      const result = spawnSync(
        "bash",
        [
          "-c",
          readinessFixtureScript,
          "release-health-readiness-fixture",
          path.join(ROOT, "deploy", "echo"),
          fixtureRoot,
          scenario,
          fixtureNode,
        ],
        {
          cwd: ROOT,
          env: {
            ...stagingEnvironment,
            DEPLOY_ROOT: fixtureRoot,
            HEALTH_CHECK_TIMEOUT_SECONDS: "0.3",
            HEALTH_CHECK_INTERVAL_SECONDS: "0.02",
            HEALTH_CHECK_REQUEST_TIMEOUT_SECONDS: "0.05",
          },
          encoding: "utf8",
        },
      );
      return { ...result, combined: `${result.stdout}\n${result.stderr}` };
    } finally {
      fs.rmSync(fixtureRoot, { recursive: true, force: true });
    }
  };

  const delayedReadiness = runReadinessFixture("forward-delayed");
  assert.equal(delayedReadiness.status, 0, delayedReadiness.combined);
  assert.match(delayedReadiness.combined, /RESULT=forward-success/);
  assert.match(delayedReadiness.combined, /health passed for a{40} after 2 attempt/);

  const rollbackReadiness = runReadinessFixture("forward-fails-rollback-delayed");
  assert.notEqual(rollbackReadiness.status, 0, rollbackReadiness.combined);
  assert.match(rollbackReadiness.combined, /staging health did not become ready within 0\.3s/);
  assert.match(rollbackReadiness.combined, /staging rollback health passed for b{40} after 2 attempt/);
  const forwardRestart = Number(rollbackReadiness.combined.match(/FIXTURE_FORWARD_RESTART_MS=(\d+)/)?.[1]);
  const rollbackRestart = Number(rollbackReadiness.combined.match(/FIXTURE_ROLLBACK_RESTART_MS=(\d+)/)?.[1]);
  assert.ok(Number.isFinite(forwardRestart) && Number.isFinite(rollbackRestart));
  assert.ok(rollbackRestart - forwardRestart >= 250, rollbackReadiness.combined);

  const failedRollback = runReadinessFixture("forward-fails-rollback-never");
  assert.notEqual(failedRollback.status, 0, failedRollback.combined);
  assert.match(failedRollback.combined, /staging health did not become ready within 0\.3s/);
  assert.match(failedRollback.combined, /staging rollback health did not become ready within 0\.3s/);
  assert.match(failedRollback.combined, /previous staging release could not be restored/);

  const mismatchedReadiness = runReadinessFixture("mismatch");
  assert.equal(mismatchedReadiness.status, 0, mismatchedReadiness.combined);
  assert.match(mismatchedReadiness.combined, /RESULT=mismatch-rejected/);
  assert.match(mismatchedReadiness.combined, /did not identify staging\/a{40}/);
  assert.doesNotMatch(mismatchedReadiness.combined, /fixture-secret/);
  assert.match(mismatchedReadiness.combined, /token=\[REDACTED\]/);

  const invalidRelease = runReadinessFixture("invalid-release");
  assert.notEqual(invalidRelease.status, 0, invalidRelease.combined);
  assert.match(invalidRelease.combined, /release metadata does not match expected commit or release id/);

  const compatibilityUpdateScript = read("update-echo-archives.sh");
  assert.match(compatibilityUpdateScript, /CANONICAL_WORKFLOW=.*deploy\/echo/);
  assert.match(compatibilityUpdateScript, /if \[\[ "\$#" -eq 0 \]\]; then[\s\S]*set -- deploy/);
  assert.match(compatibilityUpdateScript, /exec "\$\{CANONICAL_WORKFLOW\}" "\$@"/);
  assert.doesNotMatch(compatibilityUpdateScript, /npm (?:install|ci)|systemctl (?:reload|restart)/);

  const releaseService = read("deploy/echo-archives.service");
  const stagingService = read("deploy/echo-archives-staging.service");
  const releaseBackupService = read("deploy/echo-archives-backup.service");
  const releaseBackupTimer = read("deploy/echo-archives-backup.timer");
  assert.match(releaseService, /WorkingDirectory=\/srv\/echo-archives\/current\/backend/);
  assert.match(releaseService, /ExecStart=\/usr\/bin\/node \/srv\/echo-archives\/current\/backend\/server\.js/);
  assert.match(releaseService, /Environment=PORT=3010/);
  assert.match(releaseService, /Environment=INTERNAL_HEALTH_PORT=4010/);
  assert.match(releaseService, /Environment=STATIC_ROOT=\/srv\/echo-archives\/runtime\/production\/current/);
  assert.match(releaseService, /Environment=IMPORT_STAGING_ROOT=\/srv\/echo-archives\/runtime\/production\/current\/import-staging/);
  assert.match(releaseService, /EnvironmentFile=\/srv\/echo-archives\/shared\/env\/production\.env/);
  assert.match(stagingService, /WorkingDirectory=\/srv\/echo-archives\/staging\/backend/);
  assert.match(stagingService, /ExecStart=\/usr\/bin\/node \/srv\/echo-archives\/staging\/backend\/server\.js/);
  assert.match(stagingService, /Environment=PORT=3011/);
  assert.match(stagingService, /Environment=INTERNAL_HEALTH_PORT=4011/);
  assert.match(stagingService, /Environment=STATIC_ROOT=\/srv\/echo-archives\/runtime\/staging\/current/);
  assert.match(stagingService, /Environment=IMPORT_STAGING_ROOT=\/srv\/echo-archives\/runtime\/staging\/current\/import-staging/);
  assert.match(stagingService, /EnvironmentFile=\/srv\/echo-archives\/shared\/env\/staging\.env/);
  assert.match(stagingService, /^User=echo-archives-staging$/m);
  assert.match(stagingService, /^Group=echo-archives-staging$/m);
  assert.match(stagingService, /^PrivateNetwork=true$/m);
  assert.match(stagingService, /^PrivateIPC=true$/m);
  assert.match(stagingService, /^RestrictAddressFamilies=AF_INET AF_INET6$/m);
  assert.doesNotMatch(stagingService, /^RestrictAddressFamilies=.*AF_UNIX/m);
  assert.match(stagingService, /^Environment=DATA_RETENTION_CLEANUP_ENABLED=false$/m);
  assert.match(stagingService, /DB_PATH=\/var\/lib\/echo-archives-staging\/community\.sqlite/);
  assert.match(read("deploy/echo"), /smoke_script="\$\(release_path "\$\{staging_release\}"\)\/deploy\/staging-smoke\.js"/);
  assert.match(read("deploy/echo"), /run_staging_probe \/usr\/bin\/node "\$\{smoke_script\}"/);
  assert.match(read("deploy/echo"), /probe="\$\(release_path "\$\{staging_release\}"\)\/deploy\/verify-staging-isolation\.js"/);
  assert.match(releaseBackupService, /--source \/var\/lib\/echo-archives\/community\.sqlite/);
  assert.match(releaseBackupService, /BACKUP_DIR=\/var\/backups\/echo-archives/);
  assert.match(releaseBackupService, /current\/tools\/backup-database\.js/);
  assert.match(releaseBackupTimer, /Unit=echo-archives-backup\.service/);

  const releaseDiscoveryService = read("deploy/echo-archives-discovery.service");
  assert.match(releaseDiscoveryService, /WorkingDirectory=\/srv\/echo-archives\/current\/backend/);
  assert.match(releaseDiscoveryService, /Environment=STATIC_ROOT=\/srv\/echo-archives\/runtime\/production\/current/);
  assert.match(releaseDiscoveryService, /Environment=IMPORT_STAGING_ROOT=\/srv\/echo-archives\/runtime\/production\/current\/import-staging/);

  const installScript = read("deploy/install-echo-archives-system.sh");
  assert.match(installScript, /bootstrap-echo-archives\.sh/);
  assert.doesNotMatch(installScript, /systemctl (?:start|restart|stop|reload|enable)/);
  assert.doesNotMatch(installScript, /Caddyfile/);
  const bootstrapScript = read("deploy/bootstrap-echo-archives.sh");
  assert.match(bootstrapScript, /\/srv\/echo-archives/);
  assert.match(bootstrapScript, /HOST_TOOLING_DIR="\/usr\/local\/lib\/echo-archives"/);
  assert.match(bootstrapScript, /install -d -o root -g "\$\{RUNTIME_GROUP\}" -m 0750 "\$\{HOST_TOOLING_DIR\}"/);
  assert.match(bootstrapScript, /install -o root -g "\$\{RUNTIME_GROUP\}" -m 0750/);
  assert.match(bootstrapScript, /check-echo-archives-production\.sh/);
  assert.match(bootstrapScript, /echo-archives-offsite-backup\.sh/);
  assert.match(bootstrapScript, /echo-archives-staging\.service/);
  assert.match(bootstrapScript, /systemd-analyze verify/);
  assert.match(bootstrapScript, /systemctl daemon-reload/);
  assert.match(bootstrapScript, /monitoring\.env\.example/);
  assert.match(bootstrapScript, /offsite-backup\.env\.example/);
  assert.match(bootstrapScript, /LEGACY_DISCOVERY_DROPIN/);
  assert.match(bootstrapScript, /refusing to remove an unrecognized discovery drop-in/);
  assert.match(bootstrapScript, /HOST_UNIT_BACKUP_DIR/);
  assert.match(bootstrapScript, /backup_host_unit/);
  assert.match(bootstrapScript, /systemctl disable --now echo-archives-offsite-backup\.timer/);
  assert.doesNotMatch(bootstrapScript, /systemctl (?:start|restart|stop|reload|enable)/);
  assert.doesNotMatch(bootstrapScript, /Caddyfile/);
  assert.doesNotMatch(bootstrapScript, /community\.sqlite/);

  const migrationScript = read("deploy/migrate-echoarchives-domain.sh");
  assert.match(migrationScript, /SITE_URL="https:\/\/echoarchives\.net"/);
  assert.match(migrationScript, /install-echo-archives-system\.sh/);
  assert.match(migrationScript, /echo\.continental-hub\.com:443:127\.0\.0\.1/);
  assert.match(migrationScript, /legacy host did not return HTTP 301/);
  assert.match(migrationScript, /grep -qiE '\^location:/);

  const maintenanceScript = read("deploy/production-host-maintenance.sh");
  const maintenanceMain = maintenanceScript.slice(
    maintenanceScript.indexOf('log "Beginning reviewed production-host maintenance."'),
  );
  assertOrdered(maintenanceMain, [
    "run_as_app env NODE_ENV=production",
    'caddy validate --config "${CADDY_CANDIDATE}"',
    "verify_certbot_is_obsolete",
    "apt-get --simulate dist-upgrade",
    "run backup:database",
    "apt-get -y dist-upgrade",
    "stage_production_dependencies",
    "apply_deployment",
    "systemctl disable --now certbot.timer",
    "post_deployment_checks",
    "report_host_state",
  ]);
  assert.match(maintenanceScript, /npm --prefix "\$\{DEPENDENCY_STAGE\}" ci --omit=dev/);
  assert.match(maintenanceScript, /ALLOWED_APT_REMOVAL="netdata-plugin-otel-signal-viewer"/);
  assert.match(maintenanceScript, /HOST-MAINTENANCE\/RECOVERY-ONLY/);
  assert.match(maintenanceScript, /nft list ruleset/);
  assert.match(maintenanceScript, /ufw status verbose/);
  assert.match(maintenanceScript, /REBOOT REQUIRED\. This script will not reboot automatically/);
  assert.doesNotMatch(maintenanceScript, /ufw (allow|delete|reset|disable)/);
  assert.doesNotMatch(maintenanceScript, /systemctl reboot|shutdown\s+-r/);

  const localMonitor = read("deploy/check-echo-archives-production.sh");
  assert.match(localMonitor, /--output "\$\{TEMP_DIR\}\/apex\.html"/);
  assert.match(localMonitor, /tools\/check-database-backup\.js/);
  assert.match(localMonitor, /APP_RELEASE_ROOT="\$\{APP_RELEASE_ROOT:-\$\{DEPLOY_ROOT\}\/current\}"/);
  assert.doesNotMatch(localMonitor, /\bREPO_ROOT\b/);
  assert.doesNotMatch(localMonitor, /\/home\/charlie\/The-Echo-Archives/);
  assert.match(localMonitor, /BACKUP_DIR="\$\{BACKUP_DIR:-\/var\/backups\/echo-archives\}"/);
  assert.match(localMonitor, /OFFSITE_BACKUP_TIMER="\$\{OFFSITE_BACKUP_TIMER:-echo-archives-offsite-backup\.timer\}"/);
  assert.match(localMonitor, /systemctl is-enabled --quiet "\$\{OFFSITE_BACKUP_TIMER\}"/);
  assert.doesNotMatch(localMonitor, /REQUIRE_OFFSITE_BACKUP/);
  assert.match(localMonitor, /EXPECTED_COMMUNITY_RATING_WRITES/);
  assert.match(localMonitor, /EXPECTED_MAINTAINER_REVIEW/);
  assert.match(localMonitor, /EXPECTED_ACCESS_LOGS/);
  assert.doesNotMatch(localMonitor, /curl[^]*\|[ \t]*grep -q/);

  const runtimeMigration = read("deploy/migrate-echo-archives-runtime-account.sh");
  assert.match(runtimeMigration, /useradd \\\n    --system \\\n    --user-group/);
  assert.match(runtimeMigration, /--shell \/usr\/sbin\/nologin/);
  assert.match(runtimeMigration, /NEW_DB="\$\{STATE_ROOT\}\/community\.sqlite"/);
  assert.match(runtimeMigration, /backup-database\.js/);
  assert.match(runtimeMigration, /check-database-backup\.js/);
  assert.match(runtimeMigration, /setfacl/);
  assert.match(runtimeMigration, /--repair-access/);
  assert.match(runtimeMigration, /d:u:\$\{APP_USER\}:rw-/);
  assert.match(runtimeMigration, /catalog-src\/collections/);
  assert.match(runtimeMigration, /catalog-src\/reviews/);
  assert.match(runtimeMigration, /Dedicated runtime-account access controls were repaired and verified/);
  assert.match(runtimeMigration, /-path "\$\{REPO_ROOT\}\/\.git" -prune/);
  assert.match(runtimeMigration, /-path "\$\{REPO_ROOT\}\/backend\/data\/backups" -prune/);
  assert.match(runtimeMigration, /10-runtime-account\.conf/);
  assert.match(runtimeMigration, /echo-archives-journald\.conf/);
  assert.match(runtimeMigration, /MaxRetentionSec=14day/);
  assert.match(runtimeMigration, /health\?\.ok === true && health\?\.status === \"ok\"/);
  assert.match(runtimeMigration, /journalctl --namespace=echo-archives/);
  assert.match(runtimeMigration, /"event":"http_request"/);
  assert.match(
    runtimeMigration,
    /--output "\$\{health_output\}" "\$\{LOCAL_HOME_URL\}"/,
  );
  assert.doesNotMatch(
    runtimeMigration,
    /"\$\{LOCAL_HOME_URL\}"\s*\|\s*grep\s+-[A-Za-z]*q/,
  );
  assert.match(runtimeMigration, /rollback-current-\$\{TIMESTAMP\}\.sqlite/);
  assert.match(runtimeMigration, /pre-rollback-\$\{TIMESTAMP\}/);
  assert.match(runtimeMigration, /transfer_runtime_publication_ownership/);
  assert.doesNotMatch(runtimeMigration, /\buserdel\b/);
  assert.doesNotMatch(runtimeMigration, /chown\s+-R\b/);
  assert.doesNotMatch(runtimeMigration, /rm\s+-rf\b/);

  const offsiteBackup = read("deploy/echo-archives-offsite-backup.sh");
  const offsiteWorkflow = read("deploy/offsite-backup-workflow.js");
  const offsiteRestore = read("deploy/verify-echo-archives-offsite-restore.sh");
  const offsiteInventory = read("deploy/inspect-echo-archives-offsite-snapshots.sh");
  assert.ok(
    fs.statSync(path.join(ROOT, "deploy/verify-echo-archives-offsite-restore.sh")).mode & 0o111,
    "off-site restore runner must be executable because setup and recovery invoke it directly",
  );
  assert.match(offsiteBackup, /APP_RELEASE_ROOT="\$\{APP_RELEASE_ROOT:-\$\{DEPLOY_ROOT\}\/current\}"/);
  assert.doesNotMatch(offsiteBackup, /\bREPO_ROOT\b/);
  assert.match(
    offsiteBackup,
    /Optional recovery configuration is absent: \$\{destination_name\}[\s\S]*return 0/,
  );
  assert.match(offsiteBackup, /trap 'on_error "\$\{LINENO\}"' ERR/);
  assertOrdered(offsiteBackup, [
    "flock -n 9",
    "Staging every runtime-writable publication path",
    'stage_private_configuration "/etc/systemd/system/ollama.service" "ollama.service"',
    "for unit_name in \\",
    'required_paths="${recovery_root}/REQUIRED_PATHS"',
    '[[ -s "${required_paths}" ]]',
    '/usr/bin/node "${WORKFLOW_SCRIPT}" \\\n  --stage-root',
  ]);
  const offsiteLockIndex = offsiteBackup.indexOf("flock -n 9");
  const offsiteWorkflowIndex = offsiteBackup.indexOf('/usr/bin/node "${WORKFLOW_SCRIPT}" \\\n  --stage-root');
  assert.ok(offsiteLockIndex >= 0 && offsiteLockIndex < offsiteWorkflowIndex, "off-site workflow helper must run under the lock");
  assert.doesNotMatch(offsiteBackup, /\brestic\s+(?:cat|backup|check|snapshots|forget|restore)\b/);
  assert.match(offsiteBackup, /check-database-backup\.js/);
  assert.match(offsiteBackup, /cp --preserve=mode,timestamps/);
  assert.match(offsiteBackup, /cmp --silent/);
  assert.match(offsiteBackup, /MAX_LOCAL_BACKUP_AGE_HOURS/);
  assert.match(offsiteBackup, /\.retention-write-probe\.\*/);
  assert.match(offsiteBackup, /check-retention-authorization "\$\{RETENTION_AUTHORIZATION\}"/);
  assert.match(offsiteBackup, /--retention-mode "\$\{RETENTION_MODE\}"/);
  assert.doesNotMatch(offsiteBackup, /Install this drop-in only after the first no-prune/);
  assert.match(offsiteBackup, /Retention is disabled by default/);
  assert.match(offsiteBackup, /Another Echo off-site backup or restore verification is active/);
  assert.match(offsiteBackup, /cp --archive --no-dereference/);
  assert.match(offsiteBackup, /PUBLICATION_ROOT/);
  assert.match(offsiteBackup, /IMPORT_STAGING_DIR=.*PUBLICATION_ROOT.*import-staging/);
  assert.doesNotMatch(offsiteBackup, /\/home\/charlie\/The-Echo-Archives/);
  assert.match(
    offsiteBackup,
    /Importer staging root must not be a symbolic link/,
  );
  assert.match(
    offsiteBackup,
    /Importer staging contains a symbolic link/,
  );
  assert.match(offsiteBackup, /stage_publication_directory/);
  assert.match(offsiteBackup, /catalog-src\/shows/);
  assert.match(offsiteBackup, /catalog-src\/collections/);
  assert.match(offsiteBackup, /catalog-src\/reviews/);
  assert.match(offsiteBackup, /images\/generated\/covers/);
  assert.match(offsiteBackup, /data\/reviews/);
  assert.match(offsiteBackup, /data\/entities\.json/);
  assert.match(offsiteBackup, /data\/entity-graph\.json/);
  assert.match(offsiteBackup, /data\/runtime-evidence\.json/);
  assert.match(offsiteBackup, /docs\/generated\/catalog-status\.md/);
  assert.match(offsiteBackup, /REQUIRED_PATHS/);
  assert.match(offsiteWorkflow, /total_files_processed/);
  assert.match(offsiteWorkflow, /total_bytes_processed/);
  assert.match(offsiteWorkflow, /\["check", "--quiet"\]/);
  assert.match(offsiteWorkflow, /"restore", "--verify", "--quiet"/);
  assert.match(offsiteWorkflow, /struct_type \|\| entry\?\.message_type/);
  assert.match(offsiteWorkflow, /restoreDrillDurationMs/);
  assert.match(offsiteWorkflow, /inventory-restores/);
  assert.match(offsiteWorkflow, /database\/\*\.sqlite/);
  assert.match(offsiteWorkflow, /publication\/data\/archive-stats\.json/);
  assert.match(offsiteWorkflow, /runDatabaseCheck/);
  assert.match(offsiteWorkflow, /foreignKeyViolations !== 0/);
  assert.match(offsiteWorkflow, /removeRecoveryInventory\(\)/);
  assert.doesNotMatch(offsiteWorkflow, /RESTIC_PASSWORD=/);
  assert.doesNotMatch(offsiteBackup, /restic (?:backup|forget|prune|restore|check)/);
  assert.match(offsiteBackup, /STATE_DIR="\/var\/lib\/echo-archives-monitoring"/);
  assert.match(offsiteBackup, /recovery-staging\.XXXXXX/);
  assert.match(offsiteBackup, /Recovery staging and the Restic cache must be separate directory trees/);
  const restoreLockIndex = offsiteRestore.indexOf("/usr/bin/flock -n 9");
  const restoreResticIndices = [...offsiteRestore.matchAll(/\/usr\/bin\/restic\b/g)].map((match) => match.index);
  const restoreHelperIndex = offsiteRestore.indexOf('ECHO_OFFSITE_LOCK_HELD=1 /usr/bin/node "${WORKFLOW}"');
  assert.ok(restoreLockIndex >= 0 && restoreResticIndices.length > 0);
  for (const resticIndex of restoreResticIndices) {
    assert.ok(restoreLockIndex < resticIndex, "every restore-script Restic command must run under the shared lock");
  }
  assert.ok(restoreLockIndex < restoreHelperIndex, "restore verification helper must run under the shared lock");
  assertOrdered(offsiteRestore, [
    'exec 9>"${STATE_DIR}/offsite-backup.lock"',
    "/usr/bin/flock -n 9",
    "/usr/bin/restic cat config",
    'ECHO_OFFSITE_LOCK_HELD=1 /usr/bin/node "${WORKFLOW}" \\\n  verify-restore',
  ]);
  assert.match(offsiteWorkflow, /restore-verify\./);
  assert.match(offsiteRestore, /offsite-backup\.lock/);
  assert.match(offsiteRestore, /EXPECTED_REPOSITORY/);
  assert.match(offsiteInventory, /flock -n 9/);
  assert.match(offsiteInventory, /ECHO_OFFSITE_LOCK_HELD=1 \/usr\/bin\/node "\$\{WORKFLOW\}" inventory-restores/);
  assert.doesNotMatch(offsiteInventory, /restic (?:backup|forget|prune|restore|check)\b/);
  assert.ok(
    fs.statSync(path.join(ROOT, "deploy/inspect-echo-archives-offsite-snapshots.sh")).mode & 0o111,
    "off-site snapshot inventory helper must be executable",
  );
  assert.match(offsiteBackup, /--one-file-system/);

  const restoredApplication = read("deploy/verify-restored-application.sh");
  assert.match(restoredApplication, /setsid runuser/);
  assert.match(restoredApplication, /kill -TERM -- "-\$\{APP_PGID\}"/);
  assert.match(restoredApplication, /not listening only on 127\.0\.0\.1/);
  assert.match(restoredApplication, /listener remained after shutdown/);
  assert.match(restoredApplication, /application_startup_ms="\$\(\(application_ready_ms - application_started_ms\)\)"/);
  const isolatedRestoreRunner = read("deploy/run-isolated-restored-application.sh");
  assert.match(isolatedRestoreRunner, /PrivateNetwork=yes/);
  assert.match(isolatedRestoreRunner, /ProtectSystem=strict/);
  assert.match(isolatedRestoreRunner, /InaccessiblePaths=.*\/var\/lib\/echo-archives/);
  assert.match(isolatedRestoreRunner, /CAP_SETUID CAP_SETGID/);
  const localRestore = read("deploy/verify-echo-archives-local-restore.sh");
  assertOrdered(localRestore, [
    '--file "${BACKUP_FILE}"',
    '--max-age-hours "${MAX_BACKUP_AGE_HOURS}"',
    'cp --preserve=mode,timestamps --no-preserve=ownership',
    '--file "${RESTORE_DATABASE}"',
    '"${source_check_output}" "${copy_check_output}"',
    '/bin/bash "${APP_RELEASE_ROOT}/deploy/run-isolated-restored-application.sh"',
  ]);
  assert.match(localRestore, /source_signature=.*stat -c/);
  assert.match(localRestore, /source\.bytes !== copy\.bytes/);
  assert.match(localRestore, /JSON\.stringify\(source\.counts\) !== JSON\.stringify\(copy\.counts\)/);
  assert.match(localRestore, /process\.hrtime\.bigint\(\)/);
  assert.match(localRestore, /restore_drill_duration_ms=/);
  const handoff = read("docs/qa/operation-ironclad-iii/PRIVILEGED-OPERATOR-HANDOFF.md");
  assert.match(handoff, /du -x -d1 -B1 \/ \| sort -n/);
  assert.match(handoff, /staging-rollback "\$PREVIOUS_STAGING_SHA"/);
  assert.match(handoff, /inspect-echo-archives-offsite-snapshots\.sh/);
  assert.match(offsiteBackup, /stage_private_configuration "\$\{BACKEND_ENV\}" "backend\.env"/);
  assert.match(offsiteBackup, /stage_private_configuration "\/etc\/caddy\/Caddyfile" "Caddyfile"/);
  assert.match(offsiteBackup, /stage_private_configuration "\/etc\/echo-archives\/monitoring\.env" "monitoring\.env"/);
  assert.match(offsiteBackup, /"\/etc\/echo-archives\/better-stack\.env" "better-stack\.env"/);
  assert.match(offsiteBackup, /"\/etc\/echo-archives\/pi-restic\.env" "pi-restic\.env"/);
  assert.match(offsiteBackup, /"echo-archives-journald\.conf"/);
  assert.match(offsiteBackup, /"echo-archives-discovery-runtime-account\.conf"/);
  assert.match(offsiteBackup, /"echo-archives-offsite-backup-heartbeat\.conf"/);
  assert.match(offsiteBackup, /"echo-archives-runtime-account-readiness"/);
  assert.match(offsiteBackup, /"\/etc\/systemd\/system\/ollama\.service" "ollama\.service"/);
  assert.doesNotMatch(offsiteBackup, /configuration\/pi-restic-password/);
  assert.doesNotMatch(offsiteBackup, /configuration\/echo-archives-pi-backup/);
  assert.match(offsiteWorkflow, /"backup", "--json", "--tag", "echo-archives"/);
  assert.match(offsiteWorkflow, /"--keep-daily", "7"/);
  assert.match(offsiteWorkflow, /"--group-by", "host,tags"/);
  assert.match(offsiteWorkflow, /"forget", "--tag", "echo-archives"/);
  assert.match(offsiteWorkflow, /publishSuccessMarker\(successMarker, snapshotId\)/);
  assert.match(offsiteBackup, /RESTIC_PASSWORD_FILE must have mode 0600/);
  assert.doesNotMatch(offsiteBackup, /community\.sqlite(?:["' \n]|$)/);

  const piBackupCompletion = read("deploy/complete-pi-backup-setup.sh");
  assert.match(piBackupCompletion, /--install-only/);
  assert.match(piBackupCompletion, /preinstall-manifest\.tsv/);
  assert.match(piBackupCompletion, /installed\.sha256/);
  assert.doesNotMatch(piBackupCompletion, /restic (?:backup|forget|prune|restore|init)/);
  assert.doesNotMatch(piBackupCompletion, /systemctl (?:start|enable|stop|restart)/);
  assert.match(piBackupCompletion, /No backup, restore, retention, service start, or timer activation was run/);
  const piBackupRollback = read("deploy/rollback-pi-backup-install.sh");
  assert.match(piBackupRollback, /preinstall-manifest\.tsv/);
  assert.match(piBackupRollback, /Installed target changed after setup/);
  assert.doesNotMatch(piBackupRollback, /restic (?:backup|forget|prune|restore|init)/);

  const restoredApplicationCheck = read("deploy/verify-restored-application.sh");
  assert.match(restoredApplicationCheck, /HOST=127\.0\.0\.1/);
  assert.match(restoredApplicationCheck, /RESTORE_TEST_PORT:-3911/);
  assert.match(restoredApplicationCheck, /COMMUNITY_RATING_WRITES_ENABLED=false/);
  assert.match(restoredApplicationCheck, /IMPORT_AUTO_WORKER=false/);
  assert.match(restoredApplicationCheck, /\/api\/health/);
  assert.match(restoredApplicationCheck, /\/data\/shows\.json/);
  assert.match(restoredApplicationCheck, /\/shows\/\$\{first_show_id\}/);
  assert.match(restoredApplicationCheck, /runtime account cannot read the restored database/);
  assert.match(restoredApplicationCheck, /runtime account cannot write beside the restored database/);
  assert.match(restoredApplicationCheck, /restored SQLite sidecar is unsafe/);
  assert.match(restoredApplicationCheck, /\$\{DATABASE_PATH\}-shm/);
  assert.match(restoredApplicationCheck, /\$\{DATABASE_PATH\}-wal/);
  assert.match(restoredApplicationCheck, /VERIFY_ARCHIVIST_EXPECTED_SOURCE/);
  assert.match(restoredApplicationCheck, /What should I listen to next\?/);
  assert.doesNotMatch(
    restoredApplicationCheck,
    /Recommend one completed science-fiction audio drama/,
  );
  assert.match(restoredApplicationCheck, /Ask the Archivist behavior mismatch/);
  assert.match(restoredApplicationCheck, /health\.durability\?\.synchronous !== "FULL"/);
  assert.match(restoredApplicationCheck, /post_migration_integrity=ok/);
  assert.match(restoredApplicationCheck, /foreign_key_violations=0/);

  const completeMaintenance = read("deploy/complete-launch-maintenance.sh");
  assert.match(completeMaintenance, /migrate-echo-archives-runtime-account\.sh" --repair-access/);
  assert.match(completeMaintenance, /ACL drift was repaired without rerunning/);

  const finalMaintenance = read("deploy/final-production-launch-maintenance.sh");
  assert.match(finalMaintenance, /ufw delete allow "\$\{target\}"/);
  assert.match(finalMaintenance, /ufw allow 8080\/tcp comment "Jarvis API and WebSocket"/);
  assert.match(finalMaintenance, /validate_ufw_command_grammar/);
  assert.match(finalMaintenance, /systemctl disable --now "\$\{ROOT_AUTH_SERVICE\}"/);
  assert.match(finalMaintenance, /systemctl enable --now echo-archives-local-monitor\.timer/);
  assert.match(finalMaintenance, /REBOOT REQUIRED\. This script never reboots automatically/);
  assert.match(finalMaintenance, /TCP 8080 remains deliberately retained for Jarvis; UDP 8080 is removed/);
  assert.doesNotMatch(finalMaintenance, /ufw --force (?:allow|delete)/);
  assert.doesNotMatch(finalMaintenance, /ufw (?:--force )?(?:delete|deny).*22/);
  assert.doesNotMatch(finalMaintenance, /systemctl (?:reboot|poweroff)|shutdown\s+-r/);

  const localReadiness = read("deploy/complete-local-launch-readiness.sh");
  assert.match(localReadiness, /nft -j list ruleset/);
  assert.match(localReadiness, /iptables-save/);
  assert.match(localReadiness, /ip6tables-save/);
  assert.match(localReadiness, /ufw6-user-input/);
  assert.match(localReadiness, /Obsolete .* rule remains/);
  assert.match(localReadiness, /10-mongodb-readiness\.conf/);
  assert.match(localReadiness, /mongosh --quiet --host 127\.0\.0\.1/);
  assert.match(localReadiness, /systemctl disable --now "\$\{ROOT_AUTH_SERVICE\}"/);
  assert.match(localReadiness, /capture_and_validate_firewall after/);
  assert.doesNotMatch(localReadiness, /ufw (?:allow|delete|reset|disable)/);
  assert.doesNotMatch(localReadiness, /nft (?:add|delete|flush)/);
  assert.doesNotMatch(localReadiness, /ip6?tables\s+-[AIDF]/);
  assert.doesNotMatch(localReadiness, /for \(index\s*=/);
  assert.doesNotMatch(localReadiness, /systemctl (?:reboot|poweroff)|shutdown\s+-r/);
});

test("release cleanup refuses to retain fewer than eight releases", () => {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-release-cleanup-floor-"));
  try {
    const result = spawnSync(
      "bash",
      [
        "-c",
        'set -Eeuo pipefail; export DEPLOY_ROOT="$2/deploy-root"; source "$1" help >/dev/null; require_common_commands() { :; }; cleanup_releases 7 false',
        "release-cleanup-floor-fixture",
        path.join(ROOT, "deploy/echo"),
        fixtureRoot,
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(result.status, 1, result.stderr + result.stdout);
    assert.match(result.stderr, /cleanup must retain at least 8 releases/);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("release service checks accept the dedicated staging account and retain production identity", () => {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-release-service-identity-"));
  const script = String.raw`
set -Eeuo pipefail
export DEPLOY_ROOT="$2/deploy-root"
source "$1" help >/dev/null
sudo() { "$@"; }
systemctl() {
  local service="$2"
  if [[ "$1" == cat ]]; then
    local link environment database user group port
    if [[ "$service" == echo-archives-staging.service ]]; then
      link="$DEPLOY_ROOT/staging"; environment=staging; database=/var/lib/echo-archives-staging/community.sqlite
      user=echo-archives-staging; group=echo-archives-staging; port=3011
    else
      link="$DEPLOY_ROOT/current"; environment=production; database=/var/lib/echo-archives/community.sqlite
      user=echo-archives; group=echo-archives; port=3010
    fi
    cat <<EOF
WorkingDirectory=$link/backend
ExecStart=/usr/bin/node $link/backend/server.js
User=$user
Group=$group
EnvironmentFile=$DEPLOY_ROOT/shared/env/$environment.env
Environment=PORT=$port
Environment=STATIC_ROOT=$DEPLOY_ROOT/runtime/$environment/current
Environment=IMPORT_STAGING_ROOT=$DEPLOY_ROOT/runtime/$environment/current/import-staging
Environment=DB_PATH=$database
EOF
  elif [[ "$1" == show ]]; then
    local property="$4"
    if [[ "$service" == echo-archives-staging.service ]]; then
      case "$property" in
        WorkingDirectory) printf '%s\n' "$DEPLOY_ROOT/staging/backend" ;;
        ExecStart) printf '%s\n' "/usr/bin/node $DEPLOY_ROOT/staging/backend/server.js" ;;
        User|Group) printf 'echo-archives-staging\n' ;;
      esac
    else
      case "$property" in
        WorkingDirectory) printf '%s\n' "$DEPLOY_ROOT/current/backend" ;;
        ExecStart) printf '%s\n' "/usr/bin/node $DEPLOY_ROOT/current/backend/server.js" ;;
        User|Group) printf 'echo-archives\n' ;;
      esac
    fi
  fi
}
assert_release_service echo-archives-staging.service "$DEPLOY_ROOT/staging" "$DEPLOY_ROOT/shared/env/staging.env" 3011 "$DEPLOY_ROOT/runtime/staging/current" "$DEPLOY_ROOT/runtime/staging/current/import-staging"
assert_release_service echo-archives.service "$DEPLOY_ROOT/current" "$DEPLOY_ROOT/shared/env/production.env" 3010 "$DEPLOY_ROOT/runtime/production/current" "$DEPLOY_ROOT/runtime/production/current/import-staging"
`;
  try {
    const result = spawnSync("bash", ["-c", script, "release-service-identity-fixture", path.join(ROOT, "deploy/release-common.sh"), fixtureRoot], {
      cwd: ROOT,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("release pruning removes obsolete code while retaining unique runtime mutable data", () => {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-release-prune-unique-runtime-"));
  const cleanup = `
set -Eeuo pipefail
export DEPLOY_ROOT="$2/deploy-root"
source "$1" help >/dev/null
require_deployment_user() { :; }
require_common_commands() { :; }
acquire_deployment_lock() { :; }
cleanup_stale_temporary_artifacts() { :; }
runtime_mutable_prune_candidate() {
  local environment="$1" candidate="$2" apply="$3"
  local active_release
  active_release="$(runtime_link_release_id "\${environment}")"
  node - "\${environment}" "\${DEPLOY_ROOT}/runtime" "\${active_release}" "\${candidate}" "\${apply}" <<'NODE'
const path = require("node:path");
const { pruneRuntimeMutable } = require(process.env.RUNTIME_PRUNE_MODULE);
const [environment, runtimeRoot, activeRelease, candidateRoot, applyText] = process.argv.slice(2);
pruneRuntimeMutable({ environment, runtimeRoot, activeRoot: path.join(runtimeRoot, environment, activeRelease), candidateRoot, apply: applyText === "true" })
  .then((result) => process.stdout.write(result.equivalent ? "redundant" : "unique"))
  .catch((error) => { process.stderr.write(error.message); process.exitCode = 1; });
NODE
}
ensure_layout
for index in $(seq 1 11); do
  release_id="$(printf '%040x' "$index")"
  mkdir -p "$RELEASES_DIR/$release_id"
  touch -d "@$index" "$RELEASES_DIR/$release_id"
done
current_release="$(printf '%040x' 1)"
staging_release="$(printf '%040x' 2)"
unique_release="$(printf '%040x' 3)"
ln -s "releases/$current_release" "$CURRENT_LINK"
ln -s "releases/$staging_release" "$STAGING_LINK"
mkdir -p "$PRODUCTION_RUNTIME_DIR/$current_release" "$STAGING_RUNTIME_DIR/$staging_release"
ln -s "$current_release" "$PRODUCTION_SITE_LINK"
ln -s "$staging_release" "$STAGING_SITE_LINK"
mkdir -p "$PRODUCTION_RUNTIME_DIR/$unique_release/import-staging"
printf 'synthetic unique state\n' > "$PRODUCTION_RUNTIME_DIR/$unique_release/import-staging/unique.json"
cleanup_releases 8 true
[[ ! -e "$RELEASES_DIR/$unique_release" ]]
[[ -f "$PRODUCTION_RUNTIME_DIR/$unique_release/import-staging/unique.json" ]]
`;
  try {
    const result = spawnSync("bash", ["-c", cleanup, "release-prune-unique-fixture", path.join(ROOT, "deploy/echo"), fixtureRoot], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, RUNTIME_PRUNE_MODULE: path.join(ROOT, "deploy/runtime-mutable-prune.js") },
    });
    assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
    assert.match(result.stdout, /Removing unreferenced old release 0000000000000000000000000000000000000003/);
    assert.match(result.stdout, /Preserving inactive production runtime content 0000000000000000000000000000000000000003/);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("release cleanup revisits orphaned runtime snapshots independently", () => {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-release-prune-orphan-runtime-"));
  const cleanup = `
set -Eeuo pipefail
export DEPLOY_ROOT="$2/deploy-root"
source "$1" help >/dev/null
require_deployment_user() { :; }
require_common_commands() { :; }
acquire_deployment_lock() { :; }
cleanup_stale_temporary_artifacts() { :; }
runtime_mutable_prune_candidate() {
  local environment="$1" candidate="$2" apply="$3"
  local active_release
  active_release="$(runtime_link_release_id "\${environment}")"
  node - "\${environment}" "\${DEPLOY_ROOT}/runtime" "\${active_release}" "\${candidate}" "\${apply}" <<'NODE'
const path = require("node:path");
const { pruneRuntimeMutable } = require(process.env.RUNTIME_PRUNE_MODULE);
const [environment, runtimeRoot, activeRelease, candidateRoot, applyText] = process.argv.slice(2);
pruneRuntimeMutable({ environment, runtimeRoot, activeRoot: path.join(runtimeRoot, environment, activeRelease), candidateRoot, apply: applyText === "true" })
  .then((result) => process.stdout.write(result.equivalent ? "redundant" : "unique"))
  .catch((error) => { process.stderr.write(error.message); process.exitCode = 1; });
NODE
}
ensure_layout
for index in $(seq 1 11); do
  release_id="$(printf '%040x' "$index")"
  mkdir -p "$RELEASES_DIR/$release_id"
  touch -d "@$index" "$RELEASES_DIR/$release_id"
done
current_release="$(printf '%040x' 1)"
staging_release="$(printf '%040x' 2)"
orphan_redundant="$(printf '%040x' 12)"
orphan_unique="$(printf '%040x' 13)"
ln -s "releases/$current_release" "$CURRENT_LINK"
ln -s "releases/$staging_release" "$STAGING_LINK"
mkdir -p "$PRODUCTION_RUNTIME_DIR/$current_release/import-staging"
mkdir -p "$STAGING_RUNTIME_DIR/$staging_release"
ln -s "$current_release" "$PRODUCTION_SITE_LINK"
ln -s "$staging_release" "$STAGING_SITE_LINK"
mkdir -p "$PRODUCTION_RUNTIME_DIR/$orphan_redundant/import-staging"
mkdir -p "$PRODUCTION_RUNTIME_DIR/$orphan_unique/import-staging"
printf 'same state\n' > "$PRODUCTION_RUNTIME_DIR/$current_release/import-staging/shared.json"
printf 'same state\n' > "$PRODUCTION_RUNTIME_DIR/$orphan_redundant/import-staging/shared.json"
printf 'unique state\n' > "$PRODUCTION_RUNTIME_DIR/$orphan_unique/import-staging/unique.json"
cleanup_releases 8 true
[[ ! -e "$PRODUCTION_RUNTIME_DIR/$orphan_redundant" ]]
[[ -f "$PRODUCTION_RUNTIME_DIR/$orphan_unique/import-staging/unique.json" ]]
`;
  try {
    const result = spawnSync("bash", ["-c", cleanup, "release-prune-orphan-runtime-fixture", path.join(ROOT, "deploy/echo"), fixtureRoot], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, RUNTIME_PRUNE_MODULE: path.join(ROOT, "deploy/runtime-mutable-prune.js") },
    });
    assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
    assert.match(result.stdout, /Removing unreferenced production runtime content 000000000000000000000000000000000000000c/);
    assert.match(result.stdout, /Preserving orphaned production runtime content 000000000000000000000000000000000000000d/);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("release cleanup keeps code when a runtime snapshot cannot be compared", () => {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-release-prune-compare-failure-"));
  const cleanup = `
set -Eeuo pipefail
export DEPLOY_ROOT="$2/deploy-root"
source "$1" help >/dev/null
require_deployment_user() { :; }
require_common_commands() { :; }
acquire_deployment_lock() { :; }
cleanup_stale_temporary_artifacts() { :; }
runtime_mutable_prune_candidate() {
  if [[ "\${SIMULATE_RUNTIME_COMPARE_FAILURE:-false}" == "true" ]]; then return 1; fi
  local environment="$1" candidate="$2" apply="$3"
  local active_release
  active_release="$(runtime_link_release_id "\${environment}")"
  node - "\${environment}" "\${DEPLOY_ROOT}/runtime" "\${active_release}" "\${candidate}" "\${apply}" <<'NODE'
const path = require("node:path");
const { pruneRuntimeMutable } = require(process.env.RUNTIME_PRUNE_MODULE);
const [environment, runtimeRoot, activeRelease, candidateRoot, applyText] = process.argv.slice(2);
pruneRuntimeMutable({ environment, runtimeRoot, activeRoot: path.join(runtimeRoot, environment, activeRelease), candidateRoot, apply: applyText === "true" })
  .then((result) => process.stdout.write(result.equivalent ? "redundant" : "unique"))
  .catch((error) => { process.stderr.write(error.message); process.exitCode = 1; });
NODE
}
ensure_layout
for index in $(seq 1 11); do
  release_id="$(printf '%040x' "$index")"
  mkdir -p "$RELEASES_DIR/$release_id"
  touch -d "@$index" "$RELEASES_DIR/$release_id"
done
current_release="$(printf '%040x' 1)"
staging_release="$(printf '%040x' 2)"
candidate_release="$(printf '%040x' 3)"
ln -s "releases/$current_release" "$CURRENT_LINK"
ln -s "releases/$staging_release" "$STAGING_LINK"
mkdir -p "$PRODUCTION_RUNTIME_DIR/$current_release" "$PRODUCTION_RUNTIME_DIR/$candidate_release/import-staging"
mkdir -p "$STAGING_RUNTIME_DIR/$staging_release"
ln -s "$current_release" "$PRODUCTION_SITE_LINK"
ln -s "$staging_release" "$STAGING_SITE_LINK"
SIMULATE_RUNTIME_COMPARE_FAILURE=true cleanup_releases 8 true
[[ -d "$RELEASES_DIR/$candidate_release" ]]
[[ -d "$PRODUCTION_RUNTIME_DIR/$candidate_release/import-staging" ]]
`;
  try {
    const result = spawnSync("bash", ["-c", cleanup, "release-prune-compare-failure-fixture", path.join(ROOT, "deploy/echo"), fixtureRoot], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, RUNTIME_PRUNE_MODULE: path.join(ROOT, "deploy/runtime-mutable-prune.js") },
    });
    assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
    assert.match(result.stdout, /Preserving release 0000000000000000000000000000000000000003 because its runtime content could not be compared/);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("runtime pruning holds the catalogue publication lock through comparison and deletion", async () => {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-runtime-prune-lock-"));
  const runtimeRoot = path.join(fixtureRoot, "runtime");
  const activeRoot = path.join(runtimeRoot, "production", "a".repeat(40));
  const candidateRoot = path.join(runtimeRoot, "production", `runtime-${"b".repeat(40)}.ABC123`);
  fs.mkdirSync(path.join(activeRoot, "import-staging"), { recursive: true });
  fs.mkdirSync(path.join(candidateRoot, "import-staging"), { recursive: true });
  fs.mkdirSync(path.join(activeRoot, "catalog-src", "shows"), { recursive: true });
  fs.mkdirSync(path.join(candidateRoot, "catalog-src", "shows"), { recursive: true });
  fs.writeFileSync(path.join(activeRoot, "import-staging", "plan.json"), "same state\n");
  fs.writeFileSync(path.join(candidateRoot, "import-staging", "plan.json"), "same state\n");
  fs.writeFileSync(path.join(activeRoot, "catalog-src", "shows", "same.json"), "{\"id\":\"same\"}\n");
  fs.writeFileSync(path.join(candidateRoot, "catalog-src", "shows", "same.json"), "{\"id\":\"same\"}\n");

  try {
    const { pruneRuntimeMutable } = require(path.join(ROOT, "deploy/runtime-mutable-prune.js"));
    const writerModule = path.join(ROOT, "tools/lib/catalog-publication-transaction.js");
    const writer = String.raw`
      try {
        require(process.argv[1]).beginCatalogPublication(process.argv[2], []);
        process.exit(1);
      } catch (error) {
        process.stdout.write(JSON.stringify({ statusCode: error.statusCode, message: error.message }));
        process.exit(error.statusCode === 503 ? 0 : 2);
      }
    `;
    let writerResult;
    const result = await pruneRuntimeMutable({
      environment: "production",
      runtimeRoot,
      activeRoot,
      candidateRoot,
      apply: true,
      onLockAcquired() {
        writerResult = spawnSync(process.execPath, ["-e", writer, writerModule, activeRoot], {
          cwd: ROOT,
          encoding: "utf8",
        });
      },
    });
    assert.equal(writerResult.status, 0, writerResult.stderr);
    assert.match(writerResult.stdout, /"statusCode":503/);
    assert.equal(result.equivalent, true);
    assert.equal(result.removed, true);
    assert.equal(fs.existsSync(candidateRoot), false);
    assert.equal(fs.existsSync(path.join(activeRoot, "import-staging", ".echo-catalog-transaction")), false);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("release rollback switches isolated release/runtime pointers and recovers after target health failure", () => {
  const fixtureScript = String.raw`
set -Eeuo pipefail
export DEPLOY_ROOT="$2/$3/deploy-root"
export PRODUCTION_DATABASE_PATH="$2/$3/production.sqlite"
export TEST_NODE_BINARY="$4"
export PATH="$2/shims:$PATH"
source "$1" help >/dev/null
log() { printf '[fixture] %s\n' "$*"; }
run_release_node() { "$TEST_NODE_BINARY" "$@"; }
require_deployment_user() { :; }
require_common_commands() { :; }
acquire_deployment_lock() { :; }
cleanup_stale_temporary_artifacts() { :; }
assert_release_service() { :; }
prepare_runtime_permissions() { :; }
grant_active_runtime_write_paths() { :; }
restart_service() { printf 'RESTART=%s\n' "$1"; }
record_production_history() { printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$STATE_DIR/production-history.log"; }
CURRENT_RELEASE=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
TARGET_RELEASE=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
SCENARIO="$3"
ensure_layout
printf 'database-must-not-change\n' > "$PRODUCTION_DATABASE_PATH"

write_release() {
  local release_id="$1"
  local release_dir
  release_dir="$(release_path "$release_id")"
  mkdir -p "$release_dir/backend/node_modules"
  printf '{"releaseId":"%s","commit":"%s"}\n' "$release_id" "$release_id" > "$release_dir/release.json"
  printf 'fixture-server\n' > "$release_dir/backend/server.js"

  local runtime_dir
  runtime_dir="$(runtime_path production "$release_id")"
  mkdir -p "$runtime_dir/catalog-src" "$runtime_dir/data" "$runtime_dir/images" "$runtime_dir/import-staging"
  : > "$runtime_dir/import-staging/publish.lock"
  ln -s "$release_dir/release.json" "$runtime_dir/release.json"
}

write_release "$CURRENT_RELEASE"
write_release "$TARGET_RELEASE"
ln -s "releases/$CURRENT_RELEASE" "$CURRENT_LINK"
ln -s "$CURRENT_RELEASE" "$PRODUCTION_SITE_LINK"
printf 'current-release-mutable-state\n' > "$(runtime_path production "$CURRENT_RELEASE")/import-staging/state.txt"
printf 'stale-target-state\n' > "$(runtime_path production "$TARGET_RELEASE")/import-staging/stale.txt"

start_and_check_production() {
  local expected_commit="$1"
  [[ "$(release_commit "$(link_release_id "$CURRENT_LINK")")" == "$expected_commit" ]] || return 1
  [[ "$(runtime_link_release_id production)" == "$(link_release_id "$CURRENT_LINK")" ]] || return 1
  if [[ "$SCENARIO" == "target-fails" ]]; then return 1; fi
  return 0
}

health_check() {
  local expected_commit="$4"
  [[ "$(release_commit "$(link_release_id "$CURRENT_LINK")")" == "$expected_commit" ]] || return 1
  [[ "$(runtime_link_release_id production)" == "$(link_release_id "$CURRENT_LINK")" ]] || return 1
  printf 'RECOVERY_HEALTH=passed\n'
}

if [[ "$SCENARIO" == "healthy" ]]; then
  rollback_production "$TARGET_RELEASE"
  expected_current="$TARGET_RELEASE"
  [[ "$(cat "$STATE_DIR/production-history.log")" == "rollback$(printf '\t')$CURRENT_RELEASE$(printf '\t')$TARGET_RELEASE" ]]
  result=rollback-success
else
  if (rollback_production "$TARGET_RELEASE"); then
    echo 'rollback unexpectedly succeeded despite failed target health' >&2
    exit 1
  fi
  expected_current="$CURRENT_RELEASE"
  [[ ! -e "$STATE_DIR/production-history.log" ]]
  result=rollback-recovery-success
fi

[[ "$(link_release_id "$CURRENT_LINK")" == "$expected_current" ]]
[[ "$(runtime_link_release_id production)" == "$expected_current" ]]
[[ "$(cat "$(runtime_path production "$TARGET_RELEASE")/import-staging/state.txt")" == 'current-release-mutable-state' ]]
[[ "$(cat "$PRODUCTION_DATABASE_PATH")" == 'database-must-not-change' ]]
printf 'RESULT=%s\n' "$result"
`;

  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-production-rollback-fixture-"));
  const shimRoot = path.join(fixtureRoot, "shims");
  writeReleaseCommandShims(shimRoot);

  try {
    for (const [scenario, expectedResult] of [
      ["healthy", "RESULT=rollback-success"],
      ["target-fails", "RESULT=rollback-recovery-success"],
    ]) {
      const result = spawnSync(
        "bash",
        [
          "-c",
          fixtureScript,
          "release-rollback-fixture",
          path.join(ROOT, "deploy", "echo"),
          fs.realpathSync.native(fixtureRoot),
          scenario,
          process.execPath,
        ],
        { cwd: ROOT, encoding: "utf8" },
      );
      assert.equal(result.status, 0, `${scenario}: ${result.stderr}\n${result.stdout}`);
      assert.match(result.stdout, new RegExp(expectedResult));
      if (scenario === "target-fails") {
        assert.match(result.stderr, /rollback target failed; original production release was restored/);
        assert.match(result.stdout, /RECOVERY_HEALTH=passed/);
      }
    }
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("restart_service clears start-limit state before restarting and fails closed when reset fails", () => {
  const fixtureScript = String.raw`
set -Eeuo pipefail
source "$1" help >/dev/null
SCENARIO="$2"
SYSTEMCTL_LOG="$3"
log() { printf '[fixture] %s\n' "$*" >&2; }
sudo() {
  [[ "$1" == systemctl ]] || return 127
  printf '%s %s\n' "$2" "$3" >> "$SYSTEMCTL_LOG"
  [[ "$SCENARIO" != reset-fails || "$2" != reset-failed ]]
}

if [[ "$SCENARIO" == reset-fails ]]; then
  if restart_service fixture.service; then
    printf 'RESULT=unexpected-restart\n'
    exit 1
  fi
  printf 'RESULT=reset-failed-closed\n'
else
  restart_service fixture.service
  printf 'RESULT=restart-recovered\n'
fi
`;
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-restart-service-test-"));
  try {
    for (const [scenario, expectedResult, expectedLog] of [
      ["success", /RESULT=restart-recovered/, "reset-failed fixture.service\nrestart fixture.service\n"],
      ["reset-fails", /RESULT=reset-failed-closed/, "reset-failed fixture.service\n"],
    ]) {
      const logPath = path.join(fixtureRoot, `${scenario}.log`);
      const result = spawnSync(
        "bash",
        ["-c", fixtureScript, "restart-service-test", path.join(ROOT, "deploy", "echo"), scenario, logPath],
        { cwd: ROOT, encoding: "utf8" },
      );
      assert.equal(result.status, 0, `${scenario}: ${result.stderr}\n${result.stdout}`);
      assert.match(result.stdout, expectedResult);
      assert.equal(fs.readFileSync(logPath, "utf8"), expectedLog);
    }
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("production readiness diagnostics read the namespaced application journal and sanitize secrets", () => {
  const fixtureScript = String.raw`
set -Eeuo pipefail
source "$1" help >/dev/null
PRODUCTION_SERVICE=echo-archives.service
log() { printf '[fixture] %s\n' "$*" >&2; }
systemctl() { printf 'SYSTEMCTL=%s\n' "$*"; }
journalctl() { printf 'JOURNAL=%s token=fixture-secret\n' "$*"; }
readiness_diagnostics fixture "$PRODUCTION_SERVICE"
`;
  const result = spawnSync(
    "bash",
    ["-c", fixtureScript, "readiness-diagnostics-test", path.join(ROOT, "deploy", "echo")],
    { cwd: ROOT, encoding: "utf8" },
  );

  assert.equal(result.status, 0, result.stderr);
  const diagnostics = `${result.stdout}\n${result.stderr}`;
  assert.match(diagnostics, /JOURNAL=--namespace=echo-archives[\s\S]*-u[\s\S]*echo-archives\.service/);
  assert.match(diagnostics, /token=\[REDACTED\]/);
  assert.doesNotMatch(diagnostics, /fixture-secret/);
});

test("release promotion requires the staging-tested SHA, backs up before switching, and recovers failed health", () => {
  const fixtureScript = String.raw`
set -Eeuo pipefail
export DEPLOY_ROOT="$2/$3/deploy-root"
export PRODUCTION_BACKUP_DIR="$2/$3/backups"
export PRODUCTION_DATABASE_PATH="$2/$3/production.sqlite"
export TEST_NODE_BINARY="$4"
export PATH="$2/shims:$PATH"
source "$1" help >/dev/null
log() { printf '[fixture] %s\n' "$*"; }
run_release_node() { "$TEST_NODE_BINARY" "$@"; }
require_deployment_user() { :; }
require_common_commands() { :; }
acquire_deployment_lock() { :; }
cleanup_stale_temporary_artifacts() { :; }
validate_environment_file() { :; }
validate_environment_with_root() { :; }
assert_release_service() { :; }
prepare_runtime_permissions() { :; }
grant_active_runtime_write_paths() { :; }
record_production_history() { printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$STATE_DIR/production-history.log"; }

PREVIOUS_RELEASE=cccccccccccccccccccccccccccccccccccccccc
STAGING_RELEASE=dddddddddddddddddddddddddddddddddddddddd
SCENARIO="$3"
ensure_layout
SYSTEMCTL_LOG="$STATE_DIR/systemctl.log"
PRODUCTION_SERVICE=fixture-production.service
systemctl() {
  if [[ "$1" == show ]]; then
    printf '%s\n' \
      'User=echo-archives-staging' \
      'Group=echo-archives-staging' \
      'PrivateNetwork=yes' \
      'ProtectProc=invisible' \
      'RestrictAddressFamilies=AF_INET AF_INET6' \
      'InaccessiblePaths=-/srv/echo-archives/current -/srv/echo-archives/runtime/production -/srv/echo-archives/shared/env/production.env -/srv/echo-archives/shared/state -/var/lib/echo-archives -/var/backups/echo-archives'
    return 0
  fi
  return 0
}
getent() {
  if [[ "$1" == passwd && "$2" == echo-archives-staging ]]; then
    printf 'echo-archives-staging:x:990:990::/nonexistent:/usr/sbin/nologin\n'
    return 0
  fi
  command getent "$@"
}
id() {
  if [[ "$1" == -nG && "$2" == echo-archives-staging ]]; then
    printf 'echo-archives-staging\n'
    return 0
  fi
  command id "$@"
}
START_LIMIT_BLOCKED=false
SYSTEMCTL_RESTART_COUNT=0
printf 'database-must-not-change\n' > "$PRODUCTION_DATABASE_PATH"

prepare_runtime_tree() {
  local environment="$1"
  local release_id="$2"
  local target
  target="$(runtime_path "$environment" "$release_id")"
  if [[ -d "$target" ]]; then return 0; fi
  mkdir -p "$target/catalog-src" "$target/data" "$target/images" "$target/import-staging"
  ln -s "$(release_path "$release_id")/release.json" "$target/release.json"
  local previous
  previous="$(active_runtime_path "$environment" 2>/dev/null || true)"
  if [[ -n "$previous" && -f "$previous/import-staging/state.txt" ]]; then
    cp "$previous/import-staging/state.txt" "$target/import-staging/state.txt"
  fi
}

sudo() {
  [[ "$1" == systemctl ]] || return 127
  printf '%s %s\n' "$2" "$3" >> "$SYSTEMCTL_LOG"
  case "$2" in
    reset-failed) START_LIMIT_BLOCKED=false ;;
    restart)
      SYSTEMCTL_RESTART_COUNT=$((SYSTEMCTL_RESTART_COUNT + 1))
      if [[ "$START_LIMIT_BLOCKED" == true ]]; then return 1; fi
      if [[ "$SCENARIO" == target-fails && "$SYSTEMCTL_RESTART_COUNT" -eq 1 ]]; then
        START_LIMIT_BLOCKED=true
      fi
      ;;
    *) return 127 ;;
  esac
}

write_release() {
  local release_id="$1"
  local release_dir
  release_dir="$(release_path "$release_id")"
  mkdir -p "$release_dir/backend/node_modules" "$release_dir/catalog-src/shows" \
    "$release_dir/images/covers" "$release_dir/data/reviews" "$release_dir/docs/generated"
  printf '{"releaseId":"%s","commit":"%s"}\n' "$release_id" "$release_id" > "$release_dir/release.json"
  printf 'fixture-server\n' > "$release_dir/backend/server.js"
}

write_existing_runtime() {
  local environment="$1"
  local release_id="$2"
  local runtime_dir
  runtime_dir="$(runtime_path "$environment" "$release_id")"
  mkdir -p "$runtime_dir/catalog-src" "$runtime_dir/data" "$runtime_dir/images" "$runtime_dir/import-staging"
  : > "$runtime_dir/import-staging/publish.lock"
  ln -s "$(release_path "$release_id")/release.json" "$runtime_dir/release.json"
}

write_release "$PREVIOUS_RELEASE"
write_release "$STAGING_RELEASE"
write_existing_runtime production "$PREVIOUS_RELEASE"
write_existing_runtime staging "$STAGING_RELEASE"
ln -s "releases/$PREVIOUS_RELEASE" "$CURRENT_LINK"
ln -s "releases/$STAGING_RELEASE" "$STAGING_LINK"
ln -s "$PREVIOUS_RELEASE" "$PRODUCTION_SITE_LINK"
ln -s "$STAGING_RELEASE" "$STAGING_SITE_LINK"
printf 'production-mutable-state\n' > "$(runtime_path production "$PREVIOUS_RELEASE")/import-staging/state.txt"

backup_production_database() {
  [[ "$(link_release_id "$CURRENT_LINK")" == "$PREVIOUS_RELEASE" ]] || return 1
  [[ "$(runtime_link_release_id production)" == "$PREVIOUS_RELEASE" ]] || return 1
  mkdir -p "$PRODUCTION_BACKUP_DIR"
  printf 'verified-pre-promotion-backup\n' > "$PRODUCTION_BACKUP_DIR/pre-promotion.sqlite"
}

health_check() {
  local expected_commit="$4"
  local environment="$3"
  local link_path="$CURRENT_LINK"
  if [[ "$environment" == "staging" ]]; then link_path="$STAGING_LINK"; fi
  local release_id
  release_id="$(link_release_id "$link_path")"
  [[ "$(release_commit "$release_id")" == "$expected_commit" ]] || return 1
  [[ "$(runtime_link_release_id "$environment")" == "$release_id" ]] || return 1
  if [[ "$environment" == production && "$SCENARIO" == target-fails && "$expected_commit" == "$STAGING_RELEASE" ]]; then
    return 1
  fi
  printf 'HEALTH=%s\n' "$environment"
}

start_and_check_production() {
  local expected_commit="$1"
  [[ "$(link_release_id "$CURRENT_LINK")" == "$STAGING_RELEASE" ]] || return 1
  [[ "$(runtime_link_release_id production)" == "$STAGING_RELEASE" ]] || return 1
  [[ "$(release_commit "$STAGING_RELEASE")" == "$expected_commit" ]] || return 1
  restart_service "$PRODUCTION_SERVICE" || return 1
  health_check "production" "http://127.0.0.1:4010/api/health" production "$expected_commit"
}

if [[ "$SCENARIO" != "untested" ]]; then
  record_staging_test "$STAGING_RELEASE" "$STAGING_RELEASE"
fi
if [[ "$SCENARIO" == "untested" ]]; then
  if (promote_staging); then
    echo 'promotion unexpectedly accepted a staging release without smoke evidence' >&2
    exit 1
  fi
  expected_current="$PREVIOUS_RELEASE"
  result=promotion-rejected-untested
elif [[ "$SCENARIO" == "healthy" ]]; then
  promote_staging
  expected_current="$STAGING_RELEASE"
  expected_history="promote$(printf '\t')$PREVIOUS_RELEASE$(printf '\t')$STAGING_RELEASE"
  result=promotion-success
else
  if (promote_staging); then
    echo 'promotion unexpectedly succeeded despite failed production health' >&2
    exit 1
  fi
  expected_current="$PREVIOUS_RELEASE"
  expected_history="automatic-rollback$(printf '\t')$STAGING_RELEASE$(printf '\t')$PREVIOUS_RELEASE"
  result=promotion-recovery-success
fi

[[ "$(link_release_id "$CURRENT_LINK")" == "$expected_current" ]]
[[ "$(runtime_link_release_id production)" == "$expected_current" ]]
[[ "$(link_release_id "$STAGING_LINK")" == "$STAGING_RELEASE" ]]
[[ "$(cat "$PRODUCTION_DATABASE_PATH")" == 'database-must-not-change' ]]
if [[ "$SCENARIO" == "untested" ]]; then
  [[ ! -e "$STATE_DIR/production-history.log" ]]
  [[ ! -e "$PRODUCTION_BACKUP_DIR/pre-promotion.sqlite" ]]
else
  [[ "$(cat "$STATE_DIR/production-history.log")" == "$expected_history" ]]
  [[ "$(cat "$PRODUCTION_BACKUP_DIR/pre-promotion.sqlite")" == 'verified-pre-promotion-backup' ]]
  [[ "$(cat "$(runtime_path production "$STAGING_RELEASE")/import-staging/state.txt")" == 'production-mutable-state' ]]
  actual_systemctl_log="$(cat "$SYSTEMCTL_LOG")"
  if [[ "$SCENARIO" == healthy ]]; then
    printf -v expected_systemctl_log '%s\n%s' \
      "reset-failed $PRODUCTION_SERVICE" "restart $PRODUCTION_SERVICE"
  else
    printf -v expected_systemctl_log '%s\n%s\n%s\n%s' \
      "reset-failed $PRODUCTION_SERVICE" "restart $PRODUCTION_SERVICE" \
      "reset-failed $PRODUCTION_SERVICE" "restart $PRODUCTION_SERVICE"
  fi
  if [[ "$actual_systemctl_log" != "$expected_systemctl_log" ]]; then
    printf 'Unexpected systemctl sequence: %q\n' "$actual_systemctl_log" >&2
    exit 1
  fi
fi
printf 'RESULT=%s\n' "$result"
`;

  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-production-promotion-fixture-"));
  writeReleaseCommandShims(path.join(fixtureRoot, "shims"));

  try {
    for (const [scenario, expectedResult] of [
      ["untested", "RESULT=promotion-rejected-untested"],
      ["healthy", "RESULT=promotion-success"],
      ["target-fails", "RESULT=promotion-recovery-success"],
    ]) {
      const result = spawnSync(
        "bash",
        [
          "-c",
          fixtureScript,
          "release-promotion-fixture",
          path.join(ROOT, "deploy", "echo"),
          fs.realpathSync.native(fixtureRoot),
          scenario,
          process.execPath,
        ],
        { cwd: ROOT, encoding: "utf8" },
      );
      assert.equal(result.status, 0, `${scenario}: ${result.stderr}\n${result.stdout}`);
      assert.match(result.stdout, new RegExp(expectedResult));
      if (scenario === "untested") {
        assert.match(result.stderr, /has not passed the recorded smoke test/);
      } else if (scenario === "target-fails") {
        assert.match(result.stderr, /promotion failed; previous production release was restored/);
        assert.match(result.stdout, /HEALTH=production/);
      }
    }
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("staging route policy ignores loopback-only defaults and detects external default routes", () => {
  const { getDefaultRouteInterfaces } = require("../../deploy/staging-route-policy");
  const ipv4Header = "Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT\n";
  const ipv4Default = "00000000";
  const ipv6Prefix = "00000000000000000000000000000000 00";
  const ipv6Default = `${ipv6Prefix} ${"0".repeat(32)} 00 ${"0".repeat(32)} 00000001 00000000 00000000 00200200`;

  assert.deepEqual(getDefaultRouteInterfaces("/proc/self/net/route", `${ipv4Header}lo ${ipv4Default} 00000000 0001 0 0 0 00000000 0 0 0\n`), ["lo"]);
  assert.deepEqual(getDefaultRouteInterfaces("/proc/self/net/route", `${ipv4Header}eth0 ${ipv4Default} 00000000 0001 0 0 0 00000000 0 0 0\n`), ["eth0"]);
  assert.deepEqual(getDefaultRouteInterfaces("/proc/self/net/ipv6_route", `${ipv6Default} lo\n`), ["lo"]);
  assert.deepEqual(getDefaultRouteInterfaces("/proc/self/net/ipv6_route", `${ipv6Default} eth0\n`), ["eth0"]);
  assert.deepEqual(getDefaultRouteInterfaces("/proc/self/net/ipv6_route", `${"1".repeat(32)} 80 ${"0".repeat(32)} 00 ${"0".repeat(32)} 00000001 00000000 00000000 00200200 lo\n`), []);
});

test("staging database checker verifies its service-owned SQLite file without backup mode policy", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-staging-database-check-"));
  const databasePath = path.join(tempRoot, "community.sqlite");
  fs.writeFileSync(databasePath, "synthetic sqlite fixture", { mode: 0o640 });
  fs.chmodSync(databasePath, 0o640);

  const state = { options: null, closed: false, queryOnly: false };
  class FakeDatabase {
    constructor(filePath, options) {
      state.filePath = filePath;
      state.options = options;
    }

    pragma(statement) {
      if (statement === "query_only = ON") {
        state.queryOnly = true;
        return [];
      }
      if (statement === "integrity_check") return [{ integrity_check: "ok" }];
      if (statement === "foreign_key_check") return [];
      throw new Error(`Unexpected pragma: ${statement}`);
    }

    prepare(statement) {
      if (statement === "SELECT name FROM sqlite_master WHERE type = 'table'") {
        return { pluck: () => ({ all: () => ["catalog_discovery_sources", "catalog_import_candidates", "community_profiles", "podcasts"] }) };
      }
      const table = /FROM "([^"]+)"/.exec(statement)?.[1];
      return { pluck: () => ({ get: () => ({
        catalog_discovery_sources: 2,
        catalog_import_candidates: 3,
        community_profiles: 1,
        podcasts: 752,
      })[table] }) };
    }

    close() {
      state.closed = true;
    }
  }

  try {
    const result = checkStagingDatabase({ databasePath, Database: FakeDatabase });
    assert.deepEqual(result, {
      ok: true,
      bytes: Buffer.byteLength("synthetic sqlite fixture"),
      mode: "0640",
      ownerMatchesEffectiveIdentity: true,
      groupMatchesEffectivePrimaryGroup: true,
      worldAccess: false,
      readonly: true,
      integrity: "ok",
      foreignKeyViolations: 0,
      counts: {
        catalog_discovery_sources: 2,
        catalog_import_candidates: 3,
        community_profiles: 1,
        podcasts: 752,
      },
    });
    assert.deepEqual(state.options, { fileMustExist: true, readonly: true });
    assert.equal(state.queryOnly, true);
    assert.equal(state.closed, true);
    assert.equal(fs.statSync(databasePath).mode & 0o777, 0o640);

    fs.chmodSync(databasePath, 0o644);
    assert.throws(
      () => checkStagingDatabase({ databasePath, Database: FakeDatabase }),
      /must not grant world permissions/,
    );
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("staging resume verifier is read-only and the handoff does not confuse live DBs with backups", () => {
  const verifier = read("deploy/verify-ironclad-staging-resume.sh");
  assert.match(verifier, /EXPECTED_STAGING_SHA/);
  assert.match(verifier, /verify-staging-database\.js|check-staging-database\.js/);
  assert.match(verifier, /test -r "\$REPO_ROOT\/tools\/check-staging-database\.js"/);
  assert.doesNotMatch(verifier, /test -x "\$REPO_ROOT\/tools\/check-staging-database\.js"/);
  assert.match(verifier, /sudo -u echo-archives-staging .*check-staging-database\.js/);
  assert.match(verifier, /EXPECTED_PRODUCTION_SHA=092faa604982ffd229fe0686157c4d275818e303/);
  assert.match(verifier, /STAGING_ACTIVE_SINCE="\$\(date --date="\$STAGING_ACTIVE_AT" --iso-8601=seconds\)"/);
  assert.match(verifier, /journalctl -u "\$STAGING_SERVICE" --since "\$STAGING_ACTIVE_SINCE"/);
  assert.doesNotMatch(verifier, /systemctl (?:stop|start|restart) /);
  assert.doesNotMatch(verifier, /deploy\/echo staging/);
  assert.doesNotMatch(verifier, /chmod /);

  const handoff = read("docs/qa/operation-ironclad-iii/PRIVILEGED-OPERATOR-HANDOFF.md");
  const section = handoff.split("### Resume verification for the already-deployed staging release", 2)[1];
  assert.ok(section, "staging resume section is present");
  const match = section.match(/```bash\n([\s\S]*?)\n```/);
  assert.ok(match, "resume-only command block is present");
  assert.match(match[1], /EXPECTED_STAGING_SHA=24518785408f029ae4aa5790c29ba3394970ee1d/);
  assert.match(match[1], /verify-ironclad-staging-resume\.sh/);
  assert.doesNotMatch(match[1], /deploy\/echo staging|systemctl (?:stop|start|restart)/);
  assert.doesNotMatch(handoff, /--file \/var\/lib\/echo-archives-staging\/community\.sqlite/);
  assert.doesNotMatch(handoff, /chmod 0600 "\$STAGING_DB"/);
});

test("Ironclad restore handoff uses tools from the exact installed staging release", () => {
  const handoff = read("docs/qa/operation-ironclad-iii/PRIVILEGED-OPERATOR-HANDOFF.md");
  const section = handoff.split("## 4. Run both real restore drills", 2)[1];
  assert.ok(section, "restore-drill section is present");
  const match = section.match(/```bash\n([\s\S]*?)\n```/);
  assert.ok(match, "guarded restore-drill command block is present");
  const script = match[1];

  assert.match(script, /STAGING_SHA=24518785408f029ae4aa5790c29ba3394970ee1d/);
  assert.match(script, /RESTORE_RELEASE="\/srv\/echo-archives\/releases\/\$STAGING_SHA"/);
  assert.match(script, /readlink -f -- \/srv\/echo-archives\/staging/);
  assert.match(script, /test -r "\$RESTORE_RELEASE\/tools\/check-database-backup\.js"/);
  assert.doesNotMatch(script, /test -x "\$RESTORE_RELEASE\/tools\/check-database-backup\.js"/);
  assert.match(script, /\$RESTORE_RELEASE\/deploy\/verify-echo-archives-local-restore\.sh/);
  assert.match(script, /\$RESTORE_RELEASE\/deploy\/verify-echo-archives-offsite-restore\.sh/);
  assert.match(script, /\$REPO\/deploy\/inspect-echo-archives-offsite-snapshots\.sh/);
  assert.match(script, /systemctl is-active --quiet echo-archives-backup\.service/);
  assert.match(script, /systemctl is-active --quiet echo-archives-offsite-backup\.service/);
  assert.match(script, /usage <= 80 && available >= 10737418240/);
  assert.match(script, /MainPID --value.*PRODUCTION_PID/s);
  assert.match(script, /host_match=true/);
  assert.match(script, /database=true/);
  assert.match(script, /archive_stats=true/);
  assert.match(script, /effective-config-report\.js" production/);
  assert.match(script, /effective-config-report\.js" staging/);
  assert.match(script, /production\.privacy\?\.listenerIntakePersonalRetentionDays !== 180/);
  assert.match(script, /production_importer_copy_retention_policy_unavailable_or_disabled/);
  assert.match(script, /production_retention_cleanup_control_unavailable_on_active_release/);
  assert.match(script, /production_library_analytics_not_effectively_disabled/);
  assert.match(script, /staging_importer_copy_retention_policy_unavailable_on_legacy_unit/);
  assert.match(script, /staging_library_analytics_server_gate_unavailable/);
  assert.match(script, /effective_config_review=/);
  assert.doesNotMatch(script, /staging\.analytics\?\.libraryClientAnalyticsEnabled !== false/,
    "a staging release without the new Library gate is recorded as a policy gap and can still supply recovery evidence");
  assert.doesNotMatch(script, /staging\.privacy\?\.importerCopyRetentionPolicyAvailable !== true \|\|/,
    "an unavailable importer-retention control on the isolated legacy staging unit is reported as a gap");
  assert.match(script, /staging\.privacy\?\.importerCopyRetentionPolicyAvailable === true/);
  assert.match(script, /stagingIntegrations\.dataRetentionSchedulerEnabled !== false/);
  assert.match(script, /verify-ironclad-staging-transaction-recovery\.sh/);
  assert.doesNotMatch(script, /FIX_SHA=.*git -C/);
  assert.doesNotMatch(script, /\$REPO\/deploy\/verify-echo-archives-(?:local|offsite)-restore\.sh/);

  const noOffsite = script.indexOf("offsite_restore=not-run; no complete same-host Restic snapshot was verified");
  const transactionRecovery = script.indexOf("verify-ironclad-staging-transaction-recovery.sh");
  assert.ok(noOffsite >= 0 && transactionRecovery > noOffsite,
    "staging transaction recovery still runs if no complete Restic snapshot is available");
  assert.doesNotMatch(script.slice(noOffsite, transactionRecovery), /exit 1/);
  assert.match(script, /recovery_drills=partial local_restore=passed transaction_recovery=passed offsite_restore=/);

  const syntax = spawnSync("bash", ["-n"], { input: script, encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
});

test("Ironclad config gate records unsupported production policies without blocking recovery", () => {
  const handoff = read("docs/qa/operation-ironclad-iii/PRIVILEGED-OPERATOR-HANDOFF.md");
  const section = handoff.split("## 4. Run both real restore drills", 2)[1];
  const shell = section.match(/```bash\n([\s\S]*?)\n```/);
  assert.ok(shell, "guarded restore-drill command block is present");
  const gate = shell[1].match(/\/usr\/bin\/node - "\$PRODUCTION_CONFIG_REPORT" "\$STAGING_CONFIG_REPORT" "\$PRODUCTION_SHA" "\$STAGING_SHA" <<'NODE'\n([\s\S]*?)\nNODE/);
  assert.ok(gate, "effective config gate is present");

  const productionSha = "092faa604982ffd229fe0686157c4d275818e303";
  const stagingSha = "24518785408f029ae4aa5790c29ba3394970ee1d";
  const production = {
    service: "echo-archives.service",
    environment: "production",
    releaseCommit: productionSha,
    configurationValid: true,
    analytics: {
      ingestionHardeningEnabled: true,
      popularityEventEligibilityEnabled: false,
      rawEventRetentionDays: 400,
      libraryAnalyticsControlAvailable: false,
      libraryClientAnalyticsEnabled: true,
      libraryEventIngestionEnabled: null,
    },
    privacy: {
      importerCopyRetentionPolicyAvailable: false,
      importerCopyRetentionEnabled: null,
      importerCopyRetentionDaysAfterExplicitClosure: null,
      listenerIntakePersonalRetentionDays: 180,
    },
    community: { maintainerAuthenticationEnabled: true },
    integrations: { dataRetentionCleanupControlAvailable: false },
  };
  const staging = {
    service: "echo-archives-staging.service",
    environment: "staging",
    releaseCommit: stagingSha,
    configurationValid: true,
    analytics: {
      publicCollectionEnabled: false,
      popularityEventEligibilityEnabled: false,
      libraryAnalyticsControlAvailable: false,
      libraryClientAnalyticsEnabled: false,
      libraryEventIngestionEnabled: null,
    },
    privacy: { importerCopyRetentionPolicyAvailable: false, importerCopyRetentionEnabled: null },
    community: { turnstileEnabled: false },
    integrations: {
      archivistEnabled: false,
      discordWebhookConfigured: false,
      podcastIndexCredentialsConfigured: false,
      importWorkerEnabled: false,
      importDiscoveryEnabled: false,
      dataRetentionSchedulerEnabled: false,
    },
  };
  const result = spawnSync(process.execPath, [
    "-",
    JSON.stringify(production),
    JSON.stringify(staging),
    productionSha,
    stagingSha,
  ], { input: gate[1], encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const review = JSON.parse(result.stdout.trim().replace(/^effective_config_review=/, ""));
  assert.equal(review.result, "open_policy_gaps");
  assert.deepEqual(review.productionPolicyGaps, [
    "production_importer_copy_retention_policy_unavailable_or_disabled",
    "production_retention_cleanup_control_unavailable_on_active_release",
    "production_library_analytics_not_effectively_disabled",
  ]);
  assert.deepEqual(review.stagingPolicyGaps, [
    "staging_importer_copy_retention_policy_unavailable_on_legacy_unit",
    "staging_library_analytics_server_gate_unavailable",
  ]);

  const enabledStaging = {
    ...staging,
    privacy: { importerCopyRetentionPolicyAvailable: true, importerCopyRetentionEnabled: true },
  };
  const rejected = spawnSync(process.execPath, [
    "-",
    JSON.stringify(production),
    JSON.stringify(enabledStaging),
    productionSha,
    stagingSha,
  ], { input: gate[1], encoding: "utf8" });
  assert.equal(rejected.status, 1, "an explicitly enabled staging importer retention control remains a hard stop");
});

test("Ironclad staging Library-gate rehearsal stays on staging and verifies effective plus rendered policy", () => {
  const script = read("deploy/verify-ironclad-staging-library-gate.sh");
  assert.match(script, /EXPECTED_STAGING_SHA="20a2a42bb008dfb2e6bccc7a3bd2ee335d493eed"/);
  assert.match(script, /PREVIOUS_STAGING_SHA="24518785408f029ae4aa5790c29ba3394970ee1d"/);
  assert.match(script, /EXPECTED_PRODUCTION_SHA="092faa604982ffd229fe0686157c4d275818e303"/);
  assert.match(script, /RUN_STAGING_SMOKE=true .*\/deploy\/echo" staging /);
  assert.match(script, /\/deploy\/echo" staging-rollback /);
  assert.match(script, /\/deploy\/echo" verify-staging-isolation/);
  assert.match(script, /\/deploy\/echo" smoke --crawl/);
  assert.match(script, /effective-config-report\.js" staging/);
  assert.doesNotMatch(script, /report\.analytics\?\.ingestionHardeningEnabled !== true/,
    "staging acceptance is based on disabled analytics ingestion and isolation, not the production hardening mode");
  assert.match(script, /libraryAnalyticsControlAvailable !== true/);
  assert.match(script, /libraryClientAnalyticsEnabled !== false/);
  assert.match(script, /libraryEventIngestionEnabled !== false/);
  assert.match(script, /importerCopyRetentionDaysAfterExplicitClosure !== 90/);
  assert.match(script, /data-library-analytics-enabled/);
  assert.match(script, /verify-ironclad-staging-resume\.sh/);
  assert.match(script, /test:database-migrations/);
  assert.match(script, /database_growth_bytes/);
  assert.match(script, /NRestarts --value/);
  assert.match(script, /MemoryCurrent -p MemoryPeak/);
  assert.doesNotMatch(script, /\/deploy\/echo" (?:deploy|promote|rollback)(?:\s|\")/);
  assert.doesNotMatch(script, /systemctl (?:stop|start|restart) echo-archives\.service/);

  const handoff = read("docs/qa/operation-ironclad-iii/PRIVILEGED-OPERATOR-HANDOFF.md");
  const section = handoff.split("## 5. Install and verify the Library analytics gate on host staging", 2)[1];
  assert.ok(section, "staging privacy-gate section is present");
  const match = section.match(/```bash\n([\s\S]*?)\n```/);
  assert.ok(match, "staging privacy-gate command is present");
  assert.match(match[1], /verify-ironclad-staging-library-gate\.sh/);
  assert.match(match[1], /bash -n/);

  const syntax = spawnSync("bash", ["-n"], { input: script, encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
});

test("Ironclad transaction recovery drill SIGKILLs only a private staging DB copy", () => {
  const script = read("deploy/verify-ironclad-staging-transaction-recovery.sh");
  assert.equal(
    fs.statSync(path.join(ROOT, "deploy/verify-ironclad-staging-transaction-recovery.sh")).mode & 0o111,
    0o111,
  );
  assert.match(script, /EXPECTED_STAGING_SHA="24518785408f029ae4aa5790c29ba3394970ee1d"/);
  assert.match(script, /sudo -u echo-archives-staging[^\n]*node/);
  assert.match(script, /await source\.backup\(copyPath\)/);
  assert.match(script, /db\.exec\("BEGIN IMMEDIATE"\)/);
  assert.match(script, /writer\.kill\("SIGKILL"\)/);
  assert.match(script, /openDatabase\(copyPath/);
  assert.match(script, /integrity_check/);
  assert.match(script, /foreign_key_check/);
  assert.match(script, /idempotentReopens/);
  assert.match(script, /assert_host_unchanged/);
  assert.doesNotMatch(script, /\/var\/lib\/echo-archives\/community\.sqlite/);
  assert.doesNotMatch(script, /systemctl (?:stop|restart) /);
  assert.doesNotMatch(script, /rm -rf/);

  const syntax = spawnSync("bash", ["-n"], { input: script, encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
});

test("checked-in service and proxy retain production hardening", () => {
  const service = read("deploy/echo-archives.service");
  const stagingService = read("deploy/echo-archives-staging.service");
  for (const setting of [
    "User=echo-archives",
    "Group=echo-archives",
    "Environment=NODE_ENV=production",
    "Environment=DEPLOYMENT_ENV=production",
    "Environment=HOST=127.0.0.1",
    "Environment=DB_PATH=/var/lib/echo-archives/community.sqlite",
    "WorkingDirectory=/srv/echo-archives/current/backend",
    "EnvironmentFile=/srv/echo-archives/shared/env/production.env",
    "Environment=STATIC_ROOT=/srv/echo-archives/runtime/production/current",
    "Environment=IMPORT_STAGING_ROOT=/srv/echo-archives/runtime/production/current/import-staging",
    "ExecStartPre=/usr/bin/node /srv/echo-archives/current/backend/scripts/check-config.js",
    "ExecStart=/usr/bin/node /srv/echo-archives/current/backend/server.js",
    "Restart=on-failure",
    "TimeoutStopSec=15",
    "UMask=0027",
    "NoNewPrivileges=true",
    "PrivateTmp=true",
    "PrivateDevices=true",
    "ProtectHome=read-only",
    "ProtectSystem=strict",
    "ProtectClock=true",
    "ProtectControlGroups=true",
    "ProtectHostname=true",
    "ProtectKernelLogs=true",
    "ProtectKernelModules=true",
    "ProtectKernelTunables=true",
    "CapabilityBoundingSet=",
    "LockPersonality=true",
    "ProtectProc=invisible",
    "ProcSubset=pid",
    "RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6",
    "RestrictNamespaces=true",
    "RestrictRealtime=true",
    "RestrictSUIDSGID=true",
    "SystemCallArchitectures=native",
    "StateDirectory=echo-archives",
    "StateDirectoryMode=0750",
    "ReadOnlyPaths=/srv/echo-archives/releases",
    "ReadWritePaths=/var/lib/echo-archives",
    "ReadWritePaths=/srv/echo-archives/runtime/production/current/data",
    "LogNamespace=echo-archives",
  ]) {
    assert.match(service, new RegExp(setting.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  for (const path of [
    "import-staging",
    "catalog-src/shows",
    "catalog-src/collections",
    "catalog-src/reviews",
    "images/covers",
    "images/generated/covers",
    "data",
    "data/reviews",
    "docs/generated",
  ]) {
    assert.match(service, new RegExp(`^ReadWritePaths=/srv/echo-archives/runtime/production/current/${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));
  }
  assert.match(stagingService, /^ReadWritePaths=\/srv\/echo-archives\/runtime\/staging\/current\/catalog-src\/shows$/m);
  assert.match(stagingService, /^ReadWritePaths=\/srv\/echo-archives\/runtime\/staging\/current\/catalog-src\/collections$/m);
  assert.match(stagingService, /^ReadWritePaths=\/srv\/echo-archives\/runtime\/staging\/current\/catalog-src\/reviews$/m);
  assert.match(stagingService, /^ProtectProc=invisible$/m);
  assert.match(stagingService, /^MemoryAccounting=true$/m);
  assert.match(stagingService, /^TasksAccounting=true$/m);
  assert.match(stagingService, /^InaccessiblePaths=-\/srv\/echo-archives\/current -\/srv\/echo-archives\/runtime\/production -\/srv\/echo-archives\/shared\/env\/production\.env -\/srv\/echo-archives\/shared\/state -\/var\/lib\/echo-archives -\/var\/backups\/echo-archives$/m);
  assert.doesNotMatch(stagingService, /^ReadWritePaths=.*(?:\/var\/lib\/echo-archives(?:\/|$)|\/var\/backups\/echo-archives|\/runtime\/production|\/env\/production\.env)/m);
  const releaseCommon = read("deploy/release-common.sh");
  const runtimeMutablePaths = read("deploy/runtime-mutable-paths.sh");
  for (const path of ["catalog-src/shows", "catalog-src/collections", "catalog-src/reviews"]) {
    assert.ok(runtimeMutablePaths.split("\n").includes(`  ${path}`), `${path} is carried forward across runtime releases`);
  }
  const preservationScript = read("deploy/preserve-runtime-mutable-state.sh");
  assert.match(releaseCommon, /sudo \/usr\/bin\/bash "\$\{DEPLOY_SCRIPT_ROOT\}\/preserve-runtime-mutable-state\.sh"/);
  assert.match(preservationScript, /\/usr\/bin\/cp -a -- "\$\{source_path\}" "\$\{target_path\}"/);
  assert.match(releaseCommon, /-type d -user "\$\{runtime_user\}" -prune/);
  assert.match(releaseCommon, /setfacl -m "u:\$\{service_user\}:rwx" "\$\{directory_path\}"/);
  assert.match(releaseCommon, /JoinsNamespaceOf=\$\{STAGING_SERVICE\}/);
  assert.match(releaseCommon, /--property=ReadWritePaths=\/var\/lib\/echo-archives-staging/);
  assert.match(releaseCommon, /ProtectProc=invisible/);
  assert.match(releaseCommon, /RestrictAddressFamilies=AF_INET\\ AF_INET6/);
  const stageInstaller = read("deploy/install-staging-isolation.sh");
  assert.match(stageInstaller, /STAGING_USER=echo-archives-staging/);
  assert.match(stageInstaller, /deploy\/env\/staging\.env\.example/);
  assert.match(stageInstaller, /crypto\.randomBytes\(32\)\.toString\("hex"\)/);
  assertOrdered(stageInstaller, [
    'flock -n 9 || fail "another Echo release operation is already running"',
    'systemctl stop "${STAGING_SERVICE}"',
    "tools/backup-database.js",
    'mv --no-copy -T -- "${STAGING_STATE}" "${STAGING_STATE_ARCHIVE}"',
    'install -d -o "${STAGING_USER}" -g "${STAGING_GROUP}" -m 0750 "${STAGING_STATE}"',
    'mv --no-copy -T -- "${STAGING_RUNTIME}" "${STAGING_RUNTIME_ARCHIVE}"',
    'install -d -o "${STAGING_RUNTIME_OWNER}" -g "${STAGING_RUNTIME_GROUP}" -m 0750 "${STAGING_RUNTIME}"',
    'chown -R "${STAGING_USER}:${STAGING_GROUP}" "${STAGING_STATE}"',
    'install -o "${STAGING_DEPLOY_OWNER}" -g "${STAGING_DEPLOY_GROUP}" -m 0600 \\\n  "${STAGING_ENV_CANDIDATE}" "${STAGING_ENV_FILE}"',
    'runuser -u "${STAGING_DEPLOY_OWNER}" -- /usr/bin/test -r "${STAGING_ENV_FILE}"',
  ]);
  assert.match(stageInstaller, /--fresh-staging-state/);
  assert.match(stageInstaller, /SQLite sidecars exist without the database/);
  assert.match(stageInstaller, /staging runtime and protected installer backup are on different filesystems/);
  assert.match(stageInstaller, /staging state and protected installer backup are on different filesystems/);
  assert.match(stageInstaller, /staging runtime and protected installer backup are on different mounts/);
  assert.match(stageInstaller, /staging state and protected installer backup are on different mounts/);
  assert.match(stageInstaller, /deployment and runtime ownership must match before a fresh staging runtime can be installed/);
  assert.match(stageInstaller, /trap 'handle_installer_exit "\$\?"' EXIT/);
  assert.match(stageInstaller, /local runtime_rollback_ok=true/);
  assert.match(stageInstaller, /local state_rollback_ok=true/);
  assert.match(stageInstaller, /if \[\[ "\$\{runtime_rollback_ok\}" == true \]\]; then/);
  assert.match(stageInstaller, /if \[\[ "\$\{state_rollback_ok\}" == true \]\]; then/);
  assert.match(stageInstaller, /mv --no-copy -T -- "\$\{STAGING_RUNTIME\}" "\$\{FRESH_RUNTIME_INCOMPLETE\}"/);
  assert.match(stageInstaller, /mv --no-copy -T -- "\$\{STAGING_RUNTIME_ARCHIVE\}" "\$\{STAGING_RUNTIME\}"/);
  assert.match(stageInstaller, /mv --no-copy -T -- "\$\{STAGING_STATE\}" "\$\{FRESH_STATE_INCOMPLETE\}"/);
  assert.match(stageInstaller, /mv --no-copy -T -- "\$\{STAGING_STATE_ARCHIVE\}" "\$\{STAGING_STATE\}"/);
  assert.match(stageInstaller, /Staging installation failed; prior staging state, runtime, environment, and unit were restored/);
  assert.match(stageInstaller, /automatic staging rollback was incomplete/);
  assert.match(stageInstaller, /Staging will initialize a fresh community database and runtime from the selected release/);
  assert.match(stageInstaller, /id -Gn "\$\{STAGING_USER\}"\)" == "\$\{STAGING_GROUP\}"/);
  assert.match(stageInstaller, /passwd -S "\$\{STAGING_USER\}"/);
  assert.doesNotMatch(stageInstaller, /mv -- "\$\{source_file\}"/);
  assert.match(stageInstaller, /systemctl stop "\$\{STAGING_SERVICE\}"/);
  assert.match(stageInstaller, /systemd-analyze verify/);
  assert.doesNotMatch(stageInstaller, /systemctl (?:start|restart|stop|reload|enable) "\$\{PRODUCTION_SERVICE\}"/);
  assert.match(read("deploy/echo"), /verify-staging-isolation/);
  const isolationProbe = read("deploy/verify-staging-isolation.js");
  assert.match(isolationProbe, /production-loopback-blocked/);
  assert.match(isolationProbe, /network-namespace-only-loopback/);
  assert.match(isolationProbe, /default-route-confined-to-loopback/);
  assert.match(isolationProbe, /getDefaultRouteInterfaces/);
  assert.match(isolationProbe, /\/proc\/self\/net\/route/);
  assert.match(isolationProbe, /crypto\.randomUUID\(\)/);
  assert.match(isolationProbe, /stage-effective-environment-verified/);
  assert.match(isolationProbe, /\/var\/lib\/echo-archives-staging\/community\.sqlite/);
  assert.match(isolationProbe, /staging retains a disabled credential or integration/);
  assert.doesNotMatch(service, /\/home\/charlie\/The-Echo-Archives/);
  assert.doesNotMatch(service, /^EnvironmentFile=-/m);
  assert.doesNotMatch(service, /^Environment=COMMUNITY_RATING_WRITES_ENABLED=/m);

  const journalConfig = read("deploy/echo-archives-journald.conf");
  assert.match(journalConfig, /^Storage=persistent$/m);
  assert.match(journalConfig, /^Compress=yes$/m);
  assert.match(journalConfig, /^SystemMaxUse=256M$/m);
  assert.match(journalConfig, /^SystemKeepFree=1G$/m);
  assert.match(journalConfig, /^MaxFileSec=1day$/m);
  assert.match(journalConfig, /^MaxRetentionSec=14day$/m);

  const caddy = read("deploy/Caddyfile.echo");
  const caddyGlobal = read("deploy/Caddyfile.global.echo");
  const cloudflareRanges = [
    "173.245.48.0/20",
    "103.21.244.0/22",
    "103.22.200.0/22",
    "103.31.4.0/22",
    "141.101.64.0/18",
    "108.162.192.0/18",
    "190.93.240.0/20",
    "188.114.96.0/20",
    "197.234.240.0/22",
    "198.41.128.0/17",
    "162.158.0.0/15",
    "104.16.0.0/13",
    "104.24.0.0/14",
    "172.64.0.0/13",
    "131.0.72.0/22",
    "2400:cb00::/32",
    "2606:4700::/32",
    "2803:f800::/32",
    "2405:b500::/32",
    "2405:8100::/32",
    "2a06:98c0::/29",
    "2c0f:f248::/32",
  ];
  assert.match(caddy, /^echoarchives\.net \{$/m);
  assert.match(caddy, /^www\.echoarchives\.net \{$/m);
  assert.match(caddy, /^echo\.continental-hub\.com \{$/m);
  assert.match(caddy, /redir https:\/\/echoarchives\.net\{uri\} permanent/);
  assert.match(caddy, /encode zstd gzip/);
  assert.match(caddy, /-Server/);
  assert.match(caddy, /Strict-Transport-Security "max-age=31536000; includeSubDomains"/);
  assert.match(caddy, /reverse_proxy 127\.0\.0\.1:3010/);
  assert.match(caddy, /not remote_ip/);
  assert.match(caddy, /abort @not_cloudflare/);
  assert.match(caddy, /header_up X-Forwarded-For \{http\.request\.header\.CF-Connecting-IP\}/);
  assert.match(caddyGlobal, /trusted_proxies_strict/);
  assert.match(caddyGlobal, /client_ip_headers CF-Connecting-IP/);
  assert.match(caddyGlobal, /strict_sni_host on/);
  for (const range of cloudflareRanges) {
    assert.match(caddy, new RegExp(range.replace(/[.:/]/g, "\\$&")));
    assert.match(caddyGlobal, new RegExp(range.replace(/[.:/]/g, "\\$&")));
  }
  const legacyBlock = caddy.slice(caddy.indexOf("echo.continental-hub.com"));
  assert.doesNotMatch(legacyBlock, /not remote_ip|abort @not_cloudflare/);
  assert.doesNotMatch(caddy, /Cache-Control/, "Express should own status-aware cache policy.");
  assert.match(service, /Environment=SITE_URL=https:\/\/echoarchives\.net/);

  const backupService = read("deploy/echo-archives-backup.service");
  const backupTimer = read("deploy/echo-archives-backup.timer");
  assert.match(backupService, /ExecStart=\/usr\/bin\/node .*tools\/backup-database\.js/);
  assert.match(backupService, /User=echo-archives/);
  assert.match(backupService, /--source \/var\/lib\/echo-archives\/community\.sqlite/);
  assert.match(backupService, /BACKUP_DIR=\/var\/backups\/echo-archives/);
  assert.match(backupService, /UMask=0077/);
  assert.match(backupTimer, /Persistent=true/);
  assert.match(backupTimer, /Unit=echo-archives-backup\.service/);

  const localMonitorService = read("deploy/echo-archives-local-monitor.service");
  const offsiteService = read("deploy/echo-archives-offsite-backup.service");
  const discoveryService = read("deploy/echo-archives-discovery.service");
  const offsiteScript = read("deploy/echo-archives-offsite-backup.sh");
  const offsiteTimer = read("deploy/echo-archives-offsite-backup.timer");
  assert.match(localMonitorService, /User=echo-archives/);
  assert.match(localMonitorService, /WorkingDirectory=\/usr\/local\/lib\/echo-archives/);
  assert.match(localMonitorService, /APP_RELEASE_ROOT=\/srv\/echo-archives\/current/);
  assert.match(
    localMonitorService,
    /ExecStart=\/bin\/bash \/usr\/local\/lib\/echo-archives\/check-echo-archives-production\.sh/,
  );
  assert.doesNotMatch(localMonitorService, /ExecStart=.*\/srv\/echo-archives\/current/);
  assert.doesNotMatch(localMonitorService, /ExecStart=.*\/home\/charlie/);
  assert.match(localMonitorService, /NoNewPrivileges=true/);
  assert.match(offsiteService, /After=network-online\.target tailscaled\.service echo-archives-backup\.service/);
  assert.match(offsiteService, /WorkingDirectory=\/usr\/local\/lib\/echo-archives/);
  assert.match(offsiteService, /APP_RELEASE_ROOT=\/srv\/echo-archives\/current/);
  assert.match(offsiteService, /ProtectSystem=strict/);
  assert.match(offsiteService, /ProtectHome=read-only/);
  assert.match(
    offsiteService,
    /^ReadWritePaths=\/var\/backups\/echo-archives$/m,
  );
  assert.doesNotMatch(
    offsiteService,
    /^ReadWritePaths=\/home\/charlie(?:\/The-Echo-Archives)?$/m,
  );
  assert.match(offsiteService, /EnvironmentFile=\/etc\/echo-archives\/pi-restic\.env/);
  assert.match(offsiteService, /Environment=MAX_LOCAL_BACKUP_AGE_HOURS=6/);
  assert.match(
    offsiteService,
    /ExecStart=\/bin\/bash \/usr\/local\/lib\/echo-archives\/echo-archives-offsite-backup\.sh/,
  );
  assert.doesNotMatch(offsiteService, /ExecStart=.*\/srv\/echo-archives\/current/);
  assert.doesNotMatch(offsiteService, /ExecStart=.*\/home\/charlie/);
  assert.match(offsiteService, /ExecStartPre=\/usr\/bin\/tailscale ping/);
  assert.match(offsiteService, /ExecStartPre=\/usr\/bin\/ssh .* echo-backup-pi/);
  for (const deploymentFile of [
    service,
    stagingService,
    backupService,
    discoveryService,
    localMonitorService,
    offsiteService,
    offsiteScript,
  ]) {
    assert.doesNotMatch(deploymentFile, /\/home\/charlie\/The-Echo-Archives/);
  }
  assert.match(offsiteTimer, /OnCalendar=\*-\*-\* 04:00:00/);
  assert.match(offsiteTimer, /Unit=echo-archives-offsite-backup\.service/);

  const rootPackage = JSON.parse(read("package.json"));
  assert.match(rootPackage.scripts.verify, /npm run test:tools/);
  assert.equal(rootPackage.scripts["check:backup"], "node tools/check-database-backup.js");
  assert.equal(rootPackage.engines.node, ">=22.14.0");

  const backendPackage = JSON.parse(read("backend/package.json"));
  assert.equal(backendPackage.engines.node, ">=22.14.0");

  const releaseScript = read("deploy/echo");
  assert.match(releaseScript, /process\.versions\.napi/);
  assert.match(releaseScript, /napi >= 10/);
  assert.match(releaseScript, /Node\.js 22\.14\+ with Node-API 10 or newer is required/);

  const verifyWorkflow = read(".github/workflows/verify.yml");
  assert.match(verifyWorkflow, /node-version: "22\.23\.1"/);
  assert.doesNotMatch(verifyWorkflow, /node-version: "20"/);
});

test("effective configuration summary preserves retention distinctions and redacts secrets", () => {
  const report = summarizeEffectiveConfig({
    DEPLOYMENT_ENV: "production",
    PUBLIC_ANALYTICS_ENABLED: true,
    LIBRARY_ANALYTICS_ENABLED: false,
    ANALYTICS_INGEST_HARDENING_ENABLED: true,
    POPULARITY_EVENT_ELIGIBILITY_ENABLED: false,
    ANALYTICS_RETENTION_DAYS: 400,
    ANALYTICS_HMAC_SECRET: "analytics-secret-sentinel",
    IMPORT_SUBMISSION_COPY_RETENTION_ENABLED: true,
    SUBMISSION_PERSONAL_DATA_RETENTION_DAYS: 180,
    SUBMISSION_NETWORK_DATA_RETENTION_DAYS: 30,
    ACCESS_LOG_ENABLED: false,
    ACCESS_LOG_HMAC_SECRET: "access-secret-sentinel",
    COMMUNITY_RATING_WRITES_ENABLED: true,
    COMMUNITY_TURNSTILE_ENABLED: true,
    COMMUNITY_TURNSTILE_SITE_KEY: "turnstile-site-sentinel",
    COMMUNITY_TURNSTILE_SECRET_KEY: "turnstile-secret-sentinel",
    MAINTAINER_REVIEW_PASSPHRASE: "maintainer-passphrase-sentinel",
    MAINTAINER_REVIEW_COOKIE_SECRET: "maintainer-cookie-sentinel",
    ARCHIVIST_ENABLED: false,
    ECHO_DISCORD_WEBHOOK_URL: "discord-webhook-sentinel",
    PODCAST_INDEX_API_KEY: "podcast-key-sentinel",
    PODCAST_INDEX_API_SECRET: "podcast-secret-sentinel",
    IMPORT_AUTO_WORKER: true,
    IMPORT_AUTO_DISCOVERY: false,
    DATA_RETENTION_CLEANUP_ENABLED: true,
  });
  const serialized = JSON.stringify(report);
  for (const secret of [
    "analytics-secret-sentinel",
    "access-secret-sentinel",
    "turnstile-site-sentinel",
    "turnstile-secret-sentinel",
    "maintainer-passphrase-sentinel",
    "maintainer-cookie-sentinel",
    "discord-webhook-sentinel",
    "podcast-key-sentinel",
    "podcast-secret-sentinel",
  ]) {
    assert.equal(serialized.includes(secret), false);
  }
  assert.equal(report.privacy.importerCopyRetentionPolicyAvailable, true);
  assert.equal(report.privacy.importerCopyRetentionEnabled, true);
  assert.equal(report.privacy.importerCopyRetentionDaysAfterExplicitClosure, 90);
  assert.equal(report.integrations.dataRetentionCleanupControlAvailable, true);
  assert.equal(report.integrations.dataRetentionSchedulerEnabled, true);
  assert.equal(report.privacy.listenerIntakePersonalRetentionDays, 180);

  const legacyReport = summarizeEffectiveConfig({
    DEPLOYMENT_ENV: "production",
    PUBLIC_ANALYTICS_ENABLED: true,
  });
  assert.equal(legacyReport.analytics.libraryAnalyticsControlAvailable, false);
  assert.equal(legacyReport.analytics.libraryClientAnalyticsEnabled, true);
  assert.equal(legacyReport.analytics.libraryEventIngestionEnabled, null);
  assert.equal(legacyReport.privacy.importerCopyRetentionPolicyAvailable, false);
  assert.equal(legacyReport.privacy.importerCopyRetentionEnabled, null);
  assert.equal(legacyReport.privacy.importerCopyRetentionDaysAfterExplicitClosure, null);
  assert.equal(legacyReport.integrations.dataRetentionCleanupControlAvailable, false);
  assert.equal(legacyReport.integrations.dataRetentionSchedulerEnabled, null);
  assert.equal(report.analytics.popularityEventEligibilityEnabled, false);
  const reportScript = read("deploy/effective-config-report.js");
  assert.match(reportScript, /fs\.realpathSync\("\/proc\/" \+ pid \+ "\/cwd"\)/);
  assert.match(reportScript, /path\.dirname\(releaseRoot\) !== "\/srv\/echo-archives\/releases"/);
  assert.match(reportScript, /require\(path\.join\(releaseRoot, "backend\/lib\/config\.js"\)\)/);
});

test("runtime preservation keeps private modes and source ownership metadata without losing mutable data", () => {
  const fixture = createRuntimePreservationFixture();
  const helper = path.join(ROOT, "deploy", "preserve-runtime-mutable-state.sh");
  let aclExpected = false;

  try {
    if (process.getuid?.() === 0) {
      const account = spawnSync("getent", ["passwd", "echo-archives"], { encoding: "utf8" });
      if (account.status === 0) {
        const [, , uidText, gidText] = account.stdout.trim().split(":");
        const serviceUid = Number(uidText);
        const serviceGid = Number(gidText);
        for (const relativePath of [
          "import-staging/echo-publisher",
          "import-staging/echo-publisher/private-state.json",
          "import-staging/artwork-repair-backups",
          "import-staging/artwork-repair-backups/backup.bin",
          "catalog-src/shows/fixture-show.json",
          "data/shows.json",
        ]) {
          fs.chownSync(path.join(fixture.sourceRoot, relativePath), serviceUid, serviceGid);
        }
      }
    }
    const aclSourcePath = path.join(fixture.sourceRoot, "catalog-src/shows/fixture-show.json");
    const aclSet = spawnSync("setfacl", ["-m", "u:65534:r--", aclSourcePath], { encoding: "utf8" });
    aclExpected = aclSet.status === 0;
    const result = spawnSync(
      "bash",
      [helper, fixture.runtimeRoot, "production", fixture.sourceRoot, fixture.targetRoot],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
    assert.equal(fs.existsSync(path.join(fixture.targetRoot, "import-staging/stale.txt")), false);
    const copiedSourceShow = JSON.parse(fs.readFileSync(path.join(fixture.targetRoot, "catalog-src/shows/fixture-show.json"), "utf8"));
    const copiedRuntimeShow = JSON.parse(fs.readFileSync(path.join(fixture.targetRoot, "data/shows.json"), "utf8"))[0];
    assert.equal(copiedRuntimeShow.title, copiedSourceShow.title);

    for (const [relativePath, expectedContents] of fixture.files) {
      const sourcePath = path.join(fixture.sourceRoot, relativePath);
      const targetPath = path.join(fixture.targetRoot, relativePath);
      assert.equal(fs.readFileSync(targetPath, "utf8"), expectedContents);
      const sourceStat = fs.statSync(sourcePath);
      const targetStat = fs.statSync(targetPath);
      assert.equal(targetStat.uid, sourceStat.uid, relativePath);
      assert.equal(targetStat.gid, sourceStat.gid, relativePath);
      assert.equal(targetStat.mode & 0o777, sourceStat.mode & 0o777, relativePath);
    }
    if (aclExpected) {
      const targetAcl = spawnSync("getfacl", ["-n", "-c", path.join(fixture.targetRoot, "catalog-src/shows/fixture-show.json")], { encoding: "utf8" });
      assert.equal(targetAcl.status, 0, targetAcl.stderr);
      assert.match(targetAcl.stdout, /user:65534:r--/);
    }

    for (const relativePath of ["import-staging/echo-publisher", "import-staging/artwork-repair-backups"]) {
      assert.equal(fs.statSync(path.join(fixture.targetRoot, relativePath)).mode & 0o777, 0o700);
    }
    const runtimePermissions = read("deploy/release-common.sh");
    assert.match(runtimePermissions, /-type d -user "\$\{runtime_user\}" -prune/);
    assert.match(runtimePermissions, /unsupported owner/);
  } finally {
    fs.rmSync(fixture.fixtureRoot, { recursive: true, force: true });
  }
});

test("production runtime preservation retains the eight production-only shows and their public relationships and artwork", () => {
  const fixture = createRuntimePreservationFixture();
  const helper = path.join(ROOT, "deploy", "preserve-runtime-mutable-state.sh");
  const productionOnlyShows = [
    ["dont-stop-me-now-an-audiobook-podcast", "Don't Stop Me Now - An Audiobook Podcast", "roo-bannister", "roo-bannister", ["Roo Bannister"], "images/covers/dont-stop-me-now-an-audiobook-podcast.jpg"],
    ["mina-an-audiobook-podcast-by-roo-bannister", "Mina - An Audiobook Podcast by Roo Bannister", "roo-bannister", "roo-bannister", ["Roo Bannister"], "images/covers/mina-an-audiobook-podcast-by-roo-bannister.jpg"],
    ["dyme-an-appalachian-horror-audio-drama", "Dyme: An Appalachian Horror Audio Drama", "devin-j-bates", "devin-j-bates", ["Devin J. Bates"], "images/covers/dyme-an-appalachian-horror-audio-drama.png"],
    ["richian-presents-dracula", "Richian Presents: Dracula", "richian-studios", "richian", ["Richian Studios"], "images/covers/richian-presents-dracula.jpg"],
    ["the-great-work-and-other-administrative-matters", "The Great Work and Other Administrative Matters", "a-a-t-studios", "a-a-t-studios", ["A.A.T. Studios", "Alexander Zheludev"], "images/covers/the-great-work-and-other-administrative-matters.jpg"],
    ["welcome-to-the-brass-eagle", "Welcome to the Brass Eagle", "connor-bushoven", "connor-bushoven", ["Connor Bushoven"], "images/covers/welcome-to-the-brass-eagle.jpg"],
    ["the-chronicles-of-oz", "The Chronicles of Oz", "crossover-adventure-productions", "the-chronicles-of-oz", ["Crossover Adventure Productions", "Aron Toman"], "images/covers/the-chronicles-of-oz.jpg"],
    ["parsons-nose-radio-theater", "Parson’s Nose Radio Theater", "lance-davis", "lance-davis", ["Lance Davis"], "images/covers/parsons-nose-radio-theater.jpg"],
  ];

  try {
    const runtimeShows = productionOnlyShows.map(([id, title, creatorId, networkId, creators, cover]) => ({
      id,
      title,
      status: "published",
      reviewStatus: "indexed-only",
      creatorId,
      networkId,
      creators,
      cover,
      coverAlt: `${title} cover art`,
      availability: { status: "available" },
      coverVariants: [{ src: `/images/generated/covers/${id}-fixture-320.webp`, width: 320 }],
    }));
    const sourceFiles = [
      ["catalog-src/shows/_order.json", `${JSON.stringify(productionOnlyShows.map(([id]) => id))}\n`],
      ["data/shows.json", `${JSON.stringify(runtimeShows)}\n`],
      ["catalog-src/collections/_order.json", `${JSON.stringify(["production-recovery-fixture"])}\n`],
      ["catalog-src/collections/production-recovery-fixture.json", `${JSON.stringify({
        id: "production-recovery-fixture",
        title: "Synthetic production recovery fixture",
        showIds: productionOnlyShows.map(([id]) => id),
      })}\n`],
      ["data/collections.json", `${JSON.stringify([{
        id: "production-recovery-fixture",
        title: "Synthetic production recovery fixture",
        showIds: productionOnlyShows.map(([id]) => id),
      }])}\n`],
    ];
    for (const record of runtimeShows) {
      sourceFiles.push([`catalog-src/shows/${record.id}.json`, `${JSON.stringify(record)}\n`]);
      sourceFiles.push([record.cover, `cover for ${record.id}\n`]);
      sourceFiles.push([`images/generated/covers/${record.id}-fixture-320.webp`, `generated cover for ${record.id}\n`]);
    }
    for (const [relativePath, contents] of sourceFiles) {
      const sourcePath = path.join(fixture.sourceRoot, relativePath);
      fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
      fs.writeFileSync(sourcePath, contents, { mode: 0o640 });
      const targetPath = path.join(fixture.targetRoot, relativePath);
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, `candidate content for ${relativePath}\n`, { mode: 0o640 });
    }

    const result = spawnSync(
      "bash",
      [helper, fixture.runtimeRoot, "production", fixture.sourceRoot, fixture.targetRoot],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(result.status, 0, `${result.stderr}\n${result.stdout}`);
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(fixture.targetRoot, "data/shows.json"), "utf8")).map((show) => show.id),
      productionOnlyShows.map(([id]) => id),
    );
    for (const [relativePath, contents] of sourceFiles) {
      assert.equal(fs.readFileSync(path.join(fixture.targetRoot, relativePath), "utf8"), contents, relativePath);
    }
    assert.equal(fs.existsSync(path.join(fixture.targetRoot, "catalog-src/shows/candidate-show.json")), false);
    for (const show of JSON.parse(fs.readFileSync(path.join(fixture.targetRoot, "data/shows.json"), "utf8"))) {
      assert.equal(show.status, "published");
      assert.equal(show.reviewStatus, "indexed-only");
      assert.ok(show.creatorId && show.networkId && show.creators.length);
      assert.ok(fs.statSync(path.join(fixture.targetRoot, show.cover)).size > 0);
      assert.ok(fs.statSync(path.join(fixture.targetRoot, show.coverVariants[0].src)).size > 0);
    }
    const preservedCollections = JSON.parse(fs.readFileSync(path.join(fixture.targetRoot, "data/collections.json"), "utf8"));
    assert.deepEqual(preservedCollections[0].showIds, productionOnlyShows.map(([id]) => id));
    const preservedCollectionSource = JSON.parse(fs.readFileSync(
      path.join(fixture.targetRoot, "catalog-src/collections/production-recovery-fixture.json"),
      "utf8",
    ));
    assert.deepEqual(preservedCollectionSource.showIds, productionOnlyShows.map(([id]) => id));
  } finally {
    fs.rmSync(fixture.fixtureRoot, { recursive: true, force: true });
  }
});

test("runtime pruning preserves mutable files that are not duplicated by the active overlay", () => {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-runtime-prune-equivalence-"));
  const activeRoot = path.join(fixtureRoot, "active");
  const candidateRoot = path.join(fixtureRoot, "candidate");
  const relativePath = "catalog-src/shows/fixture-show.json";
  const activeFile = path.join(activeRoot, relativePath);
  const candidateFile = path.join(candidateRoot, relativePath);
  const sameTimestamp = new Date("2026-01-01T00:00:00.000Z");
  fs.mkdirSync(path.dirname(activeFile), { recursive: true });
  fs.mkdirSync(path.dirname(candidateFile), { recursive: true });
  fs.writeFileSync(activeFile, '{"id":"fixture-show"}\n', { mode: 0o640 });
  fs.writeFileSync(candidateFile, '{"id":"fixture-show"}\n', { mode: 0o640 });
  fs.utimesSync(activeFile, sameTimestamp, sameTimestamp);
  fs.utimesSync(candidateFile, sameTimestamp, sameTimestamp);

  try {
    const helper = path.join(ROOT, "deploy/runtime-mutable-equivalent.js");
    fs.chmodSync(candidateFile, 0o600);
    fs.utimesSync(candidateFile, new Date("2026-02-01T00:00:00.000Z"), new Date("2026-02-01T00:00:00.000Z"));
    const metadataDifferentButRedundant = spawnSync(process.execPath, [helper, activeRoot, candidateRoot], { encoding: "utf8" });
    assert.equal(metadataDifferentButRedundant.status, 0, metadataDifferentButRedundant.stderr);
    assert.deepEqual(JSON.parse(metadataDifferentButRedundant.stdout), {
      equivalent: true,
      uniquePaths: 0,
      uniqueCategories: [],
    });

    fs.mkdirSync(path.join(candidateRoot, "import-staging"), { recursive: true });
    fs.writeFileSync(path.join(candidateRoot, "import-staging", "unique-state.json"), '{"synthetic":true}\n', { mode: 0o600 });
    const unique = spawnSync(process.execPath, [helper, activeRoot, candidateRoot], { encoding: "utf8" });
    assert.equal(unique.status, 10, unique.stderr);
    assert.deepEqual(JSON.parse(unique.stdout), {
      equivalent: false,
      uniquePaths: 1,
      uniqueCategories: [{ category: "import-staging", uniquePaths: 1 }],
    });
    assert.doesNotMatch(unique.stdout, /unique-state|fixture-show/);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("runtime preservation rejects symlinked target parents before privileged replacement", () => {
  const fixture = createRuntimePreservationFixture();
  const helper = path.join(ROOT, "deploy", "preserve-runtime-mutable-state.sh");
  const targetDataPath = path.join(fixture.targetRoot, "data");
  const outsideRoot = path.join(fixture.fixtureRoot, "outside");

  try {
    fs.mkdirSync(outsideRoot, { recursive: true });
    fs.writeFileSync(path.join(outsideRoot, "shows.json"), "outside content\n");
    fs.rmSync(targetDataPath, { recursive: true, force: true });
    fs.symlinkSync(outsideRoot, targetDataPath, "dir");

    const result = spawnSync(
      "bash",
      [helper, fixture.runtimeRoot, "production", fixture.sourceRoot, fixture.targetRoot],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /unsafe parent directory/);
    assert.equal(fs.readFileSync(path.join(outsideRoot, "shows.json"), "utf8"), "outside content\n");
  } finally {
    fs.rmSync(fixture.fixtureRoot, { recursive: true, force: true });
  }
});

test("runtime preservation rejects an active catalogue transaction without touching either runtime", async () => {
  const fixture = createRuntimePreservationFixture();
  const helper = path.join(ROOT, "deploy", "preserve-runtime-mutable-state.sh");
  const readyPath = path.join(fixture.fixtureRoot, "publisher-ready");
  const releasePath = path.join(fixture.fixtureRoot, "publisher-release");
  const sourcePath = path.join(fixture.sourceRoot, "catalog-src/shows/fixture-show.json");
  const targetPath = path.join(fixture.targetRoot, "data/shows.json");
  const sourceModule = require.resolve("./../lib/catalog-source");
  let publisher = null;
  let publisherExitPromise = null;
  let publisherDone = false;
  const writerScript = `
    const fs = require("node:fs");
    const { writeShowRecordsAtomically } = require(${JSON.stringify(sourceModule)});
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      const result = rename(from, to);
      if (to === process.env.PUBLISHER_TARGET) {
        fs.writeFileSync(process.env.PUBLISHER_READY, "ready");
        const deadline = Date.now() + 15000;
        while (!fs.existsSync(process.env.PUBLISHER_RELEASE) && Date.now() < deadline) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
        }
        if (!fs.existsSync(process.env.PUBLISHER_RELEASE)) throw new Error("publisher test release timed out");
      }
      return result;
    };
    writeShowRecordsAtomically(process.env.RUNTIME_SOURCE, [
      { id: "fixture-show", title: "partially published" },
      { id: "second-show", title: "published after snapshot" },
    ]);
  `;

  try {
    fs.writeFileSync(targetPath, "untouched target\n");
    publisher = spawn(process.execPath, ["-e", writerScript], {
      cwd: ROOT,
      env: {
        ...process.env,
        RUNTIME_SOURCE: fixture.sourceRoot,
        PUBLISHER_READY: readyPath,
        PUBLISHER_RELEASE: releasePath,
        PUBLISHER_TARGET: sourcePath,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    publisherExitPromise = new Promise((resolve, reject) => {
      publisher.once("error", reject);
      publisher.once("exit", resolve);
    });
    let publisherStderr = "";
    publisher.stderr.setEncoding("utf8").on("data", (chunk) => { publisherStderr += chunk; });
    waitFor(() => fs.existsSync(readyPath), "actual catalogue publication did not reach its protected write phase");

    const result = spawnSync(
      "bash",
      [helper, fixture.runtimeRoot, "production", fixture.sourceRoot, fixture.targetRoot],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.notEqual(result.status, 0, `${result.stderr}\n${result.stdout}`);
    assert.match(result.stderr, /publication journal|in progress/i);
    assert.equal(JSON.parse(fs.readFileSync(sourcePath, "utf8")).title, "partially published");
    assert.equal(fs.existsSync(path.join(fixture.sourceRoot, "catalog-src/shows/second-show.json")), false);
    assert.equal(fs.readFileSync(targetPath, "utf8"), "untouched target\n");

    fs.writeFileSync(releasePath, "continue");
    const exitCode = await publisherExitPromise;
    publisherDone = true;
    assert.equal(exitCode, 0, publisherStderr);
    assert.equal(JSON.parse(fs.readFileSync(sourcePath, "utf8")).title, "partially published");
    assert.equal(JSON.parse(fs.readFileSync(path.join(fixture.sourceRoot, "catalog-src/shows/second-show.json"), "utf8")).title, "published after snapshot");
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(fixture.sourceRoot, "catalog-src/shows/_order.json"), "utf8")), ["fixture-show", "second-show"]);
    assert.equal(fs.readFileSync(targetPath, "utf8"), "untouched target\n");
  } finally {
    if (publisher && !publisherDone) {
      fs.writeFileSync(releasePath, "cleanup");
      await publisherExitPromise.catch(() => {});
    }
    fs.rmSync(fixture.fixtureRoot, { recursive: true, force: true });
  }
});

test("a publication starting during runtime preservation's snapshot reservation fails before writing", async () => {
  const fixture = createRuntimePreservationFixture();
  const snapshotWorkerPath = path.join(ROOT, "deploy", "runtime-snapshot-lock.js");
  const sourceModule = require.resolve("../lib/catalog-source");
  const journalPath = path.join(fixture.sourceRoot, "import-staging", ".echo-catalog-transaction");
  const writerScript = `
    try {
      require(${JSON.stringify(sourceModule)}).writeShowRecordsAtomically(process.env.RUNTIME_SOURCE, [{ id: "fixture-show", title: "must not publish" }]);
      process.exit(1);
    } catch (error) {
      process.stdout.write(JSON.stringify({ statusCode: error.statusCode, message: error.message }));
      process.exit(error.statusCode === 503 ? 0 : 2);
    }
  `;
  const snapshotWorker = spawn(process.execPath, [snapshotWorkerPath, fixture.sourceRoot], {
    cwd: ROOT,
    stdio: ["pipe", "ignore", "pipe"],
  });
  let snapshotWorkerStderr = "";
  snapshotWorker.stderr.setEncoding("utf8").on("data", (chunk) => { snapshotWorkerStderr += chunk; });
  const snapshotWorkerExit = new Promise((resolve, reject) => {
    snapshotWorker.once("error", reject);
    snapshotWorker.once("exit", resolve);
  });
  try {
    waitFor(() => {
      try {
        return JSON.parse(fs.readFileSync(path.join(journalPath, "manifest.json"), "utf8")).kind === "runtime-snapshot";
      } catch (_error) {
        return false;
      }
    }, "runtime preservation did not acquire its publication-journal reservation");
    const result = spawnSync(process.execPath, ["-e", writerScript], {
      cwd: ROOT,
      env: { ...process.env, RUNTIME_SOURCE: fixture.sourceRoot },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /"statusCode":503/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(fixture.sourceRoot, "catalog-src/shows/fixture-show.json"), "utf8")).title, "preserved");
  } finally {
    if (snapshotWorker.exitCode === null && snapshotWorker.signalCode === null) snapshotWorker.stdin.end("release\n");
    const workerExitCode = await snapshotWorkerExit;
    assert.equal(workerExitCode, 0, snapshotWorkerStderr);
    fs.rmSync(fixture.fixtureRoot, { recursive: true, force: true });
  }
});

test("existing runtime reuse fails when runtime ACL preparation fails", () => {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-runtime-permission-failure-"));
  const runtimeRoot = path.join(fixtureRoot, "deploy-root", "runtime");
  const environmentRoot = path.join(runtimeRoot, "production");
  const currentRelease = "c".repeat(40);
  const requestedRelease = "d".repeat(40);
  const sourceRoot = path.join(environmentRoot, currentRelease);
  const targetRoot = path.join(environmentRoot, requestedRelease);
  const script = String.raw`
set -Eeuo pipefail
export DEPLOY_ROOT="$1/deploy-root"
source "$2/deploy/release-common.sh"
log() { printf '%s\n' "$*"; }
preserve_runtime_mutable_state() { return 0; }
verify_runtime_tree() { return 0; }
prepare_runtime_permissions() { return 1; }
if prepare_runtime_tree production "$3"; then
  echo 'runtime preparation unexpectedly succeeded' >&2
  exit 1
fi
`;

  try {
    fs.mkdirSync(sourceRoot, { recursive: true });
    fs.mkdirSync(targetRoot, { recursive: true });
    fs.mkdirSync(path.join(environmentRoot, "current"), { recursive: true });
    fs.rmSync(path.join(environmentRoot, "current"), { recursive: true });
    fs.symlinkSync(currentRelease, path.join(environmentRoot, "current"), "dir");
    const result = spawnSync("bash", ["-c", script, "runtime-permission-failure", fixtureRoot, ROOT, requestedRelease], {
      cwd: ROOT,
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /could not prepare production runtime permissions/);
    assert.doesNotMatch(result.stdout + result.stderr, /already exists; reusing it/);
  } finally {
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("publisher plans and audit records persist in import-staging across runtime releases", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-publisher-runtime-persistence-"));
  const runtimeRoot = path.join(tempRoot, "runtime");
  const productionRoot = path.join(runtimeRoot, "production");
  const oldOverlay = path.join(productionRoot, "a".repeat(40));
  const nextOverlay = path.join(productionRoot, "b".repeat(40));
  const laterOverlay = path.join(productionRoot, "c".repeat(40));
  const currentLink = path.join(productionRoot, "current");
  const shimRoot = path.join(tempRoot, "shims");
  const sudoLog = path.join(tempRoot, "sudo-calls.log");
  const planId = "publisher-plan-20261101-0001";
  const plan = { planId, approvalSha256: "a".repeat(64), entries: [{ candidateId: "candidate-from-target-db" }] };
  const receipt = { planId, catalogueWrite: { status: "complete", showIds: ["signal"] } };
  try {
    fs.mkdirSync(productionRoot, { recursive: true });
    fs.symlinkSync(path.basename(oldOverlay), currentLink, "dir");
    fs.mkdirSync(shimRoot, { recursive: true });
    fs.writeFileSync(path.join(shimRoot, "sudo"), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$TEST_SUDO_LOG"\nexec "$@"\n', { mode: 0o755 });
    const stateRoot = path.join(oldOverlay, "import-staging/echo-publisher");
    fs.mkdirSync(path.join(stateRoot, "plans"), { recursive: true });
    fs.mkdirSync(path.join(stateRoot, "receipts", planId), { recursive: true });
    fs.writeFileSync(path.join(stateRoot, "plans", `${planId}.json`), JSON.stringify(plan));
    fs.writeFileSync(path.join(stateRoot, "receipts", planId, "attempt-0001.json"), JSON.stringify(receipt));
    fs.chmodSync(stateRoot, 0o700);
    fs.chmodSync(path.join(stateRoot, "plans"), 0o700);
    fs.chmodSync(path.join(stateRoot, "receipts", planId), 0o700);
    fs.chmodSync(path.join(stateRoot, "plans", `${planId}.json`), 0o600);
    fs.chmodSync(path.join(stateRoot, "receipts", planId, "attempt-0001.json"), 0o600);
    fs.mkdirSync(path.join(oldOverlay, "catalog-src/shows"), { recursive: true });
    fs.writeFileSync(path.join(oldOverlay, "catalog-src/shows/signal.json"), JSON.stringify({ id: "signal" }));
    fs.mkdirSync(path.join(oldOverlay, "catalog-src/collections"), { recursive: true });
    fs.writeFileSync(path.join(oldOverlay, "catalog-src/collections/route.json"), JSON.stringify({ id: "route", showIds: ["signal"] }));
    fs.mkdirSync(path.join(oldOverlay, "catalog-src/reviews"), { recursive: true });
    fs.writeFileSync(path.join(oldOverlay, "catalog-src/reviews/signal.json"), JSON.stringify({ archiveTake: "Preserved editorial review." }));
    fs.mkdirSync(path.join(oldOverlay, "data"), { recursive: true });
    fs.writeFileSync(path.join(oldOverlay, "data/shows.json"), JSON.stringify([{ id: "signal" }]));
    fs.mkdirSync(path.join(oldOverlay, "data/reviews"), { recursive: true });
    fs.writeFileSync(path.join(oldOverlay, "data/reviews/signal.json"), JSON.stringify({ id: "signal" }));

    const script = 'set -Eeuo pipefail; source "$1"; preserve_runtime_mutable_state production "$2" "$3"';
    for (const [from, to] of [[oldOverlay, nextOverlay], [nextOverlay, laterOverlay]]) {
      fs.mkdirSync(path.join(to, "import-staging"), { recursive: true });
      const result = spawnSync("/bin/bash", ["-c", script, "publisher-persistence-test", path.join(ROOT, "deploy/release-common.sh"), from, to], {
        cwd: ROOT,
        encoding: "utf8",
        env: { ...process.env, DEPLOY_ROOT: tempRoot, PATH: `${shimRoot}:${process.env.PATH}`, TEST_SUDO_LOG: sudoLog },
      });
      assert.equal(result.status, 0, result.stderr || result.stdout);
      fs.rmSync(currentLink);
      fs.symlinkSync(path.relative(productionRoot, to), currentLink, "dir");
    }

    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(laterOverlay, "import-staging/echo-publisher/plans", `${planId}.json`), "utf8")), plan);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(laterOverlay, "import-staging/echo-publisher/receipts", planId, "attempt-0001.json"), "utf8")), receipt);
    assert.equal(JSON.parse(fs.readFileSync(path.join(laterOverlay, "catalog-src/shows/signal.json"), "utf8")).id, "signal");
    assert.equal(JSON.parse(fs.readFileSync(path.join(laterOverlay, "catalog-src/collections/route.json"), "utf8")).showIds[0], "signal");
    assert.equal(JSON.parse(fs.readFileSync(path.join(laterOverlay, "catalog-src/reviews/signal.json"), "utf8")).archiveTake, "Preserved editorial review.");
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(laterOverlay, "data/shows.json"), "utf8")), [{ id: "signal" }]);
    assert.equal(JSON.parse(fs.readFileSync(path.join(laterOverlay, "data/reviews/signal.json"), "utf8")).id, "signal");
    assert.equal(fs.statSync(path.join(laterOverlay, "import-staging/echo-publisher/plans", `${planId}.json`)).mode & 0o777, 0o600);
    const sudoCalls = fs.readFileSync(sudoLog, "utf8").trim().split("\n");
    assert.ok(sudoCalls.some((call) => call.includes(`${oldOverlay} ${nextOverlay}`)));
    assert.ok(sudoCalls.some((call) => call.includes(`${nextOverlay} ${laterOverlay}`)));
    assert.ok(sudoCalls.every((call) => call.includes("preserve-runtime-mutable-state.sh")));
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

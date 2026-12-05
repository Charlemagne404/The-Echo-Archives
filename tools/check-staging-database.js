const fs = require("node:fs");

const STAGING_DATABASE = "/var/lib/echo-archives-staging/community.sqlite";
const STAGING_BACKEND_ROOT = "/srv/echo-archives/staging/backend";
const REQUIRED_TABLES = [
  "catalog_discovery_sources",
  "catalog_import_candidates",
  "community_profiles",
  "podcasts",
];

function getDatabaseConstructor() {
  const modulePath = require.resolve("better-sqlite3", { paths: [STAGING_BACKEND_ROOT] });
  return require(modulePath);
}

function checkStagingDatabase({ databasePath = STAGING_DATABASE, Database = getDatabaseConstructor() } = {}) {
  const fileStat = fs.lstatSync(databasePath);
  if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
    throw new Error("Staging database must be a regular, non-symlink file.");
  }

  const effectiveUid = process.getuid();
  const effectiveGid = process.getgid();
  if (fileStat.uid !== effectiveUid || fileStat.gid !== effectiveGid) {
    throw new Error("Staging database owner and group must match the effective staging account.");
  }

  const mode = fileStat.mode & 0o777;
  // The staging unit uses UMask=0027; its dedicated primary group may read the
  // database, while world access must remain disabled.
  if ((mode & 0o007) !== 0) {
    throw new Error("Staging database must not grant world permissions.");
  }

  const database = new Database(databasePath, { fileMustExist: true, readonly: true });
  let counts;
  try {
    database.pragma("query_only = ON");

    const integrityMessages = database
      .pragma("integrity_check")
      .map((row) => String(row.integrity_check || "").trim())
      .filter(Boolean);
    if (integrityMessages.length !== 1 || integrityMessages[0].toLowerCase() !== "ok") {
      throw new Error("Staging database integrity check failed.");
    }

    const foreignKeyViolations = database.pragma("foreign_key_check");
    if (foreignKeyViolations.length > 0) {
      throw new Error(`Staging database has ${foreignKeyViolations.length} foreign-key violation(s).`);
    }

    const existingTables = new Set(
      database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all(),
    );
    const missingTables = REQUIRED_TABLES.filter((table) => !existingTables.has(table));
    if (missingTables.length > 0) {
      throw new Error(`Staging database is missing required tables: ${missingTables.join(", ")}.`);
    }

    counts = Object.fromEntries(
      REQUIRED_TABLES.map((table) => [
        table,
        database.prepare(`SELECT COUNT(*) FROM "${table}"`).pluck().get(),
      ]),
    );
  } finally {
    database.close();
  }

  return {
    ok: true,
    bytes: fileStat.size,
    mode: mode.toString(8).padStart(4, "0"),
    ownerMatchesEffectiveIdentity: true,
    groupMatchesEffectivePrimaryGroup: true,
    worldAccess: false,
    readonly: true,
    integrity: "ok",
    foreignKeyViolations: 0,
    counts,
  };
}

function main() {
  if (process.argv.length !== 2) {
    throw new Error("This checker accepts no arguments and checks only the staging database.");
  }
  process.stdout.write(`${JSON.stringify(checkStagingDatabase())}\n`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message || "Staging database check failed.");
    process.exitCode = 1;
  }
}

module.exports = { checkStagingDatabase };

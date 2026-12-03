#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");
const { assertSupportedSchema, collectArtifactReferences, parseTimestamp } = require("../lib/import-retention-audit-common");
const { collectDatabaseInventory } = require("../lib/import-retention-audit-database");
const { scanRuntimeArtifacts } = require("../lib/import-retention-audit-runtime");

function parseArguments(argv) {
  const options = { dbPath: "", runtimeRoot: "", asOf: new Date().toISOString(), json: false };
  const keys = new Map([
    ["--db", "dbPath"],
    ["--runtime-root", "runtimeRoot"],
    ["--as-of", "asOf"],
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--json") {
      options.json = true;
      continue;
    }
    const key = keys.get(argument);
    const value = argv[index + 1];
    if (!key || !value || value.startsWith("--")) {
      throw new Error("Usage: npm run import:retention-audit -- --db ISOLATED_SNAPSHOT --runtime-root ISOLATED_RUNTIME_ROOT [--as-of ISO] [--json]");
    }
    options[key] = value;
    index += 1;
  }
  if (!options.dbPath || !options.runtimeRoot || !path.isAbsolute(options.dbPath) || !path.isAbsolute(options.runtimeRoot)) {
    throw new Error("Both --db and --runtime-root are required and must be absolute paths.");
  }
  const asOfMs = parseTimestamp(options.asOf);
  if (!Number.isFinite(asOfMs) || !/[zZ]|[+-]\d\d:\d\d$/.test(options.asOf)) {
    throw new Error("--as-of must be an ISO timestamp with an explicit timezone.");
  }
  options.asOfMs = asOfMs;
  options.asOf = new Date(asOfMs).toISOString();
  options.dbPath = path.resolve(options.dbPath);
  options.runtimeRoot = path.resolve(options.runtimeRoot);
  return options;
}

function assertRegularPath(target, expectedType) {
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink() || (expectedType === "file" && !stat.isFile()) || (expectedType === "directory" && !stat.isDirectory())) {
    throw new Error("An explicitly supplied audit path is not a regular file or directory.");
  }
  if (fs.realpathSync(target) !== path.resolve(target)) {
    throw new Error("An explicitly supplied audit path resolves through a symbolic link.");
  }
  return stat;
}

function assertStandaloneSnapshot(dbPath) {
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    try {
      fs.lstatSync(`${dbPath}${suffix}`);
      throw new Error("The supplied database snapshot has SQLite sidecars; provide a closed, self-contained snapshot.");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}

function openSnapshotDatabase(dbPath) {
  const bytes = fs.readFileSync(dbPath);
  if (bytes.subarray(0, 16).toString("binary") !== "SQLite format 3\u0000") {
    throw new Error("The supplied database snapshot is not a SQLite database file.");
  }
  if (![1, 2].includes(bytes[18]) || bytes[18] !== bytes[19]) {
    throw new Error("The supplied database snapshot has an unsupported SQLite journal format.");
  }
  // A standalone WAL-mode database has no uncheckpointed state once its sidecars
  // are absent. Read its in-memory copy as rollback-journal format so SQLite
  // does not try to create WAL shared-memory files beside the supplied snapshot.
  if (bytes[18] === 2) {
    bytes[18] = 1;
    bytes[19] = 1;
  }
  return new Database(bytes, { readonly: true });
}

function buildInventory({ db, runtimeRoot, asOf, asOfMs }) {
  assertSupportedSchema(db);
  const database = collectDatabaseInventory(db, asOfMs);
  const runtime = scanRuntimeArtifacts(runtimeRoot, asOfMs);
  const quality = {
    malformedJsonRecords: database.quality.malformedJsonRecords + runtime.quality.malformedJsonRecords,
    invalidDateRecords: database.quality.invalidDateRecords + runtime.quality.invalidDateRecords,
    unknownStatusRecords: database.quality.unknownStatusRecords,
    orphanReferenceCount: database.quality.orphanReferenceCount,
    unsafeEntries: runtime.quality.unsafeEntries,
    unclassifiedFiles: runtime.quality.unclassifiedFiles,
  };
  const provenanceAvailable = database.fieldEvidence.sourceSubmissionProvenanceAvailable;
  const complete = provenanceAvailable
    && runtime.scanBudget?.limitReached !== true
    && quality.malformedJsonRecords === 0
    && quality.invalidDateRecords === 0
    && quality.unknownStatusRecords === 0
    && quality.orphanReferenceCount === 0
    && quality.unsafeEntries === 0
    && quality.unclassifiedFiles === 0;
  return {
    schemaVersion: 1,
    asOf,
    complete,
    policyDecision: "not-evaluated",
    scope: {
      database: "explicit standalone SQLite snapshot loaded into read-only memory; no migrations or source writes",
      runtime: "explicit isolated runtime snapshot; no recovery, cleanup, or publisher service calls",
      output: "aggregate counts only; no record IDs, payloads, names, URLs, notes, actors, or paths",
    },
    database,
    runtime,
    quality,
  };
}

function printHumanReport(report) {
  console.log("Importer retention inventory (read-only)");
  console.log(`As of: ${report.asOf}`);
  console.log(`Inventory complete: ${report.complete ? "yes" : "no; inspect quality counts before relying on coverage"}`);
  console.log("Retention decision: not evaluated; no record is marked eligible for deletion.");
  console.log(`Candidates: ${report.database.candidates.total}; published status: ${report.database.candidates.byStatus.published}; with linked submissions: ${report.database.candidates.dependencyCounts.withLinkedSubmissions}; with active jobs: ${report.database.candidates.dependencyCounts.withActiveJobs}; with published show reference: ${report.database.candidates.dependencyCounts.withPublishedShowReference}`);
  console.log(`Closed rejected/duplicate candidates by closure age: ${JSON.stringify(report.database.candidates.closedByAge)}; copies redacted: ${report.database.candidates.submissionCopiesRedactedCount}`);
  console.log(`Submissions: ${report.database.submissions.total}; linked: ${report.database.submissions.linkedToCandidate}; orphan candidate links: ${report.database.submissions.orphanCandidateLinkCount}`);
  console.log(`Field evidence: ${report.database.fieldEvidence.total}; submission-origin rows: ${report.database.fieldEvidence.submissionOriginRows}; source-submission provenance available: ${report.database.fieldEvidence.sourceSubmissionProvenanceAvailable ? "yes" : "no"}`);
  console.log(`Runs: ${report.database.runs.total}; content-bearing seed runs: ${report.database.runs.contentBearingSeedRuns}; metadata-only submission handoffs: ${report.database.runs.metadataOnlySubmissionRuns}; unclassified seed runs: ${report.database.runs.unclassifiedSeedRuns}`);
  console.log(`Source snapshots: ${report.database.sourceSnapshots.total}; raw bodies retained: ${report.database.sourceSnapshots.rawBodiesRetained}; source-cache raw bodies retained: ${report.database.sourceCache.rawBodiesRetained}`);
  console.log(`Echo Publisher artifacts: ${report.runtime.publisherArtifacts.fileCount}; candidate references: ${report.runtime.publisherArtifacts.references.candidateReferenceCount}; submission references: ${report.runtime.publisherArtifacts.references.submissionReferenceCount}`);
  console.log(`Runtime scan budget: ${report.runtime.scanBudget.walkEntriesInspected}/${report.runtime.scanBudget.maxWalkEntries} entries; ${report.runtime.scanBudget.jsonFilesInspected}/${report.runtime.scanBudget.maxJsonFiles} JSON files; ${report.runtime.scanBudget.jsonBytesInspected}/${report.runtime.scanBudget.maxJsonBytes} JSON bytes; ${report.runtime.scanBudget.referenceNodesInspected}/${report.runtime.scanBudget.maxReferenceNodes} reference nodes${report.runtime.scanBudget.limitReached ? `; stopped at ${report.runtime.scanBudget.limitReason}` : ""}`);
  console.log(`Publication recovery journals: ${report.runtime.publicationRecovery.journalCount}; may require recovery: ${report.runtime.publicationRecovery.mayRequireRecoveryCount}; recovery data present: ${report.runtime.publicationRecovery.withRecoveryData}`);
  console.log(`Quality counts: malformed JSON ${report.quality.malformedJsonRecords}; invalid dates ${report.quality.invalidDateRecords}; unknown statuses ${report.quality.unknownStatusRecords}; orphan references ${report.quality.orphanReferenceCount}; unsafe entries ${report.quality.unsafeEntries}; unclassified files ${report.quality.unclassifiedFiles}`);
}

function main(argv = process.argv.slice(2)) {
  const options = parseArguments(argv);
  assertRegularPath(options.dbPath, "file");
  assertRegularPath(options.runtimeRoot, "directory");
  assertStandaloneSnapshot(options.dbPath);
  const db = openSnapshotDatabase(options.dbPath);
  try {
    db.pragma("query_only = ON");
    const report = buildInventory({ db, runtimeRoot: options.runtimeRoot, asOf: options.asOf, asOfMs: options.asOfMs });
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else printHumanReport(report);
    return report.complete ? 0 : 2;
  } finally {
    db.close();
  }
}

if (require.main === module) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error.message || "Importer retention inventory failed.");
    process.exitCode = 1;
  }
}

module.exports = {
  buildInventory,
  collectArtifactReferences,
  parseArguments,
  scanRuntimeArtifacts,
};

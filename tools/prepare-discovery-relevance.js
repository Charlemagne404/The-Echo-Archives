const fs = require("node:fs");
const path = require("node:path");

const { readBenchmarkContext } = require("./lib/discovery-golden-benchmark");
const { buildBlindReviewBundle, writeBlindReviewBundle } = require("./lib/discovery-relevance-packets");

function parseArguments(argv) {
  const options = { outputDirectory: "", reviewers: 3, seed: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--output-dir") options.outputDirectory = argv[++index] || "";
    else if (argument.startsWith("--output-dir=")) options.outputDirectory = argument.slice("--output-dir=".length);
    else if (argument === "--reviewers") options.reviewers = Number(argv[++index]);
    else if (argument.startsWith("--reviewers=")) options.reviewers = Number(argument.slice("--reviewers=".length));
    else if (argument === "--seed") options.seed = argv[++index] || "";
    else if (argument.startsWith("--seed=")) options.seed = argument.slice("--seed=".length);
    else throw new Error("Unknown argument. Use --output-dir PATH, --reviewers COUNT, or --seed VALUE.");
  }
  if (!options.outputDirectory) throw new Error("--output-dir PATH is required.");
  if (!Number.isSafeInteger(options.reviewers) || options.reviewers < 1 || options.reviewers > 30) {
    throw new Error("--reviewers must be an integer between 1 and 30.");
  }
  return options;
}

function main(argv = process.argv.slice(2)) {
  const options = parseArguments(argv);
  const siteRoot = path.resolve(__dirname, "..");
  const corpusPath = path.join(siteRoot, "docs/2.0/discovery-benchmark/golden-queries.v1.json");
  const corpusBytes = fs.readFileSync(corpusPath);
  const corpus = JSON.parse(corpusBytes.toString("utf8"));
  const context = readBenchmarkContext(siteRoot);
  const bundle = buildBlindReviewBundle({
    siteRoot,
    corpus,
    corpusBytes,
    context,
    reviewers: options.reviewers,
    ...(options.seed ? { seed: options.seed } : {}),
  });
  const output = writeBlindReviewBundle(options.outputDirectory, bundle, siteRoot);
  const candidateCount = bundle.evaluationManifest.cases.reduce((count, item) => count + item.candidates.length, 0);
  process.stdout.write(`Prepared ${bundle.reviewerPackets.length} blinded packets covering ${bundle.evaluationManifest.cases.length} query cases and ${candidateCount} pooled candidates.\n`);
  process.stdout.write(`Local review materials: ${output}\n`);
  process.stdout.write("No judgments were created and no reviewers were contacted. Keep private/evaluation-manifest.json local.\n");
  return { output, bundle };
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message || error);
    process.exitCode = 1;
  }
}

module.exports = { main, parseArguments };

const fs = require("node:fs");
const path = require("node:path");

const {
  assertExternalOutputPath,
  resolveReviewResponses,
  writeResolvedJudgments,
} = require("./lib/discovery-relevance-packets");

function parseArguments(argv) {
  const options = { manifestPath: "", responsesPath: "", outputPath: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--manifest") options.manifestPath = argv[++index] || "";
    else if (argument.startsWith("--manifest=")) options.manifestPath = argument.slice("--manifest=".length);
    else if (argument === "--responses") options.responsesPath = argv[++index] || "";
    else if (argument.startsWith("--responses=")) options.responsesPath = argument.slice("--responses=".length);
    else if (argument === "--output") options.outputPath = argv[++index] || "";
    else if (argument.startsWith("--output=")) options.outputPath = argument.slice("--output=".length);
    else throw new Error("Unknown argument. Use --manifest PATH, --responses PATH, and --output PATH.");
  }
  if (!options.manifestPath || !options.responsesPath || !options.outputPath) {
    throw new Error("--manifest, --responses, and --output are all required.");
  }
  return options;
}

function assertOutsideRepository(outputPath) {
  return assertExternalOutputPath(
    outputPath,
    path.resolve(__dirname, ".."),
    "Resolved judgments",
  );
}

function main(argv = process.argv.slice(2)) {
  const options = parseArguments(argv);
  assertOutsideRepository(options.outputPath);
  const manifest = JSON.parse(fs.readFileSync(path.resolve(options.manifestPath), "utf8"));
  const response = JSON.parse(fs.readFileSync(path.resolve(options.responsesPath), "utf8"));
  const judgments = resolveReviewResponses(response, manifest);
  const output = writeResolvedJudgments(options.outputPath, judgments);
  process.stdout.write(`Resolved ${judgments.judgments.length} blinded judgments to private canonical records at ${output}.\n`);
  process.stdout.write("The canonical records include candidate IDs and should stay in a private evaluation workspace.\n");
  return { output, judgments };
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message || error);
    process.exitCode = 1;
  }
}

module.exports = { assertOutsideRepository, main, parseArguments };

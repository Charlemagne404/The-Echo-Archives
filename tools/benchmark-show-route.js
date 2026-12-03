const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { performance } = require("node:perf_hooks");

const root = path.resolve(__dirname, "..");
const backendRoot = path.join(root, "backend");
const { writeScaleFixture } = require("./lib/catalog-scale-fixtures");

function parseArgs(argv) {
  const options = {
    size: 25_000,
    warmupRequests: 3,
    requests: 20,
    concurrency: 1,
    json: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--json") {
      options.json = true;
    } else if (argument.startsWith("--size=")) {
      options.size = Number(argument.slice("--size=".length));
    } else if (argument === "--size") {
      options.size = Number(argv[++index]);
    } else if (argument.startsWith("--warmup-requests=")) {
      options.warmupRequests = Number(argument.slice("--warmup-requests=".length));
    } else if (argument === "--warmup-requests") {
      options.warmupRequests = Number(argv[++index]);
    } else if (argument.startsWith("--requests=")) {
      options.requests = Number(argument.slice("--requests=".length));
    } else if (argument === "--requests") {
      options.requests = Number(argv[++index]);
    } else if (argument.startsWith("--concurrency=")) {
      options.concurrency = Number(argument.slice("--concurrency=".length));
    } else if (argument === "--concurrency") {
      options.concurrency = Number(argv[++index]);
    } else {
      throw new Error("Unknown argument. Use --size, --warmup-requests, --requests, --concurrency, or --json.");
    }
  }

  if (!Number.isInteger(options.size) || options.size < 1) {
    throw new Error("--size must be a positive integer.");
  }
  if (!Number.isInteger(options.warmupRequests) || options.warmupRequests < 0) {
    throw new Error("--warmup-requests must be a non-negative integer.");
  }
  if (!Number.isInteger(options.requests) || options.requests < 1) {
    throw new Error("--requests must be a positive integer.");
  }
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1) {
    throw new Error("--concurrency must be a positive integer.");
  }

  return options;
}

function percentile(values, fraction) {
  if (!values.length) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const rank = Math.max(0, Math.ceil(sorted.length * fraction) - 1);
  return Math.round(sorted[Math.min(sorted.length - 1, rank)] * 100) / 100;
}

function summarize(values, suffix = "Ms") {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const average = values.reduce((total, value) => total + value, 0) / values.length;
  const median = sorted.length % 2
    ? sorted[Math.floor(sorted.length / 2)]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  return {
    count: values.length,
    [`average${suffix}`]: Math.round(average * 100) / 100,
    [`median${suffix}`]: Math.round(median * 100) / 100,
    [`p95${suffix}`]: percentile(values, 0.95),
    [`min${suffix}`]: Math.round(sorted[0] * 100) / 100,
    [`max${suffix}`]: Math.round(sorted.at(-1) * 100) / 100,
  };
}

function linkStaticAssets(staticRoot) {
  const directories = ["site-src", "shared", "docs", "images", "shows"];
  for (const name of directories) {
    const source = path.join(root, name);
    const target = path.join(staticRoot, name);
    if (fs.existsSync(source) && !fs.existsSync(target)) {
      fs.symlinkSync(source, target, "dir");
    }
  }

  for (const name of ["show.html", "404.html", "500.html"]) {
    const source = path.join(root, name);
    const target = path.join(staticRoot, name);
    if (fs.existsSync(source) && !fs.existsSync(target)) {
      fs.symlinkSync(source, target, "file");
    }
  }
}

async function findFreePort() {
  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForHealth(child, healthUrl, getOutput, timeoutMs = 120_000) {
  const startedAt = performance.now();
  while (performance.now() - startedAt < timeoutMs) {
    if (child.exitCode !== null || child.signalCode !== null) {
      const output = String(getOutput()).trim();
      throw new Error(`Synthetic benchmark backend exited before becoming healthy.${output ? `\n${output}` : ""}`);
    }

    try {
      const response = await fetch(healthUrl, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) {
        await response.arrayBuffer();
        return Math.round((performance.now() - startedAt) * 100) / 100;
      }
    } catch (_error) {
      // Startup can take several seconds while the synthetic catalogue is indexed.
    }
    await sleep(100);
  }

  const output = String(getOutput()).trim();
  throw new Error(`Timed out waiting for the synthetic benchmark backend.${output ? `\n${output}` : ""}`);
}

function readProcessRssBytes(pid) {
  if (process.platform !== "linux") return null;
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, "utf8");
    const match = status.match(/^VmRSS:\s+(\d+)\s+kB$/m);
    return match ? Number(match[1]) * 1024 : null;
  } catch (_error) {
    return null;
  }
}

async function startBackend(fixtureRoot) {
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server.js"], {
    cwd: backendRoot,
    env: {
      ...process.env,
      NODE_ENV: "test",
      DEPLOYMENT_ENV: "development",
      HOST: "127.0.0.1",
      PORT: String(port),
      INTERNAL_HEALTH_PORT: "0",
      SERVE_STATIC: "true",
      STATIC_ROOT: fixtureRoot,
      IMPORT_STAGING_ROOT: path.join(fixtureRoot, "data", "import-staging"),
      DB_PATH: path.join(fixtureRoot, "data", "benchmark-community.sqlite"),
      SITE_URL: baseUrl,
      OLLAMA_URL: "http://127.0.0.1:9/api/generate",
      IMPORT_AUTO_WORKER: "false",
      IMPORT_AUTO_DISCOVERY: "false",
      PUBLIC_ANALYTICS_ENABLED: "false",
      DATA_RETENTION_CLEANUP_INTERVAL_MS: "3600000",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let output = "";
  const appendOutput = (chunk) => { output = `${output}${chunk.toString("utf8")}`.slice(-12_000); };
  child.stdout.on("data", appendOutput);
  child.stderr.on("data", appendOutput);

  try {
    const startupMs = await waitForHealth(child, `${baseUrl}/api/health`, () => output);
    return { child, baseUrl, startupMs, getOutput: () => output };
  } catch (error) {
    await stopBackend(child);
    throw error;
  }
}

async function stopBackend(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(forceTimer);
      child.removeListener("exit", finish);
      child.removeListener("error", finish);
      resolve();
    };
    const forceTimer = setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null) return finish();
      child.kill("SIGKILL");
      const finalTimer = setTimeout(finish, 1_000);
      finalTimer.unref();
    }, 15_000);
    forceTimer.unref();
    child.once("exit", finish);
    child.once("error", finish);
    child.kill("SIGTERM");
  });
}

async function requestShow(url) {
  const startedAt = performance.now();
  const response = await fetch(url, { headers: { "Accept-Encoding": "identity" } });
  const headersAt = performance.now();
  const body = await response.arrayBuffer();
  const completedAt = performance.now();
  const sample = {
    status: response.status,
    timeToHeadersMs: Math.round((headersAt - startedAt) * 100) / 100,
    fullResponseMs: Math.round((completedAt - startedAt) * 100) / 100,
    responseBytes: body.byteLength,
  };
  if (response.status !== 200) {
    throw new Error(`Synthetic show route returned HTTP ${response.status}.`);
  }
  if (!body.byteLength) {
    throw new Error("Synthetic show route returned an empty response body.");
  }
  return sample;
}

async function runBenchmark(options = parseArgs(process.argv.slice(2))) {
  const fixture = writeScaleFixture(options.size);
  let backend = null;
  let rssPeak = null;
  let rssSampler = null;

  try {
    linkStaticAssets(fixture.root);
    backend = await startBackend(fixture.root);
    const showId = fixture.shows[0].id;
    const route = `/shows/${encodeURIComponent(showId)}`;
    const url = `${backend.baseUrl}${route}`;
    const startupRssBytes = readProcessRssBytes(backend.child.pid);
    rssPeak = startupRssBytes;
    rssSampler = setInterval(() => {
      const current = readProcessRssBytes(backend.child.pid);
      if (current !== null && (rssPeak === null || current > rssPeak)) rssPeak = current;
    }, 10);
    rssSampler.unref();

    for (let index = 0; index < options.warmupRequests; index += 1) {
      await requestShow(url);
    }

    const measurements = [];
    const batchDurations = [];
    const requestWindowStartedAt = performance.now();
    for (let offset = 0; offset < options.requests; offset += options.concurrency) {
      const batchSize = Math.min(options.concurrency, options.requests - offset);
      const batchStartedAt = performance.now();
      const samples = await Promise.all(Array.from({ length: batchSize }, () => requestShow(url)));
      batchDurations.push(Math.round((performance.now() - batchStartedAt) * 100) / 100);
      measurements.push(...samples);
    }
    const requestWindowMs = Math.round((performance.now() - requestWindowStartedAt) * 100) / 100;
    const finishedRssBytes = readProcessRssBytes(backend.child.pid);
    if (finishedRssBytes !== null && (rssPeak === null || finishedRssBytes > rssPeak)) rssPeak = finishedRssBytes;

    const output = {
      schema: "echo-archives/show-route-benchmark/v1",
      generatedAt: new Date().toISOString(),
      environment: {
        platform: process.platform,
        arch: process.arch,
        node: process.version,
        cpu: os.cpus()[0]?.model || "unknown",
        logicalCpus: os.cpus().length,
        systemMemoryBytes: os.totalmem(),
      },
      fixture: {
        type: "deterministic synthetic catalogue",
        authoredCatalogueModified: false,
        catalogueSize: options.size,
        showId,
      },
      server: {
        startupToHealthMs: backend.startupMs,
        localHttpOnly: true,
        compressionRequested: "identity",
        startupRssBytes,
        peakSampledRssBytes: rssPeak,
      },
      request: {
        route,
        warmupRequests: options.warmupRequests,
        measuredRequests: options.requests,
        concurrency: options.concurrency,
        requestWindowMs,
        batchDurationMs: batchDurations,
        timeToHeaders: summarize(measurements.map((sample) => sample.timeToHeadersMs)),
        fullResponse: summarize(measurements.map((sample) => sample.fullResponseMs)),
        responseBytes: summarize(measurements.map((sample) => sample.responseBytes), "Bytes"),
        measurements,
      },
    };
    return output;
  } finally {
    if (rssSampler) clearInterval(rssSampler);
    if (backend) await stopBackend(backend.child);
    fixture.cleanup();
  }
}

function printSummary(result) {
  process.stdout.write(`\n${result.fixture.catalogueSize.toLocaleString()} synthetic shows — ${result.request.route}\n`);
  process.stdout.write(`  backend startup to health: ${result.server.startupToHealthMs} ms\n`);
  process.stdout.write(`  ${result.request.measuredRequests} requests, ${result.request.concurrency} concurrent: headers p50/p95 ${result.request.timeToHeaders.medianMs}/${result.request.timeToHeaders.p95Ms} ms; full response p50/p95 ${result.request.fullResponse.medianMs}/${result.request.fullResponse.p95Ms} ms\n`);
  process.stdout.write(`  response bytes average ${result.request.responseBytes.averageBytes}; request window ${result.request.requestWindowMs} ms`);
  if (result.server.peakSampledRssBytes !== null) {
    process.stdout.write(`; sampled backend RSS peak ${(result.server.peakSampledRssBytes / 1_000_000_000).toFixed(2)} GB`);
  }
  process.stdout.write("\n");
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (!options.json) {
    process.stderr.write(`Preparing ${options.size.toLocaleString()} synthetic shows and starting an isolated backend...\n`);
  }
  const result = await runBenchmark(options);
  if (options.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    printSummary(result);
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error.message || String(error)}\n`);
    process.exitCode = 1;
  });
}

module.exports = { main, parseArgs, percentile, runBenchmark, summarize };

#!/usr/bin/env node
// Bounded local-only backend heap, GC, and idle-recovery profile.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");
const { performance } = require("node:perf_hooks");

const root = path.resolve(__dirname, "..");
const profiles = new Set(["browse", "search", "crawler", "mixed", "spike"]);

function parseArgs(args = []) {
  const [profile = "mixed", concurrencyValue = "16", requestValue = "500", idleValue = "30", ...extra] = args;
  const concurrency = Number(concurrencyValue);
  const requests = Number(requestValue);
  const idleSeconds = Number(idleValue);
  const cpuProfile = extra.length === 1 && extra[0] === "--cpu-profile";
  if ((extra.length > 0 && !cpuProfile) || !profiles.has(profile)
    || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 128
    || !Number.isInteger(requests) || requests < 0 || requests > 10_000
    || !Number.isInteger(idleSeconds) || idleSeconds < 0 || idleSeconds > 300
    || (requests === 0 && !["crawler"].includes(profile))) {
    throw new Error("Usage: npm run benchmark:backend-memory -- <browse|search|crawler|mixed|spike> [concurrency 1..128] [requests 1..10000] [idle-seconds 0..300] [--cpu-profile]");
  }
  return { profile, concurrency, requests, idleSeconds, cpuProfile };
}

function summarizeCpuProfile(profile, limit = 20) {
  const nodes = Array.isArray(profile?.nodes) ? profile.nodes : [];
  const samples = Array.isArray(profile?.samples) ? profile.samples : [];
  const timeDeltas = Array.isArray(profile?.timeDeltas) ? profile.timeDeltas : [];
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const totalsByFrame = new Map();
  let totalTimeUs = 0;

  samples.forEach((nodeId, index) => {
    const node = nodesById.get(nodeId);
    if (!node) return;
    const frame = node.callFrame || {};
    const fileUrl = String(frame.url || "");
    let file = fileUrl;
    try {
      const filePath = decodeURIComponent(new URL(fileUrl).pathname);
      file = filePath.startsWith(`${root}${path.sep}`) ? path.relative(root, filePath) : path.basename(filePath);
    } catch { /* retain non-URL runtime labels such as node:internal */ }
    const line = Number.isInteger(frame.lineNumber) && frame.lineNumber >= 0 ? frame.lineNumber + 1 : null;
    const functionName = String(frame.functionName || "(anonymous)");
    const key = `${functionName}\0${file}\0${line ?? ""}`;
    const timeUs = Math.max(0, Number(timeDeltas[index]) || 0);
    const current = totalsByFrame.get(key) || { functionName, file, line, samples: 0, selfTimeUs: 0 };
    current.samples += 1;
    current.selfTimeUs += timeUs;
    totalTimeUs += timeUs;
    totalsByFrame.set(key, current);
  });

  const topFunctions = [...totalsByFrame.values()]
    .sort((left, right) => right.selfTimeUs - left.selfTimeUs || left.functionName.localeCompare(right.functionName))
    .slice(0, Math.max(1, Math.trunc(Number(limit) || 20)))
    .map(({ selfTimeUs, ...entry }) => ({ ...entry, selfTimeMs: +(selfTimeUs / 1000).toFixed(2) }));
  return {
    samples: samples.length,
    sampledDurationMs: +(totalTimeUs / 1000).toFixed(2),
    topFunctions,
  };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function sleep(durationMs) {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}

async function sitemapPaths(origin, name) {
  const response = await fetch(`${origin}/${name}`, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Local sitemap ${name} returned HTTP ${response.status}.`);
  const xml = await response.text();
  const urls = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)]
    .map((match) => new URL(match[1].replaceAll("&amp;", "&")));
  if (urls.some((url) => url.origin !== origin)) throw new Error("Local sitemap points outside the disposable server.");
  if (xml.includes("<sitemapindex")) {
    const paths = [];
    for (const url of urls) paths.push(...await sitemapPaths(origin, url.pathname.slice(1)));
    return paths;
  }
  return urls.map((url) => url.pathname);
}

function createInspectorClient(url) {
  if (typeof WebSocket !== "function") throw new Error("This Node runtime does not provide the WebSocket API required for heap sampling.");
  const socket = new WebSocket(url);
  let nextId = 0;
  const pending = new Map();
  socket.addEventListener("message", (event) => {
    let response;
    try { response = JSON.parse(String(event.data)); } catch { return; }
    if (!response.id || !pending.has(response.id)) return;
    const { resolve, reject, timer } = pending.get(response.id);
    clearTimeout(timer);
    pending.delete(response.id);
    if (response.error) reject(new Error(response.error.message || "Inspector command failed."));
    else resolve(response.result || {});
  });
  socket.addEventListener("close", () => {
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(new Error("The local backend inspector disconnected."));
    }
    pending.clear();
  });

  const connected = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Timed out connecting to the local backend inspector.")), 5000);
    socket.addEventListener("open", () => { clearTimeout(timeout); resolve(); }, { once: true });
    socket.addEventListener("error", () => { clearTimeout(timeout); reject(new Error("Could not connect to the local backend inspector.")); }, { once: true });
  });

  function send(method, params = {}) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Inspector command timed out: ${method}.`));
      }, 5000);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async function snapshot() {
    const response = await send("Runtime.evaluate", {
      expression: "JSON.stringify(globalThis.__backendMemoryProbe.snapshot())",
      returnByValue: true,
    });
    if (response.exceptionDetails) throw new Error("Backend memory probe could not read process statistics.");
    const serialized = response.result?.value;
    if (typeof serialized !== "string") throw new Error("Backend memory probe returned an invalid sample.");
    return JSON.parse(serialized);
  }

  async function collectGarbage() {
    const response = await send("Runtime.evaluate", {
      expression: "globalThis.__backendMemoryProbe.collect(); 'collected'",
      returnByValue: true,
    });
    if (response.exceptionDetails) throw new Error("Backend memory probe could not request garbage collection.");
  }

  async function startCpuProfile() {
    await send("Profiler.enable");
    await send("Profiler.setSamplingInterval", { interval: 1000 });
    await send("Profiler.start");
  }

  async function stopCpuProfile() {
    const response = await send("Profiler.stop");
    return summarizeCpuProfile(response.profile);
  }

  return {
    connected,
    snapshot,
    collectGarbage,
    startCpuProfile,
    stopCpuProfile,
    close() { try { socket.close(); } catch { /* child is already stopping */ } },
  };
}

function createPreload() {
  return `
    const { PerformanceObserver } = require("node:perf_hooks");
    const gcEvents = [];
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) gcEvents.push({ kind: entry.kind, durationMs: entry.duration });
    });
    observer.observe({ entryTypes: ["gc"] });
    globalThis.__backendMemoryProbe = {
      snapshot() {
        for (const entry of observer.takeRecords()) gcEvents.push({ kind: entry.kind, durationMs: entry.duration });
        const memory = process.memoryUsage();
        const gcByKind = {};
        let gcDurationMs = 0;
        for (const event of gcEvents) {
          const kind = String(event.kind);
          gcByKind[kind] = (gcByKind[kind] || 0) + 1;
          gcDurationMs += event.durationMs;
        }
        return {
          rssBytes: memory.rss,
          heapUsedBytes: memory.heapUsed,
          heapTotalBytes: memory.heapTotal,
          externalBytes: memory.external,
          arrayBuffersBytes: memory.arrayBuffers,
          gcCount: gcEvents.length,
          gcDurationMs: Number(gcDurationMs.toFixed(2)),
          gcByKind,
        };
      },
      collect() {
        if (typeof global.gc !== "function") throw new Error("Explicit GC is unavailable.");
        global.gc();
      },
    };
  `;
}

async function main(args = process.argv.slice(2)) {
  const config = parseArgs(args);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "echo-backend-memory-"));
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const preloadPath = path.join(temp, "memory-probe.cjs");
  fs.writeFileSync(preloadPath, createPreload(), { mode: 0o600 });
  const server = spawn(process.execPath, [
    "--expose-gc",
    "--inspect=127.0.0.1:0",
    "--require", preloadPath,
    "server.js",
  ], {
    cwd: path.join(root, "backend"),
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      STATIC_ROOT: root,
      DB_PATH: path.join(temp, "memory.sqlite"),
      SITE_URL: origin,
      NODE_ENV: "test",
      ACCESS_LOG_ENABLED: "false",
      OLLAMA_URL: "http://127.0.0.1:9/api/generate",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });

  let inspectorUrl = "";
  let childErrors = "";
  let loadSampler;
  server.stderr.on("data", (chunk) => {
    const text = chunk.toString();
    childErrors = `${childErrors}${text}`.slice(-4000);
    inspectorUrl ||= text.match(/ws:\/\/127\.0\.0\.1:\d+\/[^\s]+/)?.[0] || "";
  });

  let inspector;
  try {
    const bootStarted = performance.now();
    let healthReady = false;
    while (performance.now() - bootStarted < 30_000) {
      if (server.exitCode !== null) throw new Error("Disposable backend exited during startup.");
      if (!healthReady) {
        try {
          const health = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(1000) });
          healthReady = health.ok;
        } catch { /* wait for the local server */ }
      }
      if (healthReady && inspectorUrl) break;
      await sleep(100);
    }
    if (!healthReady || !inspectorUrl) throw new Error("Disposable backend or its local inspector did not become ready.");
    const startupMs = performance.now() - bootStarted;
    inspector = createInspectorClient(inspectorUrl);
    await inspector.connected;

    const paths = await sitemapPaths(origin, "sitemap.xml");
    const shows = paths.filter((route) => route.startsWith("/shows/"));
    const collections = paths.filter((route) => route.startsWith("/collections/"));
    const browse = [...shows, ...collections];
    const searches = ["/?q=sci-fi", "/?q=impact", "/collections?q=horror", "/creators?q=audio", "/?q=%C3%A9", "/?q=unknown-show"];
    const mixed = [...browse.slice(0, 120), ...searches, "/", "/sitemap.xml", "/data/search-index.json"];
    const pool = config.profile === "browse" ? browse : config.profile === "search" ? searches : config.profile === "crawler" ? paths : mixed;
    const requestCount = config.requests === 0 ? pool.length : config.requests;
    const statuses = {};
    const failures = [];
    const routes = Array.from({ length: requestCount }, (_, index) => pool[index % pool.length]);
    const baseline = await inspector.snapshot();
    const loadSamples = [];
    if (config.cpuProfile) await inspector.startCpuProfile();
    let sampling = false;
    loadSampler = setInterval(async () => {
      if (sampling) return;
      sampling = true;
      try { loadSamples.push(await inspector.snapshot()); } catch { /* final phase samples remain authoritative */ }
      sampling = false;
    }, 1000);
    loadSampler.unref();
    const loadStarted = performance.now();
    let next = 0;
    async function worker() {
      while (next < routes.length) {
        const route = routes[next++];
        try {
          const response = await fetch(`${origin}${route}`, { signal: AbortSignal.timeout(15_000) });
          await response.arrayBuffer();
          statuses[response.status] = (statuses[response.status] || 0) + 1;
          if (!response.ok) failures.push(`${route} (${response.status})`);
        } catch {
          statuses.networkError = (statuses.networkError || 0) + 1;
          failures.push(`${route} (network error)`);
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(config.concurrency, routes.length) }, worker));
    const loadElapsedMs = performance.now() - loadStarted;
    clearInterval(loadSampler);
    const cpuProfile = config.cpuProfile ? await inspector.stopCpuProfile() : null;
    const afterLoad = await inspector.snapshot();

    const idleSamples = [];
    const idleStarted = performance.now();
    while (performance.now() - idleStarted < config.idleSeconds * 1000) {
      await sleep(Math.min(5000, Math.max(1, config.idleSeconds * 1000 - (performance.now() - idleStarted))));
      idleSamples.push(await inspector.snapshot());
    }
    const beforeForcedGc = await inspector.snapshot();
    await inspector.collectGarbage();
    await sleep(150);
    const afterForcedGc = await inspector.snapshot();
    const postGcIdleSamples = [];
    const postGcIdleStarted = performance.now();
    while (performance.now() - postGcIdleStarted < config.idleSeconds * 1000) {
      await sleep(Math.min(5000, Math.max(1, config.idleSeconds * 1000 - (performance.now() - postGcIdleStarted))));
      postGcIdleSamples.push(await inspector.snapshot());
    }

    console.log(JSON.stringify({
      profile: config.profile,
      catalogueRoutes: paths.length,
      concurrency: config.concurrency,
      requests: requestCount,
      startupMs: +startupMs.toFixed(1),
      loadElapsedMs: +loadElapsedMs.toFixed(1),
      idleSeconds: config.idleSeconds,
      statuses,
      failures: failures.slice(0, 30),
      cpuProfile,
      memory: { baseline, loadSamples, afterLoad, idleSamples, beforeForcedGc, afterForcedGc, postGcIdleSamples },
    }));
    if (failures.length) process.exitCode = 1;
  } catch (error) {
    const detail = childErrors ? ` ${childErrors.trim().split("\n").at(-1)}` : "";
    throw new Error(`${error.message}${detail}`);
  } finally {
    clearInterval(loadSampler);
    inspector?.close();
    server.kill("SIGTERM");
    await new Promise((resolve) => {
      if (server.exitCode !== null) return resolve();
      server.once("exit", resolve);
      setTimeout(() => { server.kill("SIGKILL"); resolve(); }, 5000).unref();
    });
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

if (require.main === module) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { main, parseArgs, summarizeCpuProfile };

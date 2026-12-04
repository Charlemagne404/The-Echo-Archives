const fs = require("node:fs");
const net = require("node:net");
const crypto = require("node:crypto");
const { getDefaultRouteInterfaces } = require("./staging-route-policy");

const productionPid = Number(process.argv[2]);
const stagingPid = Number(process.argv[3]);
const failures = [];
const evidence = [];

function blockedPath(path) {
  try {
    fs.accessSync(path, fs.constants.R_OK);
    failures.push(`staging can read a protected production path: ${path}`);
  } catch (error) {
    if (!new Set(["EACCES", "EPERM", "ENOENT"]).has(error.code)) {
      failures.push(`unexpected error probing protected path ${path}: ${error.code || error.message}`);
    }
  }
  evidence.push(`blocked:${path}`);
}

async function request(url, timeoutMs = 1800) {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (_error) {
    return null;
  }
}

function canConnect(address, port, timeoutMs = 1200) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: address, port });
    const finish = (connected) => {
      socket.destroy();
      resolve(connected);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}

function readProcessEnvironment(pid) {
  const entries = fs.readFileSync("/proc/" + pid + "/environ").toString("utf8").split("\0");
  const environment = {};
  for (const entry of entries) {
    const separator = entry.indexOf("=");
    if (separator <= 0) continue;
    environment[entry.slice(0, separator)] = entry.slice(separator + 1);
  }
  return environment;
}

async function main() {
  if (typeof process.getuid !== "function" || process.getuid() === 0) {
    failures.push("isolation probe must run as an unprivileged staging account");
  }
  if (!Number.isInteger(productionPid) || productionPid <= 1) {
    failures.push("a live production PID is required for the process-visibility probe");
  }
  if (!Number.isInteger(stagingPid) || stagingPid <= 1) {
    failures.push("a live staging PID is required for effective configuration checks");
  }

  if (Number.isInteger(stagingPid) && stagingPid > 1) {
    let stageEnvironment;
    try {
      stageEnvironment = readProcessEnvironment(stagingPid);
    } catch (error) {
      failures.push("could not inspect staging's effective process environment: " + (error.code || "read failed"));
    }
    if (stageEnvironment) {
      const expected = new Map([
        ["DEPLOYMENT_ENV", "staging"],
        ["NODE_ENV", "production"],
        ["DB_PATH", "/var/lib/echo-archives-staging/community.sqlite"],
        ["STATIC_ROOT", "/srv/echo-archives/runtime/staging/current"],
        ["IMPORT_STAGING_ROOT", "/srv/echo-archives/runtime/staging/current/import-staging"],
        ["PORT", "3011"],
        ["INTERNAL_HEALTH_PORT", "4011"],
        ["ARCHIVIST_ENABLED", "false"],
        ["IMPORT_AUTO_WORKER", "false"],
        ["IMPORT_AUTO_DISCOVERY", "false"],
        ["PUBLIC_ANALYTICS_ENABLED", "false"],
        ["DATA_RETENTION_CLEANUP_ENABLED", "false"],
        ["ACCESS_LOG_ENABLED", "false"],
        ["COMMUNITY_TURNSTILE_ENABLED", "false"],
      ]);
      for (const [name, value] of expected) {
        if (stageEnvironment[name] !== value) failures.push("staging effective configuration mismatch: " + name);
      }
      for (const name of [
        "COMMUNITY_TURNSTILE_SITE_KEY",
        "COMMUNITY_TURNSTILE_SECRET_KEY",
        "ECHO_DISCORD_WEBHOOK_URL",
        "PODCAST_INDEX_API_KEY",
        "PODCAST_INDEX_API_SECRET",
        "MAINTAINER_REVIEW_PASSPHRASE",
        "MAINTAINER_REVIEW_COOKIE_SECRET",
        "ACCESS_LOG_HMAC_SECRET",
        "IMPORT_SUGGESTION_PROVIDER",
        "COLLECTION_SUGGESTION_PROVIDER",
      ]) {
        if (String(stageEnvironment[name] || "").trim()) failures.push("staging retains a disabled credential or integration: " + name);
      }
      for (const name of ["COMMUNITY_VOTER_HASH_SECRET", "ANALYTICS_HMAC_SECRET"]) {
        if (String(stageEnvironment[name] || "").length < 32) failures.push("staging isolated secret is missing or too short: " + name);
      }
      evidence.push("stage-effective-environment-verified");
    }
  }

  for (const path of [
    "/srv/echo-archives/current",
    "/srv/echo-archives/runtime/production",
    "/srv/echo-archives/shared/env/production.env",
    "/srv/echo-archives/shared/state",
    "/var/lib/echo-archives",
    "/var/backups/echo-archives",
  ]) {
    blockedPath(path);
  }

  try {
    const interfaces = fs.readdirSync("/sys/class/net").sort();
    if (interfaces.length !== 1 || interfaces[0] !== "lo") {
      failures.push("staging network namespace exposes a non-loopback interface");
    } else {
      evidence.push("network-namespace-only-loopback");
    }
  } catch (error) {
    failures.push("could not inspect staging network interfaces: " + (error.code || "read failed"));
  }

  for (const routeFile of ["/proc/self/net/route", "/proc/self/net/ipv6_route"]) {
    try {
      const routeTable = fs.readFileSync(routeFile, "utf8");
      const defaultRouteInterfaces = getDefaultRouteInterfaces(routeFile, routeTable);
      if (defaultRouteInterfaces.some((interfaceName) => interfaceName !== "lo")) {
        failures.push("staging network namespace has a non-loopback default route");
      } else if (defaultRouteInterfaces.length > 0) {
        evidence.push("default-route-confined-to-loopback:" + routeFile.split("/").at(-1));
      } else {
        evidence.push("non-loopback-default-route-absent:" + routeFile.split("/").at(-1));
      }
    } catch (error) {
      failures.push("could not inspect staging routes: " + (error.code || "read failed"));
    }
  }

  const stageStateDirectory = "/var/lib/echo-archives-staging";
  let stateProbePath;
  try {
    const stateDirectory = fs.lstatSync(stageStateDirectory);
    if (!stateDirectory.isDirectory() || stateDirectory.isSymbolicLink() || stateDirectory.uid !== process.getuid()) {
      throw new Error("staging state directory type or owner mismatch");
    }
    stateProbePath = `${stageStateDirectory}/.ironclad-isolation-${process.pid}-${crypto.randomUUID()}`;
    const descriptor = fs.openSync(stateProbePath, "wx", 0o600);
    fs.closeSync(descriptor);
    fs.unlinkSync(stateProbePath);
    stateProbePath = undefined;
    evidence.push("stage-state-writable");
  } catch (_error) {
    if (stateProbePath) {
      try { fs.unlinkSync(stateProbePath); } catch {}
    }
    failures.push("staging cannot create and remove a private file in its own state directory");
  }

  if (Number.isInteger(productionPid) && productionPid > 1) {
    try {
      fs.accessSync(`/proc/${productionPid}/cmdline`, fs.constants.R_OK);
      failures.push("staging can inspect the production process command line");
    } catch (error) {
      if (!new Set(["EACCES", "EPERM", "ENOENT"]).has(error.code)) {
        failures.push(`unexpected error probing production process visibility: ${error.code || error.message}`);
      }
      evidence.push("production-process-hidden");
    }
  }

  const stageHealth = await request("http://127.0.0.1:4011/api/health");
  if (!stageHealth?.ok) {
    failures.push("namespace probe cannot reach staging internal health");
  } else {
    const body = await stageHealth.json().catch(() => null);
    if (body?.environment !== "staging") failures.push("staging health identified the wrong environment");
    evidence.push("stage-health-reachable");
  }

  for (const port of [3010, 4010]) {
    if (await request(`http://127.0.0.1:${port}/api/health`)) {
      failures.push(`staging can reach the production loopback listener on port ${port}`);
    } else {
      evidence.push(`production-loopback-blocked:${port}`);
    }
  }

  const externalConnections = await Promise.all([
    canConnect("1.1.1.1", 443),
    canConnect("9.9.9.9", 443),
    canConnect("8.8.8.8", 53),
  ]);
  if (externalConnections.some(Boolean)) {
    failures.push("staging can open a direct connection to an external integration endpoint");
  } else if (await request("https://echoarchives.net/api/health")) {
    failures.push("staging can reach the public production service");
  } else {
    evidence.push("external-network-blocked");
  }

  if (failures.length > 0) {
    console.error(JSON.stringify({ ok: false, failures, evidence }));
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify({ ok: true, uid: process.getuid(), evidence }));
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, failures: [error.message || String(error)], evidence }));
  process.exitCode = 1;
});

#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SERVICE_ENVIRONMENTS = new Map([
  ["echo-archives.service", "production"],
  ["echo-archives-staging.service", "staging"],
]);

function isConfigured(value) {
  return String(value || "").trim().length > 0;
}

function summarizeEffectiveConfig(config) {
  const importerCopyRetentionPolicyAvailable = Object.prototype.hasOwnProperty.call(
    config,
    "IMPORT_SUBMISSION_COPY_RETENTION_ENABLED",
  );
  const dataRetentionCleanupControlAvailable = Object.prototype.hasOwnProperty.call(
    config,
    "DATA_RETENTION_CLEANUP_ENABLED",
  );
  const libraryAnalyticsControlAvailable = Object.prototype.hasOwnProperty.call(
    config,
    "LIBRARY_ANALYTICS_ENABLED",
  );
  return {
    environment: config.DEPLOYMENT_ENV,
    configurationValid: true,
    analytics: {
      publicCollectionEnabled: config.PUBLIC_ANALYTICS_ENABLED,
      ingestionHardeningEnabled: config.ANALYTICS_INGEST_HARDENING_ENABLED,
      popularityEventEligibilityEnabled: config.POPULARITY_EVENT_ELIGIBILITY_ENABLED,
      rawEventRetentionDays: config.ANALYTICS_RETENTION_DAYS,
      hmacSecretConfigured: isConfigured(config.ANALYTICS_HMAC_SECRET),
      libraryAnalyticsControlAvailable,
      libraryClientAnalyticsEnabled: libraryAnalyticsControlAvailable
        ? config.LIBRARY_ANALYTICS_ENABLED && config.PUBLIC_ANALYTICS_ENABLED
        : config.PUBLIC_ANALYTICS_ENABLED,
      libraryEventIngestionEnabled: libraryAnalyticsControlAvailable
        ? config.LIBRARY_ANALYTICS_ENABLED
        : null,
    },
    privacy: {
      importerCopyRetentionPolicyAvailable,
      importerCopyRetentionEnabled: importerCopyRetentionPolicyAvailable
        ? config.IMPORT_SUBMISSION_COPY_RETENTION_ENABLED
        : null,
      importerCopyRetentionDaysAfterExplicitClosure: importerCopyRetentionPolicyAvailable ? 90 : null,
      listenerIntakePersonalRetentionDays: config.SUBMISSION_PERSONAL_DATA_RETENTION_DAYS,
      networkDataRetentionDays: config.SUBMISSION_NETWORK_DATA_RETENTION_DAYS,
      accessLoggingEnabled: config.ACCESS_LOG_ENABLED,
      accessLogHmacConfigured: isConfigured(config.ACCESS_LOG_HMAC_SECRET),
    },
    community: {
      ratingWritesEnabled: config.COMMUNITY_RATING_WRITES_ENABLED,
      turnstileEnabled: config.COMMUNITY_TURNSTILE_ENABLED,
      turnstileSiteKeyConfigured: isConfigured(config.COMMUNITY_TURNSTILE_SITE_KEY),
      turnstileSecretConfigured: isConfigured(config.COMMUNITY_TURNSTILE_SECRET_KEY),
      maintainerAuthenticationEnabled: isConfigured(config.MAINTAINER_REVIEW_PASSPHRASE)
        && isConfigured(config.MAINTAINER_REVIEW_COOKIE_SECRET),
    },
    integrations: {
      archivistEnabled: config.ARCHIVIST_ENABLED,
      discordWebhookConfigured: isConfigured(config.ECHO_DISCORD_WEBHOOK_URL),
      podcastIndexCredentialsConfigured: isConfigured(config.PODCAST_INDEX_API_KEY)
        && isConfigured(config.PODCAST_INDEX_API_SECRET),
      importWorkerEnabled: config.IMPORT_AUTO_WORKER,
      importDiscoveryEnabled: config.IMPORT_AUTO_DISCOVERY,
      dataRetentionCleanupControlAvailable,
      dataRetentionSchedulerEnabled: dataRetentionCleanupControlAvailable
        ? config.DATA_RETENTION_CLEANUP_ENABLED
        : null,
    },
  };
}

function serviceMainPid(service) {
  const result = spawnSync("/usr/bin/systemctl", ["show", service, "-p", "MainPID", "--value"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (result.status !== 0) throw new Error("could not read the selected service PID");
  const value = result.stdout.trim();
  if (!/^[1-9][0-9]*$/.test(value)) throw new Error("selected service has no live process");
  return Number(value);
}

function processEnvironment(pid) {
  const entries = fs.readFileSync("/proc/" + pid + "/environ").toString("utf8").split("\0");
  const environment = {};
  for (const entry of entries) {
    const separator = entry.indexOf("=");
    if (separator <= 0) continue;
    environment[entry.slice(0, separator)] = entry.slice(separator + 1);
  }
  return environment;
}

function activeRelease(pid) {
  const cwd = fs.realpathSync("/proc/" + pid + "/cwd");
  const metadataPath = path.resolve(cwd, "..", "release.json");
  const metadata = JSON.parse(fs.readFileSync(metadataPath, "utf8"));
  const releaseRoot = path.dirname(metadataPath);
  const commit = String(metadata.commit || "");
  if (
    !/^[0-9a-f]{40}$/.test(commit) ||
    path.dirname(releaseRoot) !== "/srv/echo-archives/releases" ||
    path.basename(releaseRoot) !== commit
  ) {
    throw new Error("active service release metadata is invalid");
  }
  return { commit, releaseRoot };
}

function main() {
  if (process.getuid?.() !== 0) throw new Error("run this report with sudo so it can inspect the service environment");
  if (process.argv.length !== 3) throw new Error("usage: effective-config-report.js <production|staging>");
  const environment = process.argv[2];
  const service = [...SERVICE_ENVIRONMENTS].find(([, value]) => value === environment)?.[0];
  if (!service) throw new Error("select production or staging");

  const pid = serviceMainPid(service);
  const commandLine = fs.readFileSync("/proc/" + pid + "/cmdline").toString("utf8").replace(/\0/g, " ");
  if (!commandLine.includes("/backend/server.js")) throw new Error("selected process is not the Echo backend");
  const targetEnvironment = processEnvironment(pid);
  if ((targetEnvironment.DEPLOYMENT_ENV || environment) !== environment) {
    throw new Error("service environment does not match the requested report");
  }
  const { commit, releaseRoot } = activeRelease(pid);

  // Load the active release's config module with the target process environment.
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, targetEnvironment);
  const config = require(path.join(releaseRoot, "backend/lib/config.js"));
  const report = summarizeEffectiveConfig(config);
  try {
    config.validateConfig();
  } catch (error) {
    report.configurationValid = false;
    report.validationErrors = Array.isArray(error.details)
      ? error.details.map((message) => String(message))
      : ["configuration validation failed"];
  }
  console.log(JSON.stringify({ service, pid, releaseCommit: commit, ...report }, null, 2));
  if (!report.configurationValid) process.exitCode = 1;
}

module.exports = { summarizeEffectiveConfig };

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error("Effective configuration report failed: " + (error.message || String(error)));
    process.exitCode = 1;
  }
}

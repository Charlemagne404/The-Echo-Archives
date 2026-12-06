const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const backendRoot = path.resolve(__dirname, "..");

function runConfig(envOverrides = {}, source = "const c=require('./lib/config'); c.validateConfig(c);") {
  const env = {
    ...process.env,
    NODE_ENV: "production",
    SITE_URL: "https://echo.example.com",
    DB_PATH: path.join(backendRoot, "data", "test.sqlite"),
    COMMUNITY_RATING_WRITES_ENABLED: "false",
    COMMUNITY_TURNSTILE_ENABLED: "false",
    COMMUNITY_TURNSTILE_SITE_KEY: "",
    COMMUNITY_TURNSTILE_SECRET_KEY: "",
    COMMUNITY_VOTER_HASH_SECRET: "",
    MAINTAINER_REVIEW_PASSPHRASE: "",
    MAINTAINER_REVIEW_COOKIE_SECRET: "",
    ACCESS_LOG_ENABLED: "false",
    ACCESS_LOG_HMAC_SECRET: "",
    ANALYTICS_HMAC_SECRET: "test-production-analytics-secret-value-123456789",
    ...envOverrides,
  };
  Object.keys(env).forEach((key) => {
    if (env[key] === undefined) delete env[key];
  });
  return spawnSync(process.execPath, ["-e", source], {
    cwd: backendRoot,
    env,
    encoding: "utf8",
  });
}

test("production defaults community rating writes to read-only", () => {
  const result = runConfig(
    { COMMUNITY_RATING_WRITES_ENABLED: undefined },
    "const c=require('./lib/config'); c.validateConfig(c); process.stdout.write(JSON.stringify({writes:c.COMMUNITY_RATING_WRITES_ENABLED,host:c.HOST}));",
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { writes: false, host: "127.0.0.1" });
});

test("public analytics collection flag is available to runtime configuration", () => {
  const disabled = runConfig(
    { PUBLIC_ANALYTICS_ENABLED: "false" },
    "const c=require('./lib/config'); c.validateConfig(c); process.stdout.write(String(c.PUBLIC_ANALYTICS_ENABLED));",
  );
  assert.equal(disabled.status, 0, disabled.stderr);
  assert.equal(disabled.stdout, "false");

  const enabled = runConfig(
    { PUBLIC_ANALYTICS_ENABLED: "true" },
    "const c=require('./lib/config'); c.validateConfig(c); process.stdout.write(String(c.PUBLIC_ANALYTICS_ENABLED));",
  );
  assert.equal(enabled.status, 0, enabled.stderr);
  assert.equal(enabled.stdout, "true");
});

test("Library analytics fail closed by default and staging cannot enable them", () => {
  const disabled = runConfig(
    { LIBRARY_ANALYTICS_ENABLED: undefined },
    "const c=require('./lib/config'); c.validateConfig(c); process.stdout.write(String(c.LIBRARY_ANALYTICS_ENABLED));",
  );
  assert.equal(disabled.status, 0, disabled.stderr);
  assert.equal(disabled.stdout, "false");

  const staging = runConfig({
    DEPLOYMENT_ENV: "staging",
    SITE_URL: "http://127.0.0.1:3011",
    DB_PATH: path.join(backendRoot, "data", "staging-test.sqlite"),
    COMMUNITY_RATING_WRITES_ENABLED: "true",
    COMMUNITY_TURNSTILE_ENABLED: "false",
    COMMUNITY_VOTER_HASH_SECRET: "a-stable-staging-voter-secret-123456789",
    LIBRARY_ANALYTICS_ENABLED: "true",
  });
  assert.equal(staging.status, 1);
  assert.match(staging.stderr, /Staging must not ingest Library analytics/);
});

test("Archivist is disabled by default and can be explicitly enabled", () => {
  const disabled = runConfig(
    { ARCHIVIST_ENABLED: undefined },
    "const c=require('./lib/config'); c.validateConfig(c); process.stdout.write(String(c.ARCHIVIST_ENABLED));",
  );
  assert.equal(disabled.status, 0, disabled.stderr);
  assert.equal(disabled.stdout, "false");

  const enabled = runConfig(
    { ARCHIVIST_ENABLED: "true" },
    "const c=require('./lib/config'); c.validateConfig(c); process.stdout.write(String(c.ARCHIVIST_ENABLED));",
  );
  assert.equal(enabled.status, 0, enabled.stderr);
  assert.equal(enabled.stdout, "true");
});

test("production configuration rejects non-origin SITE_URL and incomplete maintainer auth", () => {
  const invalidOrigin = runConfig({ SITE_URL: "https://echo.example.com/archive?preview=1" });
  assert.equal(invalidOrigin.status, 1);
  assert.match(invalidOrigin.stderr, /public origin/i);

  const incompleteAuth = runConfig({ MAINTAINER_REVIEW_PASSPHRASE: "long-enough-passphrase" });
  assert.equal(incompleteAuth.status, 1);
  assert.match(incompleteAuth.stderr, /must be configured together/i);
});

test("staging configuration permits isolated rating writes without production Turnstile", () => {
  const result = runConfig({
    DEPLOYMENT_ENV: "staging",
    SITE_URL: "http://127.0.0.1:3011",
    DB_PATH: path.join(backendRoot, "data", "staging-test.sqlite"),
    COMMUNITY_RATING_WRITES_ENABLED: "true",
    COMMUNITY_TURNSTILE_ENABLED: "false",
    COMMUNITY_VOTER_HASH_SECRET: "a-stable-staging-voter-secret-123456789",
  }, "const c=require('./lib/config'); c.validateConfig(c); process.stdout.write(JSON.stringify({environment:c.DEPLOYMENT_ENV,staging:c.IS_STAGING,writes:c.COMMUNITY_RATING_WRITES_ENABLED}));");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { environment: "staging", staging: true, writes: true });
});

test("staging retention cleanup defaults off and rejects an enabled override", () => {
  const disabled = runConfig({
    DEPLOYMENT_ENV: "staging",
    SITE_URL: "http://127.0.0.1:3011",
    DB_PATH: path.join(backendRoot, "data", "staging-test.sqlite"),
    COMMUNITY_RATING_WRITES_ENABLED: "true",
    COMMUNITY_TURNSTILE_ENABLED: "false",
    COMMUNITY_VOTER_HASH_SECRET: "a-stable-staging-voter-secret-123456789",
    DATA_RETENTION_CLEANUP_ENABLED: undefined,
  }, "const c=require('./lib/config'); c.validateConfig(c); process.stdout.write(String(c.DATA_RETENTION_CLEANUP_ENABLED));");
  assert.equal(disabled.status, 0, disabled.stderr);
  assert.equal(disabled.stdout, "false");

  const enabled = runConfig({
    DEPLOYMENT_ENV: "staging",
    SITE_URL: "http://127.0.0.1:3011",
    DB_PATH: path.join(backendRoot, "data", "staging-test.sqlite"),
    COMMUNITY_RATING_WRITES_ENABLED: "true",
    COMMUNITY_TURNSTILE_ENABLED: "false",
    COMMUNITY_VOTER_HASH_SECRET: "a-stable-staging-voter-secret-123456789",
    DATA_RETENTION_CLEANUP_ENABLED: "true",
  });
  assert.equal(enabled.status, 1);
  assert.match(enabled.stderr, /Staging must not run scheduled data-retention cleanup/i);
});

test("production data-retention cleanup retains its existing default", () => {
  const result = runConfig(
    { DATA_RETENTION_CLEANUP_ENABLED: undefined },
    "const c=require('./lib/config'); c.validateConfig(c); process.stdout.write(String(c.DATA_RETENTION_CLEANUP_ENABLED));",
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "true");
});

test("staging may use a loopback HTTP origin but not a public HTTP origin", () => {
  const privateOrigin = runConfig({
    DEPLOYMENT_ENV: "staging",
    SITE_URL: "http://127.0.0.1:3011",
    DB_PATH: path.join(backendRoot, "data", "staging-test.sqlite"),
    COMMUNITY_RATING_WRITES_ENABLED: "true",
    COMMUNITY_TURNSTILE_ENABLED: "false",
    COMMUNITY_VOTER_HASH_SECRET: "a-stable-staging-voter-secret-123456789",
  });
  assert.equal(privateOrigin.status, 0, privateOrigin.stderr);

  const publicHttp = runConfig({
    DEPLOYMENT_ENV: "staging",
    SITE_URL: "http://staging.example.test:3011",
    DB_PATH: path.join(backendRoot, "data", "staging-test.sqlite"),
    COMMUNITY_RATING_WRITES_ENABLED: "true",
    COMMUNITY_TURNSTILE_ENABLED: "false",
    COMMUNITY_VOTER_HASH_SECRET: "a-stable-staging-voter-secret-123456789",
  });
  assert.equal(publicHttp.status, 1);
  assert.match(publicHttp.stderr, /private loopback origin/i);
});

test("production rating writes require complete Turnstile and voter-secret configuration", () => {
  const incomplete = runConfig({ COMMUNITY_RATING_WRITES_ENABLED: "true" });
  assert.equal(incomplete.status, 1);
  assert.match(incomplete.stderr, /Turnstile/i);
  assert.match(incomplete.stderr, /VOTER_HASH_SECRET/i);

  const valid = runConfig({
    COMMUNITY_RATING_WRITES_ENABLED: "true",
    COMMUNITY_TURNSTILE_ENABLED: "true",
    COMMUNITY_TURNSTILE_SITE_KEY: "site-key",
    COMMUNITY_TURNSTILE_SECRET_KEY: "secret-key",
    COMMUNITY_VOTER_HASH_SECRET: "a-stable-production-voter-secret-123456789",
  });
  assert.equal(valid.status, 0, valid.stderr);
});

test("production config warnings identify a missing maintainer review path", () => {
  const result = runConfig(
    {},
    "const c=require('./lib/config'); c.validateConfig(c); process.stdout.write(c.getConfigWarnings(c).join('\\n'));",
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /submissions cannot be reviewed/i);
});

test("access observability requires a private HMAC secret when enabled", () => {
  const missing = runConfig({ ACCESS_LOG_ENABLED: "true" });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /ACCESS_LOG_HMAC_SECRET/);

  const valid = runConfig({
    ACCESS_LOG_ENABLED: "true",
    ACCESS_LOG_HMAC_SECRET: "test-production-log-secret-value-123456789",
  });
  assert.equal(valid.status, 0, valid.stderr);
});

test("production analytics requires a stable private HMAC secret", () => {
  const missing = runConfig({ ANALYTICS_HMAC_SECRET: "" });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /ANALYTICS_HMAC_SECRET/);

  const placeholder = runConfig({ ANALYTICS_HMAC_SECRET: "REPLACE_WITH_A_RANDOM_32_PLUS_CHARACTER_SECRET" });
  assert.equal(placeholder.status, 1);
  assert.match(placeholder.stderr, /ANALYTICS_HMAC_SECRET/);
});

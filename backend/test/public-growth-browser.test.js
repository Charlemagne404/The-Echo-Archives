const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const test = require("node:test");
const { chromium } = require("playwright");
const { Client, StreamableHTTPClientTransport } = require("@modelcontextprotocol/client");
const { findFreePort } = require("./helpers/free-port");
const { createVisibleStaticRoot } = require("./helpers/visible-static-root");

const projectRoot = path.resolve(__dirname, "..");
const siteRoot = path.resolve(projectRoot, "..");

async function waitForServer(url, serverProcess, getOutput, timeoutMs = 60_000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (serverProcess.exitCode !== null || serverProcess.signalCode !== null) {
      throw new Error(`Growth smoke server exited before becoming healthy.\n${getOutput()}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) return;
    } catch (_error) {
      // Keep waiting while the isolated server starts.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Timed out waiting for ${url}.\n${getOutput()}`);
}

async function startServer() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "echo-growth-browser-"));
  const staticRoot = createVisibleStaticRoot(tempDir, siteRoot);
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const serverProcess = spawn(process.execPath, ["server.js"], {
    cwd: projectRoot,
    env: {
      ...process.env,
      PORT: String(port),
      SERVE_STATIC: "true",
      STATIC_ROOT: staticRoot,
      DB_PATH: path.join(tempDir, "community.sqlite"),
      SITE_URL: baseUrl,
      NODE_ENV: "test",
      DEPLOYMENT_ENV: "development",
      PUBLIC_ANALYTICS_ENABLED: "false",
      COMMUNITY_RATING_WRITES_ENABLED: "false",
      OLLAMA_URL: "http://127.0.0.1:9/api/generate",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  const capture = (chunk) => { output = `${output}${chunk.toString("utf8")}`.slice(-8192); };
  serverProcess.stdout?.on("data", capture);
  serverProcess.stderr?.on("data", capture);
  const context = { baseUrl, output: () => output, serverProcess, tempDir };
  try {
    await waitForServer(`${baseUrl}/api/health`, serverProcess, context.output);
    return context;
  } catch (error) {
    await stopServer(context);
    throw error;
  }
}

async function stopServer(context) {
  if (context?.serverProcess && context.serverProcess.exitCode === null && context.serverProcess.signalCode === null) {
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        context.serverProcess.kill("SIGKILL");
        resolve();
      }, 5_000);
      timer.unref();
      context.serverProcess.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      context.serverProcess.kill("SIGTERM");
    });
  }
  if (context?.tempDir) fs.rmSync(context.tempDir, { recursive: true, force: true });
}

test("growth pages, embeds, and public transports work at desktop and mobile widths", async (t) => {
  const context = await startServer();
  const browser = await chromium.launch({ headless: true });
  t.after(async () => {
    await browser.close();
    await stopServer(context);
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  const listResponse = await fetch(`${context.baseUrl}/api/v1/shows?limit=1`);
  assert.equal(listResponse.status, 200);
  const firstShow = (await listResponse.json()).data[0];
  assert.ok(firstShow?.id);
  assert.equal((await fetch(`${context.baseUrl}/feeds/new-shows.xml`)).status, 200);
  assert.equal((await fetch(`${context.baseUrl}/exports/opml/all-shows.opml`)).status, 200);
  assert.equal((await fetch(`${context.baseUrl}/embed/show/${firstShow.id}`)).status, 200);

  const mcpClient = new Client({ name: "echo-growth-browser-check", version: "1.0.0", versionNegotiation: { mode: { pin: "2026-07-28" } } });
  await mcpClient.connect(new StreamableHTTPClientTransport(new URL(`${context.baseUrl}/mcp`)));
  const overviewResult = await mcpClient.callTool({ name: "get_archive_overview", arguments: {} });
  const overview = overviewResult.structuredContent || JSON.parse(overviewResult.content[0].text);
  assert.ok(overview.catalogue.publishedShows > 0);
  await mcpClient.close();

  await page.goto(context.baseUrl, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelectorAll("#podcast-grid .podcast-card").length > 0, null, { timeout: 20_000 });
  const screenshotPath = path.join(context.tempDir, "echo-browse-desktop.png");
  await page.screenshot({ path: screenshotPath, animations: "disabled" });
  assert.ok(fs.statSync(screenshotPath).size > 100_000, "press screenshot should contain a full-quality browse capture");
  const pressAssetPath = path.join(siteRoot, "images", "press", "echo-browse-desktop.png");
  assert.ok(fs.statSync(pressAssetPath).size > 100_000, "press page should ship a full-quality browse screenshot");

  const pageHeadings = new Map([
    ["/developers", "Build with The Echo Archives"],
    ["/research", "Explore the archive’s shape"],
    ["/press", "The Echo Archives"],
  ]);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    for (const [route, heading] of pageHeadings) {
      await page.goto(`${context.baseUrl}${route}`, { waitUntil: "networkidle" });
      assert.equal((await page.locator("h1").first().innerText()).trim(), heading);
      const layout = await page.evaluate(() => ({
        documentWidth: document.documentElement.scrollWidth,
        viewportWidth: window.innerWidth,
      }));
      assert.ok(layout.documentWidth <= layout.viewportWidth + 1, `${route} overflows at ${width}px: ${JSON.stringify(layout)}`);
      if (route === "/research") {
        await page.locator("#entityGraphStatus[data-ready='true']").waitFor({ state: "visible", timeout: 15_000 });
        assert.ok(await page.locator("#entitySelect option").count() > 0);
      }
      if (route === "/press") {
        const screenshot = page.locator(".press-screenshot-card img");
        await screenshot.scrollIntoViewIfNeeded();
        await page.waitForFunction(() => {
          const image = document.querySelector(".press-screenshot-card img");
          return Boolean(image && image.complete && image.naturalWidth > 0);
        }, null, { timeout: 15_000 });
      }
    }
  }

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${context.baseUrl}/developers#creator-sharing`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelectorAll("#embedRecordOptions option").length > 0, null, { timeout: 15_000 });
  const firstTitle = await page.locator("#embedRecordOptions option").first().getAttribute("value");
  assert.ok(firstTitle);
  await page.locator("#embedRecord").fill(firstTitle);
  await page.waitForFunction(() => document.querySelector("#embedCode").value.includes("/embed/show/"), null, { timeout: 15_000 });
  const iframeCode = await page.locator("#embedCode").inputValue();
  assert.match(iframeCode, /sandbox=/);
  assert.match(iframeCode, /referrerpolicy=/);
  await page.waitForFunction(() => document.querySelector("#embedPreview").getAttribute("src")?.includes("/embed/show/"), null, { timeout: 15_000 });
  await page.frameLocator("#embedPreview").locator("body").waitFor({ state: "visible", timeout: 15_000 });
  assert.match(await page.frameLocator("#embedPreview").locator("body").innerText(), /Echo Archives/);
  await page.locator("#embedAttribution").uncheck();
  await page.waitForFunction(() => document.querySelector("#embedCode").value.includes("attribution=off"), null, { timeout: 15_000 });

  assert.deepEqual(pageErrors, [], `browser page errors: ${pageErrors.join("; ")}`);
});

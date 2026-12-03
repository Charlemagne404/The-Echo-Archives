const express = require("express");
const { hostHeaderValidation, originValidation } = require("@modelcontextprotocol/express");
const { toNodeHandler } = require("@modelcontextprotocol/node");
const { createPublicMcpHandler } = require("../mcp-server");

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function createMcpRouter({ discovery, siteUrl, rateLimiter, localDevelopment = false } = {}) {
  if (!discovery || typeof siteUrl !== "string") {
    throw new TypeError("The MCP route requires public discovery and the canonical site URL.");
  }
  const siteOrigin = new URL(siteUrl).origin;
  const hostname = new URL(siteUrl).hostname;
  const localHost = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname);
  const allowedHostnames = unique([hostname, ...(localHost || localDevelopment ? ["localhost", "127.0.0.1", "[::1]"] : [])]);
  const allowedOrigins = unique([siteOrigin]);
  const handler = toNodeHandler(createPublicMcpHandler(discovery), {
    maxRequestBodySize: 24 * 1024,
    onerror: (error) => console.error(JSON.stringify({ level: "error", event: "public_mcp_adapter_error", message: error.message })),
  });
  const router = express.Router();

  router.use((_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive" });
    next();
  });
  router.use(hostHeaderValidation(allowedHostnames));
  router.use(originValidation(allowedHostnames));
  router.use((req, res, next) => {
    const origin = req.get("Origin");
    let allowedOrigin = !origin || allowedOrigins.includes(origin);
    if (origin && !allowedOrigin && localDevelopment) {
      try {
        const parsedOrigin = new URL(origin);
        allowedOrigin = parsedOrigin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsedOrigin.hostname);
      } catch (_error) {
        allowedOrigin = false;
      }
    }
    if (!allowedOrigin) {
      res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive" });
      return res.status(403).type("text/plain").send("Origin is not allowed for the Echo Archives MCP endpoint.");
    }
    if (origin) {
      res.set({
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Accept, Content-Type, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID",
        "Access-Control-Expose-Headers": "MCP-Protocol-Version, MCP-Session-Id, Retry-After",
        "Access-Control-Max-Age": "600",
        Vary: "Origin",
      });
    }
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow, noarchive" });
    if (req.method === "OPTIONS") return res.status(204).set("Allow", "POST, OPTIONS").end();
    return next();
  });
  if (typeof rateLimiter === "function") router.use(rateLimiter);
  router.all("/", (req, res) => handler(req, res, req.body));
  router.use((req, res) => res.status(404).set("Cache-Control", "no-store").type("text/plain").send("MCP endpoint not found."));
  return router;
}

module.exports = { createMcpRouter };

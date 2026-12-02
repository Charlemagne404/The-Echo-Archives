const { McpServer, createMcpHandler } = require("@modelcontextprotocol/server");
const { z } = require("zod/v4");

const SERVER_VERSION = "1.0.0";

function toolResult(value) {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent: value,
  };
}

function missingResult(kind, id) {
  return { content: [{ type: "text", text: `${kind} not found: ${id}` }], isError: true };
}

function createMcpServer(discovery) {
  if (!discovery || typeof discovery.search !== "function") {
    throw new TypeError("The Echo Archives MCP server requires public discovery tools.");
  }
  const server = new McpServer({ name: "echo-archives", version: SERVER_VERSION });
  const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

  server.registerTool("search_shows", {
    title: "Search Echo Archives shows",
    description: "Find published audio dramas and fiction podcasts using the archive catalog's search and recommendation signals.",
    inputSchema: z.object({ query: z.string().trim().min(1).max(200), limit: z.number().int().min(1).max(20).optional() }),
    annotations: readOnly,
  }, async ({ query, limit }) => toolResult(discovery.search(query, { limit: limit || 8 })));

  server.registerTool("get_show", {
    title: "Get an Echo Archives show",
    description: "Return the public catalog record for one published show by its archive ID.",
    inputSchema: z.object({ id: z.string().min(1).max(80) }),
    annotations: readOnly,
  }, async ({ id }) => {
    const show = discovery.getShow(id);
    return show ? toolResult({ show }) : missingResult("Show", id);
  });

  server.registerTool("find_similar_shows", {
    title: "Find similar Echo Archives shows",
    description: "Return authored recommendations and archive-computed catalog matches for a published show. Each result identifies its recommendation source.",
    inputSchema: z.object({ id: z.string().min(1).max(80), limit: z.number().int().min(1).max(20).optional() }),
    annotations: readOnly,
  }, async ({ id, limit }) => {
    const matches = discovery.getSimilarShows(id, { limit: limit || 8 });
    return matches === null ? missingResult("Show", id) : toolResult({ showId: id.toLowerCase(), matches });
  });

  server.registerTool("list_collections", {
    title: "List Echo Archives collections",
    description: "List curated listening paths, with optional text and collection-kind filters.",
    inputSchema: z.object({ query: z.string().trim().max(200).optional(), kind: z.enum(["curated", "editorial", "similarity"]).optional(), limit: z.number().int().min(1).max(100).optional(), offset: z.number().int().min(0).max(10000).optional() }),
    annotations: readOnly,
  }, async ({ query, kind, limit, offset }) => toolResult(discovery.listCollections({ q: query || "", kind, limit, offset })));

  server.registerTool("get_collection", {
    title: "Get an Echo Archives collection",
    description: "Return one public curated listening path by its archive ID.",
    inputSchema: z.object({ id: z.string().min(1).max(80) }),
    annotations: readOnly,
  }, async ({ id }) => {
    const collection = discovery.getCollection(id);
    return collection ? toolResult({ collection }) : missingResult("Collection", id);
  });

  server.registerTool("search_entities", {
    title: "Search Echo Archives creators and entities",
    description: "Find public creator, production-company, studio, and network records in the archive's attribution graph.",
    inputSchema: z.object({ query: z.string().trim().max(200).optional(), type: z.enum(["person", "production-company", "studio", "network"]).optional(), limit: z.number().int().min(1).max(100).optional(), offset: z.number().int().min(0).max(10000).optional() }),
    annotations: readOnly,
  }, async ({ query, type, limit, offset }) => toolResult(discovery.listEntities({ q: query || "", type, limit, offset })));

  server.registerTool("get_entity", {
    title: "Get an Echo Archives entity",
    description: "Return a public creator or organization record and its linked show IDs.",
    inputSchema: z.object({ id: z.string().min(1).max(80) }),
    annotations: readOnly,
  }, async ({ id }) => {
    const entity = discovery.getEntity(id);
    return entity ? toolResult({ entity }) : missingResult("Entity", id);
  });

  server.registerTool("get_archive_overview", {
    title: "Get the Echo Archives overview",
    description: "Return current counts and catalog coverage for the published Echo Archives collection. These figures describe this archive only.",
    inputSchema: z.object({}),
    annotations: readOnly,
  }, async () => toolResult(discovery.getArchiveOverview()));

  return server;
}

function createPublicMcpHandler(discovery) {
  return createMcpHandler(() => createMcpServer(discovery), {
    legacy: "stateless",
    responseMode: "auto",
    keepAliveMs: 0,
    maxRequestBodySize: 24 * 1024,
  });
}

module.exports = { createMcpServer, createPublicMcpHandler, SERVER_VERSION, toolResult };

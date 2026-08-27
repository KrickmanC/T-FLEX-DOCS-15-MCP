import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { TFlexDocsApiClient, loadConfig } from "./tflex-api.js";

export const SERVER_NAME = "t-flex-docs-15-mcp";
export const SERVER_VERSION = "1.0.0";

const readOnlyAnnotations = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true
});

function serialize(value, maxCharacters) {
  const text = JSON.stringify(value, null, 2);
  if (text.length <= maxCharacters) return text;
  return `${text.slice(0, Math.max(0, maxCharacters - 140))}\n\n[Output truncated by MCP_MAX_TOOL_OUTPUT_CHARS; narrow the query or request a specific page.]`;
}

function success(value, maxCharacters) {
  return { content: [{ type: "text", text: serialize(value, maxCharacters) }] };
}

function failure(error) {
  const message = error instanceof Error ? error.message : String(error);
  return { isError: true, content: [{ type: "text", text: message }] };
}

function wrap(handler, maxCharacters) {
  return async input => {
    try {
      return success(await handler(input), maxCharacters);
    } catch (error) {
      return failure(error);
    }
  };
}

export function createMcpServer(options = {}) {
  const config = options.config || loadConfig(options.env);
  const api = options.apiClient || new TFlexDocsApiClient({ config });
  const maxCharacters = options.maxToolOutputChars || config.maxToolOutputChars;

  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
    title: "T-FLEX DOCs 15 MCP",
    websiteUrl: "https://github.com/KrickmanC/T-FLEX-DOCS-15-MCP"
  });

  server.registerTool(
    "tflex_docs_manifest",
    {
      title: "T-FLEX DOCs knowledge manifests",
      description: "Read the canonical T-FLEX DOCs 15 dataset, page-shard and graph manifests.",
      inputSchema: {},
      annotations: readOnlyAnnotations
    },
    wrap(async () => ({
      source: api.source,
      manifest: await api.manifest(),
      pages_manifest: await api.pagesManifest(),
      graph_manifest: await api.graphManifest()
    }), maxCharacters)
  );

  server.registerTool(
    "tflex_docs_search_symbols",
    {
      title: "Search T-FLEX DOCs API symbols",
      description: "Search .NET types, methods, properties, fields, events, namespaces and overload groups.",
      inputSchema: {
        query: z.string().min(2).describe("Symbol name, qualified name, XML Help ID, signature or relevant text"),
        limit: z.number().int().min(1).max(50).default(10).describe("Maximum number of results"),
        assembly: z.string().min(1).optional().describe("Optional assembly filter"),
        kind: z.string().min(1).optional().describe("Optional symbol kind filter, for example type, method or property")
      },
      annotations: readOnlyAnnotations
    },
    wrap(input => api.searchSymbols(input.query, input), maxCharacters)
  );

  server.registerTool(
    "tflex_docs_get_symbol",
    {
      title: "Get a T-FLEX DOCs API symbol",
      description: "Resolve an exact XML Help ID, qualified name, signature or symbol name; otherwise return the closest match.",
      inputSchema: {
        identifier: z.string().min(2).describe("Exact symbol identifier, qualified name, signature or name")
      },
      annotations: readOnlyAnnotations
    },
    wrap(input => api.getSymbol(input.identifier), maxCharacters)
  );

  server.registerTool(
    "tflex_docs_search_help",
    {
      title: "Search T-FLEX DOCs help",
      description: "Search the compact index of API reference pages and the Russian user/administration manual.",
      inputSchema: {
        query: z.string().min(2).describe("Documentation topic, command, concept, class or phrase"),
        limit: z.number().int().min(1).max(50).default(10).describe("Maximum number of results"),
        dataset: z.enum(["api", "manual"]).optional().describe("Optional source filter"),
        kind: z.string().min(1).optional().describe("Optional page/symbol kind filter")
      },
      annotations: readOnlyAnnotations
    },
    wrap(input => api.searchDocs(input.query, input), maxCharacters)
  );

  server.registerTool(
    "tflex_docs_get_page",
    {
      title: "Read a T-FLEX DOCs help page",
      description: "Resolve a page or symbol identifier through the compact index and return the complete normalized page from its JSONL shard.",
      inputSchema: {
        identifier: z.string().min(2).describe("Page ID, XML Help ID, source path, title, qualified name or search phrase")
      },
      annotations: readOnlyAnnotations
    },
    wrap(input => api.getPage(input.identifier), maxCharacters)
  );

  server.registerTool(
    "tflex_docs_search_capabilities",
    {
      title: "Search T-FLEX DOCs capability map",
      description: "Map a user task such as reference search, file handling, access rights, workflows or reports to relevant API symbols.",
      inputSchema: {
        query: z.string().min(2).describe("Capability or task in Russian or English"),
        limit: z.number().int().min(1).max(50).default(10).describe("Maximum number of results")
      },
      annotations: readOnlyAnnotations
    },
    wrap(input => api.searchCapabilities(input.query, input), maxCharacters)
  );

  server.registerTool(
    "tflex_docs_get_document",
    {
      title: "Read a T-FLEX DOCs documentation artifact",
      description: "Read an allowlisted Markdown type page, full-page shard, graph shard or manifest by repository-relative path.",
      inputSchema: {
        relative_path: z.string().min(1).describe("Allowlisted path below the T-FLEX-DOCs-15-API root")
      },
      annotations: readOnlyAnnotations
    },
    wrap(input => api.getDocument(input.relative_path), maxCharacters)
  );

  return server;
}

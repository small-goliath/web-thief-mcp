#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import { smartFetchTool, handleSmartFetch } from "./tools/smart-fetch.js";
import {
  fetchStructureTool,
  handleFetchStructure,
} from "./tools/fetch-structure.js";
import {
  fetchSectionTool,
  handleFetchSection,
} from "./tools/fetch-section.js";
import {
  extractSchemaTool,
  handleExtractSchema,
} from "./tools/extract-schema.js";

const TOOLS = [smartFetchTool, fetchStructureTool, fetchSectionTool, extractSchemaTool];

const server = new Server(
  {
    name: "web-thief-mcp",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case "smart_fetch":
        return await handleSmartFetch(args as any);
      case "fetch_structure":
        return await handleFetchStructure(args as any);
      case "fetch_section":
        return await handleFetchSection(args as any);
      case "extract_schema":
        return await handleExtractSchema(args as any);
      default:
        return {
          content: [{ type: "text" as const, text: `Unknown tool: ${name}` }],
          isError: true,
        };
    }
  } catch (error) {
    const message =
      error instanceof Error ? error.message : String(error);
    return {
      content: [{ type: "text" as const, text: `Error: ${message}` }],
      isError: true,
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});

process.stdin.on("close", () => {
  server.close();
});

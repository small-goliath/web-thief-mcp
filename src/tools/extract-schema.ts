import { Tool, CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { fetchHtml } from "../utils/fetcher.js";
import { extractBySchema } from "../utils/html-cleaner.js";

export const extractSchemaTool: Tool = {
  name: "extract_schema",
  description:
    "Extract structured data from a web page using a CSS selector schema. " +
    "Provide a JSON object mapping field names to CSS selectors. " +
    "Returns a JSON object with extracted values. " +
    "If a selector matches multiple elements, returns an array of strings.",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "URL to fetch" },
      schema: {
        type: "object",
        description:
          'JSON object mapping field names to CSS selectors. Example: {"title": "h1", "price": ".price-tag", "features": "ul.features li"}',
        additionalProperties: { type: "string" },
      },
    },
    required: ["url", "schema"],
  },
};

export async function handleExtractSchema(args: {
  url: string;
  schema: Record<string, string>;
}): Promise<CallToolResult> {
  const html = await fetchHtml(args.url);
  const result = extractBySchema(html, args.schema);

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(result, null, 2),
      },
    ],
    isError: false,
  };
}

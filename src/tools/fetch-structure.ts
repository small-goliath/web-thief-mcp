import { Tool, CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { fetchHtml } from "../utils/fetcher.js";
import { extractHeadings } from "../utils/html-cleaner.js";
import * as cheerio from "cheerio";

export const fetchStructureTool: Tool = {
  name: "fetch_structure",
  description:
    "Fetch a web page and return only its structure: title, meta description, " +
    "and heading hierarchy (h1-h4 with IDs). Use this as a first pass to understand " +
    "page layout before fetching specific sections with fetch_section. " +
    "Returns ~200 tokens instead of the full page.",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "URL to fetch" },
    },
    required: ["url"],
  },
};

export async function handleFetchStructure(args: {
  url: string;
}): Promise<CallToolResult> {
  const html = await fetchHtml(args.url);
  const $ = cheerio.load(html);

  const title = $("title").text().trim() || $("h1").first().text().trim() || "Untitled";
  const metaDesc =
    $('meta[name="description"]').attr("content")?.trim() ?? null;
  const headings = extractHeadings(html);
  const estimatedChars = $.text().replace(/\s+/g, " ").trim().length;

  const structure = {
    title,
    meta_description: metaDesc,
    estimated_total_chars: estimatedChars,
    headings,
  };

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(structure, null, 2),
      },
    ],
    isError: false,
  };
}

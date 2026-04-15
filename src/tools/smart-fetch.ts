import { Tool, CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { fetchHtml } from "../utils/fetcher.js";
import {
  extractArticle,
  extractCodeBlocks,
  extractTables,
} from "../utils/html-cleaner.js";

export const smartFetchTool: Tool = {
  name: "smart_fetch",
  description:
    "Fetch a web page and extract only the relevant content. " +
    "Modes: 'article' extracts main body text (removes nav/ads/sidebar), " +
    "'code' extracts only code blocks, 'table' extracts tables as markdown, " +
    "'raw' returns cleaned full text. Use max_chars to limit output size.",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "URL to fetch" },
      mode: {
        type: "string",
        enum: ["article", "code", "table", "raw"],
        description:
          "Extraction mode: article (main body), code (code blocks only), table (tables as markdown), raw (full text truncated)",
        default: "article",
      },
      max_chars: {
        type: "number",
        description: "Maximum characters to return (default: 5000)",
        default: 5000,
      },
    },
    required: ["url"],
  },
};

export async function handleSmartFetch(args: {
  url: string;
  mode?: string;
  max_chars?: number;
}): Promise<CallToolResult> {
  const mode = args.mode ?? "article";
  const maxChars = args.max_chars ?? 5000;

  const html = await fetchHtml(args.url);

  switch (mode) {
    case "article": {
      const article = extractArticle(html, args.url, maxChars);
      if (!article) {
        return {
          content: [
            { type: "text", text: "Failed to extract article content from this page." },
          ],
          isError: true,
        };
      }
      const meta = [
        `# ${article.title}`,
        article.byline ? `By: ${article.byline}` : null,
        `Characters: ${article.length}`,
        "---",
      ]
        .filter(Boolean)
        .join("\n");
      return {
        content: [{ type: "text", text: `${meta}\n${article.content}` }],
        isError: false,
      };
    }

    case "code": {
      const code = extractCodeBlocks(html, maxChars);
      if (!code) {
        return {
          content: [{ type: "text", text: "No code blocks found on this page." }],
          isError: false,
        };
      }
      return {
        content: [{ type: "text", text: code }],
        isError: false,
      };
    }

    case "table": {
      const tables = extractTables(html, maxChars);
      if (!tables) {
        return {
          content: [{ type: "text", text: "No tables found on this page." }],
          isError: false,
        };
      }
      return {
        content: [{ type: "text", text: tables }],
        isError: false,
      };
    }

    case "raw": {
      const article = extractArticle(html, args.url, maxChars);
      const text = article?.content ?? html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, maxChars);
      return {
        content: [{ type: "text", text }],
        isError: false,
      };
    }

    default:
      return {
        content: [{ type: "text", text: `Unknown mode: ${mode}` }],
        isError: true,
      };
  }
}

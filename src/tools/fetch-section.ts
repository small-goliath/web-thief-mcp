import { Tool, CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { fetchHtml } from "../utils/fetcher.js";
import { extractSection, extractBySelector } from "../utils/html-cleaner.js";

export const fetchSectionTool: Tool = {
  name: "fetch_section",
  description:
    "Fetch a specific section from a web page by CSS selector or heading text. " +
    "Use after fetch_structure to extract only the section you need. " +
    "Provide either 'selector' (CSS, e.g. '#installation') or 'heading' (text match, e.g. 'Installation').",
  inputSchema: {
    type: "object",
    properties: {
      url: { type: "string", description: "URL to fetch" },
      selector: {
        type: "string",
        description: "CSS selector for the target element (e.g. '#installation', '.api-docs')",
      },
      heading: {
        type: "string",
        description: "Heading text to search for (case-insensitive partial match)",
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

export async function handleFetchSection(args: {
  url: string;
  selector?: string;
  heading?: string;
  max_chars?: number;
}): Promise<CallToolResult> {
  if (!args.selector && !args.heading) {
    return {
      content: [
        {
          type: "text",
          text: "Either 'selector' or 'heading' parameter is required.",
        },
      ],
      isError: true,
    };
  }

  const html = await fetchHtml(args.url);
  const maxChars = args.max_chars ?? 5000;

  let content: string;

  if (args.heading || (args.selector && /^#/.test(args.selector))) {
    // Use section extraction (heading + following content until next same-level heading)
    content = extractSection(html, {
      selector: args.selector,
      heading: args.heading,
      maxChars,
    });
  } else {
    // Use direct selector extraction
    content = extractBySelector(html, args.selector!, maxChars);
  }

  if (!content) {
    const target = args.selector ?? args.heading;
    return {
      content: [
        {
          type: "text",
          text: `Section not found: "${target}". Try fetch_structure first to see available sections.`,
        },
      ],
      isError: true,
    };
  }

  return {
    content: [
      {
        type: "text",
        text: `[Section: ${args.selector ?? args.heading}] (${content.length} chars)\n\n${content}`,
      },
    ],
    isError: false,
  };
}

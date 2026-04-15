import { Readability } from "@mozilla/readability";
import { JSDOM } from "jsdom";
import * as cheerio from "cheerio";

export interface ArticleResult {
  title: string;
  content: string;
  byline: string | null;
  excerpt: string | null;
  length: number;
}

export function extractArticle(
  html: string,
  url: string,
  maxChars?: number,
): ArticleResult | null {
  const dom = new JSDOM(html, { url });
  const reader = new Readability(dom.window.document);
  const article = reader.parse();
  if (!article) return null;

  let content = article.textContent.replace(/\n{3,}/g, "\n\n").trim();
  if (maxChars && content.length > maxChars) {
    content = content.slice(0, maxChars) + "\n...[truncated]";
  }

  return {
    title: article.title,
    content,
    byline: article.byline,
    excerpt: article.excerpt,
    length: content.length,
  };
}

export interface HeadingInfo {
  level: number;
  text: string;
  id: string | null;
}

export function extractHeadings(html: string): HeadingInfo[] {
  const $ = cheerio.load(html);
  const headings: HeadingInfo[] = [];

  $("h1, h2, h3, h4").each((_, el) => {
    const $el = $(el);
    headings.push({
      level: parseInt(el.tagName[1]),
      text: $el.text().trim().replace(/\s+/g, " "),
      id: $el.attr("id") ?? null,
    });
  });

  return headings;
}

export function extractBySelector(
  html: string,
  selector: string,
  maxChars?: number,
): string {
  const $ = cheerio.load(html);
  const el = $(selector);
  if (el.length === 0) return "";

  let text = el.text().replace(/\s+/g, " ").trim();
  if (maxChars && text.length > maxChars) {
    text = text.slice(0, maxChars) + "...[truncated]";
  }
  return text;
}

export function extractSection(
  html: string,
  options: { selector?: string; heading?: string; maxChars?: number },
): string {
  const $ = cheerio.load(html);
  let targetEl: cheerio.Cheerio<any> | null = null;

  if (options.selector) {
    // Try as heading first, then as container
    const sel = $(options.selector);
    if (sel.length > 0) {
      const tag = (sel.get(0) as any)?.tagName ?? "";
      if (/^h[1-6]$/i.test(tag)) {
        targetEl = sel;
      } else {
        // It's a container element — find the first heading inside, or use as-is
        const innerHeading = sel.find("h1, h2, h3, h4, h5, h6").first();
        if (innerHeading.length > 0) {
          targetEl = innerHeading;
        } else {
          // No heading inside — just return the element's text
          let text = sel.text().replace(/\s+/g, " ").trim();
          const maxChars = options.maxChars ?? 5000;
          if (text.length > maxChars) text = text.slice(0, maxChars) + "\n...[truncated]";
          return text;
        }
      }
    }
  } else if (options.heading) {
    // Search in heading elements AND in elements that contain heading text (e.g. span#id inside h2)
    $("h1, h2, h3, h4, h5, h6").each((_, el) => {
      if (
        $(el).text().trim().toLowerCase().includes(options.heading!.toLowerCase())
      ) {
        targetEl = $(el);
        return false; // break
      }
    });
    // Also try finding by id attribute matching the heading text
    if (!targetEl || (targetEl as cheerio.Cheerio<any>).length === 0) {
      const idSelector = `[id="${options.heading}"], [id="${options.heading.replace(/\s+/g, "_")}"]`;
      const byId = $(idSelector);
      if (byId.length > 0) {
        // Find the closest heading parent
        const parent = byId.closest("h1, h2, h3, h4, h5, h6");
        if (parent.length > 0) {
          targetEl = parent;
        }
      }
    }
  }

  if (!targetEl || targetEl.length === 0) return "";

  // Collect content from the heading until the next same-level or higher heading
  const tagName = targetEl.get(0)?.tagName;
  if (!tagName) return "";

  const level = parseInt(tagName[1]);
  const parts: string[] = [targetEl.text().trim()];

  // Determine the right element to start sibling walk from.
  // If the heading has no real content siblings (e.g. wrapped in <div class="mw-heading">),
  // walk siblings of the wrapping container instead.
  let walkStart: cheerio.Cheerio<any> = targetEl;
  const directSiblings = targetEl.nextAll();
  const hasContentSibling = directSiblings
    .toArray()
    .some((el) => {
      const t = (el as any).tagName ?? "";
      // A "content sibling" is a non-empty element that isn't a heading
      return !/^h[1-6]$/i.test(t) && $(el).text().trim().length > 20;
    });
  if (!hasContentSibling) {
    const parent = targetEl.parent();
    if (parent.length > 0 && (parent.get(0) as any)?.tagName !== "body") {
      walkStart = parent;
    }
  }

  let next = walkStart.next();
  while (next.length > 0) {
    const nextTag = (next.get(0) as any)?.tagName ?? "";
    // Stop if we hit a heading of same or higher level
    if (/^h[1-6]$/i.test(nextTag) && parseInt(nextTag[1]) <= level) {
      break;
    }
    // Also check if the sibling *contains* a heading of same/higher level
    const innerHeading = next.find("h1, h2, h3, h4, h5, h6").first();
    if (innerHeading.length > 0) {
      const innerTag = (innerHeading.get(0) as any)?.tagName ?? "";
      if (/^h[1-6]$/i.test(innerTag) && parseInt(innerTag[1]) <= level) {
        break;
      }
    }
    const text = next.text().replace(/\s+/g, " ").trim();
    if (text) parts.push(text);
    next = next.next();
  }

  let result = parts.filter(Boolean).join("\n\n");
  const maxChars = options.maxChars ?? 5000;
  if (result.length > maxChars) {
    result = result.slice(0, maxChars) + "\n...[truncated]";
  }
  return result;
}

export function extractCodeBlocks(html: string, maxChars?: number): string {
  const $ = cheerio.load(html);
  const blocks: string[] = [];

  $("pre, code").each((_, el) => {
    const text = $(el).text().trim();
    if (text.length > 10) {
      blocks.push(text);
    }
  });

  let result = blocks.join("\n\n---\n\n");
  if (maxChars && result.length > maxChars) {
    result = result.slice(0, maxChars) + "\n...[truncated]";
  }
  return result;
}

export function extractTables(html: string, maxChars?: number): string {
  const $ = cheerio.load(html);
  const tables: string[] = [];

  $("table").each((_, table) => {
    const rows: string[][] = [];
    $(table)
      .find("tr")
      .each((_, tr) => {
        const cells: string[] = [];
        $(tr)
          .find("th, td")
          .each((_, cell) => {
            cells.push($(cell).text().trim().replace(/\s+/g, " "));
          });
        if (cells.length > 0) rows.push(cells);
      });

    if (rows.length === 0) return;

    // Convert to markdown table
    const header = rows[0];
    const separator = header.map(() => "---");
    const mdRows = [
      `| ${header.join(" | ")} |`,
      `| ${separator.join(" | ")} |`,
      ...rows.slice(1).map((r) => `| ${r.join(" | ")} |`),
    ];
    tables.push(mdRows.join("\n"));
  });

  let result = tables.join("\n\n");
  if (maxChars && result.length > maxChars) {
    result = result.slice(0, maxChars) + "\n...[truncated]";
  }
  return result;
}

export function extractBySchema(
  html: string,
  schema: Record<string, string>,
): Record<string, string | string[]> {
  const $ = cheerio.load(html);
  const result: Record<string, string | string[]> = {};

  for (const [key, selector] of Object.entries(schema)) {
    const elements = $(selector);
    if (elements.length === 0) {
      result[key] = "";
    } else if (elements.length === 1) {
      result[key] = elements.text().trim().replace(/\s+/g, " ");
    } else {
      const items: string[] = [];
      elements.each((_, el) => {
        items.push($(el).text().trim().replace(/\s+/g, " "));
      });
      result[key] = items;
    }
  }

  return result;
}

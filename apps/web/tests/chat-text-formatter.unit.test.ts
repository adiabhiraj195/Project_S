import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { FormattedChatText } from "../src/components/studio/FormattedChatText";
import {
  parseChatBlocks,
  parseInlineNodes,
  sanitizeChatHref,
} from "../src/lib/chat-text-formatter";

beforeAll(() => {
  (globalThis as { React?: typeof React }).React = React;
});

describe("chat-text-formatter", () => {
  it("parses Creative Director structured replies with bold, italic effects, lists, and snake_case tokens", () => {
    const input = [
      '**Exploring Hypothetically (No Canon Changed Yet):** Treating this as a "what-if" exploration.',
      "",
      "- **character_motivation** (opportunity): Tie conflict to `world_foundation_review`.",
      "",
      "**Distinct Creative Directions:**",
      "1. **Compromised Insider** — Moral tension. *(Effect: High tension; Trade-off: Darker tone)*",
      "",
      "2. **Mirrored Antagonist** — Shared past. *(Effect: Thematic climax)*",
    ].join("\n");

    const blocks = parseChatBlocks(input);
    expect(blocks).toHaveLength(4);
    expect(blocks[0]?.type).toBe("paragraph");
    expect(blocks[1]?.type).toBe("list");
    expect(blocks[2]?.type).toBe("paragraph");
    expect(blocks[3]?.type).toBe("list");
    if (blocks[3]?.type === "list") {
      expect(blocks[3].ordered).toBe(true);
      expect(blocks[3].items).toHaveLength(2);
    }

    const html = renderToStaticMarkup(
      createElement(FormattedChatText, { content: input, variant: "assistant" }),
    );
    expect(html).toContain(">Exploring Hypothetically (No Canon Changed Yet):</strong>");
    expect(html).toContain(">character_motivation</strong>");
    expect(html).toContain(">world_foundation_review</code>");
    expect(html).toContain(">(Effect: High tension; Trade-off: Darker tone)</em>");
    expect(html).toContain("<ol ");
    expect(html).toContain("Compromised Insider");
    expect(html).toContain("Mirrored Antagonist");
  });

  it("keeps intraword underscores intact while supporting word-boundary emphasis", () => {
    const html = renderToStaticMarkup(
      createElement(FormattedChatText, {
        content:
          "Stage 'world_foundation_review' uses story_concept and _subtle emphasis_ plus __strong words__.",
      }),
    );

    expect(html).toContain("world_foundation_review");
    expect(html).toContain("story_concept");
    expect(html).toContain(">subtle emphasis</em>");
    expect(html).toContain(">strong words</strong>");
  });

  it("handles nested bold/italic combinations, strikethrough, escapes, and inline code spans", () => {
    const nodes = parseInlineNodes(
      "**bold *and italic* end** and *italic **and bold*** and ~~old~~ and `**not bold**` and \\*escaped\\*",
    );

    expect(nodes).toEqual([
      {
        type: "strong",
        children: [
          { type: "text", value: "bold " },
          { type: "em", children: [{ type: "text", value: "and italic" }] },
          { type: "text", value: " end" },
        ],
      },
      { type: "text", value: " and " },
      {
        type: "em",
        children: [
          { type: "text", value: "italic " },
          { type: "strong", children: [{ type: "text", value: "and bold" }] },
        ],
      },
      { type: "text", value: " and " },
      { type: "del", children: [{ type: "text", value: "old" }] },
      { type: "text", value: " and " },
      { type: "code", value: "**not bold**" },
      { type: "text", value: " and *escaped*" },
    ]);
  });

  it("does not turn arithmetic asterisks or hashtags without space into emphasis or headings", () => {
    const html = renderToStaticMarkup(
      createElement(FormattedChatText, {
        content: "Calculate 2 * 3 * 4 for #1 suspect.",
      }),
    );

    expect(html).toContain("<p");
    expect(html).toContain("2 * 3 * 4 for #1 suspect.");
    expect(html).not.toContain("<h3");
    expect(html).not.toContain("<em");
  });

  it("normalizes markdown heading hierarchy from h3 upward without skipping levels", () => {
    const html = renderToStaticMarkup(
      createElement(FormattedChatText, {
        content: "### Story Overview\n\n#### Key Tension\n\n##### Subplot",
      }),
    );

    expect(html).toContain("<h3 ");
    expect(html).toContain("Story Overview</h3>");
    expect(html).toContain("<h4 ");
    expect(html).toContain("Key Tension</h4>");
    expect(html).toContain("<h5 ");
    expect(html).toContain("Subplot</h5>");
  });

  it("preserves single line breaks inside paragraphs and supports blockquotes and task lists", () => {
    const input = [
      "**Title:** Tideglass",
      "**Tone:** Atmospheric mystery",
      "",
      "> **Director Note:**",
      "> Keep the beacon anomaly grounded.",
      "",
      "- [x] Approve concept",
      "- [ ] Build universe",
    ].join("\n");

    const html = renderToStaticMarkup(
      createElement(FormattedChatText, { content: input, variant: "assistant" }),
    );

    expect(html).toContain("<br/>");
    expect(html).toContain("<blockquote ");
    expect(html).toContain('role="list"');
    expect(html).toContain("Completed: ");
    expect(html).toContain("Not completed: ");
  });

  it("renders nested lists and keeps ordered list start numbers", () => {
    const input = [
      "3. Third act setup",
      "   - Inciting clue",
      "   - Final confrontation",
      "4. Epilogue",
    ].join("\n");

    const html = renderToStaticMarkup(
      createElement(FormattedChatText, { content: input, variant: "assistant" }),
    );

    expect(html).toContain('<ol start="3"');
    expect(html).toContain("<ul ");
    expect(html).toContain("Inciting clue");
    expect(html).toContain("Epilogue");
  });

  it("renders fenced code blocks without parsing inner markdown", () => {
    const input = ["```json", '{"title": "**Literal**", "tone": "noir_mystery"}', "```"].join("\n");

    const html = renderToStaticMarkup(
      createElement(FormattedChatText, { content: input, variant: "assistant" }),
    );

    expect(html).toContain(">json<");
    expect(html).toContain("<pre ");
    expect(html).toContain("**Literal**");
    expect(html).toContain("noir_mystery");
    expect(html).toContain('aria-label="Copy code snippet"');
  });

  it("renders accessible tables with scope and alignment", () => {
    const input = [
      "| Arc | Episodes | Focus |",
      "| :--- | :---: | ---: |",
      "| **Season 1** | 6 | Mystery |",
    ].join("\n");

    const html = renderToStaticMarkup(
      createElement(FormattedChatText, { content: input, variant: "assistant" }),
    );

    expect(html).toContain("<table ");
    expect(html).toContain('<caption class="visually-hidden">');
    expect(html).toContain('scope="col"');
    expect(html).toContain("text-center");
    expect(html).toContain("text-right");
    expect(html).toContain(">Season 1</strong>");
  });

  it("sanitizes unsafe URLs and escapes raw HTML tags safely", () => {
    expect(sanitizeChatHref("javascript:alert(1)")).toBeNull();
    expect(sanitizeChatHref("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeChatHref("//evil.example/redirect")).toBeNull();
    expect(sanitizeChatHref("/universes/123")).toEqual({
      href: "/universes/123",
      isExternal: false,
    });
    expect(sanitizeChatHref("https://en.wikipedia.org/wiki/Lighthouse_(film)")).toEqual({
      href: "https://en.wikipedia.org/wiki/Lighthouse_(film)",
      isExternal: true,
    });

    const html = renderToStaticMarkup(
      createElement(FormattedChatText, {
        content:
          '<script>alert("xss")</script> [bad](javascript:alert(1)) [Wiki](https://en.wikipedia.org/wiki/Lighthouse_(film)) and https://example.com/guide.',
      }),
    );

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain("[bad](javascript:alert(1))");
    expect(html).toContain('href="https://en.wikipedia.org/wiki/Lighthouse_(film)"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('href="https://example.com/guide"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain(">https://example.com/guide</a>.");
  });

  it("supports user, status, and error bubble variants", () => {
    for (const variant of ["user", "status", "error", "assistant"] as const) {
      const html = renderToStaticMarkup(
        createElement(FormattedChatText, {
          content: "Update **concept** with `noir` mood.",
          variant,
        }),
      );
      expect(html).toContain("<strong");
      expect(html).toContain("<code");
    }
  });
});

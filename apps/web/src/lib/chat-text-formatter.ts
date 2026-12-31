export type TextAlignment = "left" | "center" | "right" | "none";

export type InlineNode =
  | { type: "text"; value: string }
  | { type: "line_break" }
  | { type: "code"; value: string }
  | { type: "strong"; children: InlineNode[] }
  | { type: "em"; children: InlineNode[] }
  | { type: "del"; children: InlineNode[] }
  | { type: "link"; label: InlineNode[]; href: string; isExternal: boolean };

export interface ChatListItem {
  inlines: InlineNode[];
  checked?: boolean;
  children: ChatBlock[];
}

export type ChatBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; inlines: InlineNode[] }
  | { type: "paragraph"; inlines: InlineNode[] }
  | { type: "code_block"; language: string | null; code: string }
  | { type: "blockquote"; blocks: ChatBlock[] }
  | { type: "list"; ordered: boolean; start: number; items: ChatListItem[] }
  | {
      type: "table";
      alignments: TextAlignment[];
      headers: InlineNode[][];
      rows: InlineNode[][][];
    }
  | { type: "thematic_break" };

const MAX_BLOCK_DEPTH = 6;
const MAX_INLINE_DEPTH = 8;

const ESCAPABLE_PUNCTUATION = new Set([
  "\\",
  "`",
  "*",
  "_",
  "{",
  "}",
  "[",
  "]",
  "(",
  ")",
  "#",
  "+",
  "-",
  ".",
  "!",
  "|",
  "~",
  ">",
  "<",
]);

const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

export interface SafeHref {
  href: string;
  isExternal: boolean;
}

export function sanitizeChatHref(rawUrl: string): SafeHref | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Reject control characters or embedded whitespace that can hide schemes.
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return null;
    }
  }

  // Allow safe internal app paths starting with a single '/'.
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return { href: trimmed, isExternal: false };
  }

  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
      return null;
    }
    return {
      href: parsed.toString(),
      isExternal: parsed.protocol === "http:" || parsed.protocol === "https:",
    };
  } catch {
    return null;
  }
}

function isWhitespaceChar(ch: string | undefined): boolean {
  return ch === undefined || /\s/.test(ch);
}

function isAsciiAlphaNum(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9]/.test(ch);
}

function isUnderscoreOpenBoundary(prevChar: string | undefined): boolean {
  if (prevChar === undefined) return true;
  if (/\s/.test(prevChar)) return true;
  return "([{\"'\"'—–-:".includes(prevChar);
}

function isUnderscoreCloseBoundary(nextChar: string | undefined): boolean {
  if (nextChar === undefined) return true;
  if (/\s/.test(nextChar)) return true;
  return ".,;:!?)]}\"'\"'—–-".includes(nextChar);
}

function countConsecutive(text: string, index: number, ch: string): number {
  let count = 0;
  while (index + count < text.length && text[index + count] === ch) {
    count += 1;
  }
  return count;
}

function findCodeSpanEnd(text: string, openIndex: number, tickLen: number): number {
  let i = openIndex + tickLen;
  while (i < text.length) {
    if (text[i] === "`") {
      const runLen = countConsecutive(text, i, "`");
      if (runLen === tickLen) {
        return i;
      }
      i += runLen;
      continue;
    }
    i += 1;
  }
  return -1;
}

function findClosingDelimiter(
  text: string,
  contentStart: number,
  delimChar: "*" | "_" | "~",
  delimLen: 1 | 2 | 3,
): { contentEnd: number; consumeAfter: number } | null {
  let i = contentStart;
  let innerDoubleToggle = 0;
  let innerSingleToggle = 0;
  let innerTripleDepth = 0;

  while (i < text.length) {
    const ch = text[i];

    if (ch === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }

    if (ch === "`") {
      const tickLen = countConsecutive(text, i, "`");
      const closeTick = findCodeSpanEnd(text, i, tickLen);
      if (closeTick !== -1) {
        i = closeTick + tickLen;
        continue;
      }
      i += tickLen;
      continue;
    }

    if (ch === delimChar) {
      const runLen = countConsecutive(text, i, delimChar);
      const prevChar = i > 0 ? text[i - 1] : undefined;
      const nextChar = text[i + runLen];

      const canOpenHere =
        !isWhitespaceChar(nextChar) && (delimChar !== "_" || isUnderscoreOpenBoundary(prevChar));
      const canCloseHere =
        !isWhitespaceChar(prevChar) && (delimChar !== "_" || isUnderscoreCloseBoundary(nextChar));

      if (delimLen === 3) {
        if (runLen >= 3 && canCloseHere) {
          return { contentEnd: i + (runLen - 3), consumeAfter: i + runLen };
        }
      } else if (delimLen === 2) {
        if (runLen >= 3 && isWhitespaceChar(prevChar) && canOpenHere) {
          innerTripleDepth += 1;
          i += runLen;
          continue;
        }
        if (runLen >= 3 && canCloseHere && innerTripleDepth > 0 && innerSingleToggle % 2 === 0) {
          innerTripleDepth -= 1;
          i += runLen;
          continue;
        }
        if (runLen === 2 && canCloseHere) {
          return { contentEnd: i, consumeAfter: i + 2 };
        }
        if (runLen >= 3 && canCloseHere) {
          if (innerSingleToggle % 2 === 1) {
            return { contentEnd: i + (runLen - 2), consumeAfter: i + runLen };
          }
          return { contentEnd: i, consumeAfter: i + 2 };
        }
        if (runLen === 1) {
          innerSingleToggle += 1;
        }
      } else {
        // delimLen === 1
        if (runLen === 1 && canCloseHere) {
          return { contentEnd: i, consumeAfter: i + 1 };
        }
        if (runLen === 3 && canCloseHere && innerDoubleToggle % 2 === 1) {
          return { contentEnd: i + 2, consumeAfter: i + 3 };
        }
        if (runLen === 2) {
          innerDoubleToggle += 1;
        }
      }

      i += runLen;
      continue;
    }

    i += 1;
  }

  return null;
}

function parseMarkdownLinkAt(
  text: string,
  bracketIndex: number,
  depth: number,
): { node: InlineNode; nextIndex: number } | null {
  let i = bracketIndex + 1;
  let bracketDepth = 1;

  while (i < text.length && bracketDepth > 0) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      const tickLen = countConsecutive(text, i, "`");
      const closeTick = findCodeSpanEnd(text, i, tickLen);
      if (closeTick !== -1) {
        i = closeTick + tickLen;
        continue;
      }
      i += tickLen;
      continue;
    }
    if (ch === "[") bracketDepth += 1;
    else if (ch === "]") bracketDepth -= 1;
    i += 1;
  }

  if (bracketDepth !== 0) return null;
  const closeBracketIndex = i - 1;
  if (text[closeBracketIndex + 1] !== "(") return null;

  let j = closeBracketIndex + 2;
  let parenDepth = 1;
  let inQuotes: '"' | "'" | null = null;

  while (j < text.length && parenDepth > 0) {
    const ch = text[j];
    if (ch === "\\" && j + 1 < text.length) {
      j += 2;
      continue;
    }
    if (inQuotes) {
      if (ch === inQuotes) inQuotes = null;
      j += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuotes = ch;
    } else if (ch === "(") {
      parenDepth += 1;
    } else if (ch === ")") {
      parenDepth -= 1;
    }
    j += 1;
  }

  if (parenDepth !== 0) return null;
  const closeParenIndex = j - 1;
  const rawInner = text.slice(closeBracketIndex + 2, closeParenIndex).trim();
  if (!rawInner) return null;

  // Strip optional title like: url "Title" or <url>
  let rawHref = rawInner;
  if (rawHref.startsWith("<")) {
    const gtIdx = rawHref.indexOf(">");
    if (gtIdx > 1) {
      rawHref = rawHref.slice(1, gtIdx).trim();
    }
  } else {
    const spaceMatch = /^(\S+)(?:\s+["'][\s\S]*["'])?$/.exec(rawHref);
    if (spaceMatch?.[1]) {
      rawHref = spaceMatch[1];
    }
  }

  const safe = sanitizeChatHref(rawHref);
  if (!safe) return null;

  const labelText = text.slice(bracketIndex + 1, closeBracketIndex);
  const label = labelText
    ? parseInlineNodes(labelText, depth + 1)
    : [{ type: "text" as const, value: safe.href }];

  return {
    node: {
      type: "link",
      label,
      href: safe.href,
      isExternal: safe.isExternal,
    },
    nextIndex: closeParenIndex + 1,
  };
}

function parseBareUrlAt(
  text: string,
  index: number,
): { node: InlineNode; nextIndex: number } | null {
  if (index > 0) {
    const prev = text[index - 1];
    if (isAsciiAlphaNum(prev) || prev === "=" || prev === '"' || prev === "'") {
      return null;
    }
  }

  const slice = text.slice(index);
  const match = /^(https?:\/\/[^\s<>"']+)/.exec(slice);
  if (!match?.[1]) return null;

  let candidate = match[1];
  while (candidate.length > 0) {
    const last = candidate[candidate.length - 1];
    if (
      last === "." ||
      last === "," ||
      last === ";" ||
      last === ":" ||
      last === "!" ||
      last === "?" ||
      last === "]"
    ) {
      candidate = candidate.slice(0, -1);
      continue;
    }
    if (last === ")") {
      const openCount = (candidate.match(/\(/g) ?? []).length;
      const closeCount = (candidate.match(/\)/g) ?? []).length;
      if (closeCount > openCount) {
        candidate = candidate.slice(0, -1);
        continue;
      }
    }
    break;
  }

  const safe = sanitizeChatHref(candidate);
  if (!safe) return null;

  return {
    node: {
      type: "link",
      label: [{ type: "text", value: candidate }],
      href: safe.href,
      isExternal: safe.isExternal,
    },
    nextIndex: index + candidate.length,
  };
}

function pushTextNode(nodes: InlineNode[], value: string): void {
  if (!value) return;
  const last = nodes[nodes.length - 1];
  if (last && last.type === "text") {
    last.value += value;
  } else {
    nodes.push({ type: "text", value });
  }
}

export function parseInlineNodes(text: string, depth = 0): InlineNode[] {
  if (!text) return [];
  if (depth >= MAX_INLINE_DEPTH) {
    return [{ type: "text", value: text }];
  }

  const nodes: InlineNode[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    // 1. Escaped punctuation
    if (ch === "\\" && i + 1 < text.length && ESCAPABLE_PUNCTUATION.has(text[i + 1] ?? "")) {
      pushTextNode(nodes, text[i + 1] ?? "");
      i += 2;
      continue;
    }

    // 2. Hard line break inside paragraphs/list items
    if (ch === "\n") {
      const last = nodes[nodes.length - 1];
      if (last && last.type === "text") {
        last.value = last.value.replace(/ +$/, "");
        if (!last.value) nodes.pop();
      }
      nodes.push({ type: "line_break" });
      i += 1;
      continue;
    }

    // 3. Inline code span
    if (ch === "`") {
      const tickLen = countConsecutive(text, i, "`");
      const closeIndex = findCodeSpanEnd(text, i, tickLen);
      if (closeIndex !== -1) {
        let code = text.slice(i + tickLen, closeIndex);
        if (
          code.length >= 2 &&
          code.startsWith(" ") &&
          code.endsWith(" ") &&
          code.trim().length > 0
        ) {
          code = code.slice(1, -1);
        }
        nodes.push({ type: "code", value: code });
        i = closeIndex + tickLen;
        continue;
      }
      pushTextNode(nodes, "`".repeat(tickLen));
      i += tickLen;
      continue;
    }

    // 4. Markdown link [label](url)
    if (ch === "[") {
      const parsedLink = parseMarkdownLinkAt(text, i, depth);
      if (parsedLink) {
        nodes.push(parsedLink.node);
        i = parsedLink.nextIndex;
        continue;
      }
    }

    // 5. Bare http/https URL
    if (ch === "h" && (text.startsWith("https://", i) || text.startsWith("http://", i))) {
      const parsedUrl = parseBareUrlAt(text, i);
      if (parsedUrl) {
        nodes.push(parsedUrl.node);
        i = parsedUrl.nextIndex;
        continue;
      }
    }

    // 6. Strikethrough ~~...~~
    if (ch === "~" && text[i + 1] === "~") {
      const runLen = countConsecutive(text, i, "~");
      if (runLen === 2 && !isWhitespaceChar(text[i + 2])) {
        const match = findClosingDelimiter(text, i + 2, "~", 2);
        if (match) {
          nodes.push({
            type: "del",
            children: parseInlineNodes(text.slice(i + 2, match.contentEnd), depth + 1),
          });
          i = match.consumeAfter;
          continue;
        }
      }
      pushTextNode(nodes, "~".repeat(runLen));
      i += runLen;
      continue;
    }

    // 7. Bold / Italic with * or _
    if (ch === "*" || ch === "_") {
      const runLen = countConsecutive(text, i, ch);
      const prevChar = i > 0 ? text[i - 1] : undefined;
      const nextChar = text[i + runLen];
      const underscoreAllowed = ch !== "_" || isUnderscoreOpenBoundary(prevChar);

      if (underscoreAllowed && !isWhitespaceChar(nextChar)) {
        if (runLen >= 3) {
          const tripleMatch = findClosingDelimiter(text, i + 3, ch, 3);
          if (tripleMatch) {
            nodes.push({
              type: "strong",
              children: [
                {
                  type: "em",
                  children: parseInlineNodes(text.slice(i + 3, tripleMatch.contentEnd), depth + 1),
                },
              ],
            });
            i = tripleMatch.consumeAfter;
            continue;
          }
        }

        if (runLen >= 2) {
          const doubleMatch = findClosingDelimiter(text, i + 2, ch, 2);
          if (doubleMatch) {
            nodes.push({
              type: "strong",
              children: parseInlineNodes(text.slice(i + 2, doubleMatch.contentEnd), depth + 1),
            });
            i = doubleMatch.consumeAfter;
            continue;
          }
        }

        if (runLen === 1) {
          const singleMatch = findClosingDelimiter(text, i + 1, ch, 1);
          if (singleMatch) {
            nodes.push({
              type: "em",
              children: parseInlineNodes(text.slice(i + 1, singleMatch.contentEnd), depth + 1),
            });
            i = singleMatch.consumeAfter;
            continue;
          }
        }
      }

      pushTextNode(nodes, ch.repeat(runLen));
      i += runLen;
      continue;
    }

    pushTextNode(nodes, ch ?? "");
    i += 1;
  }

  return nodes;
}

const FENCE_OPEN_RE = /^\s{0,3}(`{3,}|~{3,})(.*)$/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.*)$/;
const THEMATIC_BREAK_RE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const BLOCKQUOTE_RE = /^\s{0,3}> ?(.*)$/;
const UNORDERED_LIST_RE = /^(\s*)([-*+•])\s+(.*)$/;
const ORDERED_LIST_RE = /^(\s*)(\d{1,9})([.)])\s+(.*)$/;
const TASK_PREFIX_RE = /^\[( |x|X)\]\s+(.*)$/;
const TABLE_SEPARATOR_CELL_RE = /^:?-{2,}:?$/;

function splitTableCells(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = "";
  let inCode = false;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch ?? "";
  }
  cells.push(current.trim());
  return cells;
}

function parseTableSeparator(line: string): TextAlignment[] | null {
  if (!line.includes("|") && !/^\s*:?-{3,}:?\s*$/.test(line)) {
    return null;
  }
  const cells = splitTableCells(line);
  if (cells.length === 0) return null;

  const alignments: TextAlignment[] = [];
  for (const cell of cells) {
    const normalized = cell.trim();
    if (!TABLE_SEPARATOR_CELL_RE.test(normalized)) {
      return null;
    }
    const left = normalized.startsWith(":");
    const right = normalized.endsWith(":");
    if (left && right) alignments.push("center");
    else if (left) alignments.push("left");
    else if (right) alignments.push("right");
    else alignments.push("none");
  }
  return alignments;
}

function isTableStart(lines: string[], index: number): boolean {
  const headerLine = lines[index];
  const sepLine = lines[index + 1];
  if (headerLine === undefined || sepLine === undefined) return false;
  if (!headerLine.includes("|")) return false;
  const alignments = parseTableSeparator(sepLine);
  if (!alignments) return false;
  const headerCells = splitTableCells(headerLine);
  return headerCells.length === alignments.length;
}

function countIndentWidth(indent: string): number {
  let width = 0;
  for (const ch of indent) {
    width += ch === "\t" ? 2 : 1;
  }
  return width;
}

function matchListLine(line: string): {
  indent: number;
  ordered: boolean;
  start: number;
  content: string;
} | null {
  const ulMatch = UNORDERED_LIST_RE.exec(line);
  if (ulMatch) {
    return {
      indent: countIndentWidth(ulMatch[1] ?? ""),
      ordered: false,
      start: 1,
      content: ulMatch[3] ?? "",
    };
  }
  const olMatch = ORDERED_LIST_RE.exec(line);
  if (olMatch) {
    return {
      indent: countIndentWidth(olMatch[1] ?? ""),
      ordered: true,
      start: Number.parseInt(olMatch[2] ?? "1", 10) || 1,
      content: olMatch[4] ?? "",
    };
  }
  return null;
}

function isBlockStarter(lines: string[], index: number): boolean {
  const line = lines[index] ?? "";
  if (!line.trim()) return true;
  if (FENCE_OPEN_RE.test(line)) {
    const fenceMatch = FENCE_OPEN_RE.exec(line);
    const marker = fenceMatch?.[1] ?? "";
    const info = fenceMatch?.[2] ?? "";
    if (!(marker.startsWith("`") && info.includes("`"))) {
      return true;
    }
  }
  if (HEADING_RE.test(line)) return true;
  if (THEMATIC_BREAK_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (matchListLine(line) !== null) return true;
  if (isTableStart(lines, index)) return true;
  return false;
}

function parseListBlock(
  lines: string[],
  startIndex: number,
  baseIndent: number,
  ordered: boolean,
  depth: number,
): { block: ChatBlock; nextIndex: number } {
  const firstMatch = matchListLine(lines[startIndex] ?? "");
  const start = firstMatch?.start ?? 1;
  const items: ChatListItem[] = [];
  let i = startIndex;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (!line.trim()) {
      // Peek across blank lines to keep loose list items together if same type & indent
      let peek = i + 1;
      while (peek < lines.length && !(lines[peek] ?? "").trim()) {
        peek += 1;
      }
      const nextList = peek < lines.length ? matchListLine(lines[peek] ?? "") : null;
      if (nextList && nextList.ordered === ordered && Math.abs(nextList.indent - baseIndent) <= 1) {
        i = peek;
        continue;
      }
      break;
    }

    const listMatch = matchListLine(line);
    if (!listMatch) break;

    if (listMatch.indent < baseIndent - 1) break;
    if (listMatch.indent <= baseIndent + 1 && listMatch.ordered !== ordered) break;
    if (listMatch.indent > baseIndent + 1) break;

    let itemText = listMatch.content;
    let checked: boolean | undefined;

    if (!ordered) {
      const taskMatch = TASK_PREFIX_RE.exec(itemText);
      if (taskMatch) {
        checked = (taskMatch[1] ?? "").toLowerCase() === "x";
        itemText = taskMatch[2] ?? "";
      }
    }

    i += 1;
    const childLines: string[] = [];

    while (i < lines.length) {
      const contLine = lines[i] ?? "";
      if (!contLine.trim()) {
        let peek = i + 1;
        while (peek < lines.length && !(lines[peek] ?? "").trim()) {
          peek += 1;
        }
        const peekLine = lines[peek] ?? "";
        const peekList = matchListLine(peekLine);
        if (peekList && peekList.indent >= baseIndent + 2) {
          childLines.push("");
          i += 1;
          continue;
        }
        break;
      }

      const contList = matchListLine(contLine);
      if (contList) {
        if (contList.indent >= baseIndent + 2) {
          childLines.push(contLine);
          i += 1;
          continue;
        }
        break;
      }

      if (isBlockStarter(lines, i)) {
        break;
      }

      const leadingIndent = countIndentWidth(/^(\s*)/.exec(contLine)?.[1] ?? "");
      if (leadingIndent >= baseIndent + 2 || childLines.length === 0) {
        if (childLines.length > 0) {
          childLines.push(contLine);
        } else {
          itemText += `\n${contLine.trim()}`;
        }
        i += 1;
        continue;
      }

      break;
    }

    const children =
      childLines.length > 0 && depth < MAX_BLOCK_DEPTH
        ? parseChatBlocks(childLines.join("\n"), depth + 1)
        : [];

    items.push({
      inlines: parseInlineNodes(itemText.trim()),
      ...(checked !== undefined ? { checked } : {}),
      children,
    });
  }

  return {
    block: {
      type: "list",
      ordered,
      start,
      items,
    },
    nextIndex: i,
  };
}

export function parseChatBlocks(rawText: string, depth = 0): ChatBlock[] {
  const normalized = rawText.replace(/\r\n?/g, "\n");
  if (!normalized.trim()) return [];

  const lines = normalized.split("\n");
  const blocks: ChatBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 1. Fenced code block
    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? "```";
      const info = (fenceMatch[2] ?? "").trim();
      const fenceChar = marker[0] ?? "`";
      if (!(fenceChar === "`" && info.includes("`"))) {
        const language = info.split(/\s+/)[0] || null;
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length) {
          const codeLine = lines[i] ?? "";
          const closeRe = new RegExp(`^\\s{0,3}${fenceChar}{${marker.length},}\\s*$`);
          if (closeRe.test(codeLine)) {
            i += 1;
            break;
          }
          codeLines.push(codeLine);
          i += 1;
        }
        blocks.push({
          type: "code_block",
          language,
          code: codeLines.join("\n"),
        });
        continue;
      }
    }

    // 2. ATX Heading
    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const rawLevel = Math.min(6, Math.max(1, (headingMatch[1] ?? "#").length)) as
        1 | 2 | 3 | 4 | 5 | 6;
      const headingContent = (headingMatch[2] ?? "").replace(/\s+#+\s*$/, "").trim();
      blocks.push({
        type: "heading",
        level: rawLevel,
        inlines: parseInlineNodes(headingContent),
      });
      i += 1;
      continue;
    }

    // 3. Pipe Table
    if (isTableStart(lines, i)) {
      const alignments = parseTableSeparator(lines[i + 1] ?? "") ?? [];
      const rawHeaders = splitTableCells(lines[i] ?? "");
      const headers = alignments.map((_, colIdx) => parseInlineNodes(rawHeaders[colIdx] ?? ""));
      const rows: InlineNode[][][] = [];
      i += 2;
      while (i < lines.length) {
        const rowLine = lines[i] ?? "";
        if (!rowLine.trim() || !rowLine.includes("|") || isTableStart(lines, i)) {
          break;
        }
        if (
          FENCE_OPEN_RE.test(rowLine) ||
          HEADING_RE.test(rowLine) ||
          BLOCKQUOTE_RE.test(rowLine)
        ) {
          break;
        }
        const rawCells = splitTableCells(rowLine);
        rows.push(alignments.map((_, colIdx) => parseInlineNodes(rawCells[colIdx] ?? "")));
        i += 1;
      }
      blocks.push({
        type: "table",
        alignments,
        headers,
        rows,
      });
      continue;
    }

    // 4. Thematic Break (Horizontal Rule)
    if (THEMATIC_BREAK_RE.test(line)) {
      blocks.push({ type: "thematic_break" });
      i += 1;
      continue;
    }

    // 5. Blockquote
    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qLine = lines[i] ?? "";
        const qMatch = BLOCKQUOTE_RE.exec(qLine);
        if (qMatch) {
          quoteLines.push(qMatch[1] ?? "");
          i += 1;
          continue;
        }
        break;
      }
      const innerBlocks =
        depth < MAX_BLOCK_DEPTH
          ? parseChatBlocks(quoteLines.join("\n"), depth + 1)
          : [{ type: "paragraph" as const, inlines: parseInlineNodes(quoteLines.join("\n")) }];
      blocks.push({
        type: "blockquote",
        blocks: innerBlocks,
      });
      continue;
    }

    // 6. Ordered / Unordered List
    const listMatch = matchListLine(line);
    if (listMatch) {
      const { block, nextIndex } = parseListBlock(
        lines,
        i,
        listMatch.indent,
        listMatch.ordered,
        depth,
      );
      blocks.push(block);
      i = nextIndex;
      continue;
    }

    // 7. Paragraph (preserving single line breaks cleanly)
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && !isBlockStarter(lines, i)) {
      paraLines.push(lines[i] ?? "");
      i += 1;
    }
    blocks.push({
      type: "paragraph",
      inlines: parseInlineNodes(paraLines.join("\n").trim()),
    });
  }

  return blocks;
}

"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  parseChatBlocks,
  type ChatBlock,
  type InlineNode,
  type TextAlignment,
} from "../../lib/chat-text-formatter";
import { CheckIcon, CopyIcon } from "../Icons";

export type ChatBubbleVariant = "assistant" | "user" | "status" | "error";

interface VariantStyles {
  rootText: string;
  strong: string;
  em: string;
  del: string;
  inlineCode: string;
  link: string;
  headingTop: string;
  headingMid: string;
  headingSub: string;
  blockquote: string;
  listMarker: string;
  hr: string;
  tableWrap: string;
  tableHead: string;
  tableHeadCell: string;
  tableRow: string;
  tableCell: string;
  taskBoxDone: string;
  taskBoxOpen: string;
}

const VARIANT_STYLES: Record<ChatBubbleVariant, VariantStyles> = {
  assistant: {
    rootText: "text-slate-100",
    strong: "font-semibold text-white",
    em: "italic text-amber-100/95",
    del: "line-through text-slate-400",
    inlineCode:
      "rounded-md border border-borderSubtle/80 bg-canvas/85 px-1.5 py-0.5 font-mono text-[0.8125rem] text-amber-200 [overflow-wrap:anywhere]",
    link: "font-medium text-accent underline decoration-accent/55 underline-offset-2 transition hover:text-accentHover hover:decoration-accentHover",
    headingTop: "mt-3 first:mt-0 text-base font-semibold tracking-tight text-white",
    headingMid: "mt-2.5 first:mt-0 text-[0.9375rem] font-semibold text-amber-200",
    headingSub: "mt-2 first:mt-0 text-xs font-semibold uppercase tracking-wider text-slate-300",
    blockquote: "border-l-2 border-accent/70 bg-canvas/50 px-3.5 py-2 rounded-r-xl text-slate-200",
    listMarker: "marker:text-accent/85",
    hr: "my-3 border-borderSubtle",
    tableWrap: "my-2 max-w-full overflow-x-auto rounded-xl border border-borderSubtle bg-canvas/60",
    tableHead: "bg-surface/90 text-left text-xs font-semibold text-slate-200",
    tableHeadCell: "border-b border-borderSubtle px-3 py-2",
    tableRow: "border-b border-borderSubtle/60 last:border-b-0",
    tableCell: "px-3 py-2 text-xs text-slate-200 align-top",
    taskBoxDone:
      "mt-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-emerald-400/60 bg-emerald-500/20 text-emerald-300",
    taskBoxOpen:
      "mt-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-borderStrong bg-canvas/70",
  },
  user: {
    rootText: "text-slate-950",
    strong: "font-bold text-slate-950",
    em: "italic text-slate-900",
    del: "line-through text-slate-800/75",
    inlineCode:
      "rounded-md bg-slate-950/15 px-1.5 py-0.5 font-mono text-[0.8125rem] font-semibold text-slate-950 [overflow-wrap:anywhere]",
    link: "font-semibold text-slate-950 underline decoration-slate-950/65 underline-offset-2 transition hover:decoration-slate-950",
    headingTop: "mt-2.5 first:mt-0 text-base font-bold tracking-tight text-slate-950",
    headingMid: "mt-2 first:mt-0 text-[0.9375rem] font-bold text-slate-950",
    headingSub: "mt-2 first:mt-0 text-xs font-bold uppercase tracking-wider text-slate-900",
    blockquote:
      "border-l-2 border-slate-950/50 bg-slate-950/10 px-3.5 py-2 rounded-r-xl text-slate-950",
    listMarker: "marker:text-slate-950/75",
    hr: "my-2.5 border-slate-950/25",
    tableWrap:
      "my-2 max-w-full overflow-x-auto rounded-xl border border-slate-950/25 bg-slate-950/10",
    tableHead: "bg-slate-950/15 text-left text-xs font-bold text-slate-950",
    tableHeadCell: "border-b border-slate-950/20 px-3 py-2",
    tableRow: "border-b border-slate-950/15 last:border-b-0",
    tableCell: "px-3 py-2 text-xs text-slate-950 align-top",
    taskBoxDone:
      "mt-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-slate-950/60 bg-slate-950/15 text-slate-950",
    taskBoxOpen:
      "mt-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-slate-950/45 bg-transparent",
  },
  status: {
    rootText: "text-sky-100",
    strong: "font-semibold text-white",
    em: "italic text-sky-200",
    del: "line-through text-sky-300/70",
    inlineCode:
      "rounded-md border border-sky-400/30 bg-sky-950/75 px-1.5 py-0.5 font-mono text-[0.8125rem] text-sky-100 [overflow-wrap:anywhere]",
    link: "font-medium text-sky-200 underline decoration-sky-200/60 underline-offset-2 transition hover:text-white",
    headingTop: "mt-2.5 first:mt-0 text-base font-semibold tracking-tight text-white",
    headingMid: "mt-2 first:mt-0 text-[0.9375rem] font-semibold text-sky-100",
    headingSub: "mt-2 first:mt-0 text-xs font-semibold uppercase tracking-wider text-sky-200",
    blockquote: "border-l-2 border-sky-400/60 bg-sky-950/55 px-3.5 py-2 rounded-r-xl text-sky-100",
    listMarker: "marker:text-sky-300",
    hr: "my-2.5 border-sky-400/30",
    tableWrap: "my-2 max-w-full overflow-x-auto rounded-xl border border-sky-400/30 bg-sky-950/55",
    tableHead: "bg-sky-950/80 text-left text-xs font-semibold text-white",
    tableHeadCell: "border-b border-sky-400/30 px-3 py-2",
    tableRow: "border-b border-sky-400/20 last:border-b-0",
    tableCell: "px-3 py-2 text-xs text-sky-100 align-top",
    taskBoxDone:
      "mt-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-sky-300/60 bg-sky-400/20 text-sky-100",
    taskBoxOpen:
      "mt-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-sky-400/45 bg-sky-950/50",
  },
  error: {
    rootText: "text-rose-100",
    strong: "font-semibold text-white",
    em: "italic text-rose-200",
    del: "line-through text-rose-300/75",
    inlineCode:
      "rounded-md border border-rose-400/35 bg-rose-950/80 px-1.5 py-0.5 font-mono text-[0.8125rem] text-rose-100 [overflow-wrap:anywhere]",
    link: "font-medium text-rose-200 underline decoration-rose-200/60 underline-offset-2 transition hover:text-white",
    headingTop: "mt-2.5 first:mt-0 text-base font-semibold tracking-tight text-white",
    headingMid: "mt-2 first:mt-0 text-[0.9375rem] font-semibold text-rose-100",
    headingSub: "mt-2 first:mt-0 text-xs font-semibold uppercase tracking-wider text-rose-200",
    blockquote:
      "border-l-2 border-rose-400/70 bg-rose-950/75 px-3.5 py-2 rounded-r-xl text-rose-100",
    listMarker: "marker:text-rose-300",
    hr: "my-2.5 border-rose-400/35",
    tableWrap:
      "my-2 max-w-full overflow-x-auto rounded-xl border border-rose-400/35 bg-rose-950/70",
    tableHead: "bg-rose-950/90 text-left text-xs font-semibold text-white",
    tableHeadCell: "border-b border-rose-400/35 px-3 py-2",
    tableRow: "border-b border-rose-400/20 last:border-b-0",
    tableCell: "px-3 py-2 text-xs text-rose-100 align-top",
    taskBoxDone:
      "mt-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-rose-300/60 bg-rose-400/20 text-rose-100",
    taskBoxOpen:
      "mt-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-rose-400/50 bg-rose-950/60",
  },
};

function findMinHeadingLevel(blocks: ChatBlock[]): number {
  let minLevel = 6;
  for (const block of blocks) {
    if (block.type === "heading") {
      if (block.level < minLevel) minLevel = block.level;
    } else if (block.type === "blockquote") {
      const innerMin = findMinHeadingLevel(block.blocks);
      if (innerMin < minLevel) minLevel = innerMin;
    } else if (block.type === "list") {
      for (const item of block.items) {
        const innerMin = findMinHeadingLevel(item.children);
        if (innerMin < minLevel) minLevel = innerMin;
      }
    }
  }
  return minLevel;
}

function alignmentClass(alignment: TextAlignment): string {
  switch (alignment) {
    case "center":
      return "text-center";
    case "right":
      return "text-right";
    case "left":
    case "none":
    default:
      return "text-left";
  }
}

function renderInlines(nodes: InlineNode[], styles: VariantStyles, keyPrefix: string): ReactNode {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case "text":
        return <Fragment key={key}>{node.value}</Fragment>;
      case "line_break":
        return <br key={key} />;
      case "code":
        return (
          <code key={key} className={styles.inlineCode}>
            {node.value}
          </code>
        );
      case "strong":
        return (
          <strong key={key} className={styles.strong}>
            {renderInlines(node.children, styles, key)}
          </strong>
        );
      case "em":
        return (
          <em key={key} className={styles.em}>
            {renderInlines(node.children, styles, key)}
          </em>
        );
      case "del":
        return (
          <del key={key} className={styles.del}>
            {renderInlines(node.children, styles, key)}
          </del>
        );
      case "link":
        return (
          <a
            key={key}
            href={node.href}
            className={styles.link}
            {...(node.isExternal ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          >
            {renderInlines(node.label, styles, key)}
          </a>
        );
    }
  });
}

export function CopyActionButton({
  text,
  idleLabel = "Copy",
  copiedLabel = "Copied",
  idleAriaLabel,
  copiedAriaLabel,
  showIdleText = true,
  className,
}: {
  text: string;
  idleLabel?: string;
  copiedLabel?: string;
  idleAriaLabel: string;
  copiedAriaLabel: string;
  showIdleText?: boolean;
  className: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={copied ? copiedAriaLabel : idleAriaLabel}
      className={className}
    >
      {copied ? (
        <>
          <CheckIcon className="h-3 w-3 text-emerald-400" />
          <span>{copiedLabel}</span>
        </>
      ) : (
        <>
          <CopyIcon className="h-3 w-3" />
          {showIdleText && <span>{idleLabel}</span>}
        </>
      )}
    </button>
  );
}

function CodeBlockCard({ language, code }: { language: string | null; code: string }) {
  return (
    <div className="my-2 overflow-hidden rounded-xl border border-borderSubtle bg-canvas/90 text-slate-100">
      <div className="flex items-center justify-between gap-2 border-b border-borderSubtle bg-surface/90 px-3 py-1.5">
        <span className="font-mono text-[0.6875rem] uppercase tracking-wider text-slate-400">
          {language ?? "code"}
        </span>
        <CopyActionButton
          text={code}
          idleAriaLabel="Copy code snippet"
          copiedAriaLabel="Copied code snippet"
          className="inline-flex min-h-6 min-w-6 items-center gap-1 rounded-md border border-borderSubtle bg-surfaceElevated px-2 py-0.5 text-[0.6875rem] font-medium text-slate-200 transition hover:border-accent hover:text-white"
        />
      </div>
      <pre className="max-w-full overflow-x-auto p-3 font-mono text-xs leading-relaxed text-slate-100">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderHeading(
  level: 1 | 2 | 3 | 4 | 5 | 6,
  minHeadingLevel: number,
  inlines: InlineNode[],
  styles: VariantStyles,
  key: string,
): ReactNode {
  const normalizedLevel = Math.min(6, 3 + Math.max(0, level - minHeadingLevel));
  const headingClass =
    normalizedLevel === 3
      ? `${styles.headingTop} text-balance`
      : normalizedLevel === 4
        ? `${styles.headingMid} text-balance`
        : `${styles.headingSub} text-balance`;
  const children = renderInlines(inlines, styles, key);

  switch (normalizedLevel) {
    case 3:
      return (
        <h3 key={key} className={headingClass}>
          {children}
        </h3>
      );
    case 4:
      return (
        <h4 key={key} className={headingClass}>
          {children}
        </h4>
      );
    case 5:
      return (
        <h5 key={key} className={headingClass}>
          {children}
        </h5>
      );
    default:
      return (
        <h6 key={key} className={headingClass}>
          {children}
        </h6>
      );
  }
}

function renderBlocks(
  blocks: ChatBlock[],
  styles: VariantStyles,
  minHeadingLevel: number,
  keyPrefix: string,
): ReactNode {
  return blocks.map((block, index) => {
    const key = `${keyPrefix}-${index}`;

    switch (block.type) {
      case "heading":
        return renderHeading(block.level, minHeadingLevel, block.inlines, styles, key);

      case "paragraph":
        return (
          <p key={key} className="max-w-[68ch] text-pretty leading-[1.6]">
            {renderInlines(block.inlines, styles, key)}
          </p>
        );

      case "code_block":
        return <CodeBlockCard key={key} language={block.language} code={block.code} />;

      case "thematic_break":
        return <hr key={key} className={styles.hr} />;

      case "blockquote":
        return (
          <blockquote key={key} className={`${styles.blockquote} space-y-2 text-pretty`}>
            {renderBlocks(block.blocks, styles, minHeadingLevel, key)}
          </blockquote>
        );

      case "list": {
        const hasTasks = !block.ordered && block.items.some((it) => it.checked !== undefined);
        if (block.ordered) {
          return (
            <ol
              key={key}
              start={block.start !== 1 ? block.start : undefined}
              className={`max-w-[68ch] list-decimal space-y-1.5 pl-5 ${styles.listMarker}`}
            >
              {block.items.map((item, itemIdx) => {
                const itemKey = `${key}-li-${itemIdx}`;
                return (
                  <li key={itemKey} className="text-pretty pl-0.5 leading-[1.6]">
                    <div>{renderInlines(item.inlines, styles, itemKey)}</div>
                    {item.children.length > 0 && (
                      <div className="mt-1.5 space-y-1.5">
                        {renderBlocks(item.children, styles, minHeadingLevel, `${itemKey}-sub`)}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          );
        }

        return (
          <ul
            key={key}
            {...(hasTasks ? { role: "list" } : {})}
            className={`max-w-[68ch] space-y-1.5 ${
              hasTasks ? "list-none pl-1" : `list-disc pl-5 ${styles.listMarker}`
            }`}
          >
            {block.items.map((item, itemIdx) => {
              const itemKey = `${key}-li-${itemIdx}`;
              const isTask = item.checked !== undefined;
              return (
                <li
                  key={itemKey}
                  className={`text-pretty leading-[1.6] ${isTask ? "flex items-start gap-2" : "pl-0.5"}`}
                >
                  {isTask && (
                    <span
                      aria-hidden="true"
                      className={item.checked ? styles.taskBoxDone : styles.taskBoxOpen}
                    >
                      {item.checked && <CheckIcon className="h-3 w-3" />}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    {isTask && (
                      <span className="visually-hidden">
                        {item.checked ? "Completed: " : "Not completed: "}
                      </span>
                    )}
                    <div>{renderInlines(item.inlines, styles, itemKey)}</div>
                    {item.children.length > 0 && (
                      <div className="mt-1.5 space-y-1.5">
                        {renderBlocks(item.children, styles, minHeadingLevel, `${itemKey}-sub`)}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        );
      }

      case "table":
        return (
          <div key={key} className={styles.tableWrap}>
            <table className="w-full border-collapse text-left">
              <caption className="visually-hidden">Formatted response table</caption>
              <thead className={styles.tableHead}>
                <tr>
                  {block.headers.map((headerCells, colIdx) => (
                    <th
                      key={`${key}-th-${colIdx}`}
                      scope="col"
                      className={`${styles.tableHeadCell} ${alignmentClass(block.alignments[colIdx] ?? "none")}`}
                    >
                      {renderInlines(headerCells, styles, `${key}-th-${colIdx}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rowIdx) => (
                  <tr key={`${key}-tr-${rowIdx}`} className={styles.tableRow}>
                    {row.map((cell, colIdx) => (
                      <td
                        key={`${key}-td-${rowIdx}-${colIdx}`}
                        className={`${styles.tableCell} ${alignmentClass(block.alignments[colIdx] ?? "none")}`}
                      >
                        {renderInlines(cell, styles, `${key}-td-${rowIdx}-${colIdx}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

export function FormattedChatText({
  content,
  variant = "assistant",
}: {
  content: string;
  variant?: ChatBubbleVariant;
}) {
  const blocks = useMemo(() => parseChatBlocks(content), [content]);
  const styles = VARIANT_STYLES[variant];
  const minHeadingLevel = useMemo(() => findMinHeadingLevel(blocks), [blocks]);

  if (blocks.length === 0) {
    return null;
  }

  return (
    <div className={`space-y-2.5 text-sm [overflow-wrap:anywhere] ${styles.rootText}`}>
      {renderBlocks(blocks, styles, minHeadingLevel, "chat-block")}
    </div>
  );
}

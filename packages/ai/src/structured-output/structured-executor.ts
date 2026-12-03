import type { z } from "zod";
import { ExternalProviderError } from "@story-engine/shared";

export class ConcurrencyLimiter {
  private activeCount = 0;
  private readonly queue: Array<() => void> = [];

  constructor(private readonly maxConcurrent: number) { }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.activeCount >= this.maxConcurrent) {
      await new Promise<void>((resolve) => {
        this.queue.push(resolve);
      });
    }
    this.activeCount += 1;
    try {
      return await fn();
    } finally {
      this.activeCount -= 1;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

function stripLeadingReasoningBlocks(rawText: string): string {
  return rawText
    .replace(/^\s*<(?:think|reasoning|thought)>[\s\S]*?<\/(?:think|reasoning|thought)>\s*/gi, "")
    .trim();
}

function findBalancedJsonObjects(text: string): string[] {
  const candidates: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === "{") {
      if (depth === 0) {
        start = i;
      }
      depth += 1;
    } else if (ch === "}") {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && start !== -1) {
          candidates.push(text.slice(start, i + 1).trim());
          start = -1;
        }
      }
    }
  }

  return candidates;
}

export function extractJsonCandidate(rawText: string): string {
  const stripped = stripLeadingReasoningBlocks(rawText);

  const fencedMatches = [...stripped.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  if (fencedMatches.length > 0) {
    const blocks = fencedMatches
      .map((match) => match[1]?.trim() ?? "")
      .filter((block) => block.length > 0);
    for (const block of blocks) {
      try {
        JSON.parse(block);
        return block;
      } catch {
        // Try remaining fenced blocks or fall through to balanced extraction
      }
    }
    if (blocks.length === 1 && blocks[0]) {
      return blocks[0];
    }
  }

  // Strip unclosed opening markdown fence if model omitted the closing fence
  const withoutOpenFence = stripped.replace(/^```(?:json)?\s*\n?/i, "").trim();

  // Unwrap double-encoded JSON string literals before scanning for `{...}` inside escaped text
  if (withoutOpenFence.startsWith('"')) {
    try {
      const unwrapped = JSON.parse(withoutOpenFence) as unknown;
      if (typeof unwrapped === "string") {
        const inner = unwrapped.trim();
        if (inner.startsWith("{") || inner.startsWith("[")) {
          return extractJsonCandidate(inner);
        }
      }
    } catch {
      // Fall through to object extraction
    }
  }

  const balancedObjects = findBalancedJsonObjects(withoutOpenFence);
  let largestValidObject: string | null = null;
  for (const objText of balancedObjects) {
    try {
      const parsed = JSON.parse(objText) as unknown;
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        (!largestValidObject || objText.length > largestValidObject.length)
      ) {
        largestValidObject = objText;
      }
    } catch {
      // Ignore non-JSON brace blocks
    }
  }
  if (largestValidObject) {
    return largestValidObject;
  }

  const firstBrace = withoutOpenFence.indexOf("{");
  const lastBrace = withoutOpenFence.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return withoutOpenFence.slice(firstBrace, lastBrace + 1).trim();
  }
  return withoutOpenFence;
}

export function parseJsonCandidate(rawText: string): {
  parsed: unknown;
  isJsonValid: boolean;
  parseError?: string;
} {
  const candidateText = extractJsonCandidate(rawText);
  try {
    let parsed = JSON.parse(candidateText) as unknown;
    // Unwrap double-encoded JSON strings when models serialize JSON inside a string literal
    if (typeof parsed === "string") {
      const inner = parsed.trim();
      if (inner.startsWith("{") || inner.startsWith("[")) {
        try {
          parsed = JSON.parse(extractJsonCandidate(inner)) as unknown;
        } catch {
          // Keep outer string so validation error surfaces cleanly
        }
      }
    }
    return { parsed, isJsonValid: true };
  } catch (err) {
    return {
      parsed: rawText,
      isJsonValid: false,
      parseError: err instanceof Error ? err.message : String(err),
    };
  }
}

export function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
    .join("; ");
}

export async function validateOrRepairStructuredOutput<TSchema extends z.ZodTypeAny>(params: {
  schema: TSchema;
  initialRaw: unknown;
  maxRepairAttempts: number;
  repairFn: (validationSummary: string, priorOutput: unknown) => Promise<unknown>;
}): Promise<{ data: z.infer<TSchema>; repairAttempts: number }> {
  let currentRaw = params.initialRaw;

  for (let attempts = 0; attempts <= params.maxRepairAttempts; attempts += 1) {
    let candidate = currentRaw;
    let parseError: string | undefined;
    if (typeof candidate === "string") {
      const jsonAttempt = parseJsonCandidate(candidate);
      candidate = jsonAttempt.parsed;
      parseError = jsonAttempt.parseError;
    }

    const parsed = params.schema.safeParse(candidate);
    if (parsed.success) {
      return { data: parsed.data as z.infer<TSchema>, repairAttempts: attempts };
    }

    const summary =
      typeof candidate === "string"
        ? candidate.trim().length === 0
          ? `Response was empty (${formatZodIssues(parsed.error)})`
          : `Response was not valid JSON (${parseError ? `${parseError}; ` : ""}${formatZodIssues(parsed.error)})`
        : formatZodIssues(parsed.error);

    if (attempts >= params.maxRepairAttempts) {
      throw new ExternalProviderError(
        `Model output failed schema validation after ${attempts} repair attempt(s): ${summary}`,
        false,
      );
    }

    currentRaw = await params.repairFn(summary, currentRaw);
  }

  throw new ExternalProviderError("Model output failed schema validation.", false);
}

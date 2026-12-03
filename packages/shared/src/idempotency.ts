import { createHash } from "node:crypto";

export function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record).sort();
  const entries = sortedKeys.map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key])}`);
  return `{${entries.join(",")}}`;
}

export function computeRequestFingerprint(payload: unknown): string {
  return createHash("sha256").update(stableSerialize(payload)).digest("hex");
}

export function resolveIdempotencyKey(params: {
  explicitKey?: string | undefined;
  userId: string;
  operation: string;
  targetId: string;
  payload: unknown;
}): string {
  const trimmed = params.explicitKey?.trim();
  if (trimmed && trimmed.length > 0) {
    return `${params.userId}:${params.operation}:${params.targetId}:${trimmed}`;
  }
  const fingerprint = computeRequestFingerprint(params.payload);
  return `${params.userId}:${params.operation}:${params.targetId}:${fingerprint}`;
}

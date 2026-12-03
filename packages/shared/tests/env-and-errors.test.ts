import { describe, expect, it } from "vitest";
import { Writable } from "node:stream";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  computeRequestFingerprint,
  createLogger,
  loadAiEnv,
  loadApiEnv,
  resolveIdempotencyKey,
  toPublicError,
} from "../src/index.js";

describe("shared env validation", () => {
  it("loads valid API env with defaults", () => {
    const env = loadApiEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
      REDIS_URL: "redis://localhost:6379",
      AUTH_SECRET: "a-very-long-secret-value-at-least-32-chars",
    });

    expect(env.API_PORT).toBe(4000);
    expect(env.COOKIE_SECURE).toBe(false);
  });

  it("throws descriptive error when required values are missing or invalid", () => {
    expect(() =>
      loadApiEnv({
        NODE_ENV: "test",
        DATABASE_URL: "",
        REDIS_URL: "redis://localhost:6379",
        AUTH_SECRET: "too-short",
      }),
    ).toThrow(/Invalid environment configuration/);
  });
});

describe("shared errors and idempotency", () => {
  it("formats AppError without leaking internal details", () => {
    const err = new NotFoundError("Universe not found.");
    const res = toPublicError(err, "req-123");
    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({
      error: {
        code: "RESOURCE_NOT_FOUND",
        message: "Universe not found.",
        requestId: "req-123",
      },
    });
  });

  it("masks unknown errors to generic 500", () => {
    const res = toPublicError(new Error("SECRET DB CONNECTION STRING"), "req-456");
    expect(res.statusCode).toBe(500);
    expect(res.body.error.message).not.toContain("SECRET");
  });

  it("produces deterministic fingerprints regardless of key order", () => {
    const a = computeRequestFingerprint({ b: 2, a: 1, nested: { y: true, x: "hi" } });
    const b = computeRequestFingerprint({ nested: { x: "hi", y: true }, a: 1, b: 2 });
    expect(a).toBe(b);
  });

  it("scopes explicit idempotency keys by user and target", () => {
    const k1 = resolveIdempotencyKey({
      explicitKey: "abc",
      userId: "u1",
      operation: "generate-episode",
      targetId: "ep1",
      payload: {},
    });
    const k2 = resolveIdempotencyKey({
      explicitKey: "abc",
      userId: "u2",
      operation: "generate-episode",
      targetId: "ep1",
      payload: {},
    });
    expect(k1).not.toBe(k2);
  });

  it("creates structured logger that redacts secrets", () => {
    const lines: string[] = [];
    const destination = new Writable({
      write(chunk: Buffer | string, _encoding, callback) {
        lines.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
        callback();
      },
    });

    const logger = createLogger({ service: "test", level: "info", destination });
    logger.info({ apiKey: "sk-live-secret-123", requestId: "req-1" }, "provider_call");

    const combined = lines.join("");
    expect(combined).toContain("[REDACTED]");
    expect(combined).not.toContain("sk-live-secret-123");
    expect(new ValidationError().statusCode).toBe(400);
    expect(new ConflictError("Stale", "STALE_VERSION").code).toBe("STALE_VERSION");
  });

  it("defaults AI env to AWS Bedrock and redacts AWS credentials in logs", () => {
    const aiEnv = loadAiEnv({ NODE_ENV: "test" });
    expect(aiEnv.LLM_PROVIDER).toBe("bedrock");
    expect(aiEnv.LLM_MODEL).toBe("openai.gpt-oss-120b-1:0");
    expect(aiEnv.AWS_REGION).toBe("us-east-1");
    expect(aiEnv.LLM_MAX_TOKENS).toBe(4096);

    const normalizedRegionEnv = loadAiEnv({
      NODE_ENV: "test",
      AWS_REGION: "   ",
      LLM_MAX_TOKENS: "512",
    });
    expect(normalizedRegionEnv.AWS_REGION).toBe("us-east-1");
    expect(normalizedRegionEnv.LLM_MAX_TOKENS).toBe(512);

    const lines: string[] = [];
    const destination = new Writable({
      write(chunk: Buffer | string, _encoding, callback) {
        lines.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
        callback();
      },
    });
    const logger = createLogger({ service: "test-aws", level: "info", destination });
    logger.info(
      {
        AWS_ACCESS_KEY_ID: "AKIAEXAMPLE123",
        AWS_SECRET_ACCESS_KEY: "super-secret-aws-key",
      },
      "aws_config",
    );
    const output = lines.join("");
    expect(output).not.toContain("AKIAEXAMPLE123");
    expect(output).not.toContain("super-secret-aws-key");
    expect(output).toContain("[REDACTED]");
  });
});

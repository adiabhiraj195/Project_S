import request from "supertest";
import { describe, expect, it } from "vitest";
import type { HealthCheckResponse } from "@story-engine/contracts";
import { createLogger } from "@story-engine/shared";
import { createApp } from "../src/app.js";

interface SuccessEnvelope<T> {
  data: T;
}

interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    requestId: string;
  };
}

describe("API health and error envelopes", () => {
  const silentLogger = createLogger({ service: "api-test", level: "silent" });

  it("returns 200 on /health with X-Request-Id header", async () => {
    const app = createApp({
      corsOrigin: "http://localhost:3000",
      logger: silentLogger,
      readiness: {
        checkDatabase: () => Promise.resolve(true),
        checkRedis: () => Promise.resolve(true),
      },
    });

    const response = await request(app).get("/health").set("X-Request-Id", "req-test-1");
    const body = response.body as SuccessEnvelope<HealthCheckResponse>;
    expect(response.status).toBe(200);
    expect(response.headers["x-request-id"]).toBe("req-test-1");
    expect(body.data.status).toBe("ok");
    expect(body.data.service).toBe("api");
  });

  it("returns 200 on /ready when database and redis are healthy", async () => {
    const app = createApp({
      corsOrigin: "http://localhost:3000",
      logger: silentLogger,
      readiness: {
        checkDatabase: () => Promise.resolve(true),
        checkRedis: () => Promise.resolve(true),
      },
    });

    const response = await request(app).get("/api/v1/ready");
    const body = response.body as SuccessEnvelope<HealthCheckResponse>;
    expect(response.status).toBe(200);
    expect(body.data.checks).toEqual({
      database: "ok",
      redis: "ok",
    });
  });

  it("returns 503 on /ready when redis or database fails", async () => {
    const app = createApp({
      corsOrigin: "http://localhost:3000",
      logger: silentLogger,
      readiness: {
        checkDatabase: () => Promise.resolve(true),
        checkRedis: () => Promise.resolve(false),
      },
    });

    const response = await request(app).get("/ready");
    const body = response.body as SuccessEnvelope<HealthCheckResponse>;
    expect(response.status).toBe(503);
    expect(body.data.status).toBe("unavailable");
    expect(body.data.checks?.redis).toBe("error");
  });

  it("returns standardized error envelope for unknown routes", async () => {
    const app = createApp({
      corsOrigin: "http://localhost:3000",
      logger: silentLogger,
      readiness: {
        checkDatabase: () => Promise.resolve(true),
        checkRedis: () => Promise.resolve(true),
      },
    });

    const response = await request(app).get("/api/v1/does-not-exist");
    const body = response.body as ErrorEnvelope;
    expect(response.status).toBe(404);
    expect(body.error.code).toBe("RESOURCE_NOT_FOUND");
    expect(typeof body.error.requestId).toBe("string");
  });
});

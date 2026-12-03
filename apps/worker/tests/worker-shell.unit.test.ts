import { describe, expect, it, vi } from "vitest";
import { createLogger, loadWorkerEnv } from "@story-engine/shared";
import { startWorkerRuntime } from "../src/worker.js";

describe("Worker shell runtime", () => {
  it("reports readiness and handles graceful shutdown cleanly", async () => {
    const closeConnections = vi.fn(() => Promise.resolve());
    const env = loadWorkerEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
      REDIS_URL: "redis://localhost:6379",
    });

    const handle = await startWorkerRuntime({
      env,
      logger: createLogger({ service: "worker-test", level: "silent" }),
      checkDatabase: () => Promise.resolve(true),
      checkRedis: () => Promise.resolve(true),
      closeConnections,
    });

    const ready = await handle.isReady();
    expect(ready).toEqual({ database: true, redis: true, ok: true });

    await handle.shutdown("SIGTERM");
    expect(closeConnections).toHaveBeenCalledTimes(1);

    const afterShutdown = await handle.isReady();
    expect(afterShutdown.ok).toBe(false);
  });
});

import { Router } from "express";
import type { HealthCheckResponse } from "@story-engine/contracts";
import { asyncHandler } from "../middleware/async-handler.js";

export interface ReadinessDependencies {
  checkDatabase: () => Promise<boolean>;
  checkRedis: () => Promise<boolean>;
}

export function createHealthRouter(deps: ReadinessDependencies): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    const payload: HealthCheckResponse = {
      status: "ok",
      service: "api",
      timestamp: new Date().toISOString(),
    };
    res.status(200).json({ data: payload });
  });

  router.get(
    "/ready",
    asyncHandler(async (_req, res) => {
      const [dbOk, redisOk] = await Promise.all([deps.checkDatabase(), deps.checkRedis()]);
      const allOk = dbOk && redisOk;
      const payload: HealthCheckResponse = {
        status: allOk ? "ok" : "unavailable",
        service: "api",
        timestamp: new Date().toISOString(),
        checks: {
          database: dbOk ? "ok" : "error",
          redis: redisOk ? "ok" : "error",
        },
      };
      res.status(allOk ? 200 : 503).json({ data: payload });
    }),
  );

  return router;
}

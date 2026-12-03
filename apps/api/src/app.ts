import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { createLogger, type AppLogger } from "@story-engine/shared";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { createRequestIdMiddleware } from "./middleware/request-id.js";
import { createApiV1Router, type ApiV1Dependencies } from "./routes/api-v1.js";
import { createHealthRouter, type ReadinessDependencies } from "./routes/health.js";

export interface CreateAppOptions {
  corsOrigin: string;
  readiness: ReadinessDependencies;
  logger?: AppLogger;
  apiV1?: Omit<ApiV1Dependencies, "corsOrigin">;
}

export function createApp(options: CreateAppOptions): Express {
  const app = express();
  const logger = options.logger ?? createLogger({ service: "api" });

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      origin: options.corsOrigin.split(",").map((origin) => origin.trim()),
      credentials: true,
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: "2mb" }));
  app.use(createRequestIdMiddleware(logger));

  const healthRouter = createHealthRouter(options.readiness);
  app.use(healthRouter);
  app.use("/api/v1", healthRouter);

  if (options.apiV1) {
    app.use(
      "/api/v1",
      createApiV1Router({
        ...options.apiV1,
        corsOrigin: options.corsOrigin,
      }),
    );
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

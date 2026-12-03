import { Redis } from "ioredis";
import {
  checkDatabaseConnection,
  createPgPool,
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import {
  EpisodeService,
  GenerationRunService,
  NOOP_EPISODE_AUDIO_PROVIDER,
  ReviewApprovalService,
  StoryArcService,
  UniverseService,
  type EpisodeAudioProvider,
} from "@story-engine/domain";
import { createLogger, loadApiEnv } from "@story-engine/shared";
import { createApp } from "./app.js";
import { BullMqJobDispatcher } from "./modules/generation-runs/job-dispatcher.js";

async function main(): Promise<void> {
  const env = loadApiEnv();
  const logger = createLogger({ service: "api", level: env.LOG_LEVEL });
  const pgPool = createPgPool(env.DATABASE_URL);
  const prisma = createPrismaClient(env.DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);

  const universeService = new UniverseService(repos, uow);
  const storyArcService = new StoryArcService(repos, uow);
  const episodeService = new EpisodeService(repos, uow);
  const reviewApprovalService = new ReviewApprovalService(repos, uow);
  const generationRunService = new GenerationRunService(repos, uow);

  const ttsProvider: EpisodeAudioProvider =
    env.TTS_PROVIDER === "openai" &&
    (env.TTS_API_KEY.trim().length > 0 || (process.env["OPENAI_API_KEY"] ?? "").trim().length > 0)
      ? {
          providerName: "openai",
          isConfigured: () => true,
        }
      : NOOP_EPISODE_AUDIO_PROVIDER;

  const redis = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
  });

  try {
    await redis.connect();
  } catch (error) {
    logger.warn(
      { err: error instanceof Error ? error.message : String(error) },
      "redis_initial_connect_deferred",
    );
  }

  const jobDispatcher = new BullMqJobDispatcher(redis);

  const app = createApp({
    corsOrigin: env.CORS_ORIGIN,
    logger,
    readiness: {
      checkDatabase: () => checkDatabaseConnection(pgPool),
      checkRedis: async () => {
        try {
          await redis.ping();
          return true;
        } catch {
          return false;
        }
      },
    },
    apiV1: {
      repos,
      uow,
      universeService,
      storyArcService,
      episodeService,
      reviewApprovalService,
      generationRunService,
      jobDispatcher,
      ttsProvider,
      cookieSecure: env.COOKIE_SECURE,
      sessionTtlHours: env.SESSION_TTL_HOURS,
    },
  });

  const server = app.listen(env.API_PORT, () => {
    logger.info({ port: env.API_PORT, nodeEnv: env.NODE_ENV }, "api_server_listening");
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, "api_shutdown_initiated");
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    await Promise.allSettled([
      jobDispatcher.close(),
      redis.quit(),
      prisma.$disconnect(),
      pgPool.end(),
    ]);
    logger.info("api_shutdown_complete");
    process.exit(0);
  };

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

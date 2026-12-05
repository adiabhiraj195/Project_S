import path from "node:path";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { Worker } from "bullmq";
import { Redis } from "ioredis";
import {
  configureLangSmithFromEnv,
  createChatModelProviderFromEnv,
  createEmbeddingProviderFromEnv,
  flushLangSmithTraces,
  type ChatModelProvider,
  type EmbeddingProvider,
} from "@story-engine/ai";
import {
  checkDatabaseConnection,
  createPgPool,
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import {
  OutboxService,
  StoryMemoryService,
  type RepositoryRegistry,
  type UnitOfWork,
} from "@story-engine/domain";
import {
  QUEUE_NAMES,
  createLogger,
  loadWorkerEnv,
  type AppLogger,
  type WorkerEnv,
} from "@story-engine/shared";
import { AutoEpisodeScheduler } from "./processors/auto-episode-scheduler.js";
import {
  createGenerationJobProcessor,
  type WorkflowExecutorRegistry,
} from "./processors/generation-processor.js";
import {
  createMemoryIndexingProcessor,
  type MemoryIndexerService,
} from "./processors/memory-indexing-processor.js";
import {
  createOutboxProcessor,
  type AutoEpisodeCheckHandler,
} from "./processors/outbox-processor.js";
import {
  WORKER_BACKOFF_SETTINGS,
  asBullConnection,
  createWorkerQueues,
} from "./queues/queue-definitions.js";
import { ArcWorkflowExecutor } from "./workflows/arc-workflow.js";
import {
  createCreationOrchestrationProcessor,
  CreativeDirectorOrchestrator,
} from "./workflows/creative-director.js";
import { EpisodeFormatConversionWorkflowExecutor } from "./workflows/episode-conversion-workflow.js";
import { EpisodeWorkflowExecutor } from "./workflows/episode-workflow.js";
import { UniverseWorkflowExecutor } from "./workflows/universe-workflow.js";

export interface WorkerRuntimeDeps {
  env: WorkerEnv;
  logger: AppLogger;
  checkDatabase: () => Promise<boolean>;
  checkRedis: () => Promise<boolean>;
  closeConnections: () => Promise<void>;
  repos?: RepositoryRegistry;
  uow?: UnitOfWork;
  redis?: Redis;
  executors?: WorkflowExecutorRegistry;
  chatModel?: ChatModelProvider;
  checkpointer?: PostgresSaver;
  memoryIndexer?: MemoryIndexerService;
  autoEpisodeHandler?: AutoEpisodeCheckHandler;
}

export interface WorkerRuntimeHandle {
  isReady: () => Promise<{ database: boolean; redis: boolean; ok: boolean }>;
  shutdown: (signal?: string) => Promise<void>;
  workers: Worker[];
}

export async function startWorkerRuntime(deps: WorkerRuntimeDeps): Promise<WorkerRuntimeHandle> {
  const [dbOk, redisOk] = await Promise.all([deps.checkDatabase(), deps.checkRedis()]);
  const workers: Worker[] = [];
  let queues: ReturnType<typeof createWorkerQueues> | null = null;

  if (deps.redis && deps.repos) {
    queues = createWorkerQueues(deps.redis);
    const connection = asBullConnection(deps.redis);
    const creationOrchestrator =
      deps.chatModel && deps.checkpointer && deps.uow
        ? new CreativeDirectorOrchestrator({
            chatModel: deps.chatModel,
            repos: deps.repos,
            uow: deps.uow,
            checkpointer: deps.checkpointer,
            queues: {
              universe: queues.get(QUEUE_NAMES.UNIVERSE),
              arc: queues.get(QUEUE_NAMES.ARC),
              episode: queues.get(QUEUE_NAMES.EPISODE),
              creation: queues.get(QUEUE_NAMES.CREATION),
            },
            logger: deps.logger,
          })
        : null;

    const generationProcessor = createGenerationJobProcessor({
      repos: deps.repos,
      executors: deps.executors ?? {},
      logger: deps.logger,
      ...(creationOrchestrator
        ? {
            onRunLifecycleEvent: (evt) =>
              creationOrchestrator.getObserver().onRunLifecycleEvent(evt),
          }
        : {}),
    });

    const outboxService = new OutboxService(deps.repos.outbox);
    const resolvedAutoHandler =
      deps.autoEpisodeHandler ??
      (deps.uow
        ? new AutoEpisodeScheduler({
            repos: deps.repos,
            uow: deps.uow,
            episodeQueue: queues.get(QUEUE_NAMES.EPISODE),
            logger: deps.logger,
          })
        : undefined);
    const outboxProcessor = createOutboxProcessor({
      outboxService,
      queues,
      ...(resolvedAutoHandler ? { autoEpisodeHandler: resolvedAutoHandler } : {}),
      logger: deps.logger,
    });

    const memoryProcessor = createMemoryIndexingProcessor({
      ...(deps.memoryIndexer ? { indexer: deps.memoryIndexer } : {}),
      logger: deps.logger,
    });

    workers.push(
      new Worker(QUEUE_NAMES.UNIVERSE, generationProcessor, {
        connection,
        concurrency: deps.env.WORKER_CONCURRENCY_UNIVERSE,
        settings: WORKER_BACKOFF_SETTINGS,
      }),
      new Worker(QUEUE_NAMES.ARC, generationProcessor, {
        connection,
        concurrency: deps.env.WORKER_CONCURRENCY_ARC,
        settings: WORKER_BACKOFF_SETTINGS,
      }),
      new Worker(QUEUE_NAMES.EPISODE, generationProcessor, {
        connection,
        concurrency: deps.env.WORKER_CONCURRENCY_EPISODE,
        settings: WORKER_BACKOFF_SETTINGS,
      }),
      new Worker(QUEUE_NAMES.MEMORY, memoryProcessor, {
        connection,
        concurrency: deps.env.WORKER_CONCURRENCY_MEMORY,
        settings: WORKER_BACKOFF_SETTINGS,
      }),
      new Worker(QUEUE_NAMES.OUTBOX, outboxProcessor, {
        connection,
        concurrency: deps.env.WORKER_CONCURRENCY_OUTBOX,
        settings: WORKER_BACKOFF_SETTINGS,
      }),
      ...(creationOrchestrator
        ? [
            new Worker(
              QUEUE_NAMES.CREATION,
              createCreationOrchestrationProcessor({
                orchestrator: creationOrchestrator,
                logger: deps.logger,
              }),
              {
                connection,
                concurrency: 2,
                settings: WORKER_BACKOFF_SETTINGS,
              },
            ),
          ]
        : []),
    );

    const outboxQueue = queues.get(QUEUE_NAMES.OUTBOX);
    if (outboxQueue) {
      await outboxQueue.upsertJobScheduler(
        "outbox-poller",
        { every: 5000 },
        {
          name: "poll-outbox",
          data: { triggeredAt: new Date().toISOString(), batchSize: 25 },
        },
      );
    }
  }

  deps.logger.info(
    {
      databaseReady: dbOk,
      redisReady: redisOk,
      workerCount: workers.length,
      concurrency: {
        universe: deps.env.WORKER_CONCURRENCY_UNIVERSE,
        arc: deps.env.WORKER_CONCURRENCY_ARC,
        episode: deps.env.WORKER_CONCURRENCY_EPISODE,
        memory: deps.env.WORKER_CONCURRENCY_MEMORY,
        outbox: deps.env.WORKER_CONCURRENCY_OUTBOX,
      },
    },
    "worker_runtime_started",
  );

  let isShuttingDown = false;

  return {
    workers,
    isReady: async () => {
      if (isShuttingDown) {
        return { database: false, redis: false, ok: false };
      }
      const [db, redis] = await Promise.all([deps.checkDatabase(), deps.checkRedis()]);
      return { database: db, redis, ok: db && redis };
    },
    shutdown: async (signal = "SIGTERM") => {
      if (isShuttingDown) return;
      isShuttingDown = true;
      deps.logger.info({ signal }, "worker_shutdown_initiated");

      const graceTimeout = new Promise<void>((resolve) => {
        setTimeout(resolve, deps.env.WORKER_SHUTDOWN_GRACE_MS);
      });

      await Promise.race([
        Promise.allSettled([
          ...workers.map((worker) => worker.close()),
          ...(queues ? Array.from(queues.values()).map((q) => q.close()) : []),
        ]),
        graceTimeout,
      ]);

      await flushLangSmithTraces();
      await deps.closeConnections();
      deps.logger.info("worker_shutdown_complete");
    },
  };
}

async function main(): Promise<void> {
  const env = loadWorkerEnv();
  const logger = createLogger({ service: "worker", level: env.LOG_LEVEL });
  const langsmith = configureLangSmithFromEnv(env);
  logger.info(
    {
      langsmithEnabled: langsmith.enabled,
      langsmithProject: langsmith.projectName,
      langsmithApiKeyConfigured: langsmith.hasApiKey,
    },
    "worker_langsmith_tracing_status",
  );
  const pgPool = createPgPool(env.DATABASE_URL);
  const prisma = createPrismaClient(env.DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);

  const checkpointer = PostgresSaver.fromConnString(env.DATABASE_URL);
  await checkpointer.setup();

  let embeddingProvider: EmbeddingProvider | undefined;
  try {
    embeddingProvider = createEmbeddingProviderFromEnv(env);
  } catch (error) {
    logger.warn(
      { err: error instanceof Error ? error.message : String(error) },
      "embedding_provider_not_configured_relational_memory_only",
    );
  }

  const memoryService = new StoryMemoryService(repos, embeddingProvider);

  let chatModel: ChatModelProvider | undefined;
  let executors: WorkflowExecutorRegistry = {};
  try {
    chatModel = createChatModelProviderFromEnv(env);
    executors = {
      universe: new UniverseWorkflowExecutor({
        chatModel,
        repos,
        uow,
        checkpointer,
        logger,
      }),
      arc: new ArcWorkflowExecutor({
        chatModel,
        repos,
        uow,
        checkpointer,
        logger,
        retrieveArcMemory: async ({ universeId, query, tokenBudget }) => {
          const retrieved = await memoryService.retrieveRelevantContext({
            universeId,
            query,
            ...(tokenBudget !== undefined ? { maxTokens: tokenBudget } : {}),
          });
          return retrieved.records.map((rec) => ({
            sourceId: rec.sourceId,
            sourceVersion: rec.sourceVersion,
            memoryLayer: rec.memoryLayer,
            content: rec.content,
          }));
        },
      }),
      episode: new EpisodeWorkflowExecutor({
        chatModel,
        repos,
        uow,
        checkpointer,
        logger,
        memoryService,
        onMemoryIndexRequested: async (params) => {
          await memoryService.indexSource(params);
        },
      }),
      episode_format_conversion: new EpisodeFormatConversionWorkflowExecutor({
        chatModel,
        repos,
        uow,
        checkpointer,
        logger,
      }),
    };
  } catch (error) {
    logger.warn(
      { err: error instanceof Error ? error.message : String(error) },
      "llm_provider_not_configured_workflow_executors_deferred",
    );
  }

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
      "worker_redis_initial_connect_deferred",
    );
  }

  const runtime = await startWorkerRuntime({
    env,
    logger,
    repos,
    uow,
    redis,
    executors,
    ...(chatModel ? { chatModel } : {}),
    checkpointer,
    memoryIndexer: {
      indexSource: async (params) => {
        await memoryService.indexSource(params);
      },
    },
    checkDatabase: () => checkDatabaseConnection(pgPool),
    checkRedis: async () => {
      try {
        await redis.ping();
        return true;
      } catch {
        return false;
      }
    },
    closeConnections: async () => {
      await Promise.allSettled([redis.quit(), prisma.$disconnect(), pgPool.end()]);
    },
  });

  const handleSignal = async (signal: string): Promise<void> => {
    await runtime.shutdown(signal);
    process.exit(0);
  };

  process.on("SIGTERM", () => {
    void handleSignal("SIGTERM");
  });
  process.on("SIGINT", () => {
    void handleSignal("SIGINT");
  });
}

const entryBaseName = typeof process.argv[1] === "string" ? path.basename(process.argv[1]) : "";
const isEntryPoint = entryBaseName === "worker.ts" || entryBaseName === "worker.js";

if (isEntryPoint) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}

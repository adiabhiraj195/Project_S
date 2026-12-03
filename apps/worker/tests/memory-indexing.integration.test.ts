import { randomUUID } from "node:crypto";
import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DeterministicTestEmbeddingProvider } from "@story-engine/ai";
import {
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import { OutboxService, StoryMemoryService, UniverseService } from "@story-engine/domain";
import { createLogger, hashPassword, QUEUE_NAMES } from "@story-engine/shared";
import { createMemoryIndexingProcessor } from "../src/processors/memory-indexing-processor.js";
import { createOutboxProcessor } from "../src/processors/outbox-processor.js";
import { asBullConnection, createWorkerQueues } from "../src/queues/queue-definitions.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";
const REDIS_URL = process.env["REDIS_URL"] ?? "redis://127.0.0.1:6379";

describe("Worker memory indexing queue and embedding outage recovery", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const outboxService = new OutboxService(repos.outbox);
  const logger = createLogger({ service: "memory-indexing-test", level: "silent" });
  const embedder = new DeterministicTestEmbeddingProvider();
  const memoryService = new StoryMemoryService(repos, embedder);

  let userId = "";

  beforeAll(async () => {
    await prisma.$connect();
    const user = await repos.users.create({
      email: `memworker-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: "Memory Worker Tester",
    });
    userId = user.id;
  });

  afterAll(async () => {
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await redis.quit();
    await prisma.$disconnect();
  });

  it("retries failed embedding jobs cleanly without corrupting memory records and completes once provider recovers", async () => {
    const draft = await universeService.createDraftUniverse(userId, {
      name: "Echo Vault",
      description: "Subterranean archive powered by quartz acoustics",
      premise: "Librarians preserve lost songs on crystal spools.",
      genre: "Speculative Mystery",
      subgenres: [],
      tone: "Reflective",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    });
    const approved = await universeService.approveUniverse(userId, draft.id, draft.currentVersion);

    // Outbox event was written atomically by approveUniverse!
    const queues = createWorkerQueues(redis);
    const outboxProcessor = createOutboxProcessor({
      outboxService,
      queues,
      logger,
    });

    // Claim and dispatch outbox events onto BullMQ memory-indexing queue
    await outboxProcessor({
      data: { triggeredAt: new Date().toISOString(), batchSize: 25 },
    } as never);

    // Simulate outage during first BullMQ worker execution, then recover on attempt 2
    embedder.shouldFail = true;
    let attemptCount = 0;

    const memoryWorker = new Worker(
      QUEUE_NAMES.MEMORY,
      createMemoryIndexingProcessor({
        indexer: {
          indexSource: async (params) => {
            attemptCount += 1;
            if (attemptCount >= 2) {
              embedder.shouldFail = false;
            }
            await memoryService.indexSource(params);
          },
        },
        logger,
      }),
      {
        connection: asBullConnection(redis),
        concurrency: 1,
        settings: {
          backoffStrategy: () => 50,
        },
      },
    );

    const indexed = await new Promise<boolean>((resolve) => {
      const timeout = setTimeout(() => resolve(false), 10_000);
      const timer = setInterval(() => {
        void repos.canonAndMemory
          .listMemoryBySource({
            universeId: approved.id,
            sourceType: "universe",
            sourceId: approved.id,
          })
          .then((rows) => {
            if (rows.length > 0 && rows.every((r) => r.indexedAt !== null)) {
              clearInterval(timer);
              clearTimeout(timeout);
              resolve(true);
            }
          });
      }, 150);
    });

    await memoryWorker.close();
    await Promise.allSettled(Array.from(queues.values()).map((q) => q.close()));

    expect(indexed).toBe(true);
    expect(attemptCount).toBeGreaterThanOrEqual(2);
  });
});

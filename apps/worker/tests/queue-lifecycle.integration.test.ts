import { randomUUID } from "node:crypto";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import { GenerationRunService, UniverseService } from "@story-engine/domain";
import {
  ExternalProviderError,
  ValidationError,
  buildGenerationJobId,
  createLogger,
  hashPassword,
} from "@story-engine/shared";
import {
  createGenerationJobProcessor,
  type GenerationWorkflowExecutor,
} from "../src/processors/generation-processor.js";
import { WORKER_BACKOFF_SETTINGS, asBullConnection } from "../src/queues/queue-definitions.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";
const REDIS_URL = process.env["REDIS_URL"] ?? "redis://127.0.0.1:6379";

describe("BullMQ queue lifecycle, retries, idempotency, and worker shutdown", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const runService = new GenerationRunService(repos, uow);
  const silentLogger = createLogger({ service: "worker-test", level: "silent" });

  let redis: Redis;
  let userId = "";
  let universeId = "";
  const testQueueName = `test-gen-${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    await prisma.$connect();
    const saver = PostgresSaver.fromConnString(DATABASE_URL);
    await saver.setup();

    redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
    const user = await repos.users.create({
      email: `worker-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: "Worker Tester",
    });
    userId = user.id;

    const universe = await universeService.createDraftUniverse(userId, {
      name: "Queue Test World",
      description: "Testing queue durability.",
      premise: "Resilient execution.",
      genre: "Sci-Fi",
      subgenres: [],
      tone: "Crisp",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    });
    universeId = universe.id;
  });

  afterAll(async () => {
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await redis.quit();
    await prisma.$disconnect();
  });

  async function waitForRunStatus(runId: string, expected: string, timeoutMs = 15_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const current = await repos.generationRuns.findById(runId);
      if (current && current.status === expected) return current;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for run ${runId} to reach status '${expected}'`);
  }

  it("handles idempotent run creation, duplicate job delivery, transient retry, terminal errors, and restart", async () => {
    const queue = new Queue(testQueueName, {
      connection: asBullConnection(redis),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential-jitter", delay: 100 },
        removeOnComplete: false,
        removeOnFail: false,
      },
    });

    // 1. Idempotent GenerationRun creation
    const idemKey = `idem-${randomUUID()}`;
    const firstCreate = await runService.createOrGetRun({
      userId,
      universeId,
      workflowType: "universe",
      idempotencyKey: idemKey,
      input: { concept: "Test" },
    });
    const secondCreate = await runService.createOrGetRun({
      userId,
      universeId,
      workflowType: "universe",
      idempotencyKey: idemKey,
      input: { concept: "Test" },
    });
    expect(firstCreate.created).toBe(true);
    expect(secondCreate.created).toBe(false);
    expect(secondCreate.run.id).toBe(firstCreate.run.id);

    // 2. Transient retry then success, plus duplicate job delivery skipped
    let run1Executions = 0;
    const retryThenSucceedExecutor: GenerationWorkflowExecutor = {
      execute: ({ run }) => {
        if (run.id === firstCreate.run.id) {
          run1Executions += 1;
          if (run1Executions === 1) {
            return Promise.reject(new ExternalProviderError("Temporary 429", true));
          }
          return Promise.resolve({
            status: "awaiting_review",
            result: { draftSaved: true },
          });
        }
        return Promise.reject(new ValidationError("Invalid schema payload"));
      },
    };

    const processor = createGenerationJobProcessor({
      repos,
      executors: { universe: retryThenSucceedExecutor },
      logger: silentLogger,
    });

    const worker1 = new Worker(testQueueName, processor, {
      connection: asBullConnection(redis),
      concurrency: 1,
      settings: WORKER_BACKOFF_SETTINGS,
    });

    await queue.add(
      "start",
      {
        runId: firstCreate.run.id,
        userId,
        workflowType: "universe",
        idempotencyKey: idemKey,
      },
      { jobId: buildGenerationJobId(firstCreate.run.id, "start") },
    );

    const completedRun = await waitForRunStatus(firstCreate.run.id, "awaiting_review");
    expect(completedRun.status).toBe("awaiting_review");
    expect(run1Executions).toBe(2);

    // Duplicate delivery with different jobId still skipped because run is awaiting_review
    await queue.add(
      "start",
      {
        runId: firstCreate.run.id,
        userId,
        workflowType: "universe",
        idempotencyKey: idemKey,
      },
      { jobId: `dup-${randomUUID()}` },
    );
    await new Promise((r) => setTimeout(r, 300));
    expect(run1Executions).toBe(2);

    // 3. Terminal validation error does NOT retry and persists failed run
    const terminalRun = await runService.createOrGetRun({
      userId,
      universeId,
      workflowType: "universe",
      idempotencyKey: `idem-${randomUUID()}`,
      input: { concept: "Invalid" },
    });

    await queue.add(
      "start",
      {
        runId: terminalRun.run.id,
        userId,
        workflowType: "universe",
        idempotencyKey: terminalRun.run.id,
      },
      { jobId: buildGenerationJobId(terminalRun.run.id, "start") },
    );

    const failedRun = await waitForRunStatus(terminalRun.run.id, "failed");
    expect(failedRun.status).toBe("failed");
    expect(failedRun.error?.["code"]).toBe("VALIDATION_ERROR");

    // 4. Graceful shutdown and restart picks up queued work
    await worker1.close();

    const restartRun = await runService.createOrGetRun({
      userId,
      universeId,
      workflowType: "universe",
      idempotencyKey: `idem-${randomUUID()}`,
      input: { concept: "Restart" },
    });
    await queue.add(
      "start",
      {
        runId: restartRun.run.id,
        userId,
        workflowType: "universe",
        idempotencyKey: restartRun.run.id,
      },
      { jobId: buildGenerationJobId(restartRun.run.id, "start") },
    );

    const worker2 = new Worker(
      testQueueName,
      createGenerationJobProcessor({
        repos,
        executors: {
          universe: {
            execute: () =>
              Promise.resolve({ status: "awaiting_review", result: { resumed: true } }),
          },
        },
        logger: silentLogger,
      }),
      {
        connection: asBullConnection(redis),
        concurrency: 1,
        settings: WORKER_BACKOFF_SETTINGS,
      },
    );

    const restarted = await waitForRunStatus(restartRun.run.id, "awaiting_review");
    expect(restarted.status).toBe("awaiting_review");

    await worker2.close();
    await queue.obliterate({ force: true });
    await queue.close();
  });
});

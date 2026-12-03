import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { QueueName } from "@story-engine/contracts";
import {
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import {
  EpisodeService,
  GenerationRunService,
  StoryArcService,
  UniverseService,
} from "@story-engine/domain";
import { createLogger } from "@story-engine/shared";
import { createApp } from "../src/app.js";
import { BullMqJobDispatcher } from "../src/modules/generation-runs/job-dispatcher.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";
const REDIS_URL = process.env["REDIS_URL"] ?? "redis://127.0.0.1:6379";

interface ApiEnvelope<T> {
  data: T;
}

function extractCookiesAndCsrf(headers: Record<string, string | string[] | undefined>): {
  cookieHeader: string;
  csrfToken: string;
} {
  const raw = headers["set-cookie"];
  const cookies = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const pairs = cookies.map((c) => c.split(";")[0] ?? "").filter(Boolean);
  const csrfPair = pairs.find((p) => p.startsWith("se_csrf="));
  const csrfToken = csrfPair ? decodeURIComponent(csrfPair.slice("se_csrf=".length)) : "";
  return {
    cookieHeader: pairs.join("; "),
    csrfToken,
  };
}

describe("Story Arc generation dispatch, roadmap DAG validation, and review API", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const storyArcService = new StoryArcService(repos, uow);
  const episodeService = new EpisodeService(repos, uow);
  const generationRunService = new GenerationRunService(repos, uow);
  const jobDispatcher = new BullMqJobDispatcher(redis);
  const silentLogger = createLogger({ service: "api-arc-test", level: "silent" });

  const createdEmails: string[] = [];

  const app = createApp({
    corsOrigin: "http://localhost:3000",
    logger: silentLogger,
    readiness: {
      checkDatabase: () => Promise.resolve(true),
      checkRedis: () => Promise.resolve(true),
    },
    apiV1: {
      repos,
      uow,
      universeService,
      storyArcService,
      episodeService,
      generationRunService,
      jobDispatcher,
      cookieSecure: false,
      sessionTtlHours: 24,
      authRateLimitMax: 100,
      generationRateLimitMax: 50,
    },
  });

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    for (const email of createdEmails) {
      await prisma.user.deleteMany({ where: { email } });
    }
    await jobDispatcher.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("blocks draft universe arc generation, dispatches arc run idempotently, prevents roadmap cycles, and handles review", async () => {
    const emailA = `arcapi-a-${randomUUID()}@test.local`;
    const emailB = `arcapi-b-${randomUUID()}@test.local`;
    createdEmails.push(emailA, emailB);

    const regA = await request(app).post("/api/v1/auth/register").send({
      email: emailA,
      password: "StrongPassword123!",
      displayName: "Arc Creator A",
    });
    const authA = extractCookiesAndCsrf(regA.headers);

    const regB = await request(app).post("/api/v1/auth/register").send({
      email: emailB,
      password: "StrongPassword123!",
      displayName: "Arc Creator B",
    });
    const authB = extractCookiesAndCsrf(regB.headers);

    const uniRes = await request(app)
      .post("/api/v1/universes")
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({
        name: "Amber Canal",
        description: "Canal locks in perpetual twilight",
        premise: "Bargemen smuggle clockwork cores across lock gates.",
        genre: "Gaslamp Noir",
        tone: "Taut",
        targetAudience: "Adult",
      });
    const universe = (uniRes.body as ApiEnvelope<{ id: string; currentVersion: number }>).data;

    const arcRes = await request(app)
      .post(`/api/v1/universes/${universe.id}/arcs`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({
        name: "Lock Gate Conspiracy",
        synopsis: "Missing toll barges point to flooded drydock vaults.",
        plan: {
          schemaVersion: 1,
          name: "Lock Gate Conspiracy",
          synopsis: "Missing toll barges point to flooded drydock vaults.",
          centralConflict: "Canal syndicates rig lock gates.",
          theme: "Greed vs survival",
          tone: "Taut",
          stakes: "Flooding the lower quarter",
          mainDramaticQuestion: "Who controls Lock Four?",
          beginningState: "First barge vanishes",
          middleState: "Vault blueprint decrypted",
          endState: "Gatekeeper arrested",
          phases: [
            {
              id: "ph_1",
              name: "Rising Water",
              sequence: 1,
              description: "Mystery begins",
              objectives: ["Inspect gate"],
            },
          ],
          characterJourneys: [],
          milestones: [
            {
              id: "m_1",
              title: "Ledger Found",
              description: "Falsified weighbills found",
              sequence: 1,
            },
          ],
          majorRevelations: [],
          unresolvedPlotThreads: [],
          roadmap: [
            {
              id: "ep_1",
              sequence: 1,
              title: "Lock Four Opening",
              premise: "Toll clerk finds empty barge",
              objective: "Gather first clue",
              expectedPayoff: "Key imprint found",
              dependencies: [],
              endingType: "reveal",
              estimatedDurationMinutes: 7,
            },
            {
              id: "ep_2",
              sequence: 2,
              title: "Drydock Reckoning",
              premise: "Confrontation under the lock gate",
              objective: "Expose the syndicate",
              expectedPayoff: "Gates secured",
              dependencies: ["ep_1"],
              endingType: "closure",
              estimatedDurationMinutes: 7,
            },
          ],
        },
      });
    expect(arcRes.status).toBe(201);
    const arc = (arcRes.body as ApiEnvelope<{ id: string; currentVersion: number }>).data;

    // 1. Draft universe blocks arc AI generation with 409
    const blockedGenRes = await request(app)
      .post(`/api/v1/arcs/${arc.id}/generate`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({
        concept: "Should fail because universe is still draft",
        targetEpisodeCount: 2,
      });
    expect(blockedGenRes.status).toBe(409);

    // 2. Approve universe first, then arc generation dispatches cleanly
    const approveUni = await request(app)
      .post(`/api/v1/universes/${universe.id}/approve`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({ expectedVersion: universe.currentVersion });
    expect(approveUni.status).toBe(200);

    // IDOR check: user B cannot trigger generation or read arc roadmap
    const idorRes = await request(app)
      .post(`/api/v1/arcs/${arc.id}/generate`)
      .set("Cookie", authB.cookieHeader)
      .set("X-CSRF-Token", authB.csrfToken)
      .send({ concept: "Unauthorized", targetEpisodeCount: 2 });
    expect(idorRes.status).toBe(403);

    const genPayload = {
      name: "Lock Gate Conspiracy",
      concept: "Expand mystery across flooded locks",
      targetEpisodeCount: 2,
    };

    const genRes1 = await request(app)
      .post(`/api/v1/arcs/${arc.id}/generate`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .set("Idempotency-Key", "idem-arc-01")
      .send(genPayload);
    expect(genRes1.status).toBe(202);
    const dispatch1 = (
      genRes1.body as ApiEnvelope<{
        run: { id: string };
        created: boolean;
        jobId: string;
        queue: QueueName;
      }>
    ).data;
    expect(dispatch1.created).toBe(true);
    expect(dispatch1.queue).toBe("arc-generation");

    const genRes2 = await request(app)
      .post(`/api/v1/arcs/${arc.id}/generate`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .set("Idempotency-Key", "idem-arc-01")
      .send(genPayload);
    expect(genRes2.status).toBe(202);
    expect((genRes2.body as ApiEnvelope<{ created: boolean }>).data.created).toBe(false);

    // 3. Test roadmap cycle prevention & valid reorder
    const roadmapRes = await request(app)
      .get(`/api/v1/arcs/${arc.id}/roadmap`)
      .set("Cookie", authA.cookieHeader);
    expect(roadmapRes.status).toBe(200);
    const roadmapItems = (roadmapRes.body as ApiEnvelope<Array<{ id: string; sequence: number }>>)
      .data;
    expect(roadmapItems).toHaveLength(2);
    const firstId = roadmapItems[0]?.id ?? "";
    const secondId = roadmapItems[1]?.id ?? "";

    // Attempting to swap ep2 -> seq 1 while ep2 still depends on ep1 fails with 400!
    const cycleReorderRes = await request(app)
      .post(`/api/v1/arcs/${arc.id}/roadmap/reorder`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({
        items: [
          { id: secondId, sequence: 1 },
          { id: firstId, sequence: 2 },
        ],
      });
    expect(cycleReorderRes.status).toBe(400);

    // Valid reorder when clearing dependency first succeeds!
    const validReorderRes = await request(app)
      .post(`/api/v1/arcs/${arc.id}/roadmap/reorder`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({
        items: [
          { id: secondId, sequence: 1, dependencies: [] },
          { id: firstId, sequence: 2, dependencies: [secondId] },
        ],
      });
    expect(validReorderRes.status).toBe(200);
    const reordered = (validReorderRes.body as ApiEnvelope<Array<{ id: string; sequence: number }>>)
      .data;
    expect(reordered[0]?.id).toBe(secondId);

    // 4. Test review endpoint for arc workflow run
    await repos.generationRuns.update(dispatch1.run.id, {
      status: "awaiting_review",
      currentNode: "awaitHumanReview",
    });

    const staleReview = await request(app)
      .post(`/api/v1/generation-runs/${dispatch1.run.id}/review`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({ draftVersion: 999, decision: "approve" });
    expect(staleReview.status).toBe(409);

    const validReview = await request(app)
      .post(`/api/v1/generation-runs/${dispatch1.run.id}/review`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({ draftVersion: arc.currentVersion, decision: "approve" });
    expect(validReview.status).toBe(202);
    expect((validReview.body as ApiEnvelope<{ queue: QueueName }>).data.queue).toBe(
      "arc-generation",
    );
  });
});

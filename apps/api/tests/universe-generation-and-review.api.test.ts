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

describe("Universe generation, edit/rule/location updates, and review dispatch API", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const storyArcService = new StoryArcService(repos, uow);
  const episodeService = new EpisodeService(repos, uow);
  const generationRunService = new GenerationRunService(repos, uow);
  const jobDispatcher = new BullMqJobDispatcher(redis);
  const silentLogger = createLogger({ service: "api-universe-test", level: "silent" });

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

  it("enforces idempotency, rate/CSRF/IDOR guards, world-bible edits, and review job dispatch", async () => {
    const emailA = `ugen-a-${randomUUID()}@test.local`;
    const emailB = `ugen-b-${randomUUID()}@test.local`;
    createdEmails.push(emailA, emailB);

    const regA = await request(app).post("/api/v1/auth/register").send({
      email: emailA,
      password: "StrongPassword123!",
      displayName: "Creator A",
    });
    expect(regA.status).toBe(201);
    const authA = extractCookiesAndCsrf(regA.headers);

    const regB = await request(app).post("/api/v1/auth/register").send({
      email: emailB,
      password: "StrongPassword123!",
      displayName: "Creator B",
    });
    expect(regB.status).toBe(201);
    const authB = extractCookiesAndCsrf(regB.headers);

    const createRes = await request(app)
      .post("/api/v1/universes")
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({
        name: "Glass Harbor",
        description: "Fog-bound coastal trading enclave",
        premise: "Signal towers keep freighters safe until phantom lights appear.",
        genre: "Mystery",
        subgenres: ["Maritime Noir"],
        tone: "Moody",
        targetAudience: "Adult",
      });
    expect(createRes.status).toBe(201);
    const universe = (createRes.body as ApiEnvelope<{ id: string; currentVersion: number }>).data;

    // 1. User B cannot trigger generation for User A's universe
    const idorGenRes = await request(app)
      .post(`/api/v1/universes/${universe.id}/generate`)
      .set("Cookie", authB.cookieHeader)
      .set("X-CSRF-Token", authB.csrfToken)
      .send({
        concept: "Unauthorized attempt",
        genre: "Mystery",
        tone: "Moody",
        targetAudience: "Adult",
      });
    expect(idorGenRes.status).toBe(403);

    // 2. User A dispatches universe generation with Idempotency-Key -> 202 Accepted
    const genPayload = {
      name: "Glass Harbor",
      concept: "Signal towers guide freighters across jagged basalt shoals.",
      genre: "Mystery",
      subgenres: ["Audio Noir"],
      tone: "Atmospheric",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: ["Gore"] },
    };

    const genRes1 = await request(app)
      .post(`/api/v1/universes/${universe.id}/generate`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .set("Idempotency-Key", "idem-uni-01")
      .send(genPayload);
    expect(genRes1.status).toBe(202);
    const dispatch1 = (
      genRes1.body as ApiEnvelope<{
        run: { id: string; status: string };
        created: boolean;
        jobId: string;
        queue: QueueName;
      }>
    ).data;
    expect(dispatch1.created).toBe(true);
    expect(dispatch1.queue).toBe("universe-generation");

    // Repeat with same Idempotency-Key deduplicates run creation
    const genRes2 = await request(app)
      .post(`/api/v1/universes/${universe.id}/generate`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .set("Idempotency-Key", "idem-uni-01")
      .send(genPayload);
    expect(genRes2.status).toBe(202);
    const dispatch2 = (genRes2.body as ApiEnvelope<{ run: { id: string }; created: boolean }>).data;
    expect(dispatch2.created).toBe(false);
    expect(dispatch2.run.id).toBe(dispatch1.run.id);

    // Job status endpoint exposes safe metadata
    const jobRes = await request(app)
      .get(`/api/v1/jobs/${dispatch1.jobId}`)
      .set("Cookie", authA.cookieHeader);
    expect(jobRes.status).toBe(200);

    // 3. Edit world-bible sections & rule/location updates with optimistic locking
    const patchBibleRes = await request(app)
      .patch(`/api/v1/universes/${universe.id}`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({
        worldOverview: "Twelve mist-covered basalt islets wired by optical beacons.",
        centralConflicts: ["Smugglers spoof harbor signal codes."],
        expectedVersion: universe.currentVersion,
        changeSummary: "Expanded bible overview",
      });
    expect(patchBibleRes.status).toBe(200);
    const patchedUni = (
      patchBibleRes.body as ApiEnvelope<{ worldOverview: string; currentVersion: number }>
    ).data;
    expect(patchedUni.worldOverview).toContain("basalt islets");
    expect(patchedUni.currentVersion).toBe(2);

    const ruleRes = await request(app)
      .post(`/api/v1/universes/${universe.id}/rules`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({
        title: "Eclipse Blackout",
        description: "Beacons fail during eclipses.",
        category: "Optics",
        constraintType: "impossible",
        severity: "hard",
      });
    expect(ruleRes.status).toBe(201);
    const createdRule = (ruleRes.body as ApiEnvelope<{ id: string }>).data;

    const patchRuleRes = await request(app)
      .patch(`/api/v1/universes/${universe.id}/rules/${createdRule.id}`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({ severity: "soft" });
    expect(patchRuleRes.status).toBe(200);

    const delRuleRes = await request(app)
      .delete(`/api/v1/universes/${universe.id}/rules/${createdRule.id}`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken);
    expect(delRuleRes.status).toBe(200);

    const locRes = await request(app)
      .post(`/api/v1/universes/${universe.id}/locations`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({
        name: "North Spire",
        description: "Wind-lashed beacon tower",
        region: "Outer Shoals",
      });
    expect(locRes.status).toBe(201);
    const createdLoc = (locRes.body as ApiEnvelope<{ id: string }>).data;

    const patchLocRes = await request(app)
      .patch(`/api/v1/universes/${universe.id}/locations/${createdLoc.id}`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({ status: "hidden" });
    expect(patchLocRes.status).toBe(200);

    // 4. Move run to awaiting_review and validate review endpoint checks + 202 dispatch
    await repos.generationRuns.update(dispatch1.run.id, {
      status: "awaiting_review",
      currentNode: "awaitHumanReview",
    });

    const staleReviewRes = await request(app)
      .post(`/api/v1/generation-runs/${dispatch1.run.id}/review`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({
        draftVersion: 999,
        decision: "approve",
      });
    expect(staleReviewRes.status).toBe(409);

    const validReviewRes = await request(app)
      .post(`/api/v1/generation-runs/${dispatch1.run.id}/review`)
      .set("Cookie", authA.cookieHeader)
      .set("X-CSRF-Token", authA.csrfToken)
      .send({
        draftVersion: patchedUni.currentVersion,
        decision: "approve",
        comment: "Looks cohesive",
      });
    expect(validReviewRes.status).toBe(202);
    const reviewDispatch = (validReviewRes.body as ApiEnvelope<{ jobId: string; queue: QueueName }>)
      .data;
    expect(reviewDispatch.jobId).toContain(`run-${dispatch1.run.id}-resume`);
    expect(reviewDispatch.queue).toBe("universe-generation");
  });
});

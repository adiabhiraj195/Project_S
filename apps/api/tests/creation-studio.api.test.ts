import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CreationSessionDetail } from "@story-engine/contracts";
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

describe("Story Creation Studio API lifecycle, security, concurrency & SSE", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const storyArcService = new StoryArcService(repos, uow);
  const episodeService = new EpisodeService(repos, uow);
  const generationRunService = new GenerationRunService(repos, uow);
  const jobDispatcher = new BullMqJobDispatcher(redis);
  const logger = createLogger({ service: "api-creation-test", level: "silent" });
  const createdEmails: string[] = [];

  const app = createApp({
    corsOrigin: "http://localhost:3000",
    logger,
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
      authRateLimitMax: 200,
      generationRateLimitMax: 200,
    },
  });

  async function registerTestUser(name: string) {
    const email = `studio-api-${randomUUID()}@storyengine.local`;
    createdEmails.push(email);
    const res = await request(app).post("/api/v1/auth/register").send({
      email,
      password: "Password123!",
      displayName: name,
    });
    expect(res.status).toBe(201);
    const { cookieHeader, csrfToken } = extractCookiesAndCsrf(res.headers);
    const userId = (res.body as ApiEnvelope<{ user: { id: string } }>).data.user.id;
    return { userId, cookieHeader, csrfToken };
  }

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    if (createdEmails.length > 0) {
      const users = await prisma.user.findMany({
        where: { email: { in: createdEmails } },
        select: { id: true },
      });
      const userIds = users.map((u) => u.id);
      if (userIds.length > 0) {
        const universes = await prisma.universe.findMany({
          where: { ownerId: { in: userIds } },
          select: { id: true },
        });
        const universeIds = universes.map((u) => u.id);
        if (universeIds.length > 0) {
          await prisma.outboxEvent.deleteMany({
            where: { aggregateId: { in: universeIds } },
          });
        }
      }
      await prisma.user.deleteMany({
        where: { email: { in: createdEmails } },
      });
    }
    await jobDispatcher.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("enforces CSRF, ownership (IDOR), clientMessageId idempotency, pause/resume, and inline edit concurrency", async () => {
    const owner = await registerTestUser("Owner Creator");
    const intruder = await registerTestUser("Intruder User");

    // 1. CSRF rejected on session creation without header
    const noCsrf = await request(app)
      .post("/api/v1/creation-sessions")
      .set("Cookie", owner.cookieHeader)
      .send({ initialIdea: "Subway ghosts" });
    expect(noCsrf.status).toBe(403);

    // 2. Create session with CSRF + initialIdea
    const createRes = await request(app)
      .post("/api/v1/creation-sessions")
      .set("Cookie", owner.cookieHeader)
      .set("x-csrf-token", owner.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({
        initialIdea: "A lighthouse keeper tracks phantom chimes beneath misty islands.",
        clientMessageId: "init-1",
      });
    expect(createRes.status).toBe(201);
    const createdSession = (
      createRes.body as ApiEnvelope<{ session: { id: string }; jobEnqueued: boolean }>
    ).data;
    expect(createdSession.jobEnqueued).toBe(true);
    const sessionId = createdSession.session.id;

    // 3. Cross-user IDOR denied across read, edit, message, pause, SSE
    const intruderGet = await request(app)
      .get(`/api/v1/creation-sessions/${sessionId}`)
      .set("Cookie", intruder.cookieHeader);
    expect(intruderGet.status).toBe(403);

    const intruderMsg = await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/messages`)
      .set("Cookie", intruder.cookieHeader)
      .set("x-csrf-token", intruder.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({ content: "Steal session" });
    expect(intruderMsg.status).toBe(403);

    const intruderPause = await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/pause`)
      .set("Cookie", intruder.cookieHeader)
      .set("x-csrf-token", intruder.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({});
    expect(intruderPause.status).toBe(403);

    // 4. ClientMessageId deduplication returns deduplicated=true and creates no second row
    const msg1 = await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/messages`)
      .set("Cookie", owner.cookieHeader)
      .set("x-csrf-token", owner.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({ content: "Make it moody audio noir", clientMessageId: "c-dup-1" });
    expect(msg1.status).toBe(202);

    const msgDup = await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/messages`)
      .set("Cookie", owner.cookieHeader)
      .set("x-csrf-token", owner.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({ content: "Make it moody audio noir", clientMessageId: "c-dup-1" });
    expect(msgDup.status).toBe(200);
    expect((msgDup.body as ApiEnvelope<{ deduplicated: boolean }>).data.deduplicated).toBe(true);

    // 5. Seed a Story Concept artifact and verify direct edit + stale 409 + pause guard + approve concept dispatch
    const conceptArt = await repos.creationArtifacts.createRevision({
      sessionId,
      artifactType: "story_concept",
      status: "in_review",
      source: "ai",
      title: "Tideglass",
      content: {
        title: "Tideglass",
        logline: "Signal keepers hear ghosts in the fog.",
        premise: "Harmonic beacons map reef channels until Tower Four chimes.",
        genre: "Speculative Mystery",
        subgenres: ["Audio Noir"],
        tone: "Atmospheric",
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "TV-14", exclusions: [] },
        settingHook: "Volcanic sea stacks.",
        protagonistHook: "Mara Vance.",
        centralConflict: "An unauthorized broadcast threatens the fleet.",
        episode1Hook: "Tower Four wakes up at midnight.",
        themes: ["Duty"],
        targetFormat: "audio_drama",
        targetDurationMinutes: 7,
      },
      changeSummary: "Draft concept",
    });
    const sessionBeforeEdit = await repos.creationSessions.findById(sessionId);
    if (!sessionBeforeEdit) {
      throw new Error("Expected creation session before artifact edit.");
    }
    await repos.creationSessions.update(
      sessionId,
      { stage: "concept_review", activeArtifactId: conceptArt.id },
      sessionBeforeEdit.version,
    );

    const patchRes = await request(app)
      .patch(`/api/v1/creation-sessions/${sessionId}/artifacts/${conceptArt.id}`)
      .set("Cookie", owner.cookieHeader)
      .set("x-csrf-token", owner.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({
        expectedRevision: 1,
        content: { title: "Tideglass Edited", tone: "Tense maritime noir" },
        changeSummary: "User direct title polish",
      });
    expect(patchRes.status).toBe(200);
    const patchedArt = (
      patchRes.body as ApiEnvelope<{ artifact: { id: string; revision: number; source: string } }>
    ).data.artifact;
    expect(patchedArt.revision).toBe(2);
    expect(patchedArt.source).toBe("mixed");

    // Stale revision conflict returns 409 STALE_VERSION
    const stalePatch = await request(app)
      .patch(`/api/v1/creation-sessions/${sessionId}/artifacts/${conceptArt.id}`)
      .set("Cookie", owner.cookieHeader)
      .set("x-csrf-token", owner.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({
        expectedRevision: 1,
        content: { title: "Should Fail" },
      });
    expect(stalePatch.status).toBe(409);

    // Pause blocks approval until resumed
    const pauseRes = await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/pause`)
      .set("Cookie", owner.cookieHeader)
      .set("x-csrf-token", owner.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({});
    expect(pauseRes.status).toBe(200);

    const approveWhilePaused = await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/artifacts/${patchedArt.id}/approve`)
      .set("Cookie", owner.cookieHeader)
      .set("x-csrf-token", owner.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({ expectedRevision: 2 });
    expect(approveWhilePaused.status).toBe(409);

    const resumeRes = await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/resume`)
      .set("Cookie", owner.cookieHeader)
      .set("x-csrf-token", owner.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({});
    expect(resumeRes.status).toBe(200);

    // Approve edited concept -> moves to universe_creation_confirmation with Universe Creation Brief (0 Universe jobs started!)
    const approveConceptRes = await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/artifacts/${patchedArt.id}/approve`)
      .set("Cookie", owner.cookieHeader)
      .set("x-csrf-token", owner.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({ expectedRevision: 2 });
    expect(approveConceptRes.status).toBe(200);
    const approvedData = (
      approveConceptRes.body as ApiEnvelope<{
        nextStage: string;
        generationRunId: string | null;
        artifact: { id: string; artifactType: string; revision: number };
        session: { universeId: string | null };
      }>
    ).data;
    expect(approvedData.nextStage).toBe("universe_creation_confirmation");
    expect(approvedData.generationRunId).toBeNull();
    expect(approvedData.session.universeId).toBeNull();
    expect(approvedData.artifact.artifactType).toBe("universe_creation_brief");

    // Generic /approve on universe_creation_brief without explicit authorization is rejected
    const unauthBriefApprove = await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/artifacts/${approvedData.artifact.id}/approve`)
      .set("Cookie", owner.cookieHeader)
      .set("x-csrf-token", owner.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({ expectedRevision: approvedData.artifact.revision, comment: "Looks good" });
    expect(unauthBriefApprove.status).toBe(409);

    // Mismatched revisions on /authorize-universe fails cleanly with 409
    const staleAuthRes = await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/authorize-universe`)
      .set("Cookie", owner.cookieHeader)
      .set("x-csrf-token", owner.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({
        expectedConceptRevision: 1,
        expectedBriefRevision: approvedData.artifact.revision,
        confirmBuild: true,
      });
    expect(staleAuthRes.status).toBe(409);

    // Explicit universe authorization creates Universe + GenerationRun + moves stage to universe_building
    const authRes = await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/authorize-universe`)
      .set("Cookie", owner.cookieHeader)
      .set("x-csrf-token", owner.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({
        expectedConceptRevision: 2,
        expectedBriefRevision: approvedData.artifact.revision,
        confirmBuild: true,
        idempotencyKey: "api-auth-key-1",
      });
    expect(authRes.status).toBe(202);
    const authData = (
      authRes.body as ApiEnvelope<{
        session: { stage: string; universeId: string };
        generationRunId: string;
        universeId: string;
        deduplicated: boolean;
        authorization: { authorizationMethod: string } | null;
      }>
    ).data;
    expect(authData.session.stage).toBe("universe_building");
    expect(authData.generationRunId).toBeTruthy();
    expect(authData.deduplicated).toBe(false);
    expect(authData.authorization?.authorizationMethod).toBe("button");

    // Duplicate click / replay returns idempotent deduplicated result without launching a second run
    const duplicateAuthRes = await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/authorize-universe`)
      .set("Cookie", owner.cookieHeader)
      .set("x-csrf-token", owner.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({
        expectedConceptRevision: 2,
        expectedBriefRevision: approvedData.artifact.revision,
        confirmBuild: true,
        idempotencyKey: "api-auth-key-1",
      });
    expect(duplicateAuthRes.status).toBe(200);
    const duplicateAuthData = (
      duplicateAuthRes.body as ApiEnvelope<{
        generationRunId: string;
        universeId: string;
        deduplicated: boolean;
      }>
    ).data;
    expect(duplicateAuthData.deduplicated).toBe(true);
    expect(duplicateAuthData.generationRunId).toBe(authData.generationRunId);
    expect(duplicateAuthData.universeId).toBe(authData.universeId);

    // Busy concurrent message during universe_building returns safe status & enqueues no duplicate job
    const busyMsgRes = await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/messages`)
      .set("Cookie", owner.cookieHeader)
      .set("x-csrf-token", owner.csrfToken)
      .set("Origin", "http://localhost:3000")
      .send({ content: "Are the characters ready yet?" });
    expect(busyMsgRes.status).toBe(200);
    const busyBody = (
      busyMsgRes.body as ApiEnvelope<{ jobEnqueued: boolean; busyNotice: string | null }>
    ).data;
    expect(busyBody.jobEnqueued).toBe(false);
    expect(busyBody.busyNotice).toBeTruthy();

    // Detail + progress + analytics check
    const detailRes = await request(app)
      .get(`/api/v1/creation-sessions/${sessionId}`)
      .set("Cookie", owner.cookieHeader);
    expect(detailRes.status).toBe(200);
    const detail = (detailRes.body as ApiEnvelope<CreationSessionDetail>).data;
    expect(detail.session.title).toBe("Tideglass Edited");
    expect(detail.creativeDecisions.length).toBeGreaterThan(0);
    expect(detail.universeAuthorization?.generationRunId).toBe(authData.generationRunId);
    expect(detail.analytics.directEditCount).toBe(1);
    expect(detail.analytics.pauseCount).toBe(1);
    expect(detail.progress.stage).toBe("universe_building");

    // SSE stream returns initial progress event cleanly
    const sseController = new AbortController();
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => {
      server.once("listening", () => resolve());
    });
    try {
      const address = server.address() as { port: number };
      const sseRes = await fetch(
        `http://127.0.0.1:${address.port}/api/v1/creation-sessions/${sessionId}/events`,
        {
          headers: { Cookie: owner.cookieHeader },
          signal: sseController.signal,
        },
      );
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
      if (!sseRes.body) {
        throw new Error("Expected readable SSE body stream.");
      }
      const reader = sseRes.body.getReader();
      let textChunk = "";
      const decoder = new TextDecoder();
      while (!textChunk.includes("\n\n")) {
        const part = await reader.read();
        if (part.done) break;
        if (part.value instanceof Uint8Array) {
          textChunk += decoder.decode(part.value, { stream: true });
        }
      }
      expect(textChunk).toContain("event: progress");
      expect(textChunk).toContain("universe_building");
      sseController.abort();
    } finally {
      server.close();
    }
  });
});

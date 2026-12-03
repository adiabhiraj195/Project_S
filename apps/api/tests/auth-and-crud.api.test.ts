import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import { EpisodeService, StoryArcService, UniverseService } from "@story-engine/domain";
import { createLogger } from "@story-engine/shared";
import { createApp } from "../src/app.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";

interface ApiEnvelope<T> {
  data: T;
  meta?: {
    limit: number;
    nextCursor: string | null;
    hasMore: boolean;
  };
}

interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    requestId: string;
  };
}

describe("API authentication, CSRF, CRUD, pagination, rate limiting, and IDOR protection", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const storyArcService = new StoryArcService(repos, uow);
  const episodeService = new EpisodeService(repos, uow);
  const silentLogger = createLogger({ service: "api-test", level: "silent" });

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
      cookieSecure: false,
      sessionTtlHours: 24,
      authRateLimitMax: 100,
    },
  });

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    for (const email of createdEmails) {
      await prisma.user.deleteMany({ where: { email } });
    }
    await prisma.$disconnect();
  });

  async function registerAgent(label: string) {
    const email = `api-${label}-${randomUUID()}@test.local`;
    createdEmails.push(email);
    const agent = request.agent(app);
    const res = await agent.post("/api/v1/auth/register").send({
      email,
      password: "StrongPassword123!",
      displayName: `User ${label}`,
    });
    expect(res.status).toBe(201);
    const body = res.body as ApiEnvelope<{
      user: { id: string; email: string };
      csrfToken: string;
    }>;
    return {
      agent,
      email,
      userId: body.data.user.id,
      csrfToken: body.data.csrfToken,
    };
  }

  it("handles auth lifecycle, CSRF enforcement, CRUD, pagination, and cross-user IDOR isolation", async () => {
    const userA = await registerAgent("alice");
    const userB = await registerAgent("bob");

    // Unauthenticated access fails
    const unauthRes = await request(app).get("/api/v1/universes");
    expect(unauthRes.status).toBe(401);

    // Me endpoint works for authenticated user
    const meRes = await userA.agent.get("/api/v1/auth/me");
    expect(meRes.status).toBe(200);
    expect((meRes.body as ApiEnvelope<{ user: { id: string } }>).data.user.id).toBe(userA.userId);

    // State-changing request without CSRF token fails with 403
    const noCsrfRes = await userA.agent.post("/api/v1/universes").send({
      name: "No CSRF",
      description: "Desc",
      premise: "Premise",
      genre: "Sci-Fi",
      tone: "Dark",
      targetAudience: "Adult",
    });
    expect(noCsrfRes.status).toBe(403);
    expect((noCsrfRes.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");

    // Validation failure returns standardized 400
    const badInputRes = await userA.agent
      .post("/api/v1/universes")
      .set("X-CSRF-Token", userA.csrfToken)
      .send({ name: "" });
    expect(badInputRes.status).toBe(400);
    expect((badInputRes.body as ErrorEnvelope).error.code).toBe("VALIDATION_ERROR");

    // User A creates two universes for pagination testing
    const u1Res = await userA.agent
      .post("/api/v1/universes")
      .set("X-CSRF-Token", userA.csrfToken)
      .send({
        name: "Sunken Observatory",
        description: "Submerged telescope domes.",
        premise: "Astronomers decode deep-water signals.",
        genre: "Mystery",
        tone: "Moody",
        targetAudience: "Adult",
      });
    expect(u1Res.status).toBe(201);
    const universe1 = (u1Res.body as ApiEnvelope<{ id: string; currentVersion: number }>).data;

    const u2Res = await userA.agent
      .post("/api/v1/universes")
      .set("X-CSRF-Token", userA.csrfToken)
      .send({
        name: "Glass Harbor",
        description: "A fragile coastal archive.",
        premise: "Every memory is etched into blown glass.",
        genre: "Fantasy",
        tone: "Lyrical",
        targetAudience: "Adult",
      });
    expect(u2Res.status).toBe(201);

    // Pagination page 1 & page 2
    const page1 = await userA.agent.get("/api/v1/universes?limit=1");
    expect(page1.status).toBe(200);
    const page1Body = page1.body as ApiEnvelope<Array<{ id: string }>>;
    expect(page1Body.data).toHaveLength(1);
    expect(page1Body.meta?.hasMore).toBe(true);
    expect(page1Body.meta?.nextCursor).toBeTruthy();

    const page2 = await userA.agent.get(
      `/api/v1/universes?limit=1&cursor=${page1Body.meta?.nextCursor ?? ""}`,
    );
    expect(page2.status).toBe(200);
    const page2Body = page2.body as ApiEnvelope<Array<{ id: string }>>;
    expect(page2Body.data).toHaveLength(1);
    expect(page2Body.data[0]?.id).not.toBe(page1Body.data[0]?.id);

    // Create characters, relationship, arc, roadmap item, and episode for User A
    const char1Res = await userA.agent
      .post(`/api/v1/universes/${universe1.id}/characters`)
      .set("X-CSRF-Token", userA.csrfToken)
      .send({
        name: "Elena Marsh",
        role: "Lead Hydro-Astronomer",
        profile: { personalityTraits: ["Patient"] },
        voiceProfile: { voiceDescription: "Clear soprano." },
      });
    expect(char1Res.status).toBe(201);
    const char1 = (char1Res.body as ApiEnvelope<{ id: string }>).data;

    const char2Res = await userA.agent
      .post(`/api/v1/universes/${universe1.id}/characters`)
      .set("X-CSRF-Token", userA.csrfToken)
      .send({
        name: "Dorian Pike",
        role: "Deep Sub Pilot",
        profile: { personalityTraits: ["Blunt"] },
        voiceProfile: { voiceDescription: "Low rasp." },
      });
    expect(char2Res.status).toBe(201);
    const char2 = (char2Res.body as ApiEnvelope<{ id: string }>).data;

    const relRes = await userA.agent
      .post(`/api/v1/universes/${universe1.id}/relationships`)
      .set("X-CSRF-Token", userA.csrfToken)
      .send({
        sourceCharacterId: char1.id,
        targetCharacterId: char2.id,
        relationshipType: "crewmates",
        description: "Pilot and observer.",
        isSymmetric: true,
        currentState: {
          trustLevel: "trusted",
          status: "active",
          summary: "Reliable crew.",
        },
      });
    expect(relRes.status).toBe(201);
    const rel = (relRes.body as ApiEnvelope<{ id: string }>).data;

    const arcRes = await userA.agent
      .post(`/api/v1/universes/${universe1.id}/arcs`)
      .set("X-CSRF-Token", userA.csrfToken)
      .send({
        name: "Trench Echo",
        synopsis: "Tracking an anomalous pulse.",
        plan: {
          schemaVersion: 1,
          name: "Trench Echo",
          synopsis: "Pulse tracking.",
          centralConflict: "Hull pressure vs curiosity",
          theme: "Discovery",
          tone: "Suspenseful",
          stakes: "Crew survival",
          mainDramaticQuestion: "What lies beneath Dome Four?",
          beginningState: "First ping",
          middleState: "Beacon found",
          endState: "Dome opened",
          phases: [
            {
              id: "p1",
              name: "Descent",
              sequence: 1,
              description: "Dive phase",
              objectives: ["Reach trench"],
            },
          ],
          milestones: [
            {
              id: "m1",
              title: "Lock coordinates",
              description: "Pinpoint source",
              sequence: 1,
            },
          ],
          roadmap: [
            {
              id: "rm_a1",
              sequence: 1,
              title: "First Ping",
              premise: "Sonar anomaly",
              objective: "Investigate ping",
              expectedPayoff: "Locate beacon",
              endingType: "reveal",
              estimatedDurationMinutes: 7,
            },
          ],
        },
      });
    expect(arcRes.status).toBe(201);
    const arc = (arcRes.body as ApiEnvelope<{ id: string }>).data;

    const roadmapRes = await userA.agent.get(`/api/v1/arcs/${arc.id}/roadmap`);
    expect(roadmapRes.status).toBe(200);
    const roadmapItemId = (roadmapRes.body as ApiEnvelope<Array<{ id: string }>>).data[0]?.id;
    if (!roadmapItemId) throw new Error("Expected roadmap item ID");

    const epRes = await userA.agent
      .post(`/api/v1/universes/${universe1.id}/episodes`)
      .set("X-CSRF-Token", userA.csrfToken)
      .send({
        type: "arc_dependent",
        storyArcId: arc.id,
        roadmapItemId,
        title: "First Ping",
        format: "audio_drama",
      });
    expect(epRes.status).toBe(201);
    const episode = (epRes.body as ApiEnvelope<{ id: string }>).data;

    // IDOR Checks: User B must receive 403 on EVERY resource owned by User A!
    const idorChecks = await Promise.all([
      userB.agent.get(`/api/v1/universes/${universe1.id}`),
      userB.agent
        .patch(`/api/v1/universes/${universe1.id}`)
        .set("X-CSRF-Token", userB.csrfToken)
        .send({ tone: "Hacked" }),
      userB.agent
        .post(`/api/v1/universes/${universe1.id}/approve`)
        .set("X-CSRF-Token", userB.csrfToken)
        .send({}),
      userB.agent.get(`/api/v1/characters/${char1.id}`),
      userB.agent
        .patch(`/api/v1/characters/${char1.id}`)
        .set("X-CSRF-Token", userB.csrfToken)
        .send({ name: "Hijacked" }),
      userB.agent
        .patch(`/api/v1/relationships/${rel.id}`)
        .set("X-CSRF-Token", userB.csrfToken)
        .send({ description: "Hijacked" }),
      userB.agent.get(`/api/v1/arcs/${arc.id}`),
      userB.agent
        .patch(`/api/v1/roadmap-items/${roadmapItemId}`)
        .set("X-CSRF-Token", userB.csrfToken)
        .send({ title: "Hijacked" }),
      userB.agent.get(`/api/v1/episodes/${episode.id}`),
      userB.agent.get(`/api/v1/episodes/${episode.id}/versions`),
    ]);

    for (const check of idorChecks) {
      expect(check.status).toBe(403);
      expect((check.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");
    }

    // Logout revokes session immediately
    const logoutRes = await userA.agent
      .post("/api/v1/auth/logout")
      .set("X-CSRF-Token", userA.csrfToken);
    expect(logoutRes.status).toBe(200);

    const afterLogoutMe = await userA.agent.get("/api/v1/auth/me");
    expect(afterLogoutMe.status).toBe(401);

    // Re-login works with new session
    const relogin = await userA.agent.post("/api/v1/auth/login").send({
      email: userA.email,
      password: "StrongPassword123!",
    });
    expect(relogin.status).toBe(200);
  });

  it("rate-limits excessive login bursts with 429", async () => {
    const strictApp = createApp({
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
        cookieSecure: false,
        sessionTtlHours: 24,
        authRateLimitMax: 2,
      },
    });

    const r1 = await request(strictApp)
      .post("/api/v1/auth/login")
      .send({ email: "nobody@test.local", password: "bad" });
    const r2 = await request(strictApp)
      .post("/api/v1/auth/login")
      .send({ email: "nobody@test.local", password: "bad" });
    const r3 = await request(strictApp)
      .post("/api/v1/auth/login")
      .send({ email: "nobody@test.local", password: "bad" });

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(429);
    expect((r3.body as ErrorEnvelope).error.code).toBe("RATE_LIMITED");
  });
});

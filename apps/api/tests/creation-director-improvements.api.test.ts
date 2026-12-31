import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  CreationArtifactDto,
  CreationSessionDetail,
  SendCreationMessageResponse,
} from "@story-engine/contracts";
import {
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import {
  CreationSessionService,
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

describe("Creative Director Postgres Persistence: Canonical Decisions, AlternativeSet & Undo API", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const storyArcService = new StoryArcService(repos, uow);
  const episodeService = new EpisodeService(repos, uow);
  const generationRunService = new GenerationRunService(repos, uow);
  const creationSessionService = new CreationSessionService(uow);
  const jobDispatcher = new BullMqJobDispatcher(redis);
  const logger = createLogger({ service: "api-cd-improvements-test", level: "silent" });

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

  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    for (const userId of createdUserIds) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await jobDispatcher.close();
    redis.disconnect();
    await prisma.$disconnect();
  });

  it("enforces canonical decision keys in Postgres, persists AlternativeSet without concept mutation, validates selection, and executes transactional Undo API", async () => {
    const email = `cd-impr-${randomUUID().slice(0, 8)}@example.com`;
    const registerRes = await request(app)
      .post("/api/v1/auth/register")
      .send({
        email,
        password: "StrongPassword123!",
        displayName: "CD Tester",
      })
      .expect(201);

    const { cookieHeader, csrfToken } = extractCookiesAndCsrf(registerRes.headers);
    const userId = (registerRes.body as ApiEnvelope<{ user: { id: string } }>).data.user.id;
    createdUserIds.push(userId);

    const createSessionRes = await request(app)
      .post("/api/v1/creation-sessions")
      .set("Cookie", cookieHeader)
      .set("x-csrf-token", csrfToken)
      .send({ title: "Glass Sound" })
      .expect(201);

    const sessionId = (
      createSessionRes.body as ApiEnvelope<{ session: { id: string } }>
    ).data.session.id;

    // 1. Canonical decision deduplication in PostgreSQL CreationDecision repository:
    // centralMystery followed by central_mystery + malformed user_approved on AI origin
    const creationDecisions = repos.creationDecisions;
    if (!creationDecisions) throw new Error("creationDecisions repository missing");
    await creationDecisions.upsertDecision(sessionId, {
      topic: "centralMystery",
      value: "Initial missing beacon signal",
      status: "ai_proposed",
      origin: "ai",
      relatedSections: ["centralMystery"],
    });
    await creationDecisions.upsertDecision(sessionId, {
      topic: "central_mystery",
      value: "Why three ships reported identical sonar echoes hours apart",
      status: "user_approved", // Must clamp to ai_proposed for AI origin!
      origin: "ai",
      relatedSections: ["centralMystery"],
    });
    const dbDecisions = await creationDecisions.listBySession(sessionId);
    const activeMystery = dbDecisions.filter((d) => d.topic === "central_mystery" && d.status !== "superseded");
    expect(dbDecisions.filter((d) => d.decisionKey.includes("centralmystery"))).toHaveLength(0);
    expect(activeMystery).toHaveLength(1);
    expect(activeMystery[0]?.status).toBe("ai_proposed");
    expect(activeMystery[0]?.value).toContain("three ships");

    // 2. Seed Story Concept Rev 1
    const rev1 = await repos.creationArtifacts.createRevision({
      sessionId,
      artifactType: "story_concept",
      status: "in_review",
      source: "ai",
      title: "Glass Sound",
      content: {
        title: "Glass Sound",
        logline: "An acoustic surveyor decodes false reefs inside a tidal narrows.",
        premise: "Sabotaged acoustic buoys steer ships offsafe corridors.",
        genre: "Mystery",
        subgenres: ["Maritime Thriller"],
        tone: "Atmospheric suspense",
        targetAudience: null,
        contentBoundaries: { ageRating: null, exclusions: ["time travel"] },
        settingHook: "Deep fog channel lined with iron tide towers.",
        protagonistHook: "Mara Vance, marine acoustic surveyor.",
        centralConflict: "Port commissioners conceal faulty beacon logs.",
        centralMystery: "Why three ships reported identical sonar echoes hours apart.",
        stakes: "Her younger brother pilots the midnight mail steamer.",
        episode1Hook: "Tower Four replays her brother's distress ping.",
        themes: ["Duty", "Truth"],
        targetFormat: null,
        targetDurationMinutes: null,
        targetEpisodeCount: null,
      },
      changeSummary: "Initial concept",
    });
    const currentSession = await repos.creationSessions.findById(sessionId);
    if (!currentSession) throw new Error("Session missing after concept seed");
    await repos.creationSessions.update(
      sessionId,
      { stage: "concept_review", activeArtifactId: rev1.id },
      currentSession.version,
    );

    // 3. Save AlternativeSet for Rev 1 -> persists cleanly without mutating Story Concept or decisions
    const altSetId = `altset-${randomUUID().slice(0, 8)}`;
    await creationSessionService.saveAlternativeSet({
      userId,
      sessionId,
      alternativeSet: {
        id: altSetId,
        sessionId,
        baseArtifactId: rev1.id,
        baseRevision: 1,
        status: "presented",
        targetSection: "centralConflict",
        focusArea: "centralConflict",
        alternatives: [
          {
            id: "alt_salvage_ring",
            title: "Insurance Salvage Ring",
            description: "The beacon keeper runs an illicit winter salvage scheme.",
            narrativeEffect: "Tightens personal greed vs civic loyalty.",
            tradeoffs: ["More localized suspect circle."],
          },
          {
            id: "alt_coastal_blackout",
            title: "Grid Sabotage",
            description: "Sabotaged buoys mask smuggling underwater power lines.",
            narrativeEffect: "Expands thriller pressure offshore.",
            tradeoffs: ["Shifts focus toward corporate agents."],
          },
        ],
        createdAt: new Date().toISOString(),
      },
    });

    const detailBefore = (
      await request(app)
        .get(`/api/v1/creation-sessions/${sessionId}`)
        .set("Cookie", cookieHeader)
        .expect(200)
    ).body as ApiEnvelope<CreationSessionDetail>;

    expect(detailBefore.data.activeArtifact?.revision).toBe(1);
    expect(detailBefore.data.activeAlternativeSet?.id).toBe(altSetId);
    expect(detailBefore.data.activeAlternativeSet?.status).toBe("presented");

    // 4. Patch Rev 1 -> Rev 2 (tone edit), then Rev 2 -> Rev 3 (title edit) via HTTP PATCH
    const patch2 = (
      await request(app)
        .patch(`/api/v1/creation-sessions/${sessionId}/artifacts/${rev1.id}`)
        .set("Cookie", cookieHeader)
        .set("x-csrf-token", csrfToken)
        .send({
          expectedRevision: 1,
          content: { tone: "Bleak claustrophobic noir" },
          changeSummary: "Updated tone",
        })
        .expect(200)
    ).body as ApiEnvelope<{ artifact: CreationArtifactDto }>;
    expect(patch2.data.artifact.revision).toBe(2);

    // Because concept moved from Rev 1 -> Rev 2 independently, selecting the old Rev 1 alternative MUST return 409 Conflict (expired)!
    await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/alternatives/select`)
      .set("Cookie", cookieHeader)
      .set("x-csrf-token", csrfToken)
      .send({
        alternativeSetId: altSetId,
        alternativeId: "alt_salvage_ring",
        expectedRevision: 2,
      })
      .expect(409);

    const patch3 = (
      await request(app)
        .patch(`/api/v1/creation-sessions/${sessionId}/artifacts/${patch2.data.artifact.id}`)
        .set("Cookie", cookieHeader)
        .set("x-csrf-token", csrfToken)
        .send({
          expectedRevision: 2,
          content: { title: "Reef Signal" },
          changeSummary: "Updated title",
        })
        .expect(200)
    ).body as ApiEnvelope<{ artifact: CreationArtifactDto }>;
    expect(patch3.data.artifact.revision).toBe(3);

    // 5. Undo via HTTP POST /undo -> creates Rev 4 restoring Rev 2 (title back to "Glass Sound", keeps noir tone!)
    const undoRes = (
      await request(app)
        .post(`/api/v1/creation-sessions/${sessionId}/undo`)
        .set("Cookie", cookieHeader)
        .set("x-csrf-token", csrfToken)
        .send({ expectedRevision: 3, clientMessageId: "api-undo-1" })
        .expect(200)
    ).body as ApiEnvelope<{
      undone: boolean;
      restoredArtifact: CreationArtifactDto;
      revertedRevision: number;
      targetRevision: number;
    }>;

    expect(undoRes.data.undone).toBe(true);
    expect(undoRes.data.restoredArtifact.revision).toBe(4);
    expect(undoRes.data.revertedRevision).toBe(3);
    expect(undoRes.data.targetRevision).toBe(2);
    expect(undoRes.data.restoredArtifact.content["title"]).toBe("Glass Sound");
    expect(undoRes.data.restoredArtifact.content["tone"]).toBe("Bleak claustrophobic noir");

    // 6. Save a new AlternativeSet on current Rev 4 and test HTTP POST /alternatives/select dispatches turn cleanly!
    const altSetRev4Id = `altset-${randomUUID().slice(0, 8)}`;
    await creationSessionService.saveAlternativeSet({
      userId,
      sessionId,
      alternativeSet: {
        id: altSetRev4Id,
        sessionId,
        baseArtifactId: undoRes.data.restoredArtifact.id,
        baseRevision: 4,
        status: "presented",
        alternatives: [
          {
            id: "alt_clean_pivot",
            title: "Submerged Quarantine",
            description: "The channels conceal decommissioned toxic cargo scuttled years earlier.",
            narrativeEffect: "Raises environmental & moral urgency.",
            tradeoffs: ["Expands stakes beyond shipping."],
          },
          {
            id: "alt_sibling_debt",
            title: "Coerced Pilot",
            description: "Blackmail forced her brother onto the tampered shipping lane.",
            narrativeEffect: "Deepens sibling conflict.",
            tradeoffs: ["More intimate family focus."],
          },
        ],
        createdAt: new Date().toISOString(),
      },
    });

    const selectRes = (
      await request(app)
        .post(`/api/v1/creation-sessions/${sessionId}/alternatives/select`)
        .set("Cookie", cookieHeader)
        .set("x-csrf-token", csrfToken)
        .send({
          alternativeSetId: altSetRev4Id,
          alternativeId: "alt_clean_pivot",
          expectedRevision: 4,
          clientMessageId: "select-rev4-1",
        })
        .expect(202)
    ).body as ApiEnvelope<SendCreationMessageResponse>;
    expect(selectRes.data.jobEnqueued).toBe(true);
    const selectedPayload = selectRes.data.userMessage.structuredPayload?.[
      "selectedAlternative"
    ] as Record<string, unknown> | undefined;
    expect(selectedPayload?.["alternativeId"]).toBe("alt_clean_pivot");

    // Clean queued BullMQ test jobs created in Redis during assertions
    const creationQueueKey = "bull:story-creation:wait";
    await redis.del(creationQueueKey);
  });
});

import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CreationSessionDetail, StoryChangePlan } from "@story-engine/contracts";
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

describe("Story Change Plans & Dependencies PostgreSQL API lifecycle", () => {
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
  const logger = createLogger({ service: "api-change-plan-test", level: "silent" });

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

  it("persists story dependencies and executes two-phase StoryChangePlan approve/reject routes", async () => {
    const email = `director-plan-${randomUUID().slice(0, 8)}@example.com`;
    const registerRes = await request(app)
      .post("/api/v1/auth/register")
      .send({
        email,
        password: "StrongPassword123!",
        displayName: "Director Tester",
      })
      .expect(201);

    const { cookieHeader, csrfToken } = extractCookiesAndCsrf(registerRes.headers);
    const registerBody = registerRes.body as ApiEnvelope<{ user: { id: string } }>;
    const userId = registerBody.data.user.id;
    createdUserIds.push(userId);

    const createSessionRes = await request(app)
      .post("/api/v1/creation-sessions")
      .set("Cookie", cookieHeader)
      .set("x-csrf-token", csrfToken)
      .send({ title: "Glass Harbor Plan Test" })
      .expect(201);

    const sessionId = (
      createSessionRes.body as ApiEnvelope<{ session: { id: string } }>
    ).data.session.id;

    const conceptArtifact = await repos.creationArtifacts.createRevision({
      sessionId,
      artifactType: "story_concept",
      status: "in_review",
      source: "ai",
      title: "Glass Harbor",
      content: {
        title: "Glass Harbor",
        logline: "An archivist decodes illegal signal chimes beneath a flooded dock.",
        premise: "Sabotaged bells warn ships into reefs.",
        genre: "Mystery",
        subgenres: [],
        tone: "Noir",
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "PG-13", exclusions: [] },
        settingHook: "Flooded Bell District",
        protagonistHook: "Mara Vance, acoustic archivist",
        centralConflict: "Harbor tribunal covers up bell tampering.",
        episode1Hook: "Tower Four strikes out of curfew.",
        themes: ["Truth"],
        targetFormat: "audio_drama",
        targetDurationMinutes: 7,
      },
    });
    await repos.creationSessions.update(sessionId, {
      stage: "concept_review",
      activeArtifactId: conceptArtifact.id,
    });

    await repos.storyDependencies?.upsertMany(sessionId, [
      {
        dependencyKey: "concept:protagonist->hook",
        sourceType: "story_concept",
        sourceId: "story_concept",
        sourceField: "protagonistHook",
        targetType: "story_concept",
        targetId: "story_concept",
        targetField: "episode1Hook",
        dependencyType: "motivates",
        description: "Protagonist archivist role motivates Episode 1 signal investigation.",
      },
    ]);

    const rejectedPlan = await repos.storyChangePlans?.create({
      sessionId,
      title: "Reject Test Plan",
      summary: "Switch setting to Mars orbit",
      creativeRationale: "Test rejection lifecycle",
      scope: "major_structural",
      impactReport: {
        requestedChangeSummary: "Move story to Mars",
        scope: "major_structural",
        impacts: [],
        canonConflicts: [],
        rejectedDirectionConflicts: [],
        approvedEpisodeWarnings: [],
        requiresConfirmation: true,
      },
      operations: [
        {
          stepIndex: 0,
          operationType: "patch_artifact",
          targetArtifactType: "story_concept",
          description: "Change setting",
          patches: [],
          executionOrder: 1,
          executed: false,
        },
      ],
    });
    expect(rejectedPlan).toBeTruthy();

    const detailRes = await request(app)
      .get(`/api/v1/creation-sessions/${sessionId}`)
      .set("Cookie", cookieHeader)
      .expect(200);
    const detail = (detailRes.body as ApiEnvelope<CreationSessionDetail>).data;
    expect(detail.storyDependencies?.length).toBeGreaterThanOrEqual(1);
    expect(detail.pendingChangePlan?.id).toBe(rejectedPlan?.id);

    await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/change-plans/${rejectedPlan?.id}/reject`)
      .set("Cookie", cookieHeader)
      .set("x-csrf-token", csrfToken)
      .send({ feedback: "Keep the flooded harbor setting." })
      .expect(200);

    const rejectedAfter = await repos.storyChangePlans?.findById(rejectedPlan?.id ?? "");
    expect(rejectedAfter?.status).toBe("rejected");

    const approvedPlan = await repos.storyChangePlans?.create({
      sessionId,
      title: "Deepen Protagonist Stakes",
      summary: "Update protagonist hook to tie Mara personally to Tower Four.",
      creativeRationale: "Increases personal emotional stakes from scene one.",
      scope: "minor_surgical",
      impactReport: {
        requestedChangeSummary: "Tie Mara to Tower Four",
        scope: "minor_surgical",
        impacts: [
          {
            targetArtifactType: "story_concept",
            targetPath: "protagonistHook",
            targetTitle: "Glass Harbor",
            classification: "must_revise",
            reason: "Update protagonist hook directly",
            preservesApprovedCanon: true,
          },
        ],
        canonConflicts: [],
        rejectedDirectionConflicts: [],
        approvedEpisodeWarnings: [],
        requiresConfirmation: true,
      },
      operations: [
        {
          stepIndex: 0,
          operationType: "patch_artifact",
          targetArtifactType: "story_concept",
          description: "Update protagonistHook with personal family stake",
          patches: [
            {
              targetArtifactType: "story_concept",
              baseRevision: 1,
              operation: "replace_field",
              path: "protagonistHook",
              value: "Mara Vance, acoustic archivist whose brother vanished on Tower Four",
              reason: "Tie case directly to protagonist",
              affectedFields: ["protagonistHook"],
            },
          ],
          executionOrder: 1,
          executed: false,
        },
      ],
    });
    expect(approvedPlan).toBeTruthy();

    const approveRes = await request(app)
      .post(`/api/v1/creation-sessions/${sessionId}/change-plans/${approvedPlan?.id}/approve`)
      .set("Cookie", cookieHeader)
      .set("x-csrf-token", csrfToken)
      .send({})
      .expect(202);
    const approveBody = (
      approveRes.body as ApiEnvelope<{ changePlan: StoryChangePlan; jobEnqueued: boolean }>
    ).data;
    expect(approveBody.changePlan.status).toBe("approved");
    expect(approveBody.jobEnqueued).toBe(true);

    const execResult = await creationSessionService.executeApprovedChangePlanDeterministically(
      userId,
      sessionId,
      approvedPlan?.id ?? "",
    );
    expect(execResult.plan.status).toBe("executed");
    expect(execResult.updatedArtifacts).toHaveLength(1);
    expect(execResult.updatedArtifacts[0]?.revision).toBe(2);
    expect(execResult.updatedArtifacts[0]?.content["protagonistHook"]).toContain("brother vanished");
  });
});

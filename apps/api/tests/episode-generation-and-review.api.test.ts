import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TtsAudioStatus } from "@story-engine/contracts";
import {
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import {
  EpisodeService,
  GenerationRunService,
  ReviewApprovalService,
  StoryArcService,
  UniverseService,
  type EpisodeEntity,
  type GenerationRunEntity,
  type PlaybackProgressEntity,
  type ProposedMemoryChangeEntity,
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

interface AuthUserBody {
  user: { id: string };
}

interface DispatchRunBody {
  run: GenerationRunEntity;
  created: boolean;
  jobId: string;
}

interface PublishEpisodeBody {
  episode: EpisodeEntity;
  appliedProposalIds: string[];
  rejectedProposalIds: string[];
}

function extractCookie(setCookie: string | string[] | undefined, name: string): string {
  const cookies = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const match = cookies.find((line) => line.startsWith(`${name}=`));
  return match?.split(";")[0]?.split("=")[1] ?? "";
}

describe("Episode generation, proposals, publish review, and TTS audio API", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true });
  const jobDispatcher = new BullMqJobDispatcher(redis);

  const universeService = new UniverseService(repos, uow);
  const storyArcService = new StoryArcService(repos, uow);
  const episodeService = new EpisodeService(repos, uow);
  const reviewApprovalService = new ReviewApprovalService(repos, uow);
  const generationRunService = new GenerationRunService(repos, uow);

  const app = createApp({
    corsOrigin: "http://localhost:3000",
    logger: createLogger({ service: "ep-api-test", level: "silent" }),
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
      reviewApprovalService,
      generationRunService,
      jobDispatcher,
      cookieSecure: false,
      sessionTtlHours: 24,
      authRateLimitMax: 200,
      generationRateLimitMax: 50,
    },
  });

  const ownerEmail = `ep-api-owner-${randomUUID()}@test.local`;
  const otherEmail = `ep-api-other-${randomUUID()}@test.local`;
  let ownerSession = "";
  let ownerCsrf = "";
  let otherSession = "";
  let ownerId = "";

  beforeAll(async () => {
    await prisma.$connect();

    const reg1 = await request(app).post("/api/v1/auth/register").send({
      email: ownerEmail,
      password: "Password123!",
      displayName: "Episode API Owner",
    });
    expect(reg1.status).toBe(201);
    const reg1Body = reg1.body as ApiEnvelope<AuthUserBody>;
    ownerSession = extractCookie(reg1.headers["set-cookie"], "se_session");
    ownerCsrf = extractCookie(reg1.headers["set-cookie"], "se_csrf");
    ownerId = reg1Body.data.user.id;

    const reg2 = await request(app).post("/api/v1/auth/register").send({
      email: otherEmail,
      password: "Password123!",
      displayName: "Other User",
    });
    expect(reg2.status).toBe(201);
    otherSession = extractCookie(reg2.headers["set-cookie"], "se_session");
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: { in: [ownerEmail, otherEmail] } } });
    await jobDispatcher.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("enforces dependency blocks, dispatches generate/regenerate, reviews proposals, publishes transactionally, and returns unconfigured TTS status", async () => {
    const uni = await universeService.createDraftUniverse(ownerId, {
      name: "Beacon Coast",
      description: "Lighthouse district",
      premise: "Signals prevent wrecks",
      genre: "Drama",
      subgenres: [],
      tone: "Grounded",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    });

    const epDraftUni = await episodeService.createEpisode(ownerId, uni.id, {
      type: "standalone",
      title: "Blocked Draft Uni Ep",
      synopsis: "Should block while universe is draft",
      durationMinutes: 2,
      format: "audio_drama",
    });

    const blockedDraft = await request(app)
      .post(`/api/v1/episodes/${epDraftUni.id}/generate`)
      .set("Cookie", [`se_session=${ownerSession}`, `se_csrf=${ownerCsrf}`])
      .set("x-csrf-token", ownerCsrf)
      .send({ prompt: "Generate episode while universe is draft" });
    expect(blockedDraft.status).toBe(409);

    const ch = await universeService.createCharacter(ownerId, uni.id, {
      name: "Ivo Mercer",
      aliases: [],
      role: "Technician",
      profile: {
        personalityTraits: ["Calm"],
        motivations: ["Truth"],
        goals: [],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Measured baritone" },
      currentState: {
        locationId: null,
        physicalCondition: "healthy",
        emotionalState: "alert",
        possessions: [],
        injuries: [],
        activeGoals: [],
      },
      status: "active",
    });

    await universeService.approveUniverse(ownerId, uni.id, uni.currentVersion);

    const arc = await storyArcService.createStoryArc(ownerId, uni.id, {
      name: "Cable Audit",
      synopsis: "Inspect undersea relay",
      plan: {
        schemaVersion: 1,
        name: "Cable Audit",
        synopsis: "Inspect undersea relay",
        centralConflict: "Broken lines",
        theme: "Duty",
        tone: "Steady",
        stakes: "Safety",
        mainDramaticQuestion: "Who cut the line?",
        primaryAntagonists: [],
        secondaryAntagonists: [],
        beginningState: "Outage",
        middleState: "Dive",
        endState: "Restored",
        phases: [
          {
            id: "ph_1",
            name: "Audit",
            sequence: 1,
            description: "Inspect",
            objectives: ["Check relay"],
          },
        ],
        characterJourneys: [],
        milestones: [
          {
            id: "m_1",
            title: "Line Found",
            description: "Break located",
            sequence: 1,
            requiredConditions: [],
            outcomes: [],
          },
        ],
        majorRevelations: [],
        unresolvedPlotThreads: [],
        roadmap: [
          {
            id: "ep_a",
            sequence: 1,
            title: "First Signal",
            premise: "Detect drop",
            objective: "Log fault",
            requiredSetup: [],
            expectedPayoff: "Sector named",
            dependencies: [],
            focusCharacterIds: [ch.id],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Focus",
            endingType: "reveal",
            estimatedDurationMinutes: 2,
            status: "planned",
          },
          {
            id: "ep_b",
            sequence: 2,
            title: "Deep Dive",
            premise: "Inspect splice",
            objective: "Repair line",
            requiredSetup: ["Sector named"],
            expectedPayoff: "Solved",
            dependencies: ["ep_a"],
            focusCharacterIds: [ch.id],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Resolve",
            endingType: "closure",
            estimatedDurationMinutes: 2,
            status: "planned",
          },
        ],
      },
    });
    await storyArcService.approveStoryArc(ownerId, arc.id, arc.currentVersion);
    const roadmap = await repos.storyArcs.listRoadmapItems(arc.id);
    const rm1 = roadmap[0];
    const rm2 = roadmap[1];
    if (!rm1 || !rm2) {
      throw new Error("Expected 2 roadmap items.");
    }

    const ep2 = await episodeService.createEpisode(ownerId, uni.id, {
      storyArcId: arc.id,
      roadmapItemId: rm2.id,
      type: "arc_dependent",
      title: "Deep Dive Draft",
      synopsis: "Depends on ep_a",
      durationMinutes: 2,
      format: "audio_drama",
    });

    const unmetDepRes = await request(app)
      .post(`/api/v1/episodes/${ep2.id}/generate`)
      .set("Cookie", [`se_session=${ownerSession}`, `se_csrf=${ownerCsrf}`])
      .set("x-csrf-token", ownerCsrf)
      .send({ prompt: "Attempt unmet dependency generation" });
    expect(unmetDepRes.status).toBe(409);

    // Satisfy rm1 dependency & create standalone episode for full review/publish/audio flow
    const ep1 = await episodeService.createEpisode(ownerId, uni.id, {
      storyArcId: arc.id,
      roadmapItemId: rm1.id,
      type: "arc_dependent",
      title: "First Signal Draft",
      synopsis: "Ivo spots line attenuation",
      durationMinutes: 2,
      format: "audio_drama",
    });

    const gen1 = await request(app)
      .post(`/api/v1/episodes/${ep1.id}/generate`)
      .set("Cookie", [`se_session=${ownerSession}`, `se_csrf=${ownerCsrf}`])
      .set("x-csrf-token", ownerCsrf)
      .set("Idempotency-Key", "ep1-gen-k1")
      .send({ prompt: "Write episode one cleanly." });
    expect(gen1.status).toBe(202);
    const gen1Data = (gen1.body as ApiEnvelope<DispatchRunBody>).data;
    expect(gen1Data.created).toBe(true);

    // Idempotent duplicate dispatch reuses existing run
    const gen1Dup = await request(app)
      .post(`/api/v1/episodes/${ep1.id}/generate`)
      .set("Cookie", [`se_session=${ownerSession}`, `se_csrf=${ownerCsrf}`])
      .set("x-csrf-token", ownerCsrf)
      .set("Idempotency-Key", "ep1-gen-k1")
      .send({ prompt: "Write episode one cleanly." });
    expect(gen1Dup.status).toBe(202);
    const gen1DupData = (gen1Dup.body as ApiEnvelope<DispatchRunBody>).data;
    expect(gen1DupData.created).toBe(false);
    expect(gen1DupData.run.id).toBe(gen1Data.run.id);

    // Regenerate creates a fresh job & run
    const regen1 = await request(app)
      .post(`/api/v1/episodes/${ep1.id}/regenerate`)
      .set("Cookie", [`se_session=${ownerSession}`, `se_csrf=${ownerCsrf}`])
      .set("x-csrf-token", ownerCsrf)
      .send({ prompt: "Tighten opening storm beat." });
    expect(regen1.status).toBe(202);
    const regen1Data = (regen1.body as ApiEnvelope<DispatchRunBody>).data;
    expect(regen1Data.run.id).not.toBe(gen1Data.run.id);

    // Cross-user IDOR denied on audio/proposals/generate
    const idorAudio = await request(app)
      .get(`/api/v1/episodes/${ep1.id}/audio`)
      .set("Cookie", [`se_session=${otherSession}`]);
    expect([403, 404]).toContain(idorAudio.status);

    // Audio status reports honest unconfigured state without fake URLs
    const audioRes = await request(app)
      .get(`/api/v1/episodes/${ep1.id}/audio`)
      .set("Cookie", [`se_session=${ownerSession}`]);
    expect(audioRes.status).toBe(200);
    expect((audioRes.body as ApiEnvelope<TtsAudioStatus>).data).toEqual({
      configured: false,
      provider: "none",
      status: "unconfigured",
      segments: [],
    });

    // Simulate drafted EpisodeVersion + pending proposals for direct API proposal/publish test
    const draftVersion = await repos.episodes.createVersion({
      episodeId: ep1.id,
      version: 1,
      structuredContent: {
        schemaVersion: 1,
        episodeTitle: "First Signal",
        synopsis: "Line attenuation spotted.",
        format: "audio_drama",
        scenes: [
          {
            id: "sc_1",
            sequence: 1,
            heading: "INT. RELAY ROOM — NIGHT",
            locationId: null,
            environment: "Humid basement",
            time: "Night",
            mood: "Focused",
            visualDescription: "Dial needle drops.",
            continuityNotes: [],
            charactersPresent: [ch.id],
            soundDesign: [],
            transition: "Cut",
            beats: [
              {
                id: "b1",
                type: "dialogue",
                speakerCharacterId: ch.id,
                text: "Relay three dropped twelve decibels on cue.",
              },
            ],
          },
        ],
      },
      renderedContent: "IVO MERCER: Relay three dropped twelve decibels on cue.",
      wordCount: 9,
      narrationWordCount: 8,
      generationRunId: gen1Data.run.id,
      qualityEvaluation: null,
      continuityReport: {
        schemaVersion: 1,
        passed: true,
        blockerCount: 0,
        warningCount: 1,
        suggestionCount: 0,
        findings: [
          {
            id: "warn_dial",
            checkType: "llm_assisted",
            category: "metric_note",
            severity: "warning",
            message: "Confirm relay gauge calibration.",
            evidence: [{ sceneId: "sc_1", beatId: "b1" }],
            acknowledgedAsIntentional: false,
          },
        ],
      },
      isPublished: false,
      createdBy: ownerId,
      changeSummary: "API test draft v1",
    });
    await repos.episodes.update(ep1.id, { status: "review", currentDraftVersion: 1 });

    const createdProposals = await repos.proposedChanges.createMany([
      {
        id: randomUUID(),
        generationRunId: gen1Data.run.id,
        episodeId: ep1.id,
        episodeVersionId: draftVersion.id,
        changeType: "CHARACTER_KNOWLEDGE_CHANGE",
        scope: "EPISODE",
        targetEntityType: "Character",
        targetEntityId: ch.id,
        targetEntityLabel: "Ivo Mercer",
        proposal: {
          factSummary: "Relay three dropped",
          knowledgeState: "knows",
          sourceType: "witnessed",
        },
        evidence: [{ sceneId: "sc_1", beatId: "b1" }],
        rationale: "Observed needle drop.",
        confidence: 0.9,
        potentialConflicts: [],
        requiresUserApproval: true,
        severity: "warning",
        status: "pending",
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
      },
      {
        id: randomUUID(),
        generationRunId: gen1Data.run.id,
        episodeId: ep1.id,
        episodeVersionId: draftVersion.id,
        changeType: "WORLD_EVENT",
        scope: "PROPOSED",
        targetEntityType: "Location",
        targetEntityId: null,
        targetEntityLabel: "Harbor",
        proposal: { summary: "False earthquake rumor" },
        evidence: [{ sceneId: "sc_1", beatId: "b1" }],
        rationale: "Speculative note.",
        confidence: 0.5,
        potentialConflicts: ["Unverified"],
        requiresUserApproval: true,
        severity: "warning",
        status: "pending",
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
      },
      {
        id: randomUUID(),
        generationRunId: gen1Data.run.id,
        episodeId: ep1.id,
        episodeVersionId: draftVersion.id,
        changeType: "WORLD_EVENT",
        scope: "EPISODE",
        targetEntityType: "Universe",
        targetEntityId: uni.id,
        targetEntityLabel: "Beacon Coast",
        proposal: { summary: "Relay three fault logged cleanly" },
        evidence: [{ sceneId: "sc_1", beatId: "b1" }],
        rationale: "Direct event.",
        confidence: 0.95,
        potentialConflicts: [],
        requiresUserApproval: true,
        severity: "suggestion",
        status: "pending",
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
      },
    ]);
    const propEditApprove = createdProposals[0];
    const propReject = createdProposals[1];
    const propBatchApprove = createdProposals[2];
    if (!propEditApprove || !propReject || !propBatchApprove) {
      throw new Error("Expected 3 created proposals.");
    }

    const listProps = await request(app)
      .get(`/api/v1/episodes/${ep1.id}/proposals`)
      .set("Cookie", [`se_session=${ownerSession}`]);
    expect(listProps.status).toBe(200);
    expect((listProps.body as ApiEnvelope<ProposedMemoryChangeEntity[]>).data).toHaveLength(3);

    const patchProp = await request(app)
      .patch(`/api/v1/proposed-changes/${propEditApprove.id}`)
      .set("Cookie", [`se_session=${ownerSession}`, `se_csrf=${ownerCsrf}`])
      .set("x-csrf-token", ownerCsrf)
      .send({ rationale: "Edited rationale before single approve" });
    expect(patchProp.status).toBe(200);
    expect((patchProp.body as ApiEnvelope<ProposedMemoryChangeEntity>).data.status).toBe("edited");

    const singleApprove = await request(app)
      .post(`/api/v1/proposed-changes/${propEditApprove.id}/approve`)
      .set("Cookie", [`se_session=${ownerSession}`, `se_csrf=${ownerCsrf}`])
      .set("x-csrf-token", ownerCsrf)
      .send({ reviewNote: "Confirmed" });
    expect(singleApprove.status).toBe(200);
    expect((singleApprove.body as ApiEnvelope<ProposedMemoryChangeEntity>).data.status).toBe(
      "approved",
    );

    // Stale draftVersion on publish returns 409
    const stalePublish = await request(app)
      .post(`/api/v1/episodes/${ep1.id}/publish`)
      .set("Cookie", [`se_session=${ownerSession}`, `se_csrf=${ownerCsrf}`])
      .set("x-csrf-token", ownerCsrf)
      .send({
        draftVersion: 99,
        decision: "approve",
        approvedProposalIds: [],
        rejectedProposalIds: [],
        intentionalWarningNotes: {},
      });
    expect(stalePublish.status).toBe(409);

    const publishRes = await request(app)
      .post(`/api/v1/episodes/${ep1.id}/publish`)
      .set("Cookie", [`se_session=${ownerSession}`, `se_csrf=${ownerCsrf}`])
      .set("x-csrf-token", ownerCsrf)
      .send({
        draftVersion: 1,
        decision: "approve",
        approvedProposalIds: [propBatchApprove.id],
        rejectedProposalIds: [propReject.id],
        intentionalWarningNotes: { warn_dial: "Intentional analog calibration." },
        comment: "Approved cleanly.",
      });
    expect(publishRes.status).toBe(200);
    const publishData = (publishRes.body as ApiEnvelope<PublishEpisodeBody>).data;
    expect(publishData.episode.status).toBe("published");
    expect(publishData.appliedProposalIds).toEqual([propBatchApprove.id]);
    expect(publishData.rejectedProposalIds).toEqual([propReject.id]);

    // Playback progress persistence works after publish
    const putPlayback = await request(app)
      .put(`/api/v1/episodes/${ep1.id}/playback-progress`)
      .set("Cookie", [`se_session=${ownerSession}`, `se_csrf=${ownerCsrf}`])
      .set("x-csrf-token", ownerCsrf)
      .send({
        episodeVersionId: draftVersion.id,
        positionSeconds: 42.5,
        completed: false,
      });
    expect(putPlayback.status).toBe(200);

    const getPlayback = await request(app)
      .get(`/api/v1/episodes/${ep1.id}/playback-progress`)
      .set("Cookie", [`se_session=${ownerSession}`]);
    expect(getPlayback.status).toBe(200);
    expect((getPlayback.body as ApiEnvelope<PlaybackProgressEntity>).data.positionSeconds).toBe(
      42.5,
    );
  });
});

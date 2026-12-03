import { randomUUID } from "node:crypto";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import {
  EpisodeService,
  ReviewApprovalService,
  StoryArcService,
  UniverseService,
} from "@story-engine/domain";
import {
  buildGenerationJobId,
  createLogger,
  hashPassword,
  QUEUE_NAMES,
} from "@story-engine/shared";
import { AutoEpisodeScheduler } from "../src/processors/auto-episode-scheduler.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";
const REDIS_URL = process.env["REDIS_URL"] ?? "redis://127.0.0.1:6379";

describe("Automatic next-episode scheduler, idempotency, dependency gates, and pause controls", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true });
  const episodeQueue = new Queue(QUEUE_NAMES.EPISODE, { connection: redis });

  const universeService = new UniverseService(repos, uow);
  const storyArcService = new StoryArcService(repos, uow);
  const episodeService = new EpisodeService(repos, uow);
  const reviewApprovalService = new ReviewApprovalService(repos, uow);
  const logger = createLogger({ service: "auto-ep-test", level: "silent" });

  let userId = "";
  let universeId = "";
  let charId = "";
  let arcId = "";
  let rm1Id = "";
  let rm2Id = "";
  let rm3Id = "";

  beforeAll(async () => {
    await prisma.$connect();

    const user = await repos.users.create({
      email: `auto-ep-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: "Auto Episode Tester",
    });
    userId = user.id;

    const draftUni = await universeService.createDraftUniverse(userId, {
      name: "Harbor Relay Reach",
      description: "Signal stations",
      premise: "Optical bells coordinate shipping.",
      genre: "Drama",
      subgenres: [],
      tone: "Steady",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    });
    const ch = await universeService.createCharacter(userId, draftUni.id, {
      name: "Tamsin Cole",
      aliases: [],
      role: "Relay Keeper",
      profile: {
        personalityTraits: ["Precise"],
        motivations: ["Duty"],
        goals: [],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Calm alto" },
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
    const uni = await universeService.approveUniverse(userId, draftUni.id, draftUni.currentVersion);
    universeId = uni.id;
    charId = ch.id;

    const arc = await storyArcService.createStoryArc(userId, universeId, {
      name: "Winter Relay Chain",
      synopsis: "Three sequential lighthouse repairs.",
      autoGenerationConfig: {
        enabled: false,
        approvalPolicy: "review_required",
        defaultFormat: "audio_drama",
        defaultDurationMinutes: 3,
        maxPendingDrafts: 1,
      },
      plan: {
        schemaVersion: 1,
        name: "Winter Relay Chain",
        synopsis: "Three sequential lighthouse repairs.",
        centralConflict: "Ice storm severs beacons",
        theme: "Perseverance",
        tone: "Urgent",
        stakes: "Supply fleet stranded",
        mainDramaticQuestion: "Can crews relight all three towers?",
        primaryAntagonists: ["Ice Storm"],
        secondaryAntagonists: [],
        beginningState: "Darkness",
        middleState: "Relay lit",
        endState: "Fleet safe",
        phases: [
          {
            id: "ph1",
            name: "Storm",
            sequence: 1,
            description: "First repair",
            objectives: ["Light beacon 1"],
          },
        ],
        characterJourneys: [],
        milestones: [
          {
            id: "m1",
            title: "Tower 1 Lit",
            description: "First lens active",
            sequence: 1,
            requiredConditions: [],
            outcomes: ["Path visible"],
          },
        ],
        majorRevelations: [],
        unresolvedPlotThreads: [],
        roadmap: [
          {
            id: "ep_1",
            sequence: 1,
            title: "Beacon One",
            premise: "Light first storm beacon.",
            objective: "Restore lantern",
            requiredSetup: [],
            expectedPayoff: "Sector lit",
            dependencies: [],
            focusCharacterIds: [charId],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Resolve",
            endingType: "reveal",
            estimatedDurationMinutes: 3,
            status: "planned",
          },
          {
            id: "ep_2",
            sequence: 2,
            title: "Beacon Two",
            premise: "Traverse reef channel to second beacon.",
            objective: "Align lens",
            requiredSetup: ["Sector lit"],
            expectedPayoff: "Channel open",
            dependencies: ["ep_1"],
            focusCharacterIds: [charId],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Endurance",
            endingType: "cliffhanger",
            estimatedDurationMinutes: 3,
            status: "planned",
          },
          {
            id: "ep_3",
            sequence: 3,
            title: "Final Signal",
            premise: "Ring master foghorn to guide fleet.",
            objective: "Complete relay",
            requiredSetup: ["Channel open"],
            expectedPayoff: "Fleet docks safely",
            dependencies: ["ep_2"],
            focusCharacterIds: [charId],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Leadership",
            endingType: "closure",
            estimatedDurationMinutes: 4,
            status: "planned",
          },
        ],
      },
    });
    const approvedArc = await storyArcService.approveStoryArc(userId, arc.id, arc.currentVersion);
    arcId = approvedArc.id;
    const roadmap = await repos.storyArcs.listRoadmapItems(arcId);
    rm1Id = roadmap[0]?.id ?? "";
    rm2Id = roadmap[1]?.id ?? "";
    rm3Id = roadmap[2]?.id ?? "";
  });

  afterAll(async () => {
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await episodeQueue.close();
    await redis.quit();
    await prisma.$disconnect();
  });

  it("respects disabled config, schedules Ep 2 cleanly on publish, deduplicates duplicate outbox events, and enforces maxPendingDrafts + dependencies", async () => {
    const scheduler = new AutoEpisodeScheduler({
      repos,
      uow,
      episodeQueue,
      logger,
    });

    // Publish Ep 1 first
    const ep1 = await episodeService.createEpisode(userId, universeId, {
      storyArcId: arcId,
      roadmapItemId: rm1Id,
      type: "arc_dependent",
      title: "Beacon One",
      synopsis: "Light storm beacon.",
      durationMinutes: 3,
      format: "audio_drama",
    });
    await repos.episodes.createVersion({
      episodeId: ep1.id,
      version: 1,
      structuredContent: {
        schemaVersion: 1,
        episodeTitle: "Beacon One",
        synopsis: "Light storm beacon.",
        format: "audio_drama",
        scenes: [
          {
            id: "sc_1",
            sequence: 1,
            heading: "EXT. TOWER ONE — NIGHT",
            locationId: null,
            environment: "Storm",
            time: "Night",
            mood: "Urgent",
            visualDescription: "Lantern catches.",
            continuityNotes: [],
            charactersPresent: [charId],
            soundDesign: [],
            transition: "Cut",
            beats: [
              {
                id: "b1",
                type: "dialogue",
                speakerCharacterId: charId,
                text: "First beacon lit cleanly.",
              },
            ],
          },
        ],
      },
      renderedContent: "TAMSIN COLE: First beacon lit cleanly.",
      wordCount: 5,
      narrationWordCount: 4,
      generationRunId: null,
      qualityEvaluation: null,
      continuityReport: null,
      isPublished: false,
      createdBy: userId,
      changeSummary: "Draft 1",
    });
    await repos.episodes.update(ep1.id, { status: "review", currentDraftVersion: 1 });
    await reviewApprovalService.publishEpisodeWithReview({
      userId,
      episodeId: ep1.id,
      input: {
        draftVersion: 1,
        decision: "approve",
        approvedProposalIds: [],
        rejectedProposalIds: [],
        intentionalWarningNotes: {},
      },
    });

    // 1. Disabled config prevents scheduling
    await scheduler.handle({
      outboxEventId: randomUUID(),
      universeId,
      storyArcId: arcId,
      publishedEpisodeId: ep1.id,
    });
    const epsAfterDisabled = await repos.episodes.listByUniverse(universeId, {
      limit: 20,
      storyArcId: arcId,
    });
    expect(epsAfterDisabled.items).toHaveLength(1);

    // 2. Enable auto-generation config
    const arcBeforeEnable = await repos.storyArcs.findById(arcId);
    await storyArcService.updateStoryArc(userId, arcId, {
      autoGenerationConfig: {
        enabled: true,
        approvalPolicy: "review_required",
        defaultFormat: "audio_drama",
        defaultDurationMinutes: 3,
        maxPendingDrafts: 1,
      },
      expectedVersion: arcBeforeEnable?.currentVersion,
    });

    // Trigger auto check -> schedules Ep 2!
    await scheduler.handle({
      outboxEventId: randomUUID(),
      universeId,
      storyArcId: arcId,
      publishedEpisodeId: ep1.id,
    });

    const epsAfterEnable = await repos.episodes.listByUniverse(universeId, {
      limit: 20,
      storyArcId: arcId,
    });
    expect(epsAfterEnable.items).toHaveLength(2);
    const ep2 = epsAfterEnable.items.find((e) => e.roadmapItemId === rm2Id);
    expect(ep2).toBeDefined();
    expect(ep2?.status).toBe("draft");
    expect(ep2?.publishedVersionId).toBeNull(); // Never auto-applied without human review

    const autoRun = await repos.generationRuns.findByIdempotencyKey(`auto:${arcId}:${rm2Id}`);
    expect(autoRun).not.toBeNull();
    expect(autoRun?.status).toBe("queued");

    const queuedJob = await episodeQueue.getJob(buildGenerationJobId(autoRun?.id ?? "", "start"));
    expect(queuedJob).toBeTruthy();

    const audit = await prisma.auditLog.findFirst({
      where: { entityId: ep2?.id ?? "", action: "AUTO_EPISODE_QUEUED" },
    });
    expect(audit).not.toBeNull();

    // 3. Duplicate outbox event AND maxPendingDrafts + unmet Ep3 dep block additional creation
    await scheduler.handle({
      outboxEventId: randomUUID(),
      universeId,
      storyArcId: arcId,
      publishedEpisodeId: ep1.id,
    });
    const epsAfterDuplicate = await repos.episodes.listByUniverse(universeId, {
      limit: 20,
      storyArcId: arcId,
    });
    expect(epsAfterDuplicate.items).toHaveLength(2);
    expect(epsAfterDuplicate.items.some((e) => e.roadmapItemId === rm3Id)).toBe(false);
  });
});

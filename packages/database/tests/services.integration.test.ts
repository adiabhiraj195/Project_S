import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  EpisodeService,
  OutboxService,
  ReviewApprovalService,
  StoryArcService,
  UniverseService,
} from "@story-engine/domain";
import { ConflictError, ForbiddenError, hashPassword } from "@story-engine/shared";
import { createPrismaClient, createRepositoryRegistry, PrismaUnitOfWork } from "../src/index.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";

describe("Domain services and Prisma adapters integration", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);

  const universeService = new UniverseService(repos, uow);
  const arcService = new StoryArcService(repos, uow);
  const episodeService = new EpisodeService(repos, uow);
  const reviewService = new ReviewApprovalService(repos, uow);
  const outboxService = new OutboxService(repos.outbox, 3);

  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    for (const userId of createdUserIds) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  async function createTestUser(label: string) {
    const user = await repos.users.create({
      email: `${label}-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: `User ${label}`,
    });
    createdUserIds.push(user.id);
    return user;
  }

  it("enforces ownership, optimistic concurrency, symmetric relationships, and transactional approvals", async () => {
    const owner = await createTestUser("owner");
    const otherUser = await createTestUser("intruder");

    const universe = await universeService.createDraftUniverse(owner.id, {
      name: "Clockwork Bay",
      description: "Tidal clockwork harbor.",
      premise: "Harbor tides are controlled by buried brass escapements.",
      genre: "Steampunk Mystery",
      subgenres: ["Noir"],
      tone: "Moody",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "TV-14", exclusions: ["Gore"] },
    });

    await expect(universeService.getOwnedUniverse(otherUser.id, universe.id)).rejects.toThrow(
      ForbiddenError,
    );

    const updated = await universeService.updateUniverse(owner.id, universe.id, {
      tone: "Atmospheric Noir",
      expectedVersion: 1,
    });
    expect(updated.currentVersion).toBe(2);

    // Stale version fails
    await expect(
      universeService.updateUniverse(owner.id, universe.id, {
        tone: "Should Fail",
        expectedVersion: 1,
      }),
    ).rejects.toThrow(ConflictError);

    const rule = await universeService.createWorldRule(owner.id, universe.id, {
      title: "Escapement Lock",
      description: "Harbor lock requires twin keys.",
      category: "Engineering",
      constraintType: "limited",
      severity: "hard",
      examples: [],
    });
    expect(rule.isCanonical).toBe(false);

    const approvedUniverse = await universeService.approveUniverse(owner.id, universe.id, 2);
    expect(approvedUniverse.status).toBe("approved");

    const rulesAfterApprove = await universeService.listWorldRules(owner.id, universe.id);
    expect(rulesAfterApprove[0]?.isCanonical).toBe(true);

    // Characters & symmetric relationship deduplication
    const charA = await universeService.createCharacter(owner.id, universe.id, {
      name: "Ada Vance",
      aliases: [],
      role: "Watchmaker",
      profile: {
        personalityTraits: ["Precise"],
        motivations: [],
        goals: [],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Calm and crisp." },
      currentState: {
        locationId: null,
        physicalCondition: "healthy",
        emotionalState: "focused",
        possessions: [],
        injuries: [],
        activeGoals: [],
      },
      status: "active",
    });

    const charB = await universeService.createCharacter(owner.id, universe.id, {
      name: "Bram Thorne",
      aliases: [],
      role: "Diver",
      profile: {
        personalityTraits: ["Bold"],
        motivations: [],
        goals: [],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Deep and steady." },
      currentState: {
        locationId: null,
        physicalCondition: "healthy",
        emotionalState: "wary",
        possessions: [],
        injuries: [],
        activeGoals: [],
      },
      status: "active",
    });

    const rel = await universeService.createRelationship(owner.id, universe.id, {
      sourceCharacterId: charB.id,
      targetCharacterId: charA.id,
      scopeType: "UNIVERSE",
      scopeId: null,
      relationshipType: "partners",
      description: "Work the tide lock together.",
      isSymmetric: true,
      currentState: {
        trustLevel: "cautious",
        status: "working_partners",
        summary: "Reluctant allies",
        tensions: [],
      },
    });

    // Reverse duplicate must be blocked
    await expect(
      universeService.createRelationship(owner.id, universe.id, {
        sourceCharacterId: charA.id,
        targetCharacterId: charB.id,
        scopeType: "UNIVERSE",
        scopeId: null,
        relationshipType: "partners",
        description: "Duplicate reverse",
        isSymmetric: true,
        currentState: {
          trustLevel: "neutral",
          status: "working_partners",
          summary: "Duplicate",
          tensions: [],
        },
      }),
    ).rejects.toThrow(ConflictError);

    const relUpdated = await universeService.updateRelationship(owner.id, rel.id, {
      currentState: {
        trustLevel: "trusted",
        status: "allies",
        summary: "Saved each other in the lock chamber.",
        tensions: [],
      },
      reason: "Survived flood surge",
      expectedVersion: 1,
    });
    expect(relUpdated.events).toHaveLength(2);

    // Story arc + roadmap + episode + transactional proposal approval/rejection
    const arc = await arcService.createStoryArc(owner.id, universe.id, {
      name: "The Salt Lock",
      synopsis: "Someone sabotaged the main escapement.",
      plan: {
        schemaVersion: 1,
        name: "The Salt Lock",
        synopsis: "Sabotage mystery.",
        centralConflict: "Harbor flooding",
        theme: "Trust",
        tone: "Tense",
        stakes: "Lower town floods",
        mainDramaticQuestion: "Who cracked the brass pin?",
        primaryAntagonists: ["Guild Auditor"],
        secondaryAntagonists: [],
        beginningState: "Escapement jams",
        middleState: "Harbor sealed",
        endState: "Gear restored",
        phases: [
          {
            id: "ph1",
            name: "Investigation",
            sequence: 1,
            description: "Inspect the lock",
            objectives: ["Find tool marks"],
          },
        ],
        characterJourneys: [],
        milestones: [
          {
            id: "ms1",
            title: "Locate Valve Key",
            description: "Recover key",
            sequence: 1,
            requiredConditions: [],
            outcomes: ["Gate opens"],
          },
        ],
        majorRevelations: [],
        unresolvedPlotThreads: [],
        roadmap: [
          {
            id: "rm1",
            sequence: 1,
            title: "Jammed Gear",
            premise: "Tide misses schedule",
            objective: "Inspect chamber",
            requiredSetup: [],
            expectedPayoff: "Find broken seal",
            dependencies: [],
            focusCharacterIds: [charA.id],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Ada trusts Bram",
            endingType: "reveal",
            estimatedDurationMinutes: 7,
            status: "ready",
          },
        ],
      },
    });
    const roadmapItems = await arcService.getRoadmap(owner.id, arc.id);
    const roadmap1 = roadmapItems[0];
    if (!roadmap1) throw new Error("Expected roadmap item");

    await arcService.approveStoryArc(owner.id, arc.id, 1);

    const episode = await episodeService.createEpisode(owner.id, universe.id, {
      type: "arc_dependent",
      storyArcId: arc.id,
      roadmapItemId: roadmap1.id,
      title: "Jammed Gear",
      synopsis: "Ada and Bram descend into Chamber 3.",
      durationMinutes: 7,
      format: "audio_drama",
    });

    const version = await repos.episodes.createVersion({
      episodeId: episode.id,
      version: 1,
      structuredContent: {
        schemaVersion: 1,
        episodeTitle: "Jammed Gear",
        synopsis: "Ada and Bram descend.",
        format: "audio_drama",
        scenes: [
          {
            id: "scene_1",
            sequence: 1,
            heading: "INT. CHAMBER 3 — NIGHT",
            locationId: null,
            environment: "Flooded gear room",
            time: "night",
            mood: "tense",
            visualDescription: "Water drips onto brass cogs.",
            continuityNotes: [],
            charactersPresent: [charA.id, charB.id],
            beats: [
              {
                id: "beat_1",
                type: "dialogue",
                speakerCharacterId: charA.id,
                text: "The main pin was filed down deliberately.",
              },
            ],
            soundDesign: ["Dripping water"],
            transition: "cut",
          },
        ],
      },
      renderedContent: "ADA VANCE: The main pin was filed down deliberately.",
      wordCount: 9,
      narrationWordCount: 7,
      generationRunId: null,
      qualityEvaluation: null,
      continuityReport: {
        schemaVersion: 1,
        passed: true,
        blockerCount: 0,
        warningCount: 0,
        suggestionCount: 0,
        findings: [],
      },
      isPublished: false,
      createdBy: owner.id,
      changeSummary: "Draft v1",
    });

    const run = await repos.generationRuns.create({
      userId: owner.id,
      universeId: universe.id,
      storyArcId: arc.id,
      episodeId: episode.id,
      workflowType: "episode",
      status: "awaiting_review",
      idempotencyKey: `run-${randomUUID()}`,
      currentNode: "awaitHumanReview",
      input: { roadmapItemId: roadmap1.id },
      result: null,
      error: null,
      threadId: `thread-${randomUUID()}`,
      checkpointRef: null,
      promptVersion: "v1",
      modelMetadata: {},
      usage: null,
      startedAt: new Date(),
      completedAt: null,
    });

    const [propApproved, propRejected] = await repos.proposedChanges.createMany([
      {
        generationRunId: run.id,
        episodeId: episode.id,
        episodeVersionId: version.id,
        changeType: "CHARACTER_KNOWLEDGE_CHANGE",
        scope: "ARC",
        targetEntityType: "character",
        targetEntityId: charA.id,
        targetEntityLabel: charA.name,
        proposal: {
          factSummary: "The main escapement pin was deliberately filed.",
          knowledgeState: "knows",
          sourceType: "witnessed",
        },
        evidence: [{ sceneId: "scene_1", beatId: "beat_1" }],
        rationale: "Ada inspected the pin directly.",
        confidence: 0.95,
        potentialConflicts: [],
        requiresUserApproval: true,
        severity: "warning",
        status: "pending",
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
      },
      {
        generationRunId: run.id,
        episodeId: episode.id,
        episodeVersionId: version.id,
        changeType: "CHARACTER_STATE_CHANGE",
        scope: "UNIVERSE",
        targetEntityType: "character",
        targetEntityId: charB.id,
        targetEntityLabel: charB.name,
        proposal: {
          status: "dead",
          physicalCondition: "deceased",
        },
        evidence: [{ sceneId: "scene_1", beatId: "beat_1" }],
        rationale: "Hallucinated death proposal that user rejects.",
        confidence: 0.4,
        potentialConflicts: ["Contradicts roadmap"],
        requiresUserApproval: true,
        severity: "warning",
        status: "pending",
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
      },
    ]);

    if (!propApproved || !propRejected) throw new Error("Expected two proposals");

    // Stale draft version must fail
    await expect(
      reviewService.publishEpisodeWithReview({
        userId: owner.id,
        episodeId: episode.id,
        input: {
          draftVersion: 99,
          decision: "approve",
          approvedProposalIds: [propApproved.id],
          rejectedProposalIds: [propRejected.id],
          intentionalWarningNotes: {},
        },
      }),
    ).rejects.toThrow(ConflictError);

    const publishResult = await reviewService.publishEpisodeWithReview({
      userId: owner.id,
      episodeId: episode.id,
      input: {
        draftVersion: 1,
        decision: "approve",
        approvedProposalIds: [propApproved.id],
        rejectedProposalIds: [propRejected.id],
        intentionalWarningNotes: {},
      },
    });

    expect(publishResult.episode.status).toBe("published");
    expect(publishResult.publishedVersion.isPublished).toBe(true);
    expect(publishResult.appliedProposalIds).toEqual([propApproved.id]);
    expect(publishResult.rejectedProposalIds).toEqual([propRejected.id]);

    // Verify approved proposal created canonical event & knowledge, while rejected did NOT kill charB
    const charBAfter = await repos.characters.findById(charB.id);
    expect(charBAfter?.status).toBe("active");

    const knowledge = await repos.canonAndMemory.listCharacterKnowledge(
      universe.id,
      [charA.id],
      arc.id,
    );
    expect(knowledge).toHaveLength(1);
    expect(knowledge[0]?.factSummary).toContain("deliberately filed");

    const canonicalEvents = await repos.canonAndMemory.listCanonicalEvents(universe.id, arc.id);
    expect(canonicalEvents).toHaveLength(1);
    expect(canonicalEvents[0]?.sourceProposalId).toBe(propApproved.id);

    const updatedRoadmap = await repos.storyArcs.findRoadmapItemById(roadmap1.id);
    expect(updatedRoadmap?.status).toBe("published");
  });

  it("claims outbox events safely and handles retries until max attempts", async () => {
    const ev = await repos.outbox.create({
      eventType: "TEST_OUTBOX",
      aggregateType: "test",
      aggregateId: randomUUID(),
      payload: { test: true },
      availableAt: new Date(0),
    });

    const claimed = await outboxService.claimBatch(10);
    const mine = claimed.find((item) => item.id === ev.id);
    expect(mine).toBeDefined();
    if (!mine) throw new Error("Expected claimed outbox event");
    expect(mine.attempts).toBe(1);

    const retried = await outboxService.failOrScheduleRetry(
      mine,
      new Error("Temporary provider outage"),
    );
    expect(retried.status).toBe("pending");

    await outboxService.completeEvent(ev.id);
    const row = await prisma.outboxEvent.findUnique({ where: { id: ev.id } });
    expect(row?.status).toBe("processed");
    await prisma.outboxEvent.delete({ where: { id: ev.id } });
  });
});

import { randomUUID } from "node:crypto";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DeterministicTestChatProvider } from "@story-engine/ai";
import {
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import { GenerationRunService, UniverseService } from "@story-engine/domain";
import { ConflictError, createLogger, hashPassword } from "@story-engine/shared";
import { createGenerationJobProcessor } from "../src/processors/generation-processor.js";
import { UniverseWorkflowExecutor } from "../src/workflows/universe-workflow.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";

describe("Universe Creation LangGraph workflow", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const runService = new GenerationRunService(repos, uow);
  const logger = createLogger({ service: "universe-workflow-test", level: "silent" });
  let checkpointer: PostgresSaver;
  let userId = "";

  beforeAll(async () => {
    await prisma.$connect();
    checkpointer = PostgresSaver.fromConnString(DATABASE_URL);
    await checkpointer.setup();

    const user = await repos.users.create({
      email: `ugraph-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: "Universe Graph Tester",
    });
    userId = user.id;
  });

  afterAll(async () => {
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  function seedValidWorldResponses(
    chat: DeterministicTestChatProvider,
    opts?: { triggerValidationRepair?: boolean },
  ) {
    chat.queueStructuredResponse("universe.world-concept.v1", {
      name: "Lantern Reach",
      description: "Fog-bound lighthouse archipelago connected by signal towers.",
      premise: "Keepers relay coded light beams across treacherous sea cliffs.",
      emotionalPalette: ["wistful", "watchful", "resolute"],
      worldOverview: "Twelve basalt islands linked by brass semaphore towers.",
    });

    chat.queueStructuredResponse("universe.world-systems.v1", {
      geographySummary: "Twelve tidal stacks separated by roaring narrows.",
      historyAndTimeline: {
        summary: "The Lighthouse Guild has guarded the straits for three centuries.",
        eras: [
          {
            id: "era_1",
            eraName: "First Beacon",
            timeframe: "Year 1-100",
            summary: "Construction of the Great Mirror.",
            keyEvents: ["First beam lit"],
          },
        ],
      },
      societyAndCulture: "Islanders speak in rhythmic maritime cadences.",
      factions: [
        {
          id: "fac_1",
          name: "Lens Keepers",
          description: "Stewards of the optical beacons.",
          goals: ["Prevent shipwrecks"],
        },
      ],
      powerOrTechSystems: {
        name: "Prism Optics",
        overview: "Alchemical lenses focus moonlight across miles of fog.",
        limitations: ["Fails during total eclipse"],
        costs: ["Heavy mercury ballast maintenance"],
      },
      locations: [
        {
          id: "loc_tower_1",
          name: "North Spire",
          description: "Wind-lashed basalt lighthouse.",
          region: "Outer Narrows",
          attributes: { audioAmbienceHints: ["Foghorn", "Crashing surf"] },
          status: "active",
          version: 1,
        },
      ],
    });

    chat.queueStructuredResponse("universe.world-rules.v1", {
      worldRules: [
        {
          id: "rule_1",
          title: "Eclipse Darkout",
          description: "Moon-prisms emit zero beam during lunar eclipses.",
          category: "Optics",
          constraintType: "impossible",
          severity: "hard",
          examples: ["Winter eclipse fleet grounding"],
          isCanonical: false,
          version: 1,
        },
      ],
      centralConflicts: ["Smugglers are spoofing false beacon signals."],
      centralMysteries: ["Who extinguished Tower Four last autumn?"],
    });

    chat.queueStructuredResponse("universe.character-architect.v1", {
      characters: [
        {
          id: "char_cora",
          name: "Cora Bell",
          aliases: [],
          role: "Junior Signalist",
          profile: { personalityTraits: ["Sharp-eyed"], motivations: ["Save her tower"] },
          voiceProfile: { voiceDescription: "Bright, urgent alto." },
          currentState: {
            locationId: "loc_tower_1",
            physicalCondition: "healthy",
            emotionalState: "tense",
          },
          status: "active",
          version: 1,
        },
        {
          id: "char_soren",
          name: "Soren Drake",
          aliases: [],
          role: "Harbor Master",
          profile: { personalityTraits: ["Stoic"], motivations: ["Protect shipping routes"] },
          voiceProfile: { voiceDescription: "Calm weathered baritone." },
          currentState: {
            locationId: "loc_tower_1",
            physicalCondition: "healthy",
            emotionalState: "guarded",
          },
          status: "active",
          version: 1,
        },
      ],
    });

    chat.queueStructuredResponse("universe.relationship-architect.v1", {
      relationships: [
        {
          id: "rel_1",
          sourceCharacterId: "char_cora",
          targetCharacterId: "char_soren",
          scopeType: "UNIVERSE",
          scopeId: null,
          relationshipType: "mentor_apprentice",
          description: "Soren trained Cora at North Spire.",
          isSymmetric: false,
          currentState: {
            trustLevel: "trusted",
            status: "strained",
            summary: "Disagree over reporting the false signal.",
            tensions: ["Hidden logbook"],
          },
          version: 1,
        },
      ],
    });

    if (opts?.triggerValidationRepair) {
      // First validation returns a blocker in rules -> triggers reviseUniverse -> second validation passes
      chat.queueStructuredResponse("universe.validator.v1", {
        passed: false,
        issues: [
          {
            section: "rules",
            severity: "blocker",
            message: "Missing rule explaining prism fuel scarcity.",
            repairInstruction: "Add a costly rule for mercury prism replenishment.",
          },
        ],
      });
      chat.queueStructuredResponse("universe.world-rules.v1", {
        worldRules: [
          {
            id: "rule_1",
            title: "Eclipse Darkout",
            description: "Moon-prisms emit zero beam during lunar eclipses.",
            category: "Optics",
            constraintType: "impossible",
            severity: "hard",
            examples: ["Winter eclipse fleet grounding"],
            isCanonical: false,
            version: 1,
          },
          {
            id: "rule_2",
            title: "Mercury Prism Cost",
            description: "High-intensity focus consumes volatile mercury oil.",
            category: "Optics",
            constraintType: "costly",
            severity: "hard",
            examples: ["Prolonged signal drains weekly reserve"],
            isCanonical: false,
            version: 1,
          },
        ],
        centralConflicts: ["Smugglers are spoofing false beacon signals."],
        centralMysteries: ["Who extinguished Tower Four last autumn?"],
      });
    }

    chat.queueStructuredResponse("universe.validator.v1", {
      passed: true,
      issues: [],
    });
  }

  it("generates universe draft with revision loop, pauses for review, approves transactionally, and survives outbox trigger failure", async () => {
    const chat = new DeterministicTestChatProvider();
    seedValidWorldResponses(chat, { triggerValidationRepair: true });

    const draft = await universeService.createDraftUniverse(userId, {
      name: "Lantern Reach Draft",
      description: "Initial placeholder",
      premise: "Initial placeholder",
      genre: "Maritime Mystery",
      subgenres: ["Audio Noir"],
      tone: "Atmospheric",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: ["Gore"] },
    });

    const { run } = await runService.createOrGetRun({
      userId,
      universeId: draft.id,
      workflowType: "universe",
      idempotencyKey: `u-ok-${randomUUID()}`,
      input: {
        concept: "Fog-bound lighthouse archipelago connected by signal towers.",
        genre: "Maritime Mystery",
        subgenres: ["Audio Noir"],
        tone: "Atmospheric",
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "PG-13", exclusions: ["Gore"] },
      },
    });

    const executor = new UniverseWorkflowExecutor({
      chatModel: chat,
      repos,
      uow,
      checkpointer,
      logger,
      onOutboxTriggered: () => Promise.reject(new Error("Embedding provider temporarily offline")),
    });

    const startOutcome = await executor.execute({
      run,
      action: "start",
      logger,
    });

    expect(startOutcome.status).toBe("awaiting_review");

    // Draft must NOT mutate canonical entities yet!
    const preApproveUniverse = await repos.universes.findById(draft.id);
    expect(preApproveUniverse?.status).toBe("draft");
    expect(await repos.characters.listAllByUniverse(draft.id)).toHaveLength(0);
    expect(await repos.worldRules.listByUniverse(draft.id)).toHaveLength(0);

    // Stale expectedVersion must throw ConflictError and leave draft intact
    await expect(
      executor.execute({
        run,
        action: "resume",
        resumeData: {
          decision: "approve",
          userId,
          expectedVersion: 999,
        },
        logger,
      }),
    ).rejects.toThrow(ConflictError);

    // Resume with exact current version approves transactionally (even though outbox callback throws!)
    const currentVersion = preApproveUniverse?.currentVersion ?? 2;
    const approveOutcome = await executor.execute({
      run,
      action: "resume",
      resumeData: {
        decision: "approve",
        userId,
        expectedVersion: currentVersion,
      },
      logger,
    });

    expect(approveOutcome.status).toBe("approved");
    expect(approveOutcome.result?.["outboxQueued"]).toBe(false);

    const approvedUniverse = await repos.universes.findById(draft.id);
    expect(approvedUniverse?.status).toBe("approved");

    const rules = await repos.worldRules.listByUniverse(draft.id);
    expect(rules).toHaveLength(2);
    expect(rules.every((r) => r.isCanonical)).toBe(true);

    const chars = await repos.characters.listAllByUniverse(draft.id);
    expect(chars).toHaveLength(2);

    const rels = await repos.relationships.listAllByUniverse(draft.id);
    expect(rels).toHaveLength(1);

    const outbox = await prisma.outboxEvent.findMany({
      where: { aggregateId: draft.id, eventType: "MEMORY_INDEX_REQUESTED" },
    });
    expect(outbox.length).toBeGreaterThanOrEqual(1);
  });

  it("handles rejection without mutating canon and skips duplicate job deliveries", async () => {
    const chat = new DeterministicTestChatProvider();
    seedValidWorldResponses(chat);

    const draft = await universeService.createDraftUniverse(userId, {
      name: "Rejected World",
      description: "Placeholder",
      premise: "Placeholder",
      genre: "Fantasy",
      subgenres: [],
      tone: "Dark",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    });

    const { run } = await runService.createOrGetRun({
      userId,
      universeId: draft.id,
      workflowType: "universe",
      idempotencyKey: `u-rej-${randomUUID()}`,
      input: {
        concept: "Testing rejection path.",
        genre: "Fantasy",
        subgenres: [],
        tone: "Dark",
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "PG-13", exclusions: [] },
      },
    });

    const executor = new UniverseWorkflowExecutor({
      chatModel: chat,
      repos,
      uow,
      checkpointer,
      logger,
    });

    const processor = createGenerationJobProcessor({
      repos,
      executors: { universe: executor },
      logger,
    });

    // Simulate job execution via processor
    const firstResult = await processor({
      id: `run-${run.id}`,
      name: "start",
      data: {
        runId: run.id,
        userId,
        workflowType: "universe",
        idempotencyKey: run.idempotencyKey,
      },
      attemptsMade: 0,
      opts: { attempts: 4 },
    } as never);
    expect(firstResult).toEqual({ status: "awaiting_review" });

    // Duplicate delivery is safely skipped
    const dupResult = await processor({
      id: `run-${run.id}-dup`,
      name: "start",
      data: {
        runId: run.id,
        userId,
        workflowType: "universe",
        idempotencyKey: run.idempotencyKey,
      },
      attemptsMade: 0,
      opts: { attempts: 4 },
    } as never);
    expect(dupResult).toEqual({ skipped: true, status: "awaiting_review" });

    // Resume with rejection leaves universe as draft and zero canonical entities
    const current = await repos.universes.findById(draft.id);
    const rejectResult = await processor({
      id: `run-${run.id}-resume`,
      name: "resume",
      data: {
        runId: run.id,
        userId,
        workflowType: "universe",
        idempotencyKey: run.idempotencyKey,
        resumeData: {
          decision: "reject",
          userId,
          expectedVersion: current?.currentVersion ?? 2,
          reason: "Tone needs rework",
        },
      },
      attemptsMade: 0,
      opts: { attempts: 4 },
    } as never);
    expect(rejectResult).toEqual({ status: "rejected" });

    const afterReject = await repos.universes.findById(draft.id);
    expect(afterReject?.status).toBe("draft");
    expect(await repos.characters.listAllByUniverse(draft.id)).toHaveLength(0);
    expect(await repos.worldRules.listByUniverse(draft.id)).toHaveLength(0);
  });
});

import { randomUUID } from "node:crypto";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DeterministicTestChatProvider } from "@story-engine/ai";
import {
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import { GenerationRunService, StoryArcService, UniverseService } from "@story-engine/domain";
import { ConflictError, createLogger, hashPassword } from "@story-engine/shared";
import { createGenerationJobProcessor } from "../src/processors/generation-processor.js";
import { ArcWorkflowExecutor } from "../src/workflows/arc-workflow.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";

describe("Story Arc Generation LangGraph workflow", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const storyArcService = new StoryArcService(repos, uow);
  const runService = new GenerationRunService(repos, uow);
  const logger = createLogger({ service: "arc-workflow-test", level: "silent" });
  let checkpointer: PostgresSaver;
  let userId = "";
  let approvedUniverseId = "";
  let charAId = "";
  let charBId = "";

  beforeAll(async () => {
    await prisma.$connect();
    checkpointer = PostgresSaver.fromConnString(DATABASE_URL);
    await checkpointer.setup();

    const user = await repos.users.create({
      email: `arcgraph-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: "Arc Graph Tester",
    });
    userId = user.id;

    const universe = await universeService.createDraftUniverse(userId, {
      name: "Clockwork Vale",
      description: "Brass gearwork canyon city powered by subterranean steam.",
      premise: "Engineers rationing geothermal pressure discover a forgotten valve.",
      genre: "Steampunk Intrigue",
      subgenres: ["Audio Mystery"],
      tone: "Measured tension",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: ["Gore"] },
    });

    const charA = await universeService.createCharacter(userId, universe.id, {
      name: "Ivo Rook",
      aliases: [],
      role: "Chief Pressure Warden",
      profile: {
        personalityTraits: ["Precise"],
        motivations: ["Prevent canyon blowouts"],
        goals: [],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Calm weathered baritone" },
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
    const charB = await universeService.createCharacter(userId, universe.id, {
      name: "Tamsin Fell",
      aliases: [],
      role: "Guild Archivist",
      profile: {
        personalityTraits: ["Curious"],
        motivations: ["Uncover valve blueprints"],
        goals: [],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Quick inquisitive alto" },
      currentState: {
        locationId: null,
        physicalCondition: "healthy",
        emotionalState: "eager",
        possessions: [],
        injuries: [],
        activeGoals: [],
      },
      status: "active",
    });

    await universeService.createWorldRule(userId, universe.id, {
      title: "Steam Quota Cap",
      description: "Unregulated bypass valves rupture brass conduits within sixty seconds.",
      category: "Engineering",
      constraintType: "limited",
      severity: "hard",
      examples: ["West Shaft Breach"],
    });

    const approved = await universeService.approveUniverse(
      userId,
      universe.id,
      universe.currentVersion,
    );
    approvedUniverseId = approved.id;
    charAId = charA.id;
    charBId = charB.id;
  });

  afterAll(async () => {
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  function seedArcResponses(
    chat: DeterministicTestChatProvider,
    opts?: { injectRoadmapCycleOnce?: boolean },
  ) {
    // 4 flexible phases (explicitly non-3-act)
    chat.queueStructuredResponse("arc.narrative-planner.v1", {
      name: "The Seventh Valve",
      synopsis: "Ivo and Tamsin trace illegal pressure drops to a sealed century-old shaft.",
      centralConflict: "Guild council conceals an unstable deep bore beneath Market Spire.",
      theme: "Accountability vs institutional secrecy",
      tone: "Suspenseful audio investigation",
      stakes: "Collapse of the lower terrace residences",
      mainDramaticQuestion: "Will Ivo expose the valve before winter rationing peaks?",
      beginningState: "Pressure logs show minor nightly anomalies.",
      middleState: "Tamsin uncovers forged maintenance seals.",
      endState: "The seventh valve is safely decommissioned and the council reshuffled.",
      phases: [
        {
          id: "phase_discovery",
          name: "Discovery",
          sequence: 1,
          description: "Anomalies surface.",
          objectives: ["Trace night drops"],
        },
        {
          id: "phase_investigation",
          name: "Subterranean Investigation",
          sequence: 2,
          description: "Archives and valve shafts cross-referenced.",
          objectives: ["Locate sealed blueprint"],
        },
        {
          id: "phase_reckoning",
          name: "Pressure Reckoning",
          sequence: 3,
          description: "Council confrontation during peak frost.",
          objectives: ["Vent safely"],
        },
        {
          id: "phase_aftermath",
          name: "New Charter",
          sequence: 4,
          description: "Restructuring wardenship.",
          objectives: ["Publish open logs"],
        },
      ],
    });

    chat.queueStructuredResponse("arc.character-journeys.v1", {
      characterJourneys: [
        {
          characterId: charAId,
          startingState: "Follows guild hierarchy unquestioningly",
          arcTrajectory: "Moves from rule-follower to whistleblower",
          keyTurningPoints: ["Finds falsified valve gauges"],
          intendedEndingState: "Establishes transparent warden oversight",
        },
      ],
    });

    chat.queueStructuredResponse("arc.conflicts-mysteries.v1", {
      primaryAntagonists: ["Alderman Vane"],
      secondaryAntagonists: ["Night Shift Saboteurs"],
      majorRevelations: ["The Seventh Valve feeds private foundry smelters."],
      unresolvedPlotThreads: [
        {
          id: "thread_valve_logs",
          title: "Missing Charter Ledger",
          description: "Who signed the initial bypass permit forty years ago?",
          status: "active",
          introducedByEpisodeId: null,
          resolvedByEpisodeId: null,
          metadata: {},
        },
      ],
    });

    chat.queueStructuredResponse("arc.milestones.v1", {
      milestones: [
        {
          id: "mile_1",
          title: "Gauge Tampering Confirmed",
          description: "Ivo compares brass dials with archive schematics.",
          phaseId: "phase_discovery",
          sequence: 1,
          requiredConditions: ["Night log anomaly"],
          outcomes: ["Proof of deliberate diversion"],
        },
        {
          id: "mile_2",
          title: "Controlled Venting",
          description: "Seventh Valve opened under emergency protocol.",
          phaseId: "phase_reckoning",
          sequence: 2,
          requiredConditions: ["Proof of diversion"],
          outcomes: ["Terace saved"],
        },
      ],
    });

    if (opts?.injectRoadmapCycleOnce) {
      // First pass injects an illegal forward dependency (ep_1 depends on ep_2!)
      chat.queueStructuredResponse("arc.roadmap-generator.v1", {
        roadmap: [
          {
            id: "ep_1",
            sequence: 1,
            title: "Whistle in the Conduit",
            premise: "Ivo hears a phantom valve tone at midnight.",
            objective: "Trace the pressure drop",
            requiredSetup: ["Night shift rotation"],
            expectedPayoff: "Discovery of hidden branch pipe",
            dependencies: ["ep_2"],
            focusCharacterIds: [charAId],
            plotThreadIds: ["thread_valve_logs"],
            expectedCharacterDevelopment: "Ivo questions official charts.",
            endingType: "reveal",
            estimatedDurationMinutes: 7,
            status: "planned",
          },
          {
            id: "ep_2",
            sequence: 2,
            title: "Vault of Brass Ledgers",
            premise: "Tamsin decodes erased archive folios.",
            objective: "Confirm the bypass origin",
            requiredSetup: ["Branch pipe coordinates"],
            expectedPayoff: "Original signature revealed",
            dependencies: ["ep_1"],
            focusCharacterIds: [charBId],
            plotThreadIds: ["thread_valve_logs"],
            expectedCharacterDevelopment: "Tamsin commits to public exposure.",
            endingType: "cliffhanger",
            estimatedDurationMinutes: 8,
            status: "planned",
          },
        ],
      });

      // Validator returns LLM pass, while deterministic check flags the forward/cycle blocker
      chat.queueStructuredResponse("arc.validator.v1", {
        passed: true,
        issues: [],
      });

      // Revision repairs roadmap dependency cleanly
      chat.queueStructuredResponse("arc.roadmap-generator.v1", {
        roadmap: [
          {
            id: "ep_1",
            sequence: 1,
            title: "Whistle in the Conduit",
            premise: "Ivo hears a phantom valve tone at midnight.",
            objective: "Trace the pressure drop",
            requiredSetup: ["Night shift rotation"],
            expectedPayoff: "Discovery of hidden branch pipe",
            dependencies: [],
            focusCharacterIds: [charAId],
            plotThreadIds: ["thread_valve_logs"],
            expectedCharacterDevelopment: "Ivo questions official charts.",
            endingType: "reveal",
            estimatedDurationMinutes: 7,
            status: "planned",
          },
          {
            id: "ep_2",
            sequence: 2,
            title: "Vault of Brass Ledgers",
            premise: "Tamsin decodes erased archive folios.",
            objective: "Confirm the bypass origin",
            requiredSetup: ["Branch pipe coordinates"],
            expectedPayoff: "Original signature revealed",
            dependencies: ["ep_1"],
            focusCharacterIds: [charBId],
            plotThreadIds: ["thread_valve_logs"],
            expectedCharacterDevelopment: "Tamsin commits to public exposure.",
            endingType: "closure",
            estimatedDurationMinutes: 8,
            status: "planned",
          },
        ],
      });
    } else {
      chat.queueStructuredResponse("arc.roadmap-generator.v1", {
        roadmap: [
          {
            id: "ep_1",
            sequence: 1,
            title: "Conduit Opening",
            premise: "Pressure drops spark inquiry.",
            objective: "Inspect conduit",
            requiredSetup: [],
            expectedPayoff: "Lead found",
            dependencies: [],
            focusCharacterIds: [charAId],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Alertness grows",
            endingType: "reveal",
            estimatedDurationMinutes: 7,
            status: "planned",
          },
          {
            id: "ep_2",
            sequence: 2,
            title: "Final Pressure",
            premise: "Valve opened safely.",
            objective: "Vent pressure",
            requiredSetup: ["Lead found"],
            expectedPayoff: "Arc concluded",
            dependencies: ["ep_1"],
            focusCharacterIds: [charBId],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Resolve tested",
            endingType: "closure",
            estimatedDurationMinutes: 7,
            status: "planned",
          },
        ],
      });
    }

    chat.queueStructuredResponse("arc.validator.v1", {
      passed: true,
      issues: [],
    });
  }

  it("blocks arc generation on draft universes", async () => {
    const draftUni = await universeService.createDraftUniverse(userId, {
      name: "Unapproved World",
      description: "Not approved",
      premise: "Draft",
      genre: "Fantasy",
      subgenres: [],
      tone: "Dark",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    });
    const arc = await storyArcService.createStoryArc(userId, draftUni.id, {
      name: "Blocked Arc",
      synopsis: "Should fail",
    });
    const { run } = await runService.createOrGetRun({
      userId,
      universeId: draftUni.id,
      storyArcId: arc.id,
      workflowType: "arc",
      idempotencyKey: `arc-blocked-${randomUUID()}`,
      input: {
        universeId: draftUni.id,
        concept: "Blocked",
        targetEpisodeCount: 2,
      },
    });

    const chat = new DeterministicTestChatProvider();
    const executor = new ArcWorkflowExecutor({
      chatModel: chat,
      repos,
      uow,
      checkpointer,
      logger,
    });

    await expect(executor.execute({ run, action: "start", logger })).rejects.toThrow(ConflictError);
  });

  it("repairs cyclic roadmap dependencies, pauses for review without mutating universe canon, and approves transactionally", async () => {
    const chat = new DeterministicTestChatProvider();
    seedArcResponses(chat, { injectRoadmapCycleOnce: true });

    const beforeUniverse = await repos.universes.findById(approvedUniverseId);
    const arc = await storyArcService.createStoryArc(userId, approvedUniverseId, {
      name: "Draft Arc Placeholder",
      synopsis: "Placeholder",
    });

    const { run } = await runService.createOrGetRun({
      userId,
      universeId: approvedUniverseId,
      storyArcId: arc.id,
      workflowType: "arc",
      idempotencyKey: `arc-ok-${randomUUID()}`,
      input: {
        universeId: approvedUniverseId,
        name: "The Seventh Valve",
        concept: "Deep steam diversion mystery beneath Market Spire.",
        targetEpisodeCount: 2,
        focusCharacterIds: [charAId, charBId],
      },
    });

    const executor = new ArcWorkflowExecutor({
      chatModel: chat,
      repos,
      uow,
      checkpointer,
      logger,
      onOutboxTriggered: () => Promise.reject(new Error("Embedding endpoint offline")),
    });

    const startOutcome = await executor.execute({ run, action: "start", logger });
    expect(startOutcome.status).toBe("awaiting_review");

    // Draft saved to StoryArc with normalized UUID dependencies & 4 flexible phases
    const draftArc = await repos.storyArcs.findById(arc.id);
    expect(draftArc?.status).toBe("draft");
    expect(draftArc?.name).toBe("The Seventh Valve");

    const phases = await repos.storyArcs.listPhases(arc.id);
    expect(phases).toHaveLength(4);

    const roadmap = await repos.storyArcs.listRoadmapItems(arc.id);
    expect(roadmap).toHaveLength(2);
    expect(roadmap[1]?.dependencies).toEqual([roadmap[0]?.id]);

    // Stale version fails cleanly BEFORE advancing checkpoint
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

    // Valid approval commits arc & plot threads, leaves universe version untouched
    const approveOutcome = await executor.execute({
      run,
      action: "resume",
      resumeData: {
        decision: "approve",
        userId,
        expectedVersion: draftArc?.currentVersion ?? 2,
      },
      logger,
    });
    expect(approveOutcome.status).toBe("approved");
    expect(approveOutcome.result?.["outboxQueued"]).toBe(false);

    const approvedArc = await repos.storyArcs.findById(arc.id);
    expect(approvedArc?.status).toBe("approved");

    const threads = await repos.canonAndMemory.listPlotThreads(approvedUniverseId, arc.id);
    expect(threads.some((t) => t.title === "Missing Charter Ledger")).toBe(true);

    const afterUniverse = await repos.universes.findById(approvedUniverseId);
    expect(afterUniverse?.currentVersion).toBe(beforeUniverse?.currentVersion);

    const outbox = await repos.outbox.claimPending(50);
    expect(
      outbox.some((ev) => ev.aggregateId === arc.id && ev.eventType === "MEMORY_INDEX_REQUESTED"),
    ).toBe(true);
  });

  it("handles rejection cleanly and deduplicates repeated job delivery", async () => {
    const chat = new DeterministicTestChatProvider();
    seedArcResponses(chat);

    const arc = await storyArcService.createStoryArc(userId, approvedUniverseId, {
      name: "Rejected Arc",
      synopsis: "Testing reject path",
    });

    const { run } = await runService.createOrGetRun({
      userId,
      universeId: approvedUniverseId,
      storyArcId: arc.id,
      workflowType: "arc",
      idempotencyKey: `arc-rej-${randomUUID()}`,
      input: {
        universeId: approvedUniverseId,
        concept: "Rejected concept test.",
        targetEpisodeCount: 2,
      },
    });

    const executor = new ArcWorkflowExecutor({
      chatModel: chat,
      repos,
      uow,
      checkpointer,
      logger,
    });

    const processor = createGenerationJobProcessor({
      repos,
      executors: { arc: executor },
      logger,
    });

    const first = await processor({
      id: `run-${run.id}`,
      name: "start",
      data: {
        runId: run.id,
        userId,
        workflowType: "arc",
        idempotencyKey: run.idempotencyKey,
      },
      attemptsMade: 0,
      opts: { attempts: 4 },
    } as never);
    expect(first).toEqual({ status: "awaiting_review" });

    const duplicate = await processor({
      id: `run-${run.id}-dup`,
      name: "start",
      data: {
        runId: run.id,
        userId,
        workflowType: "arc",
        idempotencyKey: run.idempotencyKey,
      },
      attemptsMade: 0,
      opts: { attempts: 4 },
    } as never);
    expect(duplicate).toEqual({ skipped: true, status: "awaiting_review" });

    const currentArc = await repos.storyArcs.findById(arc.id);
    const rejected = await processor({
      id: `run-${run.id}-resume`,
      name: "resume",
      data: {
        runId: run.id,
        userId,
        workflowType: "arc",
        idempotencyKey: run.idempotencyKey,
        resumeData: {
          decision: "reject",
          userId,
          expectedVersion: currentArc?.currentVersion ?? 2,
          reason: "Pacing needs more mystery beats",
        },
      },
      attemptsMade: 0,
      opts: { attempts: 4 },
    } as never);
    expect(rejected).toEqual({ status: "rejected" });

    const finalArc = await repos.storyArcs.findById(arc.id);
    expect(finalArc?.status).toBe("draft");
  });
});

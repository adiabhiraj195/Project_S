import { randomUUID } from "node:crypto";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DeterministicTestChatProvider,
  DeterministicTestEmbeddingProvider,
} from "@story-engine/ai";
import {
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import {
  EpisodeService,
  GenerationRunService,
  StoryArcService,
  StoryMemoryService,
  UniverseService,
} from "@story-engine/domain";
import { ConflictError, createLogger, hashPassword } from "@story-engine/shared";
import { EpisodeWorkflowExecutor } from "../src/workflows/episode-workflow.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";

function generateNarrationText(wordCount: number, tag = "echo"): string {
  const words = [
    tag,
    "lantern",
    "harbor",
    "bell",
    "signal",
    "fog",
    "basalt",
    "keeper",
    "brass",
    "channel",
  ];
  const out: string[] = [];
  for (let i = 0; i < wordCount; i += 1) {
    out.push(words[i % words.length] ?? tag);
  }
  return out.join(" ");
}

function queueFullEpisodeResponses(
  chat: DeterministicTestChatProvider,
  opts: {
    charId: string;
    locId: string;
    wordCount: number;
    title: string;
    includeWarning?: boolean;
  },
): void {
  chat.queueStructuredResponse("episode.narrative-state-analyzer.v1", {
    currentPositionSummary: "Keepers hold night watch.",
    openPlotThreads: [],
    characterKnowledgeConstraints: ["Does not yet know vault cipher."],
    requiredCanonConstraints: ["No telepathy."],
    unresolvedMysteries: ["Rogue chime origin"],
  });
  chat.queueStructuredResponse("episode.episode-planner.v1", {
    episodeTitle: opts.title,
    synopsis: "Watchkeeper intercepts rogue harmonic chime.",
    objective: "Triangulate signal source",
    hook: "Twin harbor chime shatters night fog.",
    emotionalProgression: ["alert", "tense", "resolved"],
    keyBeats: ["Hear chime", "Record frequency", "Pin coordinates"],
    endingType: "reveal",
    endingSummary: "Coordinates point to Tower Four.",
  });
  chat.queueStructuredResponse("episode.scene-architect.v1", {
    scenes: [
      {
        id: "sc_1",
        sequence: 1,
        heading: "INT. LANTERN TOWER — NIGHT",
        locationId: opts.locId,
        time: "Night",
        mood: "Suspenseful",
        charactersPresent: [opts.charId],
        purpose: "Record rogue signal",
        keyActions: ["Spin recorder"],
        soundDesignHints: ["Brass chime"],
        estimatedWords: opts.wordCount,
      },
    ],
    totalEstimatedWords: opts.wordCount,
  });
  chat.queueStructuredResponse("episode.scene-writer.v1", {
    schemaVersion: 1,
    episodeTitle: opts.title,
    synopsis: "Watchkeeper intercepts rogue harmonic chime.",
    format: "audio_drama",
    scenes: [
      {
        id: "sc_1",
        sequence: 1,
        heading: "INT. LANTERN TOWER — NIGHT",
        locationId: opts.locId,
        environment: "Sea spray against brass lens",
        time: "Night",
        mood: "Suspenseful",
        visualDescription: "Rotating beacon.",
        continuityNotes: [],
        charactersPresent: [opts.charId],
        soundDesign: ["Foghorn"],
        transition: "Cut",
        beats: [
          {
            id: "b_nar",
            type: "narration",
            text: generateNarrationText(Math.floor(opts.wordCount * 0.5), "watch"),
            delivery: "steady",
          },
          {
            id: "b_dlg",
            type: "dialogue",
            speakerCharacterId: opts.charId,
            text: generateNarrationText(Math.ceil(opts.wordCount * 0.5), "cipher"),
            delivery: "urgent",
          },
        ],
      },
    ],
  });
  chat.queueStructuredResponse("episode.story-evaluator.v1", {
    schemaVersion: 1,
    overallScore: 8.6,
    dimensionScores: {
      hookStrength: 9,
      narrativeCoherence: 8.5,
      emotionalImpact: 8.5,
      dialogueQuality: 8.5,
      characterConsistency: 9,
      pacing: 8.5,
      visualizability: 8,
      audioSuitability: 9,
      payoff: 8.5,
      continuity: 9,
      originality: 8.5,
      roadmapFulfillment: 9,
    },
    findings: [],
    recommendedRevisions: [],
    passed: true,
    passReason: "High audio clarity.",
    wordCountAssessment: {
      targetWordCount: opts.wordCount,
      minimumWords: Math.round(opts.wordCount * 0.9),
      maximumWords: Math.round(opts.wordCount * 1.1),
      actualWords: opts.wordCount,
      withinTolerance: true,
    },
  });
  chat.queueStructuredResponse("episode.continuity-checker.v1", {
    schemaVersion: 1,
    passed: true,
    blockerCount: 0,
    warningCount: opts.includeWarning ? 1 : 0,
    suggestionCount: 0,
    findings: opts.includeWarning
      ? [
          {
            id: "warn_log_1",
            checkType: "llm_assisted",
            category: "timeline_note",
            severity: "warning",
            message: "Bell rings slightly earlier than watch rotation.",
            evidence: [{ sceneId: "sc_1", beatId: "b_dlg" }],
            acknowledgedAsIntentional: false,
          },
        ]
      : [],
  });
  const proposals = [
    {
      id: "p_knowledge",
      changeType: "CHARACTER_KNOWLEDGE_CHANGE",
      scope: "EPISODE",
      targetEntityType: "Character",
      targetEntityId: opts.charId,
      targetEntityLabel: "Kira Vance",
      proposal: {
        factSummary: "Rogue frequency originates at Tower Four.",
        knowledgeState: "knows",
        sourceType: "witnessed",
      },
      evidence: [{ sceneId: "sc_1", beatId: "b_dlg", quote: "cipher" }],
      rationale: "Kira measured the bearing firsthand.",
      confidence: 0.95,
      potentialConflicts: [],
      requiresUserApproval: true,
      severity: "warning",
      status: "pending",
    },
    {
      id: "p_rule_skip",
      changeType: "WORLD_EVENT",
      scope: "PROPOSED",
      targetEntityType: "Location",
      targetEntityId: opts.locId,
      targetEntityLabel: "Lantern Tower",
      proposal: {
        summary: "Watch bell suffered hairline resonance crack.",
      },
      evidence: [{ sceneId: "sc_1", beatId: "b_nar" }],
      rationale: "Possible hairline fracture to confirm.",
      confidence: 0.6,
      potentialConflicts: ["Optional consequence"],
      requiresUserApproval: true,
      severity: "warning",
      status: "pending",
    },
  ];
  chat.queueStructuredResponse("memory.memory-extractor.v1", { proposals });
  chat.queueStructuredResponse("memory.proposal-validator.v1", { proposals });
}

describe("Full 19-stage Episode Generation LangGraph workflow", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const storyArcService = new StoryArcService(repos, uow);
  const episodeService = new EpisodeService(repos, uow);
  const runService = new GenerationRunService(repos, uow);
  const logger = createLogger({ service: "episode-workflow-test", level: "silent" });
  const memoryService = new StoryMemoryService(repos, new DeterministicTestEmbeddingProvider());

  let checkpointer: PostgresSaver;
  let userId = "";
  let universeId = "";
  let charId = "";
  let locId = "";
  let arcId = "";
  let rm1Id = "";

  beforeAll(async () => {
    await prisma.$connect();
    checkpointer = PostgresSaver.fromConnString(DATABASE_URL);
    await checkpointer.setup();

    const user = await repos.users.create({
      email: `ep-wf-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: "Episode Workflow Tester",
    });
    userId = user.id;

    const draftUni = await universeService.createDraftUniverse(userId, {
      name: "Vesper Bell Reach",
      description: "Island signal towers",
      premise: "Optical bells coordinate coastal vessels.",
      genre: "Mystery",
      subgenres: [],
      tone: "Atmospheric",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    });
    const loc = await universeService.createLocation(userId, draftUni.id, {
      name: "Lantern Tower",
      description: "Cliff lighthouse",
      region: "East Point",
      attributes: { notableFeatures: [], hazards: [], audioAmbienceHints: [] },
      status: "active",
    });
    const ch = await universeService.createCharacter(userId, draftUni.id, {
      name: "Kira Vance",
      aliases: [],
      role: "Watchkeeper",
      profile: {
        personalityTraits: ["Exact"],
        motivations: ["Protect vessels"],
        goals: [],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Clear contralto" },
      currentState: {
        locationId: loc.id,
        physicalCondition: "healthy",
        emotionalState: "watchful",
        possessions: [],
        injuries: [],
        activeGoals: [],
      },
      status: "active",
    });
    const uni = await universeService.approveUniverse(userId, draftUni.id, draftUni.currentVersion);
    universeId = uni.id;
    locId = loc.id;
    charId = ch.id;

    const arc = await storyArcService.createStoryArc(userId, universeId, {
      name: "Tower Four Investigation",
      synopsis: "Uncover rogue harbor chime.",
      autoGenerationConfig: {
        enabled: true,
        approvalPolicy: "review_required",
        defaultFormat: "audio_drama",
        defaultDurationMinutes: 2,
        maxPendingDrafts: 2,
      },
      plan: {
        schemaVersion: 1,
        name: "Tower Four Investigation",
        synopsis: "Uncover rogue harbor chime.",
        centralConflict: "Smugglers spoof signals.",
        theme: "Vigilance",
        tone: "Tense",
        stakes: "Fleet wreck",
        mainDramaticQuestion: "Who triggers the bell?",
        primaryAntagonists: ["Smuggler Ring"],
        secondaryAntagonists: [],
        beginningState: "Signal heard",
        middleState: "Source found",
        endState: "Relay cut",
        phases: [
          {
            id: "ph1",
            name: "Act I",
            sequence: 1,
            description: "Detection",
            objectives: ["Track bell"],
          },
        ],
        characterJourneys: [],
        milestones: [
          {
            id: "m1",
            title: "First Lock",
            description: "Bearing fixed",
            sequence: 1,
            requiredConditions: [],
            outcomes: ["Tower Four flagged"],
          },
        ],
        majorRevelations: [],
        unresolvedPlotThreads: [],
        roadmap: [
          {
            id: "r1",
            sequence: 1,
            title: "False Chime",
            premise: "Kira hears spoofed chime.",
            objective: "Record chime",
            requiredSetup: [],
            expectedPayoff: "Tower Four pinned",
            dependencies: [],
            focusCharacterIds: [charId],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Alertness",
            endingType: "reveal",
            estimatedDurationMinutes: 1,
            status: "planned",
          },
          {
            id: "r2",
            sequence: 2,
            title: "Deep Cut",
            premise: "Kira confronts Tower Four crew.",
            objective: "Shut relay down",
            requiredSetup: ["Tower Four pinned"],
            expectedPayoff: "Arc concluded",
            dependencies: ["r1"],
            focusCharacterIds: [charId],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Resolve",
            endingType: "closure",
            estimatedDurationMinutes: 1,
            status: "planned",
          },
        ],
      },
    });
    const approvedArc = await storyArcService.approveStoryArc(userId, arc.id, arc.currentVersion);
    arcId = approvedArc.id;
    const roadmap = await repos.storyArcs.listRoadmapItems(arcId);
    rm1Id = roadmap[0]?.id ?? "";
  });

  afterAll(async () => {
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  it("pauses for review without touching canon, rejects stale resume, supports regenerate & partial proposal commit + auto-check outbox", async () => {
    const chat = new DeterministicTestChatProvider();
    let indexedCount = 0;
    const executor = new EpisodeWorkflowExecutor({
      chatModel: chat,
      repos,
      uow,
      checkpointer,
      logger,
      memoryService,
      onMemoryIndexRequested: async (p) => {
        await memoryService.indexSource(p);
        indexedCount += 1;
      },
    });

    const ep = await episodeService.createEpisode(userId, universeId, {
      storyArcId: arcId,
      roadmapItemId: rm1Id,
      type: "arc_dependent",
      title: "False Chime Draft",
      synopsis: "Track phantom chime.",
      durationMinutes: 1,
      format: "audio_drama",
    });

    const { run } = await runService.createOrGetRun({
      userId,
      universeId,
      storyArcId: arcId,
      episodeId: ep.id,
      workflowType: "episode",
      idempotencyKey: `ep-wf-${randomUUID()}`,
      input: {
        episodeType: "arc_dependent",
        storyArcId: arcId,
        roadmapItemId: rm1Id,
        durationMinutes: 1,
        narrationWordsPerMinute: 145,
        format: "audio_drama",
        prompt: "Kira tracks the first phantom chime.",
        focusCharacterIds: [charId],
      },
    });

    queueFullEpisodeResponses(chat, {
      charId,
      locId,
      wordCount: 145,
      title: "False Chime v1",
      includeWarning: true,
    });

    const firstStart = await executor.execute({ run, action: "start", logger });
    expect(firstStart.status).toBe("awaiting_review");
    expect(firstStart.result?.["draftVersion"]).toBe(1);
    expect(firstStart.result?.["proposalCount"]).toBe(2);

    // Zero canon mutation before human review!
    expect(await repos.canonAndMemory.listCanonicalEvents(universeId)).toHaveLength(0);
    expect(await repos.canonAndMemory.listCharacterKnowledge(universeId)).toHaveLength(0);

    const v1Proposals = await repos.proposedChanges.listByGenerationRun(run.id);
    expect(v1Proposals).toHaveLength(2);
    expect(v1Proposals.every((p) => p.status === "pending")).toBe(true);

    // Stale expectedVersion must reject cleanly without advancing checkpoint
    await expect(
      executor.execute({
        run,
        action: "resume",
        logger,
        resumeData: {
          decision: "approve",
          userId,
          expectedVersion: 99,
          approvedProposalIds: [],
          rejectedProposalIds: [],
          intentionalWarningNotes: {},
        },
      }),
    ).rejects.toThrow(ConflictError);

    // Regenerate produces v2 cleanly and supersedes v1 pending proposals
    queueFullEpisodeResponses(chat, {
      charId,
      locId,
      wordCount: 145,
      title: "False Chime v2",
      includeWarning: true,
    });
    const regenerated = await executor.execute({
      run,
      action: "resume",
      logger,
      resumeData: {
        decision: "regenerate",
        userId,
        expectedVersion: 1,
        regeneratePrompt: "Sharpen the acoustic reveal at the end.",
        regenerateFormat: "audio_drama",
      },
    });
    expect(regenerated.status).toBe("awaiting_review");
    expect(regenerated.result?.["draftVersion"]).toBe(2);

    const allProposals = await repos.proposedChanges.listByGenerationRun(run.id);
    const superseded = allProposals.filter((p) => p.status === "superseded");
    const pendingV2 = allProposals.filter((p) => p.status === "pending");
    expect(superseded).toHaveLength(2);
    expect(pendingV2).toHaveLength(2);

    const v2KnowledgeProp = pendingV2.find((p) => p.changeType === "CHARACTER_KNOWLEDGE_CHANGE");
    const v2SkipProp = pendingV2.find((p) => p.changeType === "WORLD_EVENT");
    if (!v2KnowledgeProp || !v2SkipProp) {
      throw new Error("Expected v2 proposals not found.");
    }

    // Partial approval + intentionalWarningNotes commits selected canon transactionally
    const approved = await executor.execute({
      run,
      action: "resume",
      logger,
      resumeData: {
        decision: "approve",
        userId,
        expectedVersion: 2,
        approvedProposalIds: [v2KnowledgeProp.id],
        rejectedProposalIds: [v2SkipProp.id],
        intentionalWarningNotes: { warn_log_1: "Deliberate cold-open chime timing." },
        comment: "Publish v2 and accept knowledge update.",
      },
    });
    expect(approved.status).toBe("approved");
    expect(approved.result?.["appliedProposalIds"]).toEqual([v2KnowledgeProp.id]);
    expect(approved.result?.["rejectedProposalIds"]).toEqual([v2SkipProp.id]);

    const publishedEp = await repos.episodes.findById(ep.id);
    expect(publishedEp?.status).toBe("published");
    const publishedVersionId = publishedEp?.publishedVersionId;
    expect(publishedVersionId).toBe(String(approved.result?.["publishedVersionId"]));
    if (!publishedVersionId) {
      throw new Error("Expected publishedVersionId to be set.");
    }

    const publishedVer = await repos.episodes.findVersionById(publishedVersionId);
    expect(publishedVer?.isPublished).toBe(true);
    expect(publishedVer?.continuityReport?.findings[0]?.acknowledgedAsIntentional).toBe(true);
    expect(publishedVer?.continuityReport?.findings[0]?.intentionalNote).toBe(
      "Deliberate cold-open chime timing.",
    );

    const canonicalEvents = await repos.canonAndMemory.listCanonicalEvents(universeId);
    expect(canonicalEvents).toHaveLength(1);
    expect(canonicalEvents[0]?.sourceProposalId).toBe(v2KnowledgeProp.id);

    const knowledge = await repos.canonAndMemory.listCharacterKnowledge(universeId, [charId]);
    expect(knowledge).toHaveLength(1);

    const updatedRoadmapItem = await repos.storyArcs.findRoadmapItemById(rm1Id);
    expect(updatedRoadmapItem?.status).toBe("published");

    const updatedArc = await repos.storyArcs.findById(arcId);
    expect(updatedArc?.status).toBe("active");

    const outboxEvents = await prisma.outboxEvent.findMany({
      where: { aggregateId: { in: [publishedVersionId, arcId] } },
    });
    expect(outboxEvents.some((e) => e.eventType === "MEMORY_INDEX_REQUESTED")).toBe(true);
    expect(outboxEvents.some((e) => e.eventType === "EPISODE_PUBLISHED_AUTO_CHECK")).toBe(true);
    expect(indexedCount).toBe(1);
  });

  it("handles explicit draft rejection cleanly without mutating canon", async () => {
    const chat = new DeterministicTestChatProvider();
    const executor = new EpisodeWorkflowExecutor({
      chatModel: chat,
      repos,
      uow,
      checkpointer,
      logger,
    });

    const ep = await episodeService.createEpisode(userId, universeId, {
      type: "standalone",
      title: "Standalone Rejection Ep",
      synopsis: "Test reject flow",
      durationMinutes: 1,
      format: "prose",
    });

    const { run } = await runService.createOrGetRun({
      userId,
      universeId,
      episodeId: ep.id,
      workflowType: "episode",
      idempotencyKey: `ep-rej-${randomUUID()}`,
      input: {
        episodeType: "standalone",
        durationMinutes: 1,
        narrationWordsPerMinute: 145,
        format: "prose",
        prompt: "Test reject path.",
      },
    });

    queueFullEpisodeResponses(chat, { charId, locId, wordCount: 145, title: "Rejected Ep" });
    await executor.execute({ run, action: "start", logger });

    const eventsBefore = (await repos.canonAndMemory.listCanonicalEvents(universeId)).length;
    const rejected = await executor.execute({
      run,
      action: "resume",
      logger,
      resumeData: {
        decision: "reject",
        userId,
        expectedVersion: 1,
        comment: "Does not fit tone",
      },
    });
    expect(rejected.status).toBe("rejected");

    const epAfter = await repos.episodes.findById(ep.id);
    expect(epAfter?.status).toBe("rejected");
    expect(epAfter?.publishedVersionId).toBeNull();
    expect(await repos.canonAndMemory.listCanonicalEvents(universeId)).toHaveLength(eventsBefore);
  });
});

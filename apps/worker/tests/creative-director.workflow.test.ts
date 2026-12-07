import { randomUUID } from "node:crypto";
import type { Queue } from "bullmq";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DeterministicTestChatProvider } from "@story-engine/ai";
import {
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import { CreationSessionService, StoryMemoryService } from "@story-engine/domain";
import { createLogger, hashPassword } from "@story-engine/shared";
import { ArcWorkflowExecutor } from "../src/workflows/arc-workflow.js";
import { CreativeDirectorOrchestrator } from "../src/workflows/creative-director.js";
import { EpisodeWorkflowExecutor } from "../src/workflows/episode-workflow.js";
import { UniverseWorkflowExecutor } from "../src/workflows/universe-workflow.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";

function must<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${label} to be defined.`);
  }
  return value;
}

function makeInMemoryQueue(capture: Array<{ name: string; data: unknown }>) {
  return {
    add: (name: string, data: unknown) => {
      capture.push({ name, data });
      return Promise.resolve({ id: `${name}-${capture.length}` });
    },
  } as unknown as Queue;
}

describe("Creative Director orchestration, delegation, targeted edits, and end-to-end onboarding pipeline", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const sessionService = new CreationSessionService(uow);
  const logger = createLogger({ service: "creative-director-test", level: "silent" });
  let checkpointer: PostgresSaver;
  let userId = "";

  beforeAll(async () => {
    await prisma.$connect();
    checkpointer = PostgresSaver.fromConnString(DATABASE_URL);
    await checkpointer.setup();

    const user = await repos.users.create({
      email: `director-wf-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: "Director Test User",
    });
    userId = user.id;
  });

  const createdUniverseIds: string[] = [];

  afterAll(async () => {
    if (createdUniverseIds.length > 0) {
      await prisma.outboxEvent.deleteMany({
        where: { aggregateId: { in: createdUniverseIds } },
      });
    }
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  it("handles sparse idea -> 1 question -> 'you decide' delegation -> concept synthesis -> targeted revision preserving accepted fields", async () => {
    const chat = new DeterministicTestChatProvider();
    const dispatchedJobs: Array<{ name: string; data: unknown }> = [];
    const orchestrator = new CreativeDirectorOrchestrator({
      chatModel: chat,
      repos,
      uow,
      checkpointer,
      queues: {
        universe: makeInMemoryQueue(dispatchedJobs),
        arc: makeInMemoryQueue(dispatchedJobs),
        episode: makeInMemoryQueue(dispatchedJobs),
      },
      logger,
    });

    // Turn 1: Sparse idea asks 1-2 clarifying questions once
    const created = await sessionService.createSession(userId, {
      initialIdea: "A mystery in a flooded city",
      clientMessageId: "sparse-1",
    });

    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "provide_idea",
      confidence: 0.9,
      delegatedDimensions: [],
      summaryForUser: "Initial sparse idea.",
    });
    chat.queueStructuredResponse("director.idea-extractor.v1", {
      premise: "A mystery in a flooded city",
      genre: "Mystery",
      subgenres: [],
      themes: [],
      explicitUserConstraints: ["A mystery in a flooded city"],
      delegatedDimensions: [],
      openQuestions: [],
    });
    chat.queueStructuredResponse("director.gap-analyzer.v1", {
      readyForConcept: false,
      questions: ["What mood fits best (noir thriller or gothic horror)?"],
      rationale: "Mood unclear",
    });

    const t1 = await orchestrator.processTurn({
      sessionId: created.session.id,
      userId,
      messageId: created.initialMessage.id,
    });
    expect(t1.stage).toBe("idea_capture");

    // Turn 2: "you decide" delegates and immediately produces Story Concept
    const turn2 = await sessionService.addUserMessage(userId, created.session.id, {
      content: "you decide",
      clientMessageId: "delegate-2",
    });
    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "delegate_to_ai",
      confidence: 0.98,
      delegatedDimensions: ["tone", "protagonist"],
      summaryForUser: "User delegated creative choices.",
    });
    chat.queueStructuredResponse("director.idea-extractor.v1", {
      tone: "Rain-slicked audio noir",
      subgenres: ["Audio Noir"],
      themes: ["Survival"],
      explicitUserConstraints: [],
      delegatedDimensions: ["tone", "protagonist"],
      openQuestions: [],
    });
    chat.queueStructuredResponse("director.concept-generator.v1", {
      concept: {
        title: "Submerged Signal",
        logline: "A hydro-inspector traces sabotage beneath sunken tramways.",
        premise: "Flooded city districts run on pneumatic brass beacons.",
        genre: "Mystery",
        subgenres: ["Audio Noir"],
        tone: "Rain-slicked audio noir",
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "TV-14", exclusions: ["Gore"] },
        settingHook: "Drowned glass arcades.",
        protagonistHook: "Inspector Linnea Sato.",
        centralConflict: "Floodgate sabotage threatens the lower sluices.",
        episode1Hook: "An impossible dry footprint appears in Tunnel Nine.",
        themes: ["Truth"],
        targetFormat: "audio_drama",
        targetDurationMinutes: 7,
      },
      assistantMessage: "Drafted Submerged Signal for review.",
      alternatives: [],
    });

    const t2 = await orchestrator.processTurn({
      sessionId: created.session.id,
      userId,
      messageId: turn2.messageEntity.id,
    });
    expect(t2.stage).toBe("concept_review");

    // Turn 3: Conditional feedback must NOT accidentally trigger approval; produces targeted revision
    const turn3 = await sessionService.addUserMessage(userId, created.session.id, {
      content: "Nice start, but make the tone even darker",
      clientMessageId: "rev-3",
    });
    chat.queueStructuredResponse("director.intent-classifier.v1", {
      // Even if classifier leaned approve, deterministic objection guard converts to request_change!
      intent: "approve",
      confidence: 0.9,
      delegatedDimensions: [],
      summaryForUser: "Change tone",
    });
    chat.queueStructuredResponse("director.feedback-to-patch.v1", {
      patches: [
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "tone",
          value: "Claustrophobic deep-water noir",
          reason: "User asked for darker tone",
          affectedFields: ["tone"],
        },
      ],
      summary:
        "Darkened the tone to Claustrophobic deep-water noir while keeping your protagonist and setting.",
      needsFullRegenerate: false,
    });

    const t3 = await orchestrator.processTurn({
      sessionId: created.session.id,
      userId,
      messageId: turn3.messageEntity.id,
    });
    expect(t3.stage).toBe("concept_review");

    const detail = await sessionService.getSessionDetail(userId, created.session.id);
    if (detail.activeArtifact?.revision !== 2) {
      throw new Error(
        `Unexpected revision ${detail.activeArtifact?.revision}; messages=${JSON.stringify(detail.recentMessages.map((m) => m.content))}; recorded=${JSON.stringify(chat.recordedRequests.map((r) => r.promptId))}`,
      );
    }
    expect(detail.activeArtifact.revision).toBe(2);
    expect(detail.activeArtifact.content["tone"]).toBe("Claustrophobic deep-water noir");
    // Premise & title remain preserved!
    expect(detail.activeArtifact.content["title"]).toBe("Submerged Signal");
    expect(detail.activeArtifact.content["premise"]).toBe(
      "Flooded city districts run on pneumatic brass beacons.",
    );
  });

  it("chains Concept -> Universe (preserving pre-approval edits) -> Arc -> auto Episode 1 -> Publish -> Story Director Episode 2", async () => {
    const chat = new DeterministicTestChatProvider();
    const memoryService = new StoryMemoryService(repos);
    const queuedUniverseJobs: Array<{ name: string; data: unknown }> = [];
    const queuedArcJobs: Array<{ name: string; data: unknown }> = [];
    const queuedEpisodeJobs: Array<{ name: string; data: unknown }> = [];

    const orchestrator = new CreativeDirectorOrchestrator({
      chatModel: chat,
      repos,
      uow,
      checkpointer,
      queues: {
        universe: makeInMemoryQueue(queuedUniverseJobs),
        arc: makeInMemoryQueue(queuedArcJobs),
        episode: makeInMemoryQueue(queuedEpisodeJobs),
      },
      logger,
    });
    const observer = orchestrator.getObserver();

    const universeExecutor = new UniverseWorkflowExecutor({
      chatModel: chat,
      repos,
      uow,
      checkpointer,
      logger,
    });
    const arcExecutor = new ArcWorkflowExecutor({
      chatModel: chat,
      repos,
      uow,
      checkpointer,
      logger,
    });
    const episodeExecutor = new EpisodeWorkflowExecutor({
      chatModel: chat,
      repos,
      uow,
      checkpointer,
      logger,
      memoryService,
    });

    // Create session & seed concept
    const created = await sessionService.createSession(userId, {
      initialIdea: "Tideglass lighthouse mystery series with acoustic beacons",
    });
    const conceptArt = await repos.creationArtifacts.createRevision({
      sessionId: created.session.id,
      artifactType: "story_concept",
      status: "in_review",
      source: "ai",
      title: "Tideglass Archipelago",
      content: {
        title: "Tideglass Archipelago",
        logline: "Keepers guard volcanic straits with brass lenses.",
        premise: "Keepers decode phantom signals across fog-bound sea stacks.",
        genre: "Mystery",
        subgenres: ["Audio Noir"],
        tone: "Atmospheric suspense",
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "TV-14", exclusions: [] },
        settingHook: "Seven volcanic islands.",
        protagonistHook: "Mara Vance.",
        centralConflict: "Tower Four wakes up.",
        episode1Hook: "An old SOS rings at midnight.",
        themes: ["Duty"],
        targetFormat: "audio_drama",
        targetDurationMinutes: 7,
      },
    });
    const baseSession = must(
      await repos.creationSessions.findById(created.session.id),
      "baseSession",
    );
    await repos.creationSessions.update(
      created.session.id,
      { stage: "concept_review", activeArtifactId: conceptArt.id },
      baseSession.version,
    );

    // 1. Concept approval prepares Universe Creation Brief (does NOT start Universe workflow yet)
    const preparedBrief = await observer.prepareConceptBriefForConfirmation({
      sessionId: created.session.id,
      userId,
      conceptArtifact: conceptArt,
    });
    expect(preparedBrief.session.stage).toBe("universe_creation_confirmation");
    expect(preparedBrief.brief.confirmationPrompt).toBe(
      "Are you ready for me to build this universe?",
    );
    expect(queuedUniverseJobs).toHaveLength(0);

    // 2. Explicit Universe authorization starts Universe workflow once
    chat.queueStructuredResponse("director.universe-request-prep.v1", {
      name: "Tideglass Archipelago",
      concept: "Keepers decode phantom signals across fog-bound sea stacks.",
      genre: "Mystery",
      subgenres: ["Audio Noir"],
      tone: "Atmospheric suspense",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "TV-14", exclusions: [] },
    });
    const conceptApproval = await observer.dispatchAuthorizedUniverseWorkflow({
      sessionId: created.session.id,
      userId,
      expectedConceptRevision: conceptArt.revision,
      expectedBriefRevision: preparedBrief.briefArtifact.revision,
      authorizationMethod: "button",
    });
    createdUniverseIds.push(conceptApproval.universeId);
    expect(queuedUniverseJobs).toHaveLength(1);

    // Execute Universe workflow to awaiting_review
    chat.queueStructuredResponse("universe.world-concept.v1", {
      name: "Tideglass Archipelago",
      description: "Volcanic sea stacks connected by acoustic towers.",
      premise: "Keepers guard shipping channels with brass harmonic lenses.",
      emotionalPalette: ["mysterious", "tense"],
      worldOverview: "Seven rugged basalt islands.",
    });
    chat.queueStructuredResponse("universe.world-systems.v1", {
      geographySummary: "Deep tidal trenches.",
      historyAndTimeline: { summary: "Two hundred years old.", eras: [] },
      societyAndCulture: "Bell-watch shifts.",
      factions: [],
      powerOrTechSystems: {
        name: "Harmonic Optics",
        overview: "Resonant lenses.",
        limitations: ["Crack on storms"],
        costs: ["Rare quartz"],
      },
      locations: [
        {
          id: "loc_1",
          name: "North Spire",
          description: "Main lighthouse tower.",
          region: "North",
          attributes: { notableFeatures: [], hazards: [], audioAmbienceHints: [] },
          status: "active",
          version: 1,
        },
      ],
    });
    chat.queueStructuredResponse("universe.world-rules.v1", {
      centralConflicts: ["Sunken Tower Four broadcast"],
      centralMysteries: ["Who tuned the sunken crystal?"],
      worldRules: [
        {
          id: "r_1",
          title: "Acoustic Limit",
          description: "Resonators fracture above 90 seconds.",
          category: "Tech",
          constraintType: "limited",
          severity: "hard",
          examples: [],
          isCanonical: false,
          version: 1,
        },
      ],
    });
    chat.queueStructuredResponse("universe.character-architect.v1", {
      characters: [
        {
          id: "c_mara",
          name: "Mara Vance",
          aliases: [],
          role: "Chief Keeper",
          profile: {
            personalityTraits: ["Focused"],
            motivations: ["Save ships"],
            goals: [],
            fears: [],
            weaknessesAndLimitations: [],
            skillsAndAbilities: [],
            secrets: [],
            valuesAndBeliefs: [],
          },
          voiceProfile: { voiceDescription: "Clear grounded alto" },
          currentState: {
            locationId: "loc_1",
            physicalCondition: "healthy",
            emotionalState: "alert",
            possessions: [],
            injuries: [],
            activeGoals: [],
          },
          status: "active",
          version: 1,
        },
        {
          id: "c_orin",
          name: "Orin Pike",
          aliases: [],
          role: "Lenswright",
          profile: {
            personalityTraits: ["Guarded"],
            motivations: ["Hide past"],
            goals: [],
            fears: [],
            weaknessesAndLimitations: [],
            skillsAndAbilities: [],
            secrets: [],
            valuesAndBeliefs: [],
          },
          voiceProfile: { voiceDescription: "Dry gravelly baritone" },
          currentState: {
            locationId: "loc_1",
            physicalCondition: "healthy",
            emotionalState: "cautious",
            possessions: [],
            injuries: [],
            activeGoals: [],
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
          sourceCharacterId: "c_mara",
          targetCharacterId: "c_orin",
          scopeType: "UNIVERSE",
          scopeId: null,
          relationshipType: "reluctant_allies",
          description: "Bonded by lighthouse duty.",
          isSymmetric: true,
          currentState: {
            trustLevel: "cautious",
            status: "active",
            summary: "Guarded cooperation.",
            tensions: ["Hidden key"],
          },
          version: 1,
        },
      ],
    });
    chat.queueStructuredResponse("universe.validator.v1", {
      passed: true,
      issues: [],
    });

    const univRun1 = must(
      await repos.generationRuns.findById(conceptApproval.generationRunId),
      "univRun1",
    );
    const univOutcome = await universeExecutor.execute({ run: univRun1, action: "start", logger });
    expect(univOutcome.status).toBe("awaiting_review");
    await repos.generationRuns.update(univRun1.id, {
      status: "awaiting_review",
      ...(univOutcome.result !== undefined ? { result: univOutcome.result } : {}),
    });
    await observer.syncWorkflowRun(univRun1.id);

    // Verify 4 artifacts created and direct world edit persists through canonical approval!
    const detailAfterUniv = await sessionService.getSessionDetail(userId, created.session.id);
    expect(detailAfterUniv.session.stage).toBe("world_foundation_review");
    const worldArt = must(
      detailAfterUniv.artifacts.find((a) => a.artifactType === "world_foundation"),
      "worldArt",
    );
    const editedWorld = await sessionService.patchArtifact(
      userId,
      created.session.id,
      worldArt.id,
      {
        expectedRevision: worldArt.revision,
        content: { tone: "Edited Dire Maritime Noir" },
        changeSummary: "Custom edited tone before canonical approval",
      },
    );
    expect(editedWorld.artifact.source).toBe("mixed");

    // Approve Universe in executor -> persists EDITED tone + Observer launches Arc!
    const univBeforeApprove = must(
      await repos.universes.findById(conceptApproval.universeId),
      "univBeforeApprove",
    );
    const univRunForApprove = must(
      await repos.generationRuns.findById(univRun1.id),
      "univRunForApprove",
    );
    const univApproveOutcome = await universeExecutor.execute({
      run: univRunForApprove,
      action: "resume",
      resumeData: {
        decision: "approve",
        userId,
        expectedVersion: univBeforeApprove.currentVersion,
      },
      logger,
    });
    expect(univApproveOutcome.status).toBe("approved");
    await repos.generationRuns.update(univRun1.id, { status: "approved", completedAt: new Date() });

    const approvedUniv = must(
      await repos.universes.findById(conceptApproval.universeId),
      "approvedUniv",
    );
    expect(approvedUniv.status).toBe("approved");
    expect(approvedUniv.tone).toBe("Edited Dire Maritime Noir");

    chat.queueStructuredResponse("director.arc-request-prep.v1", {
      universeId: approvedUniv.id,
      name: "Season One: The Sunken Bell",
      concept: "Uncover Tower Four",
      theme: "Truth",
      tone: approvedUniv.tone,
      targetEpisodeCount: 2,
      focusCharacterIds: [],
      constraints: [],
    });
    await observer.syncWorkflowRun(univRun1.id);
    expect(queuedArcJobs).toHaveLength(1);

    const detailArcStart = await sessionService.getSessionDetail(userId, created.session.id);
    expect(detailArcStart.session.stage).toBe("arc_building");
    expect(detailArcStart.session.storyArcId).toBeTruthy();

    // Run Arc workflow -> awaiting_review -> Observer syncs -> Approve Arc -> auto Episode 1 queued!
    const canonicalChars = await repos.characters.listAllByUniverse(approvedUniv.id);
    const char1Id = must(canonicalChars[0], "canonicalChar[0]").id;
    const arcRun = must(
      await repos.generationRuns.findById(
        must(detailArcStart.session.activeGenerationRunId, "activeArcRunId"),
      ),
      "arcRun",
    );

    chat.queueStructuredResponse("arc.narrative-planner.v1", {
      name: "Season One: The Sunken Bell",
      synopsis: "Keepers trace an ancient signal beneath the strait.",
      centralConflict: "Tower Four disrupts navigation.",
      theme: "Truth",
      tone: "Atmospheric",
      stakes: "Shipping fleet survival",
      mainDramaticQuestion: "Who ignited the sunken bell?",
      beginningState: "Signal rings at North Spire.",
      middleState: "Keepers dive Tower Four.",
      endState: "Beacon silenced or mastered.",
      phases: [
        {
          id: "ph_1",
          name: "Rising Mist",
          sequence: 1,
          description: "Discovery.",
          objectives: ["Trace chime"],
        },
      ],
    });
    chat.queueStructuredResponse("arc.character-journeys.v1", {
      characterJourneys: [
        {
          characterId: char1Id,
          startingState: "Guarded",
          arcTrajectory: "Discovers secret",
          keyTurningPoints: ["Finds logbook"],
          intendedEndingState: "Determined",
        },
      ],
    });
    chat.queueStructuredResponse("arc.conflicts-mysteries.v1", {
      primaryAntagonists: ["The Sunken Resonance"],
      secondaryAntagonists: [],
      majorRevelations: ["Orin forged old watch logs."],
      unresolvedPlotThreads: [
        {
          id: "pt_1",
          title: "Submerged Bell",
          description: "Mystery signal",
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
          id: "ms_1",
          title: "Triangulate Tower Four",
          description: "Lock frequency",
          phaseId: "ph_1",
          sequence: 1,
          requiredConditions: [],
          outcomes: ["Chart plotted"],
        },
      ],
    });
    chat.queueStructuredResponse("arc.roadmap-generator.v1", {
      roadmap: [
        {
          id: "rm_1",
          sequence: 1,
          title: "The Phantom Chime",
          premise: "An impossible chime rings across North Spire at midnight.",
          objective: "Triangulate the broadcast bearing.",
          requiredSetup: ["Fog storm"],
          expectedPayoff: "Bearing points beneath Tower Four",
          dependencies: [],
          focusCharacterIds: [char1Id],
          plotThreadIds: ["pt_1"],
          expectedCharacterDevelopment: "Mara trusts her ear over broken gauges.",
          endingType: "cliffhanger",
          estimatedDurationMinutes: 7,
          status: "planned",
        },
        {
          id: "rm_2",
          sequence: 2,
          title: "Below the Narrows",
          premise: "Mara and Orin descend to Tower Four.",
          objective: "Inspect the submerged prism.",
          requiredSetup: ["Dive gear"],
          expectedPayoff: "Uncover Charter sabotage.",
          dependencies: ["rm_1"],
          focusCharacterIds: [char1Id],
          plotThreadIds: ["pt_1"],
          expectedCharacterDevelopment: "Orin confesses.",
          endingType: "reveal",
          estimatedDurationMinutes: 7,
          status: "planned",
        },
      ],
    });
    chat.queueStructuredResponse("arc.validator.v1", { passed: true, issues: [] });

    const arcOutcome = await arcExecutor.execute({ run: arcRun, action: "start", logger });
    expect(arcOutcome.status).toBe("awaiting_review");
    await repos.generationRuns.update(arcRun.id, {
      status: "awaiting_review",
      ...(arcOutcome.result !== undefined ? { result: arcOutcome.result } : {}),
    });
    await observer.syncWorkflowRun(arcRun.id);

    const detailArcReview = await sessionService.getSessionDetail(userId, created.session.id);
    expect(detailArcReview.session.stage).toBe("arc_review");

    const arcId = must(detailArcStart.session.storyArcId, "storyArcId");
    const arcBeforeApprove = must(await repos.storyArcs.findById(arcId), "arcBeforeApprove");
    const arcRunRefresh = must(await repos.generationRuns.findById(arcRun.id), "arcRunRefresh");
    const arcApproveOutcome = await arcExecutor.execute({
      run: arcRunRefresh,
      action: "resume",
      resumeData: { decision: "approve", userId, expectedVersion: arcBeforeApprove.currentVersion },
      logger,
    });
    expect(arcApproveOutcome.status).toBe("approved");
    await repos.generationRuns.update(arcRun.id, { status: "approved", completedAt: new Date() });

    await observer.syncWorkflowRun(arcRun.id);
    // Episode 1 automatically queued with default novel_prose, 7m, 145 WPM without any form!
    expect(queuedEpisodeJobs).toHaveLength(1);
    const detailEpStart = await sessionService.getSessionDetail(userId, created.session.id);
    expect(detailEpStart.session.stage).toBe("episode_building");
    expect(detailEpStart.session.episodeId).toBeTruthy();

    const ep1Id = must(detailEpStart.session.episodeId, "ep1Id");
    const ep1 = must(await repos.episodes.findById(ep1Id), "ep1");
    expect(ep1.format).toBe("novel_prose");
    expect(ep1.durationMinutes).toBe(7);

    // Run Episode 1 workflow -> awaiting_review -> Observer creates episode_draft -> Approve -> completed!
    const epRun = must(
      await repos.generationRuns.findById(
        must(detailEpStart.session.activeGenerationRunId, "activeEpRunId"),
      ),
      "epRun",
    );
    createdUniverseIds.push(ep1.id, arcId);
    const ep1FillerHalf = Array.from({ length: 126 }, () => "foghorn beacon lens signal").join(" ");

    chat.queueStructuredResponse("episode.narrative-state-analyzer.v1", {
      currentPositionSummary: "Keepers at North Spire.",
      openPlotThreads: ["Submerged Bell"],
      characterKnowledgeConstraints: ["Mara does not yet know Orin forged logs."],
      requiredCanonConstraints: ["Resonators fracture above 90s"],
      unresolvedMysteries: ["Source of Phantom Chime"],
    });
    chat.queueStructuredResponse("episode.episode-planner.v1", {
      episodeTitle: "The Phantom Chime",
      synopsis: "Mara locks a phantom bearing during a squall.",
      objective: "Triangulate chime",
      hook: "Bell rings under empty water.",
      emotionalProgression: ["curiosity", "dread"],
      keyBeats: ["Watch begins", "Chime locks"],
      endingType: "cliffhanger",
      endingSummary: "Bearing points straight down.",
    });
    chat.queueStructuredResponse("episode.scene-architect.v1", {
      scenes: [
        {
          id: "sc_1",
          sequence: 1,
          heading: "EXT. NORTH SPIRE — MIDNIGHT",
          locationId: null,
          time: "midnight",
          mood: "tense",
          charactersPresent: [char1Id],
          purpose: "Triangulate chime",
          keyActions: ["Mara adjusts prism"],
          soundDesignHints: ["Foghorn"],
          estimatedWords: 1008,
        },
      ],
      totalEstimatedWords: 1008,
    });
    chat.queueStructuredResponse("episode.scene-writer.v1", {
      schemaVersion: 1,
      outputFormat: "novel_prose",
      episodeTitle: "The Phantom Chime",
      synopsis: "Mara locks a phantom bearing during a squall.",
      narrativePerspective: "third_person_limited",
      tense: "past",
      sections: [
        {
          id: "sc_1",
          sequence: 1,
          heading: "I. North Spire — Midnight",
          locationId: null,
          time: "midnight",
          mood: "tense",
          charactersPresent: [char1Id],
          continuityNotes: ["90s acoustic cap respected"],
          paragraphs: [
            { id: "p1", kind: "narrative", text: ep1FillerHalf, characterIds: [char1Id] },
            { id: "p1b", kind: "narrative", text: ep1FillerHalf, characterIds: [char1Id] },
            {
              id: "p2",
              kind: "dialogue",
              speakerCharacterId: char1Id,
              characterIds: [char1Id],
              text: '"That bearing is locked directly over submerged Tower Four."',
            },
          ],
        },
      ],
    });
    chat.queueStructuredResponse("episode.story-evaluator.v1", {
      schemaVersion: 1,
      overallScore: 8.7,
      dimensionScores: {
        hookStrength: 9,
        narrativeCoherence: 9,
        emotionalImpact: 8.5,
        dialogueQuality: 8.5,
        characterConsistency: 9,
        pacing: 8.5,
        visualizability: 8.5,
        audioSuitability: 9,
        payoff: 8.5,
        continuity: 9,
        originality: 8.5,
        roadmapFulfillment: 9,
      },
      findings: [],
      recommendedRevisions: [],
      passed: true,
      passReason: "High audio-first quality score without continuity issues.",
      wordCountAssessment: {
        targetWordCount: 1015,
        minimumWords: 913,
        maximumWords: 1117,
        actualWords: 1018,
        withinTolerance: true,
      },
    });
    chat.queueStructuredResponse("episode.continuity-checker.v1", {
      schemaVersion: 1,
      passed: true,
      blockerCount: 0,
      warningCount: 0,
      suggestionCount: 0,
      findings: [],
    });
    chat.queueStructuredResponse("memory.memory-extractor.v1", {
      proposals: [
        {
          id: "prop_ep1",
          changeType: "WORLD_EVENT",
          scope: "EPISODE",
          targetEntityType: "Location",
          targetEntityId: null,
          targetEntityLabel: "Tower Four",
          proposal: { summary: "Unauthorized broadcast detected." },
          evidence: [{ sceneId: "sc_1", beatId: "b2" }],
          rationale: "Locked bearing.",
          confidence: 0.9,
          potentialConflicts: [],
          requiresUserApproval: true,
          severity: "suggestion",
          status: "pending",
        },
      ],
    });
    chat.queueStructuredResponse("memory.proposal-validator.v1", {
      proposals: [
        {
          id: "prop_ep1",
          changeType: "WORLD_EVENT",
          scope: "EPISODE",
          targetEntityType: "Location",
          targetEntityId: null,
          targetEntityLabel: "Tower Four",
          proposal: { summary: "Unauthorized broadcast detected." },
          evidence: [{ sceneId: "sc_1", beatId: "b2" }],
          rationale: "Locked bearing.",
          confidence: 0.9,
          potentialConflicts: [],
          requiresUserApproval: true,
          severity: "suggestion",
          status: "pending",
        },
      ],
    });

    const epOutcome = await episodeExecutor.execute({ run: epRun, action: "start", logger });
    expect(epOutcome.status).toBe("awaiting_review");
    await repos.generationRuns.update(epRun.id, { status: "awaiting_review" });
    await observer.syncWorkflowRun(epRun.id);

    const detailEpReview = await sessionService.getSessionDetail(userId, created.session.id);
    expect(detailEpReview.session.stage).toBe("episode_review");
    expect(detailEpReview.activeArtifact?.artifactType).toBe("episode_draft");

    // Approve Episode 1 (without auto-committing proposals: empty approvedProposalIds!)
    const epRefreshed = must(await repos.episodes.findById(ep1.id), "epRefreshed");
    const epRunRefresh = must(await repos.generationRuns.findById(epRun.id), "epRunRefresh");
    const epApproveOutcome = await episodeExecutor.execute({
      run: epRunRefresh,
      action: "resume",
      resumeData: {
        decision: "approve",
        userId,
        expectedVersion: epRefreshed.currentDraftVersion,
        approvedProposalIds: [],
        rejectedProposalIds: [],
        intentionalWarningNotes: {},
      },
      logger,
    });
    expect(epApproveOutcome.status).toBe("approved");
    await repos.generationRuns.update(epRun.id, { status: "approved", completedAt: new Date() });
    await observer.syncWorkflowRun(epRun.id);

    const completedDetail = await sessionService.getSessionDetail(userId, created.session.id);
    expect(completedDetail.session.stage).toBe("completed");
    expect(completedDetail.session.status).toBe("completed");
    expect(completedDetail.analytics.countsByEvent["episode_1_approved"]).toBe(1);

    // Proposals were NOT auto-committed when approvedProposalIds=[]
    const versions = await repos.episodes.listVersions(ep1.id);
    const firstVersion = must(versions[0], "versions[0]");
    const proposalsInDb = await repos.proposedChanges.listByEpisodeVersion(ep1.id, firstVersion.id);
    expect(proposalsInDb.every((p) => p.status === "pending")).toBe(true);

    // 6. Ongoing Story Director asks for episode format once before generating Episode 2 when arc has no default format!
    const dirMsg = await sessionService.addUserMessage(userId, created.session.id, {
      content: "Create the next episode focused on Mara Vance",
      clientMessageId: "dir-ep2",
    });
    chat.queueStructuredResponse("director.story-director.v1", {
      reply: "Starting Episode 2: Below the Narrows focusing on Mara Vance.",
      actionType: "create_next_episode",
      focusCharacterNamesOrIds: [char1Id],
      episodePrompt: "Mara dives to Tower Four.",
    });
    const dirAskRes = await orchestrator.processTurn({
      sessionId: created.session.id,
      userId,
      messageId: dirMsg.messageEntity.id,
    });
    expect(dirAskRes.stage).toBe("completed");
    expect(queuedEpisodeJobs).toHaveLength(1);

    const formatReplyMsg = await sessionService.addUserMessage(userId, created.session.id, {
      content: "Novel-style prose",
      clientMessageId: "dir-ep2-format",
    });
    const dirRes = await orchestrator.processTurn({
      sessionId: created.session.id,
      userId,
      messageId: formatReplyMsg.messageEntity.id,
    });
    expect(dirRes.stage).toBe("episode_building");
    expect(queuedEpisodeJobs).toHaveLength(2);
  });

  it("sanitizes malformed non-UUID sourceMessageId and supersededByDecisionId from LLM outputs when persisting CreationDecision rows in PostgreSQL", async () => {
    const chat = new DeterministicTestChatProvider();
    const orchestrator = new CreativeDirectorOrchestrator({
      chatModel: chat,
      repos,
      uow,
      checkpointer,
      queues: {},
      logger,
    });

    const created = await sessionService.createSession(userId, {
      initialIdea:
        "In a future where human memories can be transferred, a detective investigates stolen memory crimes.",
      clientMessageId: "uuid-sanitize-1",
    });

    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "provide_idea",
      confidence: 0.96,
      summaryForUser: "Rich memory theft concept seed.",
    });
    chat.queueStructuredResponse("director.idea-extractor.v1", {
      titleHint: "Memory Ledger",
      premise:
        "In a future where human memories can be transferred, a detective investigates stolen memory crimes.",
      genre: "Science Fiction Mystery",
      tone: "Tense",
      protagonistConcept: "Detective Linna Sorel",
      centralConflict: "Stolen memories rewrite court evidence.",
      themes: ["Identity"],
      explicitUserConstraints: [],
      delegatedDimensions: [],
      openQuestions: [],
      decisionUpdates: [
        {
          topic: "memory_rules",
          value: "Extracted memories leave a fading neural echo.",
          status: "ai_proposed",
          origin: "ai",
          relatedSections: ["settingHook"],
          sourceMessageId: "msg_1",
          supersededByDecisionId: "memory_old_1",
        },
      ],
    });
    chat.queueStructuredResponse("director.concept-generator.v1", {
      concept: {
        title: "Memory Ledger",
        logline: "A detective audits stolen memories altering murder verdicts.",
        premise:
          "In a future where human memories can be transferred, a detective investigates stolen memory crimes.",
        genre: "Science Fiction Mystery",
        subgenres: ["Investigative Thriller"],
        tone: "Tense",
        targetAudience: null,
        contentBoundaries: { ageRating: null, exclusions: [] },
        settingHook: "State memory clinics",
        protagonistHook: "Detective Linna Sorel",
        centralConflict: "Stolen memories rewrite court evidence.",
        centralMystery: "Who holds the master key?",
        stakes: "Every conviction could unravel.",
        episode1Hook: "She hears her own voice in a victim's extract.",
        themes: ["Identity"],
        targetFormat: null,
        targetDurationMinutes: null,
        targetEpisodeCount: null,
      },
      assistantMessage: "Initial sci-fi memory mystery concept drafted.",
      alternatives: [],
      aiDecisionsProposed: [
        {
          topic: "master_key_twist",
          value: "Linna's own past case was forged inside the registry.",
          status: "ai_proposed",
          origin: "ai",
          relatedSections: ["centralMystery"],
          sourceMessageId: "msg_concept_gen",
          supersededByDecisionId: "memory_prior_concept",
        },
      ],
    });

    const msgId = created.initialMessage.id;
    const turnResult = await orchestrator.processTurn({
      sessionId: created.session.id,
      userId,
      messageId: msgId,
    });
    expect(turnResult.stage).toBe("concept_review");

    // Directly test repository resilience against raw non-UUID strings starting with 'm'
    const decisionRepo = must(repos.creationDecisions, "creationDecisions repo");
    const directSaved = await decisionRepo.upsertMany(created.session.id, [
      {
        topic: "direct_malformed_uuid_test",
        value: "Preserves row cleanly without crashing PG UUID parser",
        status: "ai_proposed",
        origin: "ai",
        relatedSections: ["premise"],
        sourceMessageId: "message_non_uuid",
        supersededByDecisionId: "memory_non_uuid",
      },
    ]);
    expect(directSaved).toHaveLength(1);
    expect(directSaved[0]?.sourceMessageId).toBeNull();
    expect(directSaved[0]?.supersededByDecisionId).toBeNull();

    const persisted = await decisionRepo.listBySession(created.session.id);
    const echoDecision = persisted.find((d) => d.topic === "memory_rules");
    expect(echoDecision?.sourceMessageId).toBe(msgId);
    expect(echoDecision?.supersededByDecisionId).toBeNull();
  });
});

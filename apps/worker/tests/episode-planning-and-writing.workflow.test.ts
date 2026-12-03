import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DeterministicTestChatProvider } from "@story-engine/ai";
import {
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import { EpisodeService, StoryArcService, UniverseService } from "@story-engine/domain";
import { ConflictError, createLogger, hashPassword, ValidationError } from "@story-engine/shared";
import {
  analyzeNarrativeStateStep,
  architectScenesStep,
  createEpisodePlanStep,
  loadEpisodeCanonicalContextStep,
  retrieveEpisodeMemoryStep,
  validateEpisodeRequestStep,
  validateSceneOutlineDeterministic,
} from "../src/workflows/episode-stages/planning.js";
import { renderEpisodeStep, writeEpisodeStep } from "../src/workflows/episode-stages/writing.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";

function generateNarrationText(wordCount: number): string {
  const words = [
    "Harbor",
    "lanterns",
    "flickered",
    "across",
    "salt-washed",
    "basalt",
    "walls",
    "while",
    "signal",
    "keepers",
    "listened",
    "closely.",
  ];
  const out: string[] = [];
  for (let i = 0; i < wordCount; i += 1) {
    out.push(words[i % words.length] ?? "echo");
  }
  return out.join(" ");
}

describe("Episode planning, scene architecture, writing, and multi-format rendering", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const storyArcService = new StoryArcService(repos, uow);
  const episodeService = new EpisodeService(repos, uow);
  const logger = createLogger({ service: "episode-plan-write-test", level: "silent" });

  let userId = "";
  let universeId = "";
  let charId = "";
  let locId = "";
  let arcId = "";
  let rm1Id = "";
  let rm2Id = "";

  beforeAll(async () => {
    await prisma.$connect();
    const user = await repos.users.create({
      email: `ep-stage-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: "Episode Stage Tester",
    });
    userId = user.id;

    const draftUni = await universeService.createDraftUniverse(userId, {
      name: "Saltspire Reach",
      description: "Fogbound lighthouse network",
      premise: "Optical & acoustic signals guide vessels safely home.",
      genre: "Maritime Mystery",
      subgenres: [],
      tone: "Suspenseful",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    });
    const loc = await universeService.createLocation(userId, draftUni.id, {
      name: "Spire Tower",
      description: "Main lighthouse platform",
      region: "North Channel",
      attributes: { notableFeatures: [], hazards: [], audioAmbienceHints: ["Foghorn"] },
      status: "active",
    });
    const ch = await universeService.createCharacter(userId, draftUni.id, {
      name: "Nora Lin",
      aliases: [],
      role: "Signal Warden",
      profile: {
        personalityTraits: ["Calm"],
        motivations: ["Save ships"],
        goals: [],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Clear alto", providerVoiceId: "nora_v1" },
      currentState: {
        locationId: loc.id,
        physicalCondition: "healthy",
        emotionalState: "alert",
        possessions: [],
        injuries: [],
        activeGoals: [],
      },
      status: "active",
    });
    const approvedUni = await universeService.approveUniverse(
      userId,
      draftUni.id,
      draftUni.currentVersion,
    );
    universeId = approvedUni.id;
    charId = ch.id;
    locId = loc.id;

    const arc = await storyArcService.createStoryArc(userId, universeId, {
      name: "Signal Spoofer Arc",
      synopsis: "Uncover counterfeit fog chimes.",
      plan: {
        schemaVersion: 1,
        name: "Signal Spoofer Arc",
        synopsis: "Uncover counterfeit fog chimes.",
        centralConflict: "Smugglers fake lighthouse bells.",
        theme: "Duty",
        tone: "Suspenseful",
        stakes: "Fleet wreck",
        mainDramaticQuestion: "Who owns the rogue bell?",
        primaryAntagonists: [],
        secondaryAntagonists: [],
        beginningState: "First spoof heard",
        middleState: "Cove mapped",
        endState: "Bell silenced",
        phases: [
          {
            id: "ph1",
            name: "Detection",
            sequence: 1,
            description: "First spoof",
            objectives: ["Log bell"],
          },
        ],
        characterJourneys: [],
        milestones: [
          {
            id: "m1",
            title: "Bell Logged",
            description: "Audio capture",
            sequence: 1,
            requiredConditions: [],
            outcomes: ["Fake bearing captured"],
          },
        ],
        majorRevelations: [],
        unresolvedPlotThreads: [],
        roadmap: [
          {
            id: "ep1",
            sequence: 1,
            title: "First False Bell",
            premise: "Nora hears fake chime",
            objective: "Record chime",
            requiredSetup: [],
            expectedPayoff: "Bearing locked",
            dependencies: [],
            focusCharacterIds: [charId],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Suspicion",
            endingType: "reveal",
            estimatedDurationMinutes: 2,
            status: "planned",
          },
          {
            id: "ep2",
            sequence: 2,
            title: "Smuggler Cove",
            premise: "Nora confronts syndicate",
            objective: "Silence fake bell",
            requiredSetup: ["Bearing locked"],
            expectedPayoff: "Arc solved",
            dependencies: ["ep1"],
            focusCharacterIds: [charId],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Resolve",
            endingType: "closure",
            estimatedDurationMinutes: 2,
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
  });

  afterAll(async () => {
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  it("blocks arc-dependent generation with unmet roadmap dependencies and allows valid standalone + satisfied arc runs", async () => {
    const chat = new DeterministicTestChatProvider();
    const deps = { chatModel: chat, repos, uow, logger };

    const ep2 = await episodeService.createEpisode(userId, universeId, {
      storyArcId: arcId,
      roadmapItemId: rm2Id,
      type: "arc_dependent",
      title: "Episode 2 Draft",
      synopsis: "Depends on ep1",
      durationMinutes: 2,
      format: "audio_drama",
    });

    // Blocked when rm1 is still 'planned'
    await expect(
      validateEpisodeRequestStep({
        deps,
        userId,
        universeId,
        episodeId: ep2.id,
        rawRequest: {
          universeId,
          storyArcId: arcId,
          roadmapItemId: rm2Id,
          episodeType: "arc_dependent",
          durationMinutes: 2,
          narrationWordsPerMinute: 145,
          format: "audio_drama",
          prompt: "Nora raids the cove.",
          focusCharacterIds: [charId],
        },
      }),
    ).rejects.toThrow(ConflictError);

    // Reject standalone referencing storyArcId
    await expect(
      validateEpisodeRequestStep({
        deps,
        userId,
        universeId,
        episodeId: ep2.id,
        rawRequest: {
          universeId,
          storyArcId: arcId,
          episodeType: "standalone",
          durationMinutes: 2,
          format: "prose",
          prompt: "Invalid mix",
        },
      }),
    ).rejects.toThrow(ValidationError);

    // Standalone episode succeeds and runs full plan -> write -> render across formats within ±10% WPM
    const standaloneEp = await episodeService.createEpisode(userId, universeId, {
      type: "standalone",
      title: "Midnight Fog Watch",
      synopsis: "Standalone night shift story",
      durationMinutes: 2,
      format: "audio_drama",
    });

    const { request, targets } = await validateEpisodeRequestStep({
      deps,
      userId,
      universeId,
      episodeId: standaloneEp.id,
      rawRequest: {
        universeId,
        episodeType: "standalone",
        durationMinutes: 2,
        narrationWordsPerMinute: 145,
        format: "audio_drama",
        prompt: "Nora tracks a drifting derelict through dense channel mist.",
        focusCharacterIds: [charId],
      },
    });
    expect(targets.targetWordCount).toBe(290); // 2 * 145

    const context = await loadEpisodeCanonicalContextStep({
      deps,
      universeId,
      episodeId: standaloneEp.id,
      request,
    });
    const mem = await retrieveEpisodeMemoryStep({ deps, context, request });

    chat.queueStructuredResponse("episode.narrative-state-analyzer.v1", {
      currentPositionSummary: "Nora is alone on night watch.",
      openPlotThreads: [],
      characterKnowledgeConstraints: ["Nora does not know the derelict's name yet."],
      requiredCanonConstraints: ["Steam & acoustic beacons operate normally."],
      unresolvedMysteries: [],
    });
    const { analysis } = await analyzeNarrativeStateStep({
      deps,
      context,
      request,
      memories: mem.memories,
    });

    chat.queueStructuredResponse("episode.episode-planner.v1", {
      episodeTitle: "Midnight Fog Watch",
      synopsis: "Nora guides a blind drifting schooner safely clear of shoals.",
      objective: "Guide schooner without triggering false bell",
      hook: "A timber hull groans directly beneath North Spire.",
      emotionalProgression: ["watchful", "urgent", "relieved"],
      keyBeats: ["Distress whistle", "Manual lantern relay", "Safe passage"],
      endingType: "closure",
      endingSummary: "Schooner clears the narrows at dawn.",
    });
    const { plan } = await createEpisodePlanStep({
      deps,
      context,
      request,
      targets,
      analysis,
    });

    chat.queueStructuredResponse("episode.scene-architect.v1", {
      scenes: [
        {
          id: "sc_1",
          sequence: 1,
          heading: "EXT. SPIRE TOWER — MIDNIGHT",
          locationId: locId,
          time: "Midnight",
          mood: "Tense",
          charactersPresent: [charId],
          purpose: "Establish storm drift threat",
          keyActions: ["Spot silhouette"],
          soundDesignHints: ["Foghorn"],
          estimatedWords: 290,
        },
      ],
      totalEstimatedWords: 290,
    });
    const { outline } = await architectScenesStep({ deps, context, request, targets, plan });
    expect(validateSceneOutlineDeterministic({ outline, context, targets })).toEqual([]);

    // Queue structured episode hitting ~290 words (within 261..319 band)
    chat.queueStructuredResponse("episode.scene-writer.v1", {
      schemaVersion: 1,
      episodeTitle: "Midnight Fog Watch",
      synopsis: "Nora saves a drifting vessel.",
      format: "audio_drama",
      scenes: [
        {
          id: "sc_1",
          sequence: 1,
          heading: "EXT. SPIRE TOWER — MIDNIGHT",
          locationId: locId,
          environment: "Wave-swept stone platform",
          time: "Midnight",
          mood: "Tense",
          visualDescription: "Mist swallows the outer channel.",
          continuityNotes: ["Keep tower horn undamaged."],
          charactersPresent: [charId],
          soundDesign: ["Harbor foghorn"],
          transition: "Fade out",
          beats: [
            {
              id: "b1",
              type: "sound",
              category: "ambience",
              soundCue: "Steady foghorn echo",
            },
            {
              id: "b2",
              type: "narration",
              text: generateNarrationText(190),
              delivery: "tense",
            },
            {
              id: "b3",
              type: "dialogue",
              speakerCharacterId: charId,
              text: generateNarrationText(100),
              delivery: "urgent",
              emotion: "determined",
            },
          ],
        },
      ],
    });

    const { structuredEpisode } = await writeEpisodeStep({
      deps,
      context,
      request,
      targets,
      analysis,
      plan,
      outline,
    });

    const { renderedEpisode, wordCountAssessment } = renderEpisodeStep({
      structuredEpisode,
      request,
      context,
    });
    expect(renderedEpisode.format).toBe("audio_drama");
    expect(renderedEpisode.text).toContain("NORA LIN [");
    expect(wordCountAssessment.actualWords).toBe(290);
    expect(wordCountAssessment.withinTolerance).toBe(true);

    // Satisfying rm1 lets ep2 pass request validation!
    await repos.storyArcs.updateRoadmapItem(rm1Id, { status: "approved" });
    const ep2Validated = await validateEpisodeRequestStep({
      deps,
      userId,
      universeId,
      episodeId: ep2.id,
      rawRequest: {
        universeId,
        storyArcId: arcId,
        roadmapItemId: rm2Id,
        episodeType: "arc_dependent",
        durationMinutes: 2,
        format: "prose",
        prompt: "Proceed with cove confrontation",
        focusCharacterIds: [charId],
      },
    });
    expect(ep2Validated.request.roadmapItemId).toBe(rm2Id);
  });
});

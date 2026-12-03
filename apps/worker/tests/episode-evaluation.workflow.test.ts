import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DeterministicTestChatProvider } from "@story-engine/ai";
import {
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import { EpisodeService, UniverseService } from "@story-engine/domain";
import { createLogger, hashPassword } from "@story-engine/shared";
import {
  buildRevisionInstructions,
  runDeterministicContinuityChecks,
  runEvaluationAndContinuityPass,
  shouldReviseEpisode,
} from "../src/workflows/episode-stages/evaluation.js";
import {
  loadEpisodeCanonicalContextStep,
  validateEpisodeRequestStep,
} from "../src/workflows/episode-stages/planning.js";
import { renderEpisodeStep } from "../src/workflows/episode-stages/writing.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";

describe("Episode quality evaluation and deterministic/LLM continuity checking", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const episodeService = new EpisodeService(repos, uow);
  const logger = createLogger({ service: "episode-eval-test", level: "silent" });

  let userId = "";
  let universeId = "";
  let aliveCharId = "";
  let deadCharId = "";
  let locId = "";
  let episodeId = "";

  beforeAll(async () => {
    await prisma.$connect();
    const user = await repos.users.create({
      email: `ep-eval-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: "Episode Eval Tester",
    });
    userId = user.id;

    const draftUni = await universeService.createDraftUniverse(userId, {
      name: "Basalt Reach",
      description: "Lighthouse district with strict non-lethal harbor rules.",
      premise: "Lighthouse crews defend ships from reef wreckage.",
      genre: "Mystery",
      subgenres: [],
      tone: "Grounded",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: ["telepathy"] },
    });
    const loc = await universeService.createLocation(userId, draftUni.id, {
      name: "East Watch",
      description: "Stone tower above the shoals",
      region: "Reef Ward",
      attributes: { notableFeatures: [], hazards: [], audioAmbienceHints: [] },
      status: "active",
    });
    const alive = await universeService.createCharacter(userId, draftUni.id, {
      name: "Mara Quinn",
      aliases: [],
      role: "Watchkeeper",
      profile: {
        personalityTraits: ["Precise"],
        motivations: ["Protect crews"],
        goals: [],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Warm mezzo" },
      currentState: {
        locationId: loc.id,
        physicalCondition: "healthy",
        emotionalState: "steady",
        possessions: [],
        injuries: [],
        activeGoals: [],
      },
      status: "active",
    });
    const dead = await universeService.createCharacter(userId, draftUni.id, {
      name: "Captain Vane",
      aliases: [],
      role: "Former Keeper",
      profile: {
        personalityTraits: ["Stern"],
        motivations: ["Duty"],
        goals: [],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Gravel baritone" },
      currentState: {
        locationId: loc.id,
        physicalCondition: "deceased",
        emotionalState: "still",
        possessions: [],
        injuries: [],
        activeGoals: [],
      },
      status: "dead",
    });
    const approvedUni = await universeService.approveUniverse(
      userId,
      draftUni.id,
      draftUni.currentVersion,
    );
    universeId = approvedUni.id;
    locId = loc.id;
    aliveCharId = alive.id;
    deadCharId = dead.id;

    const ep = await episodeService.createEpisode(userId, universeId, {
      type: "standalone",
      title: "The Brass Chronometer",
      synopsis: "Mara examines an unexplained watch bell at East Watch.",
      durationMinutes: 1,
      format: "audio_drama",
    });
    episodeId = ep.id;
  });

  afterAll(async () => {
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  it("flags dead character dialogue, unknown speaker IDs, excluded terms, and word count deviation with concrete evidence", async () => {
    const chat = new DeterministicTestChatProvider();
    const deps = { chatModel: chat, repos, uow, logger };
    const { request } = await validateEpisodeRequestStep({
      deps,
      userId,
      universeId,
      episodeId,
      rawRequest: {
        universeId,
        episodeType: "standalone",
        durationMinutes: 1,
        narrationWordsPerMinute: 145,
        format: "audio_drama",
        prompt: "Mara audits the watch room.",
        focusCharacterIds: [aliveCharId],
      },
    });
    const context = await loadEpisodeCanonicalContextStep({
      deps,
      universeId,
      episodeId,
      request,
    });

    const badStructured = {
      schemaVersion: 1 as const,
      episodeTitle: "The Brass Chronometer",
      synopsis: "Continuity faults everywhere.",
      format: "audio_drama" as const,
      scenes: [
        {
          id: "sc_bad",
          sequence: 1,
          heading: "INT. EAST WATCH — NIGHT",
          locationId: locId,
          environment: "Lantern light",
          time: "Present Night",
          mood: "Eerie",
          visualDescription: "Mist against glass.",
          continuityNotes: [],
          charactersPresent: [aliveCharId, deadCharId],
          soundDesign: [],
          transition: "Cut",
          beats: [
            {
              id: "b_dead",
              type: "dialogue" as const,
              speakerCharacterId: deadCharId,
              text: "I told you to lock the brass chronometer before midnight.",
              delivery: "whispered",
            },
            {
              id: "b_unknown",
              type: "dialogue" as const,
              speakerCharacterId: "ghost_unregistered_99",
              text: "We should use telepathy across the channel.",
            },
          ],
        },
      ],
    };

    const { renderedEpisode, wordCountAssessment } = renderEpisodeStep({
      structuredEpisode: badStructured,
      request,
      context,
    });

    const deterministic = runDeterministicContinuityChecks({
      structuredEpisode: badStructured,
      renderedEpisode,
      wordCountAssessment,
      context,
      request,
    });

    const categories = new Set(deterministic.map((f) => f.category));
    expect(categories.has("character_status_violation")).toBe(true);
    expect(categories.has("dead_or_missing_speaker")).toBe(true);
    expect(categories.has("unknown_speaker")).toBe(true);
    expect(categories.has("content_boundary_violation")).toBe(true);
    expect(categories.has("word_count_deviation")).toBe(true);
    expect(
      deterministic.every((f) => f.evidence.length >= 1 && f.evidence[0]?.sceneId === "sc_bad"),
    ).toBe(true);

    // Flashback scene framing avoids false dead-character blocker
    const flashbackStructured = {
      schemaVersion: 1 as const,
      episodeTitle: "The Brass Chronometer",
      synopsis: "Clean flashback scene.",
      format: "audio_drama" as const,
      scenes: [
        {
          id: "sc_flash",
          sequence: 1,
          heading: "INT. EAST WATCH — FLASHBACK",
          locationId: locId,
          environment: "Warm archival tape",
          time: "Flashback — Five Years Prior",
          mood: "Reflective",
          visualDescription: "Sunlit brass dials.",
          continuityNotes: ["Archival recording playback from Captain Vane."],
          charactersPresent: [aliveCharId, deadCharId],
          soundDesign: ["Tape click"],
          transition: "Cut",
          beats: [
            {
              id: "b_ok",
              type: "dialogue" as const,
              speakerCharacterId: deadCharId,
              text: "Keep the lens polished and the harbor log steady.",
              delivery: "archival recording",
            },
          ],
        },
      ],
    };
    const flashRender = renderEpisodeStep({
      structuredEpisode: flashbackStructured,
      request,
      context,
    });
    const flashFindings = runDeterministicContinuityChecks({
      structuredEpisode: flashbackStructured,
      renderedEpisode: flashRender.renderedEpisode,
      wordCountAssessment: flashRender.wordCountAssessment,
      context,
      request,
    });
    expect(flashFindings.some((f) => f.category === "dead_or_missing_speaker")).toBe(false);
    expect(flashFindings.some((f) => f.category === "character_status_violation")).toBe(false);

    // Full evaluation + continuity pass enforces blocker precedence & max-2 revision bound
    chat.queueStructuredResponse("episode.story-evaluator.v1", {
      schemaVersion: 1,
      overallScore: 8.4,
      dimensionScores: {
        hookStrength: 8,
        narrativeCoherence: 8,
        emotionalImpact: 8,
        dialogueQuality: 8.5,
        characterConsistency: 9,
        pacing: 8,
        visualizability: 8,
        audioSuitability: 9,
        payoff: 8,
        continuity: 7,
        originality: 8.5,
        roadmapFulfillment: 8,
      },
      findings: [],
      recommendedRevisions: ["Tighten pacing slightly."],
      passed: true,
      passReason: "Strong voice clarity.",
      wordCountAssessment,
    });
    chat.queueStructuredResponse("episode.continuity-checker.v1", {
      schemaVersion: 1,
      passed: true,
      blockerCount: 0,
      warningCount: 0,
      suggestionCount: 0,
      findings: [
        {
          id: "llm_1",
          checkType: "llm_assisted",
          category: "knowledge_leak",
          severity: "warning",
          message: "Confirm Mara already checked the harbor log.",
          evidence: [{ sceneId: "sc_bad", beatId: "b_dead" }],
          acknowledgedAsIntentional: false,
        },
      ],
    });

    const combined = await runEvaluationAndContinuityPass({
      deps,
      context,
      request,
      memories: [],
      plan: {
        episodeTitle: "The Brass Chronometer",
        synopsis: "Audit scene",
        objective: "Check chronometer",
        hook: "Chime stops.",
        emotionalProgression: ["curious", "alert"],
        keyBeats: ["Inspect chime"],
        endingType: "reveal",
        endingSummary: "Watch chimes.",
      },
      structuredEpisode: badStructured,
      renderedEpisode,
    });

    // Even though LLM returned passed=true, deterministic blockers force passed=false
    expect(combined.continuityReport.passed).toBe(false);
    expect(combined.continuityReport.blockerCount).toBeGreaterThanOrEqual(4);
    expect(combined.continuityReport.warningCount).toBeGreaterThanOrEqual(1);

    expect(
      shouldReviseEpisode({
        evaluation: combined.evaluation,
        continuityReport: combined.continuityReport,
        wordCountAssessment: combined.wordCountAssessment,
        revisionCount: 0,
        maxRevisions: 2,
      }),
    ).toBe(true);
    expect(
      shouldReviseEpisode({
        evaluation: combined.evaluation,
        continuityReport: combined.continuityReport,
        wordCountAssessment: combined.wordCountAssessment,
        revisionCount: 2,
        maxRevisions: 2,
      }),
    ).toBe(false);

    const instructions = buildRevisionInstructions(combined);
    expect(instructions.some((line) => line.includes("[Continuity Blocker]"))).toBe(true);
  });
});

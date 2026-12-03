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
  runMemoryExtractionSubpipeline,
  validateProposalsDeterministic,
} from "../src/workflows/episode-stages/memory-extraction.js";
import {
  loadEpisodeCanonicalContextStep,
  validateEpisodeRequestStep,
} from "../src/workflows/episode-stages/planning.js";
import { renderEpisodeStep } from "../src/workflows/episode-stages/writing.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";

describe("Independent story memory extraction and proposal validation", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const episodeService = new EpisodeService(repos, uow);
  const logger = createLogger({ service: "memory-extraction-test", level: "silent" });

  let userId = "";
  let universeId = "";
  let charId = "";
  let deadCharId = "";
  let locId = "";
  let episodeId = "";

  beforeAll(async () => {
    await prisma.$connect();
    const user = await repos.users.create({
      email: `mem-ext-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: "Memory Extractor Tester",
    });
    userId = user.id;

    const draftUni = await universeService.createDraftUniverse(userId, {
      name: "Tidewall Reach",
      description: "Coastal watchtowers guarding deep kelp passages.",
      premise: "Signals protect merchants.",
      genre: "Drama",
      subgenres: [],
      tone: "Measured",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    });
    const loc = await universeService.createLocation(userId, draftUni.id, {
      name: "Kelp Pier",
      description: "Dock below the west wall",
      region: "West Harbor",
      attributes: { notableFeatures: [], hazards: [], audioAmbienceHints: [] },
      status: "active",
    });
    const ch = await universeService.createCharacter(userId, draftUni.id, {
      name: "Sera Holt",
      aliases: [],
      role: "Archivist",
      profile: {
        personalityTraits: ["Observant"],
        motivations: ["Preserve logs"],
        goals: [],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Measured alto" },
      currentState: {
        locationId: loc.id,
        physicalCondition: "healthy",
        emotionalState: "focused",
        possessions: [],
        injuries: [],
        activeGoals: [],
      },
      status: "active",
    });
    const dead = await universeService.createCharacter(userId, draftUni.id, {
      name: "Old Fen",
      aliases: [],
      role: "Late Harbormaster",
      profile: {
        personalityTraits: ["Blunt"],
        motivations: ["Order"],
        goals: [],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Raspy tenor" },
      currentState: {
        locationId: loc.id,
        physicalCondition: "deceased",
        emotionalState: "gone",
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
    charId = ch.id;
    deadCharId = dead.id;

    const ep = await episodeService.createEpisode(userId, universeId, {
      type: "standalone",
      title: "The Kelp Manifest",
      synopsis: "Sera finds a brass cipher key hidden under Kelp Pier.",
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

  it("extracts pending proposals with evidence, flags invalid/conflicting transitions conservatively, and never mutates canon", async () => {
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
        prompt: "Sera discovers a brass cipher key under the loose plank.",
        focusCharacterIds: [charId],
      },
    });
    const context = await loadEpisodeCanonicalContextStep({
      deps,
      universeId,
      episodeId,
      request,
    });

    const structuredEpisode = {
      schemaVersion: 1 as const,
      episodeTitle: "The Kelp Manifest",
      synopsis: "Sera unlocks the harbor vault record.",
      format: "audio_drama" as const,
      scenes: [
        {
          id: "sc_pier",
          sequence: 1,
          heading: "EXT. KELP PIER — DAWN",
          locationId: locId,
          environment: "Damp cedar boards",
          time: "Dawn",
          mood: "Tense",
          visualDescription: "Seagulls wheel above tide pools.",
          continuityNotes: [],
          charactersPresent: [charId],
          soundDesign: ["Pier creak"],
          transition: "Cut",
          beats: [
            {
              id: "b_find",
              type: "dialogue" as const,
              speakerCharacterId: charId,
              text: "This brass cipher carries the old harbormaster crest.",
              delivery: "surprised",
            },
          ],
        },
      ],
    };

    const { renderedEpisode } = renderEpisodeStep({
      structuredEpisode,
      request,
      context,
    });

    const candidateList = [
      {
        id: "prop_1",
        changeType: "CHARACTER_KNOWLEDGE_CHANGE" as const,
        scope: "EPISODE" as const,
        targetEntityType: "Character",
        targetEntityId: charId,
        targetEntityLabel: "Sera Holt",
        proposal: {
          factSummary: "Harbormaster crest matches vault brass cipher",
          knowledgeState: "knows",
          sourceType: "witnessed",
        },
        evidence: [{ sceneId: "sc_pier", beatId: "b_find", quote: "old harbormaster crest" }],
        rationale: "Sera personally inspects the brass cipher crest.",
        confidence: 0.92,
        potentialConflicts: [],
        requiresUserApproval: false, // Intentionally set false to assert extraction enforces true
        severity: "suggestion" as const,
        status: "approved" as const, // Intentionally set approved to assert extraction resets to pending
      },
      // Duplicate of prop_1 should be deduplicated
      {
        id: "prop_1_dup",
        changeType: "CHARACTER_KNOWLEDGE_CHANGE" as const,
        scope: "EPISODE" as const,
        targetEntityType: "Character",
        targetEntityId: charId,
        targetEntityLabel: "Sera Holt",
        proposal: {
          factSummary: "Harbormaster crest matches vault brass cipher",
          knowledgeState: "knows",
          sourceType: "witnessed",
        },
        evidence: [{ sceneId: "sc_pier", beatId: "b_find" }],
        rationale: "Duplicate entry",
        confidence: 0.9,
        potentialConflicts: [],
        requiresUserApproval: true,
        severity: "suggestion" as const,
        status: "pending" as const,
      },
      // Invalid transition against dead character & unknown target
      {
        id: "prop_bad",
        changeType: "CHARACTER_KNOWLEDGE_CHANGE" as const,
        scope: "UNIVERSE" as const,
        targetEntityType: "Character",
        targetEntityId: deadCharId,
        targetEntityLabel: "Old Fen",
        proposal: {
          factSummary: "Knows about modern audit",
          knowledgeState: "knows",
          sourceType: "inferred",
        },
        evidence: [{ sceneId: "sc_missing_ref", beatId: "b_find" }],
        rationale: "Questionable claim",
        confidence: 0.55,
        potentialConflicts: [],
        requiresUserApproval: true,
        severity: "suggestion" as const,
        status: "pending" as const,
      },
    ];

    const preValidated = validateProposalsDeterministic({
      proposals: candidateList,
      context,
      structuredEpisode,
    });
    expect(preValidated).toHaveLength(2); // Duplicate removed
    expect(preValidated[0]?.requiresUserApproval).toBe(true);
    expect(preValidated[0]?.status).toBe("pending");
    expect(preValidated[1]?.scope).toBe("PROPOSED");
    expect(preValidated[1]?.severity).toBe("warning");
    expect(preValidated[1]?.potentialConflicts.length).toBeGreaterThanOrEqual(2);

    // Run full extraction subpipeline
    chat.queueStructuredResponse("memory.memory-extractor.v1", { proposals: candidateList });
    chat.queueStructuredResponse("memory.proposal-validator.v1", { proposals: preValidated });

    const beforeEvents = await repos.canonAndMemory.listCanonicalEvents(universeId);
    const beforeKnowledge = await repos.canonAndMemory.listCharacterKnowledge(universeId);

    const extracted = await runMemoryExtractionSubpipeline({
      deps,
      context,
      request,
      structuredEpisode,
      renderedEpisode,
    });

    expect(extracted.proposals).toHaveLength(2);
    expect(extracted.proposals.every((p) => p.status === "pending" && p.requiresUserApproval)).toBe(
      true,
    );

    // Must never mutate canon directly!
    const afterEvents = await repos.canonAndMemory.listCanonicalEvents(universeId);
    const afterKnowledge = await repos.canonAndMemory.listCharacterKnowledge(universeId);
    expect(afterEvents).toHaveLength(beforeEvents.length);
    expect(afterKnowledge).toHaveLength(beforeKnowledge.length);
  });
});

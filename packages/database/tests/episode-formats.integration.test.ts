import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CANONICAL_EPISODE_FORMAT_IDS,
  LEGACY_EPISODE_FORMAT_IDS,
  type InteractiveFictionOutput,
  type NovelProseOutput,
} from "@story-engine/contracts";
import {
  EpisodeService,
  UniverseService,
  normalizeFormatOutputToStructuredEpisode,
  renderStructuredEpisode,
  validateEpisodeForFormat,
} from "@story-engine/domain";
import { hashPassword } from "@story-engine/shared";
import {
  PrismaUnitOfWork,
  createPrismaClient,
  createRepositoryRegistry,
} from "../src/index.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";

describe("PostgreSQL persistence integration for multi-format episodes", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const episodeService = new EpisodeService(repos, uow);

  let userId = "";
  let universeId = "";

  beforeAll(async () => {
    await prisma.$connect();
    const user = await repos.users.create({
      email: `db-formats-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: "DB Format Tester",
    });
    userId = user.id;

    const draft = await universeService.createDraftUniverse(userId, {
      name: "Format Vault Universe",
      description: "Verifies Prisma enum and JSONB round-trips.",
      premise: "Lighthouse keepers guard basalt channels.",
      genre: "Mystery",
      subgenres: [],
      tone: "Suspenseful",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    });
    const approved = await universeService.approveUniverse(userId, draft.id, draft.currentVersion);
    universeId = approved.id;
  });

  afterAll(async () => {
    if (userId) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  it("persists and reloads all 7 canonical formats, legacy aliases, formatPayload, and formatValidation in Postgres", async () => {
    for (const fmt of [...CANONICAL_EPISODE_FORMAT_IDS, ...LEGACY_EPISODE_FORMAT_IDS]) {
      const created = await episodeService.createEpisode(userId, universeId, {
        type: "standalone",
        title: `DB Format ${fmt}`,
        synopsis: "Testing Prisma enum persistence.",
        durationMinutes: 5,
        outputFormat: fmt,
      });

      expect(created.format).toBe(fmt);
      expect(created.outputFormat).toBe(fmt);

      const loaded = await repos.episodes.findById(created.id);
      expect(loaded?.format).toBe(fmt);
      expect(loaded?.outputFormat).toBe(fmt);
    }

    // Round-trip rich formatPayload + formatValidation on novel_prose and interactive_fiction
    const novelEp = await episodeService.createEpisode(userId, universeId, {
      type: "standalone",
      title: "Novel DB Roundtrip",
      synopsis: "Tests novel_prose JSONB payload persistence.",
      durationMinutes: 3,
      outputFormat: "novel_prose",
    });

    const novelRaw: NovelProseOutput = {
      schemaVersion: 1,
      outputFormat: "novel_prose",
      episodeTitle: novelEp.title,
      synopsis: novelEp.synopsis,
      narrativePerspective: "third_person_limited",
      tense: "past",
      sections: [
        {
          id: "sec_1",
          sequence: 1,
          heading: "Chapter 1",
          locationId: null,
          time: "Night",
          mood: "Tense",
          charactersPresent: [],
          continuityNotes: [],
          paragraphs: [
            {
              id: "p_1",
              kind: "narrative",
              text: "Rain lashed the curved lantern panes above the harbor shoals.",
              characterIds: [],
            },
          ],
        },
      ],
    };
    const novelStructured = normalizeFormatOutputToStructuredEpisode({
      rawOutput: novelRaw,
      outputFormat: "novel_prose",
    });
    const novelRendered = renderStructuredEpisode(novelStructured);
    const novelValidation = validateEpisodeForFormat(novelStructured, "novel_prose");

    const v1 = await repos.episodes.createVersion({
      episodeId: novelEp.id,
      version: 1,
      structuredContent: novelStructured,
      renderedContent: novelRendered.text,
      wordCount: novelRendered.totalWordCount,
      narrationWordCount: novelRendered.narrationWordCount,
      generationRunId: null,
      qualityEvaluation: {
        schemaVersion: 1,
        overallScore: 8.8,
        dimensionScores: {
          hookStrength: 9,
          narrativeCoherence: 9,
          emotionalImpact: 8.5,
          dialogueQuality: 8.5,
          characterConsistency: 9,
          pacing: 9,
          visualizability: 8.5,
          audioSuitability: 9,
          payoff: 9,
          continuity: 9,
          originality: 8.5,
          roadmapFulfillment: 9,
        },
        findings: [],
        recommendedRevisions: [],
        passed: true,
        passReason: "Valid novel prose.",
        wordCountAssessment: {
          targetWordCount: 300,
          actualWords: novelRendered.narrationWordCount,
          minimumWords: 240,
          maximumWords: 360,
          withinTolerance: true,
        },
        formatValidation: novelValidation,
      },
      continuityReport: {
        schemaVersion: 1,
        passed: true,
        blockerCount: 0,
        warningCount: 0,
        suggestionCount: 0,
        findings: [],
      },
      isPublished: false,
      createdBy: userId,
      changeSummary: "Initial novel_prose draft",
    });

    const reloadedNovelVer = await repos.episodes.findVersionById(v1.id);
    expect(reloadedNovelVer?.structuredContent.outputFormat).toBe("novel_prose");
    expect(reloadedNovelVer?.structuredContent.formatPayload?.outputFormat).toBe("novel_prose");
    expect(reloadedNovelVer?.qualityEvaluation?.formatValidation?.format).toBe("novel_prose");
    expect(reloadedNovelVer?.qualityEvaluation?.formatValidation?.passed).toBe(true);

    // Interactive fiction round-trip
    const ifEp = await episodeService.createEpisode(userId, universeId, {
      type: "standalone",
      title: "Interactive DB Roundtrip",
      synopsis: "Tests interactive_fiction graph JSONB persistence.",
      durationMinutes: 4,
      outputFormat: "interactive_fiction",
    });
    const ifRaw: InteractiveFictionOutput = {
      schemaVersion: 1,
      outputFormat: "interactive_fiction",
      episodeTitle: ifEp.title,
      synopsis: ifEp.synopsis,
      startNodeId: "node_1",
      initialState: { keyFound: false },
      canonAnchors: ["Counterfeit chime traces to Tower Four."],
      nodes: [
        {
          id: "node_1",
          sequence: 1,
          title: "Watch Gallery",
          locationId: null,
          time: "Midnight",
          mood: "Tense",
          charactersPresent: [],
          continuityNotes: [],
          narrativeText: "Two switches await beside the shutter lever.",
          stateChanges: {},
          isEnding: false,
          choices: [
            {
              id: "c_1",
              label: "Inspect brass key",
              targetNodeId: "node_2",
              consequenceSummary: "Opens lower vault.",
              stateEffects: { keyFound: true },
              isCanonPath: true,
            },
          ],
        },
        {
          id: "node_2",
          sequence: 2,
          title: "Vault Unlocked",
          locationId: null,
          time: "Midnight",
          mood: "Resolved",
          charactersPresent: [],
          continuityNotes: [],
          narrativeText: "The logbook confirms Tower Four's bearing.",
          stateChanges: { keyFound: true },
          isEnding: true,
          endingType: "canon_continuation",
          choices: [],
        },
      ],
    };
    const ifStructured = normalizeFormatOutputToStructuredEpisode({
      rawOutput: ifRaw,
      outputFormat: "interactive_fiction",
    });
    const ifRendered = renderStructuredEpisode(ifStructured);
    const ifVer = await repos.episodes.createVersion({
      episodeId: ifEp.id,
      version: 1,
      structuredContent: ifStructured,
      renderedContent: ifRendered.text,
      wordCount: ifRendered.totalWordCount,
      narrationWordCount: ifRendered.narrationWordCount,
      generationRunId: null,
      qualityEvaluation: null,
      continuityReport: null,
      isPublished: false,
      createdBy: userId,
      changeSummary: "Initial interactive_fiction draft",
    });

    const reloadedIfVer = await repos.episodes.findVersionById(ifVer.id);
    expect(reloadedIfVer?.structuredContent.formatPayload?.outputFormat).toBe("interactive_fiction");
    if (reloadedIfVer?.structuredContent.formatPayload?.outputFormat === "interactive_fiction") {
      expect(reloadedIfVer.structuredContent.formatPayload.startNodeId).toBe("node_1");
      expect(reloadedIfVer.structuredContent.formatPayload.nodes).toHaveLength(2);
    }
  });
});

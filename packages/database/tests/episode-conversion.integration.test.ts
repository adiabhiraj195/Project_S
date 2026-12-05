import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OutputFormat, StructuredEpisode } from "@story-engine/contracts";
import {
  createPgPool,
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import { EpisodeConversionService, EpisodeService } from "@story-engine/domain";

const databaseUrl =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";

function sampleStructured(format: OutputFormat): StructuredEpisode {
  return {
    schemaVersion: 1,
    episodeTitle: "Tidewall Watch",
    synopsis: "Keepers verify the Tower Four bearing.",
    format,
    outputFormat: format,
    scenes: [
      {
        id: "sc_1",
        sequence: 1,
        heading: "North Spire Gallery",
        locationId: null,
        environment: "Storm turret",
        time: "Night",
        mood: "Tense",
        visualDescription: "Rotating beacon prisms.",
        continuityNotes: [],
        charactersPresent: ["char_cora", "char_maren"],
        beats: [
          {
            id: "b_1",
            type: "narration",
            text: "Cora adjusted the brass calipers while rain pounded the tower glass.",
          },
        ],
        soundDesign: [],
        transition: "cut",
      },
    ],
  };
}

describe("database integration: episode format conversion & lineage", () => {
  const pool = createPgPool(databaseUrl);
  const prisma = createPrismaClient(databaseUrl);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const episodeService = new EpisodeService(repos, uow);
  const conversionService = new EpisodeConversionService(repos, uow);
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    await pool.query("SELECT 1");
  });

  afterAll(async () => {
    for (const userId of createdUserIds) {
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
    await pool.end();
  });

  it("persists alternate format versions, blocks duplicate active conversions at DB level, supports parallel formats & lineage chaining", async () => {
    const user = await repos.users.create({
      email: `conv-db-${randomUUID()}@example.com`,
      passwordHash: "hash",
      displayName: "Conversion Tester",
    });
    createdUserIds.push(user.id);

    const universe = await repos.universes.create({
      ownerId: user.id,
      name: "Tidewall DB",
      slug: `tidewall-${randomUUID().slice(0, 8)}`,
      description: "Lighthouse archipelago testing conversion persistence",
      premise: "Lighthouse acoustic mystery",
      genre: "Mystery",
      subgenres: [],
      tone: "Atmospheric",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
      worldOverview: "Fogbound sea stacks",
      geographySummary: "Basalt channel",
      historyAndTimeline: { summary: "Built after first dead tide.", eras: [] },
      societyAndCulture: "Watch keepers",
      factions: [],
      powerOrTechSystems: { overview: "Optical acoustics", limitations: [], costs: [] },
      centralConflicts: [],
      centralMysteries: [],
      status: "approved",
      currentVersion: 1,
      isSample: false,
    });

    const episode = await episodeService.createEpisode(user.id, universe.id, {
      title: "Echoes Across the Narrows",
      synopsis: "Cora and Maren confirm the counterfeit bearing.",
      type: "standalone",
      durationMinutes: 5,
      format: "novel_prose",
      outputFormat: "novel_prose",
    });

    const v1 = await repos.episodes.createVersion({
      episodeId: episode.id,
      version: 1,
      outputFormat: "novel_prose",
      structuredContent: sampleStructured("novel_prose"),
      renderedContent: "Cora locked the Tower Four bearing while Maren sealed the cylinder.",
      wordCount: 12,
      narrationWordCount: 12,
      generationRunId: null,
      generationStatus: "completed",
      reviewStatus: "approved",
      qualityEvaluation: null,
      continuityReport: null,
      isPublished: true,
      createdBy: user.id,
      changeSummary: "Initial approved novel prose",
    });

    await repos.episodes.update(episode.id, {
      status: "published",
      publishedVersionId: v1.id,
      currentDraftVersion: 1,
    });

    // Request conversion -> screenplay
    const convScreenplay = await conversionService.requestFormatConversion({
      userId: user.id,
      episodeId: episode.id,
      input: { sourceVersionId: v1.id, targetFormat: "screenplay" },
    });
    expect(convScreenplay.version.sourceVersionId).toBe(v1.id);
    expect(convScreenplay.version.outputFormat).toBe("screenplay");
    expect(convScreenplay.version.generationStatus).toBe("queued");

    // Partial unique index must prevent second concurrent screenplay conversion even directly at DB level
    await expect(
      prisma.episodeVersion.create({
        data: {
          episodeId: episode.id,
          version: 99,
          outputFormat: "screenplay",
          sourceVersionId: v1.id,
          sourceFormat: "novel_prose",
          generationStatus: "queued",
          reviewStatus: "pending_review",
          structuredContent: {},
          renderedContent: "dup",
          wordCount: 1,
          narrationWordCount: 1,
          createdBy: user.id,
        },
      }),
    ).rejects.toThrow();

    // Concurrent conversion requests for DIFFERENT target formats allocate distinct sequential versions safely
    const [audioConv, stageConv] = await Promise.all([
      conversionService.requestFormatConversion({
        userId: user.id,
        episodeId: episode.id,
        input: { sourceVersionId: v1.id, targetFormat: "audio_drama" },
      }),
      conversionService.requestFormatConversion({
        userId: user.id,
        episodeId: episode.id,
        input: { sourceVersionId: v1.id, targetFormat: "stage_play" },
      }),
    ]);
    expect(new Set([convScreenplay.version.version, audioConv.version.version, stageConv.version.version]).size).toBe(3);

    // Complete & approve screenplay v2 with StoryPreservationReport
    if (!repos.episodes.updateVersion) {
      throw new Error("Expected updateVersion to be implemented on PrismaEpisodeRepository.");
    }
    await repos.episodes.updateVersion(convScreenplay.version.id, {
      generationStatus: "completed",
      reviewStatus: "pending_review",
      structuredContent: sampleStructured("screenplay"),
      renderedContent: "INT. NORTH SPIRE - NIGHT\nCORA locks Tower Four.",
      storyPreservationReport: {
        schemaVersion: 1,
        sourceVersionId: v1.id,
        sourceFormat: "novel_prose",
        targetFormat: "screenplay",
        preservationScore: 9.5,
        passed: true,
        blockerCount: 0,
        warningCount: 0,
        suggestionCount: 0,
        summary: "All canon beats preserved cleanly.",
        findings: [],
      },
    });

    const approved = await conversionService.reviewConvertedVersion({
      userId: user.id,
      episodeId: episode.id,
      versionId: convScreenplay.version.id,
      input: { decision: "approve", comment: "Ready for table read", intentionalWarningNotes: {} },
    });
    expect(approved.version.reviewStatus).toBe("approved");
    expect(approved.version.approvedBy).toBe(user.id);
    expect(approved.version.approvedAt).toBeInstanceOf(Date);
    expect(approved.version.isPublished).toBe(false);

    // Chain approved screenplay -> audiobook_narration
    const chained = await conversionService.requestFormatConversion({
      userId: user.id,
      episodeId: episode.id,
      input: { sourceVersionId: convScreenplay.version.id, targetFormat: "audiobook_narration" },
    });
    expect(chained.version.sourceVersionId).toBe(convScreenplay.version.id);
    expect(chained.version.sourceFormat).toBe("screenplay");
    expect(chained.version.outputFormat).toBe("audiobook_narration");

    // Verify canonical episode & v1 untouched and all 5 versions retrievable
    const persistedEp = await repos.episodes.findById(episode.id);
    const allVersions = await repos.episodes.listVersions(episode.id);
    expect(persistedEp?.publishedVersionId).toBe(v1.id);
    expect(persistedEp?.status).toBe("published");
    expect(persistedEp?.outputFormat).toBe("novel_prose");
    expect(allVersions).toHaveLength(5);
    expect(allVersions.find((v) => v.id === v1.id)?.isPublished).toBe(true);
  });
});

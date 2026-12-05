import type { ContinuityReport, OutputFormat } from "@story-engine/contracts";
import type {
  EpisodeEntity,
  EpisodeRepository,
  EpisodeVersionEntity,
  PaginatedResult,
  PaginationParams,
  PlaybackProgressEntity,
} from "@story-engine/domain";
import { Prisma, type Episode, type EpisodeVersion, type PlaybackProgress } from "../client.js";
import {
  asRecord,
  parseContinuityReport,
  parseQualityEvaluation,
  parseStoryPreservationReport,
  parseStructuredEpisode,
  toInputJson,
  type DbClient,
} from "./mappers.js";

function mapEpisode(row: Episode): EpisodeEntity {
  return {
    id: row.id,
    universeId: row.universeId,
    storyArcId: row.storyArcId,
    roadmapItemId: row.roadmapItemId,
    type: row.type,
    title: row.title,
    synopsis: row.synopsis,
    durationMinutes: row.durationMinutes,
    narrationWordsPerMinute: row.narrationWordsPerMinute,
    format: row.format,
    outputFormat: row.format,
    status: row.status,
    currentDraftVersion: row.currentDraftVersion,
    publishedVersionId: row.publishedVersionId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapEpisodeVersion(
  row: EpisodeVersion,
  fallbackTitle: string,
): EpisodeVersionEntity {
  const effectiveFormat = row.outputFormat;
  const structured = parseStructuredEpisode(row.structuredContent, fallbackTitle, effectiveFormat);
  return {
    id: row.id,
    episodeId: row.episodeId,
    version: row.version,
    outputFormat: effectiveFormat,
    sourceVersionId: row.sourceVersionId,
    sourceFormat: row.sourceFormat,
    structuredContent: structured,
    renderedContent: row.renderedContent,
    wordCount: row.wordCount,
    narrationWordCount: row.narrationWordCount,
    generationRunId: row.generationRunId,
    generationStatus: row.generationStatus,
    reviewStatus:
      row.isPublished && row.reviewStatus === "pending_review" ? "approved" : row.reviewStatus,
    qualityEvaluation: parseQualityEvaluation(row.qualityEvaluation),
    continuityReport: parseContinuityReport(row.continuityReport),
    storyPreservationReport: parseStoryPreservationReport(row.storyPreservationReport),
    isPublished: row.isPublished,
    createdBy: row.createdBy,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt,
    reviewComment: row.reviewComment,
    changeSummary: row.changeSummary,
    generationMetadata: asRecord(row.generationMetadata),
    createdAt: row.createdAt,
  };
}

function mapPlayback(row: PlaybackProgress): PlaybackProgressEntity {
  return {
    id: row.id,
    userId: row.userId,
    episodeId: row.episodeId,
    episodeVersionId: row.episodeVersionId,
    positionSeconds: row.positionSeconds,
    completed: row.completed,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PrismaEpisodeRepository implements EpisodeRepository {
  constructor(private readonly db: DbClient) {}

  async create(
    input: Omit<EpisodeEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<EpisodeEntity> {
    const row = await this.db.episode.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        universeId: input.universeId,
        storyArcId: input.storyArcId,
        roadmapItemId: input.roadmapItemId,
        type: input.type,
        title: input.title,
        synopsis: input.synopsis,
        durationMinutes: input.durationMinutes,
        narrationWordsPerMinute: input.narrationWordsPerMinute,
        format: input.format,
        status: input.status,
        currentDraftVersion: input.currentDraftVersion,
        publishedVersionId: input.publishedVersionId,
      },
    });
    return mapEpisode(row);
  }

  async findById(id: string): Promise<EpisodeEntity | null> {
    const row = await this.db.episode.findUnique({ where: { id } });
    return row ? mapEpisode(row) : null;
  }

  async listByUniverse(
    universeId: string,
    pagination: PaginationParams & { storyArcId?: string },
  ): Promise<PaginatedResult<EpisodeEntity>> {
    const rows = await this.db.episode.findMany({
      where: {
        universeId,
        status: { not: "archived" },
        ...(pagination.storyArcId ? { storyArcId: pagination.storyArcId } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: pagination.limit + 1,
      ...(pagination.cursor ? { cursor: { id: pagination.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > pagination.limit;
    const sliced = hasMore ? rows.slice(0, pagination.limit) : rows;
    return {
      items: sliced.map(mapEpisode),
      hasMore,
      nextCursor: hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null,
    };
  }

  async update(id: string, data: Partial<EpisodeEntity>): Promise<EpisodeEntity> {
    const row = await this.db.episode.update({
      where: { id },
      data: {
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.synopsis !== undefined ? { synopsis: data.synopsis } : {}),
        ...(data.durationMinutes !== undefined ? { durationMinutes: data.durationMinutes } : {}),
        ...(data.narrationWordsPerMinute !== undefined
          ? { narrationWordsPerMinute: data.narrationWordsPerMinute }
          : {}),
        ...(data.format !== undefined ? { format: data.format } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.currentDraftVersion !== undefined
          ? { currentDraftVersion: data.currentDraftVersion }
          : {}),
        ...(data.publishedVersionId !== undefined
          ? { publishedVersionId: data.publishedVersionId }
          : {}),
      },
    });
    return mapEpisode(row);
  }

  async updateDraftWithConcurrency(
    id: string,
    expectedDraftVersion: number,
    data: Partial<Omit<EpisodeEntity, "id" | "universeId" | "createdAt" | "updatedAt">>,
  ): Promise<EpisodeEntity | null> {
    const result = await this.db.episode.updateMany({
      where: { id, currentDraftVersion: expectedDraftVersion },
      data: {
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.synopsis !== undefined ? { synopsis: data.synopsis } : {}),
        ...(data.durationMinutes !== undefined ? { durationMinutes: data.durationMinutes } : {}),
        ...(data.format !== undefined ? { format: data.format } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.currentDraftVersion !== undefined
          ? { currentDraftVersion: data.currentDraftVersion }
          : {}),
        ...(data.publishedVersionId !== undefined
          ? { publishedVersionId: data.publishedVersionId }
          : {}),
      },
    });
    if (result.count === 0) return null;
    return this.findById(id);
  }

  async createVersion(
    input: Omit<EpisodeVersionEntity, "id" | "createdAt"> & { id?: string },
  ): Promise<EpisodeVersionEntity> {
    const resolvedOutputFormat =
      input.outputFormat ??
      input.structuredContent.outputFormat ??
      input.structuredContent.format;
    const resolvedReviewStatus =
      input.reviewStatus ?? (input.isPublished ? "approved" : "pending_review");
    const resolvedApprovedAt =
      input.approvedAt !== undefined
        ? input.approvedAt
        : input.isPublished
          ? new Date()
          : null;

    const row = await this.db.episodeVersion.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        episodeId: input.episodeId,
        version: input.version,
        outputFormat: resolvedOutputFormat,
        ...(input.sourceVersionId !== undefined ? { sourceVersionId: input.sourceVersionId } : {}),
        ...(input.sourceFormat !== undefined ? { sourceFormat: input.sourceFormat } : {}),
        structuredContent: toInputJson(input.structuredContent),
        renderedContent: input.renderedContent,
        wordCount: input.wordCount,
        narrationWordCount: input.narrationWordCount,
        generationRunId: input.generationRunId,
        generationStatus: input.generationStatus ?? "completed",
        reviewStatus: resolvedReviewStatus,
        ...(input.qualityEvaluation
          ? { qualityEvaluation: toInputJson(input.qualityEvaluation) }
          : {}),
        ...(input.continuityReport
          ? { continuityReport: toInputJson(input.continuityReport) }
          : {}),
        ...(input.storyPreservationReport
          ? { storyPreservationReport: toInputJson(input.storyPreservationReport) }
          : {}),
        isPublished: input.isPublished,
        createdBy: input.createdBy,
        ...(input.approvedBy !== undefined ? { approvedBy: input.approvedBy } : {}),
        approvedAt: resolvedApprovedAt,
        ...(input.reviewComment !== undefined ? { reviewComment: input.reviewComment } : {}),
        changeSummary: input.changeSummary,
        ...(input.generationMetadata !== undefined
          ? { generationMetadata: toInputJson(input.generationMetadata) }
          : {}),
      },
    });
    return mapEpisodeVersion(row, input.structuredContent.episodeTitle);
  }

  async updateVersion(
    versionId: string,
    data: Partial<Omit<EpisodeVersionEntity, "id" | "episodeId" | "version" | "createdAt">>,
  ): Promise<EpisodeVersionEntity> {
    const row = await this.db.episodeVersion.update({
      where: { id: versionId },
      data: {
        ...(data.outputFormat !== undefined ? { outputFormat: data.outputFormat } : {}),
        ...(data.sourceVersionId !== undefined ? { sourceVersionId: data.sourceVersionId } : {}),
        ...(data.sourceFormat !== undefined ? { sourceFormat: data.sourceFormat } : {}),
        ...(data.structuredContent !== undefined
          ? { structuredContent: toInputJson(data.structuredContent) }
          : {}),
        ...(data.renderedContent !== undefined ? { renderedContent: data.renderedContent } : {}),
        ...(data.wordCount !== undefined ? { wordCount: data.wordCount } : {}),
        ...(data.narrationWordCount !== undefined
          ? { narrationWordCount: data.narrationWordCount }
          : {}),
        ...(data.generationRunId !== undefined ? { generationRunId: data.generationRunId } : {}),
        ...(data.generationStatus !== undefined
          ? { generationStatus: data.generationStatus }
          : {}),
        ...(data.reviewStatus !== undefined ? { reviewStatus: data.reviewStatus } : {}),
        ...(data.qualityEvaluation !== undefined
          ? {
              qualityEvaluation:
                data.qualityEvaluation === null
                  ? Prisma.DbNull
                  : toInputJson(data.qualityEvaluation),
            }
          : {}),
        ...(data.continuityReport !== undefined
          ? {
              continuityReport:
                data.continuityReport === null
                  ? Prisma.DbNull
                  : toInputJson(data.continuityReport),
            }
          : {}),
        ...(data.storyPreservationReport !== undefined
          ? {
              storyPreservationReport:
                data.storyPreservationReport === null
                  ? Prisma.DbNull
                  : toInputJson(data.storyPreservationReport),
            }
          : {}),
        ...(data.isPublished !== undefined ? { isPublished: data.isPublished } : {}),
        ...(data.approvedBy !== undefined ? { approvedBy: data.approvedBy } : {}),
        ...(data.approvedAt !== undefined ? { approvedAt: data.approvedAt } : {}),
        ...(data.reviewComment !== undefined ? { reviewComment: data.reviewComment } : {}),
        ...(data.changeSummary !== undefined ? { changeSummary: data.changeSummary } : {}),
        ...(data.generationMetadata !== undefined
          ? { generationMetadata: toInputJson(data.generationMetadata) }
          : {}),
      },
      include: { episode: { select: { title: true, format: true } } },
    });
    return mapEpisodeVersion(row, row.episode.title);
  }

  async findActiveConversionVersion(
    episodeId: string,
    targetFormat: OutputFormat,
  ): Promise<EpisodeVersionEntity | null> {
    const row = await this.db.episodeVersion.findFirst({
      where: {
        episodeId,
        outputFormat: targetFormat,
        sourceVersionId: { not: null },
        generationStatus: { in: ["queued", "generating", "validating", "evaluating"] },
      },
      orderBy: { createdAt: "desc" },
      include: { episode: { select: { title: true, format: true } } },
    });
    return row ? mapEpisodeVersion(row, row.episode.title) : null;
  }

  async allocateNextVersionNumber(episodeId: string): Promise<number> {
    await this.db.$executeRaw(
      Prisma.sql`SELECT "id" FROM "episodes" WHERE "id" = ${episodeId}::uuid FOR UPDATE`,
    );
    const agg = await this.db.episodeVersion.aggregate({
      where: { episodeId },
      _max: { version: true },
    });
    return (agg._max.version ?? 0) + 1;
  }

  async findVersionById(versionId: string): Promise<EpisodeVersionEntity | null> {
    const row = await this.db.episodeVersion.findUnique({
      where: { id: versionId },
      include: { episode: { select: { title: true, format: true } } },
    });
    return row ? mapEpisodeVersion(row, row.episode.title) : null;
  }

  async findVersionByNumber(
    episodeId: string,
    version: number,
  ): Promise<EpisodeVersionEntity | null> {
    const row = await this.db.episodeVersion.findUnique({
      where: { episodeId_version: { episodeId, version } },
      include: { episode: { select: { title: true, format: true } } },
    });
    return row ? mapEpisodeVersion(row, row.episode.title) : null;
  }

  async listVersions(episodeId: string): Promise<EpisodeVersionEntity[]> {
    const rows = await this.db.episodeVersion.findMany({
      where: { episodeId },
      orderBy: { version: "desc" },
      include: { episode: { select: { title: true, format: true } } },
    });
    return rows.map((row) => mapEpisodeVersion(row, row.episode.title));
  }

  async markVersionPublished(
    versionId: string,
    continuityReport?: ContinuityReport | null,
  ): Promise<EpisodeVersionEntity> {
    const row = await this.db.episodeVersion.update({
      where: { id: versionId },
      data: {
        isPublished: true,
        reviewStatus: "approved",
        generationStatus: "completed",
        approvedAt: new Date(),
        ...(continuityReport !== undefined
          ? { continuityReport: toInputJson(continuityReport ?? {}) }
          : {}),
      },
      include: { episode: { select: { title: true, format: true } } },
    });
    return mapEpisodeVersion(row, row.episode.title);
  }

  async getPlaybackProgress(
    userId: string,
    episodeId: string,
    episodeVersionId?: string,
  ): Promise<PlaybackProgressEntity | null> {
    const row = episodeVersionId
      ? await this.db.playbackProgress.findUnique({
          where: {
            userId_episodeId_episodeVersionId: {
              userId,
              episodeId,
              episodeVersionId,
            },
          },
        })
      : await this.db.playbackProgress.findFirst({
          where: { userId, episodeId },
          orderBy: { updatedAt: "desc" },
        });
    return row ? mapPlayback(row) : null;
  }

  async upsertPlaybackProgress(input: {
    userId: string;
    episodeId: string;
    episodeVersionId: string;
    positionSeconds: number;
    completed: boolean;
  }): Promise<PlaybackProgressEntity> {
    const row = await this.db.playbackProgress.upsert({
      where: {
        userId_episodeId_episodeVersionId: {
          userId: input.userId,
          episodeId: input.episodeId,
          episodeVersionId: input.episodeVersionId,
        },
      },
      update: {
        positionSeconds: input.positionSeconds,
        completed: input.completed,
      },
      create: {
        userId: input.userId,
        episodeId: input.episodeId,
        episodeVersionId: input.episodeVersionId,
        positionSeconds: input.positionSeconds,
        completed: input.completed,
      },
    });
    return mapPlayback(row);
  }
}

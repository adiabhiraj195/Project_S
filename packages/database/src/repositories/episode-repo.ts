import type { ContinuityReport, OutputFormat } from "@story-engine/contracts";
import type {
  EpisodeEntity,
  EpisodeRepository,
  EpisodeVersionEntity,
  PaginatedResult,
  PaginationParams,
  PlaybackProgressEntity,
} from "@story-engine/domain";
import type { Episode, EpisodeVersion, PlaybackProgress } from "../client.js";
import {
  parseContinuityReport,
  parseQualityEvaluation,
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
  fallbackFormat: OutputFormat = "audio_drama",
): EpisodeVersionEntity {
  return {
    id: row.id,
    episodeId: row.episodeId,
    version: row.version,
    structuredContent: parseStructuredEpisode(row.structuredContent, fallbackTitle, fallbackFormat),
    renderedContent: row.renderedContent,
    wordCount: row.wordCount,
    narrationWordCount: row.narrationWordCount,
    generationRunId: row.generationRunId,
    qualityEvaluation: parseQualityEvaluation(row.qualityEvaluation),
    continuityReport: parseContinuityReport(row.continuityReport),
    isPublished: row.isPublished,
    createdBy: row.createdBy,
    changeSummary: row.changeSummary,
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
    const row = await this.db.episodeVersion.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        episodeId: input.episodeId,
        version: input.version,
        structuredContent: toInputJson(input.structuredContent),
        renderedContent: input.renderedContent,
        wordCount: input.wordCount,
        narrationWordCount: input.narrationWordCount,
        generationRunId: input.generationRunId,
        ...(input.qualityEvaluation
          ? { qualityEvaluation: toInputJson(input.qualityEvaluation) }
          : {}),
        ...(input.continuityReport
          ? { continuityReport: toInputJson(input.continuityReport) }
          : {}),
        isPublished: input.isPublished,
        createdBy: input.createdBy,
        changeSummary: input.changeSummary,
      },
    });
    return mapEpisodeVersion(
      row,
      input.structuredContent.episodeTitle,
      input.structuredContent.outputFormat ?? input.structuredContent.format,
    );
  }

  async findVersionById(versionId: string): Promise<EpisodeVersionEntity | null> {
    const row = await this.db.episodeVersion.findUnique({
      where: { id: versionId },
      include: { episode: { select: { title: true, format: true } } },
    });
    return row ? mapEpisodeVersion(row, row.episode.title, row.episode.format) : null;
  }

  async findVersionByNumber(
    episodeId: string,
    version: number,
  ): Promise<EpisodeVersionEntity | null> {
    const row = await this.db.episodeVersion.findUnique({
      where: { episodeId_version: { episodeId, version } },
      include: { episode: { select: { title: true, format: true } } },
    });
    return row ? mapEpisodeVersion(row, row.episode.title, row.episode.format) : null;
  }

  async listVersions(episodeId: string): Promise<EpisodeVersionEntity[]> {
    const rows = await this.db.episodeVersion.findMany({
      where: { episodeId },
      orderBy: { version: "desc" },
      include: { episode: { select: { title: true, format: true } } },
    });
    return rows.map((row) => mapEpisodeVersion(row, row.episode.title, row.episode.format));
  }

  async markVersionPublished(
    versionId: string,
    continuityReport?: ContinuityReport | null,
  ): Promise<EpisodeVersionEntity> {
    const row = await this.db.episodeVersion.update({
      where: { id: versionId },
      data: {
        isPublished: true,
        ...(continuityReport !== undefined
          ? { continuityReport: toInputJson(continuityReport ?? {}) }
          : {}),
      },
      include: { episode: { select: { title: true, format: true } } },
    });
    return mapEpisodeVersion(row, row.episode.title, row.episode.format);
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

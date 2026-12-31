import type {
  CreateEpisodeRequest,
  CreateEpisodeRequestInput,
  UpdateEpisodeDraftRequest,
  UpsertPlaybackProgressRequest,
} from "@story-engine/contracts";
import { ConflictError, NotFoundError, ValidationError } from "@story-engine/shared";
import type {
  EpisodeEntity,
  EpisodeVersionEntity,
  PaginatedResult,
  PaginationParams,
  PlaybackProgressEntity,
  RepositoryRegistry,
  StoryArcEntity,
  UnitOfWork,
} from "../repositories.js";
import { renderStructuredEpisode } from "../rules/episode-renderer.js";
import { countFormatWordCount, countWords } from "../rules/word-count.js";
import { requireOwnedUniverse } from "./authorization.js";

export interface EpisodeAudioProvider {
  readonly providerName: string;
  isConfigured(): boolean;
}

export const NOOP_EPISODE_AUDIO_PROVIDER: EpisodeAudioProvider = {
  providerName: "none",
  isConfigured: () => false,
};

export class EpisodeService {
  constructor(
    private readonly repos: RepositoryRegistry,
    private readonly uow: UnitOfWork,
  ) {}

  async createEpisode(
    userId: string,
    universeId: string,
    input: CreateEpisodeRequest | CreateEpisodeRequestInput,
    options?: { explicitFormatProvided?: boolean },
  ): Promise<EpisodeEntity> {
    await requireOwnedUniverse(this.repos, universeId, userId);
    if (input.format && input.outputFormat && input.format !== input.outputFormat) {
      throw new ValidationError(
        `Conflicting format ('${input.format}') and outputFormat ('${input.outputFormat}') values provided.`,
      );
    }

    if (input.type === "standalone" && (input.storyArcId || input.roadmapItemId)) {
      throw new ValidationError("Standalone episodes cannot belong to an arc or roadmap item.");
    }

    const explicitFormatProvided =
      options?.explicitFormatProvided ?? (input.outputFormat !== undefined || input.format !== undefined);
    let arc: StoryArcEntity | null = null;
    if (input.type === "arc_dependent") {
      if (!input.storyArcId) {
        throw new ValidationError("storyArcId is required for arc-dependent episodes.");
      }
      arc = await this.repos.storyArcs.findById(input.storyArcId);
      if (!arc || arc.universeId !== universeId) {
        throw new ValidationError("storyArcId does not belong to this universe.");
      }
      if (input.roadmapItemId) {
        const item = await this.repos.storyArcs.findRoadmapItemById(input.roadmapItemId);
        if (!item || item.storyArcId !== arc.id) {
          throw new ValidationError("roadmapItemId does not belong to the specified story arc.");
        }
      }
    }

    const resolvedFormat = explicitFormatProvided
      ? (input.outputFormat ?? input.format ?? "novel_prose")
      : (arc?.autoGenerationConfig.defaultFormat ?? "novel_prose");

    const arcToRememberFormat =
      arc && arc.autoGenerationConfig.defaultFormat === null && explicitFormatProvided ? arc : null;

    return this.uow.runInTransaction(async (tx) => {
      const episode = await tx.episodes.create({
        universeId,
        storyArcId: input.type === "arc_dependent" ? (input.storyArcId ?? null) : null,
        roadmapItemId: input.type === "arc_dependent" ? (input.roadmapItemId ?? null) : null,
        type: input.type ?? "standalone",
        title: input.title,
        synopsis: input.synopsis ?? "",
        durationMinutes: input.durationMinutes ?? 7,
        narrationWordsPerMinute: 145,
        format: resolvedFormat,
        outputFormat: resolvedFormat,
        status: "draft",
        currentDraftVersion: 1,
        publishedVersionId: null,
      });

      const storyArcRepo: Partial<typeof tx.storyArcs> = tx.storyArcs;
      if (arcToRememberFormat && typeof storyArcRepo.updateWithVersion === "function") {
        const freshArc =
          typeof storyArcRepo.findById === "function"
            ? await storyArcRepo.findById(arcToRememberFormat.id)
            : arcToRememberFormat;
        if (freshArc && freshArc.autoGenerationConfig.defaultFormat === null) {
          await storyArcRepo.updateWithVersion(freshArc.id, freshArc.currentVersion, {
            autoGenerationConfig: {
              ...freshArc.autoGenerationConfig,
              defaultFormat: resolvedFormat,
            },
          });
        }
      }

      await tx.auditLogs.create({
        userId,
        universeId,
        action: "EPISODE_CREATED",
        entityType: "episode",
        entityId: episode.id,
        before: null,
        after: { title: episode.title, type: episode.type, format: episode.format },
        metadata: {},
      });

      return episode;
    });
  }

  async listByUniverse(
    userId: string,
    universeId: string,
    pagination: PaginationParams & { storyArcId?: string },
  ): Promise<PaginatedResult<EpisodeEntity>> {
    await requireOwnedUniverse(this.repos, universeId, userId);
    return this.repos.episodes.listByUniverse(universeId, pagination);
  }

  async getOwnedEpisode(userId: string, episodeId: string): Promise<EpisodeEntity> {
    const episode = await this.repos.episodes.findById(episodeId);
    if (!episode) {
      throw new NotFoundError("Episode not found.");
    }
    await requireOwnedUniverse(this.repos, episode.universeId, userId);
    return episode;
  }

  async listVersions(userId: string, episodeId: string): Promise<EpisodeVersionEntity[]> {
    await this.getOwnedEpisode(userId, episodeId);
    return this.repos.episodes.listVersions(episodeId);
  }

  async getVersion(
    userId: string,
    episodeId: string,
    versionId: string,
  ): Promise<EpisodeVersionEntity> {
    await this.getOwnedEpisode(userId, episodeId);
    const version = await this.repos.episodes.findVersionById(versionId);
    if (!version || version.episodeId !== episodeId) {
      throw new NotFoundError("Episode version not found.");
    }
    return version;
  }

  async updateEpisodeDraft(
    userId: string,
    episodeId: string,
    input: UpdateEpisodeDraftRequest,
  ): Promise<{ episode: EpisodeEntity; version: EpisodeVersionEntity | null }> {
    const episode = await this.getOwnedEpisode(userId, episodeId);
    if (input.expectedDraftVersion !== episode.currentDraftVersion) {
      throw new ConflictError("Episode draft version is stale.", "STALE_VERSION");
    }

    const currentVersion = await this.repos.episodes.findVersionByNumber(
      episodeId,
      episode.currentDraftVersion,
    );

    return this.uow.runInTransaction(async (tx) => {
      const hasContentChange =
        input.structuredContent !== undefined || input.renderedContent !== undefined;
      const nextDraftVersion = hasContentChange
        ? episode.currentDraftVersion + 1
        : episode.currentDraftVersion;

      const updatedEpisode = await tx.episodes.updateDraftWithConcurrency(
        episodeId,
        input.expectedDraftVersion,
        {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.synopsis !== undefined ? { synopsis: input.synopsis } : {}),
          currentDraftVersion: nextDraftVersion,
          ...(episode.status === "published" && hasContentChange ? { status: "review" } : {}),
        },
      );

      if (!updatedEpisode) {
        throw new ConflictError("Episode draft changed concurrently.", "STALE_VERSION");
      }

      let createdVersion: EpisodeVersionEntity | null = null;
      if (hasContentChange) {
        const nextStructured = input.structuredContent ??
          currentVersion?.structuredContent ?? {
            schemaVersion: 1 as const,
            episodeTitle: updatedEpisode.title,
            synopsis: updatedEpisode.synopsis,
            format: updatedEpisode.format,
            outputFormat: updatedEpisode.format,
            scenes: [],
          };
        const nextRendered =
          input.renderedContent ??
          (input.structuredContent
            ? renderStructuredEpisode(input.structuredContent, {
                targetFormat: updatedEpisode.format,
                wordsPerMinute: updatedEpisode.narrationWordsPerMinute,
              }).text
            : (currentVersion?.renderedContent ?? ""));
        const narrationWords =
          nextStructured.scenes.length > 0 || nextStructured.formatPayload
            ? countFormatWordCount(nextStructured, updatedEpisode.format)
            : countWords(nextRendered);

        createdVersion = await tx.episodes.createVersion({
          episodeId,
          version: nextDraftVersion,
          structuredContent: nextStructured,
          renderedContent: nextRendered,
          wordCount: countWords(nextRendered),
          narrationWordCount: narrationWords,
          generationRunId: currentVersion?.generationRunId ?? null,
          qualityEvaluation: currentVersion?.qualityEvaluation ?? null,
          continuityReport: currentVersion?.continuityReport ?? null,
          isPublished: false,
          createdBy: userId,
          changeSummary: input.changeSummary ?? "Manual draft edit",
        });

        await tx.proposedChanges.supersedePendingForEpisode(episodeId, createdVersion.id);
      }

      await tx.auditLogs.create({
        userId,
        universeId: episode.universeId,
        action: "EPISODE_DRAFT_UPDATED",
        entityType: "episode",
        entityId: episodeId,
        before: {
          title: episode.title,
          currentDraftVersion: episode.currentDraftVersion,
        },
        after: {
          title: updatedEpisode.title,
          currentDraftVersion: updatedEpisode.currentDraftVersion,
        },
        metadata: {},
      });

      return { episode: updatedEpisode, version: createdVersion };
    });
  }

  async getPlaybackProgress(
    userId: string,
    episodeId: string,
    episodeVersionId?: string,
  ): Promise<PlaybackProgressEntity | null> {
    await this.getOwnedEpisode(userId, episodeId);
    return this.repos.episodes.getPlaybackProgress(userId, episodeId, episodeVersionId);
  }

  async upsertPlaybackProgress(
    userId: string,
    episodeId: string,
    input: UpsertPlaybackProgressRequest,
  ): Promise<PlaybackProgressEntity> {
    await this.getOwnedEpisode(userId, episodeId);
    const version = await this.repos.episodes.findVersionById(input.episodeVersionId);
    if (!version || version.episodeId !== episodeId) {
      throw new NotFoundError("Episode version not found for this episode.");
    }

    return this.repos.episodes.upsertPlaybackProgress({
      userId,
      episodeId,
      episodeVersionId: input.episodeVersionId,
      positionSeconds: input.positionSeconds,
      completed: input.completed,
    });
  }
}

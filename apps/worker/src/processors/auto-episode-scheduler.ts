import { randomUUID } from "node:crypto";
import type { Queue } from "bullmq";
import { withLangSmithTrace } from "@story-engine/ai";
import {
  areRoadmapDependenciesSatisfied,
  type GenerationRunEntity,
  type RepositoryRegistry,
  type UnitOfWork,
} from "@story-engine/domain";
import { buildGenerationJobId, type AppLogger } from "@story-engine/shared";
import type { AutoEpisodeCheckHandler } from "./outbox-processor.js";
import { PROVISIONAL_SYSTEM_EPISODE_FORMAT } from "../workflows/director/production-preferences.js";

const ACTIVE_OR_PENDING_STATUSES = new Set(["draft", "generating", "review"]);

export class AutoEpisodeScheduler implements AutoEpisodeCheckHandler {
  constructor(
    private readonly deps: {
      repos: RepositoryRegistry;
      uow: UnitOfWork;
      episodeQueue?: Queue;
      logger: AppLogger;
    },
  ) {}

  async handle(payload: {
    outboxEventId: string;
    universeId: string;
    storyArcId: string;
    publishedEpisodeId: string;
  }): Promise<void> {
    await withLangSmithTrace(
      {
        name: "workflow.auto-episode-scheduler",
        runType: "chain",
        tags: ["workflow:auto-episode-scheduler"],
        metadata: {
          outboxEventId: payload.outboxEventId,
          universeId: payload.universeId,
          storyArcId: payload.storyArcId,
          publishedEpisodeId: payload.publishedEpisodeId,
        },
        inputs: payload,
      },
      () => this.handleInternal(payload),
    );
  }

  private async handleInternal(payload: {
    outboxEventId: string;
    universeId: string;
    storyArcId: string;
    publishedEpisodeId: string;
  }): Promise<void> {
    const universe = await this.deps.repos.universes.findById(payload.universeId);
    const arc = await this.deps.repos.storyArcs.findById(payload.storyArcId);
    if (!universe || !arc || arc.universeId !== universe.id) {
      this.deps.logger.warn(payload, "auto_episode_skipped_missing_universe_or_arc");
      return;
    }

    if (universe.status !== "approved") {
      this.deps.logger.info(
        { universeId: universe.id },
        "auto_episode_skipped_universe_unapproved",
      );
      return;
    }

    if (!arc.autoGenerationConfig.enabled) {
      this.deps.logger.info({ storyArcId: arc.id }, "auto_episode_paused_disabled");
      return;
    }

    if (arc.status !== "approved" && arc.status !== "active") {
      this.deps.logger.info(
        { storyArcId: arc.id, status: arc.status },
        "auto_episode_skipped_arc_not_active",
      );
      return;
    }

    const triggerEpisode = await this.deps.repos.episodes.findById(payload.publishedEpisodeId);
    if (
      !triggerEpisode ||
      triggerEpisode.storyArcId !== arc.id ||
      triggerEpisode.status !== "published"
    ) {
      this.deps.logger.info(
        { storyArcId: arc.id, publishedEpisodeId: payload.publishedEpisodeId },
        "auto_episode_skipped_trigger_not_published",
      );
      return;
    }

    const [roadmap, existingEpisodesResult] = await Promise.all([
      this.deps.repos.storyArcs.listRoadmapItems(arc.id),
      this.deps.repos.episodes.listByUniverse(universe.id, { limit: 100, storyArcId: arc.id }),
    ]);

    const sortedRoadmap = [...roadmap].sort((a, b) => a.sequence - b.sequence);
    const existingEpisodes = existingEpisodesResult.items;

    const pendingCount = existingEpisodes.filter((ep) =>
      ACTIVE_OR_PENDING_STATUSES.has(ep.status),
    ).length;

    if (pendingCount >= arc.autoGenerationConfig.maxPendingDrafts) {
      this.deps.logger.info(
        {
          storyArcId: arc.id,
          pendingCount,
          maxPendingDrafts: arc.autoGenerationConfig.maxPendingDrafts,
        },
        "auto_episode_skipped_max_pending_drafts_reached",
      );
      return;
    }

    const episodeByRoadmapId = new Map(
      existingEpisodes
        .filter((ep) => ep.roadmapItemId)
        .map((ep) => [ep.roadmapItemId as string, ep]),
    );

    const nextItem = sortedRoadmap.find((item) => {
      if (item.status !== "planned" && item.status !== "ready") {
        return false;
      }
      if (episodeByRoadmapId.has(item.id)) {
        return false;
      }
      return areRoadmapDependenciesSatisfied(item, sortedRoadmap).satisfied;
    });

    if (!nextItem) {
      this.deps.logger.info({ storyArcId: arc.id }, "auto_episode_no_eligible_roadmap_item");
      return;
    }

    const idempotencyKey = `auto:${arc.id}:${nextItem.id}`;

    const scheduled: { created: boolean; run: GenerationRunEntity | null } =
      await this.deps.uow.runInTransaction(async (tx) => {
        const existingRun = await tx.generationRuns.findByIdempotencyKey(idempotencyKey);
        if (existingRun) {
          return { created: false, run: existingRun };
        }

        const existingArcEpisodes = await tx.episodes.listByUniverse(universe.id, {
          limit: 100,
          storyArcId: arc.id,
        });
        if (existingArcEpisodes.items.some((ep) => ep.roadmapItemId === nextItem.id)) {
          // Episode already exists for this roadmap slot; skip without duplicating
          return { created: false, run: null };
        }

        const durationMinutes =
          arc.autoGenerationConfig.defaultDurationMinutes ?? nextItem.estimatedDurationMinutes;
        const format = arc.autoGenerationConfig.defaultFormat ?? PROVISIONAL_SYSTEM_EPISODE_FORMAT;

        const episode = await tx.episodes.create({
          universeId: universe.id,
          storyArcId: arc.id,
          roadmapItemId: nextItem.id,
          type: "arc_dependent",
          title: nextItem.title,
          synopsis: nextItem.premise,
          durationMinutes,
          narrationWordsPerMinute: 145,
          format,
          status: "draft",
          currentDraftVersion: 1,
          publishedVersionId: null,
        });

        const setupText =
          nextItem.requiredSetup.length > 0
            ? ` Required setup: ${nextItem.requiredSetup.join("; ")}.`
            : "";

        const run = await tx.generationRuns.create({
          userId: universe.ownerId,
          universeId: universe.id,
          storyArcId: arc.id,
          episodeId: episode.id,
          workflowType: "episode",
          status: "queued",
          idempotencyKey,
          currentNode: null,
          input: {
            universeId: universe.id,
            storyArcId: arc.id,
            roadmapItemId: nextItem.id,
            episodeType: "arc_dependent",
            durationMinutes,
            narrationWordsPerMinute: 145,
            format,
            outputFormat: format,
            prompt: `${nextItem.premise} Objective: ${nextItem.objective}.${setupText}`,
            focusCharacterIds: nextItem.focusCharacterIds,
            endingPreference: nextItem.endingType,
            contentConstraints: [],
            autoGenerated: true,
          },
          result: null,
          error: null,
          threadId: `run-${randomUUID()}`,
          checkpointRef: null,
          promptVersion: "episode.v1",
          modelMetadata: {},
          usage: null,
          startedAt: null,
          completedAt: null,
        });

        await tx.auditLogs.create({
          userId: universe.ownerId,
          universeId: universe.id,
          action: "AUTO_EPISODE_QUEUED",
          entityType: "episode",
          entityId: episode.id,
          before: null,
          after: {
            storyArcId: arc.id,
            roadmapItemId: nextItem.id,
            generationRunId: run.id,
            approvalPolicy: "review_required",
          },
          metadata: { outboxEventId: payload.outboxEventId },
        });

        return { created: true, run };
      });

    if (!scheduled.run) {
      return;
    }

    if (!scheduled.created && scheduled.run.status !== "queued") {
      this.deps.logger.info(
        {
          storyArcId: arc.id,
          roadmapItemId: nextItem.id,
          runId: scheduled.run.id,
          status: scheduled.run.status,
        },
        "auto_episode_duplicate_outbox_skipped",
      );
      return;
    }

    if (this.deps.episodeQueue) {
      const jobId = buildGenerationJobId(scheduled.run.id, "start");
      await this.deps.episodeQueue.add(
        "start",
        {
          runId: scheduled.run.id,
          userId: universe.ownerId,
          workflowType: "episode",
          idempotencyKey,
          outputFormat: scheduled.run.input["outputFormat"] ?? scheduled.run.input["format"],
        },
        { jobId },
      );
      this.deps.logger.info(
        {
          storyArcId: arc.id,
          roadmapItemId: nextItem.id,
          episodeId: scheduled.run.episodeId,
          runId: scheduled.run.id,
          jobId,
        },
        "auto_episode_job_enqueued",
      );
    }
  }
}

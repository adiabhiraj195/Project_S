import { randomUUID } from "node:crypto";
import type {
  GenerationRunStatus,
  ReviewActionRequest,
  WorkflowType,
} from "@story-engine/contracts";
import { ConflictError, ForbiddenError, NotFoundError } from "@story-engine/shared";
import type {
  GenerationRunEntity,
  PaginatedResult,
  PaginationParams,
  ProposedMemoryChangeEntity,
  RepositoryRegistry,
  UnitOfWork,
} from "../repositories.js";
import { requireOwnedUniverse } from "./authorization.js";

export interface EnqueueRunInput {
  userId: string;
  universeId: string;
  storyArcId?: string | null;
  episodeId?: string | null;
  workflowType: WorkflowType;
  idempotencyKey: string;
  input: Record<string, unknown>;
  promptVersion?: string;
}

export class GenerationRunService {
  constructor(
    private readonly repos: RepositoryRegistry,
    private readonly uow: UnitOfWork,
  ) {}

  async createOrGetRun(params: EnqueueRunInput): Promise<{
    run: GenerationRunEntity;
    created: boolean;
  }> {
    await requireOwnedUniverse(this.repos, params.universeId, params.userId);

    const existing = await this.repos.generationRuns.findByIdempotencyKey(params.idempotencyKey);
    if (existing) {
      if (existing.userId !== params.userId) {
        throw new ForbiddenError("You do not have access to this generation run.");
      }
      return { run: existing, created: false };
    }

    const run = await this.uow.runInTransaction(async (tx) => {
      const doubleCheck = await tx.generationRuns.findByIdempotencyKey(params.idempotencyKey);
      if (doubleCheck) {
        return { run: doubleCheck, created: false };
      }

      const createdRun = await tx.generationRuns.create({
        userId: params.userId,
        universeId: params.universeId,
        storyArcId: params.storyArcId ?? null,
        episodeId: params.episodeId ?? null,
        workflowType: params.workflowType,
        status: "queued",
        idempotencyKey: params.idempotencyKey,
        currentNode: null,
        input: params.input,
        result: null,
        error: null,
        threadId: `run-${randomUUID()}`,
        checkpointRef: null,
        promptVersion: params.promptVersion ?? "v1",
        modelMetadata: {},
        usage: null,
        startedAt: null,
        completedAt: null,
      });

      await tx.auditLogs.create({
        userId: params.userId,
        universeId: params.universeId,
        action: "GENERATION_RUN_QUEUED",
        entityType: "generation_run",
        entityId: createdRun.id,
        before: null,
        after: {
          workflowType: createdRun.workflowType,
          status: createdRun.status,
          threadId: createdRun.threadId,
        },
        metadata: {},
      });

      return { run: createdRun, created: true };
    });

    return run;
  }

  async getOwnedRun(userId: string, runId: string): Promise<GenerationRunEntity> {
    const run = await this.repos.generationRuns.findById(runId);
    if (!run) {
      throw new NotFoundError("Generation run not found.");
    }
    if (run.userId !== userId) {
      throw new ForbiddenError("You do not have access to this generation run.");
    }
    return run;
  }

  async listOwnedRuns(
    userId: string,
    pagination: PaginationParams & { status?: GenerationRunStatus; universeId?: string },
  ): Promise<PaginatedResult<GenerationRunEntity>> {
    return this.repos.generationRuns.listByUser(userId, pagination);
  }

  async listRunProposals(userId: string, runId: string): Promise<ProposedMemoryChangeEntity[]> {
    await this.getOwnedRun(userId, runId);
    return this.repos.proposedChanges.listByGenerationRun(runId);
  }

  async validateReviewPreconditions(
    userId: string,
    runId: string,
    input: ReviewActionRequest,
  ): Promise<GenerationRunEntity> {
    const run = await this.getOwnedRun(userId, runId);
    if (run.status !== "awaiting_review") {
      throw new ConflictError(
        `Generation run is in status '${run.status}' and is not awaiting review.`,
      );
    }
    if (run.workflowType === "universe") {
      const universe = await requireOwnedUniverse(this.repos, run.universeId, userId);
      if (input.draftVersion !== universe.currentVersion) {
        throw new ConflictError("Universe draft version is stale.", "STALE_VERSION");
      }
    } else if (run.workflowType === "arc" && run.storyArcId) {
      const arc = await this.repos.storyArcs.findById(run.storyArcId);
      if (!arc) throw new NotFoundError("Story arc not found.");
      if (input.draftVersion !== arc.currentVersion) {
        throw new ConflictError("Story arc draft version is stale.", "STALE_VERSION");
      }
    } else if (run.workflowType === "episode" && run.episodeId) {
      const episode = await this.repos.episodes.findById(run.episodeId);
      if (!episode) throw new NotFoundError("Episode not found.");
      if (input.draftVersion !== episode.currentDraftVersion) {
        throw new ConflictError("Episode draft version is stale.", "STALE_VERSION");
      }
    } else if (run.workflowType === "episode_format_conversion" && run.episodeId) {
      const episode = await this.repos.episodes.findById(run.episodeId);
      if (!episode) throw new NotFoundError("Episode not found.");
      const targetVersionId =
        typeof run.input["targetVersionId"] === "string" ? run.input["targetVersionId"] : null;
      if (targetVersionId) {
        const targetVer = await this.repos.episodes.findVersionById(targetVersionId);
        if (!targetVer || targetVer.episodeId !== run.episodeId) {
          throw new NotFoundError("Target episode version not found.");
        }
        if (input.draftVersion !== targetVer.version) {
          throw new ConflictError("Converted episode version is stale.", "STALE_VERSION");
        }
      }
    }
    return run;
  }
}

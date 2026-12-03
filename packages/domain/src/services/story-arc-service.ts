import { randomUUID } from "node:crypto";
import type {
  CreateStoryArcRequest,
  ReorderRoadmapRequest,
  StoryArcPlan,
  UpdateRoadmapItemRequest,
  UpdateStoryArcRequest,
} from "@story-engine/contracts";
import { ConflictError, NotFoundError, ValidationError } from "@story-engine/shared";
import type {
  EpisodeRoadmapItemEntity,
  NarrativePhaseEntity,
  PaginatedResult,
  PaginationParams,
  PlotThreadEntity,
  RepositoryRegistry,
  StoryArcEntity,
  StoryArcVersionEntity,
  UnitOfWork,
} from "../repositories.js";
import { validateRoadmapIntegrity } from "../rules/roadmap-rules.js";
import { requireOwnedUniverse } from "./authorization.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizePlanRoadmapIds(plan: StoryArcPlan): StoryArcPlan {
  const sorted = [...plan.roadmap].sort((a, b) => a.sequence - b.sequence);
  const idMap = new Map<string, string>();
  for (const item of sorted) {
    idMap.set(item.id, UUID_REGEX.test(item.id) ? item.id : randomUUID());
  }
  return {
    ...plan,
    roadmap: sorted.map((item) => ({
      ...item,
      id: idMap.get(item.id) ?? randomUUID(),
      dependencies: item.dependencies.map((depId) => idMap.get(depId) ?? depId),
    })),
  };
}

export class StoryArcService {
  constructor(
    private readonly repos: RepositoryRegistry,
    private readonly uow: UnitOfWork,
  ) {}

  async createStoryArc(
    userId: string,
    universeId: string,
    input: CreateStoryArcRequest,
  ): Promise<StoryArcEntity> {
    await requireOwnedUniverse(this.repos, universeId, userId);

    const normalizedPlan = input.plan ? normalizePlanRoadmapIds(input.plan) : undefined;
    if (normalizedPlan) {
      validateRoadmapIntegrity(
        normalizedPlan.roadmap.map((item) => ({
          id: item.id,
          sequence: item.sequence,
          dependencies: item.dependencies,
        })),
      );
    }

    return this.uow.runInTransaction(async (tx) => {
      const arc = await tx.storyArcs.create({
        universeId,
        name: input.name,
        synopsis: input.synopsis,
        plan: normalizedPlan ?? {},
        autoGenerationConfig: input.autoGenerationConfig ?? {
          enabled: false,
          approvalPolicy: "review_required",
          defaultFormat: "audio_drama",
          defaultDurationMinutes: 7,
          maxPendingDrafts: 1,
        },
        status: "draft",
        currentVersion: 1,
      });

      if (normalizedPlan) {
        await tx.storyArcs.replacePhases(
          arc.id,
          normalizedPlan.phases.map((phase) => ({
            name: phase.name,
            sequence: phase.sequence,
            description: phase.description,
            objectives: phase.objectives,
          })),
        );

        await tx.storyArcs.replaceRoadmapItems(
          arc.id,
          normalizedPlan.roadmap.map((item) => ({
            id: item.id,
            sequence: item.sequence,
            title: item.title,
            premise: item.premise,
            objective: item.objective,
            requiredSetup: item.requiredSetup,
            expectedPayoff: item.expectedPayoff,
            dependencies: item.dependencies,
            focusCharacterIds: item.focusCharacterIds,
            plotThreadIds: item.plotThreadIds,
            expectedCharacterDevelopment: item.expectedCharacterDevelopment,
            endingType: item.endingType,
            estimatedDurationMinutes: item.estimatedDurationMinutes,
            status: item.status,
          })),
        );
      }

      await tx.storyArcs.createVersion({
        storyArcId: arc.id,
        version: 1,
        snapshot: {
          name: arc.name,
          synopsis: arc.synopsis,
          plan: arc.plan,
          status: arc.status,
        },
        changeSummary: "Initial story arc draft created",
      });

      await tx.auditLogs.create({
        userId,
        universeId,
        action: "STORY_ARC_CREATED",
        entityType: "story_arc",
        entityId: arc.id,
        before: null,
        after: { name: arc.name, status: arc.status },
        metadata: {},
      });

      return arc;
    });
  }

  async listByUniverse(
    userId: string,
    universeId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<StoryArcEntity>> {
    await requireOwnedUniverse(this.repos, universeId, userId);
    return this.repos.storyArcs.listByUniverse(universeId, pagination);
  }

  async getOwnedArc(userId: string, arcId: string): Promise<StoryArcEntity> {
    const arc = await this.repos.storyArcs.findById(arcId);
    if (!arc) {
      throw new NotFoundError("Story arc not found.");
    }
    await requireOwnedUniverse(this.repos, arc.universeId, userId);
    return arc;
  }

  async updateStoryArc(
    userId: string,
    arcId: string,
    input: UpdateStoryArcRequest,
  ): Promise<StoryArcEntity> {
    const existing = await this.getOwnedArc(userId, arcId);
    const expectedVersion = input.expectedVersion ?? existing.currentVersion;
    if (expectedVersion !== existing.currentVersion) {
      throw new ConflictError("Story arc has been modified concurrently.", "STALE_VERSION");
    }

    const normalizedPlan = input.plan ? normalizePlanRoadmapIds(input.plan) : undefined;
    if (normalizedPlan) {
      validateRoadmapIntegrity(
        normalizedPlan.roadmap.map((item) => ({
          id: item.id,
          sequence: item.sequence,
          dependencies: item.dependencies,
        })),
      );
    }

    return this.uow.runInTransaction(async (tx) => {
      const nextVersion = existing.currentVersion + 1;
      const updated = await tx.storyArcs.updateWithVersion(arcId, expectedVersion, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.synopsis !== undefined ? { synopsis: input.synopsis } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(normalizedPlan !== undefined ? { plan: normalizedPlan } : {}),
        ...(input.autoGenerationConfig !== undefined
          ? { autoGenerationConfig: input.autoGenerationConfig }
          : {}),
        currentVersion: nextVersion,
      });

      if (!updated) {
        throw new ConflictError("Story arc version changed concurrently.", "STALE_VERSION");
      }

      if (normalizedPlan) {
        await tx.storyArcs.replacePhases(
          arcId,
          normalizedPlan.phases.map((phase) => ({
            name: phase.name,
            sequence: phase.sequence,
            description: phase.description,
            objectives: phase.objectives,
          })),
        );
      }

      await tx.storyArcs.createVersion({
        storyArcId: arcId,
        version: nextVersion,
        snapshot: {
          name: updated.name,
          synopsis: updated.synopsis,
          plan: updated.plan,
          status: updated.status,
          autoGenerationConfig: updated.autoGenerationConfig,
        },
        changeSummary: input.changeSummary ?? "Story arc updated",
      });

      await tx.auditLogs.create({
        userId,
        universeId: existing.universeId,
        action: "STORY_ARC_UPDATED",
        entityType: "story_arc",
        entityId: arcId,
        before: { currentVersion: existing.currentVersion, status: existing.status },
        after: { currentVersion: updated.currentVersion, status: updated.status },
        metadata: {},
      });

      return updated;
    });
  }

  async approveStoryArc(
    userId: string,
    arcId: string,
    expectedVersion?: number,
  ): Promise<StoryArcEntity> {
    const existing = await this.getOwnedArc(userId, arcId);
    const targetVersion = expectedVersion ?? existing.currentVersion;
    if (targetVersion !== existing.currentVersion) {
      throw new ConflictError("Story arc version is stale.", "STALE_VERSION");
    }

    const roadmap = await this.repos.storyArcs.listRoadmapItems(arcId);
    validateRoadmapIntegrity(
      roadmap.map((item) => ({
        id: item.id,
        sequence: item.sequence,
        dependencies: item.dependencies,
      })),
    );

    return this.uow.runInTransaction(async (tx) => {
      const nextVersion = existing.currentVersion + 1;
      const updated = await tx.storyArcs.updateWithVersion(arcId, targetVersion, {
        status: "approved",
        currentVersion: nextVersion,
      });
      if (!updated) {
        throw new ConflictError("Story arc version changed concurrently.", "STALE_VERSION");
      }

      await tx.storyArcs.createVersion({
        storyArcId: arcId,
        version: nextVersion,
        snapshot: {
          name: updated.name,
          synopsis: updated.synopsis,
          plan: updated.plan,
          status: "approved",
        },
        changeSummary: "Approved story arc plan",
      });

      await tx.auditLogs.create({
        userId,
        universeId: existing.universeId,
        action: "STORY_ARC_APPROVED",
        entityType: "story_arc",
        entityId: arcId,
        before: { status: existing.status, version: existing.currentVersion },
        after: { status: updated.status, version: updated.currentVersion },
        metadata: {},
      });

      await tx.outbox.create({
        eventType: "MEMORY_INDEX_REQUESTED",
        aggregateType: "story_arc",
        aggregateId: arcId,
        payload: {
          universeId: existing.universeId,
          sourceType: "story_arc",
          sourceId: arcId,
          sourceVersion: updated.currentVersion,
        },
      });

      return updated;
    });
  }

  async rejectStoryArcDraft(
    userId: string,
    arcId: string,
    reason?: string,
  ): Promise<StoryArcEntity> {
    const existing = await this.getOwnedArc(userId, arcId);
    if (existing.status === "approved" || existing.status === "active") {
      throw new ConflictError("Cannot reject an approved or active story arc.");
    }

    return this.uow.runInTransaction(async (tx) => {
      const updated = await tx.storyArcs.updateWithVersion(arcId, existing.currentVersion, {
        status: "draft",
      });
      if (!updated) {
        throw new ConflictError("Story arc version changed concurrently.", "STALE_VERSION");
      }
      await tx.auditLogs.create({
        userId,
        universeId: existing.universeId,
        action: "STORY_ARC_REJECTED",
        entityType: "story_arc",
        entityId: arcId,
        before: { status: existing.status },
        after: { status: updated.status },
        metadata: reason ? { reason } : {},
      });
      return updated;
    });
  }

  async listVersions(userId: string, arcId: string): Promise<StoryArcVersionEntity[]> {
    await this.getOwnedArc(userId, arcId);
    return this.repos.storyArcs.listVersions(arcId);
  }

  async listPhases(userId: string, arcId: string): Promise<NarrativePhaseEntity[]> {
    await this.getOwnedArc(userId, arcId);
    return this.repos.storyArcs.listPhases(arcId);
  }

  async listPlotThreads(userId: string, arcId: string): Promise<PlotThreadEntity[]> {
    const arc = await this.getOwnedArc(userId, arcId);
    return this.repos.canonAndMemory.listPlotThreads(arc.universeId, arcId);
  }

  async getRoadmap(userId: string, arcId: string): Promise<EpisodeRoadmapItemEntity[]> {
    await this.getOwnedArc(userId, arcId);
    return this.repos.storyArcs.listRoadmapItems(arcId);
  }

  async reorderRoadmap(
    userId: string,
    arcId: string,
    input: ReorderRoadmapRequest,
  ): Promise<EpisodeRoadmapItemEntity[]> {
    const arc = await this.getOwnedArc(userId, arcId);
    const existingItems = await this.repos.storyArcs.listRoadmapItems(arcId);
    const byId = new Map(existingItems.map((item) => [item.id, item]));

    if (input.items.length !== existingItems.length) {
      throw new ValidationError(
        "Reorder payload must include every roadmap item belonging to this story arc.",
      );
    }

    const seenInputIds = new Set<string>();
    const proposed = input.items.map((entry) => {
      if (seenInputIds.has(entry.id)) {
        throw new ValidationError(`Duplicate roadmap item ID '${entry.id}' in reorder payload.`);
      }
      seenInputIds.add(entry.id);
      const current = byId.get(entry.id);
      if (!current) {
        throw new NotFoundError(`Roadmap item '${entry.id}' not found in this story arc.`);
      }
      return {
        id: entry.id,
        sequence: entry.sequence,
        dependencies: entry.dependencies ?? current.dependencies,
      };
    });

    validateRoadmapIntegrity(proposed);

    return this.uow.runInTransaction(async (tx) => {
      // Shift sequences to disjoint range first so swaps never violate @@unique([storyArcId, sequence])
      for (let idx = 0; idx < existingItems.length; idx += 1) {
        const current = existingItems[idx];
        if (current) {
          await tx.storyArcs.updateRoadmapItem(current.id, {
            sequence: 100_000 + idx + 1,
          });
        }
      }

      for (const entry of proposed) {
        await tx.storyArcs.updateRoadmapItem(entry.id, {
          sequence: entry.sequence,
          dependencies: entry.dependencies,
        });
      }

      await tx.auditLogs.create({
        userId,
        universeId: arc.universeId,
        action: "ROADMAP_REORDERED",
        entityType: "story_arc",
        entityId: arcId,
        before: {
          order: existingItems.map((i) => ({ id: i.id, sequence: i.sequence })),
        },
        after: {
          order: proposed.map((i) => ({ id: i.id, sequence: i.sequence })),
        },
        metadata: {},
      });

      return tx.storyArcs.listRoadmapItems(arcId);
    });
  }

  async updateRoadmapItem(
    userId: string,
    itemId: string,
    input: UpdateRoadmapItemRequest,
  ): Promise<EpisodeRoadmapItemEntity> {
    const existing = await this.repos.storyArcs.findRoadmapItemById(itemId);
    if (!existing) {
      throw new NotFoundError("Roadmap item not found.");
    }
    const arc = await this.getOwnedArc(userId, existing.storyArcId);
    const allItems = await this.repos.storyArcs.listRoadmapItems(arc.id);

    const proposedItems = allItems.map((item) =>
      item.id === itemId
        ? {
            id: item.id,
            sequence: input.sequence ?? item.sequence,
            dependencies: input.dependencies ?? item.dependencies,
          }
        : {
            id: item.id,
            sequence: item.sequence,
            dependencies: item.dependencies,
          },
    );

    validateRoadmapIntegrity(proposedItems);

    return this.uow.runInTransaction(async (tx) => {
      const updated = await tx.storyArcs.updateRoadmapItem(itemId, {
        ...(input.sequence !== undefined ? { sequence: input.sequence } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.premise !== undefined ? { premise: input.premise } : {}),
        ...(input.objective !== undefined ? { objective: input.objective } : {}),
        ...(input.expectedPayoff !== undefined ? { expectedPayoff: input.expectedPayoff } : {}),
        ...(input.dependencies !== undefined ? { dependencies: input.dependencies } : {}),
        ...(input.focusCharacterIds !== undefined
          ? { focusCharacterIds: input.focusCharacterIds }
          : {}),
        ...(input.plotThreadIds !== undefined ? { plotThreadIds: input.plotThreadIds } : {}),
        ...(input.endingType !== undefined ? { endingType: input.endingType } : {}),
        ...(input.estimatedDurationMinutes !== undefined
          ? { estimatedDurationMinutes: input.estimatedDurationMinutes }
          : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      });

      await tx.auditLogs.create({
        userId,
        universeId: arc.universeId,
        action: "ROADMAP_ITEM_UPDATED",
        entityType: "episode_roadmap_item",
        entityId: updated.id,
        before: { sequence: existing.sequence, status: existing.status, title: existing.title },
        after: { sequence: updated.sequence, status: updated.status, title: updated.title },
        metadata: {},
      });

      return updated;
    });
  }
}

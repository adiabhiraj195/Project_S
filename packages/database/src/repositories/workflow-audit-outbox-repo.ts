import type { GenerationRunStatus, OutputFormat } from "@story-engine/contracts";
import type {
  AuditLogEntity,
  AuditLogRepository,
  GenerationRunEntity,
  GenerationRunRepository,
  OutboxEventEntity,
  OutboxRepository,
  PaginatedResult,
  PaginationParams,
} from "@story-engine/domain";
import { Prisma, type AuditLog, type GenerationRun, type OutboxEvent } from "../client.js";
import { asRecord, toInputJson, type DbClient } from "./mappers.js";

function mapGenerationRun(row: GenerationRun): GenerationRunEntity {
  return {
    id: row.id,
    userId: row.userId,
    universeId: row.universeId,
    storyArcId: row.storyArcId,
    episodeId: row.episodeId,
    workflowType: row.workflowType,
    status: row.status,
    idempotencyKey: row.idempotencyKey,
    currentNode: row.currentNode,
    input: asRecord(row.input),
    result: row.result ? asRecord(row.result) : null,
    error: row.error ? asRecord(row.error) : null,
    threadId: row.threadId,
    checkpointRef: row.checkpointRef,
    promptVersion: row.promptVersion,
    modelMetadata: asRecord(row.modelMetadata),
    usage: row.usage ? asRecord(row.usage) : null,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapAuditLog(row: AuditLog): AuditLogEntity {
  return {
    id: row.id,
    userId: row.userId,
    universeId: row.universeId,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    before: row.before ? asRecord(row.before) : null,
    after: row.after ? asRecord(row.after) : null,
    metadata: asRecord(row.metadata),
    createdAt: row.createdAt,
  };
}

function mapOutboxEvent(row: OutboxEvent): OutboxEventEntity {
  return {
    id: row.id,
    eventType: row.eventType,
    aggregateType: row.aggregateType,
    aggregateId: row.aggregateId,
    payload: asRecord(row.payload),
    status: row.status,
    attempts: row.attempts,
    availableAt: row.availableAt,
    processedAt: row.processedAt,
    lastError: row.lastError,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PrismaGenerationRunRepository implements GenerationRunRepository {
  constructor(private readonly db: DbClient) {}

  async create(
    input: Omit<GenerationRunEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<GenerationRunEntity> {
    const row = await this.db.generationRun.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        userId: input.userId,
        universeId: input.universeId,
        storyArcId: input.storyArcId,
        episodeId: input.episodeId,
        workflowType: input.workflowType,
        status: input.status,
        idempotencyKey: input.idempotencyKey,
        currentNode: input.currentNode,
        input: toInputJson(input.input),
        ...(input.result ? { result: toInputJson(input.result) } : {}),
        ...(input.error ? { error: toInputJson(input.error) } : {}),
        threadId: input.threadId,
        checkpointRef: input.checkpointRef,
        promptVersion: input.promptVersion,
        modelMetadata: toInputJson(input.modelMetadata),
        ...(input.usage ? { usage: toInputJson(input.usage) } : {}),
        startedAt: input.startedAt,
        completedAt: input.completedAt,
      },
    });
    return mapGenerationRun(row);
  }

  async findById(id: string): Promise<GenerationRunEntity | null> {
    const row = await this.db.generationRun.findUnique({ where: { id } });
    return row ? mapGenerationRun(row) : null;
  }

  async findByIdempotencyKey(idempotencyKey: string): Promise<GenerationRunEntity | null> {
    const row = await this.db.generationRun.findUnique({ where: { idempotencyKey } });
    return row ? mapGenerationRun(row) : null;
  }

  async findActiveForRoadmapItem(roadmapItemId: string): Promise<GenerationRunEntity | null> {
    const rows = await this.db.generationRun.findMany({
      where: {
        workflowType: "episode",
        status: { in: ["queued", "running", "awaiting_review", "revising"] },
      },
      orderBy: { createdAt: "desc" },
      take: 25,
    });
    const matched = rows.find((row) => asRecord(row.input)["roadmapItemId"] === roadmapItemId);
    return matched ? mapGenerationRun(matched) : null;
  }

  async findActiveConversionForEpisode(
    episodeId: string,
    targetFormat: OutputFormat,
  ): Promise<GenerationRunEntity | null> {
    const rows = await this.db.generationRun.findMany({
      where: {
        episodeId,
        workflowType: "episode_format_conversion",
        status: { in: ["queued", "running", "revising"] },
      },
      orderBy: { createdAt: "desc" },
      take: 25,
    });
    const matched = rows.find((row) => {
      const inp = asRecord(row.input);
      return (inp["targetFormat"] ?? inp["outputFormat"]) === targetFormat;
    });
    return matched ? mapGenerationRun(matched) : null;
  }

  async listByUser(
    userId: string,
    pagination: PaginationParams & { status?: GenerationRunStatus; universeId?: string },
  ): Promise<PaginatedResult<GenerationRunEntity>> {
    const rows = await this.db.generationRun.findMany({
      where: {
        userId,
        ...(pagination.status ? { status: pagination.status } : {}),
        ...(pagination.universeId ? { universeId: pagination.universeId } : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: pagination.limit + 1,
      ...(pagination.cursor ? { cursor: { id: pagination.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > pagination.limit;
    const sliced = hasMore ? rows.slice(0, pagination.limit) : rows;
    return {
      items: sliced.map(mapGenerationRun),
      hasMore,
      nextCursor: hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null,
    };
  }

  async update(id: string, data: Partial<GenerationRunEntity>): Promise<GenerationRunEntity> {
    const row = await this.db.generationRun.update({
      where: { id },
      data: {
        ...(data.storyArcId !== undefined ? { storyArcId: data.storyArcId } : {}),
        ...(data.episodeId !== undefined ? { episodeId: data.episodeId } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.currentNode !== undefined ? { currentNode: data.currentNode } : {}),
        ...(data.result !== undefined
          ? { result: data.result === null ? Prisma.DbNull : toInputJson(data.result) }
          : {}),
        ...(data.error !== undefined
          ? { error: data.error === null ? Prisma.DbNull : toInputJson(data.error) }
          : {}),
        ...(data.checkpointRef !== undefined ? { checkpointRef: data.checkpointRef } : {}),
        ...(data.promptVersion !== undefined ? { promptVersion: data.promptVersion } : {}),
        ...(data.modelMetadata !== undefined
          ? { modelMetadata: toInputJson(data.modelMetadata) }
          : {}),
        ...(data.usage !== undefined
          ? { usage: data.usage === null ? Prisma.DbNull : toInputJson(data.usage) }
          : {}),
        ...(data.startedAt !== undefined ? { startedAt: data.startedAt } : {}),
        ...(data.completedAt !== undefined ? { completedAt: data.completedAt } : {}),
      },
    });
    return mapGenerationRun(row);
  }
}

export class PrismaAuditLogRepository implements AuditLogRepository {
  constructor(private readonly db: DbClient) {}

  async create(input: Omit<AuditLogEntity, "id" | "createdAt">): Promise<AuditLogEntity> {
    const row = await this.db.auditLog.create({
      data: {
        userId: input.userId,
        universeId: input.universeId,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        ...(input.before !== null ? { before: toInputJson(input.before) } : {}),
        ...(input.after !== null ? { after: toInputJson(input.after) } : {}),
        metadata: toInputJson(input.metadata),
      },
    });
    return mapAuditLog(row);
  }

  async listByUniverse(
    universeId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<AuditLogEntity>> {
    const rows = await this.db.auditLog.findMany({
      where: { universeId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: pagination.limit + 1,
      ...(pagination.cursor ? { cursor: { id: pagination.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > pagination.limit;
    const sliced = hasMore ? rows.slice(0, pagination.limit) : rows;
    return {
      items: sliced.map(mapAuditLog),
      hasMore,
      nextCursor: hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null,
    };
  }
}

export class PrismaOutboxRepository implements OutboxRepository {
  constructor(private readonly db: DbClient) {}

  async create(
    input: Omit<
      OutboxEventEntity,
      | "id"
      | "createdAt"
      | "updatedAt"
      | "attempts"
      | "processedAt"
      | "lastError"
      | "status"
      | "availableAt"
    > & { availableAt?: Date },
  ): Promise<OutboxEventEntity> {
    const row = await this.db.outboxEvent.create({
      data: {
        eventType: input.eventType,
        aggregateType: input.aggregateType,
        aggregateId: input.aggregateId,
        payload: toInputJson(input.payload),
        status: "pending",
        availableAt: input.availableAt ?? new Date(),
      },
    });
    return mapOutboxEvent(row);
  }

  async claimPending(limit: number, now = new Date()): Promise<OutboxEventEntity[]> {
    const rows = await this.db.$queryRaw<OutboxEvent[]>(
      Prisma.sql`
        UPDATE "outbox_events"
        SET "status" = 'processing', "attempts" = "attempts" + 1, "updatedAt" = NOW()
        WHERE "id" IN (
          SELECT "id" FROM "outbox_events"
          WHERE "status" = 'pending' AND "availableAt" <= ${now}
          ORDER BY "availableAt" ASC
          LIMIT ${limit}
          FOR UPDATE SKIP LOCKED
        )
        RETURNING *
      `,
    );
    return rows.map(mapOutboxEvent);
  }

  async markProcessed(id: string): Promise<void> {
    await this.db.outboxEvent.update({
      where: { id },
      data: {
        status: "processed",
        processedAt: new Date(),
        lastError: null,
      },
    });
  }

  async scheduleRetry(
    id: string,
    errorMessage: string,
    nextAvailableAt: Date,
    maxAttempts: number,
  ): Promise<OutboxEventEntity> {
    const existing = await this.db.outboxEvent.findUniqueOrThrow({ where: { id } });
    const exhausted = existing.attempts >= maxAttempts;
    const row = await this.db.outboxEvent.update({
      where: { id },
      data: {
        status: exhausted ? "failed" : "pending",
        availableAt: nextAvailableAt,
        lastError: errorMessage.slice(0, 2000),
      },
    });
    return mapOutboxEvent(row);
  }
}

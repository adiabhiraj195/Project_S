import {
  creativeBriefSchema,
  type CreativeBrief,
  type CreationAnalyticsEventName,
  type CreationArtifactStatus,
  type CreationArtifactType,
  type CreationMessageRole,
  type CreationMessageType,
  type CreationSessionMode,
  type CreationSessionStatus,
  type CreationStage,
} from "@story-engine/contracts";
import type {
  CreationAnalyticsEventEntity,
  CreationAnalyticsRepository,
  CreationArtifactEntity,
  CreationArtifactRepository,
  CreationMessageEntity,
  CreationMessageRepository,
  CreationSessionEntity,
  CreationSessionRepository,
} from "@story-engine/domain";
import { ConflictError, NotFoundError } from "@story-engine/shared";
import {
  Prisma,
  type CreationAnalyticsEvent,
  type CreationArtifact,
  type CreationMessage,
  type CreationSession,
} from "../client.js";
import type { DbClient } from "./mappers.js";

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function asNullableRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

function parseCreativeBrief(value: unknown): CreativeBrief {
  const parsed = creativeBriefSchema.safeParse(asRecord(value));
  if (parsed.success) {
    return parsed.data;
  }
  return creativeBriefSchema.parse({});
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function mapCreationSessionRow(row: CreationSession): CreationSessionEntity {
  return {
    id: row.id,
    userId: row.userId,
    universeId: row.universeId,
    storyArcId: row.storyArcId,
    episodeId: row.episodeId,
    mode: row.mode,
    status: row.status,
    stage: row.stage,
    title: row.title,
    briefSummary: parseCreativeBrief(row.briefSummary),
    activeArtifactId: row.activeArtifactId,
    activeGenerationRunId: row.activeGenerationRunId,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapCreationMessageRow(row: CreationMessage): CreationMessageEntity {
  return {
    id: row.id,
    sessionId: row.sessionId,
    role: row.role,
    messageType: row.messageType,
    content: row.content,
    structuredPayload: asNullableRecord(row.structuredPayload),
    clientMessageId: row.clientMessageId,
    createdAt: row.createdAt,
  };
}

function mapCreationArtifactRow(row: CreationArtifact): CreationArtifactEntity {
  return {
    id: row.id,
    sessionId: row.sessionId,
    artifactType: row.artifactType,
    status: row.status,
    revision: row.revision,
    source: row.source,
    title: row.title,
    content: asRecord(row.content),
    changeSummary: row.changeSummary,
    linkedEntityType: row.linkedEntityType,
    linkedEntityId: row.linkedEntityId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapCreationAnalyticsRow(row: CreationAnalyticsEvent): CreationAnalyticsEventEntity {
  return {
    id: row.id,
    sessionId: row.sessionId,
    userId: row.userId,
    eventName: row.eventName,
    stage: row.stage,
    artifactType: row.artifactType ?? null,
    metadata: asNullableRecord(row.metadata),
    createdAt: row.createdAt,
  };
}

export class PrismaCreationSessionRepository implements CreationSessionRepository {
  constructor(private readonly db: DbClient) {}

  async create(input: {
    userId: string;
    universeId?: string | null;
    storyArcId?: string | null;
    episodeId?: string | null;
    mode?: CreationSessionMode;
    status?: CreationSessionStatus;
    stage?: CreationStage;
    title: string;
    briefSummary: CreativeBrief;
    activeArtifactId?: string | null;
    activeGenerationRunId?: string | null;
  }): Promise<CreationSessionEntity> {
    const row = await this.db.creationSession.create({
      data: {
        userId: input.userId,
        universeId: input.universeId ?? null,
        storyArcId: input.storyArcId ?? null,
        episodeId: input.episodeId ?? null,
        mode: input.mode ?? "onboarding",
        status: input.status ?? "active",
        stage: input.stage ?? "idea_capture",
        title: input.title,
        briefSummary: toJsonValue(input.briefSummary),
        activeArtifactId: input.activeArtifactId ?? null,
        activeGenerationRunId: input.activeGenerationRunId ?? null,
      },
    });
    return mapCreationSessionRow(row);
  }

  async findById(sessionId: string): Promise<CreationSessionEntity | null> {
    const row = await this.db.creationSession.findUnique({
      where: { id: sessionId },
    });
    return row ? mapCreationSessionRow(row) : null;
  }

  async listByUser(
    userId: string,
    filters?: {
      status?: CreationSessionStatus;
      mode?: CreationSessionMode;
      universeId?: string;
      limit?: number;
    },
  ): Promise<CreationSessionEntity[]> {
    const rows = await this.db.creationSession.findMany({
      where: {
        userId,
        ...(filters?.status ? { status: filters.status } : {}),
        ...(filters?.mode ? { mode: filters.mode } : {}),
        ...(filters?.universeId ? { universeId: filters.universeId } : {}),
      },
      orderBy: { updatedAt: "desc" },
      take: filters?.limit ?? 50,
    });
    return rows.map(mapCreationSessionRow);
  }

  async listByGenerationRunId(runId: string): Promise<CreationSessionEntity[]> {
    const rows = await this.db.creationSession.findMany({
      where: { activeGenerationRunId: runId },
    });
    return rows.map(mapCreationSessionRow);
  }

  async update(
    sessionId: string,
    data: Partial<{
      universeId: string | null;
      storyArcId: string | null;
      episodeId: string | null;
      mode: CreationSessionMode;
      status: CreationSessionStatus;
      stage: CreationStage;
      title: string;
      briefSummary: CreativeBrief;
      activeArtifactId: string | null;
      activeGenerationRunId: string | null;
    }>,
    expectedVersion?: number,
  ): Promise<CreationSessionEntity> {
    const updateData: Prisma.CreationSessionUncheckedUpdateManyInput = {
      ...(data.universeId !== undefined ? { universeId: data.universeId } : {}),
      ...(data.storyArcId !== undefined ? { storyArcId: data.storyArcId } : {}),
      ...(data.episodeId !== undefined ? { episodeId: data.episodeId } : {}),
      ...(data.mode !== undefined ? { mode: data.mode } : {}),
      ...(data.status !== undefined ? { status: data.status } : {}),
      ...(data.stage !== undefined ? { stage: data.stage } : {}),
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.briefSummary !== undefined ? { briefSummary: toJsonValue(data.briefSummary) } : {}),
      ...(data.activeArtifactId !== undefined ? { activeArtifactId: data.activeArtifactId } : {}),
      ...(data.activeGenerationRunId !== undefined
        ? { activeGenerationRunId: data.activeGenerationRunId }
        : {}),
      version: { increment: 1 },
    };

    if (expectedVersion !== undefined) {
      const updated = await this.db.creationSession.updateMany({
        where: { id: sessionId, version: expectedVersion },
        data: updateData,
      });
      if (updated.count === 0) {
        const existing = await this.db.creationSession.findUnique({ where: { id: sessionId } });
        if (!existing) {
          throw new NotFoundError("Creation session was not found.");
        }
        throw new ConflictError(
          `Creation session was updated concurrently (expected version ${expectedVersion}, actual ${existing.version}).`,
          "STALE_VERSION",
        );
      }
      const refreshed = await this.db.creationSession.findUnique({ where: { id: sessionId } });
      if (!refreshed) {
        throw new NotFoundError("Creation session was not found.");
      }
      return mapCreationSessionRow(refreshed);
    }

    try {
      const row = await this.db.creationSession.update({
        where: { id: sessionId },
        data: updateData,
      });
      return mapCreationSessionRow(row);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
        throw new NotFoundError("Creation session was not found.");
      }
      throw error;
    }
  }
}

export class PrismaCreationMessageRepository implements CreationMessageRepository {
  constructor(private readonly db: DbClient) {}

  async create(input: {
    sessionId: string;
    role: CreationMessageRole;
    messageType: CreationMessageType;
    content: string;
    structuredPayload?: Record<string, unknown> | null;
    clientMessageId?: string | null;
  }): Promise<{ message: CreationMessageEntity; created: boolean }> {
    const clientMessageId = input.clientMessageId?.trim() || null;
    if (clientMessageId) {
      const existing = await this.db.creationMessage.findUnique({
        where: {
          sessionId_clientMessageId: {
            sessionId: input.sessionId,
            clientMessageId,
          },
        },
      });
      if (existing) {
        return { message: mapCreationMessageRow(existing), created: false };
      }
    }

    try {
      const row = await this.db.creationMessage.create({
        data: {
          sessionId: input.sessionId,
          role: input.role,
          messageType: input.messageType,
          content: input.content,
          structuredPayload:
            input.structuredPayload !== undefined && input.structuredPayload !== null
              ? toJsonValue(input.structuredPayload)
              : Prisma.JsonNull,
          clientMessageId,
        },
      });
      return { message: mapCreationMessageRow(row), created: true };
    } catch (error) {
      if (clientMessageId && isUniqueConstraintError(error)) {
        const existing = await this.db.creationMessage.findUnique({
          where: {
            sessionId_clientMessageId: {
              sessionId: input.sessionId,
              clientMessageId,
            },
          },
        });
        if (existing) {
          return { message: mapCreationMessageRow(existing), created: false };
        }
      }
      throw error;
    }
  }

  async findById(messageId: string): Promise<CreationMessageEntity | null> {
    const row = await this.db.creationMessage.findUnique({
      where: { id: messageId },
    });
    return row ? mapCreationMessageRow(row) : null;
  }

  async findByClientMessageId(
    sessionId: string,
    clientMessageId: string,
  ): Promise<CreationMessageEntity | null> {
    const row = await this.db.creationMessage.findUnique({
      where: {
        sessionId_clientMessageId: {
          sessionId,
          clientMessageId,
        },
      },
    });
    return row ? mapCreationMessageRow(row) : null;
  }

  async listBySession(
    sessionId: string,
    options?: {
      limit?: number;
      afterCreatedAt?: Date;
      order?: "asc" | "desc";
    },
  ): Promise<CreationMessageEntity[]> {
    const rows = await this.db.creationMessage.findMany({
      where: {
        sessionId,
        ...(options?.afterCreatedAt ? { createdAt: { gt: options.afterCreatedAt } } : {}),
      },
      orderBy: [{ createdAt: options?.order ?? "asc" }, { id: "asc" }],
      ...(options?.limit ? { take: options.limit } : {}),
    });
    return rows.map(mapCreationMessageRow);
  }
}

export class PrismaCreationArtifactRepository implements CreationArtifactRepository {
  constructor(private readonly db: DbClient) {}

  async createRevision(input: {
    sessionId: string;
    artifactType: CreationArtifactType;
    status: CreationArtifactStatus;
    source: CreationArtifactEntity["source"];
    title: string;
    content: Record<string, unknown>;
    changeSummary?: string | null;
    linkedEntityType?: string | null;
    linkedEntityId?: string | null;
  }): Promise<CreationArtifactEntity> {
    const latest = await this.db.creationArtifact.findFirst({
      where: {
        sessionId: input.sessionId,
        artifactType: input.artifactType,
      },
      orderBy: { revision: "desc" },
    });
    const nextRevision = (latest?.revision ?? 0) + 1;
    const row = await this.db.creationArtifact.create({
      data: {
        sessionId: input.sessionId,
        artifactType: input.artifactType,
        status: input.status,
        revision: nextRevision,
        source: input.source,
        title: input.title,
        content: toJsonValue(input.content),
        changeSummary: input.changeSummary ?? null,
        linkedEntityType: input.linkedEntityType ?? null,
        linkedEntityId: input.linkedEntityId ?? null,
      },
    });
    return mapCreationArtifactRow(row);
  }

  async findById(artifactId: string): Promise<CreationArtifactEntity | null> {
    const row = await this.db.creationArtifact.findUnique({
      where: { id: artifactId },
    });
    return row ? mapCreationArtifactRow(row) : null;
  }

  async findLatestByType(
    sessionId: string,
    artifactType: CreationArtifactType,
  ): Promise<CreationArtifactEntity | null> {
    const row = await this.db.creationArtifact.findFirst({
      where: { sessionId, artifactType },
      orderBy: { revision: "desc" },
    });
    return row ? mapCreationArtifactRow(row) : null;
  }

  async listBySession(sessionId: string): Promise<CreationArtifactEntity[]> {
    const rows = await this.db.creationArtifact.findMany({
      where: { sessionId },
      orderBy: [{ createdAt: "desc" }, { revision: "desc" }],
    });
    return rows.map(mapCreationArtifactRow);
  }

  async listLatestBySession(sessionId: string): Promise<CreationArtifactEntity[]> {
    const rows = await this.db.creationArtifact.findMany({
      where: { sessionId },
      orderBy: [{ artifactType: "asc" }, { revision: "desc" }],
    });
    const latestByType = new Map<string, CreationArtifactEntity>();
    for (const row of rows) {
      if (!latestByType.has(row.artifactType)) {
        latestByType.set(row.artifactType, mapCreationArtifactRow(row));
      }
    }
    return Array.from(latestByType.values()).sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
    );
  }

  async updateStatus(
    artifactId: string,
    status: CreationArtifactStatus,
    changeSummary?: string | null,
  ): Promise<CreationArtifactEntity> {
    const row = await this.db.creationArtifact.update({
      where: { id: artifactId },
      data: {
        status,
        ...(changeSummary !== undefined ? { changeSummary } : {}),
      },
    });
    return mapCreationArtifactRow(row);
  }

  async markPreviousSuperseded(
    sessionId: string,
    artifactType: CreationArtifactType,
    exceptArtifactId: string,
  ): Promise<void> {
    await this.db.creationArtifact.updateMany({
      where: {
        sessionId,
        artifactType,
        id: { not: exceptArtifactId },
        status: { not: "superseded" },
      },
      data: {
        status: "superseded",
      },
    });
  }
}

export class PrismaCreationAnalyticsRepository implements CreationAnalyticsRepository {
  constructor(private readonly db: DbClient) {}

  async record(input: {
    sessionId: string;
    userId: string;
    eventName: CreationAnalyticsEventName;
    stage: CreationStage;
    artifactType?: CreationArtifactType | null;
    metadata?: Record<string, unknown> | null;
  }): Promise<CreationAnalyticsEventEntity> {
    const row = await this.db.creationAnalyticsEvent.create({
      data: {
        sessionId: input.sessionId,
        userId: input.userId,
        eventName: input.eventName,
        stage: input.stage,
        artifactType: input.artifactType ?? null,
        metadata:
          input.metadata !== undefined && input.metadata !== null
            ? toJsonValue(input.metadata)
            : Prisma.JsonNull,
      },
    });
    return mapCreationAnalyticsRow(row);
  }

  async listBySession(sessionId: string): Promise<CreationAnalyticsEventEntity[]> {
    const rows = await this.db.creationAnalyticsEvent.findMany({
      where: { sessionId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return rows.map(mapCreationAnalyticsRow);
  }
}

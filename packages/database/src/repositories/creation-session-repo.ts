import {
  changeImpactReportSchema,
  creativeBriefSchema,
  proposedChangeOperationSchema,
  sessionCreativeStateSchema,
  type CreativeBrief,
  type CreativeDecisionStatus,
  type CreativeDecisionUpdate,
  type CreationAnalyticsEventName,
  type CreationArtifactStatus,
  type CreationArtifactType,
  type CreationMessageRole,
  type CreationMessageType,
  type CreationSessionMode,
  type CreationSessionStatus,
  type CreationStage,
  type SessionCreativeState,
  type StoryChangePlanStatus,
  type StoryDependencyProvenance,
  type StoryDependencyStatus,
} from "@story-engine/contracts";
import {
  buildCanonicalDecisionKey,
  normalizeCanonicalDecisionTopic,
  type CreationAnalyticsEventEntity,
  type CreationAnalyticsRepository,
  type CreationArtifactEntity,
  type CreationArtifactRepository,
  type CreationDecisionEntity,
  type CreationDecisionRepository,
  type CreationMessageEntity,
  type CreationMessageRepository,
  type CreationSessionEntity,
  type CreationSessionRepository,
  type StoryChangePlanEntity,
  type StoryChangePlanRepository,
  type StoryDependencyEntity,
  type StoryDependencyRepository,
  type StoryDependencyUpsertInput,
  type UniverseCreationAuthorizationEntity,
  type UniverseCreationAuthorizationRepository,
} from "@story-engine/domain";
import { ConflictError, NotFoundError } from "@story-engine/shared";
import {
  Prisma,
  type CreationAnalyticsEvent,
  type CreationArtifact,
  type CreationDecision,
  type CreationMessage,
  type CreationSession,
  type StoryChangePlan,
  type StoryDependency,
  type UniverseCreationAuthorization,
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

function parseSessionCreativeState(value: unknown): SessionCreativeState {
  const parsed = sessionCreativeStateSchema.safeParse(asRecord(value));
  if (parsed.success) {
    return parsed.data;
  }
  return sessionCreativeStateSchema.parse({});
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function normalizeDecisionTopicSlug(input: string): string {
  return normalizeCanonicalDecisionTopic(input);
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
    creativeState: parseSessionCreativeState(row.creativeState),
    activeArtifactId: row.activeArtifactId,
    activeGenerationRunId: row.activeGenerationRunId,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapCreationDecisionRow(row: CreationDecision): CreationDecisionEntity {
  return {
    id: row.id,
    sessionId: row.sessionId,
    decisionKey: row.decisionKey,
    topic: row.topic,
    value: row.value,
    status: row.status,
    origin: row.origin,
    rationale: row.rationale,
    relatedSections: asStringArray(row.relatedSections),
    revision: row.revision,
    artifactType: row.artifactType ?? null,
    artifactRevision: row.artifactRevision ?? null,
    sourceMessageId: row.sourceMessageId ?? null,
    confidence: row.confidence ?? null,
    relatedDecisionIds: asStringArray(row.relatedDecisionIds),
    supersededByDecisionId: row.supersededByDecisionId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapStoryDependencyRow(row: StoryDependency): StoryDependencyEntity {
  return {
    id: row.id,
    sessionId: row.sessionId,
    dependencyKey: row.dependencyKey,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    sourceField: row.sourceField,
    targetType: row.targetType,
    targetId: row.targetId,
    targetField: row.targetField,
    dependencyType: row.dependencyType,
    description: row.description,
    provenance: row.provenance,
    confidence: row.confidence,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapStoryChangePlanRow(row: StoryChangePlan): StoryChangePlanEntity {
  const parsedImpact = changeImpactReportSchema.safeParse(row.impactReport);
  const impactReport = parsedImpact.success
    ? parsedImpact.data
    : {
        requestedChangeSummary: row.summary,
        scope: row.scope,
        impacts: [],
        canonConflicts: [],
        rejectedDirectionConflicts: [],
        approvedEpisodeWarnings: [],
        requiresConfirmation: true,
      };
  const rawOps = Array.isArray(row.operations) ? row.operations : [];
  const operations = rawOps
    .map((item) => proposedChangeOperationSchema.safeParse(item))
    .filter((res) => res.success)
    .map((res) => res.data);

  return {
    id: row.id,
    sessionId: row.sessionId,
    title: row.title,
    summary: row.summary,
    creativeRationale: row.creativeRationale,
    tradeoffs: asStringArray(row.tradeoffs),
    scope: row.scope,
    status: row.status,
    impactReport,
    operations,
    sourceMessageId: row.sourceMessageId ?? null,
    approvedMessageId: row.approvedMessageId ?? null,
    executionSummary: row.executionSummary ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapUniverseAuthorizationRow(
  row: UniverseCreationAuthorization,
): UniverseCreationAuthorizationEntity {
  return {
    id: row.id,
    sessionId: row.sessionId,
    userId: row.userId,
    conceptArtifactId: row.conceptArtifactId,
    conceptRevision: row.conceptRevision,
    briefArtifactId: row.briefArtifactId,
    briefRevision: row.briefRevision,
    authorizationMethod:
      row.authorizationMethod === "natural_language" ? "natural_language" : "button",
    authorizationText: row.authorizationText,
    idempotencyKey: row.idempotencyKey,
    universeId: row.universeId,
    generationRunId: row.generationRunId,
    jobId: row.jobId,
    authorizedAt: row.authorizedAt,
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
    creativeState?: SessionCreativeState;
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
        creativeState: toJsonValue(input.creativeState ?? sessionCreativeStateSchema.parse({})),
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
      creativeState: SessionCreativeState;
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
      ...(data.creativeState !== undefined
        ? { creativeState: toJsonValue(data.creativeState) }
        : {}),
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

const UUID_COLUMN_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sanitizeOptionalUuid(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return UUID_COLUMN_REGEX.test(trimmed) ? trimmed : null;
}

export class PrismaCreationDecisionRepository implements CreationDecisionRepository {
  constructor(private readonly db: DbClient) {}

  async listBySession(
    sessionId: string,
    filters?: { status?: CreativeDecisionStatus },
  ): Promise<CreationDecisionEntity[]> {
    const rows = await this.db.creationDecision.findMany({
      where: {
        sessionId,
        ...(filters?.status ? { status: filters.status } : {}),
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    return rows.map(mapCreationDecisionRow);
  }

  async upsertDecision(
    sessionId: string,
    update: CreativeDecisionUpdate,
  ): Promise<CreationDecisionEntity> {
    const canonicalTopic = normalizeCanonicalDecisionTopic(update.topic);
    const safeStatus: CreativeDecisionStatus =
      update.origin === "ai" &&
      (update.status === "user_approved" || update.status === "user_established")
        ? "ai_proposed"
        : update.status;
    const normalizedKeySuffix = update.decisionKey?.includes(":")
      ? update.decisionKey.split(":").slice(1).join(":")
      : null;
    const decisionKey =
      normalizedKeySuffix && safeStatus !== "user_rejected"
        ? `${canonicalTopic}:${normalizedKeySuffix}`
        : buildCanonicalDecisionKey({
            topic: canonicalTopic,
            value: update.value,
            status: safeStatus,
          });

    let existing = await this.db.creationDecision.findUnique({
      where: {
        sessionId_decisionKey: {
          sessionId,
          decisionKey,
        },
      },
    });

    if (!existing && safeStatus !== "user_rejected") {
      const candidates = await this.db.creationDecision.findMany({
        where: {
          sessionId,
          status: { notIn: ["superseded", "user_rejected"] },
        },
        orderBy: [{ updatedAt: "desc" }],
      });
      existing =
        candidates.find((row) => normalizeCanonicalDecisionTopic(row.topic) === canonicalTopic) ??
        null;
    }

    if (existing) {
      const isExistingUserProtected =
        existing.status === "user_approved" || existing.status === "user_established";
      if (
        isExistingUserProtected &&
        update.origin !== "user" &&
        safeStatus !== "user_approved" &&
        safeStatus !== "superseded"
      ) {
        return mapCreationDecisionRow(existing);
      }
      if (existing.status === "user_rejected" && !update.allowOverrideRejected) {
        return mapCreationDecisionRow(existing);
      }

      const changed =
        existing.value !== update.value ||
        existing.status !== safeStatus ||
        existing.origin !== update.origin ||
        existing.topic !== canonicalTopic;

      const row = await this.db.creationDecision.update({
        where: { id: existing.id },
        data: {
          decisionKey,
          topic: canonicalTopic,
          value: update.value,
          status: safeStatus,
          origin: update.origin,
          ...(update.rationale !== undefined ? { rationale: update.rationale } : {}),
          relatedSections: toJsonValue(update.relatedSections),
          ...(update.artifactType !== undefined ? { artifactType: update.artifactType } : {}),
          ...(update.artifactRevision !== undefined
            ? { artifactRevision: update.artifactRevision }
            : {}),
          ...(update.sourceMessageId !== undefined
            ? { sourceMessageId: sanitizeOptionalUuid(update.sourceMessageId) }
            : {}),
          ...(update.confidence !== undefined ? { confidence: update.confidence } : {}),
          ...(update.relatedDecisionIds !== undefined
            ? { relatedDecisionIds: toJsonValue(update.relatedDecisionIds) }
            : {}),
          ...(update.supersededByDecisionId !== undefined
            ? { supersededByDecisionId: sanitizeOptionalUuid(update.supersededByDecisionId) }
            : {}),
          ...(changed ? { revision: { increment: 1 } } : {}),
        },
      });
      return mapCreationDecisionRow(row);
    }

    const row = await this.db.creationDecision.create({
      data: {
        sessionId,
        decisionKey,
        topic: canonicalTopic,
        value: update.value,
        status: safeStatus,
        origin: update.origin,
        rationale: update.rationale ?? null,
        relatedSections: toJsonValue(update.relatedSections),
        revision: 1,
        artifactType: update.artifactType ?? null,
        artifactRevision: update.artifactRevision ?? null,
        sourceMessageId: sanitizeOptionalUuid(update.sourceMessageId),
        confidence: update.confidence ?? null,
        relatedDecisionIds: toJsonValue(update.relatedDecisionIds ?? []),
        supersededByDecisionId: sanitizeOptionalUuid(update.supersededByDecisionId),
      },
    });
    return mapCreationDecisionRow(row);
  }

  async upsertMany(
    sessionId: string,
    updates: CreativeDecisionUpdate[],
  ): Promise<CreationDecisionEntity[]> {
    const results: CreationDecisionEntity[] = [];
    for (const item of updates) {
      results.push(await this.upsertDecision(sessionId, item));
    }
    return results;
  }

  async supersedeDecision(
    sessionId: string,
    decisionId: string,
    supersededByDecisionId: string | null,
  ): Promise<CreationDecisionEntity | null> {
    const existing = await this.db.creationDecision.findUnique({
      where: { id: decisionId },
    });
    if (!existing || existing.sessionId !== sessionId) {
      return null;
    }
    const historicalKey = existing.decisionKey.includes(":superseded:")
      ? existing.decisionKey
      : `${normalizeDecisionTopicSlug(existing.topic)}:superseded:${existing.revision}:${existing.id.slice(0, 8)}`;
    const updated = await this.db.creationDecision.update({
      where: { id: decisionId },
      data: {
        status: "superseded",
        decisionKey: historicalKey,
        supersededByDecisionId: sanitizeOptionalUuid(supersededByDecisionId),
        revision: { increment: 1 },
      },
    });
    return mapCreationDecisionRow(updated);
  }
}

export class PrismaUniverseCreationAuthorizationRepository
  implements UniverseCreationAuthorizationRepository
{
  constructor(private readonly db: DbClient) {}

  async create(input: {
    sessionId: string;
    userId: string;
    conceptArtifactId: string;
    conceptRevision: number;
    briefArtifactId: string;
    briefRevision: number;
    authorizationMethod: "button" | "natural_language";
    authorizationText?: string | null;
    idempotencyKey: string;
    universeId?: string | null;
    generationRunId?: string | null;
    jobId?: string | null;
  }): Promise<{ authorization: UniverseCreationAuthorizationEntity; created: boolean }> {
    const byKey = await this.findByIdempotencyKey(input.idempotencyKey);
    if (byKey) {
      return { authorization: byKey, created: false };
    }
    const byRevs = await this.findBySessionAndRevisions(
      input.sessionId,
      input.conceptRevision,
      input.briefRevision,
    );
    if (byRevs) {
      return { authorization: byRevs, created: false };
    }

    try {
      const row = await this.db.universeCreationAuthorization.create({
        data: {
          sessionId: input.sessionId,
          userId: input.userId,
          conceptArtifactId: input.conceptArtifactId,
          conceptRevision: input.conceptRevision,
          briefArtifactId: input.briefArtifactId,
          briefRevision: input.briefRevision,
          authorizationMethod: input.authorizationMethod,
          authorizationText: input.authorizationText ?? null,
          idempotencyKey: input.idempotencyKey,
          universeId: input.universeId ?? null,
          generationRunId: input.generationRunId ?? null,
          jobId: input.jobId ?? null,
        },
      });
      return { authorization: mapUniverseAuthorizationRow(row), created: true };
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const existing =
          (await this.findByIdempotencyKey(input.idempotencyKey)) ??
          (await this.findBySessionAndRevisions(
            input.sessionId,
            input.conceptRevision,
            input.briefRevision,
          ));
        if (existing) {
          return { authorization: existing, created: false };
        }
      }
      throw error;
    }
  }

  async findBySessionAndRevisions(
    sessionId: string,
    conceptRevision: number,
    briefRevision: number,
  ): Promise<UniverseCreationAuthorizationEntity | null> {
    const row = await this.db.universeCreationAuthorization.findUnique({
      where: {
        sessionId_conceptRevision_briefRevision: {
          sessionId,
          conceptRevision,
          briefRevision,
        },
      },
    });
    return row ? mapUniverseAuthorizationRow(row) : null;
  }

  async findByIdempotencyKey(
    idempotencyKey: string,
  ): Promise<UniverseCreationAuthorizationEntity | null> {
    const row = await this.db.universeCreationAuthorization.findUnique({
      where: { idempotencyKey },
    });
    return row ? mapUniverseAuthorizationRow(row) : null;
  }

  async findLatestBySession(
    sessionId: string,
  ): Promise<UniverseCreationAuthorizationEntity | null> {
    const row = await this.db.universeCreationAuthorization.findFirst({
      where: { sessionId },
      orderBy: { authorizedAt: "desc" },
    });
    return row ? mapUniverseAuthorizationRow(row) : null;
  }

  async updateDispatchRefs(
    id: string,
    data: Partial<{
      universeId: string | null;
      generationRunId: string | null;
      jobId: string | null;
    }>,
  ): Promise<UniverseCreationAuthorizationEntity> {
    const row = await this.db.universeCreationAuthorization.update({
      where: { id },
      data: {
        ...(data.universeId !== undefined ? { universeId: data.universeId } : {}),
        ...(data.generationRunId !== undefined ? { generationRunId: data.generationRunId } : {}),
        ...(data.jobId !== undefined ? { jobId: data.jobId } : {}),
      },
    });
    return mapUniverseAuthorizationRow(row);
  }
}

export class PrismaStoryDependencyRepository implements StoryDependencyRepository {
  constructor(private readonly db: DbClient) {}

  async listBySession(
    sessionId: string,
    filters?: { status?: StoryDependencyStatus; provenance?: StoryDependencyProvenance },
  ): Promise<StoryDependencyEntity[]> {
    const rows = await this.db.storyDependency.findMany({
      where: {
        sessionId,
        ...(filters?.status ? { status: filters.status } : {}),
        ...(filters?.provenance ? { provenance: filters.provenance } : {}),
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    });
    return rows.map(mapStoryDependencyRow);
  }

  async upsertMany(
    sessionId: string,
    dependencies: StoryDependencyUpsertInput[],
  ): Promise<StoryDependencyEntity[]> {
    const results: StoryDependencyEntity[] = [];
    for (const dep of dependencies) {
      const row = await this.db.storyDependency.upsert({
        where: {
          sessionId_dependencyKey: {
            sessionId,
            dependencyKey: dep.dependencyKey,
          },
        },
        update: {
          sourceType: dep.sourceType,
          sourceId: dep.sourceId,
          sourceField: dep.sourceField ?? "",
          targetType: dep.targetType,
          targetId: dep.targetId,
          targetField: dep.targetField ?? "",
          dependencyType: dep.dependencyType,
          description: dep.description,
          provenance: dep.provenance ?? "deterministic",
          confidence: dep.confidence ?? 1,
          status: dep.status ?? "active",
        },
        create: {
          sessionId,
          dependencyKey: dep.dependencyKey,
          sourceType: dep.sourceType,
          sourceId: dep.sourceId,
          sourceField: dep.sourceField ?? "",
          targetType: dep.targetType,
          targetId: dep.targetId,
          targetField: dep.targetField ?? "",
          dependencyType: dep.dependencyType,
          description: dep.description,
          provenance: dep.provenance ?? "deterministic",
          confidence: dep.confidence ?? 1,
          status: dep.status ?? "active",
        },
      });
      results.push(mapStoryDependencyRow(row));
    }
    return results;
  }

  async markStaleForSource(
    sessionId: string,
    sourceType: string,
    sourceId: string,
    exceptKeys?: string[],
  ): Promise<void> {
    await this.db.storyDependency.updateMany({
      where: {
        sessionId,
        sourceType,
        sourceId,
        status: "active",
        ...(exceptKeys && exceptKeys.length > 0 ? { dependencyKey: { notIn: exceptKeys } } : {}),
      },
      data: { status: "stale" },
    });
  }
}

export class PrismaStoryChangePlanRepository implements StoryChangePlanRepository {
  constructor(private readonly db: DbClient) {}

  async create(input: {
    sessionId: string;
    title: string;
    summary: string;
    creativeRationale: string;
    tradeoffs?: string[];
    scope: StoryChangePlanEntity["scope"];
    status?: StoryChangePlanStatus;
    impactReport: StoryChangePlanEntity["impactReport"];
    operations: StoryChangePlanEntity["operations"];
    sourceMessageId?: string | null;
  }): Promise<StoryChangePlanEntity> {
    const row = await this.db.storyChangePlan.create({
      data: {
        sessionId: input.sessionId,
        title: input.title,
        summary: input.summary,
        creativeRationale: input.creativeRationale,
        tradeoffs: toJsonValue(input.tradeoffs ?? []),
        scope: input.scope,
        status: input.status ?? "proposed",
        impactReport: toJsonValue(input.impactReport),
        operations: toJsonValue(input.operations),
        sourceMessageId: sanitizeOptionalUuid(input.sourceMessageId),
      },
    });
    return mapStoryChangePlanRow(row);
  }

  async findById(planId: string): Promise<StoryChangePlanEntity | null> {
    const row = await this.db.storyChangePlan.findUnique({ where: { id: planId } });
    return row ? mapStoryChangePlanRow(row) : null;
  }

  async findPendingBySession(sessionId: string): Promise<StoryChangePlanEntity | null> {
    const row = await this.db.storyChangePlan.findFirst({
      where: {
        sessionId,
        status: { in: ["proposed", "approved", "executing"] },
      },
      orderBy: [{ updatedAt: "desc" }],
    });
    return row ? mapStoryChangePlanRow(row) : null;
  }

  async listBySession(
    sessionId: string,
    filters?: { status?: StoryChangePlanStatus; limit?: number },
  ): Promise<StoryChangePlanEntity[]> {
    const rows = await this.db.storyChangePlan.findMany({
      where: {
        sessionId,
        ...(filters?.status ? { status: filters.status } : {}),
      },
      orderBy: [{ updatedAt: "desc" }],
      ...(filters?.limit ? { take: filters.limit } : {}),
    });
    return rows.map(mapStoryChangePlanRow);
  }

  async updateStatus(
    planId: string,
    data: Partial<{
      status: StoryChangePlanStatus;
      approvedMessageId: string | null;
      executionSummary: string | null;
      operations: StoryChangePlanEntity["operations"];
    }>,
  ): Promise<StoryChangePlanEntity> {
    const row = await this.db.storyChangePlan.update({
      where: { id: planId },
      data: {
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.approvedMessageId !== undefined
          ? { approvedMessageId: sanitizeOptionalUuid(data.approvedMessageId) }
          : {}),
        ...(data.executionSummary !== undefined
          ? { executionSummary: data.executionSummary }
          : {}),
        ...(data.operations !== undefined ? { operations: toJsonValue(data.operations) } : {}),
      },
    });
    return mapStoryChangePlanRow(row);
  }

  async markPendingSuperseded(sessionId: string, exceptPlanId?: string): Promise<void> {
    await this.db.storyChangePlan.updateMany({
      where: {
        sessionId,
        status: "proposed",
        ...(exceptPlanId ? { id: { not: exceptPlanId } } : {}),
      },
      data: { status: "superseded" },
    });
  }
}

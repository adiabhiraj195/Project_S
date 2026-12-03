import type { MemoryLayer } from "@story-engine/contracts";
import type {
  CanonAndMemoryRepository,
  CanonicalEventEntity,
  CharacterKnowledgeEntity,
  MemoryChunkInput,
  MemoryRecordEntity,
  PlotThreadEntity,
  ProposedChangeRepository,
  ProposedMemoryChangeEntity,
} from "@story-engine/domain";
import {
  Prisma,
  type CanonicalEvent,
  type CharacterKnowledge,
  type MemoryRecord,
  type PlotThread,
  type ProposedMemoryChange,
} from "../client.js";
import { asRecord, asRecordArray, asStringArray, toInputJson, type DbClient } from "./mappers.js";

function mapCanonicalEvent(row: CanonicalEvent): CanonicalEventEntity {
  return {
    id: row.id,
    universeId: row.universeId,
    storyArcId: row.storyArcId,
    episodeId: row.episodeId,
    episodeVersionId: row.episodeVersionId,
    sourceProposalId: row.sourceProposalId,
    eventType: row.eventType,
    scope: row.scope,
    description: row.description,
    payload: asRecord(row.payload),
    effectiveSequence: row.effectiveSequence,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt,
    createdAt: row.createdAt,
  };
}

function mapCharacterKnowledge(row: CharacterKnowledge): CharacterKnowledgeEntity {
  return {
    id: row.id,
    universeId: row.universeId,
    characterId: row.characterId,
    canonicalEventId: row.canonicalEventId,
    factSummary: row.factSummary,
    knowledgeState: row.knowledgeState,
    sourceType: row.sourceType,
    sourceCharacterId: row.sourceCharacterId,
    evidence: asRecordArray(row.evidence),
    confidence: row.confidence,
    scopeType: row.scopeType,
    scopeId: row.scopeId,
    validFrom: row.validFrom,
    validUntil: row.validUntil,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapMemoryRecord(row: MemoryRecord): MemoryRecordEntity {
  return {
    id: row.id,
    universeId: row.universeId,
    storyArcId: row.storyArcId,
    characterId: row.characterId,
    episodeId: row.episodeId,
    memoryLayer: row.memoryLayer,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    sourceVersion: row.sourceVersion,
    chunkIndex: row.chunkIndex,
    memoryType: row.memoryType,
    content: row.content,
    metadata: asRecord(row.metadata),
    embeddingModel: row.embeddingModel,
    indexedAt: row.indexedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toVectorLiteral(vector: number[]): string {
  for (const val of vector) {
    if (!Number.isFinite(val)) {
      throw new Error("Embedding vector contains non-finite value.");
    }
  }
  return `[${vector.join(",")}]`;
}

function mapPlotThread(row: PlotThread): PlotThreadEntity {
  return {
    id: row.id,
    universeId: row.universeId,
    storyArcId: row.storyArcId,
    title: row.title,
    description: row.description,
    status: row.status,
    introducedByEpisodeId: row.introducedByEpisodeId,
    resolvedByEpisodeId: row.resolvedByEpisodeId,
    metadata: asRecord(row.metadata),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapProposal(row: ProposedMemoryChange): ProposedMemoryChangeEntity {
  return {
    id: row.id,
    generationRunId: row.generationRunId,
    episodeId: row.episodeId,
    episodeVersionId: row.episodeVersionId,
    changeType: row.changeType,
    scope: row.scope,
    targetEntityType: row.targetEntityType,
    targetEntityId: row.targetEntityId,
    targetEntityLabel: row.targetEntityLabel,
    proposal: asRecord(row.proposal),
    evidence: asRecordArray(row.evidence),
    rationale: row.rationale,
    confidence: row.confidence,
    potentialConflicts: asStringArray(row.potentialConflicts),
    requiresUserApproval: row.requiresUserApproval,
    severity: row.severity,
    status: row.status,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt,
    reviewNote: row.reviewNote,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PrismaCanonAndMemoryRepository implements CanonAndMemoryRepository {
  constructor(private readonly db: DbClient) {}

  async getNextEffectiveSequence(universeId: string): Promise<number> {
    const latest = await this.db.canonicalEvent.findFirst({
      where: { universeId },
      orderBy: { effectiveSequence: "desc" },
      select: { effectiveSequence: true },
    });
    return (latest?.effectiveSequence ?? 0) + 1;
  }

  async createCanonicalEvent(
    input: Omit<CanonicalEventEntity, "id" | "createdAt" | "approvedAt">,
  ): Promise<CanonicalEventEntity> {
    const row = await this.db.canonicalEvent.create({
      data: {
        universeId: input.universeId,
        storyArcId: input.storyArcId,
        episodeId: input.episodeId,
        episodeVersionId: input.episodeVersionId,
        sourceProposalId: input.sourceProposalId,
        eventType: input.eventType,
        scope: input.scope,
        description: input.description,
        payload: toInputJson(input.payload),
        effectiveSequence: input.effectiveSequence,
        approvedBy: input.approvedBy,
      },
    });
    return mapCanonicalEvent(row);
  }

  async findCanonicalEventByProposalId(proposalId: string): Promise<CanonicalEventEntity | null> {
    const row = await this.db.canonicalEvent.findUnique({
      where: { sourceProposalId: proposalId },
    });
    return row ? mapCanonicalEvent(row) : null;
  }

  async listCanonicalEvents(
    universeId: string,
    storyArcId?: string,
  ): Promise<CanonicalEventEntity[]> {
    const rows = await this.db.canonicalEvent.findMany({
      where: {
        universeId,
        ...(storyArcId
          ? {
              OR: [{ scope: "UNIVERSE" }, { storyArcId }],
            }
          : {}),
      },
      orderBy: { effectiveSequence: "asc" },
    });
    return rows.map(mapCanonicalEvent);
  }

  async createCharacterKnowledge(
    input: Omit<CharacterKnowledgeEntity, "id" | "createdAt" | "updatedAt" | "validFrom"> & {
      validFrom?: Date;
    },
  ): Promise<CharacterKnowledgeEntity> {
    const row = await this.db.characterKnowledge.create({
      data: {
        universeId: input.universeId,
        characterId: input.characterId,
        canonicalEventId: input.canonicalEventId,
        factSummary: input.factSummary,
        knowledgeState: input.knowledgeState,
        sourceType: input.sourceType,
        sourceCharacterId: input.sourceCharacterId,
        evidence: toInputJson(input.evidence),
        confidence: input.confidence,
        scopeType: input.scopeType,
        scopeId: input.scopeId,
        validFrom: input.validFrom ?? new Date(),
        validUntil: input.validUntil,
      },
    });
    return mapCharacterKnowledge(row);
  }

  async listCharacterKnowledge(
    universeId: string,
    characterIds?: string[],
    scopeId?: string,
  ): Promise<CharacterKnowledgeEntity[]> {
    const rows = await this.db.characterKnowledge.findMany({
      where: {
        universeId,
        validUntil: null,
        ...(characterIds && characterIds.length > 0 ? { characterId: { in: characterIds } } : {}),
        ...(scopeId
          ? {
              OR: [{ scopeType: "UNIVERSE" }, { scopeId }],
            }
          : {}),
      },
      orderBy: { validFrom: "desc" },
    });
    return rows.map(mapCharacterKnowledge);
  }

  async listPlotThreads(universeId: string, storyArcId?: string): Promise<PlotThreadEntity[]> {
    const rows = await this.db.plotThread.findMany({
      where: {
        universeId,
        ...(storyArcId ? { storyArcId } : {}),
      },
      orderBy: { createdAt: "asc" },
    });
    return rows.map(mapPlotThread);
  }

  async findPlotThreadById(id: string): Promise<PlotThreadEntity | null> {
    const row = await this.db.plotThread.findUnique({ where: { id } });
    return row ? mapPlotThread(row) : null;
  }

  async createPlotThread(
    input: Omit<PlotThreadEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<PlotThreadEntity> {
    const row = await this.db.plotThread.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        universeId: input.universeId,
        storyArcId: input.storyArcId,
        title: input.title,
        description: input.description,
        status: input.status,
        introducedByEpisodeId: input.introducedByEpisodeId,
        resolvedByEpisodeId: input.resolvedByEpisodeId,
        metadata: toInputJson(input.metadata),
      },
    });
    return mapPlotThread(row);
  }

  async updatePlotThread(id: string, data: Partial<PlotThreadEntity>): Promise<PlotThreadEntity> {
    const row = await this.db.plotThread.update({
      where: { id },
      data: {
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.resolvedByEpisodeId !== undefined
          ? { resolvedByEpisodeId: data.resolvedByEpisodeId }
          : {}),
        ...(data.metadata !== undefined ? { metadata: toInputJson(data.metadata) } : {}),
      },
    });
    return mapPlotThread(row);
  }

  async replaceSourceMemoryChunks(params: {
    universeId: string;
    sourceType: string;
    sourceId: string;
    chunks: MemoryChunkInput[];
  }): Promise<MemoryRecordEntity[]> {
    await this.db.memoryRecord.deleteMany({
      where: {
        universeId: params.universeId,
        sourceType: params.sourceType,
        sourceId: params.sourceId,
      },
    });

    const createdRecords: MemoryRecordEntity[] = [];
    for (const chunk of params.chunks) {
      const row = await this.db.memoryRecord.create({
        data: {
          universeId: params.universeId,
          storyArcId: chunk.storyArcId,
          characterId: chunk.characterId,
          episodeId: chunk.episodeId,
          memoryLayer: chunk.memoryLayer,
          sourceType: params.sourceType,
          sourceId: params.sourceId,
          sourceVersion: chunk.sourceVersion,
          chunkIndex: chunk.chunkIndex,
          memoryType: chunk.memoryType,
          content: chunk.content,
          metadata: toInputJson(chunk.metadata),
          embeddingModel: chunk.embeddingModel ?? null,
          indexedAt: chunk.indexedAt ?? null,
        },
      });

      if (chunk.embedding && chunk.embedding.length > 0) {
        const vectorLiteral = toVectorLiteral(chunk.embedding);
        await this.db.$executeRaw(
          Prisma.sql`UPDATE memory_records SET embedding = ${vectorLiteral}::vector WHERE id = ${row.id}::uuid`,
        );
      }

      createdRecords.push(mapMemoryRecord(row));
    }

    return createdRecords;
  }

  async deleteMemoryBySource(params: {
    universeId: string;
    sourceType: string;
    sourceId: string;
  }): Promise<number> {
    const deleted = await this.db.memoryRecord.deleteMany({
      where: {
        universeId: params.universeId,
        sourceType: params.sourceType,
        sourceId: params.sourceId,
      },
    });
    return deleted.count;
  }

  async listMemoryBySource(params: {
    universeId: string;
    sourceType: string;
    sourceId: string;
  }): Promise<MemoryRecordEntity[]> {
    const rows = await this.db.memoryRecord.findMany({
      where: {
        universeId: params.universeId,
        sourceType: params.sourceType,
        sourceId: params.sourceId,
      },
      orderBy: [{ memoryType: "asc" }, { chunkIndex: "asc" }],
    });
    return rows.map(mapMemoryRecord);
  }

  async listMemoryByUniverse(
    universeId: string,
    filters?: {
      layers?: MemoryLayer[];
      storyArcId?: string;
      characterIds?: string[];
      sourceTypes?: string[];
    },
  ): Promise<MemoryRecordEntity[]> {
    const andConditions: Prisma.MemoryRecordWhereInput[] = [];
    if (filters?.storyArcId) {
      andConditions.push({
        OR: [{ storyArcId: null }, { storyArcId: filters.storyArcId }],
      });
    }
    if (filters?.characterIds && filters.characterIds.length > 0) {
      andConditions.push({
        OR: [{ characterId: null }, { characterId: { in: filters.characterIds } }],
      });
    }

    const rows = await this.db.memoryRecord.findMany({
      where: {
        universeId,
        ...(filters?.layers && filters.layers.length > 0
          ? { memoryLayer: { in: filters.layers } }
          : {}),
        ...(filters?.sourceTypes && filters.sourceTypes.length > 0
          ? { sourceType: { in: filters.sourceTypes } }
          : {}),
        ...(andConditions.length > 0 ? { AND: andConditions } : {}),
      },
      orderBy: [{ sourceVersion: "desc" }, { updatedAt: "desc" }],
    });
    return rows.map(mapMemoryRecord);
  }

  async searchMemoryBySimilarity(params: {
    universeId: string;
    queryEmbedding: number[];
    layers?: MemoryLayer[];
    storyArcId?: string;
    characterIds?: string[];
    limit?: number;
  }): Promise<Array<MemoryRecordEntity & { similarity: number }>> {
    const vectorLiteral = toVectorLiteral(params.queryEmbedding);
    const limit = Math.max(1, Math.min(100, params.limit ?? 20));

    const conditions: Prisma.Sql[] = [
      Prisma.sql`"universeId" = ${params.universeId}::uuid`,
      Prisma.sql`embedding IS NOT NULL`,
    ];

    if (params.layers && params.layers.length > 0) {
      conditions.push(Prisma.sql`"memoryLayer"::text = ANY(${params.layers}::text[])`);
    }
    if (params.storyArcId) {
      conditions.push(
        Prisma.sql`("storyArcId" IS NULL OR "storyArcId" = ${params.storyArcId}::uuid)`,
      );
    }
    if (params.characterIds && params.characterIds.length > 0) {
      conditions.push(
        Prisma.sql`("characterId" IS NULL OR "characterId"::text = ANY(${params.characterIds}::text[]))`,
      );
    }

    const whereClause = Prisma.join(conditions, " AND ");
    const matches = await this.db.$queryRaw<Array<{ id: string; similarity: number }>>(
      Prisma.sql`SELECT id::text, (1 - (embedding <=> ${vectorLiteral}::vector))::float AS similarity FROM memory_records WHERE ${whereClause} ORDER BY embedding <=> ${vectorLiteral}::vector ASC LIMIT ${limit}`,
    );

    if (matches.length === 0) return [];

    const similarityMap = new Map(
      matches.map((m) => [
        m.id,
        Math.max(0, Math.min(1, Number.isFinite(m.similarity) ? m.similarity : 0)),
      ]),
    );
    const rows = await this.db.memoryRecord.findMany({
      where: {
        id: { in: matches.map((m) => m.id) },
      },
    });
    const rowById = new Map(rows.map((r) => [r.id, mapMemoryRecord(r)]));

    const ordered: Array<MemoryRecordEntity & { similarity: number }> = [];
    for (const m of matches) {
      const entity = rowById.get(m.id);
      if (entity) {
        ordered.push({
          ...entity,
          similarity: similarityMap.get(m.id) ?? 0,
        });
      }
    }
    return ordered;
  }
}

export class PrismaProposedChangeRepository implements ProposedChangeRepository {
  constructor(private readonly db: DbClient) {}

  async createMany(
    inputs: Array<
      Omit<ProposedMemoryChangeEntity, "id" | "createdAt" | "updatedAt"> & { id?: string }
    >,
  ): Promise<ProposedMemoryChangeEntity[]> {
    const created: ProposedMemoryChangeEntity[] = [];
    for (const item of inputs) {
      const row = await this.db.proposedMemoryChange.create({
        data: {
          ...(item.id ? { id: item.id } : {}),
          generationRunId: item.generationRunId,
          episodeId: item.episodeId,
          episodeVersionId: item.episodeVersionId,
          changeType: item.changeType,
          scope: item.scope,
          targetEntityType: item.targetEntityType,
          targetEntityId: item.targetEntityId,
          targetEntityLabel: item.targetEntityLabel,
          proposal: toInputJson(item.proposal),
          evidence: toInputJson(item.evidence),
          rationale: item.rationale,
          confidence: item.confidence,
          potentialConflicts: toInputJson(item.potentialConflicts),
          requiresUserApproval: item.requiresUserApproval,
          severity: item.severity,
          status: item.status,
          reviewedBy: item.reviewedBy,
          reviewedAt: item.reviewedAt,
          reviewNote: item.reviewNote,
        },
      });
      created.push(mapProposal(row));
    }
    return created;
  }

  async findById(id: string): Promise<ProposedMemoryChangeEntity | null> {
    const row = await this.db.proposedMemoryChange.findUnique({ where: { id } });
    return row ? mapProposal(row) : null;
  }

  async listByGenerationRun(generationRunId: string): Promise<ProposedMemoryChangeEntity[]> {
    const rows = await this.db.proposedMemoryChange.findMany({
      where: { generationRunId },
      orderBy: { createdAt: "asc" },
    });
    return rows.map(mapProposal);
  }

  async listByEpisodeVersion(
    episodeId: string,
    episodeVersionId: string,
  ): Promise<ProposedMemoryChangeEntity[]> {
    const rows = await this.db.proposedMemoryChange.findMany({
      where: { episodeId, episodeVersionId },
      orderBy: { createdAt: "asc" },
    });
    return rows.map(mapProposal);
  }

  async update(
    id: string,
    data: Partial<ProposedMemoryChangeEntity>,
  ): Promise<ProposedMemoryChangeEntity> {
    const row = await this.db.proposedMemoryChange.update({
      where: { id },
      data: {
        ...(data.scope !== undefined ? { scope: data.scope } : {}),
        ...(data.proposal !== undefined ? { proposal: toInputJson(data.proposal) } : {}),
        ...(data.rationale !== undefined ? { rationale: data.rationale } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.reviewedBy !== undefined ? { reviewedBy: data.reviewedBy } : {}),
        ...(data.reviewedAt !== undefined ? { reviewedAt: data.reviewedAt } : {}),
        ...(data.reviewNote !== undefined ? { reviewNote: data.reviewNote } : {}),
      },
    });
    return mapProposal(row);
  }

  async supersedePendingForEpisode(episodeId: string, exceptVersionId: string): Promise<void> {
    await this.db.proposedMemoryChange.updateMany({
      where: {
        episodeId,
        episodeVersionId: { not: exceptVersionId },
        status: { in: ["pending", "edited"] },
      },
      data: { status: "superseded" },
    });
  }
}

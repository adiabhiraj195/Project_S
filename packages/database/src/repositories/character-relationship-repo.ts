import type { RelationshipScope } from "@story-engine/contracts";
import type {
  CharacterEntity,
  CharacterRelationshipEntity,
  CharacterRepository,
  PaginatedResult,
  PaginationParams,
  RelationshipEventEntity,
  RelationshipRepository,
} from "@story-engine/domain";
import type { Character, CharacterRelationship, RelationshipEvent } from "../client.js";
import {
  asStringArray,
  parseCharacterCurrentState,
  parseCharacterProfile,
  parseRelationshipCurrentState,
  parseVoiceProfile,
  toInputJson,
  type DbClient,
} from "./mappers.js";

function mapCharacter(row: Character): CharacterEntity {
  return {
    id: row.id,
    universeId: row.universeId,
    name: row.name,
    aliases: asStringArray(row.aliases),
    role: row.role,
    profile: parseCharacterProfile(row.profile),
    voiceProfile: parseVoiceProfile(row.voiceProfile),
    currentState: parseCharacterCurrentState(row.currentState),
    status: row.status,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapRelationship(row: CharacterRelationship): CharacterRelationshipEntity {
  return {
    id: row.id,
    universeId: row.universeId,
    sourceCharacterId: row.sourceCharacterId,
    targetCharacterId: row.targetCharacterId,
    scopeType: row.scopeType,
    scopeId: row.scopeId,
    scopeKey: row.scopeKey,
    relationshipType: row.relationshipType,
    description: row.description,
    isSymmetric: row.isSymmetric,
    currentState: parseRelationshipCurrentState(row.currentState),
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapRelationshipEvent(row: RelationshipEvent): RelationshipEventEntity {
  return {
    id: row.id,
    relationshipId: row.relationshipId,
    eventId: row.eventId,
    previousState: parseRelationshipCurrentState(row.previousState),
    newState: parseRelationshipCurrentState(row.newState),
    reason: row.reason,
    episodeId: row.episodeId,
    createdAt: row.createdAt,
  };
}

export class PrismaCharacterRepository implements CharacterRepository {
  constructor(private readonly db: DbClient) {}

  async listByUniverse(
    universeId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<CharacterEntity>> {
    const rows = await this.db.character.findMany({
      where: { universeId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: pagination.limit + 1,
      ...(pagination.cursor ? { cursor: { id: pagination.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > pagination.limit;
    const sliced = hasMore ? rows.slice(0, pagination.limit) : rows;
    return {
      items: sliced.map(mapCharacter),
      hasMore,
      nextCursor: hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null,
    };
  }

  async listAllByUniverse(universeId: string): Promise<CharacterEntity[]> {
    const rows = await this.db.character.findMany({
      where: { universeId },
      orderBy: { createdAt: "asc" },
    });
    return rows.map(mapCharacter);
  }

  async findById(id: string): Promise<CharacterEntity | null> {
    const row = await this.db.character.findUnique({ where: { id } });
    return row ? mapCharacter(row) : null;
  }

  async create(
    input: Omit<CharacterEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<CharacterEntity> {
    const row = await this.db.character.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        universeId: input.universeId,
        name: input.name,
        aliases: toInputJson(input.aliases),
        role: input.role,
        profile: toInputJson(input.profile),
        voiceProfile: toInputJson(input.voiceProfile),
        currentState: toInputJson(input.currentState),
        status: input.status,
        version: input.version,
      },
    });
    return mapCharacter(row);
  }

  async updateWithVersion(
    id: string,
    expectedVersion: number,
    data: Partial<Omit<CharacterEntity, "id" | "universeId" | "createdAt" | "updatedAt">>,
  ): Promise<CharacterEntity | null> {
    const result = await this.db.character.updateMany({
      where: { id, version: expectedVersion },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.aliases !== undefined ? { aliases: toInputJson(data.aliases) } : {}),
        ...(data.role !== undefined ? { role: data.role } : {}),
        ...(data.profile !== undefined ? { profile: toInputJson(data.profile) } : {}),
        ...(data.voiceProfile !== undefined
          ? { voiceProfile: toInputJson(data.voiceProfile) }
          : {}),
        ...(data.currentState !== undefined
          ? { currentState: toInputJson(data.currentState) }
          : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.version !== undefined ? { version: data.version } : {}),
      },
    });
    if (result.count === 0) return null;
    return this.findById(id);
  }
}

export class PrismaRelationshipRepository implements RelationshipRepository {
  constructor(private readonly db: DbClient) {}

  async listByUniverse(
    universeId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<CharacterRelationshipEntity>> {
    const rows = await this.db.characterRelationship.findMany({
      where: { universeId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: pagination.limit + 1,
      ...(pagination.cursor ? { cursor: { id: pagination.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > pagination.limit;
    const sliced = hasMore ? rows.slice(0, pagination.limit) : rows;
    return {
      items: sliced.map(mapRelationship),
      hasMore,
      nextCursor: hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null,
    };
  }

  async listAllByUniverse(
    universeId: string,
    scopeFilter?: { scopeType: RelationshipScope; scopeId?: string | null },
  ): Promise<CharacterRelationshipEntity[]> {
    const rows = await this.db.characterRelationship.findMany({
      where: {
        universeId,
        ...(scopeFilter ? { scopeType: scopeFilter.scopeType } : {}),
        ...(scopeFilter?.scopeId !== undefined ? { scopeId: scopeFilter.scopeId } : {}),
      },
      orderBy: { createdAt: "asc" },
    });
    return rows.map(mapRelationship);
  }

  async findById(id: string): Promise<CharacterRelationshipEntity | null> {
    const row = await this.db.characterRelationship.findUnique({ where: { id } });
    return row ? mapRelationship(row) : null;
  }

  async findByPairAndScope(params: {
    universeId: string;
    sourceCharacterId: string;
    targetCharacterId: string;
    scopeType: RelationshipScope;
    scopeKey: string;
  }): Promise<CharacterRelationshipEntity | null> {
    const row = await this.db.characterRelationship.findUnique({
      where: {
        universeId_sourceCharacterId_targetCharacterId_scopeType_scopeKey: {
          universeId: params.universeId,
          sourceCharacterId: params.sourceCharacterId,
          targetCharacterId: params.targetCharacterId,
          scopeType: params.scopeType,
          scopeKey: params.scopeKey,
        },
      },
    });
    return row ? mapRelationship(row) : null;
  }

  async create(
    input: Omit<CharacterRelationshipEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<CharacterRelationshipEntity> {
    const row = await this.db.characterRelationship.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        universeId: input.universeId,
        sourceCharacterId: input.sourceCharacterId,
        targetCharacterId: input.targetCharacterId,
        scopeType: input.scopeType,
        scopeId: input.scopeId,
        scopeKey: input.scopeKey,
        relationshipType: input.relationshipType,
        description: input.description,
        isSymmetric: input.isSymmetric,
        currentState: toInputJson(input.currentState),
        version: input.version,
      },
    });
    return mapRelationship(row);
  }

  async updateWithVersion(
    id: string,
    expectedVersion: number,
    data: Partial<
      Omit<CharacterRelationshipEntity, "id" | "universeId" | "createdAt" | "updatedAt">
    >,
  ): Promise<CharacterRelationshipEntity | null> {
    const result = await this.db.characterRelationship.updateMany({
      where: { id, version: expectedVersion },
      data: {
        ...(data.relationshipType !== undefined ? { relationshipType: data.relationshipType } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.currentState !== undefined
          ? { currentState: toInputJson(data.currentState) }
          : {}),
        ...(data.version !== undefined ? { version: data.version } : {}),
      },
    });
    if (result.count === 0) return null;
    return this.findById(id);
  }

  async addEvent(
    input: Omit<RelationshipEventEntity, "id" | "createdAt">,
  ): Promise<RelationshipEventEntity> {
    const row = await this.db.relationshipEvent.create({
      data: {
        relationshipId: input.relationshipId,
        eventId: input.eventId,
        previousState: toInputJson(input.previousState),
        newState: toInputJson(input.newState),
        reason: input.reason,
        episodeId: input.episodeId,
      },
    });
    return mapRelationshipEvent(row);
  }

  async listEvents(relationshipId: string): Promise<RelationshipEventEntity[]> {
    const rows = await this.db.relationshipEvent.findMany({
      where: { relationshipId },
      orderBy: { createdAt: "asc" },
    });
    return rows.map(mapRelationshipEvent);
  }
}

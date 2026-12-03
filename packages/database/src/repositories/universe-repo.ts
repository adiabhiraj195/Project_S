import type {
  LocationEntity,
  LocationRepository,
  PaginatedResult,
  PaginationParams,
  UniverseEntity,
  UniverseRepository,
  UniverseVersionEntity,
  WorldRuleEntity,
  WorldRuleRepository,
} from "@story-engine/domain";
import type { Location, Universe, UniverseVersion, WorldRule } from "../client.js";
import {
  asRecord,
  asRecordArray,
  asStringArray,
  parseContentBoundaries,
  toInputJson,
  type DbClient,
} from "./mappers.js";

function mapUniverse(row: Universe): UniverseEntity {
  const history = asRecord(row.historyAndTimeline);
  const power = asRecord(row.powerOrTechSystems);
  return {
    id: row.id,
    ownerId: row.ownerId,
    name: row.name,
    slug: row.slug,
    description: row.description,
    premise: row.premise,
    genre: row.genre,
    subgenres: asStringArray(row.subgenres),
    tone: row.tone,
    targetAudience: row.targetAudience,
    contentBoundaries: parseContentBoundaries(row.contentBoundaries),
    worldOverview: row.worldOverview,
    geographySummary: row.geographySummary,
    historyAndTimeline: {
      summary: typeof history["summary"] === "string" ? history["summary"] : "",
      eras: Array.isArray(history["eras"])
        ? (history["eras"] as UniverseEntity["historyAndTimeline"]["eras"])
        : [],
    },
    societyAndCulture: row.societyAndCulture,
    factions: asRecordArray(row.factions) as unknown as UniverseEntity["factions"],
    powerOrTechSystems: {
      ...(typeof power["name"] === "string" ? { name: power["name"] } : {}),
      overview: typeof power["overview"] === "string" ? power["overview"] : "",
      limitations: Array.isArray(power["limitations"]) ? (power["limitations"] as string[]) : [],
      costs: Array.isArray(power["costs"]) ? (power["costs"] as string[]) : [],
    },
    centralConflicts: asStringArray(row.centralConflicts),
    centralMysteries: asStringArray(row.centralMysteries),
    status: row.status,
    currentVersion: row.currentVersion,
    isSample: row.isSample,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapUniverseVersion(row: UniverseVersion): UniverseVersionEntity {
  return {
    id: row.id,
    universeId: row.universeId,
    version: row.version,
    snapshot: asRecord(row.snapshot),
    createdBy: row.createdBy,
    changeSummary: row.changeSummary,
    createdAt: row.createdAt,
  };
}

function mapWorldRule(row: WorldRule): WorldRuleEntity {
  return {
    id: row.id,
    universeId: row.universeId,
    title: row.title,
    description: row.description,
    category: row.category,
    constraintType: row.constraintType,
    severity: row.severity,
    examples: asStringArray(row.examples),
    isCanonical: row.isCanonical,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapLocation(row: Location): LocationEntity {
  return {
    id: row.id,
    universeId: row.universeId,
    name: row.name,
    description: row.description,
    region: row.region,
    attributes: asRecord(row.attributes),
    status: row.status,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PrismaUniverseRepository implements UniverseRepository {
  constructor(private readonly db: DbClient) {}

  async create(
    input: Omit<UniverseEntity, "createdAt" | "updatedAt" | "id"> & { id?: string },
  ): Promise<UniverseEntity> {
    const row = await this.db.universe.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        ownerId: input.ownerId,
        name: input.name,
        slug: input.slug,
        description: input.description,
        premise: input.premise,
        genre: input.genre,
        subgenres: toInputJson(input.subgenres),
        tone: input.tone,
        targetAudience: input.targetAudience,
        contentBoundaries: toInputJson(input.contentBoundaries),
        worldOverview: input.worldOverview,
        geographySummary: input.geographySummary,
        historyAndTimeline: toInputJson(input.historyAndTimeline),
        societyAndCulture: input.societyAndCulture,
        factions: toInputJson(input.factions),
        powerOrTechSystems: toInputJson(input.powerOrTechSystems),
        centralConflicts: toInputJson(input.centralConflicts),
        centralMysteries: toInputJson(input.centralMysteries),
        status: input.status,
        currentVersion: input.currentVersion,
        isSample: input.isSample,
      },
    });
    return mapUniverse(row);
  }

  async findById(id: string): Promise<UniverseEntity | null> {
    const row = await this.db.universe.findUnique({ where: { id } });
    return row ? mapUniverse(row) : null;
  }

  async findByOwnerAndSlug(ownerId: string, slug: string): Promise<UniverseEntity | null> {
    const row = await this.db.universe.findUnique({
      where: { ownerId_slug: { ownerId, slug } },
    });
    return row ? mapUniverse(row) : null;
  }

  async listByOwner(
    ownerId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<UniverseEntity>> {
    const rows = await this.db.universe.findMany({
      where: { ownerId, status: { not: "archived" } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: pagination.limit + 1,
      ...(pagination.cursor ? { cursor: { id: pagination.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > pagination.limit;
    const sliced = hasMore ? rows.slice(0, pagination.limit) : rows;
    return {
      items: sliced.map(mapUniverse),
      hasMore,
      nextCursor: hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null,
    };
  }

  async updateWithVersion(
    id: string,
    expectedVersion: number,
    data: Partial<Omit<UniverseEntity, "id" | "ownerId" | "createdAt" | "updatedAt">>,
  ): Promise<UniverseEntity | null> {
    const result = await this.db.universe.updateMany({
      where: { id, currentVersion: expectedVersion },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.slug !== undefined ? { slug: data.slug } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.premise !== undefined ? { premise: data.premise } : {}),
        ...(data.genre !== undefined ? { genre: data.genre } : {}),
        ...(data.subgenres !== undefined ? { subgenres: toInputJson(data.subgenres) } : {}),
        ...(data.tone !== undefined ? { tone: data.tone } : {}),
        ...(data.targetAudience !== undefined ? { targetAudience: data.targetAudience } : {}),
        ...(data.contentBoundaries !== undefined
          ? { contentBoundaries: toInputJson(data.contentBoundaries) }
          : {}),
        ...(data.worldOverview !== undefined ? { worldOverview: data.worldOverview } : {}),
        ...(data.geographySummary !== undefined ? { geographySummary: data.geographySummary } : {}),
        ...(data.historyAndTimeline !== undefined
          ? { historyAndTimeline: toInputJson(data.historyAndTimeline) }
          : {}),
        ...(data.societyAndCulture !== undefined
          ? { societyAndCulture: data.societyAndCulture }
          : {}),
        ...(data.factions !== undefined ? { factions: toInputJson(data.factions) } : {}),
        ...(data.powerOrTechSystems !== undefined
          ? { powerOrTechSystems: toInputJson(data.powerOrTechSystems) }
          : {}),
        ...(data.centralConflicts !== undefined
          ? { centralConflicts: toInputJson(data.centralConflicts) }
          : {}),
        ...(data.centralMysteries !== undefined
          ? { centralMysteries: toInputJson(data.centralMysteries) }
          : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.currentVersion !== undefined ? { currentVersion: data.currentVersion } : {}),
      },
    });

    if (result.count === 0) return null;
    return this.findById(id);
  }

  async createVersion(
    input: Omit<UniverseVersionEntity, "id" | "createdAt">,
  ): Promise<UniverseVersionEntity> {
    const row = await this.db.universeVersion.create({
      data: {
        universeId: input.universeId,
        version: input.version,
        snapshot: toInputJson(input.snapshot),
        createdBy: input.createdBy,
        changeSummary: input.changeSummary,
      },
    });
    return mapUniverseVersion(row);
  }

  async listVersions(
    universeId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<UniverseVersionEntity>> {
    const rows = await this.db.universeVersion.findMany({
      where: { universeId },
      orderBy: { version: "desc" },
      take: pagination.limit + 1,
      ...(pagination.cursor ? { cursor: { id: pagination.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > pagination.limit;
    const sliced = hasMore ? rows.slice(0, pagination.limit) : rows;
    return {
      items: sliced.map(mapUniverseVersion),
      hasMore,
      nextCursor: hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null,
    };
  }
}

export class PrismaWorldRuleRepository implements WorldRuleRepository {
  constructor(private readonly db: DbClient) {}

  async listByUniverse(universeId: string): Promise<WorldRuleEntity[]> {
    const rows = await this.db.worldRule.findMany({
      where: { universeId },
      orderBy: [{ category: "asc" }, { createdAt: "asc" }],
    });
    return rows.map(mapWorldRule);
  }

  async findById(id: string): Promise<WorldRuleEntity | null> {
    const row = await this.db.worldRule.findUnique({ where: { id } });
    return row ? mapWorldRule(row) : null;
  }

  async create(
    input: Omit<WorldRuleEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<WorldRuleEntity> {
    const row = await this.db.worldRule.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        universeId: input.universeId,
        title: input.title,
        description: input.description,
        category: input.category,
        constraintType: input.constraintType,
        severity: input.severity,
        examples: toInputJson(input.examples),
        isCanonical: input.isCanonical,
        version: input.version,
      },
    });
    return mapWorldRule(row);
  }

  async update(id: string, data: Partial<WorldRuleEntity>): Promise<WorldRuleEntity> {
    const row = await this.db.worldRule.update({
      where: { id },
      data: {
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.category !== undefined ? { category: data.category } : {}),
        ...(data.constraintType !== undefined ? { constraintType: data.constraintType } : {}),
        ...(data.severity !== undefined ? { severity: data.severity } : {}),
        ...(data.examples !== undefined ? { examples: toInputJson(data.examples) } : {}),
        ...(data.isCanonical !== undefined ? { isCanonical: data.isCanonical } : {}),
        ...(data.version !== undefined ? { version: data.version } : {}),
      },
    });
    return mapWorldRule(row);
  }

  async delete(id: string): Promise<void> {
    await this.db.worldRule.delete({ where: { id } });
  }

  async markAllCanonical(universeId: string): Promise<void> {
    await this.db.worldRule.updateMany({
      where: { universeId },
      data: { isCanonical: true },
    });
  }

  async replaceUniverseRules(
    universeId: string,
    rules: Array<Omit<WorldRuleEntity, "id" | "universeId" | "createdAt" | "updatedAt">>,
  ): Promise<WorldRuleEntity[]> {
    await this.db.worldRule.deleteMany({ where: { universeId } });
    const created: WorldRuleEntity[] = [];
    for (const rule of rules) {
      created.push(await this.create({ ...rule, universeId }));
    }
    return created;
  }
}

export class PrismaLocationRepository implements LocationRepository {
  constructor(private readonly db: DbClient) {}

  async listByUniverse(universeId: string): Promise<LocationEntity[]> {
    const rows = await this.db.location.findMany({
      where: { universeId },
      orderBy: { createdAt: "asc" },
    });
    return rows.map(mapLocation);
  }

  async findById(id: string): Promise<LocationEntity | null> {
    const row = await this.db.location.findUnique({ where: { id } });
    return row ? mapLocation(row) : null;
  }

  async create(
    input: Omit<LocationEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<LocationEntity> {
    const row = await this.db.location.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        universeId: input.universeId,
        name: input.name,
        description: input.description,
        region: input.region,
        attributes: toInputJson(input.attributes),
        status: input.status,
        version: input.version,
      },
    });
    return mapLocation(row);
  }

  async update(id: string, data: Partial<LocationEntity>): Promise<LocationEntity> {
    const row = await this.db.location.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.region !== undefined ? { region: data.region } : {}),
        ...(data.attributes !== undefined ? { attributes: toInputJson(data.attributes) } : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.version !== undefined ? { version: data.version } : {}),
      },
    });
    return mapLocation(row);
  }
}

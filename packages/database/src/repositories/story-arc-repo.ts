import type {
  EpisodeRoadmapItemEntity,
  NarrativePhaseEntity,
  PaginatedResult,
  PaginationParams,
  StoryArcEntity,
  StoryArcRepository,
  StoryArcVersionEntity,
} from "@story-engine/domain";
import type { EpisodeRoadmapItem, NarrativePhase, StoryArc, StoryArcVersion } from "../client.js";
import {
  asRecord,
  asStringArray,
  parseAutoGenConfig,
  toInputJson,
  type DbClient,
} from "./mappers.js";

function mapStoryArc(row: StoryArc): StoryArcEntity {
  return {
    id: row.id,
    universeId: row.universeId,
    name: row.name,
    synopsis: row.synopsis,
    plan: asRecord(row.plan),
    autoGenerationConfig: parseAutoGenConfig(row.autoGenerationConfig),
    status: row.status,
    currentVersion: row.currentVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapStoryArcVersion(row: StoryArcVersion): StoryArcVersionEntity {
  return {
    id: row.id,
    storyArcId: row.storyArcId,
    version: row.version,
    snapshot: asRecord(row.snapshot),
    changeSummary: row.changeSummary,
    createdAt: row.createdAt,
  };
}

function mapPhase(row: NarrativePhase): NarrativePhaseEntity {
  return {
    id: row.id,
    storyArcId: row.storyArcId,
    name: row.name,
    sequence: row.sequence,
    description: row.description,
    objectives: asStringArray(row.objectives),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapRoadmapItem(row: EpisodeRoadmapItem): EpisodeRoadmapItemEntity {
  return {
    id: row.id,
    storyArcId: row.storyArcId,
    sequence: row.sequence,
    title: row.title,
    premise: row.premise,
    objective: row.objective,
    requiredSetup: asStringArray(row.requiredSetup),
    expectedPayoff: row.expectedPayoff,
    dependencies: asStringArray(row.dependencies),
    focusCharacterIds: asStringArray(row.focusCharacterIds),
    plotThreadIds: asStringArray(row.plotThreadIds),
    expectedCharacterDevelopment: row.expectedCharacterDevelopment,
    endingType: row.endingType,
    estimatedDurationMinutes: row.estimatedDurationMinutes,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class PrismaStoryArcRepository implements StoryArcRepository {
  constructor(private readonly db: DbClient) {}

  async create(
    input: Omit<StoryArcEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<StoryArcEntity> {
    const row = await this.db.storyArc.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        universeId: input.universeId,
        name: input.name,
        synopsis: input.synopsis,
        plan: toInputJson(input.plan),
        autoGenerationConfig: toInputJson(input.autoGenerationConfig),
        status: input.status,
        currentVersion: input.currentVersion,
      },
    });
    return mapStoryArc(row);
  }

  async findById(id: string): Promise<StoryArcEntity | null> {
    const row = await this.db.storyArc.findUnique({ where: { id } });
    return row ? mapStoryArc(row) : null;
  }

  async listByUniverse(
    universeId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<StoryArcEntity>> {
    const rows = await this.db.storyArc.findMany({
      where: { universeId, status: { not: "archived" } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: pagination.limit + 1,
      ...(pagination.cursor ? { cursor: { id: pagination.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > pagination.limit;
    const sliced = hasMore ? rows.slice(0, pagination.limit) : rows;
    return {
      items: sliced.map(mapStoryArc),
      hasMore,
      nextCursor: hasMore ? (sliced[sliced.length - 1]?.id ?? null) : null,
    };
  }

  async updateWithVersion(
    id: string,
    expectedVersion: number,
    data: Partial<Omit<StoryArcEntity, "id" | "universeId" | "createdAt" | "updatedAt">>,
  ): Promise<StoryArcEntity | null> {
    const result = await this.db.storyArc.updateMany({
      where: { id, currentVersion: expectedVersion },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.synopsis !== undefined ? { synopsis: data.synopsis } : {}),
        ...(data.plan !== undefined ? { plan: toInputJson(data.plan) } : {}),
        ...(data.autoGenerationConfig !== undefined
          ? { autoGenerationConfig: toInputJson(data.autoGenerationConfig) }
          : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.currentVersion !== undefined ? { currentVersion: data.currentVersion } : {}),
      },
    });
    if (result.count === 0) return null;
    return this.findById(id);
  }

  async createVersion(
    input: Omit<StoryArcVersionEntity, "id" | "createdAt">,
  ): Promise<StoryArcVersionEntity> {
    const row = await this.db.storyArcVersion.create({
      data: {
        storyArcId: input.storyArcId,
        version: input.version,
        snapshot: toInputJson(input.snapshot),
        changeSummary: input.changeSummary,
      },
    });
    return mapStoryArcVersion(row);
  }

  async listVersions(storyArcId: string): Promise<StoryArcVersionEntity[]> {
    const rows = await this.db.storyArcVersion.findMany({
      where: { storyArcId },
      orderBy: { version: "desc" },
    });
    return rows.map(mapStoryArcVersion);
  }

  async listPhases(storyArcId: string): Promise<NarrativePhaseEntity[]> {
    const rows = await this.db.narrativePhase.findMany({
      where: { storyArcId },
      orderBy: { sequence: "asc" },
    });
    return rows.map(mapPhase);
  }

  async replacePhases(
    storyArcId: string,
    phases: Array<
      Omit<NarrativePhaseEntity, "id" | "storyArcId" | "createdAt" | "updatedAt"> & { id?: string }
    >,
  ): Promise<NarrativePhaseEntity[]> {
    await this.db.narrativePhase.deleteMany({ where: { storyArcId } });
    const created: NarrativePhaseEntity[] = [];
    for (const phase of phases) {
      const row = await this.db.narrativePhase.create({
        data: {
          ...(phase.id ? { id: phase.id } : {}),
          storyArcId,
          name: phase.name,
          sequence: phase.sequence,
          description: phase.description,
          objectives: toInputJson(phase.objectives),
        },
      });
      created.push(mapPhase(row));
    }
    return created;
  }

  async listRoadmapItems(storyArcId: string): Promise<EpisodeRoadmapItemEntity[]> {
    const rows = await this.db.episodeRoadmapItem.findMany({
      where: { storyArcId },
      orderBy: { sequence: "asc" },
    });
    return rows.map(mapRoadmapItem);
  }

  async findRoadmapItemById(id: string): Promise<EpisodeRoadmapItemEntity | null> {
    const row = await this.db.episodeRoadmapItem.findUnique({ where: { id } });
    return row ? mapRoadmapItem(row) : null;
  }

  async createRoadmapItem(
    input: Omit<EpisodeRoadmapItemEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<EpisodeRoadmapItemEntity> {
    const row = await this.db.episodeRoadmapItem.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        storyArcId: input.storyArcId,
        sequence: input.sequence,
        title: input.title,
        premise: input.premise,
        objective: input.objective,
        requiredSetup: toInputJson(input.requiredSetup),
        expectedPayoff: input.expectedPayoff,
        dependencies: toInputJson(input.dependencies),
        focusCharacterIds: toInputJson(input.focusCharacterIds),
        plotThreadIds: toInputJson(input.plotThreadIds),
        expectedCharacterDevelopment: input.expectedCharacterDevelopment,
        endingType: input.endingType,
        estimatedDurationMinutes: input.estimatedDurationMinutes,
        status: input.status,
      },
    });
    return mapRoadmapItem(row);
  }

  async updateRoadmapItem(
    id: string,
    data: Partial<EpisodeRoadmapItemEntity>,
  ): Promise<EpisodeRoadmapItemEntity> {
    const row = await this.db.episodeRoadmapItem.update({
      where: { id },
      data: {
        ...(data.sequence !== undefined ? { sequence: data.sequence } : {}),
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.premise !== undefined ? { premise: data.premise } : {}),
        ...(data.objective !== undefined ? { objective: data.objective } : {}),
        ...(data.requiredSetup !== undefined
          ? { requiredSetup: toInputJson(data.requiredSetup) }
          : {}),
        ...(data.expectedPayoff !== undefined ? { expectedPayoff: data.expectedPayoff } : {}),
        ...(data.dependencies !== undefined
          ? { dependencies: toInputJson(data.dependencies) }
          : {}),
        ...(data.focusCharacterIds !== undefined
          ? { focusCharacterIds: toInputJson(data.focusCharacterIds) }
          : {}),
        ...(data.plotThreadIds !== undefined
          ? { plotThreadIds: toInputJson(data.plotThreadIds) }
          : {}),
        ...(data.expectedCharacterDevelopment !== undefined
          ? { expectedCharacterDevelopment: data.expectedCharacterDevelopment }
          : {}),
        ...(data.endingType !== undefined ? { endingType: data.endingType } : {}),
        ...(data.estimatedDurationMinutes !== undefined
          ? { estimatedDurationMinutes: data.estimatedDurationMinutes }
          : {}),
        ...(data.status !== undefined ? { status: data.status } : {}),
      },
    });
    return mapRoadmapItem(row);
  }

  async deleteRoadmapItem(id: string): Promise<void> {
    await this.db.episodeRoadmapItem.delete({ where: { id } });
  }

  async replaceRoadmapItems(
    storyArcId: string,
    items: Array<
      Omit<EpisodeRoadmapItemEntity, "id" | "storyArcId" | "createdAt" | "updatedAt"> & {
        id?: string;
      }
    >,
  ): Promise<EpisodeRoadmapItemEntity[]> {
    await this.db.episodeRoadmapItem.deleteMany({ where: { storyArcId } });
    const created: EpisodeRoadmapItemEntity[] = [];
    for (const item of items) {
      created.push(await this.createRoadmapItem({ ...item, storyArcId }));
    }
    return created;
  }
}

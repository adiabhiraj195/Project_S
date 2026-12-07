import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EpisodeService } from "../src/services/episode-service.js";
import type {
  EpisodeEntity,
  RepositoryRegistry,
  StoryArcEntity,
  UnitOfWork,
  UniverseEntity,
} from "../src/repositories.js";

function createInMemoryEpisodeServiceHarness() {
  const now = new Date();
  const userId = randomUUID();
  const universeId = randomUUID();
  const arc1Id = randomUUID();
  const arc2Id = randomUUID();

  const universes = new Map<string, UniverseEntity>([
    [
      universeId,
      {
        id: universeId,
        ownerId: userId,
        name: "Tide of Brass",
        premise: "Flooded city of clockwork beacons.",
        tone: "Atmospheric noir",
        centralConflicts: ["Sunken beacon conspiracy"],
        status: "approved",
        currentVersion: 1,
        isSample: false,
        createdAt: now,
        updatedAt: now,
      } as UniverseEntity,
    ],
  ]);

  const storyArcs = new Map<string, StoryArcEntity>([
    [
      arc1Id,
      {
        id: arc1Id,
        universeId,
        name: "Arc 1: North Spire",
        synopsis: "First investigation",
        plan: {},
        autoGenerationConfig: {
          enabled: false,
          approvalPolicy: "review_required",
          defaultFormat: null,
          defaultDurationMinutes: 7,
          maxPendingDrafts: 1,
        },
        status: "approved",
        currentVersion: 1,
        createdAt: now,
        updatedAt: now,
      },
    ],
    [
      arc2Id,
      {
        id: arc2Id,
        universeId,
        name: "Arc 2: Submerged Trench",
        synopsis: "Second arc",
        plan: {},
        autoGenerationConfig: {
          enabled: false,
          approvalPolicy: "review_required",
          defaultFormat: null,
          defaultDurationMinutes: 7,
          maxPendingDrafts: 1,
        },
        status: "approved",
        currentVersion: 1,
        createdAt: now,
        updatedAt: now,
      },
    ],
  ]);

  const episodes = new Map<string, EpisodeEntity>();

  const repos = {
    universes: {
      findById: (id: string) => Promise.resolve(universes.get(id) ?? null),
    },
    storyArcs: {
      findById: (id: string) => Promise.resolve(storyArcs.get(id) ?? null),
      findRoadmapItemById: () => Promise.resolve(null),
      updateWithVersion: (
        id: string,
        expectedVersion: number,
        data: Partial<StoryArcEntity>,
      ) => {
        const cur = storyArcs.get(id);
        if (!cur || cur.currentVersion !== expectedVersion) return Promise.resolve(null);
        const updated = { ...cur, ...data, updatedAt: new Date() };
        storyArcs.set(id, updated);
        return Promise.resolve(updated);
      },
    },
    episodes: {
      create: (input: Omit<EpisodeEntity, "id" | "createdAt" | "updatedAt"> & { id?: string }) => {
        const ep: EpisodeEntity = {
          id: input.id ?? randomUUID(),
          universeId: input.universeId,
          storyArcId: input.storyArcId ?? null,
          roadmapItemId: input.roadmapItemId ?? null,
          type: input.type,
          title: input.title,
          synopsis: input.synopsis,
          durationMinutes: input.durationMinutes,
          narrationWordsPerMinute: input.narrationWordsPerMinute,
          format: input.format,
          outputFormat: input.outputFormat ?? input.format,
          status: input.status,
          currentDraftVersion: input.currentDraftVersion,
          publishedVersionId: input.publishedVersionId ?? null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        episodes.set(ep.id, ep);
        return Promise.resolve(ep);
      },
    },
    auditLogs: {
      create: () => Promise.resolve({} as never),
    },
  } as unknown as RepositoryRegistry;

  const uow: UnitOfWork = {
    runInTransaction: async <T>(work: (tx: RepositoryRegistry) => Promise<T>): Promise<T> =>
      work(repos),
  };

  return {
    userId,
    universeId,
    arc1Id,
    arc2Id,
    storyArcs,
    service: new EpisodeService(repos, uow),
  };
}

describe("EpisodeService default & per-arc format persistence", () => {
  it("defaults omitted standalone format to novel_prose", async () => {
    const h = createInMemoryEpisodeServiceHarness();
    const ep = await h.service.createEpisode(
      h.userId,
      h.universeId,
      {
        type: "standalone",
        title: "Prologue Watch",
      } as never,
      { explicitFormatProvided: false },
    );
    expect(ep.format).toBe("novel_prose");
    expect(ep.outputFormat).toBe("novel_prose");
  });

  it("remembers the first chosen format on an arc without bumping version and reuses it per arc independently", async () => {
    const h = createInMemoryEpisodeServiceHarness();

    // Ep 1 of Arc 1 chooses screenplay -> Arc 1 learns screenplay without bumping currentVersion
    const ep1 = await h.service.createEpisode(
      h.userId,
      h.universeId,
      {
        type: "arc_dependent",
        storyArcId: h.arc1Id,
        title: "Episode 1",
        format: "screenplay",
      },
      { explicitFormatProvided: true },
    );
    expect(ep1.format).toBe("screenplay");
    const arc1AfterEp1 = h.storyArcs.get(h.arc1Id);
    expect(arc1AfterEp1?.autoGenerationConfig.defaultFormat).toBe("screenplay");
    expect(arc1AfterEp1?.currentVersion).toBe(1);

    // Ep 2 of Arc 1 omits format -> inherits Arc 1's remembered screenplay format
    const ep2 = await h.service.createEpisode(
      h.userId,
      h.universeId,
      {
        type: "arc_dependent",
        storyArcId: h.arc1Id,
        title: "Episode 2",
      } as never,
      { explicitFormatProvided: false },
    );
    expect(ep2.format).toBe("screenplay");

    // Ep 3 of Arc 1 overrides to stage_play while keeping Arc 1's remembered default intact
    const ep3 = await h.service.createEpisode(
      h.userId,
      h.universeId,
      {
        type: "arc_dependent",
        storyArcId: h.arc1Id,
        title: "Episode 3",
        format: "stage_play",
      },
      { explicitFormatProvided: true },
    );
    expect(ep3.format).toBe("stage_play");
    expect(h.storyArcs.get(h.arc1Id)?.autoGenerationConfig.defaultFormat).toBe("screenplay");

    // Arc 2 remains undecided and defaults omitted format to novel_prose independently
    expect(h.storyArcs.get(h.arc2Id)?.autoGenerationConfig.defaultFormat).toBeNull();
    const arc2Ep1 = await h.service.createEpisode(
      h.userId,
      h.universeId,
      {
        type: "arc_dependent",
        storyArcId: h.arc2Id,
        title: "Arc 2 Ep 1",
      } as never,
      { explicitFormatProvided: false },
    );
    expect(arc2Ep1.format).toBe("novel_prose");
    expect(h.storyArcs.get(h.arc2Id)?.autoGenerationConfig.defaultFormat).toBeNull();
  });
});

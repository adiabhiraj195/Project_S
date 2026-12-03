import type {
  MemoryLayer,
  MemoryRetrievalResult,
  RetrievedMemoryItem,
} from "@story-engine/contracts";
import type {
  CharacterEntity,
  CharacterRelationshipEntity,
  EpisodeEntity,
  EpisodeRoadmapItemEntity,
  EpisodeVersionEntity,
  LocationEntity,
  MemoryChunkInput,
  MemoryRecordEntity,
  NarrativePhaseEntity,
  PlotThreadEntity,
  RepositoryRegistry,
  StoryArcEntity,
  UniverseEntity,
  WorldRuleEntity,
} from "../repositories.js";

export interface MemoryEmbeddingProvider {
  readonly providerName: string;
  readonly modelName: string;
  readonly dimensions: number;
  embedDocuments(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

export interface StaleMemorySourceInfo {
  sourceType: "universe" | "story_arc" | "episode";
  sourceId: string;
  currentVersion: number;
  indexedVersion: number | null;
  reason: "missing" | "stale_version" | "unembedded";
}

function estimateMemoryTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.ceil(trimmed.length / 3.7);
}

function computeLexicalOverlapScore(query: string, content: string): number {
  const queryTerms = new Set(
    query
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3),
  );
  if (queryTerms.size === 0) return 0.2;
  const contentLower = content.toLowerCase();
  let hits = 0;
  for (const term of queryTerms) {
    if (contentLower.includes(term)) hits += 1;
  }
  return Math.min(1, hits / queryTerms.size);
}

export function buildUniverseMemoryChunks(params: {
  universe: UniverseEntity;
  rules: WorldRuleEntity[];
  locations: LocationEntity[];
  characters: CharacterEntity[];
  relationships: CharacterRelationshipEntity[];
}): MemoryChunkInput[] {
  const { universe, rules, locations, characters, relationships } = params;
  const chunks: MemoryChunkInput[] = [];
  const sourceVersion = universe.currentVersion;

  chunks.push({
    storyArcId: null,
    characterId: null,
    episodeId: null,
    memoryLayer: "UNIVERSE",
    sourceVersion,
    chunkIndex: 0,
    memoryType: "universe_overview",
    content: [
      `Universe: ${universe.name} (${universe.genre}, tone: ${universe.tone})`,
      `Description: ${universe.description}`,
      `Premise: ${universe.premise}`,
      universe.worldOverview ? `World Overview: ${universe.worldOverview}` : "",
      universe.geographySummary ? `Geography: ${universe.geographySummary}` : "",
      universe.societyAndCulture ? `Society: ${universe.societyAndCulture}` : "",
      universe.powerOrTechSystems.overview
        ? `Systems (${universe.powerOrTechSystems.name ?? "Core"}): ${universe.powerOrTechSystems.overview}`
        : "",
      universe.centralConflicts.length > 0
        ? `Central Conflicts: ${universe.centralConflicts.join("; ")}`
        : "",
      universe.centralMysteries.length > 0
        ? `Central Mysteries: ${universe.centralMysteries.join("; ")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n"),
    metadata: { universeName: universe.name, genre: universe.genre },
  });

  if (rules.length > 0) {
    rules.forEach((rule, idx) => {
      chunks.push({
        storyArcId: null,
        characterId: null,
        episodeId: null,
        memoryLayer: "UNIVERSE",
        sourceVersion,
        chunkIndex: idx,
        memoryType: "world_rule",
        content: `World Rule [${rule.category} | ${rule.constraintType} | ${rule.severity}]: ${rule.title} — ${rule.description}${
          rule.examples.length > 0 ? ` Examples: ${rule.examples.join("; ")}` : ""
        }`,
        metadata: { ruleId: rule.id, severity: rule.severity, isCanonical: rule.isCanonical },
      });
    });
  }

  if (locations.length > 0) {
    locations.forEach((loc, idx) => {
      const rawHints = loc.attributes["audioAmbienceHints"];
      const hints = Array.isArray(rawHints)
        ? rawHints.filter((h): h is string => typeof h === "string")
        : [];
      chunks.push({
        storyArcId: null,
        characterId: null,
        episodeId: null,
        memoryLayer: "UNIVERSE",
        sourceVersion,
        chunkIndex: idx,
        memoryType: "location",
        content: `Location (${loc.status}): ${loc.name} [${loc.region}] — ${loc.description}${
          hints.length > 0 ? ` Audio hints: ${hints.join(", ")}` : ""
        }`,
        metadata: { locationId: loc.id, status: loc.status },
      });
    });
  }

  characters.forEach((ch, idx) => {
    chunks.push({
      storyArcId: null,
      characterId: ch.id,
      episodeId: null,
      memoryLayer: "CHARACTER",
      sourceVersion,
      chunkIndex: idx,
      memoryType: "character_profile",
      content: [
        `Character: ${ch.name} (${ch.role}, status: ${ch.status})`,
        `Voice: ${ch.voiceProfile.voiceDescription}`,
        `State: physical=${ch.currentState.physicalCondition}, emotional=${ch.currentState.emotionalState}`,
        ch.profile.motivations.length > 0
          ? `Motivations: ${ch.profile.motivations.join("; ")}`
          : "",
        ch.profile.secrets.length > 0 ? `Secrets: ${ch.profile.secrets.join("; ")}` : "",
        ch.currentState.injuries.length > 0
          ? `Injuries: ${ch.currentState.injuries.join(", ")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n"),
      metadata: { characterId: ch.id, characterName: ch.name, status: ch.status },
    });
  });

  if (relationships.length > 0) {
    const nameMap = new Map(characters.map((c) => [c.id, c.name]));
    chunks.push({
      storyArcId: null,
      characterId: null,
      episodeId: null,
      memoryLayer: "CHARACTER",
      sourceVersion,
      chunkIndex: 0,
      memoryType: "universe_relationships",
      content: relationships
        .map(
          (r) =>
            `${nameMap.get(r.sourceCharacterId) ?? r.sourceCharacterId} ${r.isSymmetric ? "<->" : "->"} ${nameMap.get(r.targetCharacterId) ?? r.targetCharacterId} (${r.relationshipType}, trust=${r.currentState.trustLevel}, status=${r.currentState.status}): ${r.description}`,
        )
        .join("\n"),
      metadata: { count: relationships.length },
    });
  }

  return chunks;
}

export function buildStoryArcMemoryChunks(params: {
  arc: StoryArcEntity;
  phases: NarrativePhaseEntity[];
  roadmap: EpisodeRoadmapItemEntity[];
  plotThreads: PlotThreadEntity[];
}): MemoryChunkInput[] {
  const { arc, phases, roadmap, plotThreads } = params;
  const sourceVersion = arc.currentVersion;
  const chunks: MemoryChunkInput[] = [
    {
      storyArcId: arc.id,
      characterId: null,
      episodeId: null,
      memoryLayer: "NARRATIVE",
      sourceVersion,
      chunkIndex: 0,
      memoryType: "arc_summary",
      content: `Story Arc (${arc.status}): ${arc.name}\nSynopsis: ${arc.synopsis}\nPlan: ${JSON.stringify(arc.plan)}`,
      metadata: { arcId: arc.id, status: arc.status },
    },
  ];

  if (phases.length > 0) {
    chunks.push({
      storyArcId: arc.id,
      characterId: null,
      episodeId: null,
      memoryLayer: "NARRATIVE",
      sourceVersion,
      chunkIndex: 0,
      memoryType: "arc_phases",
      content: phases
        .map(
          (p) =>
            `Phase ${p.sequence}: ${p.name} — ${p.description} (Objectives: ${p.objectives.join("; ")})`,
        )
        .join("\n"),
      metadata: { phaseCount: phases.length },
    });
  }

  if (roadmap.length > 0) {
    chunks.push({
      storyArcId: arc.id,
      characterId: null,
      episodeId: null,
      memoryLayer: "NARRATIVE",
      sourceVersion,
      chunkIndex: 0,
      memoryType: "arc_roadmap",
      content: roadmap
        .map(
          (r) =>
            `Episode ${r.sequence} (${r.status}, ${r.endingType}): ${r.title} — ${r.premise} | Payoff: ${r.expectedPayoff}`,
        )
        .join("\n"),
      metadata: { roadmapCount: roadmap.length },
    });
  }

  if (plotThreads.length > 0) {
    chunks.push({
      storyArcId: arc.id,
      characterId: null,
      episodeId: null,
      memoryLayer: "NARRATIVE",
      sourceVersion,
      chunkIndex: 0,
      memoryType: "plot_threads",
      content: plotThreads
        .map((pt) => `Plot Thread [${pt.status}]: ${pt.title} — ${pt.description}`)
        .join("\n"),
      metadata: { threadCount: plotThreads.length },
    });
  }

  return chunks;
}

export function buildEpisodeMemoryChunks(params: {
  episode: EpisodeEntity;
  version: EpisodeVersionEntity;
}): MemoryChunkInput[] {
  const { episode, version } = params;
  const chunks: MemoryChunkInput[] = [
    {
      storyArcId: episode.storyArcId,
      characterId: null,
      episodeId: episode.id,
      memoryLayer: "EPISODE",
      sourceVersion: version.version,
      chunkIndex: 0,
      memoryType: "episode_summary",
      content: `Episode (${episode.type}, ${episode.format}): ${episode.title}\nSynopsis: ${episode.synopsis}\nScene Count: ${version.structuredContent.scenes.length}`,
      metadata: {
        episodeId: episode.id,
        episodeVersionId: version.id,
        isPublished: version.isPublished,
      },
    },
  ];

  version.structuredContent.scenes.forEach((scene, idx) => {
    const summaryText = scene.beats
      .map((beat) => {
        if (beat.type === "dialogue") {
          return `${beat.speakerCharacterId}: "${beat.text}"`;
        }
        if (beat.type === "narration") {
          return beat.text;
        }
        if (beat.type === "action") {
          return beat.description;
        }
        if (beat.type === "sound") {
          return `[SFX: ${beat.soundCue}]`;
        }
        if (beat.type === "music") {
          return `[MUSIC: ${beat.cue}]`;
        }
        return `[TRANSITION: ${beat.transitionType}]`;
      })
      .join(" ")
      .slice(0, 2200);
    chunks.push({
      storyArcId: episode.storyArcId,
      characterId: null,
      episodeId: episode.id,
      memoryLayer: "EPISODE",
      sourceVersion: version.version,
      chunkIndex: idx,
      memoryType: "episode_scene",
      content: `Episode '${episode.title}' Scene ${scene.sequence} (${scene.heading}): ${summaryText}`,
      metadata: {
        episodeId: episode.id,
        sceneId: scene.id,
        sceneSequence: scene.sequence,
      },
    });
  });

  return chunks;
}

export class StoryMemoryService {
  constructor(
    private readonly repos: RepositoryRegistry,
    private readonly embeddingProvider?: MemoryEmbeddingProvider,
  ) {}

  async indexSource(params: {
    universeId: string;
    sourceType: string;
    sourceId: string;
    sourceVersion: number;
    force?: boolean;
  }): Promise<{ status: "indexed" | "up_to_date" | "deleted"; chunkCount: number }> {
    const existing = await this.repos.canonAndMemory.listMemoryBySource({
      universeId: params.universeId,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
    });

    const universe = await this.repos.universes.findById(params.universeId);
    if (!universe || universe.status === "archived") {
      const deletedCount = await this.repos.canonAndMemory.deleteMemoryBySource({
        universeId: params.universeId,
        sourceType: params.sourceType,
        sourceId: params.sourceId,
      });
      return { status: "deleted", chunkCount: deletedCount };
    }

    let chunks: MemoryChunkInput[] = [];
    let resolvedVersion = params.sourceVersion;

    if (params.sourceType === "universe") {
      if (universe.status !== "approved") {
        const deleted = await this.repos.canonAndMemory.deleteMemoryBySource(params);
        return { status: "deleted", chunkCount: deleted };
      }
      resolvedVersion = Math.max(params.sourceVersion, universe.currentVersion);
      const [rules, locations, characters, relationships] = await Promise.all([
        this.repos.worldRules.listByUniverse(universe.id),
        this.repos.locations.listByUniverse(universe.id),
        this.repos.characters.listAllByUniverse(universe.id),
        this.repos.relationships.listAllByUniverse(universe.id, {
          scopeType: "UNIVERSE",
          scopeId: null,
        }),
      ]);
      chunks = buildUniverseMemoryChunks({
        universe,
        rules,
        locations,
        characters,
        relationships,
      });
    } else if (params.sourceType === "story_arc") {
      const arc = await this.repos.storyArcs.findById(params.sourceId);
      if (!arc || arc.universeId !== params.universeId || arc.status === "archived") {
        const deleted = await this.repos.canonAndMemory.deleteMemoryBySource(params);
        return { status: "deleted", chunkCount: deleted };
      }
      resolvedVersion = Math.max(params.sourceVersion, arc.currentVersion);
      const [phases, roadmap, plotThreads] = await Promise.all([
        this.repos.storyArcs.listPhases(arc.id),
        this.repos.storyArcs.listRoadmapItems(arc.id),
        this.repos.canonAndMemory.listPlotThreads(params.universeId, arc.id),
      ]);
      chunks = buildStoryArcMemoryChunks({ arc, phases, roadmap, plotThreads });
    } else if (params.sourceType === "episode") {
      const episode = await this.repos.episodes.findById(params.sourceId);
      if (
        !episode ||
        episode.universeId !== params.universeId ||
        episode.status === "archived" ||
        !episode.publishedVersionId
      ) {
        const deleted = await this.repos.canonAndMemory.deleteMemoryBySource(params);
        return { status: "deleted", chunkCount: deleted };
      }
      const version = await this.repos.episodes.findVersionById(episode.publishedVersionId);
      if (!version) {
        const deleted = await this.repos.canonAndMemory.deleteMemoryBySource(params);
        return { status: "deleted", chunkCount: deleted };
      }
      resolvedVersion = Math.max(params.sourceVersion, version.version);
      chunks = buildEpisodeMemoryChunks({ episode, version });
    } else {
      return { status: "up_to_date", chunkCount: 0 };
    }

    if (
      !params.force &&
      existing.length > 0 &&
      existing.every((c) => c.sourceVersion >= resolvedVersion && c.indexedAt !== null)
    ) {
      return { status: "up_to_date", chunkCount: existing.length };
    }

    let embeddings: number[][] | null = null;
    if (this.embeddingProvider && chunks.length > 0) {
      embeddings = await this.embeddingProvider.embedDocuments(chunks.map((c) => c.content));
    }

    const now = new Date();
    const enrichedChunks: MemoryChunkInput[] = chunks.map((chunk, idx) => ({
      ...chunk,
      sourceVersion: resolvedVersion,
      embedding: embeddings?.[idx] ?? null,
      embeddingModel: embeddings ? (this.embeddingProvider?.modelName ?? null) : null,
      indexedAt: embeddings ? now : null,
    }));

    const stored = await this.repos.canonAndMemory.replaceSourceMemoryChunks({
      universeId: params.universeId,
      sourceType: params.sourceType,
      sourceId: params.sourceId,
      chunks: enrichedChunks,
    });

    return { status: "indexed", chunkCount: stored.length };
  }

  async detectStaleSources(universeId: string): Promise<StaleMemorySourceInfo[]> {
    const stale: StaleMemorySourceInfo[] = [];
    const existingAll = await this.repos.canonAndMemory.listMemoryByUniverse(universeId);

    const maxIndexedVersion = (
      sourceType: string,
      sourceId: string,
    ): {
      version: number | null;
      allEmbedded: boolean;
    } => {
      const matching = existingAll.filter(
        (m) => m.sourceType === sourceType && m.sourceId === sourceId,
      );
      if (matching.length === 0) return { version: null, allEmbedded: false };
      const maxVer = Math.max(...matching.map((m) => m.sourceVersion));
      const allEmbedded = matching.every((m) => m.indexedAt !== null);
      return { version: maxVer, allEmbedded };
    };

    const universe = await this.repos.universes.findById(universeId);
    if (universe && universe.status === "approved") {
      const state = maxIndexedVersion("universe", universe.id);
      if (state.version === null) {
        stale.push({
          sourceType: "universe",
          sourceId: universe.id,
          currentVersion: universe.currentVersion,
          indexedVersion: null,
          reason: "missing",
        });
      } else if (state.version < universe.currentVersion) {
        stale.push({
          sourceType: "universe",
          sourceId: universe.id,
          currentVersion: universe.currentVersion,
          indexedVersion: state.version,
          reason: "stale_version",
        });
      } else if (this.embeddingProvider && !state.allEmbedded) {
        stale.push({
          sourceType: "universe",
          sourceId: universe.id,
          currentVersion: universe.currentVersion,
          indexedVersion: state.version,
          reason: "unembedded",
        });
      }
    }

    const arcs = await this.repos.storyArcs.listByUniverse(universeId, { limit: 100 });
    for (const arc of arcs.items) {
      if (arc.status === "draft" || arc.status === "archived") continue;
      const state = maxIndexedVersion("story_arc", arc.id);
      if (state.version === null) {
        stale.push({
          sourceType: "story_arc",
          sourceId: arc.id,
          currentVersion: arc.currentVersion,
          indexedVersion: null,
          reason: "missing",
        });
      } else if (state.version < arc.currentVersion) {
        stale.push({
          sourceType: "story_arc",
          sourceId: arc.id,
          currentVersion: arc.currentVersion,
          indexedVersion: state.version,
          reason: "stale_version",
        });
      } else if (this.embeddingProvider && !state.allEmbedded) {
        stale.push({
          sourceType: "story_arc",
          sourceId: arc.id,
          currentVersion: arc.currentVersion,
          indexedVersion: state.version,
          reason: "unembedded",
        });
      }
    }

    const episodes = await this.repos.episodes.listByUniverse(universeId, { limit: 100 });
    for (const ep of episodes.items) {
      if (!ep.publishedVersionId || ep.status === "archived") continue;
      const ver = await this.repos.episodes.findVersionById(ep.publishedVersionId);
      if (!ver) continue;
      const state = maxIndexedVersion("episode", ep.id);
      if (state.version === null) {
        stale.push({
          sourceType: "episode",
          sourceId: ep.id,
          currentVersion: ver.version,
          indexedVersion: null,
          reason: "missing",
        });
      } else if (state.version < ver.version) {
        stale.push({
          sourceType: "episode",
          sourceId: ep.id,
          currentVersion: ver.version,
          indexedVersion: state.version,
          reason: "stale_version",
        });
      } else if (this.embeddingProvider && !state.allEmbedded) {
        stale.push({
          sourceType: "episode",
          sourceId: ep.id,
          currentVersion: ver.version,
          indexedVersion: state.version,
          reason: "unembedded",
        });
      }
    }

    return stale;
  }

  async reindexUniverse(
    universeId: string,
    opts?: { onlyStale?: boolean },
  ): Promise<{ indexed: number; deleted: number }> {
    const stale = await this.detectStaleSources(universeId);
    let indexed = 0;
    let deleted = 0;

    if (opts?.onlyStale ?? true) {
      for (const item of stale) {
        const res = await this.indexSource({
          universeId,
          sourceType: item.sourceType,
          sourceId: item.sourceId,
          sourceVersion: item.currentVersion,
          force: true,
        });
        if (res.status === "indexed") indexed += 1;
        if (res.status === "deleted") deleted += 1;
      }
      return { indexed, deleted };
    }

    const universe = await this.repos.universes.findById(universeId);
    if (universe) {
      const res = await this.indexSource({
        universeId,
        sourceType: "universe",
        sourceId: universe.id,
        sourceVersion: universe.currentVersion,
        force: true,
      });
      if (res.status === "indexed") indexed += 1;
      if (res.status === "deleted") deleted += 1;
    }

    const arcs = await this.repos.storyArcs.listByUniverse(universeId, { limit: 100 });
    for (const arc of arcs.items) {
      const res = await this.indexSource({
        universeId,
        sourceType: "story_arc",
        sourceId: arc.id,
        sourceVersion: arc.currentVersion,
        force: true,
      });
      if (res.status === "indexed") indexed += 1;
      if (res.status === "deleted") deleted += 1;
    }

    const episodes = await this.repos.episodes.listByUniverse(universeId, { limit: 100 });
    for (const ep of episodes.items) {
      const res = await this.indexSource({
        universeId,
        sourceType: "episode",
        sourceId: ep.id,
        sourceVersion: ep.currentDraftVersion,
        force: true,
      });
      if (res.status === "indexed") indexed += 1;
      if (res.status === "deleted") deleted += 1;
    }

    return { indexed, deleted };
  }

  async retrieveRelevantContext(params: {
    universeId: string;
    query: string;
    storyArcId?: string;
    characterIds?: string[];
    layers?: MemoryLayer[];
    maxTokens?: number;
  }): Promise<MemoryRetrievalResult> {
    const maxTokens = params.maxTokens ?? 2500;
    const missingContext: string[] = [];
    const detectedConflicts: string[] = [];

    // 1. Relational exact canonical rules, character knowledge, and plot threads
    const [worldRules, knowledgeRecords, plotThreads, storedUniverseRecords] = await Promise.all([
      this.repos.worldRules.listByUniverse(params.universeId),
      this.repos.canonAndMemory.listCharacterKnowledge(
        params.universeId,
        params.characterIds,
        params.storyArcId,
      ),
      this.repos.canonAndMemory.listPlotThreads(params.universeId, params.storyArcId),
      this.repos.canonAndMemory.listMemoryByUniverse(params.universeId, {
        ...(params.layers ? { layers: params.layers } : {}),
        ...(params.storyArcId ? { storyArcId: params.storyArcId } : {}),
        ...(params.characterIds ? { characterIds: params.characterIds } : {}),
      }),
    ]);

    const candidates: Array<{
      item: RetrievedMemoryItem;
      priority: number;
    }> = [];

    const allowedLayers = params.layers ? new Set(params.layers) : null;
    const includeLayer = (layer: MemoryLayer) => !allowedLayers || allowedLayers.has(layer);

    if (includeLayer("UNIVERSE")) {
      for (const rule of worldRules.filter((r) => r.isCanonical)) {
        const text = `CANON WORLD RULE (${rule.severity}/${rule.constraintType}): ${rule.title} — ${rule.description}`;
        candidates.push({
          priority: rule.severity === "hard" ? 1.0 : 0.88,
          item: {
            id: `rule-${rule.id}`,
            memoryLayer: "UNIVERSE",
            sourceType: "world_rule",
            sourceId: rule.id,
            sourceVersion: rule.version,
            content: text,
            relevanceScore: 0.95,
            selectionReason: "Canonical world rule (deterministic relational constraint)",
            tokenEstimate: estimateMemoryTokens(text),
          },
        });
      }
    }

    if (includeLayer("CHARACTER")) {
      for (const ck of knowledgeRecords.slice(0, 20)) {
        const text = `CHARACTER KNOWLEDGE [${ck.scopeType}] (${ck.knowledgeState} via ${ck.sourceType}): ${ck.factSummary}`;
        candidates.push({
          priority: 0.9,
          item: {
            id: `ck-${ck.id}`,
            memoryLayer: "CHARACTER",
            sourceType: "character_knowledge",
            sourceId: ck.id,
            sourceVersion: 1,
            content: text,
            relevanceScore: Math.max(0.5, ck.confidence),
            selectionReason: `Character epistemological boundary (${ck.knowledgeState})`,
            tokenEstimate: estimateMemoryTokens(text),
          },
        });
      }
    }

    if (includeLayer("NARRATIVE")) {
      for (const pt of plotThreads.slice(0, 15)) {
        const text = `PLOT THREAD (${pt.status}): ${pt.title} — ${pt.description}`;
        candidates.push({
          priority: pt.status === "active" || pt.status === "escalating" ? 0.86 : 0.65,
          item: {
            id: `thread-${pt.id}`,
            memoryLayer: "NARRATIVE",
            sourceType: "plot_thread",
            sourceId: pt.id,
            sourceVersion: 1,
            content: text,
            relevanceScore: 0.82,
            selectionReason: `Relational plot thread status=${pt.status}`,
            tokenEstimate: estimateMemoryTokens(text),
          },
        });
      }
    }

    // 2. Semantic pgvector cosine similarity retrieval (with lexical fallback if offline/unindexed)
    let semanticMatches: Array<MemoryRecordEntity & { similarity: number }> = [];
    if (this.embeddingProvider && params.query.trim().length > 0) {
      try {
        const queryEmbedding = await this.embeddingProvider.embedQuery(params.query);
        semanticMatches = await this.repos.canonAndMemory.searchMemoryBySimilarity({
          universeId: params.universeId,
          queryEmbedding,
          ...(params.layers ? { layers: params.layers } : {}),
          ...(params.storyArcId ? { storyArcId: params.storyArcId } : {}),
          ...(params.characterIds ? { characterIds: params.characterIds } : {}),
          limit: 25,
        });
      } catch {
        missingContext.push(
          "Semantic vector query unavailable; fell back to lexical & relational canon ranking.",
        );
      }
    }

    const semanticById = new Map(semanticMatches.map((m) => [m.id, m.similarity]));
    const nowMs = Date.now();

    for (const rec of storedUniverseRecords) {
      const semanticScore = semanticById.get(rec.id);
      const lexicalScore = computeLexicalOverlapScore(params.query, rec.content);
      const ageDays = Math.max(0, (nowMs - rec.updatedAt.getTime()) / (1000 * 60 * 60 * 24));
      const recencyBonus = Math.max(0, 0.15 * Math.exp(-ageDays / 30));
      const baseRelevance =
        semanticScore !== undefined
          ? semanticScore * 0.75 + lexicalScore * 0.15 + recencyBonus
          : lexicalScore * 0.7 + recencyBonus;
      const relevanceScore = Math.max(0, Math.min(1, baseRelevance));

      candidates.push({
        priority: relevanceScore,
        item: {
          id: rec.id,
          memoryLayer: rec.memoryLayer,
          sourceType: rec.sourceType,
          sourceId: rec.sourceId,
          sourceVersion: rec.sourceVersion,
          content: rec.content,
          relevanceScore,
          selectionReason:
            semanticScore !== undefined
              ? `Semantic cosine similarity (${semanticScore.toFixed(2)}) + recency weight`
              : `Lexical & relational fallback score (${lexicalScore.toFixed(2)})`,
          tokenEstimate: estimateMemoryTokens(rec.content),
        },
      });
    }

    // Detect stale sources as potential conflicts / freshness warnings
    const staleSources = await this.detectStaleSources(params.universeId);
    for (const stale of staleSources) {
      detectedConflicts.push(
        `Memory index ${stale.reason} for ${stale.sourceType} ${stale.sourceId} (indexed=${stale.indexedVersion ?? "none"}, current=${stale.currentVersion})`,
      );
    }

    // Sort descending by combined priority & relevance, deduplicate IDs, apply token budget
    candidates.sort((a, b) => b.priority - a.priority);

    const selected: RetrievedMemoryItem[] = [];
    const seenKeys = new Set<string>();
    let totalTokenEstimate = 0;

    for (const candidate of candidates) {
      const key = `${candidate.item.sourceType}:${candidate.item.sourceId}:${candidate.item.id}`;
      if (seenKeys.has(key)) continue;
      if (totalTokenEstimate + candidate.item.tokenEstimate > maxTokens) {
        continue;
      }
      seenKeys.add(key);
      selected.push(candidate.item);
      totalTokenEstimate += candidate.item.tokenEstimate;
    }

    if (selected.length === 0) {
      missingContext.push("No indexed or relational canon memories matched this query yet.");
    }

    return {
      records: selected,
      totalTokenEstimate,
      missingContext,
      detectedConflicts,
    };
  }
}

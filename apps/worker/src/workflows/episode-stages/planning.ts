import {
  getEpisodeFormatDefinition,
  getPromptTemplate,
  withLangSmithTrace,
  type TokenUsage,
} from "@story-engine/ai";
import {
  episodeGenerationRequestSchema,
  episodePlanSchema,
  narrativeStateAnalysisSchema,
  sceneOutlineSchema,
  type EpisodeGenerationRequest,
  type EpisodePlan,
  type NarrativeStateAnalysis,
  type RetrievedMemoryItem,
  type SceneOutline,
} from "@story-engine/contracts";
import {
  areRoadmapDependenciesSatisfied,
  calculateWordCountTargets,
  getFormatToleranceRatio,
  StoryMemoryService,
  type WordCountTargets,
} from "@story-engine/domain";
import { ConflictError, NotFoundError, ValidationError } from "@story-engine/shared";
import type { EpisodeCanonicalContext, EpisodeStageDeps } from "./types.js";

export async function validateEpisodeRequestStep(params: {
  deps: EpisodeStageDeps;
  userId: string;
  universeId: string;
  episodeId: string;
  rawRequest: Record<string, unknown>;
}): Promise<{
  request: EpisodeGenerationRequest;
  targets: WordCountTargets;
}> {
  const parsed = episodeGenerationRequestSchema.safeParse(params.rawRequest);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((issue) => issue.message).join("; ") ||
        "Invalid episode generation request.",
      { issues: parsed.error.issues },
    );
  }
  const request = parsed.data;
  if (request.universeId !== params.universeId) {
    throw new ValidationError("Episode generation universeId does not match run universeId.");
  }

  const universe = await params.deps.repos.universes.findById(params.universeId);
  if (!universe || universe.ownerId !== params.userId) {
    throw new ValidationError("Universe ownership check failed for episode workflow.");
  }
  if (universe.status !== "approved") {
    throw new ConflictError("Universe must be approved before generating an episode.");
  }

  const episode = await params.deps.repos.episodes.findById(params.episodeId);
  if (!episode || episode.universeId !== params.universeId) {
    throw new NotFoundError("Episode not found in target universe.");
  }
  if (episode.type !== request.episodeType) {
    throw new ValidationError(
      `Episode type mismatch: episode record is '${episode.type}', request specifies '${request.episodeType}'.`,
    );
  }

  if (request.episodeType === "arc_dependent") {
    if (!request.storyArcId) {
      throw new ValidationError("storyArcId is required for arc-dependent episodes.");
    }
    if (episode.storyArcId && episode.storyArcId !== request.storyArcId) {
      throw new ValidationError("Episode storyArcId does not match generation request storyArcId.");
    }
    const arc = await params.deps.repos.storyArcs.findById(request.storyArcId);
    if (!arc || arc.universeId !== params.universeId) {
      throw new NotFoundError("Story arc not found in target universe.");
    }
    if (arc.status !== "approved" && arc.status !== "active") {
      throw new ConflictError(
        `Story arc must be approved or active before generating episodes (current status: '${arc.status}').`,
      );
    }

    const roadmapId = request.roadmapItemId ?? episode.roadmapItemId;
    if (roadmapId) {
      const allItems = await params.deps.repos.storyArcs.listRoadmapItems(arc.id);
      const targetItem = allItems.find((i) => i.id === roadmapId);
      if (!targetItem) {
        throw new NotFoundError("Target roadmap item not found in this story arc.");
      }
      const depCheck = areRoadmapDependenciesSatisfied(targetItem, allItems);
      if (!depCheck.satisfied) {
        throw new ConflictError(
          `Roadmap prerequisite episodes (${depCheck.unmetDependencyIds.join(", ")}) must be approved or published first.`,
        );
      }
    }
  }

  const characters = await params.deps.repos.characters.listAllByUniverse(params.universeId);
  const validCharacterIds = new Set(characters.map((c) => c.id));
  for (const charId of request.focusCharacterIds) {
    if (!validCharacterIds.has(charId)) {
      throw new ValidationError(`Focus character ID '${charId}' does not exist in universe.`);
    }
  }

  const targets = calculateWordCountTargets(
    request.durationMinutes,
    request.narrationWordsPerMinute,
    getFormatToleranceRatio(request.outputFormat),
  );
  return { request, targets };
}

export async function loadEpisodeCanonicalContextStep(params: {
  deps: EpisodeStageDeps;
  universeId: string;
  episodeId: string;
  request: EpisodeGenerationRequest;
}): Promise<EpisodeCanonicalContext> {
  const { deps, universeId, episodeId, request } = params;
  const arcId = request.episodeType === "arc_dependent" ? (request.storyArcId ?? null) : null;

  const [
    universe,
    episode,
    worldRules,
    locations,
    characters,
    universeRelationships,
    arcRelationships,
    canonicalEvents,
    characterKnowledge,
    plotThreads,
    episodesPage,
  ] = await Promise.all([
    deps.repos.universes.findById(universeId),
    deps.repos.episodes.findById(episodeId),
    deps.repos.worldRules.listByUniverse(universeId),
    deps.repos.locations.listByUniverse(universeId),
    deps.repos.characters.listAllByUniverse(universeId),
    deps.repos.relationships.listAllByUniverse(universeId, {
      scopeType: "UNIVERSE",
      scopeId: null,
    }),
    arcId
      ? deps.repos.relationships.listAllByUniverse(universeId, {
          scopeType: "ARC",
          scopeId: arcId,
        })
      : Promise.resolve([]),
    deps.repos.canonAndMemory.listCanonicalEvents(universeId, arcId ?? undefined),
    deps.repos.canonAndMemory.listCharacterKnowledge(
      universeId,
      request.focusCharacterIds.length > 0 ? request.focusCharacterIds : undefined,
      arcId ?? undefined,
    ),
    deps.repos.canonAndMemory.listPlotThreads(universeId, arcId ?? undefined),
    deps.repos.episodes.listByUniverse(universeId, {
      limit: 50,
      ...(arcId ? { storyArcId: arcId } : {}),
    }),
  ]);

  if (!universe || !episode) {
    throw new NotFoundError("Universe or episode disappeared while loading canonical context.");
  }

  const storyArc = arcId ? await deps.repos.storyArcs.findById(arcId) : null;
  const [phases, roadmapItems] = storyArc
    ? await Promise.all([
        deps.repos.storyArcs.listPhases(storyArc.id),
        deps.repos.storyArcs.listRoadmapItems(storyArc.id),
      ])
    : [[], []];

  const roadmapId = request.roadmapItemId ?? episode.roadmapItemId;
  const currentRoadmapItem = roadmapId
    ? (roadmapItems.find((i) => i.id === roadmapId) ?? null)
    : null;

  return {
    universe,
    episode,
    worldRules: worldRules.filter((r) => r.isCanonical),
    locations,
    characters,
    relationships: [...universeRelationships, ...arcRelationships],
    storyArc,
    phases,
    roadmapItems,
    currentRoadmapItem,
    canonicalEvents,
    characterKnowledge,
    plotThreads,
    publishedEpisodes: episodesPage.items.filter(
      (ep) => ep.id !== episodeId && ep.status === "published",
    ),
  };
}

export async function retrieveEpisodeMemoryStep(params: {
  deps: EpisodeStageDeps;
  context: EpisodeCanonicalContext;
  request: EpisodeGenerationRequest;
  maxTokens?: number;
}): Promise<{
  memories: RetrievedMemoryItem[];
  missingContext: string[];
  detectedConflicts: string[];
}> {
  const memoryService = params.deps.memoryService ?? new StoryMemoryService(params.deps.repos);
  const queryParts = [
    params.request.prompt,
    params.context.currentRoadmapItem?.title ?? "",
    params.context.currentRoadmapItem?.premise ?? "",
  ].filter(Boolean);

  const query = queryParts.join(" ");
  const result = await withLangSmithTrace(
    {
      name: "retrieveEpisodeMemory",
      runType: "retriever",
      metadata: {
        universeId: params.context.universe.id,
        episodeId: params.context.episode.id,
        ...(params.context.storyArc ? { storyArcId: params.context.storyArc.id } : {}),
      },
      inputs: {
        universeId: params.context.universe.id,
        query,
        maxTokens: params.maxTokens ?? 2400,
      },
      processOutputs: (retrieved) => ({
        recordCount: retrieved.records.length,
        missingContextCount: retrieved.missingContext.length,
        detectedConflictCount: retrieved.detectedConflicts.length,
      }),
    },
    () =>
      memoryService.retrieveRelevantContext({
        universeId: params.context.universe.id,
        query,
        ...(params.context.storyArc ? { storyArcId: params.context.storyArc.id } : {}),
        ...(params.request.focusCharacterIds.length > 0
          ? { characterIds: params.request.focusCharacterIds }
          : {}),
        maxTokens: params.maxTokens ?? 2400,
      }),
  );

  return {
    memories: result.records,
    missingContext: result.missingContext,
    detectedConflicts: result.detectedConflicts,
  };
}

export async function analyzeNarrativeStateStep(params: {
  deps: EpisodeStageDeps;
  context: EpisodeCanonicalContext;
  request: EpisodeGenerationRequest;
  memories: RetrievedMemoryItem[];
}): Promise<{ analysis: NarrativeStateAnalysis; usage: TokenUsage }> {
  const tmpl = getPromptTemplate("episode.narrative-state-analyzer.v1");
  const res = await params.deps.chatModel.generateStructured({
    promptId: tmpl.id,
    promptVersion: tmpl.version,
    systemPrompt: tmpl.systemPrompt,
    userPrompt: tmpl.buildUserPrompt({
      episodeType: params.request.episodeType,
      prompt: params.request.prompt,
      worldRules: params.context.worldRules.map((r) => ({
        id: r.id,
        title: r.title,
        constraintType: r.constraintType,
        severity: r.severity,
        description: r.description,
      })),
      canonicalEvents: params.context.canonicalEvents.slice(-15).map((e) => ({
        scope: e.scope,
        eventType: e.eventType,
        description: e.description,
      })),
      characterKnowledgeBoundaries: params.context.characterKnowledge.map((ck) => ({
        characterId: ck.characterId,
        knowledgeState: ck.knowledgeState,
        factSummary: ck.factSummary,
        scopeType: ck.scopeType,
      })),
      plotThreads: params.context.plotThreads.map((pt) => ({
        id: pt.id,
        title: pt.title,
        status: pt.status,
      })),
      storyArc: params.context.storyArc
        ? {
            name: params.context.storyArc.name,
            synopsis: params.context.storyArc.synopsis,
            roadmapItem: params.context.currentRoadmapItem,
          }
        : null,
      retrievedMemories: params.memories.map((m) => ({
        layer: m.memoryLayer,
        sourceType: m.sourceType,
        content: m.content,
      })),
    }),
    schema: narrativeStateAnalysisSchema,
    schemaName: "NarrativeStateAnalysis",
    temperature: 0.35,
  });

  return { analysis: res.data, usage: res.metadata.usage };
}

export async function createEpisodePlanStep(params: {
  deps: EpisodeStageDeps;
  context: EpisodeCanonicalContext;
  request: EpisodeGenerationRequest;
  targets: WordCountTargets;
  analysis: NarrativeStateAnalysis;
}): Promise<{ plan: EpisodePlan; usage: TokenUsage }> {
  const tmpl = getPromptTemplate("episode.episode-planner.v1");
  const formatDef = getEpisodeFormatDefinition(params.request.outputFormat);
  const res = await params.deps.chatModel.generateStructured({
    promptId: tmpl.id,
    promptVersion: tmpl.version,
    systemPrompt: tmpl.systemPrompt,
    userPrompt: tmpl.buildUserPrompt({
      request: params.request,
      outputFormat: params.request.outputFormat,
      formatDisplayName: formatDef.displayName,
      planningGuidance: formatDef.planningGuidance,
      ...(params.request.narrativeConfig
        ? { narrativeConfig: params.request.narrativeConfig }
        : {}),
      wordCountTargets: params.targets,
      narrativeAnalysis: params.analysis,
      roadmapItem: params.context.currentRoadmapItem,
      focusCharacters: params.context.characters
        .filter(
          (c) =>
            params.request.focusCharacterIds.length === 0 ||
            params.request.focusCharacterIds.includes(c.id),
        )
        .map((c) => ({
          id: c.id,
          name: c.name,
          role: c.role,
          motivations: c.profile.motivations,
          voiceProfile: c.voiceProfile,
          currentState: c.currentState,
        })),
      contentBoundaries: params.context.universe.contentBoundaries,
    }),
    schema: episodePlanSchema,
    schemaName: "EpisodePlan",
    temperature: 0.65,
  });

  return { plan: res.data, usage: res.metadata.usage };
}

export async function architectScenesStep(params: {
  deps: EpisodeStageDeps;
  context: EpisodeCanonicalContext;
  request: EpisodeGenerationRequest;
  targets: WordCountTargets;
  plan: EpisodePlan;
  repairFeedback?: string;
}): Promise<{ outline: SceneOutline; usage: TokenUsage }> {
  const tmpl = getPromptTemplate("episode.scene-architect.v1");
  const formatDef = getEpisodeFormatDefinition(params.request.outputFormat);
  const res = await params.deps.chatModel.generateStructured({
    promptId: tmpl.id,
    promptVersion: tmpl.version,
    systemPrompt: tmpl.systemPrompt,
    userPrompt: tmpl.buildUserPrompt({
      episodePlan: params.plan,
      format: params.request.outputFormat,
      outputFormat: params.request.outputFormat,
      formatDisplayName: formatDef.displayName,
      sceneArchitectureGuidance: formatDef.sceneArchitectureGuidance,
      ...(params.request.narrativeConfig
        ? { narrativeConfig: params.request.narrativeConfig }
        : {}),
      wordCountTargets: params.targets,
      availableLocations: params.context.locations.map((l) => ({
        id: l.id,
        name: l.name,
        region: l.region,
        status: l.status,
      })),
      availableCharacters: params.context.characters.map((c) => ({
        id: c.id,
        name: c.name,
        role: c.role,
        status: c.status,
      })),
      ...(params.repairFeedback ? { repairFeedback: params.repairFeedback } : {}),
    }),
    schema: sceneOutlineSchema,
    schemaName: "SceneOutline",
    temperature: 0.55,
    maxTokens: 8192,
    timeoutMs: 120_000,
  });

  return { outline: res.data, usage: res.metadata.usage };
}

export function validateSceneOutlineDeterministic(params: {
  outline: SceneOutline;
  context: EpisodeCanonicalContext;
  targets: WordCountTargets;
}): string[] {
  const issues: string[] = [];
  const validLocIds = new Set(params.context.locations.map((l) => l.id));
  const validCharIds = new Set(params.context.characters.map((c) => c.id));
  const seenSequences = new Set<number>();

  for (const scene of params.outline.scenes) {
    if (seenSequences.has(scene.sequence)) {
      issues.push(`Duplicate scene sequence ${scene.sequence}.`);
    }
    seenSequences.add(scene.sequence);

    if (scene.locationId && !validLocIds.has(scene.locationId)) {
      issues.push(`Scene '${scene.heading}' references unknown locationId '${scene.locationId}'.`);
    }
    for (const charId of scene.charactersPresent) {
      if (!validCharIds.has(charId)) {
        issues.push(`Scene '${scene.heading}' references unknown characterId '${charId}'.`);
      }
    }
  }

  const summedWords = params.outline.scenes.reduce((sum, s) => sum + s.estimatedWords, 0);
  if (summedWords < Math.floor(params.targets.minimumWords * 0.75)) {
    issues.push(
      `Scene outline word budget (${summedWords}) is far below minimum target (${params.targets.minimumWords}).`,
    );
  }
  if (summedWords > Math.ceil(params.targets.maximumWords * 1.25)) {
    issues.push(
      `Scene outline word budget (${summedWords}) exceeds maximum target (${params.targets.maximumWords}).`,
    );
  }

  return issues;
}

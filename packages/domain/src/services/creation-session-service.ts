import { randomUUID } from "node:crypto";
import {
  approveCreationArtifactRequestSchema,
  characterCollectionArtifactSchema,
  createCreationSessionRequestSchema,
  creationProgressEventSchema,
  creativeBriefSchema,
  decideChangePlanRequestSchema,
  episodeDraftArtifactSchema,
  episodeRoadmapArtifactSchema,
  patchCreationArtifactRequestSchema,
  relationshipOverviewArtifactSchema,
  sendCreationMessageRequestSchema,
  sessionCreativeStateSchema,
  storyArcArtifactSchema,
  storyArcPlanSchema,
  storyConceptArtifactSchema,
  universeBibleSchema,
  universeCreationBriefArtifactSchema,
  universeCreationInputSchema,
  worldFoundationArtifactSchema,
  type AlternativeSet,
  type ApproveCreationArtifactRequest,
  type ArcRestructureProposal,
  type ArtifactMutationKind,
  type ArtifactMutationRecord,
  type ArtifactPatch,
  type ConceptConsistencyResult,
  type CreateCreationSessionRequest,
  type CreationAnalyticsEventName,
  type CreationAnalyticsSummary,
  type CreationArtifactDto,
  type CreationArtifactType,
  type CreationMessageDto,
  type CreationProgressEvent,
  type CreationSessionDetail,
  type CreationSessionDto,
  type CreationSessionMode,
  type CreationSessionStatus,
  type CreationStage,
  type CreativeBrief,
  type CreativeDecision,
  type CreativeDecisionUpdate,
  type CreativeStrategy,
  type DecideChangePlanRequest,
  type EpisodeRoadmapArtifact,
  type PatchCreationArtifactRequest,
  type SelectAlternativeRequest,
  type SendCreationMessageRequest,
  type SendCreationMessageResponse,
  type StoryArcPlan,
  type StoryChangePlan,
  type StoryConceptArtifact,
  type StoryDependency,
  type UndoCreationMutationRequest,
  type UniverseBible,
  type UniverseCreationAuthorization,
  type UniverseCreationBriefArtifact,
  type UniverseCreationInput,
} from "@story-engine/contracts";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  buildGenerationJobId,
} from "@story-engine/shared";
import type {
  CreationAnalyticsEventEntity,
  CreationArtifactEntity,
  CreationDecisionEntity,
  CreationMessageEntity,
  CreationSessionEntity,
  GenerationRunEntity,
  RepositoryRegistry,
  StoryChangePlanEntity,
  StoryDependencyEntity,
  UnitOfWork,
  UniverseCreationAuthorizationEntity,
} from "../repositories.js";
import { renderStructuredEpisode } from "../rules/episode-renderer.js";
import { countFormatWordCount, countWords } from "../rules/word-count.js";
import { requireOwnedUniverse } from "./authorization.js";
import { computeEpisodeImpactForArcChange, isProtectedEpisodeStatus } from "../rules/arc-intelligence.js";
import {
  applyArtifactPatches,
  assertValidStageTransition,
  buildBriefPatchFromConcept,
  buildDecisionUpdatesFromConcept,
  buildUniverseSummaryFromArtifacts,
  inferCreationProgressPercent,
  inferCreationStageStatusMessage,
  isStageActiveGeneration,
  mergeCreativeBrief,
  normalizeCanonicalDecisionTopic,
  reconcileCreativeDecisions,
  validateApprovalGate,
  validateArtifactContent,
} from "../rules/creation-state-machine.js";
import { validateConceptConsistency } from "../rules/concept-consistency.js";
import { extractDeterministicStoryDependencies } from "../rules/story-dependency-graph.js";
import {
  generateUniverseCreationBrief,
  validateUniverseCreationAuthorization,
} from "../rules/universe-brief.js";

function buildUniverseSlugBase(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return cleaned || "story-universe";
}

export function compileUniverseCreationInput(params: {
  concept: ReturnType<typeof storyConceptArtifactSchema.parse>;
  brief: CreativeBrief;
  universeBrief?: UniverseCreationBriefArtifact | null;
  idempotencyKey: string;
}): UniverseCreationInput {
  const { concept, brief, universeBrief, idempotencyKey } = params;
  const constraintsSuffix =
    brief.userConstraints.length > 0
      ? ` User constraints: ${brief.userConstraints.slice(0, 6).join("; ")}.`
      : "";
  const extraDirection = universeBrief
    ? `\nWorld Rules & Assumptions: ${universeBrief.importantWorldRulesOrAssumptions.slice(0, 5).join("; ")}\nSetting Direction: ${universeBrief.settingDirection}`
    : "";
  return universeCreationInputSchema.parse({
    name: (universeBrief?.workingUniverseTitle ?? concept.title).trim().slice(0, 160),
    concept:
      `${concept.premise}\nSetting: ${universeBrief?.settingDirection ?? concept.settingHook}\nProtagonist: ${concept.protagonistHook}\nCentral Conflict: ${concept.centralConflict}.${extraDirection}${constraintsSuffix}`.slice(
        0,
        4900,
      ),
    genre: (universeBrief?.genre || concept.genre || brief.genre || "Speculative Fiction")
      .trim()
      .slice(0, 100),
    subgenres: (concept.subgenres.length > 0 ? concept.subgenres : brief.subgenres).slice(0, 10),
    tone: (universeBrief?.tone || concept.tone || brief.tone || "Character-driven and cohesive")
      .trim()
      .slice(0, 300),
    targetAudience: (() => {
      const rawAudience = concept.targetAudience ?? brief.targetAudience ?? null;
      const trimmed = typeof rawAudience === "string" ? rawAudience.trim().slice(0, 200) : "";
      return trimmed.length > 0 ? trimmed : null;
    })(),
    contentBoundaries: concept.contentBoundaries,
    inspiration:
      brief.themes.length > 0 ? `Themes: ${brief.themes.join(", ")}`.slice(0, 2950) : undefined,
    idempotencyKey: idempotencyKey.slice(0, 128),
  });
}

export function toCreationSessionDto(entity: CreationSessionEntity): CreationSessionDto {
  return {
    id: entity.id,
    userId: entity.userId,
    universeId: entity.universeId,
    storyArcId: entity.storyArcId,
    episodeId: entity.episodeId,
    mode: entity.mode,
    status: entity.status,
    stage: entity.stage,
    title: entity.title,
    briefSummary: entity.briefSummary,
    creativeState: entity.creativeState ?? sessionCreativeStateSchema.parse({}),
    activeArtifactId: entity.activeArtifactId,
    activeGenerationRunId: entity.activeGenerationRunId,
    version: entity.version,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}

export function toCreativeDecisionDto(entity: CreationDecisionEntity): CreativeDecision {
  return {
    id: entity.id,
    decisionKey: entity.decisionKey,
    topic: entity.topic,
    value: entity.value,
    status: entity.status,
    origin: entity.origin,
    ...(entity.rationale ? { rationale: entity.rationale } : {}),
    relatedSections: entity.relatedSections,
    revision: entity.revision,
    ...(entity.artifactType ? { artifactType: entity.artifactType } : {}),
    ...(entity.artifactRevision ? { artifactRevision: entity.artifactRevision } : {}),
    ...(entity.sourceMessageId ? { sourceMessageId: entity.sourceMessageId } : {}),
    ...(entity.confidence !== null && entity.confidence !== undefined
      ? { confidence: entity.confidence }
      : {}),
    ...(entity.relatedDecisionIds && entity.relatedDecisionIds.length > 0
      ? { relatedDecisionIds: entity.relatedDecisionIds }
      : {}),
    ...(entity.supersededByDecisionId
      ? { supersededByDecisionId: entity.supersededByDecisionId }
      : {}),
    decidedAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}

export function toStoryDependencyDto(entity: StoryDependencyEntity): StoryDependency {
  return {
    id: entity.id,
    sessionId: entity.sessionId,
    sourceType: entity.sourceType,
    sourceId: entity.sourceId,
    sourceField: entity.sourceField,
    targetType: entity.targetType,
    targetId: entity.targetId,
    targetField: entity.targetField,
    dependencyType: entity.dependencyType,
    description: entity.description,
    provenance: entity.provenance,
    confidence: entity.confidence,
    status: entity.status,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}

export function toStoryChangePlanDto(entity: StoryChangePlanEntity): StoryChangePlan {
  return {
    id: entity.id,
    sessionId: entity.sessionId,
    title: entity.title,
    summary: entity.summary,
    creativeRationale: entity.creativeRationale,
    tradeoffs: entity.tradeoffs,
    scope: entity.scope,
    status: entity.status,
    impactReport: entity.impactReport,
    operations: entity.operations,
    ...(entity.sourceMessageId ? { sourceMessageId: entity.sourceMessageId } : {}),
    ...(entity.approvedMessageId ? { approvedMessageId: entity.approvedMessageId } : {}),
    ...(entity.executionSummary ? { executionSummary: entity.executionSummary } : {}),
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}

export function toUniverseAuthorizationDto(
  entity: UniverseCreationAuthorizationEntity,
): UniverseCreationAuthorization {
  return {
    id: entity.id,
    sessionId: entity.sessionId,
    userId: entity.userId,
    conceptArtifactId: entity.conceptArtifactId,
    conceptRevision: entity.conceptRevision,
    briefArtifactId: entity.briefArtifactId,
    briefRevision: entity.briefRevision,
    authorizationMethod: entity.authorizationMethod,
    authorizationText: entity.authorizationText,
    idempotencyKey: entity.idempotencyKey,
    universeId: entity.universeId,
    generationRunId: entity.generationRunId,
    jobId: entity.jobId,
    authorizedAt: entity.authorizedAt.toISOString(),
  };
}

export function toCreationMessageDto(entity: CreationMessageEntity): CreationMessageDto {
  return {
    id: entity.id,
    sessionId: entity.sessionId,
    role: entity.role,
    messageType: entity.messageType,
    content: entity.content,
    structuredPayload: entity.structuredPayload,
    clientMessageId: entity.clientMessageId,
    createdAt: entity.createdAt.toISOString(),
  };
}

export function toCreationArtifactDto(entity: CreationArtifactEntity): CreationArtifactDto {
  return {
    id: entity.id,
    sessionId: entity.sessionId,
    artifactType: entity.artifactType,
    status: entity.status,
    revision: entity.revision,
    source: entity.source,
    title: entity.title,
    content: entity.content,
    changeSummary: entity.changeSummary,
    linkedEntityType: entity.linkedEntityType,
    linkedEntityId: entity.linkedEntityId,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
  };
}

export function summarizeCreationAnalytics(
  sessionId: string,
  events: CreationAnalyticsEventEntity[],
): CreationAnalyticsSummary {
  const countsByEvent: Record<string, number> = {};
  let revisionCount = 0;
  let directEditCount = 0;
  let workflowFailureCount = 0;
  let pauseCount = 0;
  let startedAt: string | null = null;
  let completedAt: string | null = null;

  for (const event of events) {
    countsByEvent[event.eventName] = (countsByEvent[event.eventName] ?? 0) + 1;
    if (event.eventName === "revision_requested") revisionCount += 1;
    if (event.eventName === "direct_edit_saved") directEditCount += 1;
    if (event.eventName === "workflow_failed") workflowFailureCount += 1;
    if (event.eventName === "session_paused") pauseCount += 1;
    if (event.eventName === "studio_session_started" && !startedAt) {
      startedAt = event.createdAt.toISOString();
    }
    if (event.eventName === "episode_1_approved") {
      completedAt = event.createdAt.toISOString();
    }
  }

  return {
    sessionId,
    countsByEvent,
    revisionCount,
    directEditCount,
    workflowFailureCount,
    pauseCount,
    startedAt,
    completedAt,
  };
}

export function buildCreationProgressEvent(params: {
  session: CreationSessionEntity;
  activeArtifact: CreationArtifactEntity | null;
  activeRun: GenerationRunEntity | null;
  latestMessage?: CreationMessageEntity | null;
}): CreationProgressEvent {
  const { session, activeArtifact, activeRun, latestMessage } = params;
  return creationProgressEventSchema.parse({
    sessionId: session.id,
    stage: session.stage,
    status: session.status,
    activeArtifactId: activeArtifact?.id ?? session.activeArtifactId,
    activeArtifactType: activeArtifact?.artifactType ?? null,
    activeArtifactRevision: activeArtifact?.revision ?? null,
    activeGenerationRunId: session.activeGenerationRunId,
    workflowType: activeRun?.workflowType ?? null,
    runStatus: activeRun?.status ?? null,
    currentNode: activeRun?.currentNode ?? null,
    progressPercent: inferCreationProgressPercent(session.stage, activeRun?.status ?? null),
    message: inferCreationStageStatusMessage({
      stage: session.stage,
      mode: session.mode,
      runStatus: activeRun?.status ?? null,
      currentNode: activeRun?.currentNode ?? null,
    }),
    latestMessageId: latestMessage?.id ?? null,
    updatedAt: session.updatedAt.toISOString(),
  });
}

function isRetryRequestedText(content: string): boolean {
  const normalized = content.trim().toLowerCase();
  return (
    normalized === "retry" ||
    normalized.includes("try again") ||
    normalized.includes("retry generation")
  );
}

function isResumeRequestedText(content: string): boolean {
  const normalized = content.trim().toLowerCase();
  return normalized === "resume" || normalized === "continue session";
}

export class CreationSessionService {
  constructor(private readonly uow: UnitOfWork) {}

  async createSession(
    userId: string,
    rawInput: CreateCreationSessionRequest,
  ): Promise<{
    session: CreationSessionEntity;
    initialMessage: CreationMessageEntity;
    shouldEnqueueTurn: boolean;
  }> {
    const parsed = createCreationSessionRequestSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError("Invalid creation session input.", {
        issues: parsed.error.issues,
      });
    }
    const input = parsed.data;

    return this.uow.runInTransaction(async (repos) => {
      const mode: CreationSessionMode =
        input.mode ?? (input.universeId ? "story_director" : "onboarding");
      const stage: CreationStage = mode === "story_director" ? "story_director" : "idea_capture";
      let title = input.title?.trim() || "Untitled Story Studio";
      let initialBrief = creativeBriefSchema.parse({});
      let universeSummaryInitialArtifact: Record<string, unknown> | null = null;
      let universeName = "";

      if (input.universeId) {
        const universe = await requireOwnedUniverse(repos, input.universeId, userId);
        universeName = universe.name;
        if (mode === "story_director" && universe.status !== "approved") {
          throw new ConflictError("Story Director mode requires an approved universe.");
        }
        if (input.storyArcId) {
          const arc = await repos.storyArcs.findById(input.storyArcId);
          if (!arc || arc.universeId !== universe.id) {
            throw new NotFoundError("Story arc not found in the specified universe.");
          }
        }
        if (!input.title?.trim()) {
          title = `${universe.name} — Story Director`;
        }
        initialBrief = mergeCreativeBrief(initialBrief, {
          titleHint: universe.name,
          premise: universe.premise,
          genre: universe.genre,
          subgenres: universe.subgenres,
          tone: universe.tone,
          targetAudience: universe.targetAudience.trim() ? universe.targetAudience.trim() : null,
          contentBoundaries: universe.contentBoundaries,
          centralConflict: universe.centralConflicts[0] ?? undefined,
        });

        const [rules, locations, characters, relationships] = await Promise.all([
          repos.worldRules.listByUniverse(universe.id),
          repos.locations.listByUniverse(universe.id),
          repos.characters.listAllByUniverse(universe.id),
          repos.relationships.listAllByUniverse(universe.id),
        ]);
        universeSummaryInitialArtifact = {
          name: universe.name,
          description: universe.description,
          premise: universe.premise,
          genre: universe.genre,
          tone: universe.tone,
          worldOverview: universe.worldOverview,
          ruleCount: rules.length,
          locationCount: locations.length,
          characterCount: characters.length,
          relationshipCount: relationships.length,
          centralConflicts: universe.centralConflicts,
          highlights: [
            ...rules.slice(0, 2).map((r) => `Rule: ${r.title}`),
            ...locations.slice(0, 2).map((l) => `Location: ${l.name}`),
            ...characters.slice(0, 3).map((c) => `Character: ${c.name} (${c.role})`),
          ],
          readinessSummary: `Story Director active for '${universe.name}'. Ask for a new episode, character spotlight, or story arc direction.`,
        };
      }

      const trimmedIdea = input.initialIdea?.trim();
      if (trimmedIdea && mode === "onboarding") {
        initialBrief = mergeCreativeBrief(initialBrief, {
          premise: trimmedIdea,
          addUserConstraints: [trimmedIdea],
        });
        if (!input.title?.trim()) {
          title = trimmedIdea.slice(0, 72);
        }
      }

      const session = await repos.creationSessions.create({
        userId,
        universeId: input.universeId ?? null,
        storyArcId: input.storyArcId ?? null,
        mode,
        status: "active",
        stage,
        title,
        briefSummary: initialBrief,
      });

      if (universeSummaryInitialArtifact) {
        const artifact = await repos.creationArtifacts.createRevision({
          sessionId: session.id,
          artifactType: "universe_summary",
          status: "approved",
          source: "ai",
          title: `${universeName} Overview`,
          content: universeSummaryInitialArtifact,
          linkedEntityType: "universe",
          linkedEntityId: input.universeId ?? null,
        });
        await repos.creationSessions.update(session.id, {
          activeArtifactId: artifact.id,
        });
      }

      await repos.creationAnalytics.record({
        sessionId: session.id,
        userId,
        eventName: "studio_session_started",
        stage,
        metadata: { mode, hasInitialIdea: Boolean(trimmedIdea) },
      });

      if (trimmedIdea) {
        const { message } = await repos.creationMessages.create({
          sessionId: session.id,
          role: "user",
          messageType: "text",
          content: trimmedIdea,
          clientMessageId: input.clientMessageId ?? null,
        });
        await repos.creationAnalytics.record({
          sessionId: session.id,
          userId,
          eventName: "idea_submitted",
          stage,
        });
        const refreshed = (await repos.creationSessions.findById(session.id)) ?? session;
        return {
          session: refreshed,
          initialMessage: message,
          shouldEnqueueTurn: true,
        };
      }

      const welcomeContent =
        mode === "story_director"
          ? `Welcome back to **${universeName || "your Universe"}**. Tell me what direction you want to take next — for example, "Create the next episode", "Focus Episode 2 on a rival character", or "Adjust our tone toward a darker conspiracy".`
          : 'Welcome to Story Studio. Share your story spark — even a rough premise, vibe, or character idea is enough. Or pick a starter direction below, or say "surprise me" and I\'ll pitch a strong opening concept.';

      const { message } = await repos.creationMessages.create({
        sessionId: session.id,
        role: "assistant",
        messageType: mode === "story_director" ? "summary" : "question",
        content: welcomeContent,
      });
      const refreshed = (await repos.creationSessions.findById(session.id)) ?? session;
      return {
        session: refreshed,
        initialMessage: message,
        shouldEnqueueTurn: false,
      };
    });
  }

  async listSessions(
    userId: string,
    filters?: {
      status?: CreationSessionStatus;
      mode?: CreationSessionMode;
      universeId?: string;
      limit?: number;
    },
  ): Promise<CreationSessionEntity[]> {
    return this.uow.runInTransaction(async (repos) =>
      repos.creationSessions.listByUser(userId, filters),
    );
  }

  async getSessionDetail(userId: string, sessionId: string): Promise<CreationSessionDetail> {
    return this.uow.runInTransaction(async (repos) => {
      const session = await this.requireOwnedSession(repos, userId, sessionId);
      const [
        artifacts,
        recentMessages,
        activeArtifact,
        activeRun,
        analyticsEvents,
        decisions,
        universeAuthorization,
        storyDependencies,
        pendingChangePlan,
        changePlans,
      ] = await Promise.all([
        repos.creationArtifacts.listLatestBySession(session.id),
        repos.creationMessages.listBySession(session.id, { limit: 150, order: "asc" }),
        session.activeArtifactId
          ? repos.creationArtifacts.findById(session.activeArtifactId)
          : Promise.resolve(null),
        session.activeGenerationRunId
          ? repos.generationRuns.findById(session.activeGenerationRunId)
          : Promise.resolve(null),
        repos.creationAnalytics.listBySession(session.id),
        repos.creationDecisions
          ? repos.creationDecisions.listBySession(session.id)
          : Promise.resolve([]),
        repos.universeAuthorizations
          ? repos.universeAuthorizations.findLatestBySession(session.id)
          : Promise.resolve(null),
        repos.storyDependencies
          ? repos.storyDependencies.listBySession(session.id, { status: "active" })
          : Promise.resolve([]),
        repos.storyChangePlans
          ? repos.storyChangePlans.findPendingBySession(session.id)
          : Promise.resolve(null),
        repos.storyChangePlans
          ? repos.storyChangePlans.listBySession(session.id, { limit: 10 })
          : Promise.resolve([]),
      ]);

      const resolvedActiveArtifact =
        activeArtifact && activeArtifact.status !== "superseded"
          ? activeArtifact
          : (artifacts.find((item) => item.status !== "superseded") ?? artifacts[0] ?? null);

      const latestMessage = recentMessages[recentMessages.length - 1] ?? null;
      const creativeState = session.creativeState ?? sessionCreativeStateSchema.parse({});
      const alternativeSets = creativeState.alternativeSets ?? [];
      const activeAlternativeSet =
        (creativeState.activeAlternativeSetId
          ? alternativeSets.find((item) => item.id === creativeState.activeAlternativeSetId)
          : alternativeSets.find((item) => item.status === "presented")) ?? null;

      return {
        session: toCreationSessionDto(session),
        activeArtifact: resolvedActiveArtifact
          ? toCreationArtifactDto(resolvedActiveArtifact)
          : null,
        artifacts: artifacts.map(toCreationArtifactDto),
        recentMessages: recentMessages.map(toCreationMessageDto),
        creativeDecisions: decisions.map(toCreativeDecisionDto),
        readinessEvaluation: creativeState.lastReadinessEvaluation ?? null,
        universeAuthorization: universeAuthorization
          ? toUniverseAuthorizationDto(universeAuthorization)
          : null,
        progress: buildCreationProgressEvent({
          session,
          activeArtifact: resolvedActiveArtifact,
          activeRun,
          latestMessage,
        }),
        analytics: summarizeCreationAnalytics(session.id, analyticsEvents),
        storyDependencies: storyDependencies.map(toStoryDependencyDto),
        pendingChangePlan: pendingChangePlan ? toStoryChangePlanDto(pendingChangePlan) : null,
        changePlans: changePlans.map(toStoryChangePlanDto),
        conversationSummary: creativeState.conversationSummary ?? null,
        creatorPreferences: creativeState.creatorPreferences ?? [],
        activeAlternativeSet,
        alternativeSets,
        conceptConsistency: creativeState.lastConsistencyResult ?? null,
        discoveryAssessment: creativeState.lastDiscoveryAssessment ?? null,
        noveltyEvaluation: creativeState.lastNoveltyEvaluation ?? null,
      };
    });
  }

  async listMessages(userId: string, sessionId: string): Promise<CreationMessageEntity[]> {
    return this.uow.runInTransaction(async (repos) => {
      await this.requireOwnedSession(repos, userId, sessionId);
      return repos.creationMessages.listBySession(sessionId, { order: "asc", limit: 300 });
    });
  }

  async listArtifacts(userId: string, sessionId: string): Promise<CreationArtifactEntity[]> {
    return this.uow.runInTransaction(async (repos) => {
      await this.requireOwnedSession(repos, userId, sessionId);
      return repos.creationArtifacts.listBySession(sessionId);
    });
  }

  async getProgress(userId: string, sessionId: string): Promise<CreationProgressEvent> {
    return this.uow.runInTransaction(async (repos) => {
      const session = await this.requireOwnedSession(repos, userId, sessionId);
      const [activeArtifact, activeRun, recentMessages] = await Promise.all([
        session.activeArtifactId
          ? repos.creationArtifacts.findById(session.activeArtifactId)
          : Promise.resolve(null),
        session.activeGenerationRunId
          ? repos.generationRuns.findById(session.activeGenerationRunId)
          : Promise.resolve(null),
        repos.creationMessages.listBySession(session.id, { limit: 1, order: "desc" }),
      ]);
      return buildCreationProgressEvent({
        session,
        activeArtifact,
        activeRun,
        latestMessage: recentMessages[0] ?? null,
      });
    });
  }

  async addUserMessage(
    userId: string,
    sessionId: string,
    rawInput: SendCreationMessageRequest,
  ): Promise<{
    dto: SendCreationMessageResponse;
    messageEntity: CreationMessageEntity;
  }> {
    const parsed = sendCreationMessageRequestSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError("Invalid message input.", {
        issues: parsed.error.issues,
      });
    }
    const input = parsed.data;

    return this.uow.runInTransaction(async (repos) => {
      let session = await this.requireOwnedSession(repos, userId, sessionId);
      if (session.status === "archived") {
        throw new ConflictError("Archived sessions do not accept new messages.");
      }

      if (input.clientMessageId) {
        const existing = await repos.creationMessages.findByClientMessageId(
          session.id,
          input.clientMessageId,
        );
        if (existing) {
          const activeArtifact = session.activeArtifactId
            ? await repos.creationArtifacts.findById(session.activeArtifactId)
            : null;
          return {
            dto: {
              session: toCreationSessionDto(session),
              userMessage: toCreationMessageDto(existing),
              jobEnqueued: false,
              deduplicated: true,
              assistantMessage: null,
              activeArtifact: activeArtifact ? toCreationArtifactDto(activeArtifact) : null,
              busyNotice: null,
            },
            messageEntity: existing,
          };
        }
      }

      // If paused and user types resume or a new message after pausing, allow explicit resume
      if (session.status === "paused") {
        if (isResumeRequestedText(input.content)) {
          session = await repos.creationSessions.update(
            session.id,
            { status: "active" },
            session.version,
          );
          await repos.creationAnalytics.record({
            sessionId: session.id,
            userId,
            eventName: "session_resumed",
            stage: session.stage,
          });
        } else {
          throw new ConflictError(
            "This session is currently paused. Click Resume before sending new directions.",
          );
        }
      }

      const { message: userMessage } = await repos.creationMessages.create({
        sessionId: session.id,
        role: "user",
        messageType: "text",
        content: input.content,
        structuredPayload: input.selectedAlternative
          ? { selectedAlternative: input.selectedAlternative }
          : null,
        clientMessageId: input.clientMessageId ?? null,
      });

      if (session.stage === "idea_capture") {
        const updatedBrief = mergeCreativeBrief(session.briefSummary, {
          addUserConstraints: [input.content],
        });
        session = await repos.creationSessions.update(
          session.id,
          { briefSummary: updatedBrief },
          session.version,
        );
        await repos.creationAnalytics.record({
          sessionId: session.id,
          userId,
          eventName: "idea_submitted",
          stage: session.stage,
        });
      }

      // Guard concurrent workflow execution so extra chat messages cannot corrupt or duplicate heavy generation jobs.
      if (session.activeGenerationRunId) {
        const activeRun = await repos.generationRuns.findById(session.activeGenerationRunId);
        if (
          activeRun &&
          (activeRun.status === "queued" ||
            activeRun.status === "running" ||
            activeRun.status === "revising") &&
          isStageActiveGeneration(session.stage)
        ) {
          const busyNotice =
            "A generation workflow is currently running in the background. Your note is saved cleanly — no duplicate job was started, and you can review or revise as soon as this step finishes.";
          const { message: statusReply } = await repos.creationMessages.create({
            sessionId: session.id,
            role: "assistant",
            messageType: "status",
            content: busyNotice,
            structuredPayload: {
              activeGenerationRunId: activeRun.id,
              runStatus: activeRun.status,
              currentNode: activeRun.currentNode,
            },
          });
          const activeArtifact = session.activeArtifactId
            ? await repos.creationArtifacts.findById(session.activeArtifactId)
            : null;
          return {
            dto: {
              session: toCreationSessionDto(session),
              userMessage: toCreationMessageDto(userMessage),
              jobEnqueued: false,
              deduplicated: false,
              assistantMessage: toCreationMessageDto(statusReply),
              activeArtifact: activeArtifact ? toCreationArtifactDto(activeArtifact) : null,
              busyNotice,
            },
            messageEntity: userMessage,
          };
        }

        if (activeRun && activeRun.status === "failed" && isRetryRequestedText(input.content)) {
          await repos.creationAnalytics.record({
            sessionId: session.id,
            userId,
            eventName: "revision_requested",
            stage: session.stage,
            metadata: { action: "retry_failed_run", failedRunId: activeRun.id },
          });
        }
      }

      const activeArtifact = session.activeArtifactId
        ? await repos.creationArtifacts.findById(session.activeArtifactId)
        : null;

      return {
        dto: {
          session: toCreationSessionDto(session),
          userMessage: toCreationMessageDto(userMessage),
          jobEnqueued: true,
          deduplicated: false,
          assistantMessage: null,
          activeArtifact: activeArtifact ? toCreationArtifactDto(activeArtifact) : null,
          busyNotice: null,
        },
        messageEntity: userMessage,
      };
    });
  }

  async patchArtifact(
    userId: string,
    sessionId: string,
    artifactId: string,
    rawInput: PatchCreationArtifactRequest,
    options?: {
      sourceMode?: "direct_user" | "ai_revision";
      mutationKind?: ArtifactMutationKind;
      targetSection?: string | null;
      sourceMessageId?: string | null;
      clientRequestId?: string | null;
      supersedeProtectedDecisions?: boolean;
      additionalDecisionUpdates?: CreativeDecisionUpdate[];
    },
  ): Promise<{
    session: CreationSessionEntity;
    artifact: CreationArtifactEntity;
    updatedArtifacts: CreationArtifactEntity[];
  }> {
    const parsed = patchCreationArtifactRequestSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError("Invalid artifact edit payload.", {
        issues: parsed.error.issues,
      });
    }
    const input = parsed.data;
    const sourceMode = options?.sourceMode ?? "direct_user";

    return this.uow.runInTransaction(async (repos) => {
      let session = await this.requireOwnedSession(repos, userId, sessionId);
      if (session.status === "archived" || session.status === "paused") {
        throw new ConflictError("Resume or activate the session before editing artifacts.");
      }

      const existingArtifact = await repos.creationArtifacts.findById(artifactId);
      if (!existingArtifact || existingArtifact.sessionId !== session.id) {
        throw new NotFoundError("Creation artifact not found.");
      }
      if (existingArtifact.status === "superseded") {
        throw new ConflictError("Cannot edit a superseded artifact revision.", "STALE_VERSION");
      }
      if (existingArtifact.revision !== input.expectedRevision) {
        throw new ConflictError(
          `Artifact revision is stale (expected ${input.expectedRevision}, actual ${existingArtifact.revision}).`,
          "STALE_VERSION",
        );
      }

      let nextContent: Record<string, unknown>;
      if (input.patches && input.patches.length > 0) {
        const applied = applyArtifactPatches({
          artifactType: existingArtifact.artifactType,
          baseRevision: input.expectedRevision,
          currentContent: existingArtifact.content,
          patches: input.patches,
        });
        nextContent = applied.content;
      } else {
        const mergedRaw = {
          ...existingArtifact.content,
          ...(input.content ?? {}),
        };
        nextContent = validateArtifactContent(existingArtifact.artifactType, mergedRaw);
      }

      const nextSource =
        sourceMode === "ai_revision"
          ? existingArtifact.source
          : existingArtifact.source === "ai"
            ? "mixed"
            : existingArtifact.source;
      const changeSummary =
        input.changeSummary?.trim() || "Direct user edit in Story Creation Studio";

      // If editing episode_draft, update Episode + EpisodeVersion first so the saved CreationArtifact
      // captures the aligned draftVersion, structuredContent, and re-rendered text in a single revision.
      if (existingArtifact.artifactType === "episode_draft" && session.episodeId) {
        nextContent = await this.syncDraftEpisodeContentBeforeArtifact(repos, {
          userId,
          session,
          candidateContent: nextContent,
          changeSummary,
        });
      }

      const createdArtifact = await repos.creationArtifacts.createRevision({
        sessionId: session.id,
        artifactType: existingArtifact.artifactType,
        status: "in_review",
        source: nextSource,
        title:
          typeof nextContent.title === "string"
            ? nextContent.title
            : typeof nextContent.workingUniverseTitle === "string"
              ? nextContent.workingUniverseTitle
              : typeof nextContent.name === "string"
                ? nextContent.name
                : existingArtifact.title,
        content: nextContent,
        changeSummary,
        linkedEntityType: existingArtifact.linkedEntityType,
        linkedEntityId: existingArtifact.linkedEntityId,
      });

      await repos.creationArtifacts.markPreviousSuperseded(
        session.id,
        existingArtifact.artifactType,
        createdArtifact.id,
      );

      const updatedArtifacts: CreationArtifactEntity[] = [createdArtifact];
      let nextTitle = session.title;
      let nextBrief = session.briefSummary;

      if (createdArtifact.artifactType === "story_concept") {
        const concept = storyConceptArtifactSchema.parse(nextContent);
        const previousConcept = storyConceptArtifactSchema.parse(existingArtifact.content);
        nextTitle = concept.title;
        const decidedAt = new Date().toISOString();
        const changedFields = Object.keys(nextContent).filter(
          (key) => JSON.stringify(existingArtifact.content[key]) !== JSON.stringify(nextContent[key]),
        );

        nextBrief = mergeCreativeBrief(
          session.briefSummary,
          buildBriefPatchFromConcept(concept, {
            existingBrief: session.briefSummary,
            source: sourceMode === "direct_user" ? "user" : "ai",
            changedFields,
            decidedAt,
          }),
        );

        if (repos.creationDecisions && (changedFields.length > 0 || options?.additionalDecisionUpdates?.length)) {
          const existingDecisions = await repos.creationDecisions.listBySession(session.id);
          const conceptUpdates =
            changedFields.length > 0
              ? buildDecisionUpdatesFromConcept({
                  concept,
                  origin: sourceMode === "direct_user" ? "user" : "ai",
                  status: sourceMode === "direct_user" ? "user_established" : "ai_proposed",
                  artifactRevision: createdArtifact.revision,
                  changedFields,
                  rationale: changeSummary,
                })
              : [];
          const combinedUpdates = [
            ...conceptUpdates,
            ...(options?.additionalDecisionUpdates ?? []),
          ];
          const reconciled = reconcileCreativeDecisions({
            existingDecisions,
            incomingUpdates: combinedUpdates,
            ...(options?.sourceMessageId ? { sourceMessageId: options.sourceMessageId } : {}),
            supersedeProtectedOnUserDirectedRevision:
              options?.supersedeProtectedDecisions ?? sourceMode === "direct_user",
          });
          for (const supId of reconciled.supersededDecisionIds) {
            await repos.creationDecisions.supersedeDecision?.(session.id, supId, null);
          }
          if (reconciled.updatesToApply.length > 0) {
            await repos.creationDecisions.upsertMany(session.id, reconciled.updatesToApply);
          }
        }
        const refreshedDecisions = repos.creationDecisions
          ? await repos.creationDecisions.listBySession(session.id)
          : [];
        if (repos.storyDependencies) {
          const latestAll = await repos.creationArtifacts.listLatestBySession(session.id);
          const deps = extractDeterministicStoryDependencies({
            stage: session.stage,
            artifacts: latestAll,
            decisions: refreshedDecisions,
          });
          await repos.storyDependencies.upsertMany(session.id, deps);
        }

        const consistency = validateConceptConsistency({
          concept,
          conceptRevision: createdArtifact.revision,
          decisions: refreshedDecisions,
          creatorPreferences: session.creativeState?.creatorPreferences ?? [],
          briefSummary: nextBrief,
          previousConcept,
        });
        (session as CreationSessionEntity & { __pendingConsistency?: ConceptConsistencyResult }).__pendingConsistency =
          consistency;
      }

      if (createdArtifact.artifactType === "universe_creation_brief") {
        const uBrief = universeCreationBriefArtifactSchema.parse(nextContent);
        nextTitle = uBrief.workingUniverseTitle;
        nextBrief = mergeCreativeBrief(session.briefSummary, {
          workingTitle: uBrief.workingUniverseTitle,
          titleHint: uBrief.workingUniverseTitle,
          genre: uBrief.genre,
          tone: uBrief.tone,
          settingSummary: uBrief.settingDirection,
        });
        if (repos.creationDecisions && sourceMode === "direct_user") {
          await repos.creationDecisions.upsertMany(session.id, [
            {
              topic: "universe_brief_direction",
              value: uBrief.settingDirection.slice(0, 1950),
              status: "user_established",
              origin: "user",
              relatedSections: ["settingDirection", "worldCharacteristics"],
              artifactType: "universe_creation_brief",
              artifactRevision: createdArtifact.revision,
              rationale: changeSummary,
            },
          ]);
        }
      }

      // Sync universe-related artifact edits into Universe + active GenerationRun.result.draftBible + UniverseSummary
      if (
        createdArtifact.artifactType === "world_foundation" ||
        createdArtifact.artifactType === "character_collection" ||
        createdArtifact.artifactType === "relationship_overview"
      ) {
        const latestWorld =
          createdArtifact.artifactType === "world_foundation"
            ? createdArtifact
            : await repos.creationArtifacts.findLatestByType(session.id, "world_foundation");
        const latestChars =
          createdArtifact.artifactType === "character_collection"
            ? createdArtifact
            : await repos.creationArtifacts.findLatestByType(session.id, "character_collection");
        const latestRels =
          createdArtifact.artifactType === "relationship_overview"
            ? createdArtifact
            : await repos.creationArtifacts.findLatestByType(session.id, "relationship_overview");

        if (latestWorld) {
          const parsedWorld = worldFoundationArtifactSchema.parse(latestWorld.content);
          const parsedChars = latestChars
            ? characterCollectionArtifactSchema.parse(latestChars.content)
            : null;
          const parsedRels = latestRels
            ? relationshipOverviewArtifactSchema.parse(latestRels.content)
            : null;

          const derivedSummary = buildUniverseSummaryFromArtifacts({
            worldFoundation: parsedWorld,
            characterCollection: parsedChars,
            relationshipOverview: parsedRels,
          });
          const summaryArtifact = await repos.creationArtifacts.createRevision({
            sessionId: session.id,
            artifactType: "universe_summary",
            status: "in_review",
            source: "mixed",
            title: `${parsedWorld.name} Overview`,
            content: derivedSummary,
            changeSummary: `Updated after ${createdArtifact.artifactType} edit`,
            linkedEntityType: "universe",
            linkedEntityId: session.universeId,
          });
          await repos.creationArtifacts.markPreviousSuperseded(
            session.id,
            "universe_summary",
            summaryArtifact.id,
          );
          updatedArtifacts.push(summaryArtifact);

          await this.syncDraftUniverseFromArtifacts(repos, {
            userId,
            session,
            worldFoundation: parsedWorld,
            characterCollection: parsedChars,
            relationshipOverview: parsedRels,
            changeSummary,
          });
        }
      }

      // Sync arc & roadmap edits directly to StoryArc domain models + active GenerationRun draftPlan
      if (
        createdArtifact.artifactType === "story_arc" ||
        createdArtifact.artifactType === "episode_roadmap"
      ) {
        await this.syncDraftArcFromArtifacts(repos, {
          session,
          editedArtifact: createdArtifact,
          changeSummary,
        });
      }

      const currentState = session.creativeState ?? sessionCreativeStateSchema.parse({});
      const pendingConsistency = (
        session as CreationSessionEntity & { __pendingConsistency?: ConceptConsistencyResult }
      ).__pendingConsistency;
      const nowIso = new Date().toISOString();
      const updatedAlternativeSets =
        createdArtifact.artifactType === "story_concept"
          ? (currentState.alternativeSets ?? []).map((set) =>
              set.status === "presented"
                ? { ...set, status: "expired" as const, updatedAt: nowIso }
                : set,
            )
          : currentState.alternativeSets;
      const mutationRecord: ArtifactMutationRecord = {
        artifactId: createdArtifact.id,
        artifactType: createdArtifact.artifactType,
        revision: createdArtifact.revision,
        previousArtifactId: existingArtifact.id,
        previousRevision: existingArtifact.revision,
        mutationKind:
          options?.mutationKind ?? (sourceMode === "direct_user" ? "direct_user" : "ai_revision"),
        reversible: true,
        targetSection: options?.targetSection ?? null,
        previousBriefSummary: session.briefSummary,
        changeSummary,
        sourceMessageId: options?.sourceMessageId ?? null,
        clientRequestId: options?.clientRequestId ?? null,
        createdAt: nowIso,
      };
      const nextMutationHistory = [...(currentState.mutationHistory ?? []), mutationRecord].slice(-40);

      const nextCreativeState = sessionCreativeStateSchema.parse({
        ...currentState,
        ...(createdArtifact.artifactType === "universe_creation_brief"
          ? { activeUniverseBriefRevision: createdArtifact.revision }
          : {}),
        ...(pendingConsistency !== undefined ? { lastConsistencyResult: pendingConsistency } : {}),
        ...(updatedAlternativeSets !== undefined
          ? {
              alternativeSets: updatedAlternativeSets,
              activeAlternativeSetId:
                createdArtifact.artifactType === "story_concept"
                  ? null
                  : currentState.activeAlternativeSetId,
            }
          : {}),
        mutationHistory: nextMutationHistory,
      });

      session = await repos.creationSessions.update(
        session.id,
        {
          title: nextTitle,
          briefSummary: nextBrief,
          creativeState: nextCreativeState,
          activeArtifactId: createdArtifact.id,
        },
        session.version,
      );

      if (sourceMode === "direct_user") {
        await repos.creationAnalytics.record({
          sessionId: session.id,
          userId,
          eventName: "direct_edit_saved",
          stage: session.stage,
          artifactType: createdArtifact.artifactType,
          metadata: {
            artifactId: createdArtifact.id,
            revision: createdArtifact.revision,
          },
        });
      }

      return {
        session,
        artifact: createdArtifact,
        updatedArtifacts,
      };
    });
  }

  async approveConceptAndPrepareBrief(params: {
    userId: string;
    sessionId: string;
    conceptArtifactId: string;
    expectedRevision: number;
    comment?: string;
    customBriefOverride?: UniverseCreationBriefArtifact | null;
    inReplyToMessageId?: string | null;
  }): Promise<{
    session: CreationSessionEntity;
    conceptArtifact: CreationArtifactEntity;
    briefArtifact: CreationArtifactEntity;
    brief: UniverseCreationBriefArtifact;
    message: CreationMessageEntity;
  }> {
    const {
      userId,
      sessionId,
      conceptArtifactId,
      expectedRevision,
      comment,
      customBriefOverride,
      inReplyToMessageId,
    } = params;

    return this.uow.runInTransaction(async (repos) => {
      const session = await this.requireOwnedSession(repos, userId, sessionId);
      const conceptArtifact = await repos.creationArtifacts.findById(conceptArtifactId);
      if (!conceptArtifact || conceptArtifact.sessionId !== session.id) {
        throw new NotFoundError("Creation concept artifact not found.");
      }

      const resolution = validateApprovalGate({
        session,
        artifact: conceptArtifact,
        userId,
        expectedRevision,
        intent: "approve",
      });
      if (resolution.approvalKind !== "concept") {
        throw new ConflictError("Expected a story concept approval transition.");
      }
      assertValidStageTransition(session.stage, resolution.nextStage);

      const concept = storyConceptArtifactSchema.parse(conceptArtifact.content);
      const approvedConcept = await repos.creationArtifacts.updateStatus(
        conceptArtifact.id,
        "approved",
        comment?.trim() || "Story Concept approved by user",
      );

      const existingDecisions = repos.creationDecisions
        ? await repos.creationDecisions.listBySession(session.id)
        : [];

      const approvedConceptDecisions = buildDecisionUpdatesFromConcept({
        concept,
        origin: "user",
        status: "user_approved",
        artifactRevision: conceptArtifact.revision,
        rationale: comment?.trim() || "Approved with Story Concept",
      });
      if (repos.creationDecisions && approvedConceptDecisions.length > 0) {
        const reconciledApproved = reconcileCreativeDecisions({
          existingDecisions,
          incomingUpdates: approvedConceptDecisions,
          ...(inReplyToMessageId ? { sourceMessageId: inReplyToMessageId } : {}),
          supersedeProtectedOnUserDirectedRevision: true,
        });
        for (const supId of reconciledApproved.supersededDecisionIds) {
          await repos.creationDecisions.supersedeDecision?.(session.id, supId, null);
        }
        if (reconciledApproved.updatesToApply.length > 0) {
          await repos.creationDecisions.upsertMany(session.id, reconciledApproved.updatesToApply);
        }
      }

      const allDecisions = repos.creationDecisions
        ? await repos.creationDecisions.listBySession(session.id)
        : existingDecisions;

      const updatedBrief = mergeCreativeBrief(session.briefSummary, {
        workingTitle: concept.title,
        titleHint: concept.title,
        premise: concept.premise,
        genre: concept.genre,
        subgenres: concept.subgenres,
        tone: concept.tone,
        narrativeHook: concept.logline,
        settingSummary: concept.settingHook,
        protagonistConcept: concept.protagonistHook,
        targetAudience: concept.targetAudience,
        contentBoundaries: concept.contentBoundaries,
        centralConflict: concept.centralConflict,
        ...(concept.centralMystery ? { centralMystery: concept.centralMystery } : {}),
        ...(concept.stakes ? { stakes: concept.stakes } : {}),
        themes: concept.themes,
        requestedFormat: concept.targetFormat,
        requestedDurationMinutes: concept.targetDurationMinutes,
        targetEpisodeCount: concept.targetEpisodeCount,
      });

      const generatedBrief = customBriefOverride
        ? universeCreationBriefArtifactSchema.parse({
            ...customBriefOverride,
            sourceConceptArtifactId: conceptArtifact.id,
            sourceConceptRevision: conceptArtifact.revision,
            confirmationPrompt: "Are you ready for me to build this universe?",
          })
        : generateUniverseCreationBrief({
            conceptArtifactId: conceptArtifact.id,
            conceptRevision: conceptArtifact.revision,
            concept,
            brief: updatedBrief,
            decisions: allDecisions,
          });

      const briefArtifact = await repos.creationArtifacts.createRevision({
        sessionId: session.id,
        artifactType: "universe_creation_brief",
        status: "in_review",
        source: "ai",
        title: `${generatedBrief.workingUniverseTitle} — Universe Creation Brief`,
        content: generatedBrief,
        changeSummary: `Prepared from approved Story Concept rev ${conceptArtifact.revision}`,
      });
      await repos.creationArtifacts.markPreviousSuperseded(
        session.id,
        "universe_creation_brief",
        briefArtifact.id,
      );

      const conceptDecisionsForBrief = repos.creationDecisions
        ? await repos.creationDecisions.listBySession(session.id)
        : existingDecisions;
      const approvalConsistency = validateConceptConsistency({
        concept,
        conceptRevision: conceptArtifact.revision,
        decisions: conceptDecisionsForBrief,
        creatorPreferences: session.creativeState?.creatorPreferences ?? [],
        briefSummary: session.briefSummary,
      });

      const currentCreativeState = session.creativeState ?? sessionCreativeStateSchema.parse({});
      const expiredSets = (currentCreativeState.alternativeSets ?? []).map((set) =>
        set.status === "presented"
          ? { ...set, status: "expired" as const, updatedAt: new Date().toISOString() }
          : set,
      );

      const nextCreativeState = sessionCreativeStateSchema.parse({
        ...currentCreativeState,
        approvedConceptRevision: conceptArtifact.revision,
        activeUniverseBriefRevision: briefArtifact.revision,
        lastConsistencyResult: approvalConsistency,
        alternativeSets: expiredSets,
        activeAlternativeSetId: null,
      });

      const updatedSession = await repos.creationSessions.update(
        session.id,
        {
          title: concept.title,
          stage: "universe_creation_confirmation",
          activeArtifactId: briefArtifact.id,
          briefSummary: updatedBrief,
          creativeState: nextCreativeState,
        },
        session.version,
      );

      const briefMessageText = [
        `Story Concept **${concept.title}** (rev ${conceptArtifact.revision}) is approved! Nothing has been generated in the Universe workflow yet.`,
        "",
        "Here's what I'm going to build:",
        generatedBrief.narrativeFoundation,
        "",
        "I'll establish:",
        ...generatedBrief.willEstablish.map((item) => `- ${item}`),
        "",
        generatedBrief.nextStepsSummary,
        "",
        generatedBrief.confirmationPrompt,
      ].join("\n");

      const { message } = await repos.creationMessages.create({
        sessionId: session.id,
        role: "assistant",
        messageType: "review_prompt",
        content: briefMessageText,
        structuredPayload: {
          stage: "universe_creation_confirmation",
          artifactId: briefArtifact.id,
          artifactType: "universe_creation_brief",
          conceptArtifactId: conceptArtifact.id,
          conceptRevision: conceptArtifact.revision,
          briefRevision: briefArtifact.revision,
          awaitingExplicitUniverseAuthorization: true,
          ...(inReplyToMessageId ? { inReplyToMessageId } : {}),
        },
      });

      await repos.creationAnalytics.record({
        sessionId: session.id,
        userId,
        eventName: "concept_approved",
        stage: "concept_review",
        artifactType: "story_concept",
        metadata: { revision: conceptArtifact.revision },
      });
      await repos.creationAnalytics.record({
        sessionId: session.id,
        userId,
        eventName: "universe_brief_generated",
        stage: "universe_creation_confirmation",
        artifactType: "universe_creation_brief",
        metadata: {
          conceptRevision: conceptArtifact.revision,
          briefRevision: briefArtifact.revision,
        },
      });

      return {
        session: updatedSession,
        conceptArtifact: approvedConcept,
        briefArtifact,
        brief: generatedBrief,
        message,
      };
    });
  }

  async authorizeUniverseCreation(params: {
    userId: string;
    sessionId: string;
    expectedConceptRevision: number;
    expectedBriefRevision: number;
    explicitAuthorization: boolean;
    authorizationMethod: "button" | "natural_language";
    authorizationText?: string;
    idempotencyKey?: string;
    preparedUniverseInput?: UniverseCreationInput | null;
    inReplyToMessageId?: string | null;
  }): Promise<{
    session: CreationSessionEntity;
    authorization: UniverseCreationAuthorizationEntity | null;
    universeId: string;
    run: GenerationRunEntity;
    deduplicated: boolean;
    shouldEnqueue: boolean;
  }> {
    const {
      userId,
      sessionId,
      expectedConceptRevision,
      expectedBriefRevision,
      explicitAuthorization,
      authorizationMethod,
      authorizationText,
      idempotencyKey,
      preparedUniverseInput,
      inReplyToMessageId,
    } = params;

    const execute = async () =>
      this.uow.runInTransaction(async (repos) => {
        const session = await this.requireOwnedSession(repos, userId, sessionId);
        const [conceptArtifact, briefArtifact, existingAuthByRevs, existingAuthByKey, latestAuth] =
          await Promise.all([
            repos.creationArtifacts.findLatestByType(session.id, "story_concept"),
            repos.creationArtifacts.findLatestByType(session.id, "universe_creation_brief"),
            repos.universeAuthorizations
              ? repos.universeAuthorizations.findBySessionAndRevisions(
                  session.id,
                  expectedConceptRevision,
                  expectedBriefRevision,
                )
              : Promise.resolve(null),
            idempotencyKey && repos.universeAuthorizations
              ? repos.universeAuthorizations.findByIdempotencyKey(idempotencyKey)
              : Promise.resolve(null),
            repos.universeAuthorizations
              ? repos.universeAuthorizations.findLatestBySession(session.id)
              : Promise.resolve(null),
          ]);

        const existingAuthorization = existingAuthByKey ?? existingAuthByRevs ?? latestAuth;

        const validation = validateUniverseCreationAuthorization({
          session,
          userId,
          conceptArtifact,
          briefArtifact,
          expectedConceptRevision,
          expectedBriefRevision,
          explicitAuthorization,
          authorizationMethod,
          ...(authorizationText !== undefined ? { authorizationText } : {}),
          existingAuthorization,
        });

        if (validation.kind === "idempotent_replay") {
          const existingRunId =
            validation.existingAuthorization.generationRunId ?? session.activeGenerationRunId;
          const existingRun = existingRunId
            ? await repos.generationRuns.findById(existingRunId)
            : null;
          if (!existingRun || !existingRun.universeId) {
            throw new ConflictError("Existing universe authorization is missing its generation run.");
          }
          return {
            session,
            authorization: validation.existingAuthorization,
            universeId: existingRun.universeId,
            run: existingRun,
            deduplicated: true,
            shouldEnqueue:
              existingRun.status === "queued" && !validation.existingAuthorization.jobId,
          };
        }

        const validatedConceptArtifact = validation.conceptArtifact;
        const validatedBriefArtifact = validation.briefArtifact;
        const universeBrief = validation.brief;
        const concept = storyConceptArtifactSchema.parse(validatedConceptArtifact.content);

        const runIdempotencyKey = `creation:${session.id}:universe:c${validatedConceptArtifact.revision}:b${validatedBriefArtifact.revision}`;
        const existingRun = await repos.generationRuns.findByIdempotencyKey(runIdempotencyKey);
        if (existingRun) {
          return {
            session,
            authorization: existingAuthorization,
            universeId: existingRun.universeId,
            run: existingRun,
            deduplicated: true,
            shouldEnqueue: existingRun.status === "queued",
          };
        }

        assertValidStageTransition(session.stage, "universe_building");

        const universeInput = preparedUniverseInput
          ? universeCreationInputSchema.parse({
              ...preparedUniverseInput,
              name: universeBrief.workingUniverseTitle,
              genre: universeBrief.genre || preparedUniverseInput.genre,
              tone: universeBrief.tone || preparedUniverseInput.tone,
              targetAudience: concept.targetAudience ?? preparedUniverseInput.targetAudience ?? null,
              contentBoundaries: concept.contentBoundaries,
              idempotencyKey: runIdempotencyKey,
            })
          : compileUniverseCreationInput({
              concept,
              brief: session.briefSummary,
              universeBrief,
              idempotencyKey: runIdempotencyKey,
            });

        const slugBase = buildUniverseSlugBase(universeBrief.workingUniverseTitle);
        const slug = `${slugBase}-${randomUUID().slice(0, 6)}`;
        const universe = await repos.universes.create({
          ownerId: userId,
          name: universeBrief.workingUniverseTitle,
          slug,
          description: concept.logline,
          premise: concept.premise,
          genre: universeBrief.genre,
          subgenres: concept.subgenres,
          tone: universeBrief.tone,
          targetAudience: concept.targetAudience ?? "",
          contentBoundaries: concept.contentBoundaries,
          worldOverview: universeBrief.settingDirection,
          geographySummary: universeBrief.settingDirection,
          historyAndTimeline: { summary: "Pending generation", eras: [] },
          societyAndCulture: "Pending generation",
          factions: [],
          powerOrTechSystems: { overview: "Pending generation", limitations: [], costs: [] },
          centralConflicts: [concept.centralConflict],
          centralMysteries: concept.centralMystery ? [concept.centralMystery] : [],
          status: "draft",
          currentVersion: 1,
          isSample: false,
        });

        const run = await repos.generationRuns.create({
          userId,
          universeId: universe.id,
          storyArcId: null,
          episodeId: null,
          workflowType: "universe",
          status: "queued",
          idempotencyKey: runIdempotencyKey,
          currentNode: null,
          input: universeInput,
          result: null,
          error: null,
          threadId: `run-${randomUUID()}`,
          checkpointRef: null,
          promptVersion: "universe.v1",
          modelMetadata: {},
          usage: null,
          startedAt: null,
          completedAt: null,
        });

        const deterministicJobId = buildGenerationJobId(run.id, "start");
        const authIdempotencyKey =
          idempotencyKey?.trim() ||
          `auth:${session.id}:c${validatedConceptArtifact.revision}:b${validatedBriefArtifact.revision}`;

        const updatedSession = await repos.creationSessions.update(
          session.id,
          {
            title: universeBrief.workingUniverseTitle,
            universeId: universe.id,
            stage: "universe_building",
            activeGenerationRunId: run.id,
            briefSummary: mergeCreativeBrief(session.briefSummary, {
              workingTitle: universeBrief.workingUniverseTitle,
              titleHint: universeBrief.workingUniverseTitle,
              premise: concept.premise,
              genre: universeBrief.genre,
              tone: universeBrief.tone,
              targetAudience: concept.targetAudience,
              contentBoundaries: concept.contentBoundaries,
              centralConflict: concept.centralConflict,
              requestedFormat: concept.targetFormat,
              requestedDurationMinutes: concept.targetDurationMinutes,
              targetEpisodeCount: concept.targetEpisodeCount,
            }),
          },
          session.version,
        );

        let authorizationRecord: UniverseCreationAuthorizationEntity | null = null;
        if (repos.universeAuthorizations) {
          const authResult = await repos.universeAuthorizations.create({
            sessionId: session.id,
            userId,
            conceptArtifactId: validatedConceptArtifact.id,
            conceptRevision: validatedConceptArtifact.revision,
            briefArtifactId: validatedBriefArtifact.id,
            briefRevision: validatedBriefArtifact.revision,
            authorizationMethod,
            authorizationText: authorizationText ?? null,
            idempotencyKey: authIdempotencyKey,
            universeId: universe.id,
            generationRunId: run.id,
            jobId: deterministicJobId,
          });
          authorizationRecord = authResult.authorization;
        }

        await repos.creationArtifacts.updateStatus(
          validatedBriefArtifact.id,
          "approved",
          "Authorized for universe creation",
        );

        await repos.outbox.create({
          eventType: "GENERATION_DISPATCH_REQUESTED",
          aggregateType: "universe",
          aggregateId: universe.id,
          payload: {
            runId: run.id,
            userId,
            workflowType: "universe",
            idempotencyKey: run.idempotencyKey,
            jobId: deterministicJobId,
          },
        });

        await repos.creationMessages.create({
          sessionId: session.id,
          role: "assistant",
          messageType: "status",
          content: `Universe creation authorized for **${universeBrief.workingUniverseTitle}**. Now building your Universe Bible, rules, locations, cast, and relationships...`,
          structuredPayload: {
            generationRunId: run.id,
            universeId: universe.id,
            jobId: deterministicJobId,
            ...(inReplyToMessageId ? { inReplyToMessageId } : {}),
          },
        });

        await repos.creationAnalytics.record({
          sessionId: session.id,
          userId,
          eventName: "universe_creation_authorized",
          stage: "universe_creation_confirmation",
          artifactType: "universe_creation_brief",
          metadata: {
            conceptRevision: validatedConceptArtifact.revision,
            briefRevision: validatedBriefArtifact.revision,
            authorizationMethod,
            generationRunId: run.id,
          },
        });
        await repos.creationAnalytics.record({
          sessionId: session.id,
          userId,
          eventName: "universe_workflow_started",
          stage: "universe_building",
          metadata: { generationRunId: run.id, universeId: universe.id },
        });

        return {
          session: updatedSession,
          authorization: authorizationRecord,
          universeId: universe.id,
          run,
          deduplicated: false,
          shouldEnqueue: true,
        };
      });

    try {
      return await execute();
    } catch (error) {
      if (error instanceof ConflictError && error.code === "STALE_VERSION") {
        // Check if a concurrent duplicate authorization request just succeeded for the exact revisions.
        const replay = await this.uow.runInTransaction(async (repos) => {
          const freshSession = await this.requireOwnedSession(repos, userId, sessionId);
          const existingAuth = repos.universeAuthorizations
            ? await repos.universeAuthorizations.findBySessionAndRevisions(
                sessionId,
                expectedConceptRevision,
                expectedBriefRevision,
              )
            : null;
          if (!existingAuth?.generationRunId) return null;
          const existingRun = await repos.generationRuns.findById(existingAuth.generationRunId);
          if (!existingRun) return null;
          return {
            session: freshSession,
            authorization: existingAuth,
            universeId: existingRun.universeId,
            run: existingRun,
            deduplicated: true,
            shouldEnqueue: false,
          };
        });
        if (replay) return replay;
      }
      throw error;
    }
  }

  async recordUniverseDispatchJobId(authorizationId: string, jobId: string): Promise<void> {
    await this.uow.runInTransaction(async (repos) => {
      if (!repos.universeAuthorizations) return;
      await repos.universeAuthorizations.updateDispatchRefs(authorizationId, { jobId });
    });
  }

  async prepareApprovalTransition(
    userId: string,
    sessionId: string,
    artifactId: string,
    rawInput: ApproveCreationArtifactRequest,
  ) {
    const parsed = approveCreationArtifactRequestSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError("Invalid approval request.", {
        issues: parsed.error.issues,
      });
    }
    const input = parsed.data;

    return this.uow.runInTransaction(async (repos) => {
      const session = await this.requireOwnedSession(repos, userId, sessionId);
      const artifact = await repos.creationArtifacts.findById(artifactId);
      if (!artifact || artifact.sessionId !== session.id) {
        throw new NotFoundError("Creation artifact not found.");
      }

      const resolution = validateApprovalGate({
        session,
        artifact,
        userId,
        expectedRevision: input.expectedRevision,
        intent: "approve",
      });

      assertValidStageTransition(session.stage, resolution.nextStage);

      const allLatest = await repos.creationArtifacts.listLatestBySession(session.id);
      return {
        session,
        artifact,
        resolution,
        latestArtifacts: allLatest,
        input,
      };
    });
  }

  async pauseSession(
    userId: string,
    sessionId: string,
  ): Promise<{ session: CreationSessionEntity; systemMessage: CreationMessageEntity }> {
    return this.uow.runInTransaction(async (repos) => {
      const session = await this.requireOwnedSession(repos, userId, sessionId);
      if (session.status === "archived") {
        throw new ConflictError("Cannot pause an archived session.");
      }
      const updated =
        session.status === "paused"
          ? session
          : await repos.creationSessions.update(session.id, { status: "paused" }, session.version);
      const { message } = await repos.creationMessages.create({
        sessionId: session.id,
        role: "system",
        messageType: "status",
        content: `Session paused at stage '${session.stage}'. Your latest brief and revisions are saved — click Resume whenever you are ready to continue.`,
      });
      await repos.creationAnalytics.record({
        sessionId: session.id,
        userId,
        eventName: "session_paused",
        stage: session.stage,
      });
      return { session: updated, systemMessage: message };
    });
  }

  async resumeSession(
    userId: string,
    sessionId: string,
  ): Promise<{ session: CreationSessionEntity; systemMessage: CreationMessageEntity }> {
    return this.uow.runInTransaction(async (repos) => {
      const session = await this.requireOwnedSession(repos, userId, sessionId);
      if (session.status === "archived") {
        throw new ConflictError("Cannot resume an archived session.");
      }
      const nextStatus = session.stage === "completed" ? "completed" : "active";
      const updated =
        session.status === nextStatus
          ? session
          : await repos.creationSessions.update(
              session.id,
              { status: nextStatus },
              session.version,
            );
      const { message } = await repos.creationMessages.create({
        sessionId: session.id,
        role: "system",
        messageType: "status",
        content: `Resumed session at '${session.stage}'. ${inferCreationStageStatusMessage({
          stage: session.stage,
          mode: session.mode,
        })}`,
      });
      await repos.creationAnalytics.record({
        sessionId: session.id,
        userId,
        eventName: "session_resumed",
        stage: session.stage,
      });
      return { session: updated, systemMessage: message };
    });
  }

  async recordAnalyticsEvent(input: {
    sessionId: string;
    userId: string;
    eventName: CreationAnalyticsEventName;
    stage: CreationStage;
    artifactType?: CreationArtifactType | null;
    metadata?: Record<string, unknown> | null;
  }): Promise<void> {
    await this.uow.runInTransaction(async (repos) => {
      await repos.creationAnalytics.record(input);
    });
  }

  private async requireOwnedSession(
    repos: RepositoryRegistry,
    userId: string,
    sessionId: string,
  ): Promise<CreationSessionEntity> {
    const session = await repos.creationSessions.findById(sessionId);
    if (!session) {
      throw new NotFoundError("Creation session was not found.");
    }
    if (session.userId !== userId) {
      throw new ForbiddenError("You do not have permission to access this creation session.");
    }
    return session;
  }

  private async syncDraftUniverseFromArtifacts(
    repos: RepositoryRegistry,
    params: {
      userId: string;
      session: CreationSessionEntity;
      worldFoundation: ReturnType<typeof worldFoundationArtifactSchema.parse>;
      characterCollection: ReturnType<typeof characterCollectionArtifactSchema.parse> | null;
      relationshipOverview: ReturnType<typeof relationshipOverviewArtifactSchema.parse> | null;
      changeSummary: string;
    },
  ): Promise<void> {
    const {
      userId,
      session,
      worldFoundation,
      characterCollection,
      relationshipOverview,
      changeSummary,
    } = params;

    const mergedBibleCandidate: UniverseBible = universeBibleSchema.parse({
      schemaVersion: 1,
      name: worldFoundation.name,
      description: worldFoundation.description,
      premise: worldFoundation.premise,
      genre: worldFoundation.genre,
      subgenres: worldFoundation.subgenres,
      tone: worldFoundation.tone,
      emotionalPalette: worldFoundation.emotionalPalette,
      targetAudience: worldFoundation.targetAudience,
      contentBoundaries: worldFoundation.contentBoundaries,
      worldOverview: worldFoundation.worldOverview,
      geographySummary: worldFoundation.geographySummary,
      historyAndTimeline: worldFoundation.historyAndTimeline,
      societyAndCulture: worldFoundation.societyAndCulture,
      factions: worldFoundation.factions,
      powerOrTechSystems: worldFoundation.powerOrTechSystems,
      centralConflicts: worldFoundation.centralConflicts,
      centralMysteries: worldFoundation.centralMysteries,
      worldRules: worldFoundation.worldRules,
      locations: worldFoundation.locations,
      characters: characterCollection?.characters ?? [
        {
          id: "char_placeholder",
          name: "Lead Character",
          role: "Protagonist",
          profile: {
            personalityTraits: ["Determined"],
          },
          voiceProfile: {
            voiceDescription: "Warm, clear narrative delivery",
          },
        },
      ],
      relationships: relationshipOverview?.relationships ?? [],
    });

    if (session.activeGenerationRunId) {
      const run = await repos.generationRuns.findById(session.activeGenerationRunId);
      if (run && run.workflowType === "universe") {
        await repos.generationRuns.update(run.id, {
          result: {
            ...(run.result ?? {}),
            draftBible: mergedBibleCandidate,
          },
        });
      }
    }

    if (session.universeId) {
      const universe = await repos.universes.findById(session.universeId);
      if (universe && universe.ownerId === userId) {
        const nextVersion = universe.currentVersion + 1;
        await repos.universes.updateWithVersion(universe.id, universe.currentVersion, {
          name: worldFoundation.name,
          description: worldFoundation.description,
          premise: worldFoundation.premise,
          genre: worldFoundation.genre,
          subgenres: worldFoundation.subgenres,
          tone: worldFoundation.tone,
          targetAudience: worldFoundation.targetAudience ?? "",
          contentBoundaries: worldFoundation.contentBoundaries,
          worldOverview: worldFoundation.worldOverview,
          geographySummary: worldFoundation.geographySummary,
          historyAndTimeline: worldFoundation.historyAndTimeline,
          societyAndCulture: worldFoundation.societyAndCulture,
          factions: worldFoundation.factions,
          powerOrTechSystems: worldFoundation.powerOrTechSystems,
          centralConflicts: worldFoundation.centralConflicts,
          centralMysteries: worldFoundation.centralMysteries,
          currentVersion: nextVersion,
        });
        await repos.universes.createVersion({
          universeId: universe.id,
          version: nextVersion,
          snapshot: mergedBibleCandidate,
          createdBy: userId,
          changeSummary,
        });
      }
    }
  }

  private async syncDraftArcFromArtifacts(
    repos: RepositoryRegistry,
    params: {
      session: CreationSessionEntity;
      editedArtifact: CreationArtifactEntity;
      changeSummary: string;
    },
  ): Promise<void> {
    const { session, editedArtifact, changeSummary } = params;
    const latestArcArtifact =
      editedArtifact.artifactType === "story_arc"
        ? editedArtifact
        : await repos.creationArtifacts.findLatestByType(session.id, "story_arc");
    const latestRoadmapArtifact =
      editedArtifact.artifactType === "episode_roadmap"
        ? editedArtifact
        : await repos.creationArtifacts.findLatestByType(session.id, "episode_roadmap");

    if (!latestArcArtifact || !latestRoadmapArtifact) {
      return;
    }

    const arcData = storyArcArtifactSchema.parse(latestArcArtifact.content);
    const roadmapData = episodeRoadmapArtifactSchema.parse(latestRoadmapArtifact.content);

    const combinedPlan = {
      schemaVersion: 1 as const,
      name: arcData.name,
      synopsis: arcData.synopsis,
      centralConflict: arcData.centralConflict,
      theme: arcData.theme,
      tone: arcData.tone,
      stakes: arcData.stakes,
      mainDramaticQuestion: arcData.mainDramaticQuestion,
      primaryAntagonists: arcData.primaryAntagonists,
      secondaryAntagonists: arcData.secondaryAntagonists,
      beginningState: arcData.beginningState,
      middleState: arcData.middleState,
      endState: arcData.endState,
      phases: arcData.phases,
      characterJourneys: arcData.characterJourneys,
      milestones: arcData.milestones,
      majorRevelations: arcData.majorRevelations,
      unresolvedPlotThreads: arcData.unresolvedPlotThreads,
      roadmap: roadmapData.items,
      ...(arcData.narrativeStructure ? { narrativeStructure: arcData.narrativeStructure } : {}),
    };

    if (session.activeGenerationRunId) {
      const run = await repos.generationRuns.findById(session.activeGenerationRunId);
      if (run && run.workflowType === "arc") {
        await repos.generationRuns.update(run.id, {
          result: {
            ...(run.result ?? {}),
            draftPlan: combinedPlan,
          },
        });
      }
    }

    if (session.storyArcId) {
      const storyArc = await repos.storyArcs.findById(session.storyArcId);
      if (storyArc) {
        const nextVersion = storyArc.currentVersion + 1;
        await repos.storyArcs.updateWithVersion(storyArc.id, storyArc.currentVersion, {
          name: arcData.name,
          synopsis: arcData.synopsis,
          plan: combinedPlan,
          ...(arcData.autoGenerationConfig
            ? { autoGenerationConfig: arcData.autoGenerationConfig }
            : {}),
          currentVersion: nextVersion,
        });
        await repos.storyArcs.replacePhases(
          storyArc.id,
          arcData.phases.map((p) => ({
            name: p.name,
            sequence: p.sequence,
            description: p.description,
            objectives: p.objectives,
          })),
        );
        await this.syncStoryArcRoadmapInPlace(repos, storyArc.universeId, storyArc.id, roadmapData.items);
        await repos.storyArcs.createVersion({
          storyArcId: storyArc.id,
          version: nextVersion,
          snapshot: combinedPlan,
          changeSummary,
        });
      }
    }
  }

  private async syncStoryArcRoadmapInPlace(
    repos: RepositoryRegistry,
    universeId: string,
    storyArcId: string,
    desiredItems: Array<EpisodeRoadmapArtifact["items"][number]>,
  ): Promise<void> {
    const existingItems = await repos.storyArcs.listRoadmapItems(storyArcId);
    if (existingItems.length === 0) {
      await repos.storyArcs.replaceRoadmapItems(
        storyArcId,
        desiredItems.map((item) => ({
          sequence: item.sequence,
          title: item.title,
          premise: item.premise,
          objective: item.objective,
          requiredSetup: item.requiredSetup,
          expectedPayoff: item.expectedPayoff,
          dependencies: item.dependencies,
          focusCharacterIds: item.focusCharacterIds,
          plotThreadIds: item.plotThreadIds,
          expectedCharacterDevelopment: item.expectedCharacterDevelopment,
          endingType: item.endingType,
          estimatedDurationMinutes: item.estimatedDurationMinutes,
          status: item.status,
        })),
      );
      return;
    }

    const episodesPage = await repos.episodes.listByUniverse(universeId, {
      limit: 100,
      storyArcId,
    });
    const protectedRoadmapIds = new Set<string>();
    for (const ep of episodesPage.items) {
      if (ep.roadmapItemId && isProtectedEpisodeStatus(ep.status)) {
        protectedRoadmapIds.add(ep.roadmapItemId);
      }
    }

    for (const existing of existingItems) {
      await repos.storyArcs.updateRoadmapItem(existing.id, {
        sequence: existing.sequence + 10000,
      });
    }

    const unmatched = new Set(existingItems.map((item) => item.id));
    const existingById = new Map(existingItems.map((item) => [item.id, item]));
    const existingBySeq = new Map(existingItems.map((item) => [item.sequence, item]));

    for (const item of desiredItems) {
      let targetRow = existingById.get(item.id);
      if (!targetRow || !unmatched.has(targetRow.id)) {
        const bySeq = existingBySeq.get(item.sequence);
        if (bySeq && unmatched.has(bySeq.id)) {
          targetRow = bySeq;
        } else {
          const firstAvailableId = unmatched.values().next().value;
          if (firstAvailableId && !protectedRoadmapIds.has(firstAvailableId)) {
            targetRow = existingById.get(firstAvailableId);
          } else {
            targetRow = undefined;
          }
        }
      }

      if (targetRow) {
        unmatched.delete(targetRow.id);
        await repos.storyArcs.updateRoadmapItem(targetRow.id, {
          sequence: item.sequence,
          title: item.title,
          premise: item.premise,
          objective: item.objective,
          requiredSetup: item.requiredSetup,
          expectedPayoff: item.expectedPayoff,
          dependencies: item.dependencies,
          focusCharacterIds: item.focusCharacterIds,
          plotThreadIds: item.plotThreadIds,
          expectedCharacterDevelopment: item.expectedCharacterDevelopment,
          endingType: item.endingType,
          estimatedDurationMinutes: item.estimatedDurationMinutes,
          status: item.status,
        });
      } else {
        await repos.storyArcs.createRoadmapItem({
          storyArcId,
          sequence: item.sequence,
          title: item.title,
          premise: item.premise,
          objective: item.objective,
          requiredSetup: item.requiredSetup,
          expectedPayoff: item.expectedPayoff,
          dependencies: item.dependencies,
          focusCharacterIds: item.focusCharacterIds,
          plotThreadIds: item.plotThreadIds,
          expectedCharacterDevelopment: item.expectedCharacterDevelopment,
          endingType: item.endingType,
          estimatedDurationMinutes: item.estimatedDurationMinutes,
          status: item.status,
        });
      }
    }

    let overflowSeq = desiredItems.length + 1;
    for (const leftoverId of unmatched) {
      if (protectedRoadmapIds.has(leftoverId)) {
        await repos.storyArcs.updateRoadmapItem(leftoverId, {
          sequence: overflowSeq,
        });
        overflowSeq += 1;
        continue;
      }
      if (repos.storyArcs.deleteRoadmapItem) {
        await repos.storyArcs.deleteRoadmapItem(leftoverId);
      } else {
        await repos.storyArcs.updateRoadmapItem(leftoverId, {
          sequence: overflowSeq,
        });
        overflowSeq += 1;
      }
    }
  }

  private async syncDraftEpisodeContentBeforeArtifact(
    repos: RepositoryRegistry,
    params: {
      userId: string;
      session: CreationSessionEntity;
      candidateContent: Record<string, unknown>;
      changeSummary: string;
    },
  ): Promise<Record<string, unknown>> {
    const { userId, session, candidateContent, changeSummary } = params;
    const episode = session.episodeId ? await repos.episodes.findById(session.episodeId) : null;
    if (!episode) {
      return candidateContent;
    }
    if (
      episode.status !== "draft" &&
      episode.status !== "review" &&
      episode.status !== "rejected"
    ) {
      throw new ConflictError(`Cannot edit episode draft while episode is '${episode.status}'.`);
    }

    const parsedDraft = episodeDraftArtifactSchema.parse(candidateContent);
    const latestVersion = await repos.episodes.findVersionByNumber(
      episode.id,
      episode.currentDraftVersion,
    );

    const characters = await repos.characters.listAllByUniverse(episode.universeId);
    const characterNames = new Map(characters.map((c) => [c.id, c.name]));

    let nextStructured = parsedDraft.structuredContent ?? latestVersion?.structuredContent;
    let nextRendered = parsedDraft.renderedContent ?? latestVersion?.renderedContent ?? "";
    let narrationWordCount = latestVersion?.narrationWordCount ?? 0;
    let totalWordCount = latestVersion?.wordCount ?? 0;
    let renderedEpisode = parsedDraft.renderedEpisode ?? null;

    if (nextStructured) {
      nextStructured = {
        ...nextStructured,
        episodeTitle: parsedDraft.title,
        synopsis: parsedDraft.synopsis,
        format: parsedDraft.format,
        outputFormat: parsedDraft.format,
      };
      if (parsedDraft.structuredContent || !nextRendered) {
        const rendered = renderStructuredEpisode(nextStructured, {
          targetFormat: parsedDraft.format,
          characterNames,
          wordsPerMinute: episode.narrationWordsPerMinute,
        });
        nextRendered = rendered.text;
        narrationWordCount = rendered.narrationWordCount;
        totalWordCount = rendered.totalWordCount;
        renderedEpisode = rendered;
      } else {
        totalWordCount = countWords(nextRendered);
        narrationWordCount = countFormatWordCount(nextStructured, parsedDraft.format);
        renderedEpisode = {
          format: parsedDraft.format,
          outputFormat: parsedDraft.format,
          text: nextRendered,
          narrationWordCount,
          totalWordCount,
          estimatedDurationMinutes: Math.max(
            1,
            Math.round((narrationWordCount / episode.narrationWordsPerMinute) * 10) / 10,
          ),
        };
      }
    } else if (nextRendered) {
      totalWordCount = countWords(nextRendered);
    }

    if (!nextStructured) {
      return candidateContent;
    }

    const nextDraftVersion = episode.currentDraftVersion + 1;
    const updatedEpisode = await repos.episodes.updateDraftWithConcurrency(
      episode.id,
      episode.currentDraftVersion,
      {
        title: parsedDraft.title,
        synopsis: parsedDraft.synopsis,
        format: parsedDraft.format,
        durationMinutes: parsedDraft.durationMinutes,
        currentDraftVersion: nextDraftVersion,
      },
    );
    if (!updatedEpisode) {
      throw new ConflictError(
        `Episode draft version ${episode.currentDraftVersion} was updated concurrently.`,
        "STALE_VERSION",
      );
    }

    await repos.episodes.createVersion({
      episodeId: episode.id,
      version: nextDraftVersion,
      structuredContent: nextStructured,
      renderedContent: nextRendered,
      wordCount: totalWordCount,
      narrationWordCount,
      generationRunId: latestVersion?.generationRunId ?? session.activeGenerationRunId,
      qualityEvaluation: latestVersion?.qualityEvaluation ?? null,
      continuityReport: latestVersion?.continuityReport ?? null,
      isPublished: false,
      createdBy: userId,
      changeSummary,
    });

    return validateArtifactContent("episode_draft", {
      ...parsedDraft,
      draftVersion: nextDraftVersion,
      structuredContent: nextStructured,
      renderedContent: nextRendered,
      renderedEpisode,
    });
  }

  async approveChangePlan(
    userId: string,
    sessionId: string,
    planId: string,
    rawInput?: DecideChangePlanRequest,
  ): Promise<StoryChangePlan> {
    const input = decideChangePlanRequestSchema.parse(rawInput ?? {});
    return this.uow.runInTransaction(async (repos) => {
      const session = await this.requireOwnedSession(repos, userId, sessionId);
      if (!repos.storyChangePlans) {
        throw new ValidationError("Story change plans repository is not configured.");
      }
      const plan = await repos.storyChangePlans.findById(planId);
      if (!plan || plan.sessionId !== session.id) {
        throw new NotFoundError(`StoryChangePlan '${planId}' not found.`);
      }
      if (plan.status !== "proposed") {
        throw new ConflictError(
          `Change plan '${plan.title}' is '${plan.status}' and cannot be approved.`,
        );
      }

      let approvedMessageId: string | null = null;
      if (input.feedback) {
        const msgResult = await repos.creationMessages.create({
          sessionId: session.id,
          role: "user",
          messageType: "text",
          content: input.feedback,
          clientMessageId: input.clientMessageId ?? null,
        });
        approvedMessageId = msgResult.message.id;
      }

      const updated = await repos.storyChangePlans.updateStatus(plan.id, {
        status: "approved",
        approvedMessageId,
      });

      await repos.creationAnalytics.record({
        sessionId: session.id,
        userId,
        eventName: "change_plan_approved",
        stage: session.stage,
        metadata: {
          planId: plan.id,
          scope: plan.scope,
        },
      });

      return toStoryChangePlanDto(updated);
    });
  }

  async rejectChangePlan(
    userId: string,
    sessionId: string,
    planId: string,
    rawInput?: DecideChangePlanRequest,
  ): Promise<StoryChangePlan> {
    const input = decideChangePlanRequestSchema.parse(rawInput ?? {});
    return this.uow.runInTransaction(async (repos) => {
      const session = await this.requireOwnedSession(repos, userId, sessionId);
      if (!repos.storyChangePlans) {
        throw new ValidationError("Story change plans repository is not configured.");
      }
      const plan = await repos.storyChangePlans.findById(planId);
      if (!plan || plan.sessionId !== session.id) {
        throw new NotFoundError(`StoryChangePlan '${planId}' not found.`);
      }
      if (plan.status === "executed" || plan.status === "rejected") {
        return toStoryChangePlanDto(plan);
      }

      const updated = await repos.storyChangePlans.updateStatus(plan.id, {
        status: "rejected",
        executionSummary: input.feedback ?? "Rejected by creator.",
      });

      const currentState = session.creativeState ?? sessionCreativeStateSchema.parse({});
      await repos.creationSessions.update(
        session.id,
        {
          creativeState: {
            ...currentState,
            activeChangePlanId: null,
          },
        },
        session.version,
      );

      await repos.creationMessages.create({
        sessionId: session.id,
        role: "assistant",
        messageType: "text",
        content: input.feedback
          ? `Understood — I've set aside the proposed change plan ("${plan.title}") per your feedback: ${input.feedback}. Nothing in your canon was modified.`
          : `Understood — I've cancelled the proposed change plan ("${plan.title}"). Your existing story canon remains unchanged.`,
      });

      await repos.creationAnalytics.record({
        sessionId: session.id,
        userId,
        eventName: "change_plan_rejected",
        stage: session.stage,
        metadata: { planId: plan.id },
      });

      return toStoryChangePlanDto(updated);
    });
  }

  async applyStructuralArcRestructure(
    userId: string,
    sessionId: string,
    params: {
      restructuredPlan: StoryArcPlan;
      proposal: ArcRestructureProposal;
      changeSummary: string;
    },
  ): Promise<{
    storyArcArtifact: CreationArtifactDto;
    roadmapArtifact: CreationArtifactDto;
    impactReport: ArcRestructureProposal;
  }> {
    const validatedPlan = storyArcPlanSchema.parse(params.restructuredPlan);
    return this.uow.runInTransaction(async (repos) => {
      const session = await this.requireOwnedSession(repos, userId, sessionId);
      const existingArcArtifact = await repos.creationArtifacts.findLatestByType(
        session.id,
        "story_arc",
      );
      const existingRoadmapArtifact = await repos.creationArtifacts.findLatestByType(
        session.id,
        "episode_roadmap",
      );

      const existingEpisodes =
        session.universeId && session.storyArcId
          ? (
              await repos.episodes.listByUniverse(session.universeId, {
                limit: 100,
                storyArcId: session.storyArcId,
              })
            ).items
          : [];

      const impact = computeEpisodeImpactForArcChange({
        operation: params.proposal.operation,
        parameters: params.proposal.parameters,
        roadmapItems: validatedPlan.roadmap,
        existingEpisodes,
      });

      if (!impact.preservesApprovedEpisodes) {
        throw new ConflictError(
          `Structural arc change affects approved/published episodes and requires manual review first: ${impact.protectedWarnings.join(" ")}`,
        );
      }

      const arcContent = validateArtifactContent("story_arc", {
        ...(existingArcArtifact?.content ?? {}),
        storyArcId: session.storyArcId ?? undefined,
        name: validatedPlan.name,
        synopsis: validatedPlan.synopsis,
        centralConflict: validatedPlan.centralConflict,
        theme: validatedPlan.theme,
        tone: validatedPlan.tone,
        stakes: validatedPlan.stakes,
        mainDramaticQuestion: validatedPlan.mainDramaticQuestion,
        primaryAntagonists: validatedPlan.primaryAntagonists,
        secondaryAntagonists: validatedPlan.secondaryAntagonists,
        beginningState: validatedPlan.beginningState,
        middleState: validatedPlan.middleState,
        endState: validatedPlan.endState,
        phases: validatedPlan.phases,
        characterJourneys: validatedPlan.characterJourneys,
        milestones: validatedPlan.milestones,
        majorRevelations: validatedPlan.majorRevelations,
        unresolvedPlotThreads: validatedPlan.unresolvedPlotThreads,
        ...(validatedPlan.narrativeStructure
          ? { narrativeStructure: validatedPlan.narrativeStructure }
          : {}),
      });

      const roadmapContent = validateArtifactContent("episode_roadmap", {
        ...(existingRoadmapArtifact?.content ?? {}),
        storyArcId: session.storyArcId ?? undefined,
        arcName: validatedPlan.name,
        items: validatedPlan.roadmap,
      });

      const arcStatus =
        existingArcArtifact?.status === "approved" ? "in_review" : (existingArcArtifact?.status ?? "in_review");
      const newArcArtifact = await repos.creationArtifacts.createRevision({
        sessionId: session.id,
        artifactType: "story_arc",
        status: arcStatus,
        source: "mixed",
        title: `Story Arc: ${validatedPlan.name}`,
        content: arcContent,
        changeSummary: params.changeSummary,
        linkedEntityType: session.storyArcId ? "story_arc" : null,
        linkedEntityId: session.storyArcId ?? null,
      });
      await repos.creationArtifacts.markPreviousSuperseded(
        session.id,
        "story_arc",
        newArcArtifact.id,
      );

      const roadmapStatus =
        existingRoadmapArtifact?.status === "approved"
          ? "in_review"
          : (existingRoadmapArtifact?.status ?? "in_review");
      const newRoadmapArtifact = await repos.creationArtifacts.createRevision({
        sessionId: session.id,
        artifactType: "episode_roadmap",
        status: roadmapStatus,
        source: "mixed",
        title: `Episode Roadmap: ${validatedPlan.name}`,
        content: roadmapContent,
        changeSummary: params.changeSummary,
        linkedEntityType: session.storyArcId ? "story_arc" : null,
        linkedEntityId: session.storyArcId ?? null,
      });
      await repos.creationArtifacts.markPreviousSuperseded(
        session.id,
        "episode_roadmap",
        newRoadmapArtifact.id,
      );

      await this.syncDraftArcFromArtifacts(repos, {
        session,
        editedArtifact: newArcArtifact,
        changeSummary: params.changeSummary,
      });

      const refreshedArtifacts = await repos.creationArtifacts.listLatestBySession(session.id);
      const decisions = repos.creationDecisions
        ? await repos.creationDecisions.listBySession(session.id)
        : [];
      if (repos.storyDependencies) {
        const deps = extractDeterministicStoryDependencies({
          stage: session.stage,
          artifacts: refreshedArtifacts,
          decisions,
        });
        await repos.storyDependencies.upsertMany(session.id, deps);
      }

      await repos.creationAnalytics.record({
        sessionId: session.id,
        userId,
        eventName: "arc_restructured",
        stage: session.stage,
        artifactType: "story_arc",
        metadata: {
          operation: params.proposal.operation,
          beforeEpisodeCount: params.proposal.beforeEpisodeCount,
          afterEpisodeCount: validatedPlan.roadmap.length,
        },
      });

      return {
        storyArcArtifact: toCreationArtifactDto(newArcArtifact),
        roadmapArtifact: toCreationArtifactDto(newRoadmapArtifact),
        impactReport: {
          ...params.proposal,
          episodeImpacts: impact.episodeImpacts,
          preservesApprovedEpisodes: impact.preservesApprovedEpisodes,
          afterEpisodeCount: validatedPlan.roadmap.length,
        },
      };
    });
  }

  async executeApprovedChangePlanDeterministically(
    userId: string,
    sessionId: string,
    planId: string,
  ): Promise<{
    plan: StoryChangePlan;
    updatedArtifacts: CreationArtifactDto[];
  }> {
    return this.uow.runInTransaction(async (repos) => {
      const session = await this.requireOwnedSession(repos, userId, sessionId);
      if (!repos.storyChangePlans) {
        throw new ValidationError("Story change plans repository is not configured.");
      }
      const plan = await repos.storyChangePlans.findById(planId);
      if (!plan || plan.sessionId !== session.id) {
        throw new NotFoundError(`StoryChangePlan '${planId}' not found.`);
      }
      if (plan.status !== "approved" && plan.status !== "executing") {
        throw new ConflictError(`Change plan '${plan.title}' must be approved before execution.`);
      }

      await repos.storyChangePlans.updateStatus(plan.id, { status: "executing" });

      const updatedArtifacts: CreationArtifactDto[] = [];
      const sortedOps = [...plan.operations].sort((a, b) => a.executionOrder - b.executionOrder);
      const updatedOps = sortedOps.map((op) => ({ ...op }));

      for (const op of updatedOps) {
        if (op.executed) continue;
        if (op.operationType === "patch_artifact" && op.patches.length > 0) {
          const currentArtifact = await repos.creationArtifacts.findLatestByType(
            session.id,
            op.targetArtifactType,
          );
          if (!currentArtifact) continue;

          const rebasedPatches: ArtifactPatch[] = op.patches.map((p) => ({
            ...p,
            baseRevision: currentArtifact.revision,
          }));
          const patchResult = applyArtifactPatches({
            artifactType: op.targetArtifactType,
            baseRevision: currentArtifact.revision,
            currentContent: currentArtifact.content,
            patches: rebasedPatches,
          });
          let validatedContent = patchResult.content;
          if (op.targetArtifactType === "episode_draft") {
            validatedContent = await this.syncDraftEpisodeContentBeforeArtifact(repos, {
              userId,
              session,
              candidateContent: validatedContent,
              changeSummary: op.description,
            });
          }

          const newArtifact = await repos.creationArtifacts.createRevision({
            sessionId: session.id,
            artifactType: op.targetArtifactType,
            status: currentArtifact.status === "approved" ? "in_review" : currentArtifact.status,
            source: "mixed",
            title: currentArtifact.title,
            content: validatedContent,
            changeSummary: op.description,
            linkedEntityType: currentArtifact.linkedEntityType,
            linkedEntityId: currentArtifact.linkedEntityId,
          });
          await repos.creationArtifacts.markPreviousSuperseded(
            session.id,
            op.targetArtifactType,
            newArtifact.id,
          );

          if (
            op.targetArtifactType === "world_foundation" ||
            op.targetArtifactType === "character_collection" ||
            op.targetArtifactType === "relationship_overview"
          ) {
            const latestWorld =
              op.targetArtifactType === "world_foundation"
                ? newArtifact
                : await repos.creationArtifacts.findLatestByType(session.id, "world_foundation");
            const latestChars =
              op.targetArtifactType === "character_collection"
                ? newArtifact
                : await repos.creationArtifacts.findLatestByType(
                    session.id,
                    "character_collection",
                  );
            const latestRels =
              op.targetArtifactType === "relationship_overview"
                ? newArtifact
                : await repos.creationArtifacts.findLatestByType(
                    session.id,
                    "relationship_overview",
                  );
            if (latestWorld) {
              const parsedWorld = worldFoundationArtifactSchema.parse(latestWorld.content);
              const parsedChars = latestChars
                ? characterCollectionArtifactSchema.parse(latestChars.content)
                : null;
              const parsedRels = latestRels
                ? relationshipOverviewArtifactSchema.parse(latestRels.content)
                : null;
              await this.syncDraftUniverseFromArtifacts(repos, {
                userId,
                session,
                worldFoundation: parsedWorld,
                characterCollection: parsedChars,
                relationshipOverview: parsedRels,
                changeSummary: op.description,
              });
            }
          } else if (
            op.targetArtifactType === "story_arc" ||
            op.targetArtifactType === "episode_roadmap"
          ) {
            await this.syncDraftArcFromArtifacts(repos, {
              session,
              editedArtifact: newArtifact,
              changeSummary: op.description,
            });
          }

          updatedArtifacts.push(toCreationArtifactDto(newArtifact));
        }
        op.executed = true;
      }

      const refreshedArtifacts = await repos.creationArtifacts.listLatestBySession(session.id);
      const decisions = repos.creationDecisions
        ? await repos.creationDecisions.listBySession(session.id)
        : [];
      if (repos.storyDependencies) {
        const deps = extractDeterministicStoryDependencies({
          stage: session.stage,
          artifacts: refreshedArtifacts,
          decisions,
        });
        await repos.storyDependencies.upsertMany(session.id, deps);
      }

      const executionSummary = `Applied ${updatedOps.filter((o) => o.executed).length} planned step(s); updated ${updatedArtifacts.length} artifact revision(s).`;
      const executedPlan = await repos.storyChangePlans.updateStatus(plan.id, {
        status: "executed",
        executionSummary,
        operations: updatedOps,
      });

      const currentState = session.creativeState ?? sessionCreativeStateSchema.parse({});
      const latestUpdatedArtifact = updatedArtifacts[updatedArtifacts.length - 1];
      await repos.creationSessions.update(
        session.id,
        {
          ...(latestUpdatedArtifact ? { activeArtifactId: latestUpdatedArtifact.id } : {}),
          creativeState: {
            ...currentState,
            activeChangePlanId: null,
          },
        },
        session.version,
      );

      return {
        plan: toStoryChangePlanDto(executedPlan),
        updatedArtifacts,
      };
    });
  }

  async saveAlternativeSet(params: {
    userId: string;
    sessionId: string;
    alternativeSet: AlternativeSet;
    strategy?: CreativeStrategy | null;
    markPriorPresentedDismissed?: boolean;
  }): Promise<{
    session: CreationSessionEntity;
    alternativeSet: AlternativeSet;
  }> {
    const {
      userId,
      sessionId,
      alternativeSet,
      strategy,
      markPriorPresentedDismissed = true,
    } = params;
    if (alternativeSet.alternatives.length === 0) {
      throw new ValidationError("Cannot persist an empty alternative exploration set.");
    }

    return this.uow.runInTransaction(async (repos) => {
      const session = await this.requireOwnedSession(repos, userId, sessionId);
      if (session.status === "archived" || session.status === "paused") {
        throw new ConflictError("Resume or activate the session before exploring alternatives.");
      }

      const activeArtifact = session.activeArtifactId
        ? await repos.creationArtifacts.findById(session.activeArtifactId)
        : await repos.creationArtifacts.findLatestByType(session.id, "story_concept");
      if (!activeArtifact) {
        throw new ConflictError("Active concept artifact is required before saving alternatives.");
      }
      if (
        alternativeSet.baseArtifactId !== activeArtifact.id ||
        alternativeSet.baseRevision !== activeArtifact.revision
      ) {
        throw new ConflictError(
          `Alternative exploration base revision is stale (expected ${activeArtifact.revision}, received ${alternativeSet.baseRevision}).`,
          "STALE_VERSION",
        );
      }

      const nowIso = new Date().toISOString();
      const currentState = session.creativeState ?? sessionCreativeStateSchema.parse({});
      const existingSets = (currentState.alternativeSets ?? []).map((existing) => {
        if (existing.status === "presented" && markPriorPresentedDismissed) {
          return {
            ...existing,
            status:
              existing.baseRevision !== activeArtifact.revision
                ? ("expired" as const)
                : ("dismissed" as const),
            updatedAt: nowIso,
          };
        }
        return existing;
      });

      const persistedSet: AlternativeSet = {
        ...alternativeSet,
        sessionId: session.id,
        status: "presented",
        updatedAt: nowIso,
      };

      const nextState = sessionCreativeStateSchema.parse({
        ...currentState,
        ...(strategy !== undefined ? { lastStrategy: strategy } : {}),
        alternativeSets: [...existingSets, persistedSet].slice(-12),
        activeAlternativeSetId: persistedSet.id,
      });

      const updatedSession = await repos.creationSessions.update(
        session.id,
        { creativeState: nextState },
        session.version,
      );

      return {
        session: updatedSession,
        alternativeSet: persistedSet,
      };
    });
  }

  async resolveAlternativeSelection(params: {
    userId: string;
    sessionId: string;
    request: SelectAlternativeRequest;
  }): Promise<{
    session: CreationSessionEntity;
    activeArtifact: CreationArtifactEntity;
    alternativeSet: AlternativeSet;
    alternative: AlternativeSet["alternatives"][number];
  }> {
    const { userId, sessionId, request } = params;
    return this.uow.runInTransaction(async (repos) => {
      const session = await this.requireOwnedSession(repos, userId, sessionId);
      if (session.status === "archived" || session.status === "paused") {
        throw new ConflictError("Resume or activate the session before applying an alternative.");
      }

      const activeArtifact =
        (session.activeArtifactId
          ? await repos.creationArtifacts.findById(session.activeArtifactId)
          : null) ?? (await repos.creationArtifacts.findLatestByType(session.id, "story_concept"));
      if (!activeArtifact || activeArtifact.status === "superseded") {
        throw new NotFoundError("Active Story Concept artifact not found.");
      }
      if (
        request.expectedRevision !== undefined &&
        activeArtifact.revision !== request.expectedRevision
      ) {
        throw new ConflictError(
          `Artifact revision is stale (expected ${request.expectedRevision}, actual ${activeArtifact.revision}).`,
          "STALE_VERSION",
        );
      }

      const currentState = session.creativeState ?? sessionCreativeStateSchema.parse({});
      const sets = currentState.alternativeSets ?? [];
      const set = sets.find((item) => item.id === request.alternativeSetId);
      if (!set || set.sessionId !== session.id) {
        throw new NotFoundError("Alternative exploration set was not found for this session.");
      }
      if (set.status === "selected") {
        throw new ConflictError(
          "An option from this alternative exploration has already been applied.",
          "CONFLICT",
        );
      }
      if (set.status === "dismissed") {
        throw new ConflictError(
          "This alternative set was replaced by a newer exploration.",
          "STALE_VERSION",
        );
      }
      if (
        set.status === "expired" ||
        set.baseArtifactId !== activeArtifact.id ||
        set.baseRevision !== activeArtifact.revision
      ) {
        throw new ConflictError(
          "These alternatives were generated for an earlier concept revision and are now expired.",
          "STALE_VERSION",
        );
      }

      const alternative = set.alternatives.find((alt) => alt.id === request.alternativeId);
      if (!alternative) {
        throw new NotFoundError("Selected alternative option does not exist in this set.");
      }

      return {
        session,
        activeArtifact,
        alternativeSet: set,
        alternative,
      };
    });
  }

  async commitAppliedAlternativeConcept(params: {
    userId: string;
    sessionId: string;
    alternativeSetId: string;
    alternativeId: string;
    baseArtifactId: string;
    baseRevision: number;
    nextConceptContent: StoryConceptArtifact;
    changeSummary: string;
    sourceMessageId?: string | null;
    clientRequestId?: string | null;
    extraDecisionUpdates?: CreativeDecisionUpdate[];
  }): Promise<{
    session: CreationSessionEntity;
    artifact: CreationArtifactEntity;
    previousArtifact: CreationArtifactEntity;
    alternativeSet: AlternativeSet;
    consistencyResult: ConceptConsistencyResult;
    decisions: CreationDecisionEntity[];
  }> {
    const {
      userId,
      sessionId,
      alternativeSetId,
      alternativeId,
      baseArtifactId,
      baseRevision,
      nextConceptContent,
      changeSummary,
      sourceMessageId,
      clientRequestId,
      extraDecisionUpdates = [],
    } = params;

    return this.uow.runInTransaction(async (repos) => {
      const session = await this.requireOwnedSession(repos, userId, sessionId);
      if (session.status === "archived" || session.status === "paused") {
        throw new ConflictError("Resume or activate the session before applying an alternative.");
      }

      const activeArtifact =
        (session.activeArtifactId
          ? await repos.creationArtifacts.findById(session.activeArtifactId)
          : null) ?? (await repos.creationArtifacts.findLatestByType(session.id, "story_concept"));
      if (
        !activeArtifact ||
        activeArtifact.id !== baseArtifactId ||
        activeArtifact.revision !== baseRevision ||
        activeArtifact.status === "superseded"
      ) {
        throw new ConflictError(
          "The concept changed before this alternative could be applied.",
          "STALE_VERSION",
        );
      }

      const currentState = session.creativeState ?? sessionCreativeStateSchema.parse({});
      const sets = currentState.alternativeSets ?? [];
      const targetSet = sets.find((item) => item.id === alternativeSetId);
      if (!targetSet || targetSet.sessionId !== session.id) {
        throw new NotFoundError("Alternative exploration set not found.");
      }
      if (targetSet.status === "selected") {
        throw new ConflictError(
          "This alternative set has already been applied.",
          "CONFLICT",
        );
      }
      if (
        targetSet.status !== "presented" ||
        targetSet.baseArtifactId !== activeArtifact.id ||
        targetSet.baseRevision !== activeArtifact.revision
      ) {
        throw new ConflictError(
          "These alternatives are no longer current for the active concept revision.",
          "STALE_VERSION",
        );
      }
      const chosenAlt = targetSet.alternatives.find((alt) => alt.id === alternativeId);
      if (!chosenAlt) {
        throw new NotFoundError("Selected alternative option not found.");
      }

      const validatedConcept = storyConceptArtifactSchema.parse(nextConceptContent);
      const previousConcept = storyConceptArtifactSchema.parse(activeArtifact.content);
      const createdArtifact = await repos.creationArtifacts.createRevision({
        sessionId: session.id,
        artifactType: "story_concept",
        status: "in_review",
        source: activeArtifact.source === "user" ? "mixed" : "ai",
        title: validatedConcept.title,
        content: validatedConcept,
        changeSummary,
        linkedEntityType: activeArtifact.linkedEntityType,
        linkedEntityId: activeArtifact.linkedEntityId,
      });
      await repos.creationArtifacts.markPreviousSuperseded(
        session.id,
        "story_concept",
        createdArtifact.id,
      );

      const changedFields = Object.keys(validatedConcept).filter(
        (key) =>
          JSON.stringify(activeArtifact.content[key]) !==
          JSON.stringify((validatedConcept as Record<string, unknown>)[key]),
      );
      const nowIso = new Date().toISOString();
      const nextBrief = mergeCreativeBrief(
        session.briefSummary,
        buildBriefPatchFromConcept(validatedConcept, {
          existingBrief: session.briefSummary,
          source: "mixed",
          changedFields,
          decidedAt: nowIso,
        }),
      );

      const existingDecisions = repos.creationDecisions
        ? await repos.creationDecisions.listBySession(session.id)
        : [];
      const conceptDecisions = buildDecisionUpdatesFromConcept({
        concept: validatedConcept,
        origin: "ai",
        status: "ai_proposed",
        artifactRevision: createdArtifact.revision,
        ...(changedFields.length > 0 ? { changedFields } : {}),
        rationale: `Applied selected alternative '${chosenAlt.title}': ${changeSummary}`,
      });
      const reconciled = reconcileCreativeDecisions({
        existingDecisions,
        incomingUpdates: [...conceptDecisions, ...extraDecisionUpdates],
        ...(sourceMessageId ? { sourceMessageId } : {}),
        supersedeProtectedOnUserDirectedRevision: true,
      });
      if (repos.creationDecisions) {
        for (const supId of reconciled.supersededDecisionIds) {
          await repos.creationDecisions.supersedeDecision?.(session.id, supId, null);
        }
        if (reconciled.updatesToApply.length > 0) {
          await repos.creationDecisions.upsertMany(session.id, reconciled.updatesToApply);
        }
      }

      const allDecisions = repos.creationDecisions
        ? await repos.creationDecisions.listBySession(session.id)
        : existingDecisions;
      if (repos.storyDependencies) {
        const latestAll = await repos.creationArtifacts.listLatestBySession(session.id);
        const deps = extractDeterministicStoryDependencies({
          stage: session.stage,
          artifacts: latestAll,
          decisions: allDecisions,
        });
        await repos.storyDependencies.upsertMany(session.id, deps);
      }

      const consistencyResult = validateConceptConsistency({
        concept: validatedConcept,
        conceptRevision: createdArtifact.revision,
        decisions: allDecisions,
        creatorPreferences: currentState.creatorPreferences ?? [],
        briefSummary: nextBrief,
        previousConcept,
        nowIso,
      });

      const updatedSet: AlternativeSet = {
        ...targetSet,
        status: "selected",
        selectedAlternativeId: chosenAlt.id,
        appliedRevision: createdArtifact.revision,
        updatedAt: nowIso,
      };
      const updatedSets = sets.map((item) => {
        if (item.id === targetSet.id) {
          return updatedSet;
        }
        if (item.status === "presented") {
          return { ...item, status: "expired" as const, updatedAt: nowIso };
        }
        return item;
      });

      const mutationRecord: ArtifactMutationRecord = {
        artifactId: createdArtifact.id,
        artifactType: "story_concept",
        revision: createdArtifact.revision,
        previousArtifactId: activeArtifact.id,
        previousRevision: activeArtifact.revision,
        mutationKind: "apply_alternative",
        reversible: true,
        targetSection: targetSet.targetSection ?? null,
        previousBriefSummary: session.briefSummary,
        changeSummary,
        sourceMessageId: sourceMessageId ?? null,
        clientRequestId: clientRequestId ?? null,
        createdAt: nowIso,
      };

      const nextState = sessionCreativeStateSchema.parse({
        ...currentState,
        alternativeSets: updatedSets,
        activeAlternativeSetId: null,
        lastConsistencyResult: consistencyResult,
        mutationHistory: [...(currentState.mutationHistory ?? []), mutationRecord].slice(-40),
      });

      const updatedSession = await repos.creationSessions.update(
        session.id,
        {
          title: validatedConcept.title,
          briefSummary: nextBrief,
          creativeState: nextState,
          activeArtifactId: createdArtifact.id,
        },
        session.version,
      );

      await repos.creationAnalytics.record({
        sessionId: session.id,
        userId,
        eventName: "revision_requested",
        stage: updatedSession.stage,
        artifactType: "story_concept",
        metadata: {
          mode: "apply_alternative",
          alternativeSetId,
          alternativeId,
          fromRevision: activeArtifact.revision,
          toRevision: createdArtifact.revision,
        },
      });

      return {
        session: updatedSession,
        artifact: createdArtifact,
        previousArtifact: activeArtifact,
        alternativeSet: updatedSet,
        consistencyResult,
        decisions: allDecisions,
      };
    });
  }

  async undoLastArtifactMutation(params: {
    userId: string;
    sessionId: string;
    request?: UndoCreationMutationRequest;
    sourceMessageId?: string | null;
  }): Promise<{
    undone: boolean;
    idempotentReplay?: boolean;
    reason?: "nothing_to_undo" | "requires_confirmation" | "unsupported_stage";
    session: CreationSessionEntity;
    currentArtifact: CreationArtifactEntity | null;
    restoredArtifact?: CreationArtifactEntity;
    revertedRevision?: number;
    targetRevision?: number;
    consistencyResult?: ConceptConsistencyResult | null;
  }> {
    const { userId, sessionId, request, sourceMessageId } = params;
    return this.uow.runInTransaction(async (repos) => {
      const session = await this.requireOwnedSession(repos, userId, sessionId);
      if (session.status === "archived" || session.status === "paused") {
        throw new ConflictError("Resume or activate the session before undoing changes.");
      }

      const currentState = session.creativeState ?? sessionCreativeStateSchema.parse({});
      const history = currentState.mutationHistory ?? [];
      const clientRequestId = request?.clientMessageId ?? null;

      if (clientRequestId) {
        const priorUndoRecord = history.find(
          (record) =>
            record.mutationKind === "undo" && record.clientRequestId === clientRequestId,
        );
        if (priorUndoRecord) {
          const existingRestored = await repos.creationArtifacts.findById(priorUndoRecord.artifactId);
          return {
            undone: true,
            idempotentReplay: true,
            session,
            currentArtifact: existingRestored,
            ...(existingRestored ? { restoredArtifact: existingRestored } : {}),
            ...(priorUndoRecord.previousRevision !== null
              ? { revertedRevision: priorUndoRecord.previousRevision }
              : {}),
            ...(priorUndoRecord.restoresRevision !== undefined &&
            priorUndoRecord.restoresRevision !== null
              ? { targetRevision: priorUndoRecord.restoresRevision }
              : {}),
            consistencyResult: currentState.lastConsistencyResult ?? null,
          };
        }
      }

      const allArtifacts = await repos.creationArtifacts.listBySession(session.id);
      const activeArtifact =
        (session.activeArtifactId
          ? allArtifacts.find((item) => item.id === session.activeArtifactId)
          : null) ??
        allArtifacts.find((item) => item.status !== "superseded") ??
        allArtifacts[0] ??
        null;

      if (!activeArtifact) {
        return {
          undone: false,
          reason: "nothing_to_undo",
          session,
          currentArtifact: null,
        };
      }

      if (
        request?.expectedRevision !== undefined &&
        activeArtifact.revision !== request.expectedRevision
      ) {
        throw new ConflictError(
          `Artifact revision is stale (expected ${request.expectedRevision}, actual ${activeArtifact.revision}).`,
          "STALE_VERSION",
        );
      }

      const targetType = activeArtifact.artifactType;
      const typeRevisionsDesc = allArtifacts
        .filter((item) => item.artifactType === targetType)
        .sort((a, b) => b.revision - a.revision);

      // Approval / downstream protection guard
      const hasDownstreamArtifacts =
        targetType === "story_concept" &&
        allArtifacts.some(
          (item) =>
            item.artifactType !== "story_concept" && item.status !== "superseded",
        );
      const isApprovedProtected =
        activeArtifact.status === "approved" ||
        (targetType === "story_concept" &&
          (currentState.approvedConceptRevision === activeArtifact.revision ||
            hasDownstreamArtifacts));

      if (isApprovedProtected && !request?.confirmApprovedOverride) {
        return {
          undone: false,
          reason: "requires_confirmation",
          session,
          currentArtifact: activeArtifact,
        };
      }

      const historyByRevision = new Map<number, ArtifactMutationRecord>();
      for (const rec of history) {
        if (rec.artifactType === targetType) {
          historyByRevision.set(rec.revision, rec);
        }
      }

      // Walk through any already-completed undo revisions to find the effective revision on the active timeline
      let effectiveRevision = activeArtifact.revision;
      const visited = new Set<number>();
      while (!visited.has(effectiveRevision)) {
        visited.add(effectiveRevision);
        const rec = historyByRevision.get(effectiveRevision);
        if (rec && rec.mutationKind === "undo" && rec.restoresRevision) {
          effectiveRevision = rec.restoresRevision;
        } else {
          break;
        }
      }

      const effectiveRecord = historyByRevision.get(effectiveRevision);
      let targetArtifact: CreationArtifactEntity | undefined;
      if (effectiveRecord?.previousRevision) {
        targetArtifact = typeRevisionsDesc.find(
          (item) => item.revision === effectiveRecord.previousRevision,
        );
      }
      if (!targetArtifact) {
        targetArtifact = typeRevisionsDesc.find((item) => {
          if (item.revision >= effectiveRevision) return false;
          const itemRec = historyByRevision.get(item.revision);
          if (itemRec?.mutationKind === "undo") return false;
          if (itemRec?.undoneByRevision) return false;
          return true;
        });
      }

      if (!targetArtifact) {
        return {
          undone: false,
          reason: "nothing_to_undo",
          session,
          currentArtifact: activeArtifact,
        };
      }

      // Protect user_approved individual decisions unless confirmApprovedOverride is explicitly set
      const existingDecisions = repos.creationDecisions
        ? await repos.creationDecisions.listBySession(session.id)
        : [];
      if (
        !request?.confirmApprovedOverride &&
        targetType === "story_concept" &&
        existingDecisions.some((d) => {
          if (d.status !== "user_approved") return false;
          const topic = normalizeCanonicalDecisionTopic(d.topic);
          const targetObj = targetArtifact.content;
          const mappedField =
            topic === "genre"
              ? targetObj.genre
              : topic === "tone"
                ? targetObj.tone
                : topic === "protagonist"
                  ? targetObj.protagonistHook
                  : topic === "central_conflict"
                    ? targetObj.centralConflict
                    : undefined;
          return (
            typeof mappedField === "string" &&
            mappedField.trim().toLowerCase() !== d.value.trim().toLowerCase()
          );
        })
      ) {
        return {
          undone: false,
          reason: "requires_confirmation",
          session,
          currentArtifact: activeArtifact,
        };
      }

      const nowIso = new Date().toISOString();
      const restoredArtifact = await repos.creationArtifacts.createRevision({
        sessionId: session.id,
        artifactType: targetType,
        status: "in_review",
        source: targetArtifact.source,
        title: targetArtifact.title,
        content: structuredClone(targetArtifact.content),
        changeSummary: `Undid revision ${activeArtifact.revision} and restored revision ${targetArtifact.revision}.`,
        linkedEntityType: targetArtifact.linkedEntityType,
        linkedEntityId: targetArtifact.linkedEntityId,
      });

      await repos.creationArtifacts.markPreviousSuperseded(
        session.id,
        targetType,
        restoredArtifact.id,
      );

      let nextBrief = session.briefSummary;
      let nextTitle = session.title;
      let consistencyResult: ConceptConsistencyResult | null = null;

      if (targetType === "story_concept") {
        const restoredConcept = storyConceptArtifactSchema.parse(restoredArtifact.content);
        const currentConcept = storyConceptArtifactSchema.parse(activeArtifact.content);
        nextTitle = restoredConcept.title;

        const baseBrief = effectiveRecord?.previousBriefSummary
          ? creativeBriefSchema.parse(effectiveRecord.previousBriefSummary)
          : session.briefSummary;
        nextBrief = mergeCreativeBrief(
          baseBrief,
          buildBriefPatchFromConcept(restoredConcept, {
            existingBrief: baseBrief,
            source: restoredArtifact.source === "user" ? "user" : "mixed",
            decidedAt: nowIso,
          }),
        );

        const decisionOrigin = restoredArtifact.source === "user" ? "user" : "ai";
        const decisionStatus =
          restoredArtifact.source === "user" ? "user_established" : "ai_proposed";
        const restoredDecisions = buildDecisionUpdatesFromConcept({
          concept: restoredConcept,
          origin: decisionOrigin,
          status: decisionStatus,
          artifactRevision: restoredArtifact.revision,
          rationale: `Restored from revision ${targetArtifact.revision} via undo`,
        });
        const restoredTopics = new Set(
          restoredDecisions.map((d) => normalizeCanonicalDecisionTopic(d.topic)),
        );
        const reconciled = reconcileCreativeDecisions({
          existingDecisions,
          incomingUpdates: restoredDecisions,
          ...(sourceMessageId ? { sourceMessageId } : {}),
          supersedeProtectedOnUserDirectedRevision: true,
        });
        const extraSupersedeIds: string[] = [];
        for (const dec of existingDecisions) {
          if (dec.status === "superseded" || dec.status === "user_rejected") continue;
          const topic = normalizeCanonicalDecisionTopic(dec.topic);
          if (
            !restoredTopics.has(topic) &&
            (dec.artifactRevision === activeArtifact.revision ||
              (topic === "central_mystery" && !restoredConcept.centralMystery && currentConcept.centralMystery) ||
              (topic === "stakes" && !restoredConcept.stakes && currentConcept.stakes))
          ) {
            extraSupersedeIds.push(dec.id);
          }
        }

        if (repos.creationDecisions) {
          for (const supId of Array.from(
            new Set([...reconciled.supersededDecisionIds, ...extraSupersedeIds]),
          )) {
            await repos.creationDecisions.supersedeDecision?.(session.id, supId, null);
          }
          if (reconciled.updatesToApply.length > 0) {
            await repos.creationDecisions.upsertMany(session.id, reconciled.updatesToApply);
          }
        }

        const refreshedDecisions = repos.creationDecisions
          ? await repos.creationDecisions.listBySession(session.id)
          : existingDecisions;
        if (repos.storyDependencies) {
          const latestAll = await repos.creationArtifacts.listLatestBySession(session.id);
          const deps = extractDeterministicStoryDependencies({
            stage: session.stage,
            artifacts: latestAll,
            decisions: refreshedDecisions,
          });
          await repos.storyDependencies.upsertMany(session.id, deps);
        }

        consistencyResult = validateConceptConsistency({
          concept: restoredConcept,
          conceptRevision: restoredArtifact.revision,
          decisions: refreshedDecisions,
          creatorPreferences: currentState.creatorPreferences ?? [],
          briefSummary: nextBrief,
          previousConcept: currentConcept,
          nowIso,
        });
      } else {
        const refreshedDecisions = repos.creationDecisions
          ? await repos.creationDecisions.listBySession(session.id)
          : existingDecisions;
        if (repos.storyDependencies) {
          const latestAll = await repos.creationArtifacts.listLatestBySession(session.id);
          const deps = extractDeterministicStoryDependencies({
            stage: session.stage,
            artifacts: latestAll,
            decisions: refreshedDecisions,
          });
          await repos.storyDependencies.upsertMany(session.id, deps);
        }
      }

      const updatedHistory = history.map((rec) =>
        rec.artifactType === targetType && rec.revision === effectiveRevision
          ? { ...rec, undoneByRevision: restoredArtifact.revision }
          : rec,
      );
      const undoRecord: ArtifactMutationRecord = {
        artifactId: restoredArtifact.id,
        artifactType: targetType,
        revision: restoredArtifact.revision,
        previousArtifactId: activeArtifact.id,
        previousRevision: activeArtifact.revision,
        mutationKind: "undo",
        reversible: true,
        restoresRevision: targetArtifact.revision,
        previousBriefSummary: session.briefSummary,
        changeSummary: restoredArtifact.changeSummary ?? null,
        sourceMessageId: sourceMessageId ?? null,
        clientRequestId,
        createdAt: nowIso,
      };

      const expiredSets =
        targetType === "story_concept"
          ? (currentState.alternativeSets ?? []).map((set) =>
              set.status === "presented"
                ? { ...set, status: "expired" as const, updatedAt: nowIso }
                : set,
            )
          : currentState.alternativeSets;

      const nextState = sessionCreativeStateSchema.parse({
        ...currentState,
        ...(targetType === "story_concept"
          ? {
              approvedConceptRevision: null,
              lastConsistencyResult: consistencyResult,
              alternativeSets: expiredSets,
              activeAlternativeSetId: null,
            }
          : {}),
        mutationHistory: [...updatedHistory, undoRecord].slice(-40),
      });

      const nextStage =
        targetType === "story_concept" &&
        (session.stage === "concept_approval" ||
          session.stage === "universe_creation_confirmation")
          ? "concept_review"
          : session.stage;

      const updatedSession = await repos.creationSessions.update(
        session.id,
        {
          title: nextTitle,
          stage: nextStage,
          briefSummary: nextBrief,
          creativeState: nextState,
          activeArtifactId: restoredArtifact.id,
        },
        session.version,
      );

      await repos.creationAnalytics.record({
        sessionId: session.id,
        userId,
        eventName: "revision_requested",
        stage: updatedSession.stage,
        artifactType: targetType,
        metadata: {
          mode: "undo",
          revertedRevision: activeArtifact.revision,
          restoredRevision: targetArtifact.revision,
          newRevision: restoredArtifact.revision,
        },
      });

      return {
        undone: true,
        session: updatedSession,
        currentArtifact: restoredArtifact,
        restoredArtifact,
        revertedRevision: activeArtifact.revision,
        targetRevision: targetArtifact.revision,
        consistencyResult,
      };
    });
  }
}

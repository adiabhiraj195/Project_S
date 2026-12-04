import {
  approveCreationArtifactRequestSchema,
  characterCollectionArtifactSchema,
  createCreationSessionRequestSchema,
  creationProgressEventSchema,
  creativeBriefSchema,
  episodeDraftArtifactSchema,
  episodeRoadmapArtifactSchema,
  patchCreationArtifactRequestSchema,
  relationshipOverviewArtifactSchema,
  sendCreationMessageRequestSchema,
  storyArcArtifactSchema,
  storyConceptArtifactSchema,
  universeBibleSchema,
  worldFoundationArtifactSchema,
  type ApproveCreationArtifactRequest,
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
  type PatchCreationArtifactRequest,
  type SendCreationMessageRequest,
  type SendCreationMessageResponse,
  type UniverseBible,
} from "@story-engine/contracts";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@story-engine/shared";
import type {
  CreationAnalyticsEventEntity,
  CreationArtifactEntity,
  CreationMessageEntity,
  CreationSessionEntity,
  GenerationRunEntity,
  RepositoryRegistry,
  UnitOfWork,
} from "../repositories.js";
import { renderStructuredEpisode } from "../rules/episode-renderer.js";
import { countNarrationWordsFromStructuredEpisode, countWords } from "../rules/word-count.js";
import { requireOwnedUniverse } from "./authorization.js";
import {
  applyArtifactPatches,
  assertValidStageTransition,
  buildUniverseSummaryFromArtifacts,
  inferCreationProgressPercent,
  inferCreationStageStatusMessage,
  isStageActiveGeneration,
  mergeCreativeBrief,
  validateApprovalGate,
  validateArtifactContent,
} from "../rules/creation-state-machine.js";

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
    activeArtifactId: entity.activeArtifactId,
    activeGenerationRunId: entity.activeGenerationRunId,
    version: entity.version,
    createdAt: entity.createdAt.toISOString(),
    updatedAt: entity.updatedAt.toISOString(),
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
          targetAudience: universe.targetAudience,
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
      const [artifacts, recentMessages, activeArtifact, activeRun, analyticsEvents] =
        await Promise.all([
          repos.creationArtifacts.listLatestBySession(session.id),
          repos.creationMessages.listBySession(session.id, { limit: 150, order: "asc" }),
          session.activeArtifactId
            ? repos.creationArtifacts.findById(session.activeArtifactId)
            : Promise.resolve(null),
          session.activeGenerationRunId
            ? repos.generationRuns.findById(session.activeGenerationRunId)
            : Promise.resolve(null),
          repos.creationAnalytics.listBySession(session.id),
        ]);

      const resolvedActiveArtifact =
        activeArtifact && activeArtifact.status !== "superseded"
          ? activeArtifact
          : (artifacts.find((item) => item.status !== "superseded") ?? artifacts[0] ?? null);

      const latestMessage = recentMessages[recentMessages.length - 1] ?? null;

      return {
        session: toCreationSessionDto(session),
        activeArtifact: resolvedActiveArtifact
          ? toCreationArtifactDto(resolvedActiveArtifact)
          : null,
        artifacts: artifacts.map(toCreationArtifactDto),
        recentMessages: recentMessages.map(toCreationMessageDto),
        progress: buildCreationProgressEvent({
          session,
          activeArtifact: resolvedActiveArtifact,
          activeRun,
          latestMessage,
        }),
        analytics: summarizeCreationAnalytics(session.id, analyticsEvents),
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

      const nextSource = existingArtifact.source === "ai" ? "mixed" : existingArtifact.source;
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
        nextTitle = concept.title;
        const decidedAt = new Date().toISOString();
        nextBrief = mergeCreativeBrief(session.briefSummary, {
          titleHint: concept.title,
          premise: concept.premise,
          genre: concept.genre,
          subgenres: concept.subgenres,
          tone: concept.tone,
          targetAudience: concept.targetAudience,
          contentBoundaries: concept.contentBoundaries,
          centralConflict: concept.centralConflict,
          requestedFormat: concept.targetFormat,
          requestedDurationMinutes: concept.targetDurationMinutes,
          addAcceptedDecisions: [
            {
              field: "titleHint",
              value: concept.title,
              source: "user",
              decidedAt,
            },
            {
              field: "premise",
              value: concept.premise.slice(0, 2000),
              source: "user",
              decidedAt,
            },
            {
              field: "genre",
              value: concept.genre,
              source: "user",
              decidedAt,
            },
            {
              field: "tone",
              value: concept.tone,
              source: "user",
              decidedAt,
            },
            {
              field: "centralConflict",
              value: concept.centralConflict,
              source: "user",
              decidedAt,
            },
            {
              field: "targetAudience",
              value: concept.targetAudience,
              source: "user",
              decidedAt,
            },
          ],
        });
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

      session = await repos.creationSessions.update(
        session.id,
        {
          title: nextTitle,
          briefSummary: nextBrief,
          activeArtifactId: createdArtifact.id,
        },
        session.version,
      );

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

      return {
        session,
        artifact: createdArtifact,
        updatedArtifacts,
      };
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
        await repos.storyArcs.replaceRoadmapItems(
          storyArc.id,
          roadmapData.items.map((item) => ({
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
        await repos.storyArcs.createVersion({
          storyArcId: storyArc.id,
          version: nextVersion,
          snapshot: combinedPlan,
          changeSummary,
        });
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
        narrationWordCount = countNarrationWordsFromStructuredEpisode(nextStructured);
        renderedEpisode = {
          format: parsedDraft.format,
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
}

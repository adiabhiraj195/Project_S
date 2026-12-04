import { randomUUID } from "node:crypto";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import type { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { getPromptTemplate, type ChatModelProvider, type PromptKey } from "@story-engine/ai";
import {
  arcCreationInputSchema,
  artifactPatchSchema,
  characterCollectionArtifactSchema,
  creationArtifactTypeSchema,
  creationOrchestrationJobPayloadSchema,
  creationStageSchema,
  episodeDraftArtifactSchema,
  episodeRoadmapArtifactSchema,
  outputFormatSchema,
  relationshipOverviewArtifactSchema,
  storyArcArtifactSchema,
  storyArcPlanSchema,
  storyConceptArtifactSchema,
  universeBibleSchema,
  universeCreationInputSchema,
  userIntentSchema,
  worldFoundationArtifactSchema,
  type ArcCreationInput,
  type ArtifactPatch,
  type CreationArtifactType,
  type CreationStage,
  type CreativeBrief,
  type StoryConceptArtifact,
  type UniverseCreationInput,
  type UserIntent,
} from "@story-engine/contracts";
import {
  buildUniverseSummaryFromArtifacts,
  CreationSessionService,
  isValidStageTransition,
  mergeCreativeBrief,
  validateApprovalGate,
  type CreationArtifactEntity,
  type CreationMessageEntity,
  type CreationSessionEntity,
  type GenerationRunEntity,
  type RepositoryRegistry,
  type UnitOfWork,
} from "@story-engine/domain";
import {
  AppError,
  ConflictError,
  ValidationError,
  buildGenerationJobId,
  computeRequestFingerprint,
  withLogContext,
  type AppLogger,
} from "@story-engine/shared";
import { UnrecoverableError, type Job, type Queue } from "bullmq";
import { ZodError, z } from "zod";
import type { GenerationRunLifecycleEvent } from "../processors/generation-processor.js";

const intentClassifierOutputSchema = z.object({
  intent: userIntentSchema,
  confidence: z.number().min(0).max(1),
  targetArtifactType: creationArtifactTypeSchema.optional(),
  targetSection: z.string().trim().max(200).optional(),
  targetEntityNameOrId: z.string().trim().max(200).optional(),
  delegatedDimensions: z.array(z.string().trim().max(120)).default([]),
  goBackTargetStage: creationStageSchema.optional(),
  summaryForUser: z.string().trim().max(600),
});

const ideaExtractorOutputSchema = z.object({
  titleHint: z.string().trim().max(160).optional(),
  premise: z.string().trim().max(5000).optional(),
  genre: z.string().trim().max(100).optional(),
  subgenres: z.array(z.string().trim().max(80)).default([]),
  tone: z.string().trim().max(300).optional(),
  targetAudience: z.string().trim().max(200).optional(),
  settingSummary: z.string().trim().max(2000).optional(),
  protagonistConcept: z.string().trim().max(2000).optional(),
  antagonistConcept: z.string().trim().max(2000).optional(),
  centralConflict: z.string().trim().max(2000).optional(),
  themes: z.array(z.string().trim().max(160)).default([]),
  requestedFormat: outputFormatSchema.optional(),
  requestedDurationMinutes: z.number().int().min(1).max(60).optional(),
  targetEpisodeCount: z.number().int().min(2).max(24).optional(),
  explicitUserConstraints: z.array(z.string().trim().min(1).max(500)).default([]),
  delegatedDimensions: z.array(z.string().trim().max(120)).default([]),
  openQuestions: z.array(z.string().trim().max(400)).default([]),
});

const gapAnalyzerOutputSchema = z.object({
  readyForConcept: z.boolean(),
  questions: z.array(z.string().trim().min(1).max(400)).max(2).default([]),
  rationale: z.string().trim().max(600),
  suggestedDefaultsSummary: z.string().trim().max(800).optional(),
});

const conceptGenerationOutputSchema = z.object({
  concept: storyConceptArtifactSchema,
  assistantMessage: z.string().trim().min(1).max(3000),
  alternatives: z.array(z.string().trim().min(1).max(600)).default([]),
});

const feedbackToPatchOutputSchema = z.object({
  patches: z.array(artifactPatchSchema).default([]),
  summary: z.string().trim().min(1).max(2000),
  followUpQuestion: z.string().trim().max(500).optional(),
  needsFullRegenerate: z.boolean().default(false),
});

const reviewSummaryOutputSchema = z.object({
  message: z.string().trim().min(1).max(3000),
});

const storyDirectorReplyOutputSchema = z.object({
  reply: z.string().trim().min(1).max(3000),
  actionType: z
    .enum(["answer", "create_next_episode", "start_new_arc", "propose_direction"])
    .default("answer"),
  episodePrompt: z.string().trim().max(4000).optional(),
  focusCharacterNamesOrIds: z.array(z.string().trim().max(160)).default([]),
  durationMinutes: z.number().int().min(1).max(60).optional(),
  format: outputFormatSchema.optional(),
  arcConcept: z.string().trim().max(4000).optional(),
  briefNote: z.string().trim().max(500).optional(),
});

function buildSlugBase(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return cleaned || "story-universe";
}

function isDelegationPhrase(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("you decide") ||
    lower.includes("surprise me") ||
    lower.includes("dealer's choice") ||
    lower.includes("up to you") ||
    lower.includes("your call") ||
    lower.includes("go ahead and choose") ||
    lower.includes("just pick")
  );
}

function hasExplicitChangeMarkers(text: string): boolean {
  const lower = text.toLowerCase();
  return /\b(change|rewrite|revise|replace|adjust|tweak|modify|less|more|except|instead|but|however|rename|remove|make\s+it|don't|do\s+not|focus\s+on|add\s+a)\b/.test(
    lower,
  );
}

function hasObjectionOrQuestionMarkers(text: string): boolean {
  return text.includes("?") || hasExplicitChangeMarkers(text);
}

const STORY_CONCEPT_PATCHABLE_FIELDS: ReadonlyArray<keyof StoryConceptArtifact> = [
  "title",
  "logline",
  "premise",
  "genre",
  "subgenres",
  "tone",
  "targetAudience",
  "contentBoundaries",
  "settingHook",
  "protagonistHook",
  "centralConflict",
  "episode1Hook",
  "themes",
  "targetFormat",
  "targetDurationMinutes",
  "notes",
];

function buildConceptDiffPatches(params: {
  baseRevision: number;
  currentContent: Record<string, unknown>;
  revisedConcept: StoryConceptArtifact;
}): ArtifactPatch[] {
  const { baseRevision, currentContent, revisedConcept } = params;
  const patches: ArtifactPatch[] = [];
  for (const field of STORY_CONCEPT_PATCHABLE_FIELDS) {
    const nextValue = revisedConcept[field];
    if (nextValue === undefined) continue;
    const prevValue = currentContent[field];
    if (JSON.stringify(prevValue) === JSON.stringify(nextValue)) continue;
    patches.push({
      targetArtifactType: "story_concept",
      baseRevision,
      operation: "replace_field",
      path: field,
      value: nextValue,
      reason: `Updated ${field} from revised concept`,
      affectedFields: [field],
    });
  }
  return patches;
}

function isExplicitApprovalText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower || hasObjectionOrQuestionMarkers(lower)) {
    return false;
  }
  return /\b(approve|approved|looks good|looks great|ship it|lock it in|go ahead|let'?s proceed|proceed|continue to|move on|accept)\b/.test(
    lower,
  );
}

function isExplicitPauseText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return lower === "pause" || lower === "pause session" || lower.includes("pause for now");
}

function isExplicitRetryText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return lower === "retry" || lower.includes("retry generation") || lower.includes("try again");
}

function detectGoBackTargetStage(text: string): CreationStage | null {
  const lower = text.toLowerCase();
  if (
    !lower.includes("go back") &&
    !lower.includes("return to") &&
    !lower.includes("back to") &&
    !lower.includes("revisit")
  ) {
    return null;
  }
  if (lower.includes("concept")) return "concept_review";
  if (lower.includes("world") || lower.includes("foundation")) return "world_foundation_review";
  if (lower.includes("character") || lower.includes("cast") || lower.includes("relationship")) {
    return "character_review";
  }
  if (lower.includes("universe")) return "universe_review";
  if (lower.includes("arc") || lower.includes("roadmap")) return "arc_review";
  if (lower.includes("episode")) return "episode_review";
  return null;
}

function inferUniverseInputFromConceptAndBrief(params: {
  concept: StoryConceptArtifact;
  brief: CreativeBrief;
  idempotencyKey: string;
}): UniverseCreationInput {
  const { concept, brief, idempotencyKey } = params;
  const constraintsSuffix =
    brief.userConstraints.length > 0
      ? ` User constraints: ${brief.userConstraints.slice(0, 6).join("; ")}.`
      : "";
  return universeCreationInputSchema.parse({
    name: concept.title,
    concept:
      `${concept.premise}\nSetting: ${concept.settingHook}\nProtagonist: ${concept.protagonistHook}\nCentral Conflict: ${concept.centralConflict}.${constraintsSuffix}`.slice(
        0,
        4900,
      ),
    genre: concept.genre || brief.genre || "Speculative Fiction",
    subgenres: concept.subgenres.length > 0 ? concept.subgenres : brief.subgenres,
    tone: concept.tone || brief.tone || "Atmospheric and suspenseful",
    targetAudience: concept.targetAudience || brief.targetAudience || "Adult",
    contentBoundaries: concept.contentBoundaries,
    inspiration: brief.themes.length > 0 ? `Themes: ${brief.themes.join(", ")}` : undefined,
    idempotencyKey,
  });
}

function inferArcInputFromUniverseAndBrief(params: {
  universeId: string;
  universeName: string;
  universePremise: string;
  universeTone: string;
  centralConflicts: string[];
  brief: CreativeBrief;
  characters: Array<{ id: string; name: string }>;
  idempotencyKey: string;
}): ArcCreationInput {
  const {
    universeId,
    universeName,
    universePremise,
    universeTone,
    centralConflicts,
    brief,
    characters,
    idempotencyKey,
  } = params;

  const focusIds = characters.slice(0, 3).map((c) => c.id);
  const conceptParts = [
    brief.centralConflict || centralConflicts[0] || universePremise,
    brief.protagonistConcept ? `Protagonist drive: ${brief.protagonistConcept}` : "",
    brief.antagonistConcept ? `Opposition: ${brief.antagonistConcept}` : "",
  ].filter(Boolean);

  return arcCreationInputSchema.parse({
    universeId,
    name: `${universeName}: Season One`,
    concept: conceptParts.join(" ").slice(0, 4900),
    theme: brief.themes[0] || "Trust, survival, and uncovering hidden truth",
    tone: brief.tone || universeTone,
    targetEpisodeCount: brief.targetEpisodeCount || 5,
    focusCharacterIds: focusIds,
    constraints: brief.userConstraints.slice(0, 8),
    idempotencyKey,
  });
}

function shouldCountAsSparselySpecified(brief: CreativeBrief, userMessageText: string): boolean {
  const words = userMessageText.trim().split(/\s+/).filter(Boolean).length;
  const hasExplicitToneOrCharacter =
    Boolean(brief.tone.trim()) ||
    Boolean(brief.protagonistConcept.trim()) ||
    Boolean(brief.centralConflict.trim());
  return words < 10 && !hasExplicitToneOrCharacter;
}

function isSubstantialEpisodeRewriteFeedback(text: string): boolean {
  const lower = text.toLowerCase();
  if (lower.includes("regenerate")) return true;
  if (
    lower.includes("screenplay") ||
    lower.includes("prose") ||
    lower.includes("narration script")
  ) {
    return true;
  }
  return /\b(rewrite|darker|brighter|more tension|raise the tension|change the ending|new ending|redo scene|rework)\b/.test(
    lower,
  );
}

async function runStructuredPrompt<TSchema extends z.ZodTypeAny>(params: {
  chatModel: ChatModelProvider;
  promptId: PromptKey;
  context: Record<string, unknown>;
  schema: TSchema;
  schemaName: string;
  maxTokens?: number;
  temperature?: number;
}): Promise<z.infer<TSchema>> {
  const prompt = getPromptTemplate(params.promptId);
  const res = await params.chatModel.generateStructured({
    promptId: prompt.id,
    promptVersion: prompt.version,
    systemPrompt: prompt.systemPrompt,
    userPrompt: prompt.buildUserPrompt(params.context),
    schema: params.schema,
    schemaName: params.schemaName,
    ...(params.maxTokens !== undefined ? { maxTokens: params.maxTokens } : {}),
    ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
  });
  return res.data;
}

export interface CreationWorkflowQueues {
  universe?: Queue;
  arc?: Queue;
  episode?: Queue;
  creation?: Queue;
}

/**
 * Coordinates workflow completion events (Universe, Arc, Episode) into the owning CreationSession
 * and automatically triggers the next stage workflow once explicit human approval completes.
 */
export class CreationWorkflowObserver {
  private readonly sessionService: CreationSessionService;

  constructor(
    private readonly deps: {
      repos: RepositoryRegistry;
      uow: UnitOfWork;
      chatModel: ChatModelProvider;
      queues: CreationWorkflowQueues;
      logger: AppLogger;
    },
  ) {
    this.sessionService = new CreationSessionService(deps.uow);
  }

  async onRunLifecycleEvent(event: GenerationRunLifecycleEvent): Promise<void> {
    await this.syncWorkflowRun(event.runId);
  }

  async dispatchConceptApprovalUniverseWorkflow(params: {
    sessionId: string;
    userId: string;
    conceptArtifact: CreationArtifactEntity;
    comment?: string;
  }): Promise<{
    session: CreationSessionEntity;
    universeId: string;
    generationRunId: string;
  }> {
    const { sessionId, userId, conceptArtifact } = params;
    const concept = storyConceptArtifactSchema.parse(conceptArtifact.content);
    const idempotencyKey = `creation:${sessionId}:universe:r${conceptArtifact.revision}`;

    const sessionRecord = await this.deps.repos.creationSessions.findById(sessionId);
    const brief = sessionRecord?.briefSummary;

    // Compile UniverseCreationInput via Creative Director prep prompt (or clean fallback)
    let universeInput: UniverseCreationInput;
    try {
      const preparedData = await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId: "director.universe-request-prep.v1",
        context: { concept, brief },
        schema: universeCreationInputSchema,
        schemaName: "universe_creation_input",
        maxTokens: 1200,
        temperature: 0.3,
      });
      universeInput = {
        ...preparedData,
        name: concept.title,
        genre: concept.genre || preparedData.genre,
        tone: concept.tone || preparedData.tone,
        targetAudience: concept.targetAudience || preparedData.targetAudience,
        contentBoundaries: concept.contentBoundaries,
        idempotencyKey,
      };
    } catch {
      universeInput = inferUniverseInputFromConceptAndBrief({
        concept,
        brief: sessionRecord?.briefSummary ?? ({} as CreativeBrief),
        idempotencyKey,
      });
    }

    const result = await this.deps.uow.runInTransaction(async (tx) => {
      const session = await tx.creationSessions.findById(sessionId);
      if (!session || session.userId !== userId) {
        throw new UnrecoverableError("Creation session ownership mismatch.");
      }

      const existingRun = await tx.generationRuns.findByIdempotencyKey(idempotencyKey);
      if (existingRun) {
        await tx.creationArtifacts.updateStatus(conceptArtifact.id, "approved", "Concept approved");
        const updatedSession = await tx.creationSessions.update(
          session.id,
          {
            stage: "universe_building",
            universeId: existingRun.universeId,
            activeGenerationRunId: existingRun.id,
          },
          session.version,
        );
        return {
          session: updatedSession,
          universeId: existingRun.universeId,
          run: existingRun,
          shouldEnqueue: existingRun.status === "queued",
        };
      }

      const slugBase = buildSlugBase(concept.title);
      const slug = `${slugBase}-${randomUUID().slice(0, 6)}`;
      const universe = await tx.universes.create({
        ownerId: userId,
        name: concept.title,
        slug,
        description: concept.logline,
        premise: concept.premise,
        genre: concept.genre,
        subgenres: concept.subgenres,
        tone: concept.tone,
        targetAudience: concept.targetAudience,
        contentBoundaries: concept.contentBoundaries,
        worldOverview: concept.settingHook,
        geographySummary: concept.settingHook,
        historyAndTimeline: { summary: "Pending generation", eras: [] },
        societyAndCulture: "Pending generation",
        factions: [],
        powerOrTechSystems: { overview: "Pending generation", limitations: [], costs: [] },
        centralConflicts: [concept.centralConflict],
        centralMysteries: [],
        status: "draft",
        currentVersion: 1,
        isSample: false,
      });

      const run = await tx.generationRuns.create({
        userId,
        universeId: universe.id,
        storyArcId: null,
        episodeId: null,
        workflowType: "universe",
        status: "queued",
        idempotencyKey,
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

      await tx.creationArtifacts.updateStatus(conceptArtifact.id, "approved", "Approved by user");

      const updatedSession = await tx.creationSessions.update(
        session.id,
        {
          title: concept.title,
          universeId: universe.id,
          stage: "universe_building",
          activeGenerationRunId: run.id,
          briefSummary: mergeCreativeBrief(session.briefSummary, {
            titleHint: concept.title,
            premise: concept.premise,
            genre: concept.genre,
            tone: concept.tone,
            targetAudience: concept.targetAudience,
            contentBoundaries: concept.contentBoundaries,
            centralConflict: concept.centralConflict,
          }),
        },
        session.version,
      );

      await tx.creationMessages.create({
        sessionId: session.id,
        role: "assistant",
        messageType: "status",
        content: `Concept approved for **${concept.title}**. Now building your Universe Bible, rules, locations, cast, and relationships...`,
        structuredPayload: { generationRunId: run.id, universeId: universe.id },
      });

      await tx.creationAnalytics.record({
        sessionId: session.id,
        userId,
        eventName: "concept_approved",
        stage: "concept_review",
        artifactType: "story_concept",
        metadata: { revision: conceptArtifact.revision },
      });
      await tx.creationAnalytics.record({
        sessionId: session.id,
        userId,
        eventName: "universe_workflow_started",
        stage: "universe_building",
        metadata: { generationRunId: run.id, universeId: universe.id },
      });

      return {
        session: updatedSession,
        universeId: universe.id,
        run,
        shouldEnqueue: true,
      };
    });

    if (result.shouldEnqueue && this.deps.queues.universe) {
      await this.deps.queues.universe.add(
        "start",
        {
          runId: result.run.id,
          userId,
          workflowType: "universe",
          idempotencyKey: result.run.idempotencyKey,
        },
        {
          jobId: buildGenerationJobId(result.run.id, "start"),
        },
      );
    }

    return {
      session: result.session,
      universeId: result.universeId,
      generationRunId: result.run.id,
    };
  }

  async syncWorkflowRun(runId: string): Promise<void> {
    const run = await this.deps.repos.generationRuns.findById(runId);
    if (!run) return;

    const sessions = await this.deps.repos.creationSessions.listByGenerationRunId(run.id);
    if (sessions.length === 0) return;

    for (const session of sessions) {
      try {
        await this.syncSingleSessionWithRun(session, run);
      } catch (error) {
        this.deps.logger.warn(
          {
            sessionId: session.id,
            runId: run.id,
            err: error instanceof Error ? error.message : String(error),
          },
          "creation_session_workflow_sync_failed",
        );
      }
    }
  }

  private async syncSingleSessionWithRun(
    session: CreationSessionEntity,
    run: GenerationRunEntity,
  ): Promise<void> {
    if (run.status === "failed") {
      await this.handleWorkflowFailure(session, run);
      return;
    }

    if (run.workflowType === "universe") {
      if (run.status === "awaiting_review" && session.stage === "universe_building") {
        await this.ingestUniverseDraftIntoSession(session, run);
      } else if (run.status === "approved") {
        await this.launchArcAfterUniverseApproval(session, run);
      }
      return;
    }

    if (run.workflowType === "arc") {
      if (run.status === "awaiting_review" && session.stage === "arc_building") {
        await this.ingestArcDraftIntoSession(session, run);
      } else if (run.status === "approved") {
        await this.launchEpisodeAfterArcApproval(session, run);
      }
      return;
    }

    if (run.status === "awaiting_review" && session.stage === "episode_building") {
      await this.ingestEpisodeDraftIntoSession(session, run);
    } else if (run.status === "approved") {
      await this.finalizeApprovedEpisode(session, run);
    }
  }

  private async handleWorkflowFailure(
    session: CreationSessionEntity,
    run: GenerationRunEntity,
  ): Promise<void> {
    const recent = await this.deps.repos.creationMessages.listBySession(session.id, {
      limit: 3,
      order: "desc",
    });
    const alreadyNotified = recent.some(
      (msg) =>
        msg.messageType === "error" &&
        (msg.structuredPayload as { failedRunId?: unknown } | null)?.failedRunId === run.id,
    );
    if (alreadyNotified) return;

    const rawCode =
      run.error && typeof run.error === "object" && typeof run.error.code === "string"
        ? run.error.code
        : "WORKFLOW_ERROR";

    await this.deps.uow.runInTransaction(async (tx) => {
      await tx.creationMessages.create({
        sessionId: session.id,
        role: "system",
        messageType: "error",
        content: `The ${run.workflowType} generation step paused due to a recoverable interruption (${rawCode}). You can click Retry Step or say "retry" to pick up cleanly without losing your brief or edits.`,
        structuredPayload: {
          failedRunId: run.id,
          workflowType: run.workflowType,
          errorCode: rawCode,
        },
      });
      await tx.creationAnalytics.record({
        sessionId: session.id,
        userId: session.userId,
        eventName: "workflow_failed",
        stage: session.stage,
        metadata: { generationRunId: run.id, workflowType: run.workflowType, errorCode: rawCode },
      });
    });
  }

  private async ingestUniverseDraftIntoSession(
    session: CreationSessionEntity,
    run: GenerationRunEntity,
  ): Promise<void> {
    const rawDraft =
      run.result && typeof run.result === "object" && "draftBible" in run.result
        ? run.result.draftBible
        : null;
    const parsedBible = universeBibleSchema.safeParse(rawDraft);
    if (!parsedBible.success) return;
    const bible = parsedBible.data;

    const worldContent = worldFoundationArtifactSchema.parse({
      name: bible.name,
      description: bible.description,
      premise: bible.premise,
      genre: bible.genre,
      subgenres: bible.subgenres,
      tone: bible.tone,
      emotionalPalette: bible.emotionalPalette,
      targetAudience: bible.targetAudience,
      contentBoundaries: bible.contentBoundaries,
      worldOverview: bible.worldOverview,
      geographySummary: bible.geographySummary,
      historyAndTimeline: bible.historyAndTimeline,
      societyAndCulture: bible.societyAndCulture,
      factions: bible.factions,
      powerOrTechSystems: bible.powerOrTechSystems,
      centralConflicts: bible.centralConflicts,
      centralMysteries: bible.centralMysteries,
      worldRules: bible.worldRules,
      locations: bible.locations,
    });
    const charContent = characterCollectionArtifactSchema.parse({
      characters: bible.characters,
    });
    const relContent = relationshipOverviewArtifactSchema.parse({
      relationships: bible.relationships,
      summary: `${bible.relationships.length} starting relationships across ${bible.characters.length} cast members.`,
    });
    const summaryContent = buildUniverseSummaryFromArtifacts({
      worldFoundation: worldContent,
      characterCollection: charContent,
      relationshipOverview: relContent,
    });

    let reviewSummary = `Your Universe **${bible.name}** draft is ready with ${bible.worldRules.length} rules, ${bible.locations.length} locations, and ${bible.characters.length} cast members. Review the World Foundation first, request any changes, or approve to review the cast.`;
    try {
      const generated = await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId: "director.universe-review-summarizer.v1",
        context: {
          summary: summaryContent,
          rules: worldContent.worldRules.map((r) => r.title),
          locations: worldContent.locations.map((l) => l.name),
        },
        schema: reviewSummaryOutputSchema,
        schemaName: "universe_review_summary",
        maxTokens: 700,
        temperature: 0.3,
      });
      reviewSummary = generated.message;
    } catch {
      // Keep crisp fallback
    }

    await this.deps.uow.runInTransaction(async (tx) => {
      const freshSession = await tx.creationSessions.findById(session.id);
      if (!freshSession || freshSession.stage !== "universe_building") return;

      const worldArt = await tx.creationArtifacts.createRevision({
        sessionId: session.id,
        artifactType: "world_foundation",
        status: "in_review",
        source: "ai",
        title: `${bible.name} — World Foundation`,
        content: worldContent,
        changeSummary: `Generated from run ${run.id}`,
        linkedEntityType: "universe",
        linkedEntityId: run.universeId,
      });
      await tx.creationArtifacts.markPreviousSuperseded(
        session.id,
        "world_foundation",
        worldArt.id,
      );

      const charArt = await tx.creationArtifacts.createRevision({
        sessionId: session.id,
        artifactType: "character_collection",
        status: "in_review",
        source: "ai",
        title: `${bible.name} — Cast (${bible.characters.length})`,
        content: charContent,
        changeSummary: `Generated from run ${run.id}`,
        linkedEntityType: "universe",
        linkedEntityId: run.universeId,
      });
      await tx.creationArtifacts.markPreviousSuperseded(
        session.id,
        "character_collection",
        charArt.id,
      );

      const relArt = await tx.creationArtifacts.createRevision({
        sessionId: session.id,
        artifactType: "relationship_overview",
        status: "in_review",
        source: "ai",
        title: `${bible.name} — Relationships`,
        content: relContent,
        changeSummary: `Generated from run ${run.id}`,
        linkedEntityType: "universe",
        linkedEntityId: run.universeId,
      });
      await tx.creationArtifacts.markPreviousSuperseded(
        session.id,
        "relationship_overview",
        relArt.id,
      );

      const sumArt = await tx.creationArtifacts.createRevision({
        sessionId: session.id,
        artifactType: "universe_summary",
        status: "in_review",
        source: "ai",
        title: `${bible.name} Overview`,
        content: summaryContent,
        changeSummary: `Generated from run ${run.id}`,
        linkedEntityType: "universe",
        linkedEntityId: run.universeId,
      });
      await tx.creationArtifacts.markPreviousSuperseded(session.id, "universe_summary", sumArt.id);

      await tx.creationSessions.update(
        freshSession.id,
        {
          title: bible.name,
          stage: "world_foundation_review",
          activeArtifactId: worldArt.id,
        },
        freshSession.version,
      );

      await tx.creationMessages.create({
        sessionId: session.id,
        role: "assistant",
        messageType: "review_prompt",
        content: reviewSummary,
        structuredPayload: {
          stage: "world_foundation_review",
          artifactId: worldArt.id,
          artifactType: "world_foundation",
        },
      });
    });
  }

  private async launchArcAfterUniverseApproval(
    session: CreationSessionEntity,
    universeRun: GenerationRunEntity,
  ): Promise<void> {
    const universe = await this.deps.repos.universes.findById(universeRun.universeId);
    if (!universe || universe.status !== "approved") return;

    const characters = await this.deps.repos.characters.listAllByUniverse(universe.id);
    const idempotencyKey = `creation:${session.id}:arc:${universe.id}:v${universe.currentVersion}`;

    let arcInput: ArcCreationInput;
    try {
      const preparedData = await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId: "director.arc-request-prep.v1",
        context: {
          universeId: universe.id,
          universe: {
            name: universe.name,
            premise: universe.premise,
            tone: universe.tone,
            centralConflicts: universe.centralConflicts,
          },
          characters: characters.map((c) => ({ id: c.id, name: c.name, role: c.role })),
          brief: session.briefSummary,
        },
        schema: arcCreationInputSchema,
        schemaName: "arc_creation_input",
        maxTokens: 1000,
        temperature: 0.3,
      });
      arcInput = {
        ...preparedData,
        universeId: universe.id,
        idempotencyKey,
      };
    } catch {
      arcInput = inferArcInputFromUniverseAndBrief({
        universeId: universe.id,
        universeName: universe.name,
        universePremise: universe.premise,
        universeTone: universe.tone,
        centralConflicts: universe.centralConflicts,
        brief: session.briefSummary,
        characters: characters.map((c) => ({ id: c.id, name: c.name })),
        idempotencyKey,
      });
    }

    const created = await this.deps.uow.runInTransaction(async (tx) => {
      const freshSession = await tx.creationSessions.findById(session.id);
      if (!freshSession) return null;

      const existingArcRun = await tx.generationRuns.findByIdempotencyKey(idempotencyKey);
      if (existingArcRun) {
        return {
          run: existingArcRun,
          shouldEnqueue: existingArcRun.status === "queued",
        };
      }

      // Guard if session already has an arc generation run active
      if (freshSession.storyArcId && freshSession.activeGenerationRunId !== universeRun.id) {
        return null;
      }

      const storyArc = await tx.storyArcs.create({
        universeId: universe.id,
        name: arcInput.name ?? `${universe.name}: Story Arc 1`,
        synopsis: arcInput.concept,
        plan: {},
        autoGenerationConfig: {
          enabled: false,
          approvalPolicy: "review_required",
          defaultFormat: freshSession.briefSummary.requestedFormat,
          defaultDurationMinutes: freshSession.briefSummary.requestedDurationMinutes,
          maxPendingDrafts: 1,
        },
        status: "draft",
        currentVersion: 1,
      });

      const arcRun = await tx.generationRuns.create({
        userId: freshSession.userId,
        universeId: universe.id,
        storyArcId: storyArc.id,
        episodeId: null,
        workflowType: "arc",
        status: "queued",
        idempotencyKey,
        currentNode: null,
        input: arcInput,
        result: null,
        error: null,
        threadId: `run-${randomUUID()}`,
        checkpointRef: null,
        promptVersion: "arc.v1",
        modelMetadata: {},
        usage: null,
        startedAt: null,
        completedAt: null,
      });

      for (const t of [
        "world_foundation",
        "character_collection",
        "relationship_overview",
        "universe_summary",
      ] as const) {
        const latest = await tx.creationArtifacts.findLatestByType(freshSession.id, t);
        if (latest && latest.status !== "approved") {
          await tx.creationArtifacts.updateStatus(latest.id, "approved", "Universe canonicalized");
        }
      }

      await tx.creationSessions.update(
        freshSession.id,
        {
          storyArcId: storyArc.id,
          stage: "arc_building",
          activeGenerationRunId: arcRun.id,
        },
        freshSession.version,
      );

      await tx.creationMessages.create({
        sessionId: freshSession.id,
        role: "assistant",
        messageType: "status",
        content: `**${universe.name}** is now canonical. Next, I'm building your Story Arc and Episode Roadmap...`,
        structuredPayload: { generationRunId: arcRun.id, storyArcId: storyArc.id },
      });

      await tx.creationAnalytics.record({
        sessionId: freshSession.id,
        userId: freshSession.userId,
        eventName: "universe_approved",
        stage: "universe_review",
        artifactType: "universe_summary",
        metadata: { universeId: universe.id },
      });
      await tx.creationAnalytics.record({
        sessionId: freshSession.id,
        userId: freshSession.userId,
        eventName: "arc_workflow_started",
        stage: "arc_building",
        metadata: { generationRunId: arcRun.id, storyArcId: storyArc.id },
      });

      return { run: arcRun, shouldEnqueue: true };
    });

    if (created?.shouldEnqueue && this.deps.queues.arc) {
      await this.deps.queues.arc.add(
        "start",
        {
          runId: created.run.id,
          userId: session.userId,
          workflowType: "arc",
          idempotencyKey: created.run.idempotencyKey,
        },
        {
          jobId: buildGenerationJobId(created.run.id, "start"),
        },
      );
    }
  }

  private async ingestArcDraftIntoSession(
    session: CreationSessionEntity,
    run: GenerationRunEntity,
  ): Promise<void> {
    const rawPlan =
      run.result && typeof run.result === "object" && "draftPlan" in run.result
        ? run.result.draftPlan
        : null;
    const parsedPlan = storyArcPlanSchema.safeParse(rawPlan);
    if (!parsedPlan.success) return;
    const plan = parsedPlan.data;

    const storyArcId = run.storyArcId ?? session.storyArcId;
    const roadmapRows = storyArcId
      ? await this.deps.repos.storyArcs.listRoadmapItems(storyArcId)
      : [];

    const effectiveRoadmap =
      roadmapRows.length > 0
        ? roadmapRows.map((item) => ({
            id: item.id,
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
          }))
        : plan.roadmap;

    const arcArtifactContent = storyArcArtifactSchema.parse({
      storyArcId: storyArcId ?? undefined,
      name: plan.name,
      synopsis: plan.synopsis,
      centralConflict: plan.centralConflict,
      theme: plan.theme,
      tone: plan.tone,
      stakes: plan.stakes,
      mainDramaticQuestion: plan.mainDramaticQuestion,
      primaryAntagonists: plan.primaryAntagonists,
      secondaryAntagonists: plan.secondaryAntagonists,
      beginningState: plan.beginningState,
      middleState: plan.middleState,
      endState: plan.endState,
      phases: plan.phases,
      characterJourneys: plan.characterJourneys,
      milestones: plan.milestones,
      majorRevelations: plan.majorRevelations,
      unresolvedPlotThreads: plan.unresolvedPlotThreads,
    });

    const roadmapArtifactContent = episodeRoadmapArtifactSchema.parse({
      storyArcId: storyArcId ?? undefined,
      arcName: plan.name,
      items: effectiveRoadmap,
    });

    let summaryMessage = `Your Story Arc **${plan.name}** (${plan.phases.length} phases, ${effectiveRoadmap.length}-episode roadmap) is ready. Review the arc and Episode 1 hook, tweak any episode or milestone, or approve to generate Episode 1 automatically.`;
    try {
      const generated = await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId: "director.arc-review-summarizer.v1",
        context: {
          arc: arcArtifactContent,
          roadmap: roadmapArtifactContent.items.map((i) => ({
            sequence: i.sequence,
            title: i.title,
            premise: i.premise,
            endingType: i.endingType,
          })),
        },
        schema: reviewSummaryOutputSchema,
        schemaName: "arc_review_summary",
        maxTokens: 700,
        temperature: 0.3,
      });
      summaryMessage = generated.message;
    } catch {
      // Keep fallback
    }

    await this.deps.uow.runInTransaction(async (tx) => {
      const freshSession = await tx.creationSessions.findById(session.id);
      if (!freshSession || freshSession.stage !== "arc_building") return;

      const arcArtifact = await tx.creationArtifacts.createRevision({
        sessionId: session.id,
        artifactType: "story_arc",
        status: "in_review",
        source: "ai",
        title: `${plan.name} — Story Arc`,
        content: arcArtifactContent,
        changeSummary: `Generated from run ${run.id}`,
        linkedEntityType: "story_arc",
        linkedEntityId: storyArcId ?? null,
      });
      await tx.creationArtifacts.markPreviousSuperseded(session.id, "story_arc", arcArtifact.id);

      const roadmapArtifact = await tx.creationArtifacts.createRevision({
        sessionId: session.id,
        artifactType: "episode_roadmap",
        status: "in_review",
        source: "ai",
        title: `${plan.name} — Episode Roadmap`,
        content: roadmapArtifactContent,
        changeSummary: `Generated from run ${run.id}`,
        linkedEntityType: "story_arc",
        linkedEntityId: storyArcId ?? null,
      });
      await tx.creationArtifacts.markPreviousSuperseded(
        session.id,
        "episode_roadmap",
        roadmapArtifact.id,
      );

      await tx.creationSessions.update(
        freshSession.id,
        {
          storyArcId: storyArcId ?? freshSession.storyArcId,
          stage: "arc_review",
          activeArtifactId: arcArtifact.id,
        },
        freshSession.version,
      );

      await tx.creationMessages.create({
        sessionId: session.id,
        role: "assistant",
        messageType: "review_prompt",
        content: summaryMessage,
        structuredPayload: {
          stage: "arc_review",
          artifactId: arcArtifact.id,
          artifactType: "story_arc",
          roadmapArtifactId: roadmapArtifact.id,
        },
      });
    });
  }

  private async launchEpisodeAfterArcApproval(
    session: CreationSessionEntity,
    arcRun: GenerationRunEntity,
  ): Promise<void> {
    const storyArcId = arcRun.storyArcId ?? session.storyArcId;
    if (!storyArcId) return;
    const arc = await this.deps.repos.storyArcs.findById(storyArcId);
    if (!arc || arc.status !== "approved") return;

    const roadmapItems = await this.deps.repos.storyArcs.listRoadmapItems(arc.id);
    const firstItem = roadmapItems.find((item) => item.sequence === 1) ?? roadmapItems[0] ?? null;

    const idempotencyKey = `creation:${session.id}:ep1:${arc.id}:v${arc.currentVersion}`;
    const format = session.briefSummary.requestedFormat;
    const durationMinutes = session.briefSummary.requestedDurationMinutes;

    const created = await this.deps.uow.runInTransaction(async (tx) => {
      const freshSession = await tx.creationSessions.findById(session.id);
      if (!freshSession) return null;

      const existingEpRun = await tx.generationRuns.findByIdempotencyKey(idempotencyKey);
      if (existingEpRun) {
        return {
          run: existingEpRun,
          shouldEnqueue: existingEpRun.status === "queued",
        };
      }

      if (freshSession.episodeId && freshSession.activeGenerationRunId !== arcRun.id) {
        return null;
      }

      const episodeTitle = firstItem?.title ?? `${arc.name} — Episode 1`;
      const episodeSynopsis = firstItem?.premise ?? arc.synopsis;
      const episodePrompt = firstItem
        ? `${firstItem.premise} Objective: ${firstItem.objective}.${
            firstItem.requiredSetup.length > 0
              ? ` Required setup: ${firstItem.requiredSetup.join("; ")}.`
              : ""
          }`
        : `Write the opening episode for Story Arc "${arc.name}": ${arc.synopsis}. Establish the setting, central conflict, and protagonist stakes.`;

      const episode = await tx.episodes.create({
        universeId: arc.universeId,
        storyArcId: arc.id,
        roadmapItemId: firstItem?.id ?? null,
        type: "arc_dependent",
        title: episodeTitle,
        synopsis: episodeSynopsis,
        durationMinutes,
        narrationWordsPerMinute: 145,
        format,
        status: "draft",
        currentDraftVersion: 1,
        publishedVersionId: null,
      });

      if (firstItem && firstItem.status === "planned") {
        await tx.storyArcs.updateRoadmapItem(firstItem.id, { status: "generating" });
      }

      const epRun = await tx.generationRuns.create({
        userId: freshSession.userId,
        universeId: arc.universeId,
        storyArcId: arc.id,
        episodeId: episode.id,
        workflowType: "episode",
        status: "queued",
        idempotencyKey,
        currentNode: null,
        input: {
          universeId: arc.universeId,
          storyArcId: arc.id,
          roadmapItemId: firstItem?.id ?? null,
          episodeType: "arc_dependent",
          durationMinutes,
          narrationWordsPerMinute: 145,
          format,
          prompt: episodePrompt,
          focusCharacterIds: firstItem?.focusCharacterIds ?? [],
          ...(firstItem?.endingType ? { endingPreference: firstItem.endingType } : {}),
          contentConstraints: freshSession.briefSummary.userConstraints.slice(0, 8),
        },
        result: null,
        error: null,
        threadId: `run-${randomUUID()}`,
        checkpointRef: null,
        promptVersion: "episode.v1",
        modelMetadata: {},
        usage: null,
        startedAt: null,
        completedAt: null,
      });

      for (const t of ["story_arc", "episode_roadmap"] as const) {
        const latest = await tx.creationArtifacts.findLatestByType(freshSession.id, t);
        if (latest && latest.status !== "approved") {
          await tx.creationArtifacts.updateStatus(latest.id, "approved", "Story arc approved");
        }
      }

      await tx.creationSessions.update(
        freshSession.id,
        {
          storyArcId: arc.id,
          episodeId: episode.id,
          stage: "episode_building",
          activeGenerationRunId: epRun.id,
        },
        freshSession.version,
      );

      await tx.creationMessages.create({
        sessionId: freshSession.id,
        role: "assistant",
        messageType: "status",
        content: `Story Arc approved! Now automatically generating Episode 1 (**${episode.title}**, ${durationMinutes} min ${format.replace("_", " ")})...`,
        structuredPayload: {
          generationRunId: epRun.id,
          episodeId: episode.id,
        },
      });

      await tx.creationAnalytics.record({
        sessionId: freshSession.id,
        userId: freshSession.userId,
        eventName: "arc_approved",
        stage: "arc_review",
        artifactType: "story_arc",
        metadata: { storyArcId: arc.id },
      });
      await tx.creationAnalytics.record({
        sessionId: freshSession.id,
        userId: freshSession.userId,
        eventName: "episode_1_workflow_started",
        stage: "episode_building",
        metadata: { generationRunId: epRun.id, episodeId: episode.id },
      });

      return { run: epRun, shouldEnqueue: true };
    });

    if (created?.shouldEnqueue && this.deps.queues.episode) {
      await this.deps.queues.episode.add(
        "start",
        {
          runId: created.run.id,
          userId: session.userId,
          workflowType: "episode",
          idempotencyKey: created.run.idempotencyKey,
        },
        {
          jobId: buildGenerationJobId(created.run.id, "start"),
        },
      );
    }
  }

  private async ingestEpisodeDraftIntoSession(
    session: CreationSessionEntity,
    run: GenerationRunEntity,
  ): Promise<void> {
    const episodeId = run.episodeId ?? session.episodeId;
    if (!episodeId) return;

    const episode = await this.deps.repos.episodes.findById(episodeId);
    if (!episode) return;

    const version = await this.deps.repos.episodes.findVersionByNumber(
      episode.id,
      episode.currentDraftVersion,
    );
    if (!version) return;

    const proposals = await this.deps.repos.proposedChanges.listByEpisodeVersion(
      episode.id,
      version.id,
    );

    const draftArtifactContent = episodeDraftArtifactSchema.parse({
      episodeId: episode.id,
      draftVersion: episode.currentDraftVersion,
      title: episode.title,
      synopsis: episode.synopsis,
      format: episode.format,
      durationMinutes: episode.durationMinutes,
      status: episode.status,
      structuredContent: version.structuredContent,
      renderedContent: version.renderedContent,
      renderedEpisode: {
        format: episode.format,
        text: version.renderedContent,
        narrationWordCount: version.narrationWordCount,
        totalWordCount: version.wordCount,
        estimatedDurationMinutes: Math.max(
          1,
          Math.round((version.narrationWordCount / episode.narrationWordsPerMinute) * 10) / 10,
        ),
      },
      qualityEvaluation: version.qualityEvaluation,
      continuityReport: version.continuityReport,
      proposedMemoryChanges: proposals.map((p) => ({
        id: p.id,
        changeType: p.changeType,
        scope: p.scope,
        targetEntityType: p.targetEntityType,
        targetEntityId: p.targetEntityId ?? undefined,
        targetEntityLabel: p.targetEntityLabel ?? undefined,
        proposal: p.proposal,
        evidence: p.evidence,
        rationale: p.rationale,
        confidence: p.confidence,
        potentialConflicts: p.potentialConflicts,
        requiresUserApproval: p.requiresUserApproval,
        severity: p.severity,
      })),
    });

    const blockerCount = version.continuityReport?.blockerCount ?? 0;
    const warningCount = version.continuityReport?.warningCount ?? 0;
    let assistantMessage = `Episode draft **${episode.title}** (Draft v${episode.currentDraftVersion}) is ready for review! Quality score: ${version.qualityEvaluation?.overallScore ?? "N/A"}/10. Continuity: ${blockerCount} blockers, ${warningCount} warnings. There are ${proposals.length} proposed memory updates awaiting your explicit review before any canon changes are committed.`;

    try {
      const generated = await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId: "director.episode-review-assistant.v1",
        context: {
          episodeTitle: episode.title,
          synopsis: episode.synopsis,
          qualityEvaluation: version.qualityEvaluation,
          continuityReport: version.continuityReport,
          proposedMemoryChangeCount: proposals.length,
        },
        schema: reviewSummaryOutputSchema,
        schemaName: "episode_review_assistant",
        maxTokens: 700,
        temperature: 0.3,
      });
      assistantMessage = generated.message;
    } catch {
      // Keep deterministic fallback
    }

    await this.deps.uow.runInTransaction(async (tx) => {
      const freshSession = await tx.creationSessions.findById(session.id);
      if (!freshSession || freshSession.stage !== "episode_building") return;

      const epArtifact = await tx.creationArtifacts.createRevision({
        sessionId: session.id,
        artifactType: "episode_draft",
        status: "in_review",
        source: "ai",
        title: `${episode.title} (v${episode.currentDraftVersion})`,
        content: draftArtifactContent,
        changeSummary: `Generated from run ${run.id}`,
        linkedEntityType: "episode",
        linkedEntityId: episode.id,
      });
      await tx.creationArtifacts.markPreviousSuperseded(session.id, "episode_draft", epArtifact.id);

      await tx.creationSessions.update(
        freshSession.id,
        {
          episodeId: episode.id,
          stage: "episode_review",
          activeArtifactId: epArtifact.id,
        },
        freshSession.version,
      );

      await tx.creationMessages.create({
        sessionId: session.id,
        role: "assistant",
        messageType: "review_prompt",
        content: assistantMessage,
        structuredPayload: {
          stage: "episode_review",
          artifactId: epArtifact.id,
          artifactType: "episode_draft",
          episodeId: episode.id,
          draftVersion: episode.currentDraftVersion,
          proposalCount: proposals.length,
          blockerCount,
        },
      });
    });
  }

  private async finalizeApprovedEpisode(
    session: CreationSessionEntity,
    run: GenerationRunEntity,
  ): Promise<void> {
    const episodeId = run.episodeId ?? session.episodeId;
    if (!episodeId) return;

    await this.deps.uow.runInTransaction(async (tx) => {
      const freshSession = await tx.creationSessions.findById(session.id);
      if (!freshSession) return;
      if (freshSession.stage === "completed" || freshSession.stage === "story_director") {
        // Still make sure latest episode_draft is approved
        const latestEpArt = await tx.creationArtifacts.findLatestByType(
          session.id,
          "episode_draft",
        );
        if (latestEpArt && latestEpArt.status !== "approved") {
          await tx.creationArtifacts.updateStatus(
            latestEpArt.id,
            "approved",
            "Episode approved & published",
          );
        }
        return;
      }

      const episode = await tx.episodes.findById(episodeId);
      const latestEpArt = await tx.creationArtifacts.findLatestByType(session.id, "episode_draft");
      if (latestEpArt) {
        const updatedContent = {
          ...latestEpArt.content,
          status: episode?.status ?? "published",
        };
        const approvedArt = await tx.creationArtifacts.createRevision({
          sessionId: session.id,
          artifactType: "episode_draft",
          status: "approved",
          source: latestEpArt.source,
          title: latestEpArt.title,
          content: updatedContent,
          changeSummary: "Episode approved & published",
          linkedEntityType: "episode",
          linkedEntityId: episodeId,
        });
        await tx.creationArtifacts.markPreviousSuperseded(
          session.id,
          "episode_draft",
          approvedArt.id,
        );
      }

      const nextStage: CreationStage =
        freshSession.mode === "story_director" ? "story_director" : "completed";
      const nextStatus = freshSession.mode === "story_director" ? "active" : "completed";

      await tx.creationSessions.update(
        freshSession.id,
        {
          stage: nextStage,
          status: nextStatus,
        },
        freshSession.version,
      );

      await tx.creationMessages.create({
        sessionId: session.id,
        role: "assistant",
        messageType: "summary",
        content: `Your Universe, Story Arc, and Episode **${episode?.title ?? ""}** are approved and published! You can explore your Universe Home or keep directing right here (for example: "Create Episode 2").`,
        structuredPayload: {
          stage: nextStage,
          universeId: freshSession.universeId,
          storyArcId: freshSession.storyArcId,
          episodeId,
        },
      });

      if (freshSession.mode === "onboarding") {
        await tx.creationAnalytics.record({
          sessionId: session.id,
          userId: freshSession.userId,
          eventName: "episode_1_approved",
          stage: "completed",
          artifactType: "episode_draft",
          metadata: { episodeId },
        });
      }
    });
  }
}

interface TurnGraphState {
  sessionId: string;
  userId: string;
  messageId: string;
  userText: string;
  session: CreationSessionEntity | null;
  activeArtifact: CreationArtifactEntity | null;
  latestArtifacts: CreationArtifactEntity[];
  recentMessages: CreationMessageEntity[];
  intentResult: z.infer<typeof intentClassifierOutputSchema> | null;
  doneMessage: string | null;
}

/**
 * Executes conversational turns in Story Creation Studio via a bounded LangGraph StateGraph
 * checkpointed to PostgreSQL, delegating heavy generation & canonical mutations to existing workflows.
 */
export class CreativeDirectorOrchestrator {
  private readonly sessionService: CreationSessionService;
  private readonly workflowObserver: CreationWorkflowObserver;

  constructor(
    private readonly deps: {
      chatModel: ChatModelProvider;
      repos: RepositoryRegistry;
      uow: UnitOfWork;
      checkpointer: PostgresSaver;
      queues: CreationWorkflowQueues;
      logger: AppLogger;
    },
  ) {
    this.sessionService = new CreationSessionService(deps.uow);
    this.workflowObserver = new CreationWorkflowObserver(deps);
  }

  getObserver(): CreationWorkflowObserver {
    return this.workflowObserver;
  }

  async processTurn(payload: {
    sessionId: string;
    userId: string;
    messageId: string;
  }): Promise<{ stage: CreationStage; status: string }> {
    const TurnAnnotation = Annotation.Root({
      sessionId: Annotation<string>(),
      userId: Annotation<string>(),
      messageId: Annotation<string>(),
      userText: Annotation<string>({ reducer: (_p, n) => n, default: () => "" }),
      session: Annotation<CreationSessionEntity | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
      activeArtifact: Annotation<CreationArtifactEntity | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
      latestArtifacts: Annotation<CreationArtifactEntity[]>({
        reducer: (_p, n) => n,
        default: () => [],
      }),
      recentMessages: Annotation<CreationMessageEntity[]>({
        reducer: (_p, n) => n,
        default: () => [],
      }),
      intentResult: Annotation<z.infer<typeof intentClassifierOutputSchema> | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
      doneMessage: Annotation<string | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
    });

    const graph = new StateGraph(TurnAnnotation)
      .addNode("loadBoundedContext", async (state: TurnGraphState) => {
        const [session, message, latestArtifacts, recentMessages] = await Promise.all([
          this.deps.repos.creationSessions.findById(state.sessionId),
          this.deps.repos.creationMessages.findById(state.messageId),
          this.deps.repos.creationArtifacts.listLatestBySession(state.sessionId),
          this.deps.repos.creationMessages.listBySession(state.sessionId, {
            limit: 10,
            order: "desc",
          }),
        ]);
        if (!session || session.userId !== state.userId) {
          throw new UnrecoverableError("Creation session missing or unauthorized.");
        }
        const activeArtifact =
          latestArtifacts.find((a) => a.id === session.activeArtifactId) ??
          latestArtifacts.find((a) => a.status !== "superseded") ??
          null;

        return {
          session,
          userText: message?.content ?? "",
          activeArtifact,
          latestArtifacts,
          recentMessages: [...recentMessages].reverse(),
        };
      })
      .addNode("classifyIntent", async (state: TurnGraphState) => {
        const session = state.session;
        if (!session) {
          throw new UnrecoverableError("Session not loaded before intent classification.");
        }
        const text = state.userText;

        // Deterministic fast-paths for unambiguous commands before LLM classification
        const goBackTarget = detectGoBackTargetStage(text);
        if (goBackTarget) {
          return {
            intentResult: {
              intent: "go_back" as const,
              confidence: 1,
              goBackTargetStage: goBackTarget,
              delegatedDimensions: [],
              summaryForUser: `Returning to ${goBackTarget}.`,
            },
          };
        }
        if (isExplicitPauseText(text)) {
          return {
            intentResult: {
              intent: "pause" as const,
              confidence: 1,
              delegatedDimensions: [],
              summaryForUser: "Pausing creation session.",
            },
          };
        }
        if (isExplicitRetryText(text)) {
          return {
            intentResult: {
              intent: "retry" as const,
              confidence: 1,
              delegatedDimensions: [],
              summaryForUser: "Retrying paused generation workflow.",
            },
          };
        }
        if (text.trimStart().startsWith("[REQUEST_ALTERNATIVES]")) {
          return {
            intentResult: {
              intent: "request_alternatives" as const,
              confidence: 1,
              delegatedDimensions: [],
              summaryForUser: "Generating alternative directions.",
            },
          };
        }

        let classified: z.infer<typeof intentClassifierOutputSchema>;
        try {
          classified = await runStructuredPrompt({
            chatModel: this.deps.chatModel,
            promptId: "director.intent-classifier.v1",
            context: {
              stage: session.stage,
              mode: session.mode,
              activeArtifactType: state.activeArtifact?.artifactType ?? null,
              briefSummary: session.briefSummary,
              recentMessages: state.recentMessages.slice(-6).map((m) => ({
                role: m.role,
                content: m.content.slice(0, 500),
              })),
              userMessage: text,
            },
            schema: intentClassifierOutputSchema,
            schemaName: "director_intent_classification",
            maxTokens: 500,
            temperature: 0.1,
          });
        } catch {
          classified = {
            intent: session.stage === "idea_capture" ? "provide_idea" : "ask_question",
            confidence: 0.5,
            delegatedDimensions: [],
            summaryForUser: "Processing message.",
          };
        }

        // Guardrail: never let objection/question phrasing accidentally trigger approval
        if (classified.intent === "approve") {
          if (hasObjectionOrQuestionMarkers(text) || classified.confidence < 0.8) {
            classified = {
              ...classified,
              intent:
                text.includes("?") && !hasExplicitChangeMarkers(text)
                  ? "ask_question"
                  : "request_change",
            };
          }
        }
        // Guardrail: explicit /revise endpoint prefixes always indicate a revision request
        if (
          classified.intent === "ask_question" &&
          (text.trimStart().startsWith("[Section:") || text.trimStart().startsWith("[Item:"))
        ) {
          classified = { ...classified, intent: "request_change" };
        }
        // Guardrail: honor explicit approval phrasing on review stages when clean
        if (
          classified.intent !== "approve" &&
          isExplicitApprovalText(text) &&
          (session.stage.endsWith("_review") || session.stage.endsWith("_approval"))
        ) {
          classified = { ...classified, intent: "approve", confidence: 0.95 };
        }
        // Guardrail: honor delegation phrases
        if (isDelegationPhrase(text)) {
          classified = {
            ...classified,
            intent: "delegate_to_ai",
          };
        }

        return { intentResult: classified };
      })
      .addNode("executeDirectorTurn", async (state: TurnGraphState) => {
        const session = state.session;
        const intent = state.intentResult;
        if (!session || !intent) {
          throw new UnrecoverableError("Session or intent missing in executeDirectorTurn.");
        }
        const text = state.userText;

        if (intent.intent === "pause") {
          await this.sessionService.pauseSession(state.userId, session.id);
          return { doneMessage: "Paused" };
        }

        if (intent.intent === "retry") {
          const message = await this.handleRetry(session, state.userId);
          return { doneMessage: message };
        }

        if (intent.intent === "go_back") {
          const targetStage = intent.goBackTargetStage ?? "concept_review";
          const message = await this.handleGoBack(session, targetStage, state.latestArtifacts);
          return { doneMessage: message };
        }

        if (session.stage === "idea_capture") {
          const message = await this.handleIdeaCaptureTurn(
            session,
            state.recentMessages,
            text,
            intent.intent,
          );
          return { doneMessage: message };
        }

        if (session.stage === "completed" || session.stage === "story_director") {
          const message = await this.handleStoryDirectorTurn(
            session,
            text,
            state.recentMessages,
            state.latestArtifacts,
          );
          return { doneMessage: message };
        }

        if (intent.intent === "approve" && state.activeArtifact) {
          const message = await this.handleConversationalApproval(
            session,
            state.activeArtifact,
            text,
          );
          return { doneMessage: message };
        }

        if (intent.intent === "ask_question") {
          const message = await this.handleContextualQuestion(
            session,
            state.activeArtifact,
            state.recentMessages,
            text,
          );
          return { doneMessage: message };
        }

        if (
          (intent.intent === "request_change" ||
            intent.intent === "request_alternatives" ||
            intent.intent === "delegate_to_ai" ||
            intent.intent === "provide_idea" ||
            intent.intent === "answer_question") &&
          state.activeArtifact
        ) {
          const matchedTargetArtifact = intent.targetArtifactType
            ? state.latestArtifacts.find(
                (a) => a.artifactType === intent.targetArtifactType && a.status !== "superseded",
              )
            : undefined;
          const targetArtifact = matchedTargetArtifact ?? state.activeArtifact;

          const message = await this.handleArtifactRevisionTurn({
            session,
            artifact: targetArtifact,
            allArtifacts: state.latestArtifacts,
            recentMessages: state.recentMessages,
            feedback: text,
            requestAlternatives: intent.intent === "request_alternatives",
            targetSection: intent.targetSection,
            targetEntity: intent.targetEntityNameOrId,
          });
          return { doneMessage: message };
        }

        const fallbackReply = await this.handleContextualQuestion(
          session,
          state.activeArtifact,
          state.recentMessages,
          text,
        );
        return { doneMessage: fallbackReply };
      })
      .addEdge(START, "loadBoundedContext")
      .addEdge("loadBoundedContext", "classifyIntent")
      .addEdge("classifyIntent", "executeDirectorTurn")
      .addEdge("executeDirectorTurn", END)
      .compile({ checkpointer: this.deps.checkpointer });

    await graph.invoke(
      {
        sessionId: payload.sessionId,
        userId: payload.userId,
        messageId: payload.messageId,
      },
      {
        configurable: {
          thread_id: `creation-turn-${payload.sessionId}`,
        },
      },
    );

    const updated = await this.deps.repos.creationSessions.findById(payload.sessionId);
    return {
      stage: updated?.stage ?? "idea_capture",
      status: updated?.status ?? "active",
    };
  }

  private async handleIdeaCaptureTurn(
    session: CreationSessionEntity,
    recentMessages: CreationMessageEntity[],
    text: string,
    intent: UserIntent,
  ): Promise<string> {
    let extracted: z.infer<typeof ideaExtractorOutputSchema> = {
      subgenres: [],
      themes: [],
      explicitUserConstraints: [text],
      delegatedDimensions: isDelegationPhrase(text)
        ? ["genre", "tone", "protagonist", "setting"]
        : [],
      openQuestions: [],
    };

    try {
      extracted = await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId: "director.idea-extractor.v1",
        context: {
          currentBrief: session.briefSummary,
          recentMessages: recentMessages.slice(-6).map((m) => ({
            role: m.role,
            content: m.content,
          })),
          latestUserMessage: text,
        },
        schema: ideaExtractorOutputSchema,
        schemaName: "director_idea_extraction",
        maxTokens: 900,
        temperature: 0.2,
      });
    } catch {
      // Keep safe extraction fallback
    }

    const updatedBrief = mergeCreativeBrief(session.briefSummary, {
      titleHint: extracted.titleHint,
      premise: extracted.premise || session.briefSummary.premise || text,
      genre: extracted.genre,
      subgenres: extracted.subgenres,
      tone: extracted.tone,
      targetAudience: extracted.targetAudience,
      settingSummary: extracted.settingSummary,
      protagonistConcept: extracted.protagonistConcept,
      antagonistConcept: extracted.antagonistConcept,
      centralConflict: extracted.centralConflict,
      themes: extracted.themes,
      requestedFormat: extracted.requestedFormat,
      requestedDurationMinutes: extracted.requestedDurationMinutes,
      targetEpisodeCount: extracted.targetEpisodeCount,
      addUserConstraints:
        extracted.explicitUserConstraints.length > 0 ? extracted.explicitUserConstraints : [text],
      addDelegatedDimensions: extracted.delegatedDimensions,
      openQuestions: extracted.openQuestions,
    });

    const assistantQuestionsCount = recentMessages.filter(
      (m) => m.role === "assistant" && m.messageType === "question",
    ).length;

    let readyForConcept =
      intent === "delegate_to_ai" ||
      isDelegationPhrase(text) ||
      assistantQuestionsCount >= 1 ||
      !shouldCountAsSparselySpecified(updatedBrief, text);

    let gapQuestions: string[] = [];
    if (!readyForConcept) {
      try {
        const gapRes = await runStructuredPrompt({
          chatModel: this.deps.chatModel,
          promptId: "director.gap-analyzer.v1",
          context: {
            brief: updatedBrief,
            priorAssistantQuestions: assistantQuestionsCount,
            latestUserMessage: text,
          },
          schema: gapAnalyzerOutputSchema,
          schemaName: "director_gap_analysis",
          maxTokens: 500,
          temperature: 0.2,
        });
        readyForConcept = gapRes.readyForConcept || assistantQuestionsCount >= 1;
        gapQuestions = gapRes.questions.slice(0, 2);
      } catch {
        readyForConcept = true;
      }
    }

    if (!readyForConcept && gapQuestions.length > 0) {
      const briefWithQuestions = mergeCreativeBrief(updatedBrief, {
        openQuestions: gapQuestions,
      });
      const replyContent = `Great seed! Before I synthesize your Story Concept:\n${gapQuestions
        .map((q, idx) => `${idx + 1}. ${q}`)
        .join(
          "\n",
        )}\n\n(Or just say **"you decide"** and I'll lock in cohesive defaults and draft it right now.)`;

      await this.deps.uow.runInTransaction(async (tx) => {
        const fresh = await tx.creationSessions.findById(session.id);
        if (!fresh) return;
        await tx.creationSessions.update(
          fresh.id,
          { briefSummary: briefWithQuestions },
          fresh.version,
        );
        await tx.creationMessages.create({
          sessionId: fresh.id,
          role: "assistant",
          messageType: "question",
          content: replyContent,
          structuredPayload: { questions: gapQuestions },
        });
      });
      return replyContent;
    }

    // Synthesize initial Story Concept
    let generatedConcept: StoryConceptArtifact;
    let assistantMessage: string;

    try {
      const res = await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId: "director.concept-generator.v1",
        context: {
          brief: updatedBrief,
          latestUserMessage: text,
        },
        schema: conceptGenerationOutputSchema,
        schemaName: "director_story_concept",
        maxTokens: 1400,
        temperature: 0.4,
      });
      generatedConcept = res.concept;
      assistantMessage = res.assistantMessage;
    } catch {
      generatedConcept = storyConceptArtifactSchema.parse({
        title: updatedBrief.titleHint || "Untitled Echoes",
        logline: updatedBrief.premise || text,
        premise: updatedBrief.premise || text,
        genre: updatedBrief.genre || "Speculative Mystery",
        subgenres: updatedBrief.subgenres,
        tone: updatedBrief.tone || "Atmospheric and tense",
        targetAudience: updatedBrief.targetAudience,
        contentBoundaries: updatedBrief.contentBoundaries,
        settingHook: updatedBrief.settingSummary || "An atmospheric world shaped by your premise.",
        protagonistHook:
          updatedBrief.protagonistConcept || "A resourceful protagonist drawn into danger.",
        centralConflict:
          updatedBrief.centralConflict || "Uncovering a hidden truth before time runs out.",
        episode1Hook: "An unexpected anomaly forces the protagonist into action.",
        themes: updatedBrief.themes.length > 0 ? updatedBrief.themes : ["Truth", "Resilience"],
        targetFormat: updatedBrief.requestedFormat,
        targetDurationMinutes: updatedBrief.requestedDurationMinutes,
      });
      assistantMessage = `I've drafted the Story Concept for **${generatedConcept.title}**. Review it in the panel on the right — you can edit any section directly, ask for changes in chat, or approve it to generate the Universe.`;
    }

    const syncedBrief = mergeCreativeBrief(updatedBrief, {
      titleHint: generatedConcept.title,
      premise: generatedConcept.premise,
      genre: generatedConcept.genre,
      tone: generatedConcept.tone,
      centralConflict: generatedConcept.centralConflict,
      openQuestions: [],
    });

    await this.deps.uow.runInTransaction(async (tx) => {
      const fresh = await tx.creationSessions.findById(session.id);
      if (!fresh) return;
      const conceptArtifact = await tx.creationArtifacts.createRevision({
        sessionId: fresh.id,
        artifactType: "story_concept",
        status: "in_review",
        source: "ai",
        title: generatedConcept.title,
        content: generatedConcept,
        changeSummary: "Initial Story Concept draft",
      });
      await tx.creationArtifacts.markPreviousSuperseded(
        fresh.id,
        "story_concept",
        conceptArtifact.id,
      );
      await tx.creationSessions.update(
        fresh.id,
        {
          title: generatedConcept.title,
          stage: "concept_review",
          briefSummary: syncedBrief,
          activeArtifactId: conceptArtifact.id,
        },
        fresh.version,
      );
      await tx.creationMessages.create({
        sessionId: fresh.id,
        role: "assistant",
        messageType: "review_prompt",
        content: assistantMessage,
        structuredPayload: {
          stage: "concept_review",
          artifactId: conceptArtifact.id,
          artifactType: "story_concept",
        },
      });
    });

    return assistantMessage;
  }

  private async handleArtifactRevisionTurn(params: {
    session: CreationSessionEntity;
    artifact: CreationArtifactEntity;
    allArtifacts: CreationArtifactEntity[];
    recentMessages?: CreationMessageEntity[];
    feedback: string;
    requestAlternatives: boolean;
    targetSection?: string;
    targetEntity?: string;
  }): Promise<string> {
    const {
      session,
      artifact,
      allArtifacts,
      recentMessages = [],
      feedback,
      requestAlternatives,
      targetSection,
      targetEntity,
    } = params;

    // For substantial episode regeneration feedback, delegate directly to EpisodeWorkflowExecutor!
    if (
      artifact.artifactType === "episode_draft" &&
      session.episodeId &&
      session.activeGenerationRunId &&
      isSubstantialEpisodeRewriteFeedback(feedback)
    ) {
      const epDraft = episodeDraftArtifactSchema.parse(artifact.content);
      const episode = await this.deps.repos.episodes.findById(session.episodeId);
      const run = await this.deps.repos.generationRuns.findById(session.activeGenerationRunId);
      if (episode && run && run.workflowType === "episode" && run.status === "awaiting_review") {
        const nextFormat = feedback.toLowerCase().includes("screenplay")
          ? ("screenplay" as const)
          : feedback.toLowerCase().includes("prose")
            ? ("prose" as const)
            : undefined;

        await this.deps.uow.runInTransaction(async (tx) => {
          const freshSession = await tx.creationSessions.findById(session.id);
          if (!freshSession) return;
          await tx.creationArtifacts.updateStatus(
            artifact.id,
            "revision_requested",
            `Regenerate requested: ${feedback}`,
          );
          await tx.creationSessions.update(
            freshSession.id,
            { stage: "episode_building" },
            freshSession.version,
          );
          await tx.creationMessages.create({
            sessionId: freshSession.id,
            role: "assistant",
            messageType: "status",
            content: `Applying your direction ("${feedback}") — regenerating the Episode draft cleanly without losing your Universe or Arc canon...`,
            structuredPayload: { generationRunId: run.id },
          });
          await tx.creationAnalytics.record({
            sessionId: freshSession.id,
            userId: freshSession.userId,
            eventName: "revision_requested",
            stage: freshSession.stage,
            artifactType: "episode_draft",
            metadata: { mode: "regenerate" },
          });
        });

        if (this.deps.queues.episode) {
          await this.deps.queues.episode.add(
            "resume",
            {
              runId: run.id,
              userId: session.userId,
              workflowType: "episode",
              idempotencyKey: run.idempotencyKey,
              resumeData: {
                decision: "regenerate",
                userId: session.userId,
                expectedVersion: epDraft.draftVersion,
                regeneratePrompt: feedback,
                ...(nextFormat ? { regenerateFormat: nextFormat } : {}),
                comment: feedback,
              },
            },
            {
              jobId: buildGenerationJobId(run.id, "resume"),
            },
          );
        }
        return "Regenerating Episode draft with your feedback.";
      }
    }

    // Targeted patch-based revision without full workflow regeneration
    const promptKey: PromptKey =
      artifact.artifactType === "story_concept" && requestAlternatives
        ? "director.concept-reviser.v1"
        : "director.feedback-to-patch.v1";

    const recentContext = recentMessages.slice(-4).map((m) => ({
      role: m.role,
      content: m.content.slice(0, 400),
    }));

    const patchPlan = await this.generateRevisionPatchPlan({
      promptKey,
      session,
      artifact,
      recentContext,
      feedback,
      requestAlternatives,
      targetSection,
      targetEntity,
    });

    if (patchPlan.patches.length === 0) {
      return this.postAssistantTextReply(session.id, patchPlan.summary);
    }

    const applied = await this.applyRevisionPatchesWithRecovery({
      session,
      artifact,
      promptKey,
      patchPlan,
      recentContext,
      feedback,
      targetSection,
      targetEntity,
    });
    if (!applied.ok) {
      return this.postAssistantTextReply(session.id, applied.reply);
    }

    const { patched, summary } = applied;

    // If a character was patched, also verify relationship_overview remains coherent
    if (artifact.artifactType === "character_collection") {
      const relArtifact = allArtifacts.find(
        (a) => a.artifactType === "relationship_overview" && a.status !== "superseded",
      );
      if (relArtifact) {
        const updatedChars = characterCollectionArtifactSchema.parse(patched.artifact.content);
        const charNames = new Set(updatedChars.characters.map((c) => c.id));
        const rels = relationshipOverviewArtifactSchema.parse(relArtifact.content);
        const validRels = rels.relationships.filter(
          (r) => charNames.has(r.sourceCharacterId) && charNames.has(r.targetCharacterId),
        );
        if (validRels.length !== rels.relationships.length) {
          await this.sessionService.patchArtifact(session.userId, session.id, relArtifact.id, {
            expectedRevision: relArtifact.revision,
            content: {
              ...relArtifact.content,
              relationships: validRels,
              summary: "Updated relationships to match cast revisions.",
            },
            changeSummary: "Pruned dangling relationships after character revision",
          });
        }
      }
    }

    await this.deps.uow.runInTransaction(async (tx) => {
      await tx.creationAnalytics.record({
        sessionId: session.id,
        userId: session.userId,
        eventName: "revision_requested",
        stage: session.stage,
        artifactType: artifact.artifactType,
        metadata: { revision: patched.artifact.revision },
      });
      await tx.creationMessages.create({
        sessionId: session.id,
        role: "assistant",
        messageType: "review_prompt",
        content: summary,
        structuredPayload: {
          stage: patched.session.stage,
          artifactId: patched.artifact.id,
          artifactType: patched.artifact.artifactType,
          revision: patched.artifact.revision,
        },
      });
    });

    return summary;
  }

  private async postAssistantTextReply(sessionId: string, messageText: string): Promise<string> {
    await this.deps.uow.runInTransaction(async (tx) => {
      await tx.creationMessages.create({
        sessionId,
        role: "assistant",
        messageType: "text",
        content: messageText,
      });
    });
    return messageText;
  }

  private async runConceptReviserPatchPlan(params: {
    session: CreationSessionEntity;
    artifact: CreationArtifactEntity;
    recentContext: Array<{ role: string; content: string }>;
    feedback: string;
    requestAlternatives: boolean;
    priorPatchError?: string;
    schemaName: string;
    temperature: number;
  }): Promise<z.infer<typeof feedbackToPatchOutputSchema>> {
    const conceptRes = await runStructuredPrompt({
      chatModel: this.deps.chatModel,
      promptId: "director.concept-reviser.v1",
      context: {
        currentConcept: params.artifact.content,
        brief: params.session.briefSummary,
        recentMessages: params.recentContext,
        feedback: params.feedback,
        requestAlternatives: params.requestAlternatives,
        ...(params.priorPatchError ? { priorPatchError: params.priorPatchError } : {}),
      },
      schema: conceptGenerationOutputSchema,
      schemaName: params.schemaName,
      maxTokens: 1200,
      temperature: params.temperature,
    });
    const diffPatches = buildConceptDiffPatches({
      baseRevision: params.artifact.revision,
      currentContent: params.artifact.content,
      revisedConcept: conceptRes.concept,
    });
    const summaryWithAlternatives =
      diffPatches.length === 0 && conceptRes.alternatives.length > 0
        ? [
            conceptRes.assistantMessage,
            ...conceptRes.alternatives.map((alt, idx) => `${idx + 1}. ${alt}`),
          ].join("\n")
        : conceptRes.assistantMessage;
    return {
      patches: diffPatches,
      summary: summaryWithAlternatives,
      needsFullRegenerate: false,
    };
  }

  private async generateRevisionPatchPlan(params: {
    promptKey: PromptKey;
    session: CreationSessionEntity;
    artifact: CreationArtifactEntity;
    recentContext: Array<{ role: string; content: string }>;
    feedback: string;
    requestAlternatives: boolean;
    targetSection?: string;
    targetEntity?: string;
  }): Promise<z.infer<typeof feedbackToPatchOutputSchema>> {
    const {
      promptKey,
      session,
      artifact,
      recentContext,
      feedback,
      requestAlternatives,
      targetSection,
      targetEntity,
    } = params;

    if (promptKey === "director.concept-reviser.v1") {
      try {
        return await this.runConceptReviserPatchPlan({
          session,
          artifact,
          recentContext,
          feedback,
          requestAlternatives,
          schemaName: "director_concept_alternatives",
          temperature: 0.45,
        });
      } catch {
        return {
          patches: [],
          summary: `Here are fresh angles based on "${feedback}":\n1. Raise immediate personal stakes for the protagonist.\n2. Introduce a ticking countdown tied directly to the setting.\nLet me know which angle you'd like me to lock in.`,
          needsFullRegenerate: false,
        };
      }
    }

    try {
      return await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId: promptKey,
        context: {
          artifactType: artifact.artifactType,
          baseRevision: artifact.revision,
          artifactContent: artifact.content,
          brief: session.briefSummary,
          recentMessages: recentContext,
          feedback,
          targetSection,
          targetEntity,
        },
        schema: feedbackToPatchOutputSchema,
        schemaName: "director_artifact_patches",
        maxTokens: 1400,
        temperature: 0.25,
      });
    } catch (err) {
      this.deps.logger.warn(
        {
          err: err instanceof Error ? err.message : String(err),
          promptKey,
          artifactType: artifact.artifactType,
        },
        "creative_director_feedback_to_patch_failed",
      );
      return {
        patches: [],
        summary: `I noted your feedback ("${feedback}") on **${artifact.title}**, though I couldn't map it automatically to a field patch. You can edit any field directly in the preview panel or specify the exact section/character to update.`,
        needsFullRegenerate: false,
      };
    }
  }

  private async applyRevisionPatchesWithRecovery(params: {
    session: CreationSessionEntity;
    artifact: CreationArtifactEntity;
    promptKey: PromptKey;
    patchPlan: z.infer<typeof feedbackToPatchOutputSchema>;
    recentContext: Array<{ role: string; content: string }>;
    feedback: string;
    targetSection?: string;
    targetEntity?: string;
  }): Promise<
    | {
        ok: true;
        patched: Awaited<ReturnType<CreationSessionService["patchArtifact"]>>;
        summary: string;
      }
    | { ok: false; reply: string }
  > {
    const {
      session,
      artifact,
      promptKey,
      patchPlan,
      recentContext,
      feedback,
      targetSection,
      targetEntity,
    } = params;

    // Normalize targetArtifactType & baseRevision so CreationSessionService.patchArtifact
    // keeps downstream draft entities (Universe, StoryArc, Roadmap, EpisodeVersion) synced.
    const normalizePatches = (items: ArtifactPatch[]): ArtifactPatch[] =>
      items.map((patchItem) => ({
        targetArtifactType: artifact.artifactType,
        baseRevision: artifact.revision,
        operation: patchItem.operation,
        path: patchItem.path,
        value: patchItem.value,
        reason: patchItem.reason,
        affectedFields: patchItem.affectedFields,
      }));

    const normalizedPatches = normalizePatches(patchPlan.patches);

    try {
      const patched = await this.sessionService.patchArtifact(
        session.userId,
        session.id,
        artifact.id,
        {
          expectedRevision: artifact.revision,
          patches: normalizedPatches,
          changeSummary: patchPlan.summary,
        },
      );
      return { ok: true, patched, summary: patchPlan.summary };
    } catch (patchErr) {
      if (!(patchErr instanceof ValidationError)) {
        this.deps.logger.warn(
          {
            err: patchErr instanceof Error ? patchErr.message : String(patchErr),
            artifactType: artifact.artifactType,
          },
          "creative_director_patch_apply_failed",
        );
        const reply =
          patchErr instanceof ConflictError && patchErr.code === "STALE_VERSION"
            ? `**${artifact.title}** was updated while I was preparing that revision. Please resend your feedback so I can apply it to the latest revision.`
            : `I couldn't apply that revision to **${artifact.title}** right now. Please try again or edit directly in the preview panel.`;
        return { ok: false, reply };
      }

      this.deps.logger.warn(
        {
          err: patchErr.message,
          artifactType: artifact.artifactType,
          patchPaths: normalizedPatches.map((p) => p.path),
        },
        "creative_director_patch_validation_retry",
      );

      try {
        const recoveredPlan =
          artifact.artifactType === "story_concept" && promptKey === "director.feedback-to-patch.v1"
            ? await this.runConceptReviserPatchPlan({
                session,
                artifact,
                recentContext,
                feedback,
                requestAlternatives: false,
                priorPatchError: patchErr.message,
                schemaName: "director_concept_revision_fallback",
                temperature: 0.35,
              })
            : await runStructuredPrompt({
                chatModel: this.deps.chatModel,
                promptId: "director.feedback-to-patch.v1",
                context: {
                  artifactType: artifact.artifactType,
                  baseRevision: artifact.revision,
                  artifactContent: artifact.content,
                  brief: session.briefSummary,
                  recentMessages: recentContext,
                  feedback,
                  targetSection,
                  targetEntity,
                  previousValidationError: patchErr.message,
                  invalidPatches: normalizedPatches,
                },
                schema: feedbackToPatchOutputSchema,
                schemaName: "director_artifact_patches_repair",
                maxTokens: 1400,
                temperature: 0.15,
              });

        if (recoveredPlan.patches.length === 0) {
          return { ok: false, reply: recoveredPlan.summary };
        }

        const patched = await this.sessionService.patchArtifact(
          session.userId,
          session.id,
          artifact.id,
          {
            expectedRevision: artifact.revision,
            patches: normalizePatches(recoveredPlan.patches),
            changeSummary: recoveredPlan.summary,
          },
        );
        return { ok: true, patched, summary: recoveredPlan.summary };
      } catch (recoveryErr) {
        this.deps.logger.warn(
          {
            err: recoveryErr instanceof Error ? recoveryErr.message : String(recoveryErr),
            artifactType: artifact.artifactType,
          },
          "creative_director_patch_apply_failed",
        );
        return {
          ok: false,
          reply: `I noted your feedback ("${feedback}") on **${artifact.title}**, though I couldn't apply the update cleanly automatically. You can edit any field directly in the preview panel or name the exact section to revise.`,
        };
      }
    }
  }

  private async handleConversationalApproval(
    session: CreationSessionEntity,
    artifact: CreationArtifactEntity,
    text: string,
  ): Promise<string> {
    try {
      const resolution = validateApprovalGate({
        session,
        artifact,
        userId: session.userId,
        expectedRevision: artifact.revision,
        intent: "approve",
      });

      if (resolution.approvalKind === "concept") {
        await this.workflowObserver.dispatchConceptApprovalUniverseWorkflow({
          sessionId: session.id,
          userId: session.userId,
          conceptArtifact: artifact,
          comment: text,
        });
        return "Concept approved and Universe generation queued.";
      }

      if (resolution.approvalKind === "universe_section") {
        const nextArtifact = await this.deps.uow.runInTransaction(async (tx) => {
          const fresh = await tx.creationSessions.findById(session.id);
          if (!fresh) return null;
          for (const type of resolution.artifactsToApprove) {
            const art = await tx.creationArtifacts.findLatestByType(fresh.id, type);
            if (art) {
              await tx.creationArtifacts.updateStatus(art.id, "approved", "Approved by creator");
            }
          }
          const targetArt = resolution.nextActiveArtifactType
            ? await tx.creationArtifacts.findLatestByType(
                fresh.id,
                resolution.nextActiveArtifactType,
              )
            : null;
          await tx.creationSessions.update(
            fresh.id,
            {
              stage: resolution.nextStage,
              ...(targetArt ? { activeArtifactId: targetArt.id } : {}),
            },
            fresh.version,
          );
          await tx.creationMessages.create({
            sessionId: fresh.id,
            role: "assistant",
            messageType: "review_prompt",
            content:
              resolution.nextStage === "character_review"
                ? "World Foundation approved! Next, review your Cast & Character Relationships in the preview panel."
                : "Cast & Relationships approved! Here is your final Universe Summary — approve to lock canon and launch Story Arc planning.",
            structuredPayload: {
              stage: resolution.nextStage,
              artifactId: targetArt?.id ?? null,
              artifactType: targetArt?.artifactType ?? null,
            },
          });
          return targetArt;
        });
        return nextArtifact ? `Advanced to ${resolution.nextStage}.` : "Advanced stage.";
      }

      if (resolution.approvalKind === "universe_final") {
        const universe = session.universeId
          ? await this.deps.repos.universes.findById(session.universeId)
          : null;
        const run = session.activeGenerationRunId
          ? await this.deps.repos.generationRuns.findById(session.activeGenerationRunId)
          : null;
        if (!universe || !run || run.workflowType !== "universe") {
          return "Universe generation run is not ready for approval.";
        }
        await this.deps.uow.runInTransaction(async (tx) => {
          const fresh = await tx.creationSessions.findById(session.id);
          if (!fresh) return;
          await tx.creationSessions.update(fresh.id, { stage: "universe_approval" }, fresh.version);
          await tx.creationMessages.create({
            sessionId: fresh.id,
            role: "assistant",
            messageType: "status",
            content: "Finalizing canonical Universe approval and preparing Story Arc planning...",
          });
        });
        if (this.deps.queues.universe) {
          await this.deps.queues.universe.add(
            "resume",
            {
              runId: run.id,
              userId: session.userId,
              workflowType: "universe",
              idempotencyKey: run.idempotencyKey,
              resumeData: {
                decision: "approve",
                userId: session.userId,
                expectedVersion: universe.currentVersion,
              },
            },
            {
              jobId: buildGenerationJobId(run.id, "resume"),
            },
          );
        }
        return "Universe approval dispatched.";
      }

      if (resolution.approvalKind === "arc_final") {
        const arc = session.storyArcId
          ? await this.deps.repos.storyArcs.findById(session.storyArcId)
          : null;
        const run = session.activeGenerationRunId
          ? await this.deps.repos.generationRuns.findById(session.activeGenerationRunId)
          : null;
        if (!arc || !run || run.workflowType !== "arc") {
          return "Story Arc generation run is not ready for approval.";
        }
        await this.deps.uow.runInTransaction(async (tx) => {
          const fresh = await tx.creationSessions.findById(session.id);
          if (!fresh) return;
          await tx.creationSessions.update(fresh.id, { stage: "arc_approval" }, fresh.version);
          await tx.creationMessages.create({
            sessionId: fresh.id,
            role: "assistant",
            messageType: "status",
            content: "Finalizing Story Arc approval and launching Episode 1 generation...",
          });
        });
        if (this.deps.queues.arc) {
          await this.deps.queues.arc.add(
            "resume",
            {
              runId: run.id,
              userId: session.userId,
              workflowType: "arc",
              idempotencyKey: run.idempotencyKey,
              resumeData: {
                decision: "approve",
                userId: session.userId,
                expectedVersion: arc.currentVersion,
              },
            },
            {
              jobId: buildGenerationJobId(run.id, "resume"),
            },
          );
        }
        return "Arc approval dispatched.";
      }

      // episode_final via chat
      const epDraft = episodeDraftArtifactSchema.parse(artifact.content);
      const blockerCount = epDraft.continuityReport?.blockerCount ?? 0;
      if (blockerCount > 0) {
        const msg = `Cannot approve Episode "${epDraft.title}" yet because there ${blockerCount === 1 ? "is" : "are"} ${blockerCount} unresolved continuity blocker(s). Please revise or resolve them first.`;
        await this.deps.uow.runInTransaction(async (tx) => {
          await tx.creationMessages.create({
            sessionId: session.id,
            role: "assistant",
            messageType: "review_prompt",
            content: msg,
          });
        });
        return msg;
      }

      const episode = session.episodeId
        ? await this.deps.repos.episodes.findById(session.episodeId)
        : null;
      const run = session.activeGenerationRunId
        ? await this.deps.repos.generationRuns.findById(session.activeGenerationRunId)
        : null;

      if (!episode || !run || run.workflowType !== "episode") {
        return "Episode run is not ready for approval.";
      }

      await this.deps.uow.runInTransaction(async (tx) => {
        const fresh = await tx.creationSessions.findById(session.id);
        if (!fresh) return;
        await tx.creationSessions.update(fresh.id, { stage: "episode_approval" }, fresh.version);
        await tx.creationMessages.create({
          sessionId: fresh.id,
          role: "assistant",
          messageType: "status",
          content:
            "Approving Episode draft (keeping unapproved memory proposals pending until you review them explicitly)...",
        });
      });

      if (this.deps.queues.episode) {
        await this.deps.queues.episode.add(
          "resume",
          {
            runId: run.id,
            userId: session.userId,
            workflowType: "episode",
            idempotencyKey: run.idempotencyKey,
            resumeData: {
              decision: "approve",
              userId: session.userId,
              expectedVersion: episode.currentDraftVersion,
              approvedProposalIds: [],
              rejectedProposalIds: [],
              intentionalWarningNotes: {},
              comment: text,
            },
          },
          {
            jobId: buildGenerationJobId(run.id, "resume"),
          },
        );
      }
      return "Episode approval dispatched.";
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "Could not approve this stage right now.";
      await this.deps.uow.runInTransaction(async (tx) => {
        await tx.creationMessages.create({
          sessionId: session.id,
          role: "assistant",
          messageType: "error",
          content: msg,
        });
      });
      return msg;
    }
  }

  private async handleGoBack(
    session: CreationSessionEntity,
    targetStage: CreationStage,
    latestArtifacts: CreationArtifactEntity[],
  ): Promise<string> {
    if (!isValidStageTransition(session.stage, targetStage)) {
      const msg = `Cannot jump directly from '${session.stage}' to '${targetStage}'. Use the review steps in order or edit the active artifact directly.`;
      await this.deps.uow.runInTransaction(async (tx) => {
        await tx.creationMessages.create({
          sessionId: session.id,
          role: "assistant",
          messageType: "text",
          content: msg,
        });
      });
      return msg;
    }

    const typeByStage: Partial<Record<CreationStage, CreationArtifactType>> = {
      concept_review: "story_concept",
      world_foundation_review: "world_foundation",
      character_review: "character_collection",
      universe_review: "universe_summary",
      arc_review: "story_arc",
      episode_review: "episode_draft",
    };
    const desiredType = typeByStage[targetStage];
    const targetArtifact = desiredType
      ? (latestArtifacts.find((a) => a.artifactType === desiredType) ?? null)
      : null;

    await this.deps.uow.runInTransaction(async (tx) => {
      const fresh = await tx.creationSessions.findById(session.id);
      if (!fresh) return;
      await tx.creationSessions.update(
        fresh.id,
        {
          stage: targetStage,
          ...(targetArtifact ? { activeArtifactId: targetArtifact.id } : {}),
        },
        fresh.version,
      );
      await tx.creationMessages.create({
        sessionId: fresh.id,
        role: "assistant",
        messageType: "review_prompt",
        content: `Switched back to **${targetStage.replace(/_/g, " ")}**. Let me know what adjustments you'd like here.`,
        structuredPayload: {
          stage: targetStage,
          artifactId: targetArtifact?.id ?? null,
        },
      });
    });

    return `Moved back to ${targetStage}.`;
  }

  private async handleRetry(session: CreationSessionEntity, userId: string): Promise<string> {
    if (!session.activeGenerationRunId) {
      const msg = "There is no failed workflow step to retry right now.";
      await this.deps.uow.runInTransaction(async (tx) => {
        await tx.creationMessages.create({
          sessionId: session.id,
          role: "assistant",
          messageType: "text",
          content: msg,
        });
      });
      return msg;
    }

    const run = await this.deps.repos.generationRuns.findById(session.activeGenerationRunId);
    if (!run || run.status !== "failed") {
      const msg = "The active workflow step is not in a failed state.";
      await this.deps.uow.runInTransaction(async (tx) => {
        await tx.creationMessages.create({
          sessionId: session.id,
          role: "assistant",
          messageType: "text",
          content: msg,
        });
      });
      return msg;
    }

    const retryRun = await this.deps.uow.runInTransaction(async (tx) => {
      const freshSession = await tx.creationSessions.findById(session.id);
      if (!freshSession) return null;

      const createdRun = await tx.generationRuns.create({
        userId,
        universeId: run.universeId,
        storyArcId: run.storyArcId,
        episodeId: run.episodeId,
        workflowType: run.workflowType,
        status: "queued",
        idempotencyKey: `${run.idempotencyKey}:retry:${computeRequestFingerprint({ runId: run.id, ts: Date.now() }).slice(0, 8)}`,
        currentNode: null,
        input: run.input,
        result: null,
        error: null,
        threadId: `run-${randomUUID()}`,
        checkpointRef: null,
        promptVersion: run.promptVersion,
        modelMetadata: {},
        usage: null,
        startedAt: null,
        completedAt: null,
      });

      const buildingStage: CreationStage =
        run.workflowType === "universe"
          ? "universe_building"
          : run.workflowType === "arc"
            ? "arc_building"
            : "episode_building";

      await tx.creationSessions.update(
        freshSession.id,
        {
          stage: buildingStage,
          activeGenerationRunId: createdRun.id,
        },
        freshSession.version,
      );

      await tx.creationMessages.create({
        sessionId: freshSession.id,
        role: "assistant",
        messageType: "status",
        content: `Retrying the ${run.workflowType} generation workflow cleanly...`,
        structuredPayload: { generationRunId: createdRun.id },
      });

      return createdRun;
    });

    if (retryRun) {
      const queue =
        retryRun.workflowType === "universe"
          ? this.deps.queues.universe
          : retryRun.workflowType === "arc"
            ? this.deps.queues.arc
            : this.deps.queues.episode;
      if (queue) {
        await queue.add(
          "start",
          {
            runId: retryRun.id,
            userId,
            workflowType: retryRun.workflowType,
            idempotencyKey: retryRun.idempotencyKey,
          },
          {
            jobId: buildGenerationJobId(retryRun.id, "start"),
          },
        );
      }
    }

    return "Retry started.";
  }

  private async handleContextualQuestion(
    session: CreationSessionEntity,
    activeArtifact: CreationArtifactEntity | null,
    recentMessages: CreationMessageEntity[],
    question: string,
  ): Promise<string> {
    let reply =
      "Review the artifact panel on the right, share any edits you'd like me to apply, or approve when you're ready to move forward.";
    try {
      const generated = await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId: "director.story-director.v1",
        context: {
          stage: session.stage,
          mode: session.mode,
          brief: session.briefSummary,
          activeArtifact: activeArtifact
            ? {
                type: activeArtifact.artifactType,
                title: activeArtifact.title,
                revision: activeArtifact.revision,
                summaryKeys: Object.keys(activeArtifact.content).slice(0, 15),
                content: activeArtifact.content,
              }
            : null,
          recentMessages: recentMessages.slice(-6).map((m) => ({
            role: m.role,
            content: m.content.slice(0, 400),
          })),
          userMessage: question,
        },
        schema: storyDirectorReplyOutputSchema,
        schemaName: "story_director_reply",
        maxTokens: 900,
        temperature: 0.35,
      });
      reply = generated.reply;
    } catch {
      // Keep fallback
    }

    await this.deps.uow.runInTransaction(async (tx) => {
      await tx.creationMessages.create({
        sessionId: session.id,
        role: "assistant",
        messageType: "text",
        content: reply,
      });
    });

    return reply;
  }

  private async handleStoryDirectorTurn(
    session: CreationSessionEntity,
    text: string,
    recentMessages: CreationMessageEntity[],
    latestArtifacts: CreationArtifactEntity[],
  ): Promise<string> {
    if (!session.universeId) {
      return this.handleContextualQuestion(session, null, recentMessages, text);
    }

    const [universe, characters, arcs, episodesPage] = await Promise.all([
      this.deps.repos.universes.findById(session.universeId),
      this.deps.repos.characters.listAllByUniverse(session.universeId),
      this.deps.repos.storyArcs.listByUniverse(session.universeId, { limit: 10 }),
      this.deps.repos.episodes.listByUniverse(session.universeId, { limit: 15 }),
    ]);
    if (!universe) {
      return this.handleContextualQuestion(session, null, recentMessages, text);
    }

    const activeArc =
      (session.storyArcId
        ? arcs.items.find((a) => a.id === session.storyArcId)
        : arcs.items.find((a) => a.status === "approved" || a.status === "active")) ?? null;

    const roadmap = activeArc ? await this.deps.repos.storyArcs.listRoadmapItems(activeArc.id) : [];
    const nextPlannedRoadmapItem =
      roadmap.find(
        (r) =>
          (r.status === "planned" || r.status === "ready") &&
          !episodesPage.items.some((e) => e.roadmapItemId === r.id),
      ) ?? null;

    let directive: z.infer<typeof storyDirectorReplyOutputSchema>;
    const lower = text.toLowerCase();
    const obviousNextEpisode =
      /\b(next episode|episode \d+|create episode|generate episode|write episode|focus episode|continue the story)\b/.test(
        lower,
      );
    const obviousNewArc = /\b(new arc|next arc|season 2|start an arc)\b/.test(lower);

    try {
      directive = await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId: "director.story-director.v1",
        context: {
          mode: "story_director",
          universe: {
            id: universe.id,
            name: universe.name,
            premise: universe.premise,
            tone: universe.tone,
            centralConflicts: universe.centralConflicts,
          },
          characters: characters.map((c) => ({ id: c.id, name: c.name, role: c.role })),
          activeArc: activeArc
            ? { id: activeArc.id, name: activeArc.name, synopsis: activeArc.synopsis }
            : null,
          nextPlannedRoadmapItem: nextPlannedRoadmapItem
            ? {
                id: nextPlannedRoadmapItem.id,
                sequence: nextPlannedRoadmapItem.sequence,
                title: nextPlannedRoadmapItem.title,
                premise: nextPlannedRoadmapItem.premise,
              }
            : null,
          existingEpisodes: episodesPage.items.map((e) => ({
            id: e.id,
            title: e.title,
            status: e.status,
          })),
          recentMessages: recentMessages.slice(-6).map((m) => ({
            role: m.role,
            content: m.content.slice(0, 400),
          })),
          userMessage: text,
        },
        schema: storyDirectorReplyOutputSchema,
        schemaName: "story_director_command",
        maxTokens: 1100,
        temperature: 0.3,
      });
    } catch {
      directive = {
        reply: obviousNextEpisode
          ? "Launching the next Episode generation draft now."
          : obviousNewArc
            ? "Starting a new Story Arc plan."
            : "Here's where things stand in your Universe.",
        actionType: obviousNextEpisode
          ? "create_next_episode"
          : obviousNewArc
            ? "start_new_arc"
            : "answer",
        focusCharacterNamesOrIds: [],
      };
    }

    if (obviousNextEpisode && directive.actionType === "answer") {
      directive.actionType = "create_next_episode";
    }
    if (obviousNewArc && directive.actionType === "answer") {
      directive.actionType = "start_new_arc";
    }

    if (directive.actionType === "create_next_episode") {
      const matchedCharIds = characters
        .filter((c) =>
          directive.focusCharacterNamesOrIds.some(
            (ref) =>
              ref === c.id ||
              c.name.toLowerCase().includes(ref.toLowerCase()) ||
              lower.includes(c.name.toLowerCase()),
          ),
        )
        .map((c) => c.id);

      const useRoadmapItem = activeArc ? nextPlannedRoadmapItem : null;
      const episodeTitle = useRoadmapItem
        ? useRoadmapItem.title
        : `Episode ${episodesPage.items.length + 1}: New Chapter`;
      const episodeSynopsis =
        directive.episodePrompt ||
        useRoadmapItem?.premise ||
        `Continuing ${universe.name} based on creator direction: ${text}`;
      const format = directive.format ?? session.briefSummary.requestedFormat;
      const durationMinutes =
        directive.durationMinutes ?? session.briefSummary.requestedDurationMinutes;

      const created = await this.deps.uow.runInTransaction(async (tx) => {
        const freshSession = await tx.creationSessions.findById(session.id);
        if (!freshSession) return null;

        const ep = await tx.episodes.create({
          universeId: universe.id,
          storyArcId: useRoadmapItem && activeArc ? activeArc.id : (activeArc?.id ?? null),
          roadmapItemId: useRoadmapItem?.id ?? null,
          type: activeArc ? "arc_dependent" : "standalone",
          title: episodeTitle,
          synopsis: episodeSynopsis,
          durationMinutes,
          narrationWordsPerMinute: 145,
          format,
          status: "draft",
          currentDraftVersion: 1,
          publishedVersionId: null,
        });

        const epRun = await tx.generationRuns.create({
          userId: freshSession.userId,
          universeId: universe.id,
          storyArcId: activeArc?.id ?? null,
          episodeId: ep.id,
          workflowType: "episode",
          status: "queued",
          idempotencyKey: `creation:${freshSession.id}:director-ep:${ep.id}`,
          currentNode: null,
          input: {
            universeId: universe.id,
            storyArcId: activeArc?.id ?? null,
            roadmapItemId: useRoadmapItem?.id ?? null,
            episodeType: activeArc ? "arc_dependent" : "standalone",
            durationMinutes,
            narrationWordsPerMinute: 145,
            format,
            prompt: `${episodeSynopsis} Creator direction: ${text}`,
            focusCharacterIds:
              matchedCharIds.length > 0
                ? matchedCharIds
                : (useRoadmapItem?.focusCharacterIds ?? []),
            contentConstraints: freshSession.briefSummary.userConstraints.slice(0, 8),
          },
          result: null,
          error: null,
          threadId: `run-${randomUUID()}`,
          checkpointRef: null,
          promptVersion: "episode.v1",
          modelMetadata: {},
          usage: null,
          startedAt: null,
          completedAt: null,
        });

        await tx.creationSessions.update(
          freshSession.id,
          {
            mode: "story_director",
            status: "active",
            stage: "episode_building",
            episodeId: ep.id,
            storyArcId: activeArc?.id ?? freshSession.storyArcId,
            activeGenerationRunId: epRun.id,
          },
          freshSession.version,
        );

        await tx.creationMessages.create({
          sessionId: freshSession.id,
          role: "assistant",
          messageType: "status",
          content: `${directive.reply}\n\nQueued generation for **${ep.title}** (${durationMinutes} min ${format.replace("_", " ")}).`,
          structuredPayload: { episodeId: ep.id, generationRunId: epRun.id },
        });

        return epRun;
      });

      if (created && this.deps.queues.episode) {
        await this.deps.queues.episode.add(
          "start",
          {
            runId: created.id,
            userId: session.userId,
            workflowType: "episode",
            idempotencyKey: created.idempotencyKey,
          },
          {
            jobId: buildGenerationJobId(created.id, "start"),
          },
        );
      }

      return directive.reply;
    }

    if (directive.actionType === "start_new_arc") {
      const arcConcept = directive.arcConcept || text;
      const arcIdempotencyKey = `creation:${session.id}:director-arc:${Date.now()}`;
      const arcInput = inferArcInputFromUniverseAndBrief({
        universeId: universe.id,
        universeName: universe.name,
        universePremise: universe.premise,
        universeTone: universe.tone,
        centralConflicts: universe.centralConflicts,
        brief: mergeCreativeBrief(session.briefSummary, { centralConflict: arcConcept }),
        characters: characters.map((c) => ({ id: c.id, name: c.name })),
        idempotencyKey: arcIdempotencyKey,
      });

      const createdArcRun = await this.deps.uow.runInTransaction(async (tx) => {
        const freshSession = await tx.creationSessions.findById(session.id);
        if (!freshSession) return null;

        const arc = await tx.storyArcs.create({
          universeId: universe.id,
          name: `${universe.name}: Arc ${arcs.items.length + 1}`,
          synopsis: arcConcept,
          plan: {},
          autoGenerationConfig: {
            enabled: false,
            approvalPolicy: "review_required",
            defaultFormat: freshSession.briefSummary.requestedFormat,
            defaultDurationMinutes: freshSession.briefSummary.requestedDurationMinutes,
            maxPendingDrafts: 1,
          },
          status: "draft",
          currentVersion: 1,
        });

        const arcRun = await tx.generationRuns.create({
          userId: freshSession.userId,
          universeId: universe.id,
          storyArcId: arc.id,
          episodeId: null,
          workflowType: "arc",
          status: "queued",
          idempotencyKey: arcIdempotencyKey,
          currentNode: null,
          input: arcInput,
          result: null,
          error: null,
          threadId: `run-${randomUUID()}`,
          checkpointRef: null,
          promptVersion: "arc.v1",
          modelMetadata: {},
          usage: null,
          startedAt: null,
          completedAt: null,
        });

        await tx.creationSessions.update(
          freshSession.id,
          {
            mode: "story_director",
            status: "active",
            stage: "arc_building",
            storyArcId: arc.id,
            activeGenerationRunId: arcRun.id,
          },
          freshSession.version,
        );

        await tx.creationMessages.create({
          sessionId: freshSession.id,
          role: "assistant",
          messageType: "status",
          content: `${directive.reply}\n\nPlanning new Story Arc **${arc.name}**...`,
          structuredPayload: { storyArcId: arc.id, generationRunId: arcRun.id },
        });

        return arcRun;
      });

      if (createdArcRun && this.deps.queues.arc) {
        await this.deps.queues.arc.add(
          "start",
          {
            runId: createdArcRun.id,
            userId: session.userId,
            workflowType: "arc",
            idempotencyKey: createdArcRun.idempotencyKey,
          },
          {
            jobId: buildGenerationJobId(createdArcRun.id, "start"),
          },
        );
      }

      return directive.reply;
    }

    // Standard Story Director Q&A or direction update
    await this.deps.uow.runInTransaction(async (tx) => {
      const freshSession = await tx.creationSessions.findById(session.id);
      if (!freshSession) return;
      const nextBrief = directive.briefNote
        ? mergeCreativeBrief(freshSession.briefSummary, {
            addUserConstraints: [directive.briefNote],
          })
        : freshSession.briefSummary;

      const firstLatestArtifact = latestArtifacts[0];
      await tx.creationSessions.update(
        freshSession.id,
        {
          mode: "story_director",
          status: "active",
          stage: "story_director",
          briefSummary: nextBrief,
          ...(firstLatestArtifact && !freshSession.activeArtifactId
            ? { activeArtifactId: firstLatestArtifact.id }
            : {}),
        },
        freshSession.version,
      );

      await tx.creationMessages.create({
        sessionId: freshSession.id,
        role: "assistant",
        messageType: "text",
        content: directive.reply,
      });
    });

    return directive.reply;
  }
}

export function createCreationOrchestrationProcessor(deps: {
  orchestrator: CreativeDirectorOrchestrator;
  logger: AppLogger;
}) {
  return async (job: Job) => {
    const parsed = creationOrchestrationJobPayloadSchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError("Invalid creation orchestration job payload.");
    }
    const payload = parsed.data;
    const jobLog = withLogContext(deps.logger, {
      jobId: job.id ?? "unknown",
      sessionId: payload.sessionId,
      userId: payload.userId,
    });

    try {
      if (payload.action === "sync_workflow" && payload.generationRunId) {
        await deps.orchestrator.getObserver().syncWorkflowRun(payload.generationRunId);
        jobLog.info({ generationRunId: payload.generationRunId }, "creation_workflow_synced");
        return { synced: true };
      }

      if (!payload.messageId) {
        throw new UnrecoverableError("creation process_turn job requires messageId.");
      }

      const result = await deps.orchestrator.processTurn({
        sessionId: payload.sessionId,
        userId: payload.userId,
        messageId: payload.messageId,
      });
      jobLog.info(result, "creation_turn_processed");
      return result;
    } catch (error) {
      if (error instanceof UnrecoverableError) {
        throw error;
      }
      if (error instanceof ZodError || (error instanceof AppError && !error.isRetryable)) {
        jobLog.error(
          {
            err: error instanceof Error ? error.message : String(error),
            code: error instanceof AppError ? error.code : "VALIDATION_ERROR",
          },
          "creation_turn_terminal_error",
        );
        throw new UnrecoverableError(error.message);
      }
      throw error;
    }
  };
}

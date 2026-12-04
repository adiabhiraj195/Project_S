import { randomUUID } from "node:crypto";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import type { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { getPromptTemplate, type ChatModelProvider, type PromptKey } from "@story-engine/ai";
import {
  arcCreationInputSchema,
  artifactPatchSchema,
  characterCollectionArtifactSchema,
  conceptReadinessEvaluationSchema,
  creationArtifactTypeSchema,
  creationOrchestrationJobPayloadSchema,
  creationStageSchema,
  creativeBriefSchema,
  creativeDecisionUpdateSchema,
  creativeStateAssessmentSchema,
  directorActionSchema,
  episodeDraftArtifactSchema,
  episodeRoadmapArtifactSchema,
  outputFormatSchema,
  relationshipOverviewArtifactSchema,
  sessionCreativeStateSchema,
  storyArcArtifactSchema,
  storyArcPlanSchema,
  storyConceptArtifactSchema,
  universeBibleSchema,
  universeCreationBriefArtifactSchema,
  universeCreationInputSchema,
  userIntentSchema,
  worldFoundationArtifactSchema,
  type ArcCreationInput,
  type ArtifactPatch,
  type ConceptReadinessEvaluation,
  type CreationAnalyticsEventName,
  type CreationArtifactType,
  type CreationStage,
  type CreativeBrief,
  type CreativeDecisionUpdate,
  type CreativeStateAssessment,
  type DirectorAction,
  type OutputFormat,
  type SessionCreativeState,
  type StoryConceptArtifact,
  type UniverseCreationBriefArtifact,
  type UniverseCreationInput,
  type UserIntent,
} from "@story-engine/contracts";
import {
  buildDecisionUpdatesFromConcept,
  buildUniverseSummaryFromArtifacts,
  compileUniverseCreationInput,
  CreationSessionService,
  evaluateConceptReadiness,
  findPatchDecisionViolations,
  generateUniverseCreationBrief,
  isExplicitUniverseAuthorizationText,
  isNonAuthorizingAffirmationOrDelegationText,
  isValidStageTransition,
  mergeConceptReadinessEvaluations,
  mergeCreativeBrief,
  validateApprovalGate,
  type CreationArtifactEntity,
  type CreationDecisionEntity,
  type CreationMessageEntity,
  type CreationSessionEntity,
  type GenerationRunEntity,
  type RepositoryRegistry,
  type UnitOfWork,
  type UniverseCreationAuthorizationEntity,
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
  explicitUniverseBuildAuthorization: z.boolean().optional(),
  rejectedSignals: z.array(z.string().trim().max(300)).default([]),
  summaryForUser: z.string().trim().max(600),
});

const ideaExtractorOutputSchema = z.object({
  workingTitle: z.string().trim().max(160).optional(),
  titleHint: z.string().trim().max(160).optional(),
  premise: z.string().trim().max(5000).optional(),
  creativePotential: z.string().trim().max(1500).optional(),
  genre: z.string().trim().max(100).optional(),
  subgenres: z.array(z.string().trim().max(80)).default([]),
  tone: z.string().trim().max(300).optional(),
  narrativeHook: z.string().trim().max(2000).optional(),
  targetAudience: z.string().trim().max(200).optional(),
  settingSummary: z.string().trim().max(2000).optional(),
  protagonistConcept: z.string().trim().max(2000).optional(),
  antagonistConcept: z.string().trim().max(2000).optional(),
  centralConflict: z.string().trim().max(2000).optional(),
  centralMystery: z.string().trim().max(2000).optional(),
  stakes: z.string().trim().max(2000).optional(),
  themes: z.array(z.string().trim().max(160)).default([]),
  requestedFormat: outputFormatSchema.optional(),
  requestedDurationMinutes: z.number().int().min(1).max(60).optional(),
  targetEpisodeCount: z.number().int().min(2).max(24).optional(),
  explicitUserConstraints: z.array(z.string().trim().min(1).max(500)).default([]),
  delegatedDimensions: z.array(z.string().trim().max(120)).default([]),
  openQuestions: z.array(z.string().trim().max(400)).default([]),
  rejectedIdeas: z.array(z.string().trim().min(1).max(400)).default([]),
  decisionUpdates: z.array(creativeDecisionUpdateSchema).default([]),
});

const gapAnalyzerOutputSchema = z.object({
  readyForConcept: z.boolean(),
  questions: z.array(z.string().trim().min(1).max(400)).max(2).default([]),
  focusedQuestion: z.string().trim().min(1).max(400).optional(),
  questionDimension: z.string().trim().max(120).optional(),
  creativeObservation: z.string().trim().max(600).optional(),
  recommendation: z.string().trim().max(500).optional(),
  whyItMatters: z.string().trim().max(500).optional(),
  rationale: z.string().trim().max(600),
  suggestedDefaultsSummary: z.string().trim().max(800).optional(),
});

const conceptGenerationOutputSchema = z.object({
  concept: storyConceptArtifactSchema,
  assistantMessage: z.string().trim().min(1).max(3000),
  alternatives: z.array(z.string().trim().min(1).max(600)).default([]),
  aiDecisionsProposed: z.array(creativeDecisionUpdateSchema).default([]),
  creativeTradeoffs: z.array(z.string().trim().max(400)).default([]),
  dependentSectionsSummary: z.string().trim().max(600).optional(),
});

const feedbackToPatchOutputSchema = z.object({
  patches: z.array(artifactPatchSchema).default([]),
  summary: z.string().trim().min(1).max(2000),
  followUpQuestion: z.string().trim().max(500).optional(),
  needsFullRegenerate: z.boolean().default(false),
  rejectedIdeasToAvoid: z.array(z.string().trim().min(1).max(400)).default([]),
  decisionUpdates: z.array(creativeDecisionUpdateSchema).default([]),
  dependentSections: z.array(z.string().trim().max(120)).default([]),
});

const creativeStateAssessorLlmSchema = creativeStateAssessmentSchema.partial().extend({
  recommendedAction: directorActionSchema,
  reasoning: z.string().trim().max(1000),
  userGoal: z.string().trim().max(500).optional(),
});

const conceptReadinessLlmSchema = conceptReadinessEvaluationSchema;

const universeBriefGeneratorLlmSchema = z.object({
  workingUniverseTitle: z.string().trim().min(1).max(160).optional(),
  universeType: z.string().trim().min(1).max(240).optional(),
  genre: z.string().trim().min(1).max(100).optional(),
  tone: z.string().trim().min(1).max(300).optional(),
  settingDirection: z.string().trim().min(1).max(2500).optional(),
  worldCharacteristics: z.array(z.string().trim().min(1).max(1000)).optional(),
  importantWorldRulesOrAssumptions: z.array(z.string().trim().min(1).max(1000)).optional(),
  plannedCharacters: z
    .array(
      z.object({
        nameOrRole: z.string().trim().min(1).max(300),
        role: z.string().trim().min(1).max(300),
        notes: z.string().trim().max(2000).optional(),
      }),
    )
    .optional(),
  relationshipsAndConflicts: z.array(z.string().trim().min(1).max(1500)).optional(),
  narrativeFoundation: z.string().trim().min(1).max(5000).optional(),
  creativeDirection: z.string().trim().min(1).max(3000).optional(),
  willEstablish: z.array(z.string().trim().min(1).max(500)).optional(),
  nextStepsSummary: z.string().trim().min(1).max(1200).optional(),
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
  "centralMystery",
  "stakes",
  "narrativePotential",
  "episode1Hook",
  "themes",
  "targetFormat",
  "targetDurationMinutes",
  "notes",
];

function extractRejectedIdeaPhrases(text: string): string[] {
  const results = new Set<string>();
  const patterns = [
    /\bavoid\s+(?:any\s+)?([a-z0-9\s-]{3,55})(?:[.,;!?\n]|$|\s+and\s+)/gi,
    /\bno\s+(?:supernatural|magic|time\s+travel|vampires?|zombies?|aliens?|chosen[-\s]one|romance|sci-fi|fantasy|horror|[a-z0-9-]{3,30}\s+elements?|[a-z0-9-]{3,30}\s+tropes?)/gi,
    /\bdon'?t\s+(?:include|use|add|make\s+it)\s+([a-z0-9\s-]{3,50})(?:[.,;!?\n]|$|\s+and\s+)/gi,
    /\bwithout\s+(?:any\s+)?([a-z0-9\s-]{3,50})(?:[.,;!?\n]|$|\s+and\s+)/gi,
  ];
  for (const regex of patterns) {
    for (const match of text.matchAll(regex)) {
      const captured = (match[1] ?? match[0]).replace(/^(?:no|avoid|without)\s+(?:any\s+)?/i, "").trim();
      const cleaned = captured.replace(/\s+(?:elements?|tropes?)$/i, (suffix) => suffix).trim();
      if (cleaned.length >= 3 && cleaned.length <= 80) {
        results.add(cleaned);
      }
    }
  }
  return Array.from(results);
}

function toDecisionSlug(phrase: string): string {
  const cleaned = phrase
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  return cleaned || "rejected_direction";
}

function toSimulatedDecisionEntities(
  sessionId: string,
  updates: CreativeDecisionUpdate[],
  idPrefix = "preview",
): CreationDecisionEntity[] {
  const now = new Date();
  return updates.map((u, idx) => ({
    id: `${idPrefix}-${idx}`,
    sessionId,
    decisionKey: u.decisionKey ?? toDecisionSlug(u.topic),
    topic: u.topic,
    value: u.value,
    status: u.status,
    origin: u.origin,
    rationale: u.rationale ?? null,
    relatedSections: u.relatedSections,
    revision: 1,
    artifactType: u.artifactType ?? null,
    artifactRevision: u.artifactRevision ?? null,
    createdAt: now,
    updatedAt: now,
  }));
}

function summarizeDecisionsForPrompt(decisions: CreationDecisionEntity[]) {
  return decisions.slice(0, 30).map((d) => ({
    topic: d.topic,
    value: d.value,
    status: d.status,
    origin: d.origin,
    relatedSections: d.relatedSections,
    revision: d.revision,
  }));
}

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

function detectRequestedEpisodeFormatFromText(text: string): OutputFormat | undefined {
  const lower = text.toLowerCase();
  if (/\b(interactive[\s_-]?fiction|choose[\s_-]?your[\s_-]?own|branching[\s_-]?story)\b/.test(lower)) {
    return "interactive_fiction";
  }
  if (/\b(stage[\s_-]?play|theatre[\s_-]?play|theater[\s_-]?play)\b/.test(lower)) {
    return "stage_play";
  }
  if (/\b(audiobook[\s_-]?narration|audiobook)\b/.test(lower)) {
    return "audiobook_narration";
  }
  if (/\b(novel[\s_-]?prose|novel[\s_-]?style|novel[\s_-]?format|as a novel|into a novel)\b/.test(lower)) {
    return "novel_prose";
  }
  if (/\b(short[\s_-]?story)\b/.test(lower)) {
    return "short_story";
  }
  if (/\b(audio[\s_-]?drama)\b/.test(lower)) {
    return "audio_drama";
  }
  if (/\b(narration[\s_-]?script)\b/.test(lower)) {
    return "narration_script";
  }
  if (/\bscreenplay\b/.test(lower)) {
    return "screenplay";
  }
  if (/\bprose\b/.test(lower)) {
    return "prose";
  }
  return undefined;
}

function isSubstantialEpisodeRewriteFeedback(text: string): boolean {
  const lower = text.toLowerCase();
  if (lower.includes("regenerate")) return true;
  if (detectRequestedEpisodeFormatFromText(text)) {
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

  async prepareConceptBriefForConfirmation(params: {
    sessionId: string;
    userId: string;
    conceptArtifact: CreationArtifactEntity;
    comment?: string;
    inReplyToMessageId?: string | null;
  }): Promise<{
    session: CreationSessionEntity;
    conceptArtifact: CreationArtifactEntity;
    briefArtifact: CreationArtifactEntity;
    brief: UniverseCreationBriefArtifact;
    message: CreationMessageEntity;
  }> {
    const { sessionId, userId, conceptArtifact } = params;
    const concept = storyConceptArtifactSchema.parse(conceptArtifact.content);
    const [sessionRecord, decisions] = await Promise.all([
      this.deps.repos.creationSessions.findById(sessionId),
      this.deps.repos.creationDecisions
        ? this.deps.repos.creationDecisions.listBySession(sessionId)
        : Promise.resolve([]),
    ]);

    const brief = sessionRecord?.briefSummary ?? creativeBriefSchema.parse({});
    const baselineBrief = generateUniverseCreationBrief({
      conceptArtifactId: conceptArtifact.id,
      conceptRevision: conceptArtifact.revision,
      concept,
      brief,
      decisions,
    });

    let enrichedBrief: UniverseCreationBriefArtifact = baselineBrief;
    try {
      const llmBrief = await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId: "director.universe-brief-generator.v1",
        context: {
          concept,
          brief,
          decisions: summarizeDecisionsForPrompt(decisions),
          baselineBrief,
        },
        schema: universeBriefGeneratorLlmSchema,
        schemaName: "universe_creation_brief",
        maxTokens: 1200,
        temperature: 0.3,
      });
      enrichedBrief = universeCreationBriefArtifactSchema.parse({
        ...baselineBrief,
        ...llmBrief,
        sourceConceptArtifactId: conceptArtifact.id,
        sourceConceptRevision: conceptArtifact.revision,
        confirmationPrompt: "Are you ready for me to build this universe?",
      });
    } catch {
      enrichedBrief = baselineBrief;
    }

    return this.sessionService.approveConceptAndPrepareBrief({
      userId,
      sessionId,
      conceptArtifactId: conceptArtifact.id,
      expectedRevision: conceptArtifact.revision,
      ...(params.comment !== undefined ? { comment: params.comment } : {}),
      customBriefOverride: enrichedBrief,
      ...(params.inReplyToMessageId !== undefined
        ? { inReplyToMessageId: params.inReplyToMessageId }
        : {}),
    });
  }

  async dispatchAuthorizedUniverseWorkflow(params: {
    sessionId: string;
    userId: string;
    expectedConceptRevision: number;
    expectedBriefRevision: number;
    authorizationMethod: "button" | "natural_language";
    authorizationText?: string;
    idempotencyKey?: string;
    inReplyToMessageId?: string | null;
  }): Promise<{
    session: CreationSessionEntity;
    authorization: UniverseCreationAuthorizationEntity | null;
    universeId: string;
    generationRunId: string;
    deduplicated: boolean;
  }> {
    const {
      sessionId,
      userId,
      expectedConceptRevision,
      expectedBriefRevision,
      authorizationMethod,
      authorizationText,
      idempotencyKey,
      inReplyToMessageId,
    } = params;

    const [sessionRecord, conceptArtifact, briefArtifact] = await Promise.all([
      this.deps.repos.creationSessions.findById(sessionId),
      this.deps.repos.creationArtifacts.findLatestByType(sessionId, "story_concept"),
      this.deps.repos.creationArtifacts.findLatestByType(sessionId, "universe_creation_brief"),
    ]);

    let preparedUniverseInput: UniverseCreationInput | null = null;
    if (conceptArtifact && briefArtifact && sessionRecord) {
      const concept = storyConceptArtifactSchema.parse(conceptArtifact.content);
      const briefArtifactParsed = universeCreationBriefArtifactSchema.parse(briefArtifact.content);
      const runIdempotencyKey = `creation:${sessionId}:universe:c${conceptArtifact.revision}:b${briefArtifact.revision}`;
      try {
        const preparedData = await runStructuredPrompt({
          chatModel: this.deps.chatModel,
          promptId: "director.universe-request-prep.v1",
          context: {
            concept,
            universeBrief: briefArtifactParsed,
            brief: sessionRecord.briefSummary,
          },
          schema: universeCreationInputSchema,
          schemaName: "universe_creation_input",
          maxTokens: 1200,
          temperature: 0.3,
        });
        preparedUniverseInput = {
          ...preparedData,
          name: briefArtifactParsed.workingUniverseTitle || concept.title,
          genre: briefArtifactParsed.genre || concept.genre || preparedData.genre,
          tone: briefArtifactParsed.tone || concept.tone || preparedData.tone,
          targetAudience: concept.targetAudience || preparedData.targetAudience,
          contentBoundaries: concept.contentBoundaries,
          idempotencyKey: runIdempotencyKey,
        };
      } catch {
        preparedUniverseInput = compileUniverseCreationInput({
          concept,
          brief: sessionRecord.briefSummary,
          universeBrief: briefArtifactParsed,
          idempotencyKey: runIdempotencyKey,
        });
      }
    }

    const result = await this.sessionService.authorizeUniverseCreation({
      userId,
      sessionId,
      expectedConceptRevision,
      expectedBriefRevision,
      explicitAuthorization: true,
      authorizationMethod,
      ...(authorizationText !== undefined ? { authorizationText } : {}),
      ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
      preparedUniverseInput,
      ...(inReplyToMessageId !== undefined ? { inReplyToMessageId } : {}),
    });

    if (result.shouldEnqueue && this.deps.queues.universe) {
      const jobId = buildGenerationJobId(result.run.id, "start");
      await this.deps.queues.universe.add(
        "start",
        {
          runId: result.run.id,
          userId,
          workflowType: "universe",
          idempotencyKey: result.run.idempotencyKey,
        },
        {
          jobId,
        },
      );
      if (result.authorization) {
        await this.sessionService.recordUniverseDispatchJobId(result.authorization.id, jobId);
      }
    }

    return {
      session: result.session,
      authorization: result.authorization,
      universeId: result.universeId,
      generationRunId: result.run.id,
      deduplicated: result.deduplicated,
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
          outputFormat: format,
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
          outputFormat: format,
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

type DirectorTurnMessageType = "text" | "question" | "review_prompt" | "status" | "error";

interface TurnActionDecision {
  action: DirectorAction;
  reason: string;
  targetArtifactType?: CreationArtifactType;
  targetSection?: string;
  targetEntity?: string;
  goBackTargetStage?: CreationStage;
}

interface TurnExecutionOutcome {
  doneMessage: string;
  messageType: DirectorTurnMessageType;
  structuredPayload?: Record<string, unknown>;
  alreadyPersistedByService: boolean;
  nextTitle?: string;
  nextStage?: CreationStage;
  nextBrief?: CreativeBrief;
  nextCreativeState?: SessionCreativeState;
  decisionUpdates: CreativeDecisionUpdate[];
  createdArtifacts: Array<{
    artifactType: CreationArtifactType;
    title: string;
    content: Record<string, unknown>;
    status: "in_review" | "approved";
    changeSummary: string;
  }>;
  analyticsEvents: Array<{
    eventName: CreationAnalyticsEventName;
    stage: CreationStage;
    artifactType?: CreationArtifactType;
    metadata?: Record<string, unknown>;
  }>;
}

interface TurnGraphState {
  sessionId: string;
  userId: string;
  messageId: string;
  userText: string;
  alreadyProcessed: boolean;
  session: CreationSessionEntity | null;
  activeArtifact: CreationArtifactEntity | null;
  latestArtifacts: CreationArtifactEntity[];
  recentMessages: CreationMessageEntity[];
  decisions: CreationDecisionEntity[];
  latestAuthorization: UniverseCreationAuthorizationEntity | null;
  intentResult: z.infer<typeof intentClassifierOutputSchema> | null;
  assessment: CreativeStateAssessment | null;
  lastConceptReadiness: ConceptReadinessEvaluation | null;
  actionDecision: TurnActionDecision | null;
  executionOutcome: TurnExecutionOutcome | null;
  doneMessage: string | null;
}

/**
 * Executes conversational turns in Story Creation Studio via a bounded 6-node LangGraph StateGraph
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
      alreadyProcessed: Annotation<boolean>({ reducer: (_p, n) => n, default: () => false }),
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
      decisions: Annotation<CreationDecisionEntity[]>({
        reducer: (_p, n) => n,
        default: () => [],
      }),
      latestAuthorization: Annotation<UniverseCreationAuthorizationEntity | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
      intentResult: Annotation<z.infer<typeof intentClassifierOutputSchema> | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
      assessment: Annotation<CreativeStateAssessment | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
      lastConceptReadiness: Annotation<ConceptReadinessEvaluation | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
      actionDecision: Annotation<TurnActionDecision | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
      executionOutcome: Annotation<TurnExecutionOutcome | null>({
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
        const [session, message, latestArtifacts, recentMessages, decisions, latestAuthorization] =
          await Promise.all([
            this.deps.repos.creationSessions.findById(state.sessionId),
            this.deps.repos.creationMessages.findById(state.messageId),
            this.deps.repos.creationArtifacts.listLatestBySession(state.sessionId),
            this.deps.repos.creationMessages.listBySession(state.sessionId, {
              limit: 12,
              order: "desc",
            }),
            this.deps.repos.creationDecisions
              ? this.deps.repos.creationDecisions.listBySession(state.sessionId)
              : Promise.resolve([]),
            this.deps.repos.universeAuthorizations
              ? this.deps.repos.universeAuthorizations.findLatestBySession(state.sessionId)
              : Promise.resolve(null),
          ]);
        if (!session || session.userId !== state.userId) {
          throw new UnrecoverableError("Creation session missing or unauthorized.");
        }
        const orderedMessages = [...recentMessages].reverse();
        const alreadyProcessed = orderedMessages.some(
          (m) =>
            m.role === "assistant" &&
            m.structuredPayload !== null &&
            m.structuredPayload["inReplyToMessageId"] === state.messageId,
        );
        const activeArtifact =
          latestArtifacts.find((a) => a.id === session.activeArtifactId) ??
          latestArtifacts.find((a) => a.status !== "superseded") ??
          null;

        return {
          session,
          userText: message?.content ?? "",
          alreadyProcessed,
          activeArtifact,
          latestArtifacts,
          recentMessages: orderedMessages,
          decisions,
          latestAuthorization,
        };
      })
      .addNode("understandUserIntent", async (state: TurnGraphState) => {
        if (state.alreadyProcessed) {
          return {};
        }
        const session = state.session;
        if (!session) {
          throw new UnrecoverableError("Session not loaded before intent understanding.");
        }
        const classified = await this.classifyTurnIntent({
          session,
          activeArtifact: state.activeArtifact,
          recentMessages: state.recentMessages,
          decisions: state.decisions,
          userText: state.userText,
        });
        return { intentResult: classified };
      })
      .addNode("assessCreativeState", async (state: TurnGraphState) => {
        if (state.alreadyProcessed) {
          return {};
        }
        const session = state.session;
        const intentResult = state.intentResult;
        if (!session || !intentResult) {
          throw new UnrecoverableError("Context missing before creative state assessment.");
        }
        const { assessment, readinessEvaluation } = await this.assessTurnCreativeState({
          session,
          activeArtifact: state.activeArtifact,
          latestArtifacts: state.latestArtifacts,
          recentMessages: state.recentMessages,
          decisions: state.decisions,
          intentResult,
          userText: state.userText,
        });
        return {
          assessment,
          lastConceptReadiness: readinessEvaluation,
        };
      })
      .addNode("decideCreativeAction", (state: TurnGraphState) => {
        if (state.alreadyProcessed) {
          return {};
        }
        const session = state.session;
        const intentResult = state.intentResult;
        if (!session || !intentResult) {
          throw new UnrecoverableError("Context missing before creative action decision.");
        }
        const actionDecision = this.decideNextDirectorAction({
          session,
          activeArtifact: state.activeArtifact,
          intentResult,
          assessment: state.assessment,
          readinessEvaluation: state.lastConceptReadiness,
          userText: state.userText,
        });
        return { actionDecision };
      })
      .addNode("executeDirectorAction", async (state: TurnGraphState) => {
        if (state.alreadyProcessed) {
          return {};
        }
        const session = state.session;
        const intentResult = state.intentResult;
        const actionDecision = state.actionDecision;
        if (!session || !intentResult || !actionDecision) {
          throw new UnrecoverableError("Decision missing before action execution.");
        }
        const executionOutcome = await this.executeActionForTurn({
          session,
          userId: state.userId,
          messageId: state.messageId,
          userText: state.userText,
          activeArtifact: state.activeArtifact,
          latestArtifacts: state.latestArtifacts,
          recentMessages: state.recentMessages,
          decisions: state.decisions,
          intentResult,
          assessment: state.assessment,
          readinessEvaluation: state.lastConceptReadiness,
          actionDecision,
        });
        return { executionOutcome };
      })
      .addNode("persistAndRespond", async (state: TurnGraphState) => {
        if (state.alreadyProcessed) {
          return { doneMessage: "Turn already processed (idempotent replay)." };
        }
        const session = state.session;
        const outcome = state.executionOutcome;
        if (!session || !outcome) {
          throw new UnrecoverableError("Execution outcome missing before persistence.");
        }
        if (!outcome.alreadyPersistedByService) {
          await this.persistTurnOutcome({
            sessionId: session.id,
            userId: state.userId,
            messageId: state.messageId,
            outcome,
          });
        }
        return { doneMessage: outcome.doneMessage };
      })
      .addEdge(START, "loadBoundedContext")
      .addEdge("loadBoundedContext", "understandUserIntent")
      .addEdge("understandUserIntent", "assessCreativeState")
      .addEdge("assessCreativeState", "decideCreativeAction")
      .addEdge("decideCreativeAction", "executeDirectorAction")
      .addEdge("executeDirectorAction", "persistAndRespond")
      .addEdge("persistAndRespond", END)
      .compile({ checkpointer: this.deps.checkpointer });

    await graph.invoke(
      {
        sessionId: payload.sessionId,
        userId: payload.userId,
        messageId: payload.messageId,
        alreadyProcessed: false,
        intentResult: null,
        assessment: null,
        lastConceptReadiness: null,
        actionDecision: null,
        executionOutcome: null,
        doneMessage: null,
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

  private async classifyTurnIntent(params: {
    session: CreationSessionEntity;
    activeArtifact: CreationArtifactEntity | null;
    recentMessages: CreationMessageEntity[];
    decisions: CreationDecisionEntity[];
    userText: string;
  }): Promise<z.infer<typeof intentClassifierOutputSchema>> {
    const { session, activeArtifact, recentMessages, decisions, userText: text } = params;
    const localRejected = extractRejectedIdeaPhrases(text);

    const goBackTarget = detectGoBackTargetStage(text);
    if (goBackTarget) {
      return {
        intent: "go_back",
        confidence: 1,
        goBackTargetStage: goBackTarget,
        delegatedDimensions: [],
        rejectedSignals: localRejected,
        summaryForUser: `Returning to ${goBackTarget}.`,
      };
    }
    if (isExplicitPauseText(text)) {
      return {
        intent: "pause",
        confidence: 1,
        delegatedDimensions: [],
        rejectedSignals: localRejected,
        summaryForUser: "Pausing creation session.",
      };
    }
    if (isExplicitRetryText(text)) {
      return {
        intent: "retry",
        confidence: 1,
        delegatedDimensions: [],
        rejectedSignals: localRejected,
        summaryForUser: "Retrying paused generation workflow.",
      };
    }
    if (text.trimStart().startsWith("[REQUEST_ALTERNATIVES]")) {
      return {
        intent: "request_alternatives",
        confidence: 1,
        delegatedDimensions: [],
        rejectedSignals: localRejected,
        summaryForUser: "Generating alternative directions.",
      };
    }
    if (
      session.stage === "universe_creation_confirmation" &&
      isExplicitUniverseAuthorizationText(text) &&
      !hasObjectionOrQuestionMarkers(text)
    ) {
      return {
        intent: "authorize_universe_creation",
        confidence: 0.99,
        targetArtifactType: "universe_creation_brief",
        delegatedDimensions: [],
        explicitUniverseBuildAuthorization: true,
        rejectedSignals: localRejected,
        summaryForUser: "Explicitly authorizing universe creation.",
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
          activeArtifactType: activeArtifact?.artifactType ?? null,
          briefSummary: session.briefSummary,
          creativeDecisions: summarizeDecisionsForPrompt(decisions),
          recentMessages: recentMessages.slice(-6).map((m) => ({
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
        rejectedSignals: localRejected,
        summaryForUser: "Processing message.",
      };
    }

    classified = {
      ...classified,
      rejectedSignals: Array.from(new Set([...classified.rejectedSignals, ...localRejected])),
    };

    if (
      classified.intent === "approve" ||
      classified.intent === "authorize_universe_creation"
    ) {
      if (hasObjectionOrQuestionMarkers(text) || classified.confidence < 0.8) {
        classified = {
          ...classified,
          intent:
            text.includes("?") && !hasExplicitChangeMarkers(text)
              ? "ask_question"
              : "request_change",
          explicitUniverseBuildAuthorization: false,
        };
      }
    }

    if (
      classified.intent === "ask_question" &&
      (text.trimStart().startsWith("[Section:") || text.trimStart().startsWith("[Item:"))
    ) {
      classified = { ...classified, intent: "request_change" };
    }

    if (session.stage === "universe_creation_confirmation") {
      const explicitAuth = isExplicitUniverseAuthorizationText(text);
      if (
        (classified.intent === "authorize_universe_creation" || classified.intent === "approve") &&
        (!explicitAuth || isNonAuthorizingAffirmationOrDelegationText(text))
      ) {
        classified = {
          ...classified,
          intent: isDelegationPhrase(text) ? "delegate_to_ai" : "give_feedback",
          explicitUniverseBuildAuthorization: false,
        };
      } else if (explicitAuth && !hasObjectionOrQuestionMarkers(text)) {
        classified = {
          ...classified,
          intent: "authorize_universe_creation",
          explicitUniverseBuildAuthorization: true,
          confidence: Math.max(classified.confidence, 0.95),
        };
      } else if (isDelegationPhrase(text)) {
        classified = {
          ...classified,
          intent: "delegate_to_ai",
          explicitUniverseBuildAuthorization: false,
        };
      }
      return classified;
    }

    if (
      classified.intent !== "approve" &&
      isExplicitApprovalText(text) &&
      !isDelegationPhrase(text) &&
      (session.stage.endsWith("_review") || session.stage.endsWith("_approval"))
    ) {
      classified = { ...classified, intent: "approve", confidence: 0.95 };
    }

    if (isDelegationPhrase(text)) {
      classified = {
        ...classified,
        intent: "delegate_to_ai",
      };
    }

    return classified;
  }

  private async assessTurnCreativeState(params: {
    session: CreationSessionEntity;
    activeArtifact: CreationArtifactEntity | null;
    latestArtifacts: CreationArtifactEntity[];
    recentMessages: CreationMessageEntity[];
    decisions: CreationDecisionEntity[];
    intentResult: z.infer<typeof intentClassifierOutputSchema>;
    userText: string;
  }): Promise<{
    assessment: CreativeStateAssessment;
    readinessEvaluation: ConceptReadinessEvaluation | null;
  }> {
    const { session, activeArtifact, latestArtifacts, recentMessages, decisions, intentResult, userText } =
      params;

    const conceptArtifact =
      (activeArtifact?.artifactType === "story_concept" ? activeArtifact : null) ??
      latestArtifacts.find((a) => a.artifactType === "story_concept" && a.status !== "superseded") ??
      null;

    let readinessEvaluation: ConceptReadinessEvaluation | null = null;
    if (conceptArtifact) {
      const parsedConcept = storyConceptArtifactSchema.safeParse(conceptArtifact.content);
      if (parsedConcept.success) {
        const detReadiness = evaluateConceptReadiness({
          concept: parsedConcept.data,
          brief: session.briefSummary,
          decisions,
          conceptRevision: conceptArtifact.revision,
        });
        readinessEvaluation = detReadiness;

        if (
          session.stage === "concept_review" &&
          (intentResult.intent === "approve" ||
            /\b(ready|readiness|critique|review|weak|contradiction)\b/i.test(userText))
        ) {
          try {
            const llmReadiness = await runStructuredPrompt({
              chatModel: this.deps.chatModel,
              promptId: "director.concept-readiness.v1",
              context: {
                concept: parsedConcept.data,
                brief: session.briefSummary,
                decisions: summarizeDecisionsForPrompt(decisions),
                deterministicReadiness: detReadiness,
                userMessage: userText,
              },
              schema: conceptReadinessLlmSchema,
              schemaName: "concept_readiness_evaluation",
              maxTokens: 700,
              temperature: 0.2,
            });
            readinessEvaluation = mergeConceptReadinessEvaluations(detReadiness, llmReadiness);
          } catch {
            readinessEvaluation = detReadiness;
          }
        }
      }
    }

    const detectedRejections = Array.from(
      new Set([...intentResult.rejectedSignals, ...extractRejectedIdeaPhrases(userText)]),
    ).map((phrase) => ({
      topic: `avoid_${toDecisionSlug(phrase)}`,
      rejectedValue: phrase,
      rationale: "Detected explicit user exclusion/rejection signal",
    }));

    const unresolvedClarifications = decisions
      .filter((d) => d.status === "needs_clarification")
      .map((d) => `${d.topic}: ${d.value}`);

    let recommendedAction: DirectorAction = "handle_question";
    if (session.stage === "idea_capture") {
      recommendedAction =
        intentResult.intent === "delegate_to_ai" || !shouldCountAsSparselySpecified(session.briefSummary, userText)
          ? "develop_concept"
          : "ask_question";
    } else if (session.stage === "universe_creation_confirmation") {
      recommendedAction =
        intentResult.intent === "authorize_universe_creation" &&
        isExplicitUniverseAuthorizationText(userText)
          ? "start_universe_generation"
          : intentResult.intent === "request_change" ||
              intentResult.intent === "give_feedback" ||
              intentResult.intent === "revise_concept" ||
              intentResult.intent === "provide_idea"
            ? "revise_universe_brief"
            : intentResult.intent === "ask_question" || intentResult.intent === "request_explanation"
              ? "handle_question"
              : "request_universe_confirmation";
    } else if (session.stage === "concept_review" || session.stage === "concept_approval") {
      recommendedAction =
        intentResult.intent === "approve"
          ? readinessEvaluation && !readinessEvaluation.isReady
            ? "present_concept_review"
            : "prepare_universe_brief"
          : intentResult.intent === "request_alternatives" ||
              intentResult.intent === "explore_alternatives"
            ? "explore_alternatives"
            : intentResult.intent === "ask_question" ||
                intentResult.intent === "request_explanation"
              ? "handle_question"
              : "revise_concept";
    } else if (session.stage === "completed" || session.stage === "story_director") {
      recommendedAction = "direct_story";
    } else if (intentResult.intent === "approve") {
      recommendedAction = "approve_stage_artifact";
    } else if (
      intentResult.intent === "request_alternatives" ||
      intentResult.intent === "explore_alternatives"
    ) {
      recommendedAction = "explore_alternatives";
    } else if (
      intentResult.intent === "request_change" ||
      intentResult.intent === "give_feedback" ||
      intentResult.intent === "revise_concept" ||
      intentResult.intent === "delegate_to_ai" ||
      intentResult.intent === "provide_idea" ||
      intentResult.intent === "answer_question"
    ) {
      recommendedAction = "revise_active_artifact";
    }

    const baseAssessment: CreativeStateAssessment = creativeStateAssessmentSchema.parse({
      userGoal: intentResult.summaryForUser || userText.slice(0, 300),
      ...(intentResult.targetSection ? { feedbackTargetTopic: intentResult.targetSection } : {}),
      dependentSections: [],
      clarificationRequired: unresolvedClarifications.length > 0,
      stageAdvancementAllowed:
        session.stage === "universe_creation_confirmation"
          ? intentResult.intent === "authorize_universe_creation" &&
            isExplicitUniverseAuthorizationText(userText)
          : session.stage === "concept_review"
            ? intentResult.intent === "approve" && (readinessEvaluation?.isReady ?? true)
            : intentResult.intent === "approve",
      missingInformation: unresolvedClarifications,
      rejectedDirectionsDetected: detectedRejections,
      establishedDecisionsDetected: [],
      recommendedAction,
      reasoning: readinessEvaluation
        ? `Concept readiness: ${readinessEvaluation.isReady ? "ready" : "blocked"} (${readinessEvaluation.blockingIssues.length} blockers).`
        : `Stage '${session.stage}' evaluated with intent '${intentResult.intent}'.`,
    });

    try {
      const llmAssessed = await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId: "director.creative-state-assessor.v1",
        context: {
          stage: session.stage,
          intent: intentResult,
          briefSummary: session.briefSummary,
          decisions: summarizeDecisionsForPrompt(decisions),
          activeArtifact: activeArtifact
            ? {
                type: activeArtifact.artifactType,
                revision: activeArtifact.revision,
                title: activeArtifact.title,
                content: activeArtifact.content,
              }
            : null,
          readinessEvaluation,
          recentMessages: recentMessages.slice(-4).map((m) => ({
            role: m.role,
            content: m.content.slice(0, 350),
          })),
          userMessage: userText,
        },
        schema: creativeStateAssessorLlmSchema,
        schemaName: "creative_state_assessment",
        maxTokens: 700,
        temperature: 0.2,
      });

      const merged = creativeStateAssessmentSchema.parse({
        ...baseAssessment,
        ...llmAssessed,
        rejectedDirectionsDetected: [
          ...baseAssessment.rejectedDirectionsDetected,
          ...(llmAssessed.rejectedDirectionsDetected ?? []),
        ],
        stageAdvancementAllowed: baseAssessment.stageAdvancementAllowed,
        recommendedAction:
          session.stage === "universe_creation_confirmation" &&
          llmAssessed.recommendedAction === "start_universe_generation" &&
          !isExplicitUniverseAuthorizationText(userText)
            ? "request_universe_confirmation"
            : llmAssessed.recommendedAction,
      });
      return { assessment: merged, readinessEvaluation };
    } catch {
      return { assessment: baseAssessment, readinessEvaluation };
    }
  }

  private decideNextDirectorAction(params: {
    session: CreationSessionEntity;
    activeArtifact: CreationArtifactEntity | null;
    intentResult: z.infer<typeof intentClassifierOutputSchema>;
    assessment: CreativeStateAssessment | null;
    readinessEvaluation: ConceptReadinessEvaluation | null;
    userText: string;
  }): TurnActionDecision {
    const { session, activeArtifact, intentResult, assessment, readinessEvaluation, userText } = params;
    const intent = intentResult.intent;

    if (intent === "pause") {
      return { action: "pause", reason: "Explicit user pause command." };
    }
    if (intent === "retry") {
      return { action: "retry", reason: "Explicit user retry command." };
    }
    if (intent === "go_back") {
      return {
        action: "go_back",
        reason: "User requested returning to a prior stage.",
        goBackTargetStage: intentResult.goBackTargetStage ?? "concept_review",
      };
    }

    if (session.stage === "idea_capture") {
      return {
        action:
          assessment?.recommendedAction === "ask_question" ? "ask_question" : "develop_concept",
        reason: "Idea discovery & progressive concept synthesis.",
      };
    }

    if (session.stage === "completed" || session.stage === "story_director") {
      return {
        action: "direct_story",
        reason: "Session in Story Director / completed stage.",
      };
    }

    if (session.stage === "universe_creation_confirmation") {
      if (
        intent === "authorize_universe_creation" &&
        isExplicitUniverseAuthorizationText(userText) &&
        !hasObjectionOrQuestionMarkers(userText)
      ) {
        return {
          action: "start_universe_generation",
          reason: "Explicit user authorization confirmed for universe creation.",
          targetArtifactType: "universe_creation_brief",
        };
      }
      if (
        isNonAuthorizingAffirmationOrDelegationText(userText) &&
        !hasExplicitChangeMarkers(userText) &&
        !userText.includes("?")
      ) {
        return {
          action: "request_universe_confirmation",
          reason: "Non-authorizing affirmation or delegation requires explicit build confirmation.",
          targetArtifactType: "universe_creation_brief",
        };
      }
      if (
        intent === "request_change" ||
        intent === "give_feedback" ||
        intent === "revise_concept" ||
        intent === "request_alternatives" ||
        intent === "explore_alternatives" ||
        intent === "provide_idea" ||
        intent === "answer_question"
      ) {
        return {
          action: "revise_universe_brief",
          reason: "Refining Universe Creation Brief assumptions before authorization.",
          targetArtifactType: "universe_creation_brief",
          ...(intentResult.targetSection ? { targetSection: intentResult.targetSection } : {}),
        };
      }
      if (intent === "ask_question" || intent === "request_explanation") {
        return {
          action: "handle_question",
          reason: "Answering creator question about the Universe Creation Brief.",
          targetArtifactType: "universe_creation_brief",
        };
      }
      return {
        action: "request_universe_confirmation",
        reason: "Ambiguous affirmation or delegation requires explicit universe build authorization.",
        targetArtifactType: "universe_creation_brief",
      };
    }

    if (session.stage === "concept_review" || session.stage === "concept_approval") {
      if (intent === "approve" && activeArtifact) {
        if (readinessEvaluation && !readinessEvaluation.isReady) {
          return {
            action: "present_concept_review",
            reason: "Blocking concept readiness issues must be resolved before approving.",
            targetArtifactType: "story_concept",
          };
        }
        return {
          action: "prepare_universe_brief",
          reason: "Concept approved and ready; preparing Universe Creation Brief for confirmation.",
          targetArtifactType: "story_concept",
        };
      }
      if (intent === "request_alternatives" || intent === "explore_alternatives") {
        return {
          action: "explore_alternatives",
          reason: "Exploring alternative creative directions for Story Concept.",
          targetArtifactType: "story_concept",
          ...(intentResult.targetSection ? { targetSection: intentResult.targetSection } : {}),
        };
      }
      if (intent === "ask_question" || intent === "request_explanation") {
        return {
          action: "handle_question",
          reason: "Answering question about the Story Concept.",
          targetArtifactType: "story_concept",
        };
      }
      if (activeArtifact) {
        return {
          action: "revise_concept",
          reason: "Applying creator feedback to Story Concept and dependent sections.",
          targetArtifactType: "story_concept",
          ...(intentResult.targetSection ? { targetSection: intentResult.targetSection } : {}),
          ...(intentResult.targetEntityNameOrId
            ? { targetEntity: intentResult.targetEntityNameOrId }
            : {}),
        };
      }
    }

    if (intent === "approve" && activeArtifact) {
      return {
        action: "approve_stage_artifact",
        reason: `Approving active artifact in stage '${session.stage}'.`,
        targetArtifactType: activeArtifact.artifactType,
      };
    }
    if (intent === "ask_question" || intent === "request_explanation") {
      return {
        action: "handle_question",
        reason: "Answering creator question about active stage artifact.",
      };
    }
    if (activeArtifact) {
      return {
        action:
          intent === "request_alternatives" || intent === "explore_alternatives"
            ? "explore_alternatives"
            : "revise_active_artifact",
        reason: "Applying targeted feedback to stage artifact.",
        targetArtifactType: intentResult.targetArtifactType ?? activeArtifact.artifactType,
        ...(intentResult.targetSection ? { targetSection: intentResult.targetSection } : {}),
        ...(intentResult.targetEntityNameOrId
          ? { targetEntity: intentResult.targetEntityNameOrId }
          : {}),
      };
    }

    return {
      action: "handle_question",
      reason: "Fallback contextual conversation reply.",
    };
  }

  private async executeActionForTurn(params: {
    session: CreationSessionEntity;
    userId: string;
    messageId: string;
    userText: string;
    activeArtifact: CreationArtifactEntity | null;
    latestArtifacts: CreationArtifactEntity[];
    recentMessages: CreationMessageEntity[];
    decisions: CreationDecisionEntity[];
    intentResult: z.infer<typeof intentClassifierOutputSchema>;
    assessment: CreativeStateAssessment | null;
    readinessEvaluation: ConceptReadinessEvaluation | null;
    actionDecision: TurnActionDecision;
  }): Promise<TurnExecutionOutcome> {
    const {
      session,
      userId,
      messageId,
      userText,
      activeArtifact,
      latestArtifacts,
      recentMessages,
      decisions,
      intentResult,
      assessment,
      readinessEvaluation,
      actionDecision,
    } = params;

    switch (actionDecision.action) {
      case "pause": {
        await this.sessionService.pauseSession(userId, session.id);
        return {
          doneMessage: "Paused",
          messageType: "status",
          alreadyPersistedByService: true,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [],
        };
      }
      case "retry": {
        const message = await this.handleRetry(session, userId, messageId);
        return {
          doneMessage: message,
          messageType: "status",
          alreadyPersistedByService: true,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [],
        };
      }
      case "go_back": {
        const targetStage = actionDecision.goBackTargetStage ?? "concept_review";
        const message = await this.handleGoBack(session, targetStage, latestArtifacts, messageId);
        return {
          doneMessage: message,
          messageType: "review_prompt",
          alreadyPersistedByService: true,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [],
        };
      }
      case "ask_question":
      case "develop_concept": {
        return this.handleIdeaCaptureTurn({
          session,
          recentMessages,
          decisions,
          assessment,
          text: userText,
          intent: intentResult.intent,
        });
      }
      case "direct_story": {
        const message = await this.handleStoryDirectorTurn(
          session,
          userText,
          recentMessages,
          latestArtifacts,
          messageId,
        );
        return {
          doneMessage: message,
          messageType: "text",
          alreadyPersistedByService: true,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [],
        };
      }
      case "present_concept_review": {
        const blockers = readinessEvaluation?.blockingIssues ?? [];
        const blockerText =
          blockers.length > 0
            ? [
                "Before I lock in this Story Concept and prepare the Universe Creation Brief, there are a few things we should resolve:",
                ...blockers.map(
                  (b, idx) =>
                    `${idx + 1}. **${b.topic.replace(/_/g, " ")}**: ${b.reason}${
                      b.questionOrRecommendation ? ` — ${b.questionOrRecommendation}` : ""
                    }`,
                ),
                "",
                "Share your preference (or say **\"you decide\"** if you'd like me to resolve them cleanly).",
              ].join("\n")
            : "Your Story Concept is ready in the preview panel. Let me know if you'd like adjustments or approve when ready.";
        return {
          doneMessage: blockerText,
          messageType: "review_prompt",
          structuredPayload: {
            stage: session.stage,
            ...(activeArtifact ? { artifactId: activeArtifact.id, artifactType: activeArtifact.artifactType } : {}),
            ...(readinessEvaluation ? { readinessEvaluation } : {}),
          },
          alreadyPersistedByService: false,
          ...(readinessEvaluation
            ? {
                nextCreativeState: sessionCreativeStateSchema.parse({
                  ...(session.creativeState ?? {}),
                  lastReadinessEvaluation: readinessEvaluation,
                  lastAssessmentSummary: assessment?.reasoning ?? null,
                }),
              }
            : {}),
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: readinessEvaluation
            ? [
                {
                  eventName: "concept_readiness_evaluated",
                  stage: session.stage,
                  artifactType: "story_concept",
                  metadata: {
                    isReady: readinessEvaluation.isReady,
                    blockerCount: readinessEvaluation.blockingIssues.length,
                  },
                },
              ]
            : [],
        };
      }
      case "prepare_universe_brief": {
        const conceptArtifact =
          (activeArtifact?.artifactType === "story_concept" ? activeArtifact : null) ??
          latestArtifacts.find((a) => a.artifactType === "story_concept" && a.status !== "superseded") ??
          null;
        if (!conceptArtifact) {
          return {
            doneMessage: "Story Concept artifact is missing.",
            messageType: "error",
            alreadyPersistedByService: false,
            decisionUpdates: [],
            createdArtifacts: [],
            analyticsEvents: [],
          };
        }
        try {
          const prepared = await this.workflowObserver.prepareConceptBriefForConfirmation({
            sessionId: session.id,
            userId,
            conceptArtifact,
            comment: userText,
            inReplyToMessageId: messageId,
          });
          return {
            doneMessage: prepared.message.content,
            messageType: "review_prompt",
            alreadyPersistedByService: true,
            decisionUpdates: [],
            createdArtifacts: [],
            analyticsEvents: [],
          };
        } catch (err) {
          const errMsg =
            err instanceof Error ? err.message : "Could not approve Story Concept right now.";
          return {
            doneMessage: errMsg,
            messageType: "error",
            alreadyPersistedByService: false,
            decisionUpdates: [],
            createdArtifacts: [],
            analyticsEvents: [],
          };
        }
      }
      case "request_universe_confirmation": {
        const briefArt =
          (activeArtifact?.artifactType === "universe_creation_brief" ? activeArtifact : null) ??
          latestArtifacts.find(
            (a) => a.artifactType === "universe_creation_brief" && a.status !== "superseded",
          ) ??
          null;
        const parsedBrief = briefArt
          ? universeCreationBriefArtifactSchema.safeParse(briefArt.content)
          : null;
        const title = parsedBrief?.success ? parsedBrief.data.workingUniverseTitle : session.title;
        const promptReply = [
          `Your Story Concept for **${title}** is approved, and the Universe Creation Brief is ready for review — I haven't started generating the Universe yet.`,
          ...(parsedBrief?.success
            ? [
                `Summary: ${parsedBrief.data.narrativeFoundation}`,
                `Let me know if you want to adjust any part of the brief first.`,
              ]
            : []),
          "",
          "Are you ready for me to build this universe? (Click **Build this universe** or say **\"Yes, build this universe.\"**)",
        ].join("\n");
        return {
          doneMessage: promptReply,
          messageType: "review_prompt",
          structuredPayload: {
            stage: "universe_creation_confirmation",
            awaitingExplicitUniverseAuthorization: true,
            ...(briefArt
              ? { artifactId: briefArt.id, artifactType: "universe_creation_brief", revision: briefArt.revision }
              : {}),
          },
          alreadyPersistedByService: false,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [],
        };
      }
      case "start_universe_generation": {
        const conceptArt = latestArtifacts.find((a) => a.artifactType === "story_concept") ?? null;
        const briefArt =
          (activeArtifact?.artifactType === "universe_creation_brief" ? activeArtifact : null) ??
          latestArtifacts.find(
            (a) => a.artifactType === "universe_creation_brief" && a.status !== "superseded",
          ) ??
          null;
        if (!conceptArt || !briefArt || !isExplicitUniverseAuthorizationText(userText)) {
          return {
            doneMessage:
              "Before building the universe, please confirm the Universe Creation Brief explicitly by clicking **Build this universe** or saying \"Yes, build this universe.\"",
            messageType: "review_prompt",
            alreadyPersistedByService: false,
            decisionUpdates: [],
            createdArtifacts: [],
            analyticsEvents: [],
          };
        }
        try {
          await this.workflowObserver.dispatchAuthorizedUniverseWorkflow({
            sessionId: session.id,
            userId,
            expectedConceptRevision: conceptArt.revision,
            expectedBriefRevision: briefArt.revision,
            authorizationMethod: "natural_language",
            authorizationText: userText,
            idempotencyKey: `creation:${session.id}:nl:${messageId}`,
            inReplyToMessageId: messageId,
          });
          return {
            doneMessage: "Universe creation authorized and queued.",
            messageType: "status",
            alreadyPersistedByService: true,
            decisionUpdates: [],
            createdArtifacts: [],
            analyticsEvents: [],
          };
        } catch (err) {
          const errMsg =
            err instanceof Error
              ? err.message
              : "Could not authorize universe creation right now.";
          return {
            doneMessage: errMsg,
            messageType: "error",
            alreadyPersistedByService: false,
            decisionUpdates: [],
            createdArtifacts: [],
            analyticsEvents: [],
          };
        }
      }
      case "approve_stage_artifact": {
        if (!activeArtifact) {
          return {
            doneMessage: "There is no active artifact to approve at this stage.",
            messageType: "text",
            alreadyPersistedByService: false,
            decisionUpdates: [],
            createdArtifacts: [],
            analyticsEvents: [],
          };
        }
        const message = await this.handleConversationalApproval(
          session,
          activeArtifact,
          userText,
          messageId,
        );
        return {
          doneMessage: message,
          messageType: "status",
          alreadyPersistedByService: true,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [],
        };
      }
      case "revise_concept":
      case "explore_alternatives":
      case "revise_universe_brief":
      case "revise_active_artifact": {
        const matchedTargetArtifact = actionDecision.targetArtifactType
          ? latestArtifacts.find(
              (a) => a.artifactType === actionDecision.targetArtifactType && a.status !== "superseded",
            )
          : undefined;
        const targetArtifact = matchedTargetArtifact ?? activeArtifact;
        if (!targetArtifact) {
          const message = await this.handleContextualQuestion(
            session,
            null,
            recentMessages,
            userText,
            messageId,
          );
          return {
            doneMessage: message,
            messageType: "text",
            alreadyPersistedByService: true,
            decisionUpdates: [],
            createdArtifacts: [],
            analyticsEvents: [],
          };
        }
        return this.handleArtifactRevisionTurn({
          session,
          artifact: targetArtifact,
          allArtifacts: latestArtifacts,
          recentMessages,
          decisions,
          feedback: userText,
          requestAlternatives: actionDecision.action === "explore_alternatives",
          ...(actionDecision.targetSection !== undefined
            ? { targetSection: actionDecision.targetSection }
            : {}),
          ...(actionDecision.targetEntity !== undefined
            ? { targetEntity: actionDecision.targetEntity }
            : {}),
        });
      }
      case "handle_question":
      default: {
        const message = await this.handleContextualQuestion(
          session,
          activeArtifact,
          recentMessages,
          userText,
          messageId,
        );
        return {
          doneMessage: message,
          messageType: "text",
          alreadyPersistedByService: true,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [],
        };
      }
    }
  }

  private async persistTurnOutcome(params: {
    sessionId: string;
    userId: string;
    messageId: string;
    outcome: TurnExecutionOutcome;
  }): Promise<void> {
    const { sessionId, userId, messageId, outcome } = params;
    await this.deps.uow.runInTransaction(async (tx) => {
      const freshSession = await tx.creationSessions.findById(sessionId);
      if (!freshSession) return;

      if (outcome.decisionUpdates.length > 0 && tx.creationDecisions) {
        await tx.creationDecisions.upsertMany(sessionId, outcome.decisionUpdates);
      }

      let latestArtifact: CreationArtifactEntity | null = null;
      for (const artSpec of outcome.createdArtifacts) {
        const created = await tx.creationArtifacts.createRevision({
          sessionId: freshSession.id,
          artifactType: artSpec.artifactType,
          status: artSpec.status,
          source: "ai",
          title: artSpec.title,
          content: artSpec.content,
          changeSummary: artSpec.changeSummary,
        });
        await tx.creationArtifacts.markPreviousSuperseded(
          freshSession.id,
          artSpec.artifactType,
          created.id,
        );
        latestArtifact = created;
      }

      const sessionPatch: Partial<CreationSessionEntity> = {};
      if (outcome.nextTitle !== undefined) sessionPatch.title = outcome.nextTitle;
      if (outcome.nextStage !== undefined) sessionPatch.stage = outcome.nextStage;
      if (outcome.nextBrief !== undefined) sessionPatch.briefSummary = outcome.nextBrief;
      if (outcome.nextCreativeState !== undefined) {
        sessionPatch.creativeState = outcome.nextCreativeState;
      }
      if (latestArtifact) sessionPatch.activeArtifactId = latestArtifact.id;

      if (Object.keys(sessionPatch).length > 0) {
        await tx.creationSessions.update(freshSession.id, sessionPatch, freshSession.version);
      }

      const basePayload: Record<string, unknown> = {
        ...(outcome.structuredPayload ?? {}),
        inReplyToMessageId: messageId,
      };
      if (latestArtifact && basePayload["artifactId"] === undefined) {
        basePayload["artifactId"] = latestArtifact.id;
        basePayload["artifactType"] = latestArtifact.artifactType;
        basePayload["revision"] = latestArtifact.revision;
      }

      await tx.creationMessages.create({
        sessionId: freshSession.id,
        role: "assistant",
        messageType: outcome.messageType,
        content: outcome.doneMessage,
        structuredPayload: basePayload,
      });

      for (const evt of outcome.analyticsEvents) {
        await tx.creationAnalytics.record({
          sessionId: freshSession.id,
          userId,
          eventName: evt.eventName,
          stage: evt.stage,
          ...(evt.artifactType ? { artifactType: evt.artifactType } : {}),
          ...(evt.metadata ? { metadata: evt.metadata } : {}),
        });
      }
    });
  }

  private async handleIdeaCaptureTurn(params: {
    session: CreationSessionEntity;
    recentMessages: CreationMessageEntity[];
    decisions: CreationDecisionEntity[];
    assessment: CreativeStateAssessment | null;
    text: string;
    intent: UserIntent;
  }): Promise<TurnExecutionOutcome> {
    const { session, recentMessages, decisions, assessment, text, intent } = params;
    const explicitRejections = extractRejectedIdeaPhrases(text);

    let extracted: z.infer<typeof ideaExtractorOutputSchema> = {
      subgenres: [],
      themes: [],
      explicitUserConstraints: [text],
      delegatedDimensions: isDelegationPhrase(text)
        ? ["genre", "tone", "protagonist", "setting"]
        : [],
      openQuestions: [],
      rejectedIdeas: explicitRejections,
      decisionUpdates: [],
    };

    try {
      extracted = await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId: "director.idea-extractor.v1",
        context: {
          currentBrief: session.briefSummary,
          creativeDecisions: summarizeDecisionsForPrompt(decisions),
          recentMessages: recentMessages.slice(-6).map((m) => ({
            role: m.role,
            content: m.content,
          })),
          latestUserMessage: text,
        },
        schema: ideaExtractorOutputSchema,
        schemaName: "director_idea_extraction",
        maxTokens: 1000,
        temperature: 0.2,
      });
    } catch {
      // Keep safe extraction fallback
    }

    const decisionUpdates: CreativeDecisionUpdate[] = [...extracted.decisionUpdates];
    const rejectionPhrases = Array.from(
      new Set([
        ...explicitRejections,
        ...extracted.rejectedIdeas,
        ...(assessment?.rejectedDirectionsDetected ?? []).map((r) => r.rejectedValue),
      ]),
    );
    for (const phrase of rejectionPhrases) {
      decisionUpdates.push({
        topic: `avoid_${toDecisionSlug(phrase)}`,
        value: phrase,
        status: "user_rejected",
        origin: "user",
        relatedSections: ["contentBoundaries", "premise", "settingHook", "centralConflict"],
        rationale: "Rejected by creator during idea discovery",
      });
    }

    const recordUserChoice = (
      topic: string,
      value: string | undefined,
      relatedSections: string[],
    ) => {
      if (!value || !value.trim()) return;
      if (
        rejectionPhrases.some((r) => value.toLowerCase().includes(r.toLowerCase())) ||
        decisions.some(
          (d) =>
            d.status === "user_rejected" && value.toLowerCase().includes(d.value.toLowerCase()),
        )
      ) {
        return;
      }
      decisionUpdates.push({
        topic,
        value: value.trim().slice(0, 1800),
        status: "user_established",
        origin: "user",
        relatedSections,
        rationale: "Established in creator idea input",
      });
    };

    recordUserChoice("working_title", extracted.workingTitle ?? extracted.titleHint, ["title"]);
    recordUserChoice("premise", extracted.premise, ["premise", "logline"]);
    recordUserChoice("genre", extracted.genre, ["genre", "subgenres"]);
    recordUserChoice("tone", extracted.tone, ["tone"]);
    recordUserChoice("narrative_hook", extracted.narrativeHook, ["logline", "episode1Hook"]);
    recordUserChoice("setting", extracted.settingSummary, ["settingHook"]);
    recordUserChoice("protagonist", extracted.protagonistConcept, ["protagonistHook", "episode1Hook"]);
    recordUserChoice("central_conflict", extracted.centralConflict, ["centralConflict", "stakes"]);
    recordUserChoice("central_mystery", extracted.centralMystery, ["centralMystery", "centralConflict"]);
    recordUserChoice("stakes", extracted.stakes, ["stakes", "centralConflict"]);

    const updatedBoundaries =
      rejectionPhrases.length > 0
        ? {
            ageRating: session.briefSummary.contentBoundaries.ageRating,
            exclusions: Array.from(
              new Set([...session.briefSummary.contentBoundaries.exclusions, ...rejectionPhrases]),
            ),
          }
        : undefined;

    const updatedBrief = mergeCreativeBrief(session.briefSummary, {
      ...(extracted.workingTitle ? { workingTitle: extracted.workingTitle } : {}),
      ...(extracted.titleHint ? { titleHint: extracted.titleHint } : {}),
      premise: extracted.premise || session.briefSummary.premise || text,
      ...(extracted.genre ? { genre: extracted.genre } : {}),
      subgenres: extracted.subgenres,
      ...(extracted.tone ? { tone: extracted.tone } : {}),
      ...(extracted.narrativeHook ? { narrativeHook: extracted.narrativeHook } : {}),
      ...(extracted.targetAudience ? { targetAudience: extracted.targetAudience } : {}),
      ...(updatedBoundaries ? { contentBoundaries: updatedBoundaries } : {}),
      ...(extracted.settingSummary ? { settingSummary: extracted.settingSummary } : {}),
      ...(extracted.protagonistConcept
        ? { protagonistConcept: extracted.protagonistConcept }
        : {}),
      ...(extracted.antagonistConcept ? { antagonistConcept: extracted.antagonistConcept } : {}),
      ...(extracted.centralConflict ? { centralConflict: extracted.centralConflict } : {}),
      ...(extracted.centralMystery ? { centralMystery: extracted.centralMystery } : {}),
      ...(extracted.stakes ? { stakes: extracted.stakes } : {}),
      themes: extracted.themes,
      ...(extracted.requestedFormat ? { requestedFormat: extracted.requestedFormat } : {}),
      ...(extracted.requestedDurationMinutes !== undefined
        ? { requestedDurationMinutes: extracted.requestedDurationMinutes }
        : {}),
      ...(extracted.targetEpisodeCount !== undefined
        ? { targetEpisodeCount: extracted.targetEpisodeCount }
        : {}),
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

    let focusedQuestion: string | undefined;
    let questionRecommendation: string | undefined;
    let questionWhyItMatters: string | undefined;
    let creativeObservation: string | undefined;

    if (!readyForConcept) {
      try {
        const gapRes = await runStructuredPrompt({
          chatModel: this.deps.chatModel,
          promptId: "director.gap-analyzer.v1",
          context: {
            brief: updatedBrief,
            creativeDecisions: summarizeDecisionsForPrompt(decisions),
            priorAssistantQuestions: assistantQuestionsCount,
            latestUserMessage: text,
          },
          schema: gapAnalyzerOutputSchema,
          schemaName: "director_gap_analysis",
          maxTokens: 600,
          temperature: 0.2,
        });
        readyForConcept = gapRes.readyForConcept || assistantQuestionsCount >= 1;
        focusedQuestion = gapRes.focusedQuestion ?? gapRes.questions[0];
        questionRecommendation = gapRes.recommendation;
        questionWhyItMatters = gapRes.whyItMatters;
        creativeObservation = gapRes.creativeObservation;
      } catch {
        readyForConcept = true;
      }
    }

    if (!readyForConcept && focusedQuestion) {
      const briefWithQuestions = mergeCreativeBrief(updatedBrief, {
        openQuestions: [focusedQuestion],
      });
      const replyParts: string[] = [];
      if (creativeObservation) {
        replyParts.push(creativeObservation);
      } else if (extracted.creativePotential) {
        replyParts.push(extracted.creativePotential);
      } else {
        replyParts.push("Great seed — this already has strong dramatic tension.");
      }
      replyParts.push(`**One focused question:** ${focusedQuestion}`);
      if (questionRecommendation) {
        replyParts.push(`**My recommendation:** ${questionRecommendation}`);
      }
      if (questionWhyItMatters) {
        replyParts.push(`*Why this matters:* ${questionWhyItMatters}`);
      }
      replyParts.push(
        `(Or say **"you decide"** and I'll lock in my recommendation and draft the Story Concept right now.)`,
      );
      const replyContent = replyParts.join("\n\n");

      return {
        doneMessage: replyContent,
        messageType: "question",
        structuredPayload: {
          questions: [focusedQuestion],
          ...(questionRecommendation ? { recommendation: questionRecommendation } : {}),
          ...(questionWhyItMatters ? { whyItMatters: questionWhyItMatters } : {}),
        },
        alreadyPersistedByService: false,
        nextBrief: briefWithQuestions,
        nextCreativeState: sessionCreativeStateSchema.parse({
          ...(session.creativeState ?? {}),
          lastAssessmentSummary: assessment?.reasoning ?? null,
        }),
        decisionUpdates,
        createdArtifacts: [],
        analyticsEvents: [],
      };
    }

    // Synthesize initial Story Concept
    const rejectedForPrompt = [
      ...decisions.filter((d) => d.status === "user_rejected").map((d) => d.value),
      ...rejectionPhrases,
    ];
    let generatedConcept: StoryConceptArtifact;
    let assistantMessage: string;
    let aiDecisionProposals: CreativeDecisionUpdate[] = [];

    try {
      const res = await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId: "director.concept-generator.v1",
        context: {
          brief: updatedBrief,
          creativeDecisions: summarizeDecisionsForPrompt(decisions),
          rejectedDecisions: rejectedForPrompt,
          latestUserMessage: text,
        },
        schema: conceptGenerationOutputSchema,
        schemaName: "director_story_concept",
        maxTokens: 1500,
        temperature: 0.4,
      });
      generatedConcept = res.concept;
      assistantMessage = res.assistantMessage;
      aiDecisionProposals = res.aiDecisionsProposed;
    } catch {
      generatedConcept = storyConceptArtifactSchema.parse({
        title: updatedBrief.workingTitle || updatedBrief.titleHint || "Untitled Echoes",
        logline: updatedBrief.narrativeHook || updatedBrief.premise || text,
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
        ...(updatedBrief.centralMystery ? { centralMystery: updatedBrief.centralMystery } : {}),
        ...(updatedBrief.stakes ? { stakes: updatedBrief.stakes } : {}),
        episode1Hook: "An unexpected anomaly forces the protagonist into action.",
        themes: updatedBrief.themes.length > 0 ? updatedBrief.themes : ["Truth", "Resilience"],
        targetFormat: updatedBrief.requestedFormat,
        targetDurationMinutes: updatedBrief.requestedDurationMinutes,
      });
      assistantMessage = `I've drafted the Story Concept for **${generatedConcept.title}**. Review it in the panel on the right — you can edit any section directly, ask for changes in chat, or approve it to prepare your Universe Creation Brief.`;
    }

    const syncedBrief = mergeCreativeBrief(updatedBrief, {
      workingTitle: generatedConcept.title,
      titleHint: generatedConcept.title,
      premise: generatedConcept.premise,
      genre: generatedConcept.genre,
      tone: generatedConcept.tone,
      narrativeHook: generatedConcept.logline,
      centralConflict: generatedConcept.centralConflict,
      ...(generatedConcept.centralMystery
        ? { centralMystery: generatedConcept.centralMystery }
        : {}),
      ...(generatedConcept.stakes ? { stakes: generatedConcept.stakes } : {}),
      openQuestions: [],
    });

    const conceptAiDecisions = buildDecisionUpdatesFromConcept({
      concept: generatedConcept,
      origin: "ai",
      status: "ai_proposed",
      artifactRevision: 1,
      rationale: "Proposed in initial Story Concept draft",
    });
    const combinedDecisionUpdates: CreativeDecisionUpdate[] = [
      ...conceptAiDecisions,
      ...aiDecisionProposals,
      ...decisionUpdates,
    ];

    const simulatedDecisionEntities: CreationDecisionEntity[] = [
      ...decisions,
      ...toSimulatedDecisionEntities(session.id, combinedDecisionUpdates, "preview"),
    ];

    const conceptReadiness = evaluateConceptReadiness({
      concept: generatedConcept,
      brief: syncedBrief,
      decisions: simulatedDecisionEntities,
      conceptRevision: 1,
    });

    return {
      doneMessage: assistantMessage,
      messageType: "review_prompt",
      structuredPayload: {
        stage: "concept_review",
        artifactType: "story_concept",
        readinessEvaluation: conceptReadiness,
      },
      alreadyPersistedByService: false,
      nextTitle: generatedConcept.title,
      nextStage: "concept_review",
      nextBrief: syncedBrief,
      nextCreativeState: sessionCreativeStateSchema.parse({
        ...(session.creativeState ?? {}),
        lastReadinessEvaluation: conceptReadiness,
        lastAssessmentSummary: assessment?.reasoning ?? null,
      }),
      decisionUpdates: combinedDecisionUpdates,
      createdArtifacts: [
        {
          artifactType: "story_concept",
          title: generatedConcept.title,
          content: generatedConcept,
          status: "in_review",
          changeSummary: "Initial Story Concept draft",
        },
      ],
      analyticsEvents: [
        {
          eventName: "concept_readiness_evaluated",
          stage: "concept_review",
          artifactType: "story_concept",
          metadata: {
            isReady: conceptReadiness.isReady,
            blockerCount: conceptReadiness.blockingIssues.length,
          },
        },
      ],
    };
  }

  private async handleArtifactRevisionTurn(params: {
    session: CreationSessionEntity;
    artifact: CreationArtifactEntity;
    allArtifacts: CreationArtifactEntity[];
    recentMessages?: CreationMessageEntity[];
    decisions?: CreationDecisionEntity[];
    messageId?: string;
    feedback: string;
    requestAlternatives: boolean;
    targetSection?: string;
    targetEntity?: string;
  }): Promise<TurnExecutionOutcome> {
    const {
      session,
      artifact,
      allArtifacts,
      recentMessages = [],
      decisions = [],
      messageId,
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
        const nextFormat = detectRequestedEpisodeFormatFromText(feedback);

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
            structuredPayload: {
              generationRunId: run.id,
              ...(messageId ? { inReplyToMessageId: messageId } : {}),
            },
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
                ...(nextFormat
                  ? { regenerateFormat: nextFormat, regenerateOutputFormat: nextFormat }
                  : {}),
                comment: feedback,
              },
            },
            {
              jobId: buildGenerationJobId(run.id, "resume"),
            },
          );
        }
        return {
          doneMessage: "Regenerating Episode draft with your feedback.",
          messageType: "status",
          alreadyPersistedByService: true,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [],
        };
      }
    }

    const explicitRejections = extractRejectedIdeaPhrases(feedback);
    const feedbackRejectionDecisions: CreativeDecisionUpdate[] = explicitRejections.map((phrase) => ({
      topic: `avoid_${toDecisionSlug(phrase)}`,
      value: phrase,
      status: "user_rejected",
      origin: "user",
      relatedSections: ["contentBoundaries", "premise", "settingHook", "centralConflict"],
      artifactType: artifact.artifactType,
      artifactRevision: artifact.revision,
      rationale: "Rejected explicitly in revision feedback",
    }));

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
      decisions,
      feedback,
      requestAlternatives,
      ...(targetSection !== undefined ? { targetSection } : {}),
      ...(targetEntity !== undefined ? { targetEntity } : {}),
    });

    const extraPlanRejections: CreativeDecisionUpdate[] = patchPlan.rejectedIdeasToAvoid.map(
      (phrase) => ({
        topic: `avoid_${toDecisionSlug(phrase)}`,
        value: phrase,
        status: "user_rejected",
        origin: "user",
        relatedSections: ["contentBoundaries"],
        artifactType: artifact.artifactType,
        artifactRevision: artifact.revision,
        rationale: "Extracted rejection boundary from revision feedback",
      }),
    );

    const pendingDecisions: CreationDecisionEntity[] = [
      ...decisions,
      ...toSimulatedDecisionEntities(
        session.id,
        [...feedbackRejectionDecisions, ...extraPlanRejections],
        "pending-rej",
      ),
    ];

    if (patchPlan.patches.length === 0) {
      return {
        doneMessage: patchPlan.summary,
        messageType: "text",
        alreadyPersistedByService: false,
        decisionUpdates: [...feedbackRejectionDecisions, ...extraPlanRejections, ...patchPlan.decisionUpdates],
        createdArtifacts: [],
        analyticsEvents: [],
      };
    }

    const decisionViolations = findPatchDecisionViolations({
      patches: patchPlan.patches,
      decisions: pendingDecisions,
      userFeedbackText: feedback,
      ...(targetSection !== undefined ? { targetSection } : {}),
    });

    let candidatePlan = patchPlan;
    if (decisionViolations.length > 0) {
      const repaired = await this.repairPatchPlanDecisionViolations({
        promptKey,
        session,
        artifact,
        recentContext,
        decisions: pendingDecisions,
        feedback,
        requestAlternatives,
        violations: decisionViolations,
        ...(targetSection !== undefined ? { targetSection } : {}),
        ...(targetEntity !== undefined ? { targetEntity } : {}),
      });
      if (repaired) {
        candidatePlan = repaired;
      } else {
        return {
          doneMessage: `I held back automatic edits that would violate your established creative constraints (${decisionViolations.join(" ")}). Tell me if you want to intentionally override that decision or specify another change.`,
          messageType: "text",
          alreadyPersistedByService: false,
          decisionUpdates: [...feedbackRejectionDecisions, ...extraPlanRejections],
          createdArtifacts: [],
          analyticsEvents: [],
        };
      }
    }

    const applied = await this.applyRevisionPatchesWithRecovery({
      session,
      artifact,
      promptKey,
      patchPlan: candidatePlan,
      recentContext,
      feedback,
      ...(targetSection !== undefined ? { targetSection } : {}),
      ...(targetEntity !== undefined ? { targetEntity } : {}),
    });
    if (!applied.ok) {
      return {
        doneMessage: applied.reply,
        messageType: "text",
        alreadyPersistedByService: false,
        decisionUpdates: [...feedbackRejectionDecisions, ...extraPlanRejections],
        createdArtifacts: [],
        analyticsEvents: [],
      };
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
          await this.sessionService.patchArtifact(
            session.userId,
            session.id,
            relArtifact.id,
            {
              expectedRevision: relArtifact.revision,
              content: {
                ...relArtifact.content,
                relationships: validRels,
                summary: "Updated relationships to match cast revisions.",
              },
              changeSummary: "Pruned dangling relationships after character revision",
            },
            { sourceMode: "ai_revision" },
          );
        }
      }
    }

    const extraDecisionUpdates: CreativeDecisionUpdate[] = [
      ...feedbackRejectionDecisions,
      ...extraPlanRejections,
      ...candidatePlan.decisionUpdates,
    ];
    let nextReadiness: ConceptReadinessEvaluation | null = null;
    const analyticsEvents: TurnExecutionOutcome["analyticsEvents"] = [
      {
        eventName: "revision_requested",
        stage: session.stage,
        artifactType: artifact.artifactType,
        metadata: { revision: patched.artifact.revision },
      },
    ];

    if (artifact.artifactType === "story_concept") {
      const parsedConcept = storyConceptArtifactSchema.safeParse(patched.artifact.content);
      if (parsedConcept.success) {
        const refreshedDecisions = this.deps.repos.creationDecisions
          ? await this.deps.repos.creationDecisions.listBySession(session.id)
          : pendingDecisions;
        nextReadiness = evaluateConceptReadiness({
          concept: parsedConcept.data,
          brief: patched.session.briefSummary,
          decisions: refreshedDecisions,
          conceptRevision: patched.artifact.revision,
        });
        analyticsEvents.push({
          eventName: "concept_readiness_evaluated",
          stage: patched.session.stage,
          artifactType: "story_concept",
          metadata: {
            isReady: nextReadiness.isReady,
            blockerCount: nextReadiness.blockingIssues.length,
          },
        });
      }
    }

    const finalSummary =
      artifact.artifactType === "universe_creation_brief" &&
      !/are you ready for me to build this universe\??/i.test(summary)
        ? `${summary}\n\nAre you ready for me to build this universe?`
        : summary;

    return {
      doneMessage: finalSummary,
      messageType: "review_prompt",
      structuredPayload: {
        stage: patched.session.stage,
        artifactId: patched.artifact.id,
        artifactType: patched.artifact.artifactType,
        revision: patched.artifact.revision,
        ...(nextReadiness ? { readinessEvaluation: nextReadiness } : {}),
        ...(artifact.artifactType === "universe_creation_brief"
          ? { awaitingExplicitUniverseAuthorization: true }
          : {}),
      },
      alreadyPersistedByService: false,
      ...(nextReadiness || artifact.artifactType === "universe_creation_brief"
        ? {
            nextCreativeState: sessionCreativeStateSchema.parse({
              ...(patched.session.creativeState ?? {}),
              ...(nextReadiness ? { lastReadinessEvaluation: nextReadiness } : {}),
              ...(artifact.artifactType === "universe_creation_brief"
                ? { activeUniverseBriefRevision: patched.artifact.revision }
                : {}),
            }),
          }
        : {}),
      decisionUpdates: extraDecisionUpdates,
      createdArtifacts: [],
      analyticsEvents,
    };
  }

  private async repairPatchPlanDecisionViolations(params: {
    promptKey: PromptKey;
    session: CreationSessionEntity;
    artifact: CreationArtifactEntity;
    recentContext: Array<{ role: string; content: string }>;
    decisions: CreationDecisionEntity[];
    feedback: string;
    requestAlternatives: boolean;
    violations: string[];
    targetSection?: string;
    targetEntity?: string;
  }): Promise<z.infer<typeof feedbackToPatchOutputSchema> | null> {
    try {
      const repaired = await runStructuredPrompt({
        chatModel: this.deps.chatModel,
        promptId:
          params.promptKey === "director.concept-reviser.v1"
            ? "director.feedback-to-patch.v1"
            : params.promptKey,
        context: {
          artifactType: params.artifact.artifactType,
          baseRevision: params.artifact.revision,
          artifactContent: params.artifact.content,
          brief: params.session.briefSummary,
          creativeDecisions: summarizeDecisionsForPrompt(params.decisions),
          rejectedDecisions: params.decisions
            .filter((d) => d.status === "user_rejected")
            .map((d) => d.value),
          recentMessages: params.recentContext,
          feedback: params.feedback,
          targetSection: params.targetSection,
          targetEntity: params.targetEntity,
          previousValidationError: `Decision & rejection guardrails violated: ${params.violations.join("; ")}`,
        },
        schema: feedbackToPatchOutputSchema,
        schemaName: "director_artifact_patches_decision_repair",
        maxTokens: 1400,
        temperature: 0.15,
      });
      const remainingViolations = findPatchDecisionViolations({
        patches: repaired.patches,
        decisions: params.decisions,
        userFeedbackText: params.feedback,
        ...(params.targetSection !== undefined ? { targetSection: params.targetSection } : {}),
      });
      return remainingViolations.length === 0 ? repaired : null;
    } catch {
      return null;
    }
  }

  private async runConceptReviserPatchPlan(params: {
    session: CreationSessionEntity;
    artifact: CreationArtifactEntity;
    recentContext: Array<{ role: string; content: string }>;
    decisions?: CreationDecisionEntity[];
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
        creativeDecisions: summarizeDecisionsForPrompt(params.decisions ?? []),
        rejectedDecisions: (params.decisions ?? [])
          .filter((d) => d.status === "user_rejected")
          .map((d) => d.value),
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
      rejectedIdeasToAvoid: [],
      decisionUpdates: conceptRes.aiDecisionsProposed,
      dependentSections: [],
    };
  }

  private async generateRevisionPatchPlan(params: {
    promptKey: PromptKey;
    session: CreationSessionEntity;
    artifact: CreationArtifactEntity;
    recentContext: Array<{ role: string; content: string }>;
    decisions?: CreationDecisionEntity[];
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
      decisions = [],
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
          decisions,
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
          rejectedIdeasToAvoid: [],
          decisionUpdates: [],
          dependentSections: [],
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
          creativeDecisions: summarizeDecisionsForPrompt(decisions),
          rejectedDecisions: decisions
            .filter((d) => d.status === "user_rejected")
            .map((d) => d.value),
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
        rejectedIdeasToAvoid: [],
        decisionUpdates: [],
        dependentSections: [],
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
        { sourceMode: "ai_revision" },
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
          { sourceMode: "ai_revision" },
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
    inReplyToMessageId?: string,
  ): Promise<string> {
    const replyPayload = inReplyToMessageId ? { inReplyToMessageId } : {};
    try {
      const resolution = validateApprovalGate({
        session,
        artifact,
        userId: session.userId,
        expectedRevision: artifact.revision,
        intent: "approve",
      });

      if (resolution.approvalKind === "concept") {
        const prepared = await this.workflowObserver.prepareConceptBriefForConfirmation({
          sessionId: session.id,
          userId: session.userId,
          conceptArtifact: artifact,
          comment: text,
          ...(inReplyToMessageId ? { inReplyToMessageId } : {}),
        });
        return prepared.message.content;
      }

      if (resolution.approvalKind === "universe_creation_authorize") {
        if (!isExplicitUniverseAuthorizationText(text)) {
          const msg =
            "Before building the universe, please confirm explicitly with **Build this universe** or say \"Yes, build this universe.\"";
          await this.deps.uow.runInTransaction(async (tx) => {
            await tx.creationMessages.create({
              sessionId: session.id,
              role: "assistant",
              messageType: "review_prompt",
              content: msg,
              structuredPayload: {
                stage: "universe_creation_confirmation",
                awaitingExplicitUniverseAuthorization: true,
                ...replyPayload,
              },
            });
          });
          return msg;
        }
        const conceptArt = await this.deps.repos.creationArtifacts.findLatestByType(
          session.id,
          "story_concept",
        );
        if (!conceptArt) {
          throw new ValidationError("Story Concept artifact not found for universe authorization.");
        }
        await this.workflowObserver.dispatchAuthorizedUniverseWorkflow({
          sessionId: session.id,
          userId: session.userId,
          expectedConceptRevision: conceptArt.revision,
          expectedBriefRevision: artifact.revision,
          authorizationMethod: "natural_language",
          authorizationText: text,
          idempotencyKey: `creation:${session.id}:nl:${inReplyToMessageId ?? Date.now()}`,
          ...(inReplyToMessageId ? { inReplyToMessageId } : {}),
        });
        return "Universe creation authorized and queued.";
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
              ...replyPayload,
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
            structuredPayload: replyPayload,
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
            structuredPayload: replyPayload,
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
          structuredPayload: replyPayload,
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
          structuredPayload: replyPayload,
        });
      });
      return msg;
    }
  }

  private async handleGoBack(
    session: CreationSessionEntity,
    targetStage: CreationStage,
    latestArtifacts: CreationArtifactEntity[],
    inReplyToMessageId?: string,
  ): Promise<string> {
    const replyPayload = inReplyToMessageId ? { inReplyToMessageId } : {};
    if (!isValidStageTransition(session.stage, targetStage)) {
      const msg = `Cannot jump directly from '${session.stage}' to '${targetStage}'. Use the review steps in order or edit the active artifact directly.`;
      await this.deps.uow.runInTransaction(async (tx) => {
        await tx.creationMessages.create({
          sessionId: session.id,
          role: "assistant",
          messageType: "text",
          content: msg,
          structuredPayload: replyPayload,
        });
      });
      return msg;
    }

    const typeByStage: Partial<Record<CreationStage, CreationArtifactType>> = {
      concept_review: "story_concept",
      universe_creation_confirmation: "universe_creation_brief",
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
          ...replyPayload,
        },
      });
    });

    return `Moved back to ${targetStage}.`;
  }

  private async handleRetry(
    session: CreationSessionEntity,
    userId: string,
    inReplyToMessageId?: string,
  ): Promise<string> {
    const replyPayload = inReplyToMessageId ? { inReplyToMessageId } : {};
    if (!session.activeGenerationRunId) {
      const msg = "There is no failed workflow step to retry right now.";
      await this.deps.uow.runInTransaction(async (tx) => {
        await tx.creationMessages.create({
          sessionId: session.id,
          role: "assistant",
          messageType: "text",
          content: msg,
          structuredPayload: replyPayload,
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
          structuredPayload: replyPayload,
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
        structuredPayload: { generationRunId: createdRun.id, ...replyPayload },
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
    inReplyToMessageId?: string,
  ): Promise<string> {
    const replyPayload = inReplyToMessageId ? { inReplyToMessageId } : {};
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
        structuredPayload: replyPayload,
      });
    });

    return reply;
  }

  private async handleStoryDirectorTurn(
    session: CreationSessionEntity,
    text: string,
    recentMessages: CreationMessageEntity[],
    latestArtifacts: CreationArtifactEntity[],
    inReplyToMessageId?: string,
  ): Promise<string> {
    const replyPayload = inReplyToMessageId ? { inReplyToMessageId } : {};
    if (!session.universeId) {
      return this.handleContextualQuestion(
        session,
        null,
        recentMessages,
        text,
        inReplyToMessageId,
      );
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
            outputFormat: format,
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
          structuredPayload: { episodeId: ep.id, generationRunId: epRun.id, ...replyPayload },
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
            outputFormat: format,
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
          structuredPayload: { storyArcId: arc.id, generationRunId: arcRun.id, ...replyPayload },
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
        structuredPayload: replyPayload,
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

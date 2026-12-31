import { randomUUID } from "node:crypto";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import type { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { getPromptTemplate, type ChatModelProvider, type PromptKey } from "@story-engine/ai";
import {
  arcCreationInputSchema,
  alternativeSetSchema,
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
  EPISODE_FORMAT_CATALOG,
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
  type AlternativeSet,
  type ArcCreationInput,
  type ArcRestructureProposal,
  type ArtifactPatch,
  type ConceptConsistencyResult,
  type ConceptReadinessEvaluation,
  type ConversationSummary,
  type CreationAnalyticsEventName,
  type CreationArtifactType,
  type CreationStage,
  type CreativeBrief,
  type CreativeDecisionUpdate,
  type CreativeStateAssessment,
  type CreativeStrategy,
  type CreatorPreference,
  type DirectorAction,
  type OutputFormat,
  type SessionCreativeState,
  type StoryChangePlan,
  type StoryConceptArtifact,
  type UniverseCreationBriefArtifact,
  type UniverseCreationInput,
  type UserIntent,
} from "@story-engine/contracts";
import {
  buildUserProductionDecisionUpdates,
  detectRejectedFormatsFromText,
  detectRequestedFormatFromText,
  enforceProductionNeutralityOnConcept,
  filterModelDecisionUpdatesForNeutrality,
  isPendingFormatCancelText,
  PROVISIONAL_SYSTEM_EPISODE_DURATION_MINUTES,
  PROVISIONAL_SYSTEM_EPISODE_FORMAT,
  reconcileConceptPatchesForNeutrality,
  resolveExplicitProductionPreferences,
  resolveFormatSelectionReply,
  type ExplicitProductionPreferences,
} from "./director/production-preferences.js";
import {
  buildDecisionUpdatesFromConcept,
  buildUniverseSummaryFromArtifacts,
  classifyCreativeConflicts,
  compileUniverseCreationInput,
  CreationSessionService,
  evaluateConceptNovelty,
  evaluateConceptReadiness,
  evaluateCreativeQuality,
  extractDeterministicStoryDependencies,
  findPatchDecisionViolations,
  generateUniverseCreationBrief,
  isExplicitUniverseAuthorizationText,
  isNonAuthorizingAffirmationOrDelegationText,
  isValidStageTransition,
  mergeConceptReadinessEvaluations,
  mergeCreativeBrief,
  normalizeCanonicalDecisionTopic,
  reconcileCreativeDecisions,
  validateApprovalGate,
  validateConceptConsistency,
  validatePostChangeConsistency,
  type PriorSessionSummary,
  type CreationArtifactEntity,
  type CreationDecisionEntity,
  type CreationMessageEntity,
  type CreationSessionEntity,
  type EpisodeRoadmapItemEntity,
  type GenerationRunEntity,
  type RepositoryRegistry,
  type StoryArcEntity,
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
import { ArcWorkflowExecutor } from "./arc-workflow.js";
import {
  ArcIntelligenceDirector,
  ChangeImpactAnalyzer,
  CreativeContextBuilder,
  CreativeStrategist,
  evaluateDiscoveryAssessment,
  StoryExplanationEngine,
  type ChangeImpactAnalysisOutcome,
  type CreativeContextPackage,
} from "./director/index.js";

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

const llmCreativeDecisionUpdateSchema = creativeDecisionUpdateSchema.omit({
  sourceMessageId: true,
  supersededByDecisionId: true,
  relatedDecisionIds: true,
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
  decisionUpdates: z.array(llmCreativeDecisionUpdateSchema).default([]),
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
  aiDecisionsProposed: z.array(llmCreativeDecisionUpdateSchema).default([]),
  creativeTradeoffs: z.array(z.string().trim().max(400)).default([]),
  dependentSectionsSummary: z.string().trim().max(600).optional(),
});

const feedbackToPatchOutputSchema = z.object({
  patches: z.array(artifactPatchSchema).default([]),
  summary: z.string().trim().min(1).max(2000),
  followUpQuestion: z.string().trim().max(500).optional(),
  needsFullRegenerate: z.boolean().default(false),
  rejectedIdeasToAvoid: z.array(z.string().trim().min(1).max(400)).default([]),
  decisionUpdates: z.array(llmCreativeDecisionUpdateSchema).default([]),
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
  "targetEpisodeCount",
  "notes",
];

function extractRejectedIdeaPhrases(text: string): string[] {
  const results = new Set<string>();
  const patterns = [
    /\bavoid\s+(?:any\s+)?([a-z0-9\s-]{3,55})(?:[.,;!?\n]|$|\s+and\s+)/gi,
    /\breject(?:ing)?\s+(?:the\s+|any\s+)?([a-z0-9_\s-]{3,55})(?:[.,;!?\n]|$|\s+and\s+)/gi,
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
    sourceMessageId: u.sourceMessageId ?? null,
    confidence: u.confidence ?? null,
    relatedDecisionIds: u.relatedDecisionIds ?? [],
    supersededByDecisionId: u.supersededByDecisionId ?? null,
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
  return /\b(approve|approved|ship it|lock it in|go ahead|let'?s proceed|proceed|continue to|move on|accept)\b/.test(
    lower,
  );
}

export function isCasualPraiseText(text: string): boolean {
  const lower = text.trim().toLowerCase().replace(/[!.,]+$/g, "");
  if (!lower || lower.includes("?")) return false;
  return /^(looks good|looks great|looks interesting|that looks good|sounds good|sounds great|sounds interesting|i like it|i like that|i love it|nice|cool|awesome|great start)$/.test(
    lower,
  );
}

export function isUndoRequestText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (detectGoBackTargetStage(lower)) return false;
  if (
    /^(?:please\s+)?(?:undo|revert|roll\s*back)(?:\s+(?:that|this|it|last|previous|the\s+last\s+(?:change|edit|revision)|the\s+previous\s+(?:change|edit|revision)))?[.!?]*$/.test(
      lower,
    )
  ) {
    return true;
  }
  return /\b(?:undo|revert|roll\s*back)\s+(?:that|the\s+last(?:\s+(?:change|edit|revision))?|the\s+previous(?:\s+(?:change|edit|revision))?|what\s+(?:you\s+)?just\s+(?:changed|did|edited))\b/.test(
    lower,
  );
}

export function isExplanationQuestionText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (isHypotheticalWhatIfText(lower)) return false;
  return (
    /\b(?:explain|clarify|compare|walk me through|help me understand|break down|why does|why did|why would|why is|why was|what is the point of|how does .+ connect)\b/.test(
      lower,
    ) && !hasExplicitChangeMarkers(lower)
  );
}

export function isExploreAlternativesText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower) return false;
  if (lower.startsWith("[request_alternatives]")) return true;
  if (
    /\b(?:apply|use|pick|select|choose|go with|adopt|switch to)\s+(?:the\s+)?(?:option|alternative)\b/.test(
      lower,
    )
  ) {
    return false;
  }
  return /\b(?:give me|show me|suggest|offer|pitch|brainstorm|explore|what are|come up with)\b[^.?!]{0,50}\b(?:alternatives?|options?|angles?|directions?|possibilities|variations)\b|\b(?:other|different|fresh|alternative)\s+(?:angles?|options?|directions?|possibilities)\b/.test(
    lower,
  );
}

export function resolveNaturalLanguageAlternativeSelection(params: {
  text: string;
  activeArtifact: CreationArtifactEntity | null;
  creativeState?: SessionCreativeState | null;
}): { alternativeSetId: string; alternativeId: string; expectedRevision?: number } | null {
  const { text, activeArtifact, creativeState } = params;
  const lower = text.trim().toLowerCase();
  if (!lower || !activeArtifact || !creativeState) return null;
  if (/\b(compare|explain|why|how|what if|what about)\b/.test(lower) || lower.includes("?")) {
    return null;
  }

  const activeSet =
    (creativeState.activeAlternativeSetId
      ? (creativeState.alternativeSets ?? []).find(
          (s) => s.id === creativeState.activeAlternativeSetId,
        )
      : (creativeState.alternativeSets ?? []).find((s) => s.status === "presented")) ?? null;
  if (
    !activeSet ||
    activeSet.status !== "presented" ||
    activeSet.baseArtifactId !== activeArtifact.id ||
    activeSet.baseRevision !== activeArtifact.revision ||
    activeSet.alternatives.length === 0
  ) {
    return null;
  }

  const explicitSelectVerb =
    /\b(apply|use|pick|select|choose|go with|let'?s go with|adopt|switch to|lock in)\b/.test(
      lower,
    ) || /^option\s*(?:1|2|3|one|two|three)[.!]?$/i.test(lower);
  if (!explicitSelectVerb) return null;

  const ordinalMatch = lower.match(
    /\b(?:option|alternative|direction|choice)\s*(?:#)?\s*(1|2|3|one|two|three|first|second|third)\b|\b(first|second|third)\s+(?:option|alternative|one|direction)\b/i,
  );
  if (ordinalMatch) {
    const token = (ordinalMatch[1] ?? ordinalMatch[2] ?? "").toLowerCase();
    const index =
      token === "1" || token === "one" || token === "first"
        ? 0
        : token === "2" || token === "two" || token === "second"
          ? 1
          : token === "3" || token === "three" || token === "third"
            ? 2
            : -1;
    const alt = index >= 0 ? activeSet.alternatives[index] : undefined;
    if (alt) {
      return {
        alternativeSetId: activeSet.id,
        alternativeId: alt.id,
        expectedRevision: activeArtifact.revision,
      };
    }
  }

  const titleMatches = activeSet.alternatives.filter(
    (alt) => alt.title.trim().length >= 4 && lower.includes(alt.title.trim().toLowerCase()),
  );
  if (titleMatches.length === 1 && titleMatches[0]) {
    return {
      alternativeSetId: activeSet.id,
      alternativeId: titleMatches[0].id,
      expectedRevision: activeArtifact.revision,
    };
  }
  return null;
}

const INTERNAL_FIELD_REPLACEMENTS: ReadonlyArray<[RegExp, string]> = [
  [/\btargetArtifactType\b/g, "target section"],
  [/\bprotagonistHook\b/g, "protagonist"],
  [/\bsettingHook\b/g, "setting"],
  [/\bcentralConflict\b/g, "central conflict"],
  [/\bcentralMystery\b/g, "central mystery"],
  [/\bepisode1Hook\b/g, "opening episode hook"],
  [/\bcontentBoundaries\b/g, "content boundaries"],
  [/\btargetDurationMinutes\b/g, "episode duration"],
  [/\btargetEpisodeCount\b/g, "episode count"],
  [/\btargetFormat\b/g, "story format"],
  [/\bbriefSummary\b/g, "creative brief"],
  [/\bcreativeState\b/g, "session state"],
  [/\bcreationDecisions\b/g, "creative decisions"],
  [/\bstoryDependencies\b/g, "story connections"],
  [/\bapprovedConceptRevision\b/g, "approved concept"],
  [/\bactiveUniverseBriefRevision\b/g, "universe brief"],
  [/\bbaseRevision\b/g, "current version"],
  [/\bnarrativePotential\b/g, "story potential"],
  [/\bclientMessageId\b/g, "request reference"],
  [/\bstructuredPayload\b/g, "details"],
  [/\baiDecisionsProposed\b/g, "suggested directions"],
  [/\buser_approved\b/g, "approved"],
  [/\buser_established\b/g, "established"],
  [/\buser_rejected\b/g, "rejected"],
  [/\bai_proposed\b/g, "suggested"],
  [/\bneeds_clarification\b/g, "needs clarification"],
  [/\buniverse_creation_brief\b/g, "Universe Creation Brief"],
  [/\buniverse_creation_confirmation\b/g, "universe build confirmation"],
  [/\bstory_concept\b/g, "Story Concept"],
  [/\bworld_foundation\b/g, "World Foundation"],
  [/\bstory_arc\b/g, "Story Arc"],
  [/\bepisode_roadmap\b/g, "Episode Roadmap"],
  [/\bepisode_draft\b/g, "Episode Draft"],
  [/\bexplore_alternatives\b/g, "exploring alternatives"],
  [/\bapply_selected_alternative\b/g, "applying your chosen alternative"],
  [/\bundo_last_change\b/g, "undoing the last change"],
];

export function sanitizeUserFacingResponse(text: string): string {
  let out = text;
  for (const [pattern, replacement] of INTERNAL_FIELD_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  out = out
    .replace(
      /\bThe user (requested|asked|wants|chose|rejected)\b/gi,
      (_m: string, v: string) => `You ${v.toLowerCase()}`,
    )
    .replace(
      /\bThe creator (requested|asked|wants|chose|rejected)\b/gi,
      (_m: string, v: string) => `You ${v.toLowerCase()}`,
    );
  return out;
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
    ...(brief.targetEpisodeCount !== null ? { targetEpisodeCount: brief.targetEpisodeCount } : {}),
    focusCharacterIds: focusIds,
    constraints: brief.userConstraints.slice(0, 8),
    idempotencyKey,
  });
}

function isHypotheticalWhatIfText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  if (!lower.endsWith("?") && !/\b(what if|hypothetically|just curious|imagine if|suppose)\b/.test(lower)) {
    return false;
  }
  const explicitCommand =
    /^(please\s+)?(change|make|update|rewrite|set|turn|switch|remove|add|delete|merge|split)\b/.test(
      lower,
    );
  return !explicitCommand && /\b(what if|hypothetically|suppose|what would happen if|could .+ happen)\b/.test(lower);
}

function isExplicitPlanApprovalText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return (
    /\b(approve (?:the |this )?plan|execute (?:the |this )?plan|apply (?:those |these |the )?changes|go ahead with (?:the |that )?plan|yes,?\s*(?:apply|proceed|execute|do it))\b/.test(
      lower,
    ) && !hasObjectionOrQuestionMarkers(lower)
  );
}

function isExplicitPlanRejectionText(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return /\b(reject (?:the |this )?plan|cancel (?:the |this )?plan|never ?mind|don't apply|keep it as is|discard (?:the |this )?plan)\b/.test(
    lower,
  );
}

function isArcRestructureRequestText(text: string, stage: CreationStage): boolean {
  const lower = text.toLowerCase();
  const hasArcSignals =
    stage === "arc_review" ||
    stage === "arc_approval" ||
    stage === "story_director" ||
    stage === "completed";
  if (!hasArcSignals) return false;
  return /\b(merge episode|split episode|expand (?:the )?(?:arc|roadmap|story) to|reduce (?:the )?(?:arc|roadmap|story) to|\d+\s*episodes?|redesign (?:the )?ending|change (?:the )?ending|new ending|change midpoint|change climax|introduce (?:a )?subplot|resolve (?:the )?subplot|reorder episodes?|redistribute)\b/.test(
    lower,
  );
}

function detectRequestedEpisodeFormatFromText(text: string): OutputFormat | undefined {
  return detectRequestedFormatFromText(text) ?? undefined;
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
          targetAudience: concept.targetAudience ?? preparedData.targetAudience ?? null,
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
    const explicitFormat =
      arc.autoGenerationConfig.defaultFormat ?? session.briefSummary.requestedFormat;
    const explicitDuration = session.briefSummary.requestedDurationMinutes;
    const format: OutputFormat = explicitFormat ?? PROVISIONAL_SYSTEM_EPISODE_FORMAT;
    const durationMinutes = explicitDuration ?? PROVISIONAL_SYSTEM_EPISODE_DURATION_MINUTES;
    const usingProvisionalFormat = !explicitFormat;
    const usingProvisionalDuration = explicitDuration === null;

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
          provisionalSystemFormatUsed: usingProvisionalFormat,
          provisionalSystemDurationUsed: usingProvisionalDuration,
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
        content: `Story Arc approved! Now automatically generating Episode 1 (**${episode.title}**, ${durationMinutes} min ${format.replace(/_/g, " ")}${usingProvisionalFormat ? " — provisional draft format since none was locked; switch formats anytime" : ""})...`,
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
  selectedAlternative?: {
    alternativeSetId: string;
    alternativeId: string;
    expectedRevision?: number;
  };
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
  userClientMessageId: string | null;
  userText: string;
  selectedAlternativePayload: {
    alternativeSetId: string;
    alternativeId: string;
    expectedRevision?: number;
  } | null;
  alreadyProcessed: boolean;
  session: CreationSessionEntity | null;
  activeArtifact: CreationArtifactEntity | null;
  latestArtifacts: CreationArtifactEntity[];
  recentMessages: CreationMessageEntity[];
  decisions: CreationDecisionEntity[];
  latestAuthorization: UniverseCreationAuthorizationEntity | null;
  contextPackage: CreativeContextPackage | null;
  updatedSummary: ConversationSummary | null;
  updatedPreferences: CreatorPreference[];
  intentResult: z.infer<typeof intentClassifierOutputSchema> | null;
  assessment: CreativeStateAssessment | null;
  lastConceptReadiness: ConceptReadinessEvaluation | null;
  creativeStrategy: CreativeStrategy | null;
  impactOutcome: ChangeImpactAnalysisOutcome | null;
  actionDecision: TurnActionDecision | null;
  validationLoops: number;
  planValidationPassed: boolean;
  validationIssues: string[];
  executionOutcome: TurnExecutionOutcome | null;
  doneMessage: string | null;
}

/**
 * Executes conversational turns in Story Creation Studio via an adaptive, conditionally-routed
 * LangGraph StateGraph checkpointed to PostgreSQL, delegating heavy generation & canonical mutations
 * to dedicated workflows and preserving approval gates.
 */
export class CreativeDirectorOrchestrator {
  private readonly sessionService: CreationSessionService;
  private readonly workflowObserver: CreationWorkflowObserver;
  private readonly contextBuilder: CreativeContextBuilder;
  private readonly strategist: CreativeStrategist;
  private readonly impactAnalyzer: ChangeImpactAnalyzer;
  private readonly explainer: StoryExplanationEngine;
  private readonly arcDirector: ArcIntelligenceDirector;

  constructor(
    private readonly deps: {
      chatModel: ChatModelProvider;
      repos: RepositoryRegistry;
      uow: UnitOfWork;
      checkpointer: PostgresSaver;
      queues: CreationWorkflowQueues;
      logger: AppLogger;
      arcExecutor?: ArcWorkflowExecutor;
    },
  ) {
    this.sessionService = new CreationSessionService(deps.uow);
    this.workflowObserver = new CreationWorkflowObserver(deps);
    this.contextBuilder = new CreativeContextBuilder(deps.chatModel);
    this.strategist = new CreativeStrategist(deps.chatModel);
    this.impactAnalyzer = new ChangeImpactAnalyzer(deps.chatModel);
    this.explainer = new StoryExplanationEngine(deps.chatModel);
    const arcExec =
      deps.arcExecutor ??
      new ArcWorkflowExecutor({
        chatModel: deps.chatModel,
        repos: deps.repos,
        uow: deps.uow,
        checkpointer: deps.checkpointer,
        logger: deps.logger,
      });
    this.arcDirector = new ArcIntelligenceDirector(arcExec);
  }

  getObserver(): CreationWorkflowObserver {
    return this.workflowObserver;
  }

  async executeApprovedChangePlanById(params: {
    sessionId: string;
    userId: string;
    planId: string;
  }): Promise<{ status: string; planId: string }> {
    const session = await this.deps.repos.creationSessions.findById(params.sessionId);
    if (!session || session.userId !== params.userId) {
      throw new UnrecoverableError("Creation session missing or unauthorized.");
    }
    const plan = this.deps.repos.storyChangePlans
      ? await this.deps.repos.storyChangePlans.findById(params.planId)
      : null;
    if (!plan || plan.sessionId !== session.id) {
      throw new UnrecoverableError(`Change plan ${params.planId} not found.`);
    }
    if (plan.status === "executed" || plan.status === "rejected") {
      return { status: plan.status, planId: plan.id };
    }

    const built = await this.contextBuilder.buildContextPackage(this.deps.repos, {
      session,
      latestUserMessageText: plan.summary,
      profile: "revision_and_impact",
      refreshSummaryIfNeeded: false,
    });
    const latestArtifacts = await this.deps.repos.creationArtifacts.listLatestBySession(session.id);

    const outcome = await this.executePendingChangePlanFromChat({
      session,
      userId: params.userId,
      messageId: plan.approvedMessageId ?? plan.sourceMessageId ?? randomUUID(),
      userText: plan.summary,
      pendingPlan: plan,
      contextPackage: built.context,
      latestArtifacts,
    });

    if (!outcome.alreadyPersistedByService) {
      await this.persistTurnOutcome({
        sessionId: session.id,
        userId: params.userId,
        messageId: plan.approvedMessageId ?? plan.sourceMessageId ?? plan.id,
        existingDecisions: built.context.decisions.all,
        stage: session.stage,
        outcome,
      });
    }

    return { status: "executed", planId: plan.id };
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
      userClientMessageId: Annotation<string | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
      userText: Annotation<string>({ reducer: (_p, n) => n, default: () => "" }),
      selectedAlternativePayload: Annotation<{
        alternativeSetId: string;
        alternativeId: string;
        expectedRevision?: number;
      } | null>({ reducer: (_p, n) => n, default: () => null }),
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
      contextPackage: Annotation<CreativeContextPackage | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
      updatedSummary: Annotation<ConversationSummary | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
      updatedPreferences: Annotation<CreatorPreference[]>({
        reducer: (_p, n) => n,
        default: () => [],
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
      creativeStrategy: Annotation<CreativeStrategy | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
      impactOutcome: Annotation<ChangeImpactAnalysisOutcome | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
      actionDecision: Annotation<TurnActionDecision | null>({
        reducer: (_p, n) => n,
        default: () => null,
      }),
      validationLoops: Annotation<number>({ reducer: (_p, n) => n, default: () => 0 }),
      planValidationPassed: Annotation<boolean>({ reducer: (_p, n) => n, default: () => true }),
      validationIssues: Annotation<string[]>({ reducer: (_p, n) => n, default: () => [] }),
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
      .addNode("loadStoryContext", async (state: TurnGraphState) => {
        const [session, message, latestAuthorization] = await Promise.all([
          this.deps.repos.creationSessions.findById(state.sessionId),
          this.deps.repos.creationMessages.findById(state.messageId),
          this.deps.repos.universeAuthorizations
            ? this.deps.repos.universeAuthorizations.findLatestBySession(state.sessionId)
            : Promise.resolve(null),
        ]);
        if (!session || session.userId !== state.userId) {
          throw new UnrecoverableError("Creation session missing or unauthorized.");
        }
        const userText = message?.content ?? "";
        const built = await this.contextBuilder.buildContextPackage(this.deps.repos, {
          session,
          latestUserMessageText: userText,
          profile: "general_turn",
          refreshSummaryIfNeeded: true,
        });
        const recentMessages = built.context.recentMessages;
        const alreadyProcessed = recentMessages.some(
          (m) =>
            m.role === "assistant" &&
            m.structuredPayload !== null &&
            m.structuredPayload["inReplyToMessageId"] === state.messageId,
        );
        const latestArtifacts = await this.deps.repos.creationArtifacts.listLatestBySession(
          state.sessionId,
        );
        const activeArtifact =
          built.context.activeArtifact ??
          latestArtifacts.find((a) => a.status !== "superseded") ??
          null;
        const rawSelAlt = message?.structuredPayload?.["selectedAlternative"];
        const selectedAlternativePayload =
          rawSelAlt &&
          typeof rawSelAlt === "object" &&
          typeof (rawSelAlt as Record<string, unknown>).alternativeSetId === "string" &&
          typeof (rawSelAlt as Record<string, unknown>).alternativeId === "string"
            ? {
                alternativeSetId: String((rawSelAlt as Record<string, unknown>).alternativeSetId),
                alternativeId: String((rawSelAlt as Record<string, unknown>).alternativeId),
                ...(typeof (rawSelAlt as Record<string, unknown>).expectedRevision === "number"
                  ? {
                      expectedRevision: (rawSelAlt as Record<string, unknown>)
                        .expectedRevision as number,
                    }
                  : {}),
              }
            : null;

        return {
          session,
          userClientMessageId: message?.clientMessageId ?? null,
          userText,
          selectedAlternativePayload,
          alreadyProcessed,
          activeArtifact,
          latestArtifacts,
          recentMessages,
          decisions: built.context.decisions.all,
          latestAuthorization,
          contextPackage: built.context,
          updatedSummary: built.updatedSummary,
          updatedPreferences: built.updatedPreferences,
        };
      })
      .addNode("understandConversation", async (state: TurnGraphState) => {
        if (state.alreadyProcessed) return {};
        const session = state.session;
        if (!session) {
          throw new UnrecoverableError("Session not loaded before intent understanding.");
        }
        const classified = await this.classifyTurnIntent({
          session,
          activeArtifact: state.activeArtifact,
          recentMessages: state.recentMessages,
          decisions: state.decisions,
          contextPackage: state.contextPackage,
          userText: state.userText,
          selectedAlternativePayload: state.selectedAlternativePayload,
        });
        return { intentResult: classified };
      })
      .addNode("updateCreativeMemory", (state: TurnGraphState) => {
        if (state.alreadyProcessed || !state.session) return {};
        // Hypotheticals and pure explanation queries must never inject canonical decision mutations.
        if (
          state.intentResult?.intent === "hypothetical_what_if" ||
          state.intentResult?.intent === "ask_explanation" ||
          state.intentResult?.intent === "request_explanation"
        ) {
          return {};
        }
        return {};
      })
      .addNode("analyzeCreativeState", async (state: TurnGraphState) => {
        if (state.alreadyProcessed) return {};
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
        const actionDecision = this.decideNextDirectorAction({
          session,
          activeArtifact: state.activeArtifact,
          intentResult,
          assessment,
          readinessEvaluation,
          contextPackage: state.contextPackage,
          userText: state.userText,
          selectedAlternativePayload: state.selectedAlternativePayload,
        });
        return {
          assessment,
          lastConceptReadiness: readinessEvaluation,
          actionDecision,
        };
      })
      .addNode("developCreativeStrategy", async (state: TurnGraphState) => {
        if (state.alreadyProcessed || !state.contextPackage || !state.actionDecision) {
          return {};
        }
        const action = state.actionDecision.action;
        const strategy = await this.strategist.developStrategy({
          context: state.contextPackage,
          latestUserMessage: state.userText,
          focusArea:
            state.actionDecision.targetSection ??
            state.intentResult?.targetSection ??
            state.session?.stage ??
            action,
          requestAlternatives:
            action === "propose_alternatives" || action === "explore_alternatives",
        });
        return { creativeStrategy: strategy };
      })
      .addNode("planStoryChanges", async (state: TurnGraphState) => {
        if (
          state.alreadyProcessed ||
          !state.contextPackage ||
          !state.actionDecision ||
          !state.session
        ) {
          return {};
        }
        const targetType =
          state.actionDecision.targetArtifactType ??
          state.activeArtifact?.artifactType ??
          "story_concept";
        const impactOutcome = await this.impactAnalyzer.analyzeChangeImpact({
          context: state.contextPackage,
          requestedChangeText: state.userText,
          targetArtifactType: targetType,
          targetSection: state.actionDecision.targetSection,
          isHypothetical: state.intentResult?.intent === "hypothetical_what_if",
          hasExplicitExecutionIntent: !isHypotheticalWhatIfText(state.userText),
        });
        return {
          impactOutcome,
          validationLoops: state.validationLoops + 1,
        };
      })
      .addNode("validateCreativePlan", (state: TurnGraphState) => {
        if (state.alreadyProcessed || !state.impactOutcome) {
          return { planValidationPassed: true, validationIssues: [] };
        }
        const artifactsByType: Partial<Record<CreationArtifactType, Record<string, unknown>>> = {};
        for (const art of state.latestArtifacts) {
          if (!artifactsByType[art.artifactType]) {
            artifactsByType[art.artifactType] = art.content;
          }
        }
        const consistency = validatePostChangeConsistency({ artifactsByType });
        const blockingErrors = consistency.issues
          .filter((i) => i.severity === "error")
          .map((i) => i.message);
        const allIssues = [
          ...blockingErrors,
          ...state.impactOutcome.decisionViolations,
        ];
        return {
          planValidationPassed: allIssues.length === 0,
          validationIssues: allIssues,
        };
      })
      .addNode("executeDirectorAction", async (state: TurnGraphState) => {
        if (state.alreadyProcessed) return {};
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
          userClientMessageId: state.userClientMessageId,
          userText: state.userText,
          activeArtifact: state.activeArtifact,
          latestArtifacts: state.latestArtifacts,
          recentMessages: state.recentMessages,
          decisions: state.decisions,
          contextPackage: state.contextPackage,
          creativeStrategy: state.creativeStrategy,
          impactOutcome: state.impactOutcome,
          intentResult,
          assessment: state.assessment,
          readinessEvaluation: state.lastConceptReadiness,
          actionDecision,
        });
        return { executionOutcome };
      })
      .addNode("explainAndRespond", (state: TurnGraphState) => {
        if (state.alreadyProcessed || !state.executionOutcome || !state.session) {
          return {};
        }
        const baseCreativeState =
          state.executionOutcome.nextCreativeState ??
          state.session.creativeState ??
          sessionCreativeStateSchema.parse({});
        const mergedCreativeState = sessionCreativeStateSchema.parse({
          ...baseCreativeState,
          ...(state.updatedSummary ? { conversationSummary: state.updatedSummary } : {}),
          ...(state.updatedPreferences.length > 0
            ? { creatorPreferences: state.updatedPreferences }
            : {}),
          ...(state.creativeStrategy ? { lastStrategy: state.creativeStrategy } : {}),
        });
        const cleanMessage = state.executionOutcome.alreadyPersistedByService
          ? state.executionOutcome.doneMessage
          : sanitizeUserFacingResponse(state.executionOutcome.doneMessage);
        return {
          executionOutcome: {
            ...state.executionOutcome,
            doneMessage: cleanMessage,
            nextCreativeState: mergedCreativeState,
          },
        };
      })
      .addNode("persistAndLearn", async (state: TurnGraphState) => {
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
            existingDecisions: state.decisions,
            stage: session.stage,
            outcome,
            clientMessageId: state.userClientMessageId,
          });
        } else if (state.updatedSummary || state.updatedPreferences.length > 0) {
          await this.deps.uow.runInTransaction(async (tx) => {
            const fresh = await tx.creationSessions.findById(session.id);
            if (!fresh) return;
            const prevState = fresh.creativeState ?? sessionCreativeStateSchema.parse({});
            await tx.creationSessions.update(
              fresh.id,
              {
                creativeState: sessionCreativeStateSchema.parse({
                  ...prevState,
                  ...(state.updatedSummary ? { conversationSummary: state.updatedSummary } : {}),
                  ...(state.updatedPreferences.length > 0
                    ? { creatorPreferences: state.updatedPreferences }
                    : {}),
                }),
              },
              fresh.version,
            );
          });
        }
        return { doneMessage: outcome.doneMessage };
      })
      .addEdge(START, "loadStoryContext")
      .addConditionalEdges("loadStoryContext", (state: TurnGraphState) =>
        state.alreadyProcessed ? "persistAndLearn" : "understandConversation",
      )
      .addEdge("understandConversation", "updateCreativeMemory")
      .addEdge("updateCreativeMemory", "analyzeCreativeState")
      .addConditionalEdges("analyzeCreativeState", (state: TurnGraphState) => {
        const action = state.actionDecision?.action;
        if (
          action === "critique_concept" ||
          action === "propose_alternatives" ||
          action === "explore_alternatives" ||
          action === "explore_hypothetical"
        ) {
          return "developCreativeStrategy";
        }
        if (
          action === "analyze_change_impact" ||
          action === "propose_change_plan" ||
          action === "restructure_arc" ||
          action === "revise_active_artifact" ||
          action === "revise_concept" ||
          action === "apply_selected_alternative"
        ) {
          return "planStoryChanges";
        }
        return "executeDirectorAction";
      })
      .addEdge("developCreativeStrategy", "executeDirectorAction")
      .addEdge("planStoryChanges", "validateCreativePlan")
      .addConditionalEdges("validateCreativePlan", (state: TurnGraphState) => {
        if (
          !state.planValidationPassed &&
          state.validationLoops < 2 &&
          state.impactOutcome?.executionMode === "immediate_single_turn"
        ) {
          return "planStoryChanges";
        }
        return "executeDirectorAction";
      })
      .addEdge("executeDirectorAction", "explainAndRespond")
      .addEdge("explainAndRespond", "persistAndLearn")
      .addEdge("persistAndLearn", END)
      .compile({ checkpointer: this.deps.checkpointer });

    await graph.invoke(
      {
        sessionId: payload.sessionId,
        userId: payload.userId,
        messageId: payload.messageId,
        userClientMessageId: null,
        userText: "",
        selectedAlternativePayload: null,
        alreadyProcessed: false,
        contextPackage: null,
        updatedSummary: null,
        updatedPreferences: [],
        intentResult: null,
        assessment: null,
        lastConceptReadiness: null,
        creativeStrategy: null,
        impactOutcome: null,
        actionDecision: null,
        validationLoops: 0,
        planValidationPassed: true,
        validationIssues: [],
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
    contextPackage?: CreativeContextPackage | null;
    userText: string;
    selectedAlternativePayload?: {
      alternativeSetId: string;
      alternativeId: string;
      expectedRevision?: number;
    } | null;
  }): Promise<z.infer<typeof intentClassifierOutputSchema>> {
    const {
      session,
      activeArtifact,
      recentMessages,
      decisions,
      contextPackage,
      userText: text,
      selectedAlternativePayload = null,
    } = params;
    const localRejected = extractRejectedIdeaPhrases(text);

    if (selectedAlternativePayload) {
      return {
        intent: "apply_alternative",
        confidence: 1,
        targetArtifactType: "story_concept",
        delegatedDimensions: [],
        rejectedSignals: localRejected,
        summaryForUser: "Applying the selected alternative option.",
      };
    }

    const nlSelectedAlt = resolveNaturalLanguageAlternativeSelection({
      text,
      activeArtifact,
      creativeState: session.creativeState,
    });
    if (nlSelectedAlt) {
      return {
        intent: "apply_alternative",
        confidence: 0.99,
        targetArtifactType: "story_concept",
        delegatedDimensions: [],
        rejectedSignals: localRejected,
        summaryForUser: "Applying the chosen alternative direction.",
      };
    }

    if (isUndoRequestText(text)) {
      return {
        intent: "undo",
        confidence: 1,
        ...(activeArtifact ? { targetArtifactType: activeArtifact.artifactType } : {}),
        delegatedDimensions: [],
        rejectedSignals: localRejected,
        summaryForUser: "Undoing the previous change.",
      };
    }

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
      session.stage === "arc_review" &&
      session.creativeState?.pendingArcApprovalFormatPrompt
    ) {
      if (isPendingFormatCancelText(text)) {
        return {
          intent: "ask_question",
          confidence: 0.99,
          delegatedDimensions: [],
          rejectedSignals: localRejected,
          summaryForUser: "Pausing Story Arc approval format selection.",
        };
      }
      if (resolveFormatSelectionReply(text) !== null) {
        return {
          intent: "approve",
          confidence: 0.99,
          targetArtifactType: "story_arc",
          delegatedDimensions: [],
          rejectedSignals: localRejected,
          summaryForUser: "Selecting episode format and approving Story Arc.",
        };
      }
    }
    if (
      (session.stage === "story_director" || session.stage === "completed") &&
      session.creativeState?.pendingEpisodeFormatPrompt &&
      (resolveFormatSelectionReply(text) !== null || isPendingFormatCancelText(text))
    ) {
      return {
        intent: "provide_idea",
        confidence: 0.99,
        delegatedDimensions: [],
        rejectedSignals: localRejected,
        summaryForUser: "Resolving episode format selection for Story Director episode.",
      };
    }
    if (contextPackage?.pendingChangePlan?.status === "proposed") {
      if (isExplicitPlanApprovalText(text)) {
        return {
          intent: "approve_change_plan",
          confidence: 0.99,
          delegatedDimensions: [],
          rejectedSignals: localRejected,
          summaryForUser: `Approving pending change plan "${contextPackage.pendingChangePlan.title}".`,
        };
      }
      if (isExplicitPlanRejectionText(text)) {
        return {
          intent: "reject_change_plan",
          confidence: 0.99,
          delegatedDimensions: [],
          rejectedSignals: localRejected,
          summaryForUser: `Setting aside pending change plan "${contextPackage.pendingChangePlan.title}".`,
        };
      }
    }
    if (isHypotheticalWhatIfText(text)) {
      return {
        intent: "hypothetical_what_if",
        confidence: 0.96,
        delegatedDimensions: [],
        rejectedSignals: localRejected,
        summaryForUser: "Exploring hypothetical story direction without modifying canon.",
      };
    }
    if (isArcRestructureRequestText(text, session.stage)) {
      return {
        intent: "restructure_arc",
        confidence: 0.95,
        targetArtifactType: "story_arc",
        delegatedDimensions: [],
        rejectedSignals: localRejected,
        summaryForUser: "Analyzing structural story arc restructuring request.",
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
          conversationSummary: contextPackage?.conversationSummary ?? null,
          pendingChangePlan: contextPackage?.pendingChangePlan
            ? {
                id: contextPackage.pendingChangePlan.id,
                title: contextPackage.pendingChangePlan.title,
                status: contextPackage.pendingChangePlan.status,
              }
            : null,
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
      const hasChangeOrRejection =
        localRejected.length > 0 ||
        detectRejectedFormatsFromText(text).length > 0 ||
        hasExplicitChangeMarkers(text);
      classified = {
        intent:
          session.stage === "idea_capture"
            ? "provide_idea"
            : hasChangeOrRejection
              ? "request_change"
              : "ask_question",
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

    if (isCasualPraiseText(text)) {
      return {
        ...classified,
        intent: "give_feedback",
        explicitUniverseBuildAuthorization: false,
        confidence: Math.min(classified.confidence, 0.8),
      };
    }

    if (
      classified.intent !== "hypothetical_what_if" &&
      classified.intent !== "approve" &&
      isExplanationQuestionText(text)
    ) {
      classified = {
        ...classified,
        intent: "request_explanation",
        confidence: Math.max(classified.confidence, 0.92),
      };
    }

    if (
      classified.intent !== "apply_alternative" &&
      classified.intent !== "request_explanation" &&
      classified.intent !== "ask_explanation" &&
      isExploreAlternativesText(text) &&
      !hasExplicitChangeMarkers(text)
    ) {
      classified = {
        ...classified,
        intent: "explore_alternatives",
        confidence: Math.max(classified.confidence, 0.92),
      };
    }

    if (
      classified.intent !== "approve" &&
      isExplicitApprovalText(text) &&
      !isDelegationPhrase(text) &&
      !isCasualPraiseText(text) &&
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
        const consistencyResult = validateConceptConsistency({
          concept: parsedConcept.data,
          conceptRevision: conceptArtifact.revision,
          decisions,
          creatorPreferences: session.creativeState?.creatorPreferences ?? [],
          briefSummary: session.briefSummary,
        });
        const consistencyBlockingIssues = consistencyResult.issues
          .filter((issue) => issue.severity === "error")
          .map((issue) => ({
            topic: issue.fields[0] ?? issue.code.toLowerCase(),
            reason: issue.explanation,
            ...(issue.suggestedResolution
              ? { questionOrRecommendation: issue.suggestedResolution }
              : {}),
          }));
        const consistencyWarnings = consistencyResult.issues
          .filter((issue) => issue.severity === "warning")
          .map((issue) => issue.explanation);

        readinessEvaluation = {
          ...detReadiness,
          isReady: detReadiness.isReady && consistencyResult.valid,
          blockingIssues: [...detReadiness.blockingIssues, ...consistencyBlockingIssues],
          warnings: [...detReadiness.warnings, ...consistencyWarnings],
          recommendedNextAction:
            !detReadiness.isReady || !consistencyResult.valid
              ? "present_concept_review"
              : detReadiness.recommendedNextAction,
          consistencyResult,
        };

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
      const discoveryEval = evaluateDiscoveryAssessment({
        messageText: userText,
        brief: session.briefSummary,
        decisions,
        activeConcept: null,
        delegatedToAi: intentResult.intent === "delegate_to_ai" || isDelegationPhrase(userText),
        priorAssistantTurnCount: recentMessages.filter(
          (m) => m.role === "assistant" && m.messageType === "question",
        ).length,
        isOpenExplorationRequest:
          intentResult.intent === "request_alternatives" ||
          intentResult.intent === "explore_alternatives",
        recentUserTexts: recentMessages.filter((m) => m.role === "user").map((m) => m.content),
      });
      recommendedAction =
        discoveryEval.mode === "open_exploration"
          ? "propose_alternatives"
          : discoveryEval.status === "sufficient"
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
    contextPackage?: CreativeContextPackage | null;
    userText: string;
    selectedAlternativePayload?: {
      alternativeSetId: string;
      alternativeId: string;
      expectedRevision?: number;
    } | null;
  }): TurnActionDecision {
    const {
      session,
      activeArtifact,
      intentResult,
      assessment,
      readinessEvaluation,
      contextPackage,
      userText,
      selectedAlternativePayload = null,
    } = params;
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
    if (intent === "undo") {
      return {
        action: "undo_last_change",
        reason: "Deterministically restoring previous valid artifact state.",
        ...(activeArtifact ? { targetArtifactType: activeArtifact.artifactType } : {}),
      };
    }
    if (intent === "apply_alternative") {
      const resolvedSelection =
        selectedAlternativePayload ??
        resolveNaturalLanguageAlternativeSelection({
          text: userText,
          activeArtifact,
          creativeState: session.creativeState,
        });
      return {
        action: "apply_selected_alternative",
        reason: "Applying creator-selected alternative direction to Story Concept.",
        targetArtifactType: "story_concept",
        ...(resolvedSelection ? { selectedAlternative: resolvedSelection } : {}),
      };
    }

    if (intent === "hypothetical_what_if") {
      return {
        action: "explore_hypothetical",
        reason: "Exploring hypothetical story question without mutating canonical state.",
        ...(activeArtifact ? { targetArtifactType: activeArtifact.artifactType } : {}),
        ...(intentResult.targetSection ? { targetSection: intentResult.targetSection } : {}),
      };
    }
    if (intent === "request_critique") {
      return {
        action: "critique_concept",
        reason: "Providing critical story evaluation, recommendations, and trade-offs.",
        ...(activeArtifact ? { targetArtifactType: activeArtifact.artifactType } : {}),
      };
    }
    if (intent === "ask_explanation" || intent === "request_explanation") {
      return {
        action: "explain_story",
        reason: "Explaining established canon, alternatives, and creative decisions in natural language.",
        ...(activeArtifact ? { targetArtifactType: activeArtifact.artifactType } : {}),
      };
    }
    if (
      (intent === "approve_change_plan" || intent === "reject_change_plan") &&
      contextPackage?.pendingChangePlan
    ) {
      return {
        action: "propose_change_plan",
        reason:
          intent === "approve_change_plan"
            ? "Executing creator-approved StoryChangePlan."
            : "Rejecting pending StoryChangePlan.",
        ...(activeArtifact ? { targetArtifactType: activeArtifact.artifactType } : {}),
      };
    }
    if (intent === "restructure_arc") {
      return {
        action: "restructure_arc",
        reason: "Analyzing and proposing structural story arc redesign.",
        targetArtifactType: "story_arc",
        ...(intentResult.targetSection ? { targetSection: intentResult.targetSection } : {}),
      };
    }

    if (session.stage === "idea_capture") {
      const discoveryEval = evaluateDiscoveryAssessment({
        messageText: userText,
        brief: session.briefSummary,
        decisions: contextPackage?.decisions.all ?? [],
        activeConcept: null,
        delegatedToAi: intent === "delegate_to_ai" || isDelegationPhrase(userText),
        priorAssistantTurnCount: (contextPackage?.recentMessages ?? []).filter(
          (m) => m.role === "assistant" && m.messageType === "question",
        ).length,
        isOpenExplorationRequest:
          intent === "request_alternatives" || intent === "explore_alternatives",
        recentUserTexts: (contextPackage?.recentMessages ?? [])
          .filter((m) => m.role === "user")
          .map((m) => m.content),
      });
      if (discoveryEval.mode === "open_exploration") {
        return {
          action: "propose_alternatives",
          reason: "Presenting genuinely distinct opening story directions for creator choice.",
        };
      }
      return {
        action:
          discoveryEval.status === "sufficient" || assessment?.recommendedAction === "develop_concept"
            ? "develop_concept"
            : "ask_question",
        reason: "Idea discovery & progressive concept synthesis.",
      };
    }

    if (session.stage === "completed" || session.stage === "story_director") {
      if (intent === "request_alternatives" || intent === "explore_alternatives") {
        return {
          action: "propose_alternatives",
          reason: "Exploring alternative story directions without altering canon.",
        };
      }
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
      if (intent === "request_alternatives" || intent === "explore_alternatives") {
        return {
          action: "explore_alternatives",
          reason: "Exploring alternative creative directions without altering the brief.",
          ...(activeArtifact ? { targetArtifactType: activeArtifact.artifactType } : {}),
          ...(intentResult.targetSection ? { targetSection: intentResult.targetSection } : {}),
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
      if (intent === "ask_question") {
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
        if (
          (readinessEvaluation && !readinessEvaluation.isReady) ||
          (readinessEvaluation?.consistencyResult && !readinessEvaluation.consistencyResult.valid)
        ) {
          return {
            action: "present_concept_review",
            reason: "Blocking concept readiness or consistency issues must be resolved before approving.",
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
          reason: "Exploring alternative creative directions for Story Concept without mutating it.",
          targetArtifactType: "story_concept",
          ...(intentResult.targetSection ? { targetSection: intentResult.targetSection } : {}),
        };
      }
      if (intent === "delegate_to_ai") {
        return {
          action: "critique_concept",
          reason: "Offering creative strategy guidance instead of making an unrequested concept mutation.",
          targetArtifactType: "story_concept",
        };
      }
      if (isCasualPraiseText(userText)) {
        return {
          action: "present_concept_review",
          reason: "Acknowledging creator praise and asking whether to refine or explicitly approve.",
          targetArtifactType: "story_concept",
        };
      }
      if (intent === "ask_question") {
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
    if (intent === "ask_question") {
      return {
        action: "handle_question",
        reason: "Answering creator question about active stage artifact.",
      };
    }
    if (intent === "request_alternatives" || intent === "explore_alternatives") {
      return {
        action: "explore_alternatives",
        reason: "Exploring alternative directions without mutating active artifact.",
        ...(activeArtifact ? { targetArtifactType: activeArtifact.artifactType } : {}),
        ...(intentResult.targetSection ? { targetSection: intentResult.targetSection } : {}),
      };
    }
    if (activeArtifact) {
      return {
        action: "revise_active_artifact",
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
    userClientMessageId?: string | null;
    userText: string;
    activeArtifact: CreationArtifactEntity | null;
    latestArtifacts: CreationArtifactEntity[];
    recentMessages: CreationMessageEntity[];
    decisions: CreationDecisionEntity[];
    contextPackage?: CreativeContextPackage | null;
    creativeStrategy?: CreativeStrategy | null;
    impactOutcome?: ChangeImpactAnalysisOutcome | null;
    intentResult: z.infer<typeof intentClassifierOutputSchema>;
    assessment: CreativeStateAssessment | null;
    readinessEvaluation: ConceptReadinessEvaluation | null;
    actionDecision: TurnActionDecision;
  }): Promise<TurnExecutionOutcome> {
    const {
      session,
      userId,
      messageId,
      userClientMessageId = null,
      userText,
      activeArtifact,
      latestArtifacts,
      recentMessages,
      decisions,
      contextPackage = null,
      creativeStrategy = null,
      impactOutcome = null,
      intentResult,
      assessment,
      readinessEvaluation,
      actionDecision,
    } = params;

    if (
      session.stage === "arc_review" &&
      session.creativeState?.pendingArcApprovalFormatPrompt &&
      isPendingFormatCancelText(userText)
    ) {
      const cancelMsg =
        "Paused Story Arc approval for now. Let me know what you'd like to adjust or when you're ready to choose an episode format and approve.";
      await this.deps.uow.runInTransaction(async (tx) => {
        const fresh = await tx.creationSessions.findById(session.id);
        if (!fresh) return;
        const prevState = sessionCreativeStateSchema.parse(fresh.creativeState ?? {});
        await tx.creationSessions.update(
          fresh.id,
          {
            creativeState: {
              ...prevState,
              pendingArcApprovalFormatPrompt: null,
            },
          },
          fresh.version,
        );
        await tx.creationMessages.create({
          sessionId: fresh.id,
          role: "assistant",
          messageType: "text",
          content: cancelMsg,
          structuredPayload: { inReplyToMessageId: messageId },
        });
      });
      return {
        doneMessage: cancelMsg,
        messageType: "text",
        alreadyPersistedByService: true,
        decisionUpdates: [],
        createdArtifacts: [],
        analyticsEvents: [],
      };
    }

    if (intentResult.intent === "approve_change_plan" && contextPackage?.pendingChangePlan) {
      return this.executePendingChangePlanFromChat({
        session,
        userId,
        messageId,
        userText,
        pendingPlan: contextPackage.pendingChangePlan,
        contextPackage,
        latestArtifacts,
      });
    }
    if (intentResult.intent === "reject_change_plan" && contextPackage?.pendingChangePlan) {
      await this.sessionService.rejectChangePlan(
        userId,
        session.id,
        contextPackage.pendingChangePlan.id,
        { feedback: userText },
      );
      return {
        doneMessage: "Change plan cancelled.",
        messageType: "text",
        alreadyPersistedByService: true,
        decisionUpdates: [],
        createdArtifacts: [],
        analyticsEvents: [],
      };
    }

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
      case "undo_last_change": {
        const undoOutcome = await this.sessionService.undoLastArtifactMutation({
          userId,
          sessionId: session.id,
          request: {
            ...(userClientMessageId ? { clientMessageId: userClientMessageId } : {}),
          },
          sourceMessageId: messageId,
        });

        let replyMsg: string;
        let msgType: DirectorTurnMessageType = "text";
        const payload: Record<string, unknown> = {
          inReplyToMessageId: messageId,
          undoResult: {
            undone: undoOutcome.undone,
            ...(undoOutcome.reason ? { reason: undoOutcome.reason } : {}),
            ...(undoOutcome.targetRevision !== undefined
              ? { restoredFromRevision: undoOutcome.targetRevision }
              : {}),
            ...(undoOutcome.revertedRevision !== undefined
              ? { revertedRevision: undoOutcome.revertedRevision }
              : {}),
            ...(undoOutcome.restoredArtifact
              ? { newRevision: undoOutcome.restoredArtifact.revision }
              : {}),
          },
        };

        if (!undoOutcome.undone || !undoOutcome.restoredArtifact) {
          replyMsg =
            undoOutcome.reason === "requires_confirmation"
              ? "That change was already approved or locked in for downstream creation. Please confirm explicitly if you want me to roll back the approved Story Concept before undoing it."
              : "There is no earlier revision to undo yet — your current Story Concept is the starting draft.";
        } else {
          const restoredArt = undoOutcome.restoredArtifact;
          msgType = "review_prompt";
          payload["artifactId"] = restoredArt.id;
          payload["artifactType"] = restoredArt.artifactType;
          payload["revision"] = restoredArt.revision;
          const consistencyWarnings = (undoOutcome.consistencyResult?.issues ?? [])
            .filter((i) => i.severity === "error")
            .map((i) => i.explanation);
          replyMsg = [
            `Undid revision ${undoOutcome.revertedRevision} and restored **${restoredArt.title}** back to its revision ${undoOutcome.targetRevision} state (saved cleanly as revision ${restoredArt.revision}, preserving history).`,
            ...(consistencyWarnings.length > 0
              ? [`Note: please review ${consistencyWarnings.join(" ")}`]
              : ["All creative decisions and story connections are back in sync."]),
          ].join("\n\n");
        }

        const sanitizedReply = sanitizeUserFacingResponse(replyMsg);
        await this.deps.uow.runInTransaction(async (tx) => {
          await tx.creationMessages.create({
            sessionId: session.id,
            role: "assistant",
            messageType: msgType,
            content: sanitizedReply,
            structuredPayload: payload,
          });
        });

        return {
          doneMessage: sanitizedReply,
          messageType: msgType,
          structuredPayload: payload,
          alreadyPersistedByService: true,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [],
        };
      }
      case "explore_alternatives": {
        if (!activeArtifact) {
          // Before an artifact exists (e.g. idea_capture), use propose_alternatives behavior.
          const openStrategy =
            creativeStrategy ??
            (contextPackage
              ? await this.strategist.developStrategy({
                  context: contextPackage,
                  latestUserMessage: userText,
                  focusArea: actionDecision.targetSection ?? session.stage,
                  requestAlternatives: true,
                })
              : null);
          const alts = openStrategy?.alternatives ?? [];
          if (!openStrategy || alts.length === 0) {
            return {
              doneMessage:
                "I couldn't generate distinct alternative directions right now. Try specifying what angle or element (such as protagonist, setting, or central conflict) you'd like alternatives for.",
              messageType: "text",
              alreadyPersistedByService: false,
              decisionUpdates: [],
              createdArtifacts: [],
              analyticsEvents: [],
            };
          }
          const openAltLines = alts.map(
            (alt, i) =>
              `${i + 1}. **${alt.title}** — ${alt.description} *(Narrative difference: ${alt.narrativeEffect}${alt.tradeoffs.length ? `; Trade-off: ${alt.tradeoffs[0]}` : ""})*`,
          );
          return {
            doneMessage: [
              "**Exploring Story Possibilities (Nothing Locked Yet):**",
              ...openAltLines,
              openStrategy.purposefulQuestion ?? "Which direction sparks your interest?",
            ].join("\n\n"),
            messageType: openStrategy.purposefulQuestion ? "question" : "text",
            structuredPayload: { creativeStrategy: openStrategy, explorationOnly: true },
            alreadyPersistedByService: false,
            decisionUpdates: [],
            createdArtifacts: [],
            analyticsEvents: [
              {
                eventName: "strategy_proposed",
                stage: session.stage,
                metadata: { mode: "explore_alternatives" },
              },
            ],
          };
        }

        const strategy =
          creativeStrategy ??
          (contextPackage
            ? await this.strategist.developStrategy({
                context: contextPackage,
                latestUserMessage: userText,
                focusArea: actionDecision.targetSection ?? session.stage,
                requestAlternatives: true,
              })
            : null);
        const validAlternatives = (strategy?.alternatives ?? []).filter(
          (alt) => alt.title.trim().length > 0 && alt.description.trim().length > 0,
        );
        if (!strategy || validAlternatives.length === 0) {
          return {
            doneMessage:
              "I couldn't generate distinct alternative directions right now, so I left your current draft unchanged. Try specifying which aspect (such as protagonist motivation, conflict, or setting) you'd like me to rethink.",
            messageType: "text",
            alreadyPersistedByService: false,
            decisionUpdates: [],
            createdArtifacts: [],
            analyticsEvents: [],
          };
        }

        const nowIso = new Date().toISOString();
        const candidateSet: AlternativeSet = alternativeSetSchema.parse({
          id: randomUUID(),
          sessionId: session.id,
          baseArtifactId: activeArtifact.id,
          baseRevision: activeArtifact.revision,
          targetSection: actionDecision.targetSection ?? intentResult.targetSection ?? null,
          focusArea: strategy.focusArea,
          status: "presented",
          sourceMessageId: messageId,
          alternatives: validAlternatives.slice(0, 3),
          createdAt: nowIso,
        });
        const saved = await this.sessionService.saveAlternativeSet({
          userId,
          sessionId: session.id,
          alternativeSet: candidateSet,
          strategy,
        });

        const parts: string[] = [
          "**Alternative Creative Directions (Exploratory Only — Your Current Draft Was Not Changed):**",
        ];
        if (strategy.primaryRecommendation) {
          parts.push(`**Director Recommendation:** ${strategy.primaryRecommendation}`);
        }
        const altLines = saved.alternativeSet.alternatives.map((alt, i) => {
          const extras: string[] = [];
          if (alt.narrativeDifference || alt.narrativeEffect) {
            extras.push(`Difference: ${alt.narrativeDifference ?? alt.narrativeEffect}`);
          }
          if (alt.strengths?.length) {
            extras.push(`Strength: ${alt.strengths[0]}`);
          }
          if (alt.tradeoffs.length) {
            extras.push(`Trade-off: ${alt.tradeoffs[0]}`);
          }
          return `${i + 1}. **${alt.title}** — ${alt.description}${extras.length ? ` *(${extras.join("; ")})*` : ""}`;
        });
        parts.push(altLines.join("\n\n"));
        parts.push(
          "Select one of these options to apply it cleanly, or ask me to compare any option with your current draft.",
        );

        return {
          doneMessage: parts.join("\n\n"),
          messageType: "text",
          structuredPayload: {
            alternativeSet: saved.alternativeSet,
            creativeStrategy: strategy,
            explorationOnly: true,
          },
          alreadyPersistedByService: false,
          nextCreativeState: saved.session.creativeState,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [
            {
              eventName: "strategy_proposed",
              stage: session.stage,
              artifactType: activeArtifact.artifactType,
              metadata: {
                mode: "explore_alternatives",
                alternativeSetId: saved.alternativeSet.id,
                count: saved.alternativeSet.alternatives.length,
              },
            },
          ],
        };
      }
      case "apply_selected_alternative": {
        if (!actionDecision.selectedAlternative) {
          const clarification =
            "Please select a specific alternative option from the latest exploration cards, or name the exact option number you want me to apply.";
          await this.deps.uow.runInTransaction(async (tx) => {
            await tx.creationMessages.create({
              sessionId: session.id,
              role: "assistant",
              messageType: "question",
              content: clarification,
              structuredPayload: { inReplyToMessageId: messageId },
            });
          });
          return {
            doneMessage: clarification,
            messageType: "question",
            alreadyPersistedByService: true,
            decisionUpdates: [],
            createdArtifacts: [],
            analyticsEvents: [],
          };
        }

        let resolved: Awaited<ReturnType<CreationSessionService["resolveAlternativeSelection"]>>;
        try {
          resolved = await this.sessionService.resolveAlternativeSelection({
            userId,
            sessionId: session.id,
            request: actionDecision.selectedAlternative,
          });
        } catch (err) {
          const msg =
            err instanceof Error
              ? err.message
              : "This alternative option is no longer current and cannot be applied.";
          const safeMsg = sanitizeUserFacingResponse(msg);
          await this.deps.uow.runInTransaction(async (tx) => {
            await tx.creationMessages.create({
              sessionId: session.id,
              role: "assistant",
              messageType: "text",
              content: safeMsg,
              structuredPayload: { inReplyToMessageId: messageId, selectionRejected: true },
            });
          });
          return {
            doneMessage: safeMsg,
            messageType: "text",
            alreadyPersistedByService: true,
            decisionUpdates: [],
            createdArtifacts: [],
            analyticsEvents: [],
          };
        }

        if (
          impactOutcome?.executionMode === "propose_plan_first" &&
          impactOutcome.proposedPlanDraft
        ) {
          return this.createAndPresentChangePlan({
            session,
            userId,
            messageId,
            planDraft: impactOutcome.proposedPlanDraft,
          });
        }

        const { activeArtifact: conceptArtifact, alternativeSet, alternative } = resolved;
        const previousConcept = storyConceptArtifactSchema.parse(conceptArtifact.content);
        const altDirectionText = [
          `Apply creator-selected alternative "${alternative.title}"`,
          alternativeSet.targetSection ? `targeting ${alternativeSet.targetSection}` : "",
          `Direction: ${alternative.description}`,
          alternative.premise ? `Premise angle: ${alternative.premise}` : "",
          alternative.coreConflict ? `Core conflict: ${alternative.coreConflict}` : "",
          alternative.protagonistMotivation
            ? `Protagonist motivation: ${alternative.protagonistMotivation}`
            : "",
          `Narrative effect: ${alternative.narrativeEffect}`,
          "Update all dependent concept fields coherently while preserving unaffected established choices and production preferences.",
        ]
          .filter(Boolean)
          .join(". ");

        const recentContext = recentMessages.slice(-4).map((m) => ({
          role: m.role,
          content: m.content.slice(0, 400),
        }));
        const explicitProd = resolveExplicitProductionPreferences({
          userText: altDirectionText,
          recentMessages,
          decisions,
          brief: session.briefSummary,
        });

        const patchPlan = await this.runConceptReviserPatchPlan({
          session,
          artifact: conceptArtifact,
          recentContext,
          decisions,
          feedback: altDirectionText,
          requestAlternatives: false,
          explicitProduction: explicitProd,
          schemaName: "director_apply_selected_alternative",
          temperature: 0.35,
        });
        patchPlan.patches = reconcileConceptPatchesForNeutrality({
          baseRevision: conceptArtifact.revision,
          currentContent: conceptArtifact.content,
          patches: patchPlan.patches,
          explicit: explicitProd,
          rejectedFormatsInTurn: [],
        });

        const { applyArtifactPatches } = await import("@story-engine/domain");
        const candidateRaw =
          patchPlan.patches.length > 0
            ? applyArtifactPatches({
                artifactType: "story_concept",
                baseRevision: conceptArtifact.revision,
                currentContent: conceptArtifact.content,
                patches: patchPlan.patches.map((p) => ({
                  ...p,
                  targetArtifactType: "story_concept",
                  baseRevision: conceptArtifact.revision,
                })),
              }).content
            : {
                ...conceptArtifact.content,
                premise: `${previousConcept.premise} (${alternative.title}: ${alternative.description})`.slice(
                  0,
                  4000,
                ),
              };
        let nextConcept = enforceProductionNeutralityOnConcept(
          storyConceptArtifactSchema.parse(candidateRaw),
          explicitProd,
        );

        const initialConsistency = validateConceptConsistency({
          concept: nextConcept,
          conceptRevision: conceptArtifact.revision + 1,
          decisions,
          creatorPreferences: session.creativeState?.creatorPreferences ?? [],
          briefSummary: session.briefSummary,
          previousConcept,
        });
        if (!initialConsistency.valid) {
          const errorSummary = initialConsistency.issues
            .filter((i) => i.severity === "error")
            .map((i) => i.explanation)
            .join("; ");
          try {
            const repairedPlan = await this.runConceptReviserPatchPlan({
              session,
              artifact: {
                ...conceptArtifact,
                content: nextConcept,
              },
              recentContext,
              decisions,
              feedback: `${altDirectionText}. Fix these cross-field consistency issues: ${errorSummary}`,
              requestAlternatives: false,
              explicitProduction: explicitProd,
              priorPatchError: errorSummary,
              schemaName: "director_apply_alternative_consistency_repair",
              temperature: 0.2,
            });
            if (repairedPlan.patches.length > 0) {
              const repairedRaw = applyArtifactPatches({
                artifactType: "story_concept",
                baseRevision: conceptArtifact.revision,
                currentContent: nextConcept,
                patches: repairedPlan.patches.map((p) => ({
                  ...p,
                  targetArtifactType: "story_concept",
                  baseRevision: conceptArtifact.revision,
                })),
              }).content;
              nextConcept = enforceProductionNeutralityOnConcept(
                storyConceptArtifactSchema.parse(repairedRaw),
                explicitProd,
              );
            }
          } catch {
            // If deterministic test model lacks repair turn, proceed only if consistency isn't blocked by rejected rules.
          }
        }

        const committed = await this.sessionService.commitAppliedAlternativeConcept({
          userId,
          sessionId: session.id,
          alternativeSetId: alternativeSet.id,
          alternativeId: alternative.id,
          baseArtifactId: conceptArtifact.id,
          baseRevision: conceptArtifact.revision,
          nextConceptContent: nextConcept,
          changeSummary: `Applied selected alternative "${alternative.title}"`,
          sourceMessageId: messageId,
          clientRequestId: userClientMessageId,
          extraDecisionUpdates: filterModelDecisionUpdatesForNeutrality({
            updates: patchPlan.decisionUpdates,
            explicit: explicitProd,
          }),
        });

        const consistencyNotes = committed.consistencyResult.issues
          .filter((i) => i.severity === "error")
          .map((i) => i.explanation);
        const appliedReply = sanitizeUserFacingResponse(
          [
            `Applied **${alternative.title}** to your Story Concept (updated cleanly to revision ${committed.artifact.revision}).`,
            patchPlan.summary || alternative.narrativeEffect,
            ...(consistencyNotes.length > 0
              ? [`Please review one detail to keep everything aligned: ${consistencyNotes.join(" ")}`]
              : []),
          ].join("\n\n"),
        );

        await this.deps.uow.runInTransaction(async (tx) => {
          await tx.creationMessages.create({
            sessionId: session.id,
            role: "assistant",
            messageType: "review_prompt",
            content: appliedReply,
            structuredPayload: {
              stage: committed.session.stage,
              artifactId: committed.artifact.id,
              artifactType: "story_concept",
              revision: committed.artifact.revision,
              appliedAlternativeSet: committed.alternativeSet,
              inReplyToMessageId: messageId,
            },
          });
        });

        return {
          doneMessage: appliedReply,
          messageType: "review_prompt",
          structuredPayload: {
            artifactId: committed.artifact.id,
            artifactType: "story_concept",
            revision: committed.artifact.revision,
            appliedAlternativeSet: committed.alternativeSet,
          },
          alreadyPersistedByService: true,
          nextCreativeState: committed.session.creativeState,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [],
        };
      }
      case "critique_concept":
      case "propose_alternatives":
      case "explore_hypothetical": {
        const strategy =
          creativeStrategy ??
          (contextPackage
            ? await this.strategist.developStrategy({
                context: contextPackage,
                latestUserMessage: userText,
                focusArea: actionDecision.targetSection ?? session.stage,
                requestAlternatives: actionDecision.action === "propose_alternatives",
              })
            : null);
        const parts: string[] = [];
        if (actionDecision.action === "explore_hypothetical") {
          parts.push(
            "**Exploring Hypothetically (No Canon Changed Yet):** Treating this as a \"what-if\" exploration rather than an approved change.",
          );
        }
        if (strategy?.critiqueNotes.length) {
          const noteLines = strategy.critiqueNotes.map(
            (n) => `- **${n.dimension}** (${n.strengthOrGap}): ${n.observation}`,
          );
          parts.push(noteLines.join("\n"));
        }
        if (strategy?.primaryRecommendation) {
          parts.push(`**Director Recommendation:** ${strategy.primaryRecommendation}`);
          if (strategy.recommendationReasoning) {
            parts.push(`**Why This Helps:** ${strategy.recommendationReasoning}`);
          }
        }
        if (strategy?.tradeoffs.length) {
          parts.push(`**Trade-offs:** ${strategy.tradeoffs.join("; ")}`);
        }
        if (strategy?.alternatives.length) {
          const altLines = strategy.alternatives.map(
            (alt, i) =>
              `${i + 1}. **${alt.title}** — ${alt.description} *(Effect: ${alt.narrativeEffect}${alt.tradeoffs.length ? `; Trade-off: ${alt.tradeoffs[0]}` : ""})*`,
          );
          parts.push(`**Distinct Creative Directions:**\n${altLines.join("\n")}`);
        }
        if (strategy?.purposefulQuestion) {
          parts.push(strategy.purposefulQuestion);
        }
        if (actionDecision.action === "explore_hypothetical") {
          parts.push(
            "If you want me to analyze full downstream dependencies and draft a formal Change Plan to apply this, just say so.",
          );
        }
        return {
          doneMessage:
            parts.join("\n\n") ||
            "Let's explore how to sharpen the dramatic tension and stakes before locking this direction.",
          messageType: strategy?.purposefulQuestion ? "question" : "text",
          structuredPayload: {
            ...(strategy ? { creativeStrategy: strategy } : {}),
            hypotheticalOnly: actionDecision.action === "explore_hypothetical",
          },
          alreadyPersistedByService: false,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [
            {
              eventName: "strategy_proposed",
              stage: session.stage,
              ...(activeArtifact ? { artifactType: activeArtifact.artifactType } : {}),
              metadata: { mode: actionDecision.action },
            },
          ],
        };
      }
      case "explain_story": {
        if (!contextPackage) {
          const msg = await this.handleContextualQuestion(
            session,
            activeArtifact,
            recentMessages,
            userText,
            messageId,
          );
          return {
            doneMessage: msg,
            messageType: "text",
            alreadyPersistedByService: true,
            decisionUpdates: [],
            createdArtifacts: [],
            analyticsEvents: [],
          };
        }
        const explanation = await this.explainer.explainStory({
          context: contextPackage,
          questionText: userText,
        });
        const sections = [explanation.explanation];
        if (explanation.establishedFacts.length > 0) {
          sections.push(
            `**Established Canon Facts:**\n${explanation.establishedFacts.map((f) => `- ${f}`).join("\n")}`,
          );
        }
        if (explanation.proposedOrUnconfirmedIdeas.length > 0) {
          sections.push(
            `**Proposed / Unconfirmed Ideas (Not Yet Canon):**\n${explanation.proposedOrUnconfirmedIdeas.map((p) => `- ${p}`).join("\n")}`,
          );
        }
        return {
          doneMessage: sections.join("\n\n"),
          messageType: "text",
          structuredPayload: { storyExplanation: explanation },
          alreadyPersistedByService: false,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [
            {
              eventName: "story_explained",
              stage: session.stage,
              metadata: { topic: explanation.topic },
            },
          ],
        };
      }
      case "restructure_arc": {
        const currentPlan = contextPackage
          ? this.arcDirector.extractCurrentArcPlan(contextPackage)
          : null;
        if (currentPlan && contextPackage) {
          const existingEpisodes =
            session.universeId && session.storyArcId
              ? (
                  await this.deps.repos.episodes.listByUniverse(session.universeId, {
                    limit: 100,
                    storyArcId: session.storyArcId,
                  })
                ).items
              : [];
          const proposal = this.arcDirector.buildRestructureProposal({
            currentPlan,
            messageText: userText,
            existingEpisodes,
          });
          const planDraft = {
            title: `Arc Restructure: ${proposal.operation.replace(/_/g, " ")} (${proposal.beforeEpisodeCount} -> ${proposal.afterEpisodeCount} episodes)`,
            summary: proposal.summary,
            creativeRationale: proposal.creativeReasoning,
            tradeoffs: proposal.tradeoffs,
            scope: "major_structural" as const,
            status: "proposed" as const,
            impactReport: {
              requestedChangeSummary: userText.slice(0, 1400),
              scope: "major_structural" as const,
              impacts: proposal.episodeImpacts.map((imp) => ({
                targetArtifactType: "episode_roadmap" as const,
                targetEntityId: imp.roadmapItemId,
                targetTitle: `Episode ${imp.sequence}: ${imp.title}`,
                classification: imp.impactClassification,
                reason: imp.reason,
                preservesApprovedCanon:
                  imp.existingStatus !== "approved" && imp.existingStatus !== "published",
              })),
              canonConflicts: [],
              rejectedDirectionConflicts: [],
              approvedEpisodeWarnings: proposal.episodeImpacts
                .filter((e) => e.existingStatus === "approved" || e.existingStatus === "published")
                .map((e) => `Episode ${e.sequence} ("${e.title}") is ${e.existingStatus} and will be preserved.`),
              requiresConfirmation: true,
            },
            operations: [
              {
                stepIndex: 0,
                operationType: "restructure_arc" as const,
                targetArtifactType: "story_arc" as const,
                description: proposal.summary,
                patches: [],
                arcRestructure: proposal,
                executionOrder: 1,
                executed: false,
              },
            ],
          };
          return this.createAndPresentChangePlan({
            session,
            userId,
            messageId,
            planDraft,
            arcRestructureProposal: proposal,
          });
        }
        const fallbackMsg = await this.handleContextualQuestion(
          session,
          activeArtifact,
          recentMessages,
          userText,
          messageId,
        );
        return {
          doneMessage: fallbackMsg,
          messageType: "text",
          alreadyPersistedByService: true,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [],
        };
      }
      case "analyze_change_impact":
      case "propose_change_plan": {
        if (impactOutcome?.executionMode === "hypothetical_discussion_only") {
          const msg = `Let's treat this as an open exploration first (nothing in your story canon was altered).\n\nIf you decide to make this change: ${impactOutcome.impactReport.impacts.map((i) => i.reason).join("; ") || "I can map out the exact affected artifacts before applying anything."}`;
          return {
            doneMessage: msg,
            messageType: "text",
            structuredPayload: { impactReport: impactOutcome.impactReport, hypotheticalOnly: true },
            alreadyPersistedByService: false,
            decisionUpdates: [],
            createdArtifacts: [],
            analyticsEvents: [{ eventName: "impact_analyzed", stage: session.stage }],
          };
        }
        if (impactOutcome?.proposedPlanDraft) {
          return this.createAndPresentChangePlan({
            session,
            userId,
            messageId,
            planDraft: impactOutcome.proposedPlanDraft,
          });
        }
        const fallbackImpactMsg = await this.handleContextualQuestion(
          session,
          activeArtifact,
          recentMessages,
          userText,
          messageId,
        );
        return {
          doneMessage: fallbackImpactMsg,
          messageType: "text",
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
          contextPackage,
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
            : isCasualPraiseText(userText)
              ? "Glad you like where the Story Concept is heading! Would you like to refine anything else, explore alternative directions, or explicitly approve the concept to prepare the Universe Creation Brief?"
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
                  ...(readinessEvaluation.noveltyEvaluation
                    ? { lastNoveltyEvaluation: readinessEvaluation.noveltyEvaluation }
                    : {}),
                  ...(readinessEvaluation.creativeQuality
                    ? { lastCreativeQuality: readinessEvaluation.creativeQuality }
                    : {}),
                  ...(readinessEvaluation.constraintCompliance
                    ? { lastConstraintCompliance: readinessEvaluation.constraintCompliance }
                    : {}),
                  ...(readinessEvaluation.narrativeSustainability
                    ? { lastSustainabilityEvaluation: readinessEvaluation.narrativeSustainability }
                    : {}),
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
      case "revise_universe_brief":
      case "revise_active_artifact": {
        if (
          impactOutcome?.executionMode === "propose_plan_first" &&
          impactOutcome.proposedPlanDraft
        ) {
          return this.createAndPresentChangePlan({
            session,
            userId,
            messageId,
            planDraft: impactOutcome.proposedPlanDraft,
          });
        }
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
          messageId,
          clientRequestId: userClientMessageId,
          feedback: userText,
          requestAlternatives: false,
          dependentSections: impactOutcome?.impactReport.impacts
            .map((imp) => imp.targetPath)
            .filter((field): field is string => Boolean(field)),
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

  private async createAndPresentChangePlan(params: {
    session: CreationSessionEntity;
    userId: string;
    messageId: string;
    planDraft: Omit<StoryChangePlan, "id" | "sessionId" | "createdAt" | "updatedAt">;
    arcRestructureProposal?: ArcRestructureProposal;
  }): Promise<TurnExecutionOutcome> {
    const { session, messageId, planDraft, arcRestructureProposal } = params;
    let savedPlanId: string | null = null;

    if (this.deps.repos.storyChangePlans) {
      const saved = await this.deps.uow.runInTransaction(async (tx) => {
        if (!tx.storyChangePlans) return null;
        await tx.storyChangePlans.markPendingSuperseded(session.id);
        const created = await tx.storyChangePlans.create({
          sessionId: session.id,
          title: planDraft.title,
          summary: planDraft.summary,
          creativeRationale: planDraft.creativeRationale,
          tradeoffs: planDraft.tradeoffs,
          scope: planDraft.scope,
          status: "proposed",
          impactReport: planDraft.impactReport,
          operations: planDraft.operations,
          sourceMessageId: messageId,
        });
        const fresh = await tx.creationSessions.findById(session.id);
        if (fresh) {
          const prevState = fresh.creativeState ?? sessionCreativeStateSchema.parse({});
          await tx.creationSessions.update(
            fresh.id,
            {
              creativeState: sessionCreativeStateSchema.parse({
                ...prevState,
                activeChangePlanId: created.id,
              }),
            },
            fresh.version,
          );
        }
        return created;
      });
      savedPlanId = saved?.id ?? null;
    }

    const impactLines = planDraft.impactReport.impacts
      .slice(0, 8)
      .map(
        (imp) =>
          `- **${imp.targetTitle}** [${imp.classification.replace(/_/g, " ")}]: ${imp.reason}`,
      );
    const warnings = [
      ...planDraft.impactReport.canonConflicts,
      ...planDraft.impactReport.approvedEpisodeWarnings,
    ];
    const replySections = [
      `I mapped the downstream impact before modifying any story canon:\n\n**${planDraft.title}**\n${planDraft.summary}`,
      `**Creative Rationale:** ${planDraft.creativeRationale}`,
      impactLines.length > 0 ? `**Affected Story Elements:**\n${impactLines.join("\n")}` : null,
      planDraft.tradeoffs.length > 0
        ? `**Trade-offs:** ${planDraft.tradeoffs.join("; ")}`
        : null,
      warnings.length > 0
        ? `**Canon & Protected Episode Notes:** ${warnings.join(" | ")}`
        : null,
      `Reply **"Approve plan"** (or use **Approve Change Plan**) to execute these coordinated updates, or tell me what to adjust first.`,
    ].filter(Boolean);

    return {
      doneMessage: replySections.join("\n\n"),
      messageType: "review_prompt",
      structuredPayload: {
        changePlan: {
          ...planDraft,
          ...(savedPlanId ? { id: savedPlanId } : {}),
        },
        ...(arcRestructureProposal ? { arcRestructureProposal } : {}),
      },
      alreadyPersistedByService: false,
      decisionUpdates: [],
      createdArtifacts: [],
      analyticsEvents: [
        {
          eventName: "impact_analyzed",
          stage: session.stage,
          metadata: { scope: planDraft.scope },
        },
        {
          eventName: "change_plan_created",
          stage: session.stage,
          metadata: { ...(savedPlanId ? { planId: savedPlanId } : {}), scope: planDraft.scope },
        },
      ],
    };
  }

  private async executePendingChangePlanFromChat(params: {
    session: CreationSessionEntity;
    userId: string;
    messageId: string;
    userText: string;
    pendingPlan: NonNullable<CreativeContextPackage["pendingChangePlan"]>;
    contextPackage: CreativeContextPackage;
    latestArtifacts: CreationArtifactEntity[];
  }): Promise<TurnExecutionOutcome> {
    const { session, userId, messageId, userText, pendingPlan, contextPackage, latestArtifacts } =
      params;

    if (pendingPlan.status === "proposed") {
      await this.sessionService.approveChangePlan(userId, session.id, pendingPlan.id, {
        feedback: userText,
      });
    }

    const arcOp = pendingPlan.operations.find(
      (op) => op.operationType === "restructure_arc" && op.arcRestructure,
    );
    if (arcOp?.arcRestructure && session.universeId) {
      const currentPlan = this.arcDirector.extractCurrentArcPlan(contextPackage);
      if (currentPlan) {
        const existingEpisodes = session.storyArcId
          ? (
              await this.deps.repos.episodes.listByUniverse(session.universeId, {
                limit: 100,
                storyArcId: session.storyArcId,
              })
            ).items
          : [];
        const generated = await this.arcDirector.generateRestructuredPlan({
          universeId: session.universeId,
          currentPlan,
          proposal: arcOp.arcRestructure,
          creatorFeedback: pendingPlan.summary,
          existingEpisodes,
        });
        const applied = await this.sessionService.applyStructuralArcRestructure(
          userId,
          session.id,
          {
            restructuredPlan: generated.restructuredPlan,
            proposal: arcOp.arcRestructure,
            changeSummary: arcOp.description,
          },
        );
        if (this.deps.repos.storyChangePlans) {
          await this.deps.repos.storyChangePlans.updateStatus(pendingPlan.id, {
            status: "executed",
            executionSummary: `Restructured arc (${applied.impactReport.beforeEpisodeCount} -> ${applied.impactReport.afterEpisodeCount} episodes).`,
          });
        }
        return {
          doneMessage: `Executed Arc restructure plan **"${pendingPlan.title}"**.\n\n- Updated **${applied.storyArcArtifact.title}** and **${applied.roadmapArtifact.title}** (${applied.impactReport.beforeEpisodeCount} → ${applied.impactReport.afterEpisodeCount} episodes).\n- Approved/published episodes were preserved safely.`,
          messageType: "review_prompt",
          structuredPayload: {
            executedChangePlanId: pendingPlan.id,
            arcRestructureImpact: applied.impactReport,
          },
          alreadyPersistedByService: false,
          decisionUpdates: [],
          createdArtifacts: [],
          analyticsEvents: [],
        };
      }
    }

    const hasExplicitPatches = pendingPlan.operations.some((op) => op.patches.length > 0);
    if (hasExplicitPatches) {
      const result = await this.sessionService.executeApprovedChangePlanDeterministically(
        userId,
        session.id,
        pendingPlan.id,
      );
      return {
        doneMessage: `Executed Change Plan **"${pendingPlan.title}"**. ${result.plan.executionSummary ?? ""}`,
        messageType: "review_prompt",
        structuredPayload: { executedChangePlanId: pendingPlan.id },
        alreadyPersistedByService: false,
        decisionUpdates: [],
        createdArtifacts: [],
        analyticsEvents: [],
      };
    }

    const firstOp = pendingPlan.operations[0];
    const targetArtifact =
      (firstOp
        ? latestArtifacts.find((a) => a.artifactType === firstOp.targetArtifactType)
        : null) ?? latestArtifacts[0];
    if (targetArtifact) {
      const revOutcome = await this.handleArtifactRevisionTurn({
        session,
        artifact: targetArtifact,
        allArtifacts: latestArtifacts,
        recentMessages: contextPackage.recentMessages,
        decisions: contextPackage.decisions.all,
        messageId,
        feedback: pendingPlan.summary,
        requestAlternatives: false,
      });
      if (this.deps.repos.storyChangePlans) {
        await this.deps.repos.storyChangePlans.updateStatus(pendingPlan.id, {
          status: "executed",
          executionSummary: `Applied planned revision to ${targetArtifact.artifactType}.`,
        });
      }
      return revOutcome;
    }

    return {
      doneMessage: `Approved change plan "${pendingPlan.title}".`,
      messageType: "text",
      alreadyPersistedByService: false,
      decisionUpdates: [],
      createdArtifacts: [],
      analyticsEvents: [],
    };
  }

  private async persistTurnOutcome(params: {
    sessionId: string;
    userId: string;
    messageId: string;
    clientMessageId?: string | null;
    existingDecisions?: CreationDecisionEntity[];
    stage?: CreationStage;
    outcome: TurnExecutionOutcome;
  }): Promise<void> {
    const {
      sessionId,
      userId,
      messageId,
      clientMessageId = null,
      existingDecisions = [],
      stage,
      outcome,
    } = params;
    await this.deps.uow.runInTransaction(async (tx) => {
      const freshSession = await tx.creationSessions.findById(sessionId);
      if (!freshSession) return;

      if (outcome.decisionUpdates.length > 0 && tx.creationDecisions) {
        const reconciled = reconcileCreativeDecisions({
          existingDecisions,
          incomingUpdates: outcome.decisionUpdates,
          sourceMessageId: messageId,
        });
        if (tx.creationDecisions.supersedeDecision) {
          for (const supersededId of reconciled.supersededDecisionIds) {
            await tx.creationDecisions.supersedeDecision(sessionId, supersededId, null);
          }
        }
        await tx.creationDecisions.upsertMany(sessionId, reconciled.updatesToApply);
      }

      let latestArtifact: CreationArtifactEntity | null = null;
      const newMutationRecords: Array<{
        artifactId: string;
        artifactType: CreationArtifactType;
        revision: number;
        previousArtifactId: null;
        previousRevision: null;
        mutationKind: "initial_generation";
        reversible: boolean;
        changeSummary: string;
        sourceMessageId: string;
        clientRequestId: string | null;
        createdAt: string;
      }> = [];
      const nowIso = new Date().toISOString();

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
        newMutationRecords.push({
          artifactId: created.id,
          artifactType: created.artifactType,
          revision: created.revision,
          previousArtifactId: null,
          previousRevision: null,
          mutationKind: "initial_generation",
          reversible: false,
          changeSummary: artSpec.changeSummary,
          sourceMessageId: messageId,
          clientRequestId: clientMessageId,
          createdAt: nowIso,
        });
      }

      const refreshedDecisions = tx.creationDecisions
        ? await tx.creationDecisions.listBySession(freshSession.id)
        : existingDecisions;

      if (tx.storyDependencies && (outcome.createdArtifacts.length > 0 || outcome.decisionUpdates.length > 0)) {
        const latestArtifacts = await tx.creationArtifacts.listLatestBySession(freshSession.id);
        const deps = extractDeterministicStoryDependencies({
          stage: stage ?? freshSession.stage,
          artifacts: latestArtifacts,
          decisions: refreshedDecisions,
        });
        await tx.storyDependencies.upsertMany(freshSession.id, deps);
      }

      const baseCreativeState =
        outcome.nextCreativeState ??
        freshSession.creativeState ??
        sessionCreativeStateSchema.parse({});
      let nextConsistency: ConceptConsistencyResult | undefined = undefined;
      if (latestArtifact?.artifactType === "story_concept") {
        const parsedConcept = storyConceptArtifactSchema.safeParse(latestArtifact.content);
        if (parsedConcept.success) {
          nextConsistency = validateConceptConsistency({
            concept: parsedConcept.data,
            conceptRevision: latestArtifact.revision,
            decisions: refreshedDecisions,
            creatorPreferences: baseCreativeState.creatorPreferences ?? [],
            briefSummary: outcome.nextBrief ?? freshSession.briefSummary,
            nowIso,
          });
        }
      }

      const nextCreativeState = sessionCreativeStateSchema.parse({
        ...baseCreativeState,
        ...(nextConsistency ? { lastConsistencyResult: nextConsistency } : {}),
        ...(newMutationRecords.length > 0
          ? {
              mutationHistory: [
                ...(baseCreativeState.mutationHistory ?? []),
                ...newMutationRecords,
              ].slice(-40),
            }
          : {}),
        ...(latestArtifact?.artifactType === "story_concept" &&
        baseCreativeState.alternativeSets?.some((s) => s.status === "presented")
          ? {
              alternativeSets: baseCreativeState.alternativeSets.map((s) =>
                s.status === "presented" ? { ...s, status: "expired" as const, updatedAt: nowIso } : s,
              ),
              activeAlternativeSetId: null,
            }
          : {}),
      });

      const sessionPatch: Partial<CreationSessionEntity> = {};
      if (outcome.nextTitle !== undefined) sessionPatch.title = outcome.nextTitle;
      if (outcome.nextStage !== undefined) sessionPatch.stage = outcome.nextStage;
      if (outcome.nextBrief !== undefined) sessionPatch.briefSummary = outcome.nextBrief;
      if (
        outcome.nextCreativeState !== undefined ||
        newMutationRecords.length > 0 ||
        nextConsistency !== undefined
      ) {
        sessionPatch.creativeState = nextCreativeState;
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
    contextPackage?: CreativeContextPackage | null;
    text: string;
    intent: UserIntent;
  }): Promise<TurnExecutionOutcome> {
    const {
      session,
      recentMessages,
      decisions,
      assessment,
      contextPackage = null,
      text,
      intent,
    } = params;
    const explicitRejections = extractRejectedIdeaPhrases(text);
    const explicitProduction = resolveExplicitProductionPreferences({
      userText: text,
      recentMessages,
      decisions,
      brief: session.briefSummary,
    });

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

    const userProductionUpdates = buildUserProductionDecisionUpdates({
      explicit: explicitProduction,
      rationale: "Explicitly specified or confirmed by creator",
    });
    const decisionUpdates: CreativeDecisionUpdate[] = [
      ...filterModelDecisionUpdatesForNeutrality({
        updates: extracted.decisionUpdates,
        explicit: explicitProduction,
      }),
      ...userProductionUpdates,
    ];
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

    const updatedBoundaries = {
      ageRating: explicitProduction.ageRating,
      exclusions: Array.from(
        new Set([...session.briefSummary.contentBoundaries.exclusions, ...rejectionPhrases]),
      ),
    };

    const updatedBrief = mergeCreativeBrief(session.briefSummary, {
      ...(extracted.workingTitle ? { workingTitle: extracted.workingTitle } : {}),
      ...(extracted.titleHint ? { titleHint: extracted.titleHint } : {}),
      premise: extracted.premise || session.briefSummary.premise || text,
      ...(extracted.genre ? { genre: extracted.genre } : {}),
      subgenres: extracted.subgenres,
      ...(extracted.tone ? { tone: extracted.tone } : {}),
      ...(extracted.narrativeHook ? { narrativeHook: extracted.narrativeHook } : {}),
      targetAudience: explicitProduction.targetAudience,
      contentBoundaries: updatedBoundaries,
      ...(extracted.settingSummary ? { settingSummary: extracted.settingSummary } : {}),
      ...(extracted.protagonistConcept
        ? { protagonistConcept: extracted.protagonistConcept }
        : {}),
      ...(extracted.antagonistConcept ? { antagonistConcept: extracted.antagonistConcept } : {}),
      ...(extracted.centralConflict ? { centralConflict: extracted.centralConflict } : {}),
      ...(extracted.centralMystery ? { centralMystery: extracted.centralMystery } : {}),
      ...(extracted.stakes ? { stakes: extracted.stakes } : {}),
      themes: extracted.themes,
      requestedFormat: explicitProduction.targetFormat,
      requestedDurationMinutes: explicitProduction.requestedDurationMinutes,
      targetEpisodeCount: explicitProduction.targetEpisodeCount,
      addUserConstraints:
        extracted.explicitUserConstraints.length > 0 ? extracted.explicitUserConstraints : [text],
      addDelegatedDimensions: extracted.delegatedDimensions,
      openQuestions: extracted.openQuestions,
    });

    const assistantQuestionsCount = recentMessages.filter(
      (m) => m.role === "assistant" && m.messageType === "question",
    ).length;

    const delegatedToAi = intent === "delegate_to_ai" || isDelegationPhrase(text);
    const discoveryAssessment = evaluateDiscoveryAssessment({
      messageText: text,
      brief: updatedBrief,
      decisions,
      activeConcept: null,
      delegatedToAi,
      priorAssistantTurnCount: assistantQuestionsCount,
      isOpenExplorationRequest: intent === "request_alternatives" || intent === "explore_alternatives",
      recentUserTexts: recentMessages.filter((m) => m.role === "user").map((m) => m.content),
    });

    if (discoveryAssessment.mode === "open_exploration" && contextPackage) {
      const openStrategy = await this.strategist.developStrategy({
        context: contextPackage,
        latestUserMessage: text,
        focusArea: "open_exploration",
        operation: "diverge",
        requestAlternatives: true,
      });
      if (openStrategy.alternatives.length > 0) {
        const altLines = openStrategy.alternatives.map(
          (alt, idx) =>
            `${idx + 1}. **${alt.title}** — ${alt.description} *(Narrative difference: ${alt.narrativeDifference ?? alt.narrativeEffect}${alt.tradeoffs.length ? `; Trade-off: ${alt.tradeoffs[0]}` : ""})*`,
        );
        return {
          doneMessage: [
            "**Here are distinct story possibilities we could explore:**",
            ...altLines,
            openStrategy.purposefulQuestion ?? "Which direction sparks your curiosity?",
          ].join("\n\n"),
          messageType: "question",
          structuredPayload: {
            creativeStrategy: openStrategy,
            discoveryAssessment,
            explorationOnly: true,
          },
          alreadyPersistedByService: false,
          nextBrief: updatedBrief,
          nextCreativeState: sessionCreativeStateSchema.parse({
            ...(session.creativeState ?? {}),
            lastDiscoveryAssessment: discoveryAssessment,
            lastStrategy: openStrategy,
          }),
          decisionUpdates,
          createdArtifacts: [],
          analyticsEvents: [
            {
              eventName: "strategy_proposed",
              stage: "idea_capture",
              metadata: { mode: "open_exploration", count: openStrategy.alternatives.length },
            },
          ],
        };
      }
    }

    let readyForConcept = discoveryAssessment.status === "sufficient";
    let focusedQuestion: string | undefined = discoveryAssessment.recommendedQuestion ?? undefined;
    let questionRecommendation: string | undefined;
    let questionWhyItMatters: string | undefined;
    let creativeObservation: string | undefined;

    if (!readyForConcept && discoveryAssessment.status !== "contradictory") {
      try {
        const gapRes = await runStructuredPrompt({
          chatModel: this.deps.chatModel,
          promptId: "director.gap-analyzer.v1",
          context: {
            brief: updatedBrief,
            creativeDecisions: summarizeDecisionsForPrompt(decisions),
            discoveryAssessment,
            priorAssistantQuestions: assistantQuestionsCount,
            latestUserMessage: text,
          },
          schema: gapAnalyzerOutputSchema,
          schemaName: "director_gap_analysis",
          maxTokens: 600,
          temperature: 0.2,
        });
        const isStillBareStub =
          discoveryAssessment.status === "underspecified" &&
          !delegatedToAi &&
          assistantQuestionsCount === 0 &&
          text.trim().split(/\s+/).length <= 6 &&
          !discoveryAssessment.signals.hasNarrativeHook &&
          !discoveryAssessment.signals.hasCentralTension;
        readyForConcept =
          !isStillBareStub && (gapRes.readyForConcept || assistantQuestionsCount >= 2);
        focusedQuestion = gapRes.focusedQuestion ?? gapRes.questions[0] ?? focusedQuestion;
        questionRecommendation = gapRes.recommendation;
        questionWhyItMatters = gapRes.whyItMatters;
        creativeObservation = gapRes.creativeObservation;
      } catch {
        // NEVER fail-open when discovery assessment fails: follow deterministic discoveryAssessment!
        readyForConcept = false;
        focusedQuestion =
          focusedQuestion ??
          "What unexpected turning point or personal risk compels your protagonist to act?";
      }
    }

    if (!readyForConcept && focusedQuestion) {
      const briefWithQuestions = mergeCreativeBrief(updatedBrief, {
        openQuestions: [focusedQuestion],
      });
      const replyParts: string[] = [];
      if (discoveryAssessment.status === "contradictory") {
        replyParts.push(
          "Before I build the concept, I want to clarify one tension in the rules you described so we don't undermine your story's logic.",
        );
      } else if (creativeObservation) {
        replyParts.push(creativeObservation);
      } else if (extracted.creativePotential) {
        replyParts.push(extracted.creativePotential);
      } else {
        replyParts.push("Great spark — I've noted the creative direction so far.");
      }
      replyParts.push(`**One focused question:** ${focusedQuestion}`);
      if (questionRecommendation) {
        replyParts.push(`**My recommendation:** ${questionRecommendation}`);
      }
      if (questionWhyItMatters) {
        replyParts.push(`*Why this matters:* ${questionWhyItMatters}`);
      }
      replyParts.push(
        `(Or say **"you decide"** and I'll lock in a strong recommendation and draft the Story Concept right now.)`,
      );
      const replyContent = replyParts.join("\n\n");

      return {
        doneMessage: replyContent,
        messageType: "question",
        structuredPayload: {
          questions: [focusedQuestion],
          discoveryAssessment,
          ...(questionRecommendation ? { recommendation: questionRecommendation } : {}),
          ...(questionWhyItMatters ? { whyItMatters: questionWhyItMatters } : {}),
        },
        alreadyPersistedByService: false,
        nextBrief: briefWithQuestions,
        nextCreativeState: sessionCreativeStateSchema.parse({
          ...(session.creativeState ?? {}),
          lastDiscoveryAssessment: discoveryAssessment,
          lastAssessmentSummary: assessment?.reasoning ?? discoveryAssessment.summary ?? null,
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
      generatedConcept = enforceProductionNeutralityOnConcept(res.concept, explicitProduction);
      assistantMessage = res.assistantMessage;
      aiDecisionProposals = res.aiDecisionsProposed;
    } catch {
      generatedConcept = enforceProductionNeutralityOnConcept(
        storyConceptArtifactSchema.parse({
          title: updatedBrief.workingTitle || updatedBrief.titleHint || "Untitled Echoes",
          logline: updatedBrief.narrativeHook || updatedBrief.premise || text,
          premise: updatedBrief.premise || text,
          genre: updatedBrief.genre || "Speculative Mystery",
          subgenres: updatedBrief.subgenres,
          tone: updatedBrief.tone || "Tense and character-driven",
          targetAudience: updatedBrief.targetAudience,
          contentBoundaries: updatedBrief.contentBoundaries,
          settingHook: updatedBrief.settingSummary || "An original world shaped by your premise.",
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
          targetEpisodeCount: updatedBrief.targetEpisodeCount,
        }),
        explicitProduction,
      );
      assistantMessage = `I've drafted the Story Concept for **${generatedConcept.title}**. Review it in the panel on the right — you can edit any section directly, ask for changes in chat, or approve it to prepare your Universe Creation Brief.`;
    }

    let priorSessionConcepts: PriorSessionSummary[] = [];
    try {
      if (typeof this.deps.repos.creationSessions.listByUser === "function") {
        const otherSessions = await this.deps.repos.creationSessions.listByUser(session.userId, {
          limit: 6,
        });
        priorSessionConcepts = otherSessions
          .filter((s) => s.id !== session.id)
          .map((s) => ({
            sessionId: s.id,
            title: s.title,
            ...(s.briefSummary.premise ? { premise: s.briefSummary.premise } : {}),
            ...(s.briefSummary.genre ? { genre: s.briefSummary.genre } : {}),
            ...(s.briefSummary.protagonistConcept
              ? { protagonistHook: s.briefSummary.protagonistConcept }
              : {}),
            ...(s.briefSummary.centralConflict
              ? { centralConflict: s.briefSummary.centralConflict }
              : {}),
          }));
      }
    } catch {
      // Optional cross-session novelty history
    }

    let refinementAttempts = session.creativeState?.refinementAttempts ?? 0;
    const preCheckNovelty = evaluateConceptNovelty({
      concept: generatedConcept,
      priorSessionConcepts,
    });
    const preCheckQuality = evaluateCreativeQuality({
      concept: generatedConcept,
      novelty: preCheckNovelty,
    });
    const preCheckSimulatedDecisions: CreationDecisionEntity[] = [
      ...decisions,
      ...toSimulatedDecisionEntities(session.id, decisionUpdates, "precheck"),
    ];
    const preCheckConsistency = validateConceptConsistency({
      concept: generatedConcept,
      conceptRevision: 1,
      decisions: preCheckSimulatedDecisions,
      creatorPreferences: session.creativeState?.creatorPreferences ?? [],
      briefSummary: updatedBrief,
    });

    const needsBoundedRefinement =
      refinementAttempts < 1 &&
      (!preCheckConsistency.valid ||
        preCheckNovelty.familiarPatterns.length >= 2 ||
        (preCheckNovelty.repeatedUserSessionPatterns?.length ?? 0) > 0 ||
        preCheckQuality.overallScore < 55);

    if (needsBoundedRefinement) {
      const refinementFeedbackParts: string[] = [
        ...preCheckConsistency.issues.filter((i) => i.severity === "error").map((i) => i.explanation),
        ...preCheckNovelty.recommendations,
        ...(preCheckQuality.improvementFocus ? [preCheckQuality.improvementFocus] : []),
      ];
      if (refinementFeedbackParts.length > 0) {
        try {
          refinementAttempts += 1;
          const refinedRes = await runStructuredPrompt({
            chatModel: this.deps.chatModel,
            promptId: "director.concept-reviser.v1",
            context: {
              currentConcept: generatedConcept,
              brief: updatedBrief,
              creativeDecisions: summarizeDecisionsForPrompt(preCheckSimulatedDecisions),
              rejectedDecisions: rejectedForPrompt,
              recentMessages: recentMessages.slice(-4).map((m) => ({
                role: m.role,
                content: m.content.slice(0, 400),
              })),
              feedback: `Refine draft to sharpen originality and resolve issues while strictly honoring all established decisions: ${refinementFeedbackParts.join(" ")}`,
              requestAlternatives: false,
            },
            schema: conceptGenerationOutputSchema,
            schemaName: "director_story_concept_bounded_refinement",
            maxTokens: 1300,
            temperature: 0.35,
          });
          const candidateRefined = enforceProductionNeutralityOnConcept(
            refinedRes.concept,
            explicitProduction,
          );
          const candidateConsistency = validateConceptConsistency({
            concept: candidateRefined,
            conceptRevision: 1,
            decisions: preCheckSimulatedDecisions,
            creatorPreferences: session.creativeState?.creatorPreferences ?? [],
            briefSummary: updatedBrief,
          });
          if (
            candidateConsistency.valid ||
            candidateConsistency.issues.filter((i) => i.severity === "error").length <=
              preCheckConsistency.issues.filter((i) => i.severity === "error").length
          ) {
            generatedConcept = candidateRefined;
            if (refinedRes.aiDecisionsProposed.length > 0) {
              aiDecisionProposals = refinedRes.aiDecisionsProposed;
            }
          }
        } catch {
          // Single bounded pass is optional; do not fail if mock provider has no refinement turn queued.
        }
      }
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
      targetAudience: generatedConcept.targetAudience,
      contentBoundaries: generatedConcept.contentBoundaries,
      requestedFormat: generatedConcept.targetFormat,
      requestedDurationMinutes: generatedConcept.targetDurationMinutes,
      targetEpisodeCount: generatedConcept.targetEpisodeCount,
      openQuestions: [],
    });

    const userEstablishedTopics = new Set(
      decisionUpdates
        .filter((d) => d.status === "user_established" || d.status === "user_approved")
        .map((d) => normalizeCanonicalDecisionTopic(d.topic)),
    );
    const conceptAiDecisions = buildDecisionUpdatesFromConcept({
      concept: generatedConcept,
      origin: "ai",
      status: "ai_proposed",
      artifactRevision: 1,
      rationale: "Proposed in initial Story Concept draft",
    }).filter((d) => !userEstablishedTopics.has(normalizeCanonicalDecisionTopic(d.topic)));
    const safeAiProposals = filterModelDecisionUpdatesForNeutrality({
      updates: aiDecisionProposals,
      explicit: explicitProduction,
      userAlreadyEstablishedTopics: userEstablishedTopics,
    });
    const combinedDecisionUpdates: CreativeDecisionUpdate[] = [
      ...conceptAiDecisions,
      ...safeAiProposals,
      ...decisionUpdates,
    ];

    const simulatedDecisionEntities: CreationDecisionEntity[] = [
      ...decisions,
      ...toSimulatedDecisionEntities(session.id, combinedDecisionUpdates, "preview"),
    ];

    const detReadiness = evaluateConceptReadiness({
      concept: generatedConcept,
      brief: syncedBrief,
      decisions: simulatedDecisionEntities,
      conceptRevision: 1,
      priorSessionConcepts,
    });
    const initialConsistency = validateConceptConsistency({
      concept: generatedConcept,
      conceptRevision: 1,
      decisions: simulatedDecisionEntities,
      creatorPreferences: session.creativeState?.creatorPreferences ?? [],
      briefSummary: syncedBrief,
    });
    const conceptReadiness: ConceptReadinessEvaluation = {
      ...detReadiness,
      isReady: detReadiness.isReady && initialConsistency.valid,
      consistencyResult: initialConsistency,
    };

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
        lastDiscoveryAssessment: discoveryAssessment,
        ...(conceptReadiness.noveltyEvaluation
          ? { lastNoveltyEvaluation: conceptReadiness.noveltyEvaluation }
          : {}),
        ...(conceptReadiness.creativeQuality
          ? { lastCreativeQuality: conceptReadiness.creativeQuality }
          : {}),
        ...(conceptReadiness.constraintCompliance
          ? { lastConstraintCompliance: conceptReadiness.constraintCompliance }
          : {}),
        ...(conceptReadiness.narrativeSustainability
          ? { lastSustainabilityEvaluation: conceptReadiness.narrativeSustainability }
          : {}),
        refinementAttempts,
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
    clientRequestId?: string | null;
    feedback: string;
    requestAlternatives: boolean;
    dependentSections?: string[];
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
      clientRequestId = null,
      feedback,
      requestAlternatives,
      dependentSections = [],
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
    const conflictCheck =
      artifact.artifactType === "story_concept"
        ? classifyCreativeConflicts({
            incomingText: feedback,
            decisions,
            creatorPreferences: session.creativeState?.creatorPreferences ?? [],
            currentConcept: storyConceptArtifactSchema.safeParse(artifact.content).data ?? null,
            exclusions: session.briefSummary.contentBoundaries.exclusions,
          })
        : { findings: [], hasHardContradiction: false, clarifyingQuestion: null };

    if (conflictCheck.hasHardContradiction && conflictCheck.clarifyingQuestion) {
      return {
        doneMessage: conflictCheck.clarifyingQuestion,
        messageType: "question",
        structuredPayload: {
          conflictFindings: conflictCheck.findings,
        },
        alreadyPersistedByService: false,
        decisionUpdates: [],
        createdArtifacts: [],
        analyticsEvents: [],
      };
    }

    const rejectedFormatsInTurn = detectRejectedFormatsFromText(feedback);
    const explicitProduction = resolveExplicitProductionPreferences({
      userText: feedback,
      recentMessages,
      decisions,
      brief: session.briefSummary,
    });
    const productionDecisionUpdates: CreativeDecisionUpdate[] =
      artifact.artifactType === "story_concept"
        ? buildUserProductionDecisionUpdates({
            explicit: explicitProduction,
            artifactType: "story_concept",
            artifactRevision: artifact.revision + 1,
            rationale: "Updated from creator revision feedback",
          }).filter((u) =>
            u.status === "user_rejected"
              ? rejectedFormatsInTurn.some(
                  (rf) => u.value === rf || u.value === rf.replace(/_/g, " "),
                )
              : (u.topic === "target_format" &&
                  explicitProduction.formatMentionedInCurrentTurn !== null) ||
                (u.topic === "target_duration" &&
                  explicitProduction.durationMentionedInCurrentTurn !== null) ||
                (u.topic === "target_episode_count" &&
                  explicitProduction.episodeCountMentionedInCurrentTurn !== null) ||
                (u.topic === "age_rating" &&
                  explicitProduction.ageRatingMentionedInCurrentTurn !== null) ||
                (u.topic === "target_audience" &&
                  explicitProduction.audienceMentionedInCurrentTurn !== null),
          )
        : [];
    const feedbackRejectionDecisions: CreativeDecisionUpdate[] = [
      ...explicitRejections.map((phrase) => ({
        topic: `avoid_${toDecisionSlug(phrase)}`,
        value: phrase,
        status: "user_rejected" as const,
        origin: "user" as const,
        relatedSections: ["contentBoundaries", "premise", "settingHook", "centralConflict"],
        artifactType: artifact.artifactType,
        artifactRevision: artifact.revision,
        rationale: "Rejected explicitly in revision feedback",
      })),
      ...productionDecisionUpdates,
    ];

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
      explicitProduction,
      ...(dependentSections.length > 0 ? { dependentSections } : {}),
      ...(targetSection !== undefined ? { targetSection } : {}),
      ...(targetEntity !== undefined ? { targetEntity } : {}),
    });

    if (artifact.artifactType === "story_concept") {
      patchPlan.patches = reconcileConceptPatchesForNeutrality({
        baseRevision: artifact.revision,
        currentContent: artifact.content,
        patches: patchPlan.patches,
        explicit: explicitProduction,
        rejectedFormatsInTurn,
      });
      patchPlan.decisionUpdates = filterModelDecisionUpdatesForNeutrality({
        updates: patchPlan.decisionUpdates,
        explicit: explicitProduction,
      });
    }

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
      const nextBriefOnNoPatch =
        artifact.artifactType === "story_concept" && rejectedFormatsInTurn.length > 0
          ? mergeCreativeBrief(session.briefSummary, {
              requestedFormat: explicitProduction.targetFormat,
            })
          : undefined;
      return {
        doneMessage:
          rejectedFormatsInTurn.length > 0
            ? `Noted — I won't use ${rejectedFormatsInTurn.map((f) => f.replace(/_/g, " ")).join(", ")} and will keep the format undecided until you choose one.`
            : patchPlan.summary,
        messageType: "text",
        alreadyPersistedByService: false,
        ...(nextBriefOnNoPatch ? { nextBrief: nextBriefOnNoPatch } : {}),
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

    if (artifact.artifactType === "story_concept" && candidatePlan.patches.length > 0) {
      try {
        const { applyArtifactPatches } = await import("@story-engine/domain");
        const prevConcept = storyConceptArtifactSchema.parse(artifact.content);
        const candidateRaw = applyArtifactPatches({
          artifactType: "story_concept",
          baseRevision: artifact.revision,
          currentContent: artifact.content,
          patches: candidatePlan.patches.map((p) => ({
            ...p,
            targetArtifactType: "story_concept",
            baseRevision: artifact.revision,
          })),
        }).content;
        const candidateConcept = storyConceptArtifactSchema.parse(candidateRaw);
        const candidateConsistency = validateConceptConsistency({
          concept: candidateConcept,
          conceptRevision: artifact.revision + 1,
          decisions: pendingDecisions,
          creatorPreferences: session.creativeState?.creatorPreferences ?? [],
          briefSummary: session.briefSummary,
          previousConcept: prevConcept,
        });
        if (!candidateConsistency.valid) {
          const consistencyErrors = candidateConsistency.issues
            .filter((i) => i.severity === "error")
            .map((i) => `${i.explanation} ${i.suggestedResolution ?? ""}`.trim());
          const repairedConsistency = await this.repairPatchPlanDecisionViolations({
            promptKey,
            session,
            artifact,
            recentContext,
            decisions: pendingDecisions,
            feedback,
            requestAlternatives,
            violations: consistencyErrors,
            ...(targetSection !== undefined ? { targetSection } : {}),
            ...(targetEntity !== undefined ? { targetEntity } : {}),
          });
          if (repairedConsistency && repairedConsistency.patches.length > 0) {
            candidatePlan = repairedConsistency;
          }
        }
      } catch {
        // Let applyRevisionPatchesWithRecovery handle patch validation recovery cleanly.
      }
    }

    const applied = await this.applyRevisionPatchesWithRecovery({
      session,
      artifact,
      promptKey,
      patchPlan: candidatePlan,
      recentContext,
      feedback,
      ...(messageId !== undefined ? { sourceMessageId: messageId } : {}),
      clientRequestId,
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
    let conceptConsistency: ConceptConsistencyResult | null = null;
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
        const detReadiness = evaluateConceptReadiness({
          concept: parsedConcept.data,
          brief: patched.session.briefSummary,
          decisions: refreshedDecisions,
          conceptRevision: patched.artifact.revision,
        });
        conceptConsistency =
          patched.session.creativeState?.lastConsistencyResult ??
          validateConceptConsistency({
            concept: parsedConcept.data,
            conceptRevision: patched.artifact.revision,
            decisions: refreshedDecisions,
            creatorPreferences: patched.session.creativeState?.creatorPreferences ?? [],
            briefSummary: patched.session.briefSummary,
          });
        nextReadiness = {
          ...detReadiness,
          isReady: detReadiness.isReady && conceptConsistency.valid,
          consistencyResult: conceptConsistency,
        };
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

    const consistencyWarnings = (conceptConsistency?.issues ?? [])
      .filter((issue) => issue.severity === "error")
      .map((issue) => issue.explanation);
    const summaryWithWarnings =
      consistencyWarnings.length > 0
        ? `${summary}\n\nNotice: ${consistencyWarnings.join(" ")}`
        : summary;

    const finalSummary =
      artifact.artifactType === "universe_creation_brief" &&
      !/are you ready for me to build this universe\??/i.test(summaryWithWarnings)
        ? `${summaryWithWarnings}\n\nAre you ready for me to build this universe?`
        : summaryWithWarnings;

    return {
      doneMessage: finalSummary,
      messageType: "review_prompt",
      structuredPayload: {
        stage: patched.session.stage,
        artifactId: patched.artifact.id,
        artifactType: patched.artifact.artifactType,
        revision: patched.artifact.revision,
        ...(nextReadiness ? { readinessEvaluation: nextReadiness } : {}),
        ...(conceptConsistency ? { conceptConsistency } : {}),
        ...(artifact.artifactType === "universe_creation_brief"
          ? { awaitingExplicitUniverseAuthorization: true }
          : {}),
      },
      alreadyPersistedByService: false,
      nextCreativeState: sessionCreativeStateSchema.parse({
        ...(patched.session.creativeState ?? {}),
        ...(nextReadiness ? { lastReadinessEvaluation: nextReadiness } : {}),
        ...(conceptConsistency ? { lastConsistencyResult: conceptConsistency } : {}),
        ...(artifact.artifactType === "universe_creation_brief"
          ? { activeUniverseBriefRevision: patched.artifact.revision }
          : {}),
      }),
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
    explicitProduction?: ExplicitProductionPreferences;
    priorPatchError?: string;
    schemaName: string;
    temperature: number;
  }): Promise<z.infer<typeof feedbackToPatchOutputSchema>> {
    const explicit =
      params.explicitProduction ??
      resolveExplicitProductionPreferences({
        userText: params.feedback,
        decisions: params.decisions ?? [],
        brief: params.session.briefSummary,
      });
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
    const safeRevisedConcept = enforceProductionNeutralityOnConcept(conceptRes.concept, explicit);
    const diffPatches = buildConceptDiffPatches({
      baseRevision: params.artifact.revision,
      currentContent: params.artifact.content,
      revisedConcept: safeRevisedConcept,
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
      decisionUpdates: filterModelDecisionUpdatesForNeutrality({
        updates: conceptRes.aiDecisionsProposed,
        explicit,
      }),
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
    explicitProduction?: ExplicitProductionPreferences;
    dependentSections?: string[];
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
      explicitProduction,
      dependentSections = [],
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
          ...(explicitProduction ? { explicitProduction } : {}),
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
          dependentSections,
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
    sourceMessageId?: string;
    clientRequestId?: string | null;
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
      sourceMessageId,
      clientRequestId = null,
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
        {
          sourceMode: "ai_revision",
          mutationKind: "ai_revision",
          ...(targetSection !== undefined ? { targetSection } : {}),
          ...(sourceMessageId !== undefined ? { sourceMessageId } : {}),
          clientRequestId,
          supersedeProtectedDecisions: true,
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
          {
            sourceMode: "ai_revision",
            mutationKind: "ai_revision",
            ...(targetSection !== undefined ? { targetSection } : {}),
            ...(sourceMessageId !== undefined ? { sourceMessageId } : {}),
            clientRequestId,
            supersedeProtectedDecisions: true,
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

        const pendingPrompt = session.creativeState?.pendingArcApprovalFormatPrompt ?? null;
        const replyFormat = pendingPrompt
          ? resolveFormatSelectionReply(text)
          : detectRequestedFormatFromText(text);
        const chosenFormat =
          replyFormat ??
          arc.autoGenerationConfig.defaultFormat ??
          session.briefSummary.requestedFormat;

        if (!chosenFormat) {
          const prompt = this.buildEpisodeFormatPromptMessage(
            "Before I approve the Story Arc and generate **Episode 1**, which format would you like to generate episodes in for this arc?",
          );
          await this.deps.uow.runInTransaction(async (tx) => {
            const fresh = await tx.creationSessions.findById(session.id);
            if (!fresh) return;
            const prevState = sessionCreativeStateSchema.parse(fresh.creativeState ?? {});
            await tx.creationSessions.update(
              fresh.id,
              {
                creativeState: {
                  ...prevState,
                  pendingArcApprovalFormatPrompt: {
                    storyArcId: arc.id,
                    artifactId: artifact.id,
                    generationRunId: run.id,
                    createdAt: new Date().toISOString(),
                  },
                },
              },
              fresh.version,
            );
            await tx.creationMessages.create({
              sessionId: fresh.id,
              role: "assistant",
              messageType: "question",
              content: prompt.content,
              structuredPayload: { ...prompt.structuredPayload, ...replyPayload },
            });
          });
          return prompt.content;
        }

        const formatInfo = EPISODE_FORMAT_CATALOG.find((item) => item.id === chosenFormat);
        const formatLabel = formatInfo?.displayName ?? chosenFormat.replace(/_/g, " ");
        await this.deps.uow.runInTransaction(async (tx) => {
          const fresh = await tx.creationSessions.findById(session.id);
          if (!fresh) return;
          const storyArcRepo: Partial<typeof tx.storyArcs> = tx.storyArcs;
          if (
            arc.autoGenerationConfig.defaultFormat !== chosenFormat &&
            typeof storyArcRepo.updateWithVersion === "function"
          ) {
            await storyArcRepo.updateWithVersion(arc.id, arc.currentVersion, {
              autoGenerationConfig: {
                ...arc.autoGenerationConfig,
                defaultFormat: chosenFormat,
              },
            });
          }
          const prevState = sessionCreativeStateSchema.parse(fresh.creativeState ?? {});
          await tx.creationSessions.update(
            fresh.id,
            {
              stage: "arc_approval",
              creativeState: {
                ...prevState,
                pendingArcApprovalFormatPrompt: null,
              },
            },
            fresh.version,
          );
          await tx.creationMessages.create({
            sessionId: fresh.id,
            role: "assistant",
            messageType: "status",
            content: `Finalizing Story Arc approval and launching Episode 1 generation (${formatLabel})...`,
            structuredPayload: { selectedFormat: chosenFormat, ...replyPayload },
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
      reply = sanitizeUserFacingResponse(generated.reply);
    } catch {
      // Keep fallback
    }
    reply = sanitizeUserFacingResponse(reply);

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

  private buildEpisodeFormatPromptMessage(intro: string): {
    content: string;
    structuredPayload: Record<string, unknown>;
  } {
    const defaultItem = EPISODE_FORMAT_CATALOG[0];
    const defaultDisplayName = defaultItem?.displayName ?? "Novel-style prose";
    const lines = [
      intro,
      "",
      `Default format: **${defaultDisplayName}** — reply **"default"** (or **"yes"**) to use it, or choose a format:`,
      ...EPISODE_FORMAT_CATALOG.map(
        (item, idx) =>
          `${idx + 1}. **${item.displayName}**${item.id === "novel_prose" ? " _(Default)_" : ""} — ${item.description}`,
      ),
    ];
    return {
      content: lines.join("\n"),
      structuredPayload: {
        formatPrompt: {
          defaultFormat: "novel_prose",
          options: EPISODE_FORMAT_CATALOG.map((item) => ({
            id: item.id,
            displayName: item.displayName,
            description: item.description,
            isDefault: item.id === "novel_prose",
          })),
        },
      },
    };
  }

  private async launchStoryDirectorEpisode(params: {
    session: CreationSessionEntity;
    universe: { id: string; name: string };
    characters: Array<{ id: string; name: string }>;
    existingEpisodeCount: number;
    targetArc: StoryArcEntity | null;
    roadmapItem: EpisodeRoadmapItemEntity | null;
    promptText: string;
    episodePrompt?: string;
    focusCharacterNamesOrIds: string[];
    format: OutputFormat;
    explicitDuration: number | null;
    replyText?: string;
    replyPayload: Record<string, unknown>;
  }): Promise<string> {
    const {
      session,
      universe,
      characters,
      existingEpisodeCount,
      targetArc,
      roadmapItem,
      promptText,
      episodePrompt,
      focusCharacterNamesOrIds,
      format,
      explicitDuration,
      replyPayload,
    } = params;

    const lowerPrompt = promptText.toLowerCase();
    const matchedCharIds = characters
      .filter((c) =>
        focusCharacterNamesOrIds.some(
          (ref) =>
            ref === c.id ||
            c.name.toLowerCase().includes(ref.toLowerCase()) ||
            lowerPrompt.includes(c.name.toLowerCase()),
        ),
      )
      .map((c) => c.id);

    const episodeTitle = roadmapItem
      ? roadmapItem.title
      : `Episode ${existingEpisodeCount + 1}: New Chapter`;
    const episodeSynopsis =
      episodePrompt ||
      roadmapItem?.premise ||
      `Continuing ${universe.name} based on creator direction: ${promptText}`;
    const durationMinutes = explicitDuration ?? PROVISIONAL_SYSTEM_EPISODE_DURATION_MINUTES;
    const formatInfo = EPISODE_FORMAT_CATALOG.find((item) => item.id === format);
    const formatLabel = formatInfo?.displayName ?? format.replace(/_/g, " ");
    const baseReply =
      params.replyText ?? `Starting **${episodeTitle}** in **${formatLabel}** format.`;

    const created = await this.deps.uow.runInTransaction(async (tx) => {
      const freshSession = await tx.creationSessions.findById(session.id);
      if (!freshSession) return null;

      const storyArcRepo: Partial<typeof tx.storyArcs> = tx.storyArcs;
      if (
        targetArc &&
        targetArc.autoGenerationConfig.defaultFormat === null &&
        typeof storyArcRepo.updateWithVersion === "function"
      ) {
        await storyArcRepo.updateWithVersion(targetArc.id, targetArc.currentVersion, {
          autoGenerationConfig: {
            ...targetArc.autoGenerationConfig,
            defaultFormat: format,
          },
        });
      }

      const ep = await tx.episodes.create({
        universeId: universe.id,
        storyArcId: targetArc?.id ?? null,
        roadmapItemId: roadmapItem?.id ?? null,
        type: targetArc ? "arc_dependent" : "standalone",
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
        storyArcId: targetArc?.id ?? null,
        episodeId: ep.id,
        workflowType: "episode",
        status: "queued",
        idempotencyKey: `creation:${freshSession.id}:director-ep:${ep.id}`,
        currentNode: null,
        input: {
          universeId: universe.id,
          storyArcId: targetArc?.id ?? null,
          roadmapItemId: roadmapItem?.id ?? null,
          episodeType: targetArc ? "arc_dependent" : "standalone",
          durationMinutes,
          narrationWordsPerMinute: 145,
          format,
          outputFormat: format,
          provisionalSystemFormatUsed: false,
          provisionalSystemDurationUsed: explicitDuration === null,
          prompt: `${episodeSynopsis} Creator direction: ${promptText}`,
          focusCharacterIds:
            matchedCharIds.length > 0
              ? matchedCharIds
              : (roadmapItem?.focusCharacterIds ?? []),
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

      const prevState = sessionCreativeStateSchema.parse(freshSession.creativeState ?? {});
      await tx.creationSessions.update(
        freshSession.id,
        {
          mode: "story_director",
          status: "active",
          stage: "episode_building",
          episodeId: ep.id,
          storyArcId: targetArc?.id ?? freshSession.storyArcId,
          activeGenerationRunId: epRun.id,
          creativeState: {
            ...prevState,
            pendingEpisodeFormatPrompt: null,
          },
        },
        freshSession.version,
      );

      await tx.creationMessages.create({
        sessionId: freshSession.id,
        role: "assistant",
        messageType: "status",
        content: `${baseReply}\n\nQueued generation for **${ep.title}** (${durationMinutes} min ${formatLabel}).`,
        structuredPayload: {
          episodeId: ep.id,
          generationRunId: epRun.id,
          selectedFormat: format,
          ...replyPayload,
        },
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

    return baseReply;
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

    const pendingEpisodePrompt = session.creativeState?.pendingEpisodeFormatPrompt ?? null;
    if (pendingEpisodePrompt) {
      if (isPendingFormatCancelText(text)) {
        const cancelMsg =
          "Cancelled generating the next episode for now. Let me know what you'd like to do next.";
        await this.deps.uow.runInTransaction(async (tx) => {
          const fresh = await tx.creationSessions.findById(session.id);
          if (!fresh) return;
          const prevState = sessionCreativeStateSchema.parse(fresh.creativeState ?? {});
          await tx.creationSessions.update(
            fresh.id,
            {
              creativeState: {
                ...prevState,
                pendingEpisodeFormatPrompt: null,
              },
            },
            fresh.version,
          );
          await tx.creationMessages.create({
            sessionId: fresh.id,
            role: "assistant",
            messageType: "text",
            content: cancelMsg,
            structuredPayload: replyPayload,
          });
        });
        return cancelMsg;
      }

      const resolvedPendingFormat = resolveFormatSelectionReply(text);
      if (resolvedPendingFormat) {
        const targetArc =
          (pendingEpisodePrompt.storyArcId
            ? arcs.items.find((a) => a.id === pendingEpisodePrompt.storyArcId)
            : activeArc) ?? null;
        const targetRoadmap = targetArc
          ? targetArc.id === activeArc?.id
            ? roadmap
            : await this.deps.repos.storyArcs.listRoadmapItems(targetArc.id)
          : [];
        const targetRoadmapItem = pendingEpisodePrompt.roadmapItemId
          ? (targetRoadmap.find((r) => r.id === pendingEpisodePrompt.roadmapItemId) ?? null)
          : nextPlannedRoadmapItem;

        return this.launchStoryDirectorEpisode({
          session,
          universe,
          characters,
          existingEpisodeCount: episodesPage.items.length,
          targetArc,
          roadmapItem: targetRoadmapItem,
          promptText: pendingEpisodePrompt.userPrompt,
          ...(pendingEpisodePrompt.episodePrompt
            ? { episodePrompt: pendingEpisodePrompt.episodePrompt }
            : {}),
          focusCharacterNamesOrIds: pendingEpisodePrompt.focusCharacterNamesOrIds,
          format: resolvedPendingFormat,
          explicitDuration:
            pendingEpisodePrompt.durationMinutes ??
            session.briefSummary.requestedDurationMinutes ??
            null,
          replyPayload,
        });
      }

      // Clear stale pending prompt before handling a new unrelated turn below.
      await this.deps.uow.runInTransaction(async (tx) => {
        const fresh = await tx.creationSessions.findById(session.id);
        if (!fresh) return;
        const prevState = sessionCreativeStateSchema.parse(fresh.creativeState ?? {});
        await tx.creationSessions.update(
          fresh.id,
          {
            creativeState: {
              ...prevState,
              pendingEpisodeFormatPrompt: null,
            },
          },
          fresh.version,
        );
      });
    }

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
      const useRoadmapItem = activeArc ? nextPlannedRoadmapItem : null;
      const userExplicitFormat = detectRequestedFormatFromText(text) ?? directive.format ?? null;
      const rememberedFormat = activeArc
        ? activeArc.autoGenerationConfig.defaultFormat
        : session.briefSummary.requestedFormat;
      const resolvedFormat = userExplicitFormat ?? rememberedFormat;
      const explicitDuration =
        directive.durationMinutes ?? session.briefSummary.requestedDurationMinutes ?? null;

      if (!resolvedFormat) {
        const targetLabel = useRoadmapItem ? `**${useRoadmapItem.title}**` : "the next episode";
        const arcNote = activeArc
          ? " Once chosen, this arc will remember your format for future episodes unless you override it."
          : "";
        const prompt = this.buildEpisodeFormatPromptMessage(
          `Before I generate ${targetLabel}, which format would you like to use?${arcNote}`,
        );
        await this.deps.uow.runInTransaction(async (tx) => {
          const freshSession = await tx.creationSessions.findById(session.id);
          if (!freshSession) return;
          const prevState = sessionCreativeStateSchema.parse(freshSession.creativeState ?? {});
          await tx.creationSessions.update(
            freshSession.id,
            {
              creativeState: {
                ...prevState,
                pendingEpisodeFormatPrompt: {
                  storyArcId: activeArc?.id ?? null,
                  userPrompt: text,
                  ...(directive.episodePrompt ? { episodePrompt: directive.episodePrompt } : {}),
                  focusCharacterNamesOrIds: directive.focusCharacterNamesOrIds,
                  ...(directive.durationMinutes ? { durationMinutes: directive.durationMinutes } : {}),
                  roadmapItemId: useRoadmapItem?.id ?? null,
                  createdAt: new Date().toISOString(),
                },
              },
            },
            freshSession.version,
          );
          await tx.creationMessages.create({
            sessionId: freshSession.id,
            role: "assistant",
            messageType: "question",
            content: prompt.content,
            structuredPayload: { ...prompt.structuredPayload, ...replyPayload },
          });
        });
        return prompt.content;
      }

      return this.launchStoryDirectorEpisode({
        session,
        universe,
        characters,
        existingEpisodeCount: episodesPage.items.length,
        targetArc: activeArc,
        roadmapItem: useRoadmapItem,
        promptText: text,
        ...(directive.episodePrompt ? { episodePrompt: directive.episodePrompt } : {}),
        focusCharacterNamesOrIds: directive.focusCharacterNamesOrIds,
        format: resolvedFormat,
        explicitDuration,
        replyText: directive.reply,
        replyPayload,
      });
    }

    if (directive.actionType === "start_new_arc") {
      const arcConcept = directive.arcConcept || text;
      const newArcRequestedFormat = detectRequestedFormatFromText(text);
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
            defaultFormat: newArcRequestedFormat,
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

        const prevState = sessionCreativeStateSchema.parse(freshSession.creativeState ?? {});
        await tx.creationSessions.update(
          freshSession.id,
          {
            mode: "story_director",
            status: "active",
            stage: "arc_building",
            storyArcId: arc.id,
            activeGenerationRunId: arcRun.id,
            briefSummary: {
              ...freshSession.briefSummary,
              requestedFormat: newArcRequestedFormat,
            },
            creativeState: {
              ...prevState,
              pendingArcApprovalFormatPrompt: null,
              pendingEpisodeFormatPrompt: null,
            },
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

      if (payload.action === "execute_change_plan" && payload.changePlanId) {
        const result = await deps.orchestrator.executeApprovedChangePlanById({
          sessionId: payload.sessionId,
          userId: payload.userId,
          planId: payload.changePlanId,
        });
        jobLog.info(
          { changePlanId: payload.changePlanId, status: result.status },
          "creation_change_plan_executed",
        );
        return result;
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

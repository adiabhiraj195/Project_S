import { z } from "zod";
import { nonEmptyStringSchema, stableIdSchema, uuidSchema } from "./common.js";
import {
  episodeStatusSchema,
  outputFormatSchema,
  renderedEpisodeSchema,
  structuredEpisodeSchema,
  ttsAudioStatusSchema,
} from "./episode.js";
import { continuityReportSchema, qualityEvaluationSchema } from "./evaluation.js";
import { proposedMemoryChangeSchema } from "./memory.js";
import {
  arcMilestoneSchema,
  arcNarrativePlanSchema,
  arcRestructureProposalSchema,
  autoGenerationConfigSchema,
  characterJourneySchema,
  episodeRoadmapItemSchema,
  narrativePhaseSchema,
  plotThreadSchema,
} from "./story-arc.js";
import {
  characterRelationshipSchema,
  characterSchema,
  contentBoundariesSchema,
  factionSchema,
  locationSchema,
  timelineEraSchema,
  worldRuleSchema,
} from "./universe.js";
import { generationRunStatusSchema, workflowTypeSchema } from "./workflow.js";

export const creationSessionModeSchema = z.enum(["onboarding", "story_director"]);
export type CreationSessionMode = z.infer<typeof creationSessionModeSchema>;

export const creationSessionStatusSchema = z.enum(["active", "paused", "completed", "archived"]);
export type CreationSessionStatus = z.infer<typeof creationSessionStatusSchema>;

export const creationStageSchema = z.enum([
  "idea_capture",
  "concept_review",
  "concept_approval",
  "universe_creation_confirmation",
  "universe_building",
  "world_foundation_review",
  "character_review",
  "universe_review",
  "universe_approval",
  "arc_building",
  "arc_review",
  "arc_approval",
  "episode_building",
  "episode_review",
  "episode_approval",
  "completed",
  "story_director",
]);
export type CreationStage = z.infer<typeof creationStageSchema>;

export const creationMessageRoleSchema = z.enum(["user", "assistant", "system"]);
export type CreationMessageRole = z.infer<typeof creationMessageRoleSchema>;

export const creationMessageTypeSchema = z.enum([
  "text",
  "status",
  "review_prompt",
  "question",
  "error",
  "summary",
]);
export type CreationMessageType = z.infer<typeof creationMessageTypeSchema>;

export const creationArtifactTypeSchema = z.enum([
  "story_concept",
  "universe_creation_brief",
  "world_foundation",
  "character_collection",
  "relationship_overview",
  "universe_summary",
  "story_arc",
  "episode_roadmap",
  "episode_draft",
]);
export type CreationArtifactType = z.infer<typeof creationArtifactTypeSchema>;

export const creationArtifactStatusSchema = z.enum([
  "draft",
  "in_review",
  "revision_requested",
  "approved",
  "superseded",
]);
export type CreationArtifactStatus = z.infer<typeof creationArtifactStatusSchema>;

export const artifactSourceSchema = z.enum(["ai", "user", "mixed"]);
export type ArtifactSource = z.infer<typeof artifactSourceSchema>;

export const userIntentSchema = z.enum([
  "provide_idea",
  "answer_question",
  "delegate_to_ai",
  "request_change",
  "give_feedback",
  "revise_concept",
  "undo",
  "approve",
  "authorize_universe_creation",
  "ask_question",
  "request_explanation",
  "ask_explanation",
  "request_alternatives",
  "explore_alternatives",
  "apply_alternative",
  "explore_concept",
  "request_critique",
  "propose_alternative",
  "hypothetical_what_if",
  "restructure_arc",
  "approve_change_plan",
  "reject_change_plan",
  "go_back",
  "pause",
  "resume",
  "direct_episode",
  "retry",
]);
export type UserIntent = z.infer<typeof userIntentSchema>;

export const creationAnalyticsEventNameSchema = z.enum([
  "studio_session_started",
  "idea_submitted",
  "concept_readiness_evaluated",
  "concept_approved",
  "universe_brief_generated",
  "universe_creation_authorized",
  "universe_workflow_started",
  "universe_approved",
  "arc_workflow_started",
  "arc_approved",
  "episode_1_workflow_started",
  "episode_1_approved",
  "revision_requested",
  "direct_edit_saved",
  "session_paused",
  "session_resumed",
  "workflow_failed",
  "conversation_summarized",
  "strategy_proposed",
  "impact_analyzed",
  "change_plan_created",
  "change_plan_approved",
  "change_plan_rejected",
  "arc_restructured",
  "story_explained",
]);
export type CreationAnalyticsEventName = z.infer<typeof creationAnalyticsEventNameSchema>;

export const creativeDecisionStatusSchema = z.enum([
  "user_established",
  "ai_proposed",
  "user_approved",
  "user_rejected",
  "needs_clarification",
  "superseded",
]);
export type CreativeDecisionStatus = z.infer<typeof creativeDecisionStatusSchema>;

export const creativeDecisionOriginSchema = z.enum(["user", "ai", "system"]);
export type CreativeDecisionOrigin = z.infer<typeof creativeDecisionOriginSchema>;

export const creativeDecisionSchema = z.object({
  id: nonEmptyStringSchema.max(120),
  decisionKey: nonEmptyStringSchema.max(180),
  topic: nonEmptyStringSchema.max(120),
  value: nonEmptyStringSchema.max(2000),
  status: creativeDecisionStatusSchema,
  origin: creativeDecisionOriginSchema,
  rationale: z.string().trim().max(1000).optional(),
  relatedSections: z.array(nonEmptyStringSchema.max(120)).default([]),
  revision: z.number().int().positive().default(1),
  artifactType: creationArtifactTypeSchema.optional(),
  artifactRevision: z.number().int().positive().optional(),
  sourceMessageId: nonEmptyStringSchema.max(120).optional(),
  confidence: z.number().min(0).max(1).optional(),
  relatedDecisionIds: z.array(nonEmptyStringSchema.max(120)).optional(),
  supersededByDecisionId: nonEmptyStringSchema.max(120).optional(),
  decidedAt: z.string(),
  updatedAt: z.string(),
});
export type CreativeDecision = z.infer<typeof creativeDecisionSchema>;

export const creativeDecisionUpdateSchema = z.object({
  decisionKey: nonEmptyStringSchema.max(180).optional(),
  topic: nonEmptyStringSchema.max(120),
  value: nonEmptyStringSchema.max(2000),
  status: creativeDecisionStatusSchema,
  origin: creativeDecisionOriginSchema,
  rationale: z.string().trim().max(1000).optional(),
  relatedSections: z.array(nonEmptyStringSchema.max(120)).default([]),
  artifactType: creationArtifactTypeSchema.optional(),
  artifactRevision: z.number().int().positive().optional(),
  allowOverrideRejected: z.boolean().optional(),
  sourceMessageId: nonEmptyStringSchema.max(120).optional(),
  confidence: z.number().min(0).max(1).optional(),
  relatedDecisionIds: z.array(nonEmptyStringSchema.max(120)).optional(),
  supersededByDecisionId: nonEmptyStringSchema.max(120).optional(),
});
export type CreativeDecisionUpdate = z.infer<typeof creativeDecisionUpdateSchema>;

export const directorActionSchema = z.enum([
  "ask_question",
  "develop_concept",
  "revise_concept",
  "undo_last_change",
  "apply_selected_alternative",
  "present_concept_review",
  "prepare_universe_brief",
  "revise_universe_brief",
  "request_universe_confirmation",
  "start_universe_generation",
  "handle_question",
  "explore_alternatives",
  "revise_active_artifact",
  "approve_stage_artifact",
  "go_back",
  "pause",
  "retry",
  "direct_story",
  "critique_concept",
  "propose_alternatives",
  "explore_hypothetical",
  "explain_story",
  "analyze_change_impact",
  "propose_change_plan",
  "restructure_arc",
]);
export type DirectorAction = z.infer<typeof directorActionSchema>;

export const conceptReadinessIssueSchema = z.object({
  topic: nonEmptyStringSchema.max(120),
  reason: nonEmptyStringSchema.max(600),
  questionOrRecommendation: z.string().trim().max(600).optional(),
});
export type ConceptReadinessIssue = z.infer<typeof conceptReadinessIssueSchema>;

export const conceptConsistencySeveritySchema = z.enum(["error", "warning"]);
export type ConceptConsistencySeverity = z.infer<typeof conceptConsistencySeveritySchema>;

export const conceptConsistencyIssueSchema = z.object({
  code: nonEmptyStringSchema.max(100),
  severity: conceptConsistencySeveritySchema,
  fields: z.array(nonEmptyStringSchema.max(80)).min(1),
  explanation: nonEmptyStringSchema.max(1000),
  suggestedResolution: z.string().trim().max(1000).optional(),
});
export type ConceptConsistencyIssue = z.infer<typeof conceptConsistencyIssueSchema>;

export const conceptConsistencyResultSchema = z.object({
  valid: z.boolean(),
  conceptRevision: z.number().int().positive().optional(),
  issues: z.array(conceptConsistencyIssueSchema).default([]),
  checkedAt: z.string().optional(),
});
export type ConceptConsistencyResult = z.infer<typeof conceptConsistencyResultSchema>;

export const discoveryStatusSchema = z.enum([
  "sufficient",
  "underspecified",
  "contradictory",
  "uncertain",
]);
export type DiscoveryStatus = z.infer<typeof discoveryStatusSchema>;

export const discoveryModeSchema = z.enum([
  "guided_discovery",
  "open_exploration",
  "concept_development",
]);
export type DiscoveryMode = z.infer<typeof discoveryModeSchema>;

export const discoverySignalsSchema = z.object({
  hasGenre: z.boolean().default(false),
  hasTone: z.boolean().default(false),
  hasSetting: z.boolean().default(false),
  hasCharacter: z.boolean().default(false),
  hasNarrativeHook: z.boolean().default(false),
  hasCentralTension: z.boolean().default(false),
  hasDramaticQuestion: z.boolean().default(false),
  hasStoryEngine: z.boolean().default(false),
});
export type DiscoverySignals = z.infer<typeof discoverySignalsSchema>;

export const discoveryAssessmentSchema = z.object({
  status: discoveryStatusSchema,
  mode: discoveryModeSchema.optional(),
  confidence: z.number().min(0).max(1),
  signals: discoverySignalsSchema,
  missingCriticalSignals: z.array(nonEmptyStringSchema.max(80)).default([]),
  recommendedQuestion: z.string().trim().max(800).nullable().optional(),
  summary: z.string().trim().max(600).optional(),
});
export type DiscoveryAssessment = z.infer<typeof discoveryAssessmentSchema>;

export const creativeConflictKindSchema = z.enum([
  "hard_contradiction",
  "soft_tension",
  "preference_change",
  "explicit_override",
]);
export type CreativeConflictKind = z.infer<typeof creativeConflictKindSchema>;

export const creativeConflictFindingSchema = z.object({
  kind: creativeConflictKindSchema,
  topic: nonEmptyStringSchema.max(120),
  existingValue: z.string().trim().max(1000),
  incomingValue: z.string().trim().max(1000),
  explanation: nonEmptyStringSchema.max(1000),
  clarifyingQuestion: z.string().trim().max(800).optional(),
});
export type CreativeConflictFinding = z.infer<typeof creativeConflictFindingSchema>;

export const conceptNoveltyEvaluationSchema = z.object({
  distinctivenessScore: z.number().min(0).max(100),
  familiarPatterns: z.array(nonEmptyStringSchema.max(500)).default([]),
  distinctiveElements: z.array(nonEmptyStringSchema.max(500)).default([]),
  opportunities: z.array(nonEmptyStringSchema.max(500)).default([]),
  recommendations: z.array(nonEmptyStringSchema.max(600)).default([]),
  repeatedUserSessionPatterns: z.array(nonEmptyStringSchema.max(500)).optional(),
  evaluatedAt: z.string().optional(),
});
export type ConceptNoveltyEvaluation = z.infer<typeof conceptNoveltyEvaluationSchema>;

export const creativeQualityEvaluationSchema = z.object({
  hookStrength: z.number().min(0).max(100),
  protagonistAgency: z.number().min(0).max(100),
  conflictSpecificity: z.number().min(0).max(100),
  thematicCoherence: z.number().min(0).max(100),
  overallScore: z.number().min(0).max(100),
  strengths: z.array(nonEmptyStringSchema.max(500)).default([]),
  weaknesses: z.array(nonEmptyStringSchema.max(500)).default([]),
  improvementFocus: z.string().trim().max(600).nullable().optional(),
});
export type CreativeQualityEvaluation = z.infer<typeof creativeQualityEvaluationSchema>;

export const constraintComplianceEvaluationSchema = z.object({
  compliant: z.boolean(),
  violations: z.array(nonEmptyStringSchema.max(600)).default([]),
  honoredConstraints: z.array(nonEmptyStringSchema.max(400)).default([]),
});
export type ConstraintComplianceEvaluation = z.infer<typeof constraintComplianceEvaluationSchema>;

export const narrativeSustainabilityEvaluationSchema = z.object({
  fit: z.enum(["continuing_series", "limited_series", "standalone", "undetermined"]),
  rationale: nonEmptyStringSchema.max(1000),
  storyEngineStrength: z.enum(["strong", "moderate", "thin"]),
  seriesExpansionPaths: z.array(nonEmptyStringSchema.max(500)).default([]),
  standaloneClosureNotes: z.string().trim().max(600).optional(),
});
export type NarrativeSustainabilityEvaluation = z.infer<typeof narrativeSustainabilityEvaluationSchema>;

export const conceptReadinessEvaluationSchema = z.object({
  isReady: z.boolean(),
  readinessScore: z.number().min(0).max(100).optional(),
  blockingIssues: z.array(conceptReadinessIssueSchema).default([]),
  warnings: z.array(nonEmptyStringSchema.max(600)).default([]),
  strengths: z.array(nonEmptyStringSchema.max(600)).default([]),
  recommendedNextAction: directorActionSchema.default("present_concept_review"),
  evaluatedAt: z.string().optional(),
  conceptRevision: z.number().int().positive().optional(),
  consistencyResult: conceptConsistencyResultSchema.optional(),
  creativeQuality: creativeQualityEvaluationSchema.optional(),
  constraintCompliance: constraintComplianceEvaluationSchema.optional(),
  noveltyEvaluation: conceptNoveltyEvaluationSchema.optional(),
  narrativeSustainability: narrativeSustainabilityEvaluationSchema.optional(),
});
export type ConceptReadinessEvaluation = z.infer<typeof conceptReadinessEvaluationSchema>;

export const creativeStateAssessmentSchema = z.object({
  userGoal: z.string().trim().max(500),
  feedbackTargetTopic: z.string().trim().max(120).optional(),
  dependentSections: z.array(nonEmptyStringSchema.max(120)).default([]),
  clarificationRequired: z.boolean().default(false),
  stageAdvancementAllowed: z.boolean().default(false),
  missingInformation: z.array(nonEmptyStringSchema.max(300)).default([]),
  rejectedDirectionsDetected: z
    .array(
      z.object({
        topic: nonEmptyStringSchema.max(120),
        rejectedValue: nonEmptyStringSchema.max(500),
        rationale: z.string().trim().max(500).optional(),
      }),
    )
    .default([]),
  establishedDecisionsDetected: z
    .array(
      z.object({
        topic: nonEmptyStringSchema.max(120),
        value: nonEmptyStringSchema.max(1000),
        relatedSections: z.array(nonEmptyStringSchema.max(120)).default([]),
        rationale: z.string().trim().max(500).optional(),
      }),
    )
    .default([]),
  recommendedAction: directorActionSchema,
  reasoning: z.string().trim().max(1000),
});
export type CreativeStateAssessment = z.infer<typeof creativeStateAssessmentSchema>;

export const conversationSummarySchema = z.object({
  summaryText: z.string().trim().max(4000),
  keyTopicsDiscussed: z.array(nonEmptyStringSchema.max(180)).default([]),
  unresolvedQuestions: z.array(nonEmptyStringSchema.max(500)).default([]),
  activeExplorationTopic: z.string().trim().max(300).nullable().default(null),
  summarizedUpToMessageId: z.string().trim().max(120).nullable().default(null),
  summarizedMessageCount: z.number().int().nonnegative().default(0),
  updatedAt: z.string(),
});
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;

export const creatorPreferenceCategorySchema = z.enum([
  "tone",
  "pacing",
  "genre",
  "character",
  "theme",
  "structure",
  "format",
  "content_boundary",
  "collaboration_style",
]);
export type CreatorPreferenceCategory = z.infer<typeof creatorPreferenceCategorySchema>;

export const creatorPreferenceSchema = z.object({
  preferenceKey: nonEmptyStringSchema.max(120),
  category: creatorPreferenceCategorySchema,
  preference: nonEmptyStringSchema.max(500),
  evidence: z.string().trim().max(500).optional(),
  confidence: z.number().min(0).max(1).default(0.8),
  updatedAt: z.string(),
});
export type CreatorPreference = z.infer<typeof creatorPreferenceSchema>;

export const creativeAlternativeSchema = z.object({
  id: nonEmptyStringSchema.max(80),
  title: nonEmptyStringSchema.max(200),
  description: nonEmptyStringSchema.max(1500),
  narrativeEffect: nonEmptyStringSchema.max(1000),
  tradeoffs: z.array(nonEmptyStringSchema.max(500)).default([]),
  premise: z.string().trim().max(1500).optional(),
  narrativeDifference: z.string().trim().max(1000).optional(),
  protagonistMotivation: z.string().trim().max(600).optional(),
  centralDramaticQuestion: z.string().trim().max(600).optional(),
  coreConflict: z.string().trim().max(800).optional(),
  strengths: z.array(nonEmptyStringSchema.max(500)).optional(),
  storyPossibilities: z.array(nonEmptyStringSchema.max(500)).optional(),
});
export type CreativeAlternative = z.infer<typeof creativeAlternativeSchema>;

export const alternativeSetStatusSchema = z.enum([
  "presented",
  "selected",
  "dismissed",
  "expired",
]);
export type AlternativeSetStatus = z.infer<typeof alternativeSetStatusSchema>;

export const alternativeSetSchema = z.object({
  id: nonEmptyStringSchema.max(120),
  sessionId: uuidSchema,
  baseArtifactId: uuidSchema,
  baseRevision: z.number().int().positive(),
  targetSection: z.string().trim().max(120).nullable().optional(),
  focusArea: z.string().trim().max(200).optional(),
  status: alternativeSetStatusSchema.default("presented"),
  selectedAlternativeId: nonEmptyStringSchema.max(80).nullable().optional(),
  appliedRevision: z.number().int().positive().nullable().optional(),
  sourceMessageId: uuidSchema.nullable().optional(),
  alternatives: z.array(creativeAlternativeSchema).default([]),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
});
export type AlternativeSet = z.infer<typeof alternativeSetSchema>;

export const artifactMutationKindSchema = z.enum([
  "initial_generation",
  "direct_user",
  "ai_revision",
  "apply_alternative",
  "change_plan",
  "arc_restructure",
  "undo",
]);
export type ArtifactMutationKind = z.infer<typeof artifactMutationKindSchema>;

export const artifactMutationRecordSchema = z.object({
  artifactId: uuidSchema,
  artifactType: creationArtifactTypeSchema,
  revision: z.number().int().positive(),
  previousArtifactId: uuidSchema.nullable().default(null),
  previousRevision: z.number().int().positive().nullable().default(null),
  mutationKind: artifactMutationKindSchema,
  reversible: z.boolean().default(true),
  targetSection: z.string().trim().max(120).nullable().optional(),
  undoneByRevision: z.number().int().positive().nullable().optional(),
  restoresRevision: z.number().int().positive().nullable().optional(),
  previousBriefSummary: z.record(z.unknown()).nullable().optional(),
  changeSummary: z.string().trim().max(500).nullable().optional(),
  sourceMessageId: uuidSchema.nullable().optional(),
  clientRequestId: z.string().trim().max(128).nullable().optional(),
  createdAt: z.string(),
});
export type ArtifactMutationRecord = z.infer<typeof artifactMutationRecordSchema>;

export const creativeCritiqueNoteSchema = z.object({
  dimension: z.string().trim().max(120),
  strengthOrGap: z.enum(["strength", "weakness", "opportunity", "cliche_risk"]),
  observation: nonEmptyStringSchema.max(1000),
  recommendation: z.string().trim().max(1000).optional(),
  reasoning: z.string().trim().max(1000).optional(),
  tradeoffs: z.array(nonEmptyStringSchema.max(500)).default([]),
});
export type CreativeCritiqueNote = z.infer<typeof creativeCritiqueNoteSchema>;

export const creativeStrategySchema = z.object({
  focusArea: nonEmptyStringSchema.max(200),
  critiqueNotes: z.array(creativeCritiqueNoteSchema).default([]),
  primaryRecommendation: z.string().trim().max(1500).nullable().default(null),
  recommendationReasoning: z.string().trim().max(1500).nullable().default(null),
  tradeoffs: z.array(nonEmptyStringSchema.max(500)).default([]),
  purposefulQuestion: z.string().trim().max(800).nullable().default(null),
  alternatives: z.array(creativeAlternativeSchema).default([]),
  shouldAdvanceToArtifacts: z.boolean().default(false),
});
export type CreativeStrategy = z.infer<typeof creativeStrategySchema>;

export const storyDependencyTypeSchema = z.enum([
  "defines",
  "constrains",
  "references",
  "motivates",
  "setups",
  "pays_off",
  "contradicts",
  "depends_on",
]);
export type StoryDependencyType = z.infer<typeof storyDependencyTypeSchema>;

export const storyDependencyProvenanceSchema = z.enum([
  "deterministic",
  "workflow",
  "proposed",
]);
export type StoryDependencyProvenance = z.infer<typeof storyDependencyProvenanceSchema>;

export const storyDependencyStatusSchema = z.enum(["active", "stale", "superseded"]);
export type StoryDependencyStatus = z.infer<typeof storyDependencyStatusSchema>;

export const storyDependencySchema = z.object({
  id: nonEmptyStringSchema.max(120),
  sessionId: uuidSchema,
  sourceType: nonEmptyStringSchema.max(80),
  sourceId: nonEmptyStringSchema.max(180),
  sourceField: z.string().trim().max(180).default(""),
  targetType: nonEmptyStringSchema.max(80),
  targetId: nonEmptyStringSchema.max(180),
  targetField: z.string().trim().max(180).default(""),
  dependencyType: storyDependencyTypeSchema,
  description: nonEmptyStringSchema.max(1000),
  provenance: storyDependencyProvenanceSchema.default("deterministic"),
  confidence: z.number().min(0).max(1).default(1),
  status: storyDependencyStatusSchema.default("active"),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type StoryDependency = z.infer<typeof storyDependencySchema>;

export const impactClassificationSchema = z.enum([
  "must_revise",
  "should_review",
  "may_revise",
  "unaffected",
  "conflicting",
]);
export type ImpactClassification = z.infer<typeof impactClassificationSchema>;

export const changePlanScopeSchema = z.enum([
  "minor_surgical",
  "moderate_revision",
  "major_structural",
]);
export type ChangePlanScope = z.infer<typeof changePlanScopeSchema>;

export const impactedArtifactItemSchema = z.object({
  targetArtifactType: creationArtifactTypeSchema,
  targetEntityId: z.string().trim().max(180).optional(),
  targetPath: z.string().trim().max(240).optional(),
  targetTitle: nonEmptyStringSchema.max(240),
  classification: impactClassificationSchema,
  reason: nonEmptyStringSchema.max(1000),
  suggestedAction: z.string().trim().max(1000).optional(),
  preservesApprovedCanon: z.boolean().default(true),
});
export type ImpactedArtifactItem = z.infer<typeof impactedArtifactItemSchema>;

export const changeImpactReportSchema = z.object({
  requestedChangeSummary: nonEmptyStringSchema.max(1500),
  scope: changePlanScopeSchema,
  impacts: z.array(impactedArtifactItemSchema).default([]),
  canonConflicts: z.array(nonEmptyStringSchema.max(600)).default([]),
  rejectedDirectionConflicts: z.array(nonEmptyStringSchema.max(600)).default([]),
  approvedEpisodeWarnings: z.array(nonEmptyStringSchema.max(600)).default([]),
  requiresConfirmation: z.boolean().default(false),
});
export type ChangeImpactReport = z.infer<typeof changeImpactReportSchema>;

export const storyExplanationTopicSchema = z.enum([
  "concept",
  "premise_hook",
  "universe_rules",
  "characters_relationships",
  "motivations_conflicts",
  "central_mystery",
  "story_arc",
  "protagonist_transformation",
  "antagonist",
  "episode_purpose",
  "event_progression",
  "ending_implications",
  "creative_decisions",
  "change_impact",
  "general",
]);
export type StoryExplanationTopic = z.infer<typeof storyExplanationTopicSchema>;

export const storyExplanationSchema = z.object({
  topic: storyExplanationTopicSchema,
  headline: nonEmptyStringSchema.max(240),
  explanation: nonEmptyStringSchema.max(6000),
  establishedFacts: z.array(nonEmptyStringSchema.max(600)).default([]),
  proposedOrUnconfirmedIdeas: z.array(nonEmptyStringSchema.max(600)).default([]),
  interpretiveNotes: z.array(nonEmptyStringSchema.max(600)).default([]),
  groundedArtifactReferences: z.array(nonEmptyStringSchema.max(240)).default([]),
});
export type StoryExplanation = z.infer<typeof storyExplanationSchema>;

export const pendingArcApprovalFormatPromptSchema = z.object({
  storyArcId: nonEmptyStringSchema.max(120),
  artifactId: nonEmptyStringSchema.max(120),
  generationRunId: nonEmptyStringSchema.max(120),
  createdAt: z.string(),
});
export type PendingArcApprovalFormatPrompt = z.infer<
  typeof pendingArcApprovalFormatPromptSchema
>;

export const pendingEpisodeFormatPromptSchema = z.object({
  storyArcId: nonEmptyStringSchema.max(120).nullable().default(null),
  userPrompt: nonEmptyStringSchema.max(4000),
  episodePrompt: z.string().trim().max(4000).optional(),
  focusCharacterNamesOrIds: z.array(nonEmptyStringSchema.max(120)).default([]),
  durationMinutes: z.number().int().min(1).max(180).optional(),
  roadmapItemId: nonEmptyStringSchema.max(120).nullable().default(null),
  createdAt: z.string(),
});
export type PendingEpisodeFormatPrompt = z.infer<typeof pendingEpisodeFormatPromptSchema>;

export const sessionCreativeStateSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  lastReadinessEvaluation: conceptReadinessEvaluationSchema.nullable().default(null),
  lastAssessmentSummary: z.string().trim().max(1000).nullable().default(null),
  approvedConceptRevision: z.number().int().positive().nullable().default(null),
  activeUniverseBriefRevision: z.number().int().positive().nullable().default(null),
  conversationSummary: conversationSummarySchema.nullable().optional(),
  creatorPreferences: z.array(creatorPreferenceSchema).optional(),
  lastStrategy: creativeStrategySchema.nullable().optional(),
  activeChangePlanId: z.string().trim().max(120).nullable().optional(),
  lastExplanationTopic: storyExplanationTopicSchema.nullable().optional(),
  pendingArcApprovalFormatPrompt: pendingArcApprovalFormatPromptSchema.nullable().optional(),
  pendingEpisodeFormatPrompt: pendingEpisodeFormatPromptSchema.nullable().optional(),
  alternativeSets: z.array(alternativeSetSchema).optional(),
  activeAlternativeSetId: z.string().trim().max(120).nullable().optional(),
  mutationHistory: z.array(artifactMutationRecordSchema).optional(),
  lastConsistencyResult: conceptConsistencyResultSchema.nullable().optional(),
  lastDiscoveryAssessment: discoveryAssessmentSchema.nullable().optional(),
  lastNoveltyEvaluation: conceptNoveltyEvaluationSchema.nullable().optional(),
  lastCreativeQuality: creativeQualityEvaluationSchema.nullable().optional(),
  lastConstraintCompliance: constraintComplianceEvaluationSchema.nullable().optional(),
  lastSustainabilityEvaluation: narrativeSustainabilityEvaluationSchema.nullable().optional(),
  refinementAttempts: z.number().int().nonnegative().optional(),
});
export type SessionCreativeState = z.infer<typeof sessionCreativeStateSchema>;

export const creativeBriefAcceptedDecisionSchema = z.object({
  field: nonEmptyStringSchema.max(120),
  value: nonEmptyStringSchema.max(2000),
  source: z.enum(["user", "ai_delegated", "ai_accepted"]),
  decidedAt: z.string(),
});
export type CreativeBriefAcceptedDecision = z.infer<typeof creativeBriefAcceptedDecisionSchema>;

export const creativeBriefSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  workingTitle: z.string().trim().max(160).optional(),
  titleHint: z.string().trim().max(160).optional(),
  premise: z.string().trim().max(5000).default(""),
  genre: z.string().trim().max(100).default(""),
  subgenres: z.array(nonEmptyStringSchema.max(80)).max(10).default([]),
  tone: z.string().trim().max(300).default(""),
  narrativeHook: z.string().trim().max(2000).default(""),
  targetAudience: z.string().trim().max(200).nullable().default(null),
  contentBoundaries: contentBoundariesSchema.default({
    ageRating: null,
    exclusions: [],
  }),
  settingSummary: z.string().trim().max(2000).default(""),
  protagonistConcept: z.string().trim().max(2000).default(""),
  antagonistConcept: z.string().trim().max(2000).default(""),
  centralConflict: z.string().trim().max(2000).default(""),
  centralMystery: z.string().trim().max(2000).default(""),
  stakes: z.string().trim().max(2000).default(""),
  themes: z.array(nonEmptyStringSchema.max(160)).max(12).default([]),
  requestedFormat: outputFormatSchema.nullable().default(null),
  requestedDurationMinutes: z.number().int().min(1).max(180).nullable().default(null),
  targetEpisodeCount: z.number().int().min(2).max(30).nullable().default(null),
  userConstraints: z.array(nonEmptyStringSchema.max(500)).default([]),
  aiProposals: z.array(nonEmptyStringSchema.max(500)).default([]),
  acceptedDecisions: z.array(creativeBriefAcceptedDecisionSchema).default([]),
  delegatedDimensions: z.array(nonEmptyStringSchema.max(120)).default([]),
  openQuestions: z.array(nonEmptyStringSchema.max(400)).max(10).default([]),
});
export type CreativeBrief = z.infer<typeof creativeBriefSchema>;

export const storyConceptArtifactSchema = z.object({
  title: nonEmptyStringSchema.max(160),
  logline: nonEmptyStringSchema.max(600),
  premise: nonEmptyStringSchema.max(5000),
  genre: nonEmptyStringSchema.max(100),
  subgenres: z.array(nonEmptyStringSchema.max(80)).default([]),
  tone: nonEmptyStringSchema.max(300),
  targetAudience: z.string().trim().max(200).nullable().default(null),
  contentBoundaries: contentBoundariesSchema.default({ ageRating: null, exclusions: [] }),
  settingHook: nonEmptyStringSchema.max(2000),
  protagonistHook: nonEmptyStringSchema.max(2000),
  centralConflict: nonEmptyStringSchema.max(2000),
  centralMystery: z.string().trim().max(2000).optional(),
  stakes: z.string().trim().max(2000).optional(),
  narrativePotential: z.string().trim().max(2000).optional(),
  episode1Hook: nonEmptyStringSchema.max(1500),
  themes: z.array(nonEmptyStringSchema.max(160)).default([]),
  targetFormat: outputFormatSchema.nullable().default(null),
  targetDurationMinutes: z.number().int().min(1).max(180).nullable().default(null),
  targetEpisodeCount: z.number().int().min(2).max(30).nullable().default(null),
  notes: z.string().trim().max(2000).optional(),
});
export type StoryConceptArtifact = z.infer<typeof storyConceptArtifactSchema>;

export const universeCreationBriefCharacterPlanSchema = z.object({
  nameOrRole: nonEmptyStringSchema.max(300),
  role: nonEmptyStringSchema.max(300),
  notes: z.string().trim().max(2000).optional(),
});
export type UniverseCreationBriefCharacterPlan = z.infer<
  typeof universeCreationBriefCharacterPlanSchema
>;

export const universeCreationBriefArtifactSchema = z.object({
  sourceConceptArtifactId: uuidSchema,
  sourceConceptRevision: z.number().int().positive(),
  workingUniverseTitle: nonEmptyStringSchema.max(160),
  universeType: nonEmptyStringSchema.max(240),
  genre: nonEmptyStringSchema.max(100),
  tone: nonEmptyStringSchema.max(300),
  settingDirection: nonEmptyStringSchema.max(2500),
  worldCharacteristics: z.array(nonEmptyStringSchema.max(1000)).default([]),
  importantWorldRulesOrAssumptions: z.array(nonEmptyStringSchema.max(1000)).default([]),
  plannedCharacters: z.array(universeCreationBriefCharacterPlanSchema).default([]),
  relationshipsAndConflicts: z.array(nonEmptyStringSchema.max(1500)).default([]),
  narrativeFoundation: nonEmptyStringSchema.max(5000),
  creativeDirection: nonEmptyStringSchema.max(3000),
  willEstablish: z.array(nonEmptyStringSchema.max(500)).min(1),
  nextStepsSummary: nonEmptyStringSchema.max(1200),
  confirmationPrompt: z
    .string()
    .trim()
    .max(500)
    .default("Are you ready for me to build this universe?"),
});
export type UniverseCreationBriefArtifact = z.infer<typeof universeCreationBriefArtifactSchema>;

export const universeCreationAuthorizationSchema = z.object({
  id: uuidSchema,
  sessionId: uuidSchema,
  userId: uuidSchema,
  conceptArtifactId: uuidSchema,
  conceptRevision: z.number().int().positive(),
  briefArtifactId: uuidSchema,
  briefRevision: z.number().int().positive(),
  authorizationMethod: z.enum(["button", "natural_language"]),
  authorizationText: z.string().trim().max(1000).nullable().optional(),
  idempotencyKey: nonEmptyStringSchema.max(256),
  universeId: uuidSchema.nullable().optional(),
  generationRunId: uuidSchema.nullable().optional(),
  jobId: z.string().trim().max(256).nullable().optional(),
  authorizedAt: z.string(),
});
export type UniverseCreationAuthorization = z.infer<typeof universeCreationAuthorizationSchema>;

export const authorizeUniverseCreationRequestSchema = z.object({
  expectedConceptRevision: z.number().int().positive(),
  expectedBriefRevision: z.number().int().positive(),
  confirmBuild: z.literal(true),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
  comment: z.string().trim().max(1000).optional(),
});
export type AuthorizeUniverseCreationRequest = z.infer<
  typeof authorizeUniverseCreationRequestSchema
>;

export const worldFoundationArtifactSchema = z.object({
  name: nonEmptyStringSchema.max(160),
  description: nonEmptyStringSchema.max(2000),
  premise: nonEmptyStringSchema.max(5000),
  genre: nonEmptyStringSchema.max(100),
  subgenres: z.array(nonEmptyStringSchema.max(80)).default([]),
  tone: nonEmptyStringSchema.max(300),
  emotionalPalette: z.array(nonEmptyStringSchema.max(100)).default([]),
  targetAudience: z.string().trim().max(200).nullable().default(null),
  contentBoundaries: contentBoundariesSchema.default({ ageRating: null, exclusions: [] }),
  worldOverview: nonEmptyStringSchema.max(8000),
  geographySummary: nonEmptyStringSchema.max(4000),
  historyAndTimeline: z.object({
    summary: nonEmptyStringSchema.max(4000),
    eras: z.array(timelineEraSchema).default([]),
  }),
  societyAndCulture: nonEmptyStringSchema.max(5000),
  factions: z.array(factionSchema).default([]),
  powerOrTechSystems: z.object({
    name: z.string().trim().max(160).optional(),
    overview: z.string().trim().max(4000),
    limitations: z.array(nonEmptyStringSchema.max(500)).default([]),
    costs: z.array(nonEmptyStringSchema.max(500)).default([]),
  }),
  centralConflicts: z.array(nonEmptyStringSchema.max(1000)).min(1),
  centralMysteries: z.array(nonEmptyStringSchema.max(1000)).default([]),
  worldRules: z.array(worldRuleSchema).min(1),
  locations: z.array(locationSchema).min(1),
});
export type WorldFoundationArtifact = z.infer<typeof worldFoundationArtifactSchema>;

export const characterCollectionArtifactSchema = z.object({
  characters: z.array(characterSchema).min(1),
  notes: z.string().trim().max(2000).optional(),
});
export type CharacterCollectionArtifact = z.infer<typeof characterCollectionArtifactSchema>;

export const relationshipOverviewArtifactSchema = z.object({
  relationships: z.array(characterRelationshipSchema).default([]),
  summary: z.string().trim().max(2000).optional(),
});
export type RelationshipOverviewArtifact = z.infer<typeof relationshipOverviewArtifactSchema>;

export const universeSummaryArtifactSchema = z.object({
  name: nonEmptyStringSchema.max(160),
  description: nonEmptyStringSchema.max(2000),
  premise: nonEmptyStringSchema.max(5000),
  genre: nonEmptyStringSchema.max(100),
  tone: nonEmptyStringSchema.max(300),
  worldOverview: nonEmptyStringSchema.max(8000),
  ruleCount: z.number().int().nonnegative(),
  locationCount: z.number().int().nonnegative(),
  characterCount: z.number().int().nonnegative(),
  relationshipCount: z.number().int().nonnegative(),
  centralConflicts: z.array(nonEmptyStringSchema.max(1000)).default([]),
  highlights: z.array(nonEmptyStringSchema.max(500)).default([]),
  readinessSummary: z.string().trim().max(2000).optional(),
});
export type UniverseSummaryArtifact = z.infer<typeof universeSummaryArtifactSchema>;

export const storyArcArtifactSchema = z.object({
  storyArcId: uuidSchema.optional(),
  name: nonEmptyStringSchema.max(200),
  synopsis: nonEmptyStringSchema.max(4000),
  centralConflict: nonEmptyStringSchema.max(2000),
  theme: nonEmptyStringSchema.max(500),
  tone: nonEmptyStringSchema.max(300),
  stakes: nonEmptyStringSchema.max(2000),
  mainDramaticQuestion: nonEmptyStringSchema.max(1000),
  primaryAntagonists: z.array(nonEmptyStringSchema.max(400)).default([]),
  secondaryAntagonists: z.array(nonEmptyStringSchema.max(400)).default([]),
  beginningState: nonEmptyStringSchema.max(2000),
  middleState: nonEmptyStringSchema.max(2000),
  endState: nonEmptyStringSchema.max(2000),
  phases: z.array(narrativePhaseSchema).min(1),
  characterJourneys: z.array(characterJourneySchema).default([]),
  milestones: z.array(arcMilestoneSchema).min(1),
  majorRevelations: z.array(nonEmptyStringSchema.max(1000)).default([]),
  unresolvedPlotThreads: z.array(plotThreadSchema).default([]),
  autoGenerationConfig: autoGenerationConfigSchema.optional(),
  narrativeStructure: arcNarrativePlanSchema.optional(),
});
export type StoryArcArtifact = z.infer<typeof storyArcArtifactSchema>;

export const episodeRoadmapArtifactSchema = z.object({
  storyArcId: uuidSchema.optional(),
  arcName: nonEmptyStringSchema.max(200),
  items: z.array(episodeRoadmapItemSchema).min(1),
});
export type EpisodeRoadmapArtifact = z.infer<typeof episodeRoadmapArtifactSchema>;

export const episodeDraftArtifactSchema = z.object({
  episodeId: uuidSchema,
  draftVersion: z.number().int().positive(),
  title: nonEmptyStringSchema.max(200),
  synopsis: z.string().trim().max(3000).default(""),
  format: outputFormatSchema,
  durationMinutes: z.number().int().min(1).max(60),
  status: episodeStatusSchema,
  structuredContent: structuredEpisodeSchema.nullable().optional(),
  renderedContent: z.string().nullable().optional(),
  renderedEpisode: renderedEpisodeSchema.nullable().optional(),
  qualityEvaluation: qualityEvaluationSchema.nullable().optional(),
  continuityReport: continuityReportSchema.nullable().optional(),
  proposedMemoryChanges: z.array(proposedMemoryChangeSchema).default([]),
  ttsAudio: ttsAudioStatusSchema.optional(),
});
export type EpisodeDraftArtifact = z.infer<typeof episodeDraftArtifactSchema>;

export const artifactPatchOperationSchema = z.enum([
  "replace_field",
  "append_item",
  "update_item",
  "remove_item",
  "merge_object",
]);
export type ArtifactPatchOperation = z.infer<typeof artifactPatchOperationSchema>;

export const artifactPatchSchema = z.object({
  targetArtifactType: creationArtifactTypeSchema,
  baseRevision: z.number().int().positive(),
  operation: artifactPatchOperationSchema,
  path: nonEmptyStringSchema
    .max(200)
    .describe(
      "Dot-separated field path relative to artifactContent without a leading slash (e.g., 'premise', 'tone', 'contentBoundaries.ageRating', 'characters', 'worldRules.0.description').",
    ),
  value: z
    .unknown()
    .describe(
      "New value for replace_field/append_item, partial object for merge_object, { index | id, fields } for update_item, or item id/index for remove_item.",
    ),
  reason: nonEmptyStringSchema.max(1000),
  affectedFields: z.array(nonEmptyStringSchema.max(200)).default([]),
});
export type ArtifactPatch = z.infer<typeof artifactPatchSchema>;

export const proposedChangeOperationSchema = z.object({
  stepIndex: z.number().int().nonnegative(),
  operationType: z.enum([
    "patch_artifact",
    "regenerate_artifact",
    "restructure_arc",
    "flag_episode_review",
    "create_decision_update",
  ]),
  targetArtifactType: creationArtifactTypeSchema,
  targetEntityId: z.string().trim().max(180).optional(),
  description: nonEmptyStringSchema.max(1000),
  patches: z.array(artifactPatchSchema).default([]),
  arcRestructure: arcRestructureProposalSchema.optional(),
  executionOrder: z.number().int().positive(),
  executed: z.boolean().default(false),
});
export type ProposedChangeOperation = z.infer<typeof proposedChangeOperationSchema>;

export const storyChangePlanStatusSchema = z.enum([
  "proposed",
  "approved",
  "executing",
  "executed",
  "partially_executed",
  "rejected",
  "superseded",
  "failed",
]);
export type StoryChangePlanStatus = z.infer<typeof storyChangePlanStatusSchema>;

export const storyChangePlanSchema = z.object({
  id: nonEmptyStringSchema.max(120),
  sessionId: uuidSchema,
  title: nonEmptyStringSchema.max(240),
  summary: nonEmptyStringSchema.max(2000),
  creativeRationale: nonEmptyStringSchema.max(2000),
  tradeoffs: z.array(nonEmptyStringSchema.max(500)).default([]),
  scope: changePlanScopeSchema,
  status: storyChangePlanStatusSchema,
  impactReport: changeImpactReportSchema,
  operations: z.array(proposedChangeOperationSchema).min(1),
  sourceMessageId: z.string().trim().max(120).optional(),
  approvedMessageId: z.string().trim().max(120).optional(),
  executionSummary: z.string().trim().max(2000).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type StoryChangePlan = z.infer<typeof storyChangePlanSchema>;

export const decideChangePlanRequestSchema = z.object({
  feedback: z.string().trim().max(2000).optional(),
  clientMessageId: z.string().trim().min(1).max(128).optional(),
});
export type DecideChangePlanRequest = z.infer<typeof decideChangePlanRequestSchema>;

export const createCreationSessionRequestSchema = z.object({
  title: z.string().trim().max(200).optional(),
  initialIdea: z.string().trim().max(8000).optional(),
  mode: creationSessionModeSchema.optional(),
  universeId: uuidSchema.optional(),
  storyArcId: uuidSchema.optional(),
  clientMessageId: z.string().trim().min(1).max(128).optional(),
});
export type CreateCreationSessionRequest = z.infer<typeof createCreationSessionRequestSchema>;

export const sendCreationMessageRequestSchema = z.object({
  content: nonEmptyStringSchema.max(8000),
  clientMessageId: z.string().trim().min(1).max(128).optional(),
  selectedAlternative: z
    .object({
      alternativeSetId: nonEmptyStringSchema.max(120),
      alternativeId: nonEmptyStringSchema.max(80),
      expectedRevision: z.number().int().positive().optional(),
    })
    .optional(),
});
export type SendCreationMessageRequest = z.infer<typeof sendCreationMessageRequestSchema>;

export const selectAlternativeRequestSchema = z.object({
  alternativeSetId: nonEmptyStringSchema.max(120),
  alternativeId: nonEmptyStringSchema.max(80),
  expectedRevision: z.number().int().positive().optional(),
  clientMessageId: z.string().trim().min(1).max(128).optional(),
});
export type SelectAlternativeRequest = z.infer<typeof selectAlternativeRequestSchema>;

export const undoCreationMutationRequestSchema = z.object({
  expectedRevision: z.number().int().positive().optional(),
  confirmApprovedOverride: z.boolean().optional(),
  clientMessageId: z.string().trim().min(1).max(128).optional(),
});
export type UndoCreationMutationRequest = z.infer<typeof undoCreationMutationRequestSchema>;

export const patchCreationArtifactRequestSchema = z
  .object({
    expectedRevision: z.number().int().positive(),
    content: z.record(z.unknown()).optional(),
    patches: z.array(artifactPatchSchema).min(1).optional(),
    changeSummary: z.string().trim().max(500).optional(),
  })
  .refine((value) => Boolean(value.content || value.patches), {
    message: "Either content or patches must be provided",
    path: ["content"],
  });
export type PatchCreationArtifactRequest = z.infer<typeof patchCreationArtifactRequestSchema>;

export const approveCreationArtifactRequestSchema = z.object({
  expectedRevision: z.number().int().positive(),
  decision: z.literal("approve").default("approve"),
  approvedProposalIds: z.array(uuidSchema).default([]),
  rejectedProposalIds: z.array(uuidSchema).default([]),
  intentionalWarningNotes: z.record(nonEmptyStringSchema.max(1000)).default({}),
  comment: z.string().trim().max(2000).optional(),
  episodeFormat: outputFormatSchema.optional(),
  episodeDurationMinutes: z.number().int().min(1).max(60).optional(),
});
export type ApproveCreationArtifactRequest = z.infer<typeof approveCreationArtifactRequestSchema>;

export const reviseCreationArtifactRequestSchema = z.object({
  expectedRevision: z.number().int().positive().optional(),
  feedback: nonEmptyStringSchema.max(4000),
  targetSection: z.string().trim().max(200).optional(),
  targetItemId: stableIdSchema.optional(),
  requestAlternatives: z.boolean().default(false),
  goBackToStage: creationStageSchema.optional(),
  clientMessageId: z.string().trim().min(1).max(128).optional(),
});
export type ReviseCreationArtifactRequest = z.infer<typeof reviseCreationArtifactRequestSchema>;

export const creationSessionDtoSchema = z.object({
  id: uuidSchema,
  userId: uuidSchema,
  universeId: uuidSchema.nullable(),
  storyArcId: uuidSchema.nullable(),
  episodeId: uuidSchema.nullable(),
  mode: creationSessionModeSchema,
  status: creationSessionStatusSchema,
  stage: creationStageSchema,
  title: nonEmptyStringSchema.max(200),
  briefSummary: creativeBriefSchema,
  creativeState: sessionCreativeStateSchema.optional(),
  activeArtifactId: uuidSchema.nullable(),
  activeGenerationRunId: uuidSchema.nullable(),
  version: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CreationSessionDto = z.infer<typeof creationSessionDtoSchema>;

export const creationMessageDtoSchema = z.object({
  id: uuidSchema,
  sessionId: uuidSchema,
  role: creationMessageRoleSchema,
  messageType: creationMessageTypeSchema,
  content: z.string(),
  structuredPayload: z.record(z.unknown()).nullable(),
  clientMessageId: z.string().nullable(),
  createdAt: z.string(),
});
export type CreationMessageDto = z.infer<typeof creationMessageDtoSchema>;

export const creationArtifactDtoSchema = z.object({
  id: uuidSchema,
  sessionId: uuidSchema,
  artifactType: creationArtifactTypeSchema,
  status: creationArtifactStatusSchema,
  revision: z.number().int().positive(),
  source: artifactSourceSchema,
  title: z.string(),
  content: z.record(z.unknown()),
  changeSummary: z.string().nullable(),
  linkedEntityType: z.string().nullable(),
  linkedEntityId: uuidSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CreationArtifactDto = z.infer<typeof creationArtifactDtoSchema>;

export const creationProgressEventSchema = z.object({
  sessionId: uuidSchema,
  stage: creationStageSchema,
  status: creationSessionStatusSchema,
  activeArtifactId: uuidSchema.nullable(),
  activeArtifactType: creationArtifactTypeSchema.nullable(),
  activeArtifactRevision: z.number().int().positive().nullable(),
  activeGenerationRunId: uuidSchema.nullable(),
  workflowType: workflowTypeSchema.nullable(),
  runStatus: generationRunStatusSchema.nullable(),
  currentNode: z.string().nullable(),
  progressPercent: z.number().int().min(0).max(100),
  message: z.string(),
  latestMessageId: uuidSchema.nullable().optional(),
  updatedAt: z.string(),
});
export type CreationProgressEvent = z.infer<typeof creationProgressEventSchema>;

export const creationAnalyticsSummarySchema = z.object({
  sessionId: uuidSchema,
  countsByEvent: z.record(z.number().int().nonnegative()),
  revisionCount: z.number().int().nonnegative(),
  directEditCount: z.number().int().nonnegative(),
  workflowFailureCount: z.number().int().nonnegative(),
  pauseCount: z.number().int().nonnegative(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
});
export type CreationAnalyticsSummary = z.infer<typeof creationAnalyticsSummarySchema>;

export const creationSessionDetailSchema = z.object({
  session: creationSessionDtoSchema,
  activeArtifact: creationArtifactDtoSchema.nullable(),
  artifacts: z.array(creationArtifactDtoSchema),
  recentMessages: z.array(creationMessageDtoSchema),
  creativeDecisions: z.array(creativeDecisionSchema).default([]),
  readinessEvaluation: conceptReadinessEvaluationSchema.nullable().default(null),
  universeAuthorization: universeCreationAuthorizationSchema.nullable().default(null),
  progress: creationProgressEventSchema,
  analytics: creationAnalyticsSummarySchema,
  storyDependencies: z.array(storyDependencySchema).optional(),
  pendingChangePlan: storyChangePlanSchema.nullable().optional(),
  changePlans: z.array(storyChangePlanSchema).optional(),
  conversationSummary: conversationSummarySchema.nullable().optional(),
  creatorPreferences: z.array(creatorPreferenceSchema).optional(),
  activeAlternativeSet: alternativeSetSchema.nullable().optional(),
  alternativeSets: z.array(alternativeSetSchema).optional(),
  conceptConsistency: conceptConsistencyResultSchema.nullable().optional(),
  discoveryAssessment: discoveryAssessmentSchema.nullable().optional(),
  noveltyEvaluation: conceptNoveltyEvaluationSchema.nullable().optional(),
});
export type CreationSessionDetail = z.infer<typeof creationSessionDetailSchema>;

export const sendCreationMessageResponseSchema = z.object({
  session: creationSessionDtoSchema,
  userMessage: creationMessageDtoSchema,
  jobEnqueued: z.boolean(),
  deduplicated: z.boolean(),
  assistantMessage: creationMessageDtoSchema.nullable(),
  activeArtifact: creationArtifactDtoSchema.nullable(),
  busyNotice: z.string().nullable(),
});
export type SendCreationMessageResponse = z.infer<typeof sendCreationMessageResponseSchema>;

export const creationOrchestrationJobPayloadSchema = z.object({
  sessionId: uuidSchema,
  userId: uuidSchema,
  messageId: uuidSchema.nullable().default(null),
  changePlanId: uuidSchema.nullable().optional(),
  action: z
    .enum(["process_turn", "sync_workflow", "execute_change_plan"])
    .default("process_turn"),
  generationRunId: uuidSchema.nullable().default(null),
  idempotencyKey: nonEmptyStringSchema.max(256),
});
export type CreationOrchestrationJobPayload = z.infer<typeof creationOrchestrationJobPayloadSchema>;

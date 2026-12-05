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
  "approve",
  "authorize_universe_creation",
  "ask_question",
  "request_explanation",
  "request_alternatives",
  "explore_alternatives",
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
]);
export type CreationAnalyticsEventName = z.infer<typeof creationAnalyticsEventNameSchema>;

export const creativeDecisionStatusSchema = z.enum([
  "user_established",
  "ai_proposed",
  "user_approved",
  "user_rejected",
  "needs_clarification",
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
});
export type CreativeDecisionUpdate = z.infer<typeof creativeDecisionUpdateSchema>;

export const directorActionSchema = z.enum([
  "ask_question",
  "develop_concept",
  "revise_concept",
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
]);
export type DirectorAction = z.infer<typeof directorActionSchema>;

export const conceptReadinessIssueSchema = z.object({
  topic: nonEmptyStringSchema.max(120),
  reason: nonEmptyStringSchema.max(600),
  questionOrRecommendation: z.string().trim().max(600).optional(),
});
export type ConceptReadinessIssue = z.infer<typeof conceptReadinessIssueSchema>;

export const conceptReadinessEvaluationSchema = z.object({
  isReady: z.boolean(),
  readinessScore: z.number().min(0).max(100).optional(),
  blockingIssues: z.array(conceptReadinessIssueSchema).default([]),
  warnings: z.array(nonEmptyStringSchema.max(600)).default([]),
  strengths: z.array(nonEmptyStringSchema.max(600)).default([]),
  recommendedNextAction: directorActionSchema.default("present_concept_review"),
  evaluatedAt: z.string().optional(),
  conceptRevision: z.number().int().positive().optional(),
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

export const sessionCreativeStateSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  lastReadinessEvaluation: conceptReadinessEvaluationSchema.nullable().default(null),
  lastAssessmentSummary: z.string().trim().max(1000).nullable().default(null),
  approvedConceptRevision: z.number().int().positive().nullable().default(null),
  activeUniverseBriefRevision: z.number().int().positive().nullable().default(null),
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
  targetAudience: z.string().trim().max(200).default("General / Young Adult & Adult"),
  contentBoundaries: contentBoundariesSchema.default({
    ageRating: "PG-13",
    exclusions: [],
  }),
  settingSummary: z.string().trim().max(2000).default(""),
  protagonistConcept: z.string().trim().max(2000).default(""),
  antagonistConcept: z.string().trim().max(2000).default(""),
  centralConflict: z.string().trim().max(2000).default(""),
  centralMystery: z.string().trim().max(2000).default(""),
  stakes: z.string().trim().max(2000).default(""),
  themes: z.array(nonEmptyStringSchema.max(160)).max(12).default([]),
  requestedFormat: outputFormatSchema.default("audio_drama"),
  requestedDurationMinutes: z.number().int().min(1).max(60).default(7),
  targetEpisodeCount: z.number().int().min(2).max(24).default(5),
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
  targetAudience: nonEmptyStringSchema.max(200),
  contentBoundaries: contentBoundariesSchema.default({ ageRating: "PG-13", exclusions: [] }),
  settingHook: nonEmptyStringSchema.max(2000),
  protagonistHook: nonEmptyStringSchema.max(2000),
  centralConflict: nonEmptyStringSchema.max(2000),
  centralMystery: z.string().trim().max(2000).optional(),
  stakes: z.string().trim().max(2000).optional(),
  narrativePotential: z.string().trim().max(2000).optional(),
  episode1Hook: nonEmptyStringSchema.max(1500),
  themes: z.array(nonEmptyStringSchema.max(160)).default([]),
  targetFormat: outputFormatSchema.default("audio_drama"),
  targetDurationMinutes: z.number().int().min(1).max(60).default(7),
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
  targetAudience: nonEmptyStringSchema.max(200),
  contentBoundaries: contentBoundariesSchema.default({ ageRating: "PG-13", exclusions: [] }),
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
});
export type SendCreationMessageRequest = z.infer<typeof sendCreationMessageRequestSchema>;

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
  action: z.enum(["process_turn", "sync_workflow"]).default("process_turn"),
  generationRunId: uuidSchema.nullable().default(null),
  idempotencyKey: nonEmptyStringSchema.max(256),
});
export type CreationOrchestrationJobPayload = z.infer<typeof creationOrchestrationJobPayloadSchema>;

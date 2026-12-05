import { z } from "zod";
import {
  nonEmptyStringSchema,
  reviewDecisionSchema,
  stableIdSchema,
  uuidSchema,
} from "./common.js";
import {
  episodeGenerationRequestBaseSchema,
  formatValidationReportSchema,
  narrativeConfigSchema,
  outputFormatSchema,
  renderedEpisodeSchema,
  structuredEpisodeSchema,
} from "./episode.js";
import { continuityReportSchema, qualityEvaluationSchema } from "./evaluation.js";
import { proposedMemoryChangeSchema, retrievedMemoryItemSchema } from "./memory.js";
import { arcCreationInputSchema, storyArcPlanSchema } from "./story-arc.js";
import { universeBibleSchema, universeCreationInputSchema } from "./universe.js";

export const workflowTypeSchema = z.enum([
  "universe",
  "arc",
  "episode",
  "episode_format_conversion",
]);
export type WorkflowType = z.infer<typeof workflowTypeSchema>;

export const generationRunStatusSchema = z.enum([
  "queued",
  "running",
  "awaiting_review",
  "revising",
  "approved",
  "rejected",
  "failed",
  "cancelled",
]);
export type GenerationRunStatus = z.infer<typeof generationRunStatusSchema>;

export const queueNameSchema = z.enum([
  "universe-generation",
  "arc-generation",
  "episode-generation",
  "memory-indexing",
  "tts-generation",
  "outbox-processing",
  "creation-orchestration",
]);
export type QueueName = z.infer<typeof queueNameSchema>;

export const generationJobPayloadSchema = z.object({
  runId: uuidSchema,
  userId: uuidSchema,
  workflowType: workflowTypeSchema,
  jobType: z.enum(["episode_generation", "episode_format_conversion"]).optional(),
  idempotencyKey: nonEmptyStringSchema.max(256),
  episodeId: uuidSchema.optional(),
  sourceVersionId: uuidSchema.optional(),
  targetVersionId: uuidSchema.optional(),
  sourceFormat: outputFormatSchema.optional(),
  targetFormat: outputFormatSchema.optional(),
  outputFormat: outputFormatSchema.optional(),
  narrativeConfig: narrativeConfigSchema.optional(),
});
export type GenerationJobPayload = z.infer<typeof generationJobPayloadSchema>;

export const memoryIndexingJobPayloadSchema = z.object({
  outboxEventId: uuidSchema,
  universeId: uuidSchema,
  sourceType: nonEmptyStringSchema.max(100),
  sourceId: uuidSchema,
  sourceVersion: z.number().int().positive(),
});
export type MemoryIndexingJobPayload = z.infer<typeof memoryIndexingJobPayloadSchema>;

export const outboxJobPayloadSchema = z.object({
  triggeredAt: z.string(),
  batchSize: z.number().int().positive().max(100).default(25),
});
export type OutboxJobPayload = z.infer<typeof outboxJobPayloadSchema>;

export const autoEpisodeCheckJobPayloadSchema = z.object({
  outboxEventId: uuidSchema,
  universeId: uuidSchema,
  storyArcId: uuidSchema,
  publishedEpisodeId: uuidSchema,
});
export type AutoEpisodeCheckJobPayload = z.infer<typeof autoEpisodeCheckJobPayloadSchema>;

export const workflowErrorSchema = z.object({
  nodeName: nonEmptyStringSchema.max(120),
  code: nonEmptyStringSchema.max(120),
  message: nonEmptyStringSchema.max(2000),
  retryable: z.boolean().default(false),
  occurredAt: z.string(),
});
export type WorkflowError = z.infer<typeof workflowErrorSchema>;

export const narrativeStateAnalysisSchema = z.object({
  currentPositionSummary: nonEmptyStringSchema.max(3000),
  openPlotThreads: z.array(nonEmptyStringSchema.max(500)).default([]),
  characterKnowledgeConstraints: z.array(nonEmptyStringSchema.max(500)).default([]),
  requiredCanonConstraints: z.array(nonEmptyStringSchema.max(500)).default([]),
  unresolvedMysteries: z.array(nonEmptyStringSchema.max(500)).default([]),
});
export type NarrativeStateAnalysis = z.infer<typeof narrativeStateAnalysisSchema>;

export const episodePlanSchema = z.object({
  episodeTitle: nonEmptyStringSchema.max(200),
  synopsis: nonEmptyStringSchema.max(3000),
  objective: nonEmptyStringSchema.max(1500),
  hook: nonEmptyStringSchema.max(1000),
  emotionalProgression: z.array(nonEmptyStringSchema.max(400)).min(1),
  keyBeats: z.array(nonEmptyStringSchema.max(500)).min(1),
  endingType: nonEmptyStringSchema.max(120),
  endingSummary: nonEmptyStringSchema.max(1000),
});
export type EpisodePlan = z.infer<typeof episodePlanSchema>;

export const sceneOutlineItemSchema = z.object({
  id: stableIdSchema,
  sequence: z.number().int().positive(),
  heading: nonEmptyStringSchema.max(300),
  locationId: stableIdSchema.nullable().default(null),
  time: nonEmptyStringSchema.max(120),
  mood: nonEmptyStringSchema.max(160),
  charactersPresent: z.array(stableIdSchema).default([]),
  purpose: nonEmptyStringSchema.max(1000),
  keyActions: z.array(nonEmptyStringSchema.max(500)).min(1),
  storyEvents: z.array(nonEmptyStringSchema.max(500)).default([]),
  dialogueIntent: z.array(nonEmptyStringSchema.max(500)).default([]),
  emotionalProgression: z.string().trim().max(400).optional(),
  revelations: z.array(nonEmptyStringSchema.max(500)).default([]),
  continuityReferences: z.array(nonEmptyStringSchema.max(500)).default([]),
  transition: z.string().trim().max(300).optional(),
  narrativeOutcome: z.string().trim().max(500).optional(),
  soundDesignHints: z.array(nonEmptyStringSchema.max(300)).default([]),
  estimatedWords: z.number().int().positive(),
});
export type SceneOutlineItem = z.infer<typeof sceneOutlineItemSchema>;

export const sceneOutlineSchema = z.object({
  scenes: z.array(sceneOutlineItemSchema).min(1),
  totalEstimatedWords: z.number().int().positive(),
});
export type SceneOutline = z.infer<typeof sceneOutlineSchema>;

export const universeWorkflowStateSchema = z.object({
  runId: uuidSchema,
  userId: uuidSchema,
  universeId: uuidSchema,
  request: universeCreationInputSchema,
  draftBible: universeBibleSchema.optional(),
  validationIssues: z.array(nonEmptyStringSchema.max(1000)).default([]),
  revisionCount: z.number().int().nonnegative().default(0),
  errors: z.array(workflowErrorSchema).default([]),
  status: generationRunStatusSchema.default("running"),
});
export type UniverseWorkflowState = z.infer<typeof universeWorkflowStateSchema>;

export const arcWorkflowStateSchema = z.object({
  runId: uuidSchema,
  userId: uuidSchema,
  universeId: uuidSchema,
  storyArcId: uuidSchema,
  request: arcCreationInputSchema,
  retrievedMemories: z.array(retrievedMemoryItemSchema).default([]),
  draftPlan: storyArcPlanSchema.optional(),
  validationIssues: z.array(nonEmptyStringSchema.max(1000)).default([]),
  revisionCount: z.number().int().nonnegative().default(0),
  errors: z.array(workflowErrorSchema).default([]),
  status: generationRunStatusSchema.default("running"),
});
export type ArcWorkflowState = z.infer<typeof arcWorkflowStateSchema>;

export const episodeWorkflowStateSchema = z.object({
  runId: uuidSchema,
  userId: uuidSchema,
  episodeId: uuidSchema,
  outputFormat: outputFormatSchema.default("audio_drama"),
  narrativeConfig: narrativeConfigSchema.optional(),
  request: episodeGenerationRequestBaseSchema,
  targetWordCount: z.number().int().positive(),
  minimumWords: z.number().int().positive(),
  maximumWords: z.number().int().positive(),
  retrievedMemories: z.array(retrievedMemoryItemSchema).default([]),
  narrativeAnalysis: narrativeStateAnalysisSchema.optional(),
  episodePlan: episodePlanSchema.optional(),
  sceneOutline: sceneOutlineSchema.optional(),
  structuredEpisode: structuredEpisodeSchema.optional(),
  renderedEpisode: renderedEpisodeSchema.optional(),
  formatValidationReport: formatValidationReportSchema.optional(),
  qualityEvaluation: qualityEvaluationSchema.optional(),
  continuityReport: continuityReportSchema.optional(),
  proposedMemoryChanges: z.array(proposedMemoryChangeSchema).default([]),
  revisionCount: z.number().int().nonnegative().default(0),
  errors: z.array(workflowErrorSchema).default([]),
  status: generationRunStatusSchema.default("running"),
});
export type EpisodeWorkflowState = z.infer<typeof episodeWorkflowStateSchema>;

export const reviewActionRequestSchema = z.object({
  draftVersion: z.number().int().positive(),
  decision: reviewDecisionSchema,
  approvedProposalIds: z.array(uuidSchema).default([]),
  rejectedProposalIds: z.array(uuidSchema).default([]),
  intentionalWarningNotes: z.record(nonEmptyStringSchema.max(1000)).default({}),
  comment: z.string().trim().max(2000).optional(),
  regeneratePrompt: z.string().trim().max(3000).optional(),
  regenerateFormat: outputFormatSchema.optional(),
  regenerateOutputFormat: outputFormatSchema.optional(),
});
export type ReviewActionRequest = z.infer<typeof reviewActionRequestSchema>;

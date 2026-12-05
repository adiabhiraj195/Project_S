import { z } from "zod";
import { nonEmptyStringSchema, stableIdSchema, uuidSchema } from "./common.js";
import { formatValidationReportSchema, outputFormatSchema } from "./episode.js";

export const evaluationDimensionKeySchema = z.enum([
  "hookStrength",
  "narrativeCoherence",
  "emotionalImpact",
  "dialogueQuality",
  "characterConsistency",
  "pacing",
  "visualizability",
  "audioSuitability",
  "payoff",
  "continuity",
  "originality",
  "roadmapFulfillment",
]);
export type EvaluationDimensionKey = z.infer<typeof evaluationDimensionKeySchema>;

export const findingSeveritySchema = z.enum(["blocker", "warning", "suggestion"]);
export type FindingSeverity = z.infer<typeof findingSeveritySchema>;

export const evidenceReferenceSchema = z.object({
  sceneId: stableIdSchema,
  beatId: stableIdSchema.optional(),
  ruleId: stableIdSchema.optional(),
  memorySourceId: stableIdSchema.optional(),
  quote: z.string().trim().max(600).optional(),
});
export type EvidenceReference = z.infer<typeof evidenceReferenceSchema>;

export const evaluationFindingSchema = z.object({
  id: stableIdSchema,
  dimension: evaluationDimensionKeySchema,
  severity: findingSeveritySchema,
  message: nonEmptyStringSchema.max(1500),
  recommendedRevision: nonEmptyStringSchema.max(1500),
  evidence: z.array(evidenceReferenceSchema).min(1),
});
export type EvaluationFinding = z.infer<typeof evaluationFindingSchema>;

export const dimensionScoresSchema = z.object({
  hookStrength: z.number().min(1).max(10),
  narrativeCoherence: z.number().min(1).max(10),
  emotionalImpact: z.number().min(1).max(10),
  dialogueQuality: z.number().min(1).max(10),
  characterConsistency: z.number().min(1).max(10),
  pacing: z.number().min(1).max(10),
  visualizability: z.number().min(1).max(10),
  audioSuitability: z.number().min(1).max(10),
  payoff: z.number().min(1).max(10),
  continuity: z.number().min(1).max(10),
  originality: z.number().min(1).max(10),
  roadmapFulfillment: z.number().min(1).max(10),
});
export type DimensionScores = z.infer<typeof dimensionScoresSchema>;

export const wordCountAssessmentSchema = z.object({
  targetWordCount: z.number().int().positive(),
  minimumWords: z.number().int().positive(),
  maximumWords: z.number().int().positive(),
  actualWords: z.number().int().nonnegative(),
  withinTolerance: z.boolean(),
});
export type WordCountAssessment = z.infer<typeof wordCountAssessmentSchema>;

export const qualityEvaluationSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  overallScore: z.number().min(1).max(10),
  dimensionScores: dimensionScoresSchema,
  findings: z.array(evaluationFindingSchema).default([]),
  recommendedRevisions: z.array(nonEmptyStringSchema.max(1000)).default([]),
  passed: z.boolean(),
  passReason: nonEmptyStringSchema.max(1000),
  wordCountAssessment: wordCountAssessmentSchema,
  formatValidation: formatValidationReportSchema.optional(),
});
export type QualityEvaluation = z.infer<typeof qualityEvaluationSchema>;

export const continuityCheckTypeSchema = z.enum(["deterministic", "llm_assisted"]);
export type ContinuityCheckType = z.infer<typeof continuityCheckTypeSchema>;

export const continuityFindingSchema = z.object({
  id: stableIdSchema,
  checkType: continuityCheckTypeSchema,
  category: nonEmptyStringSchema.max(120),
  severity: findingSeveritySchema,
  message: nonEmptyStringSchema.max(1500),
  evidence: z.array(evidenceReferenceSchema).min(1),
  ruleOrSourceId: stableIdSchema.optional(),
  acknowledgedAsIntentional: z.boolean().default(false),
  intentionalNote: z.string().trim().max(1000).optional(),
});
export type ContinuityFinding = z.infer<typeof continuityFindingSchema>;

export const continuityReportSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  passed: z.boolean(),
  blockerCount: z.number().int().nonnegative(),
  warningCount: z.number().int().nonnegative(),
  suggestionCount: z.number().int().nonnegative(),
  findings: z.array(continuityFindingSchema).default([]),
});
export type ContinuityReport = z.infer<typeof continuityReportSchema>;

export const sourceStoryEventSchema = z.object({
  id: stableIdSchema,
  sequence: z.number().int().positive(),
  summary: nonEmptyStringSchema.max(1000),
  involvedCharacterIds: z.array(stableIdSchema).default([]),
  locationId: stableIdSchema.nullable().optional(),
  outcome: nonEmptyStringSchema.max(600),
  isCanonCritical: z.boolean().default(true),
});
export type SourceStoryEvent = z.infer<typeof sourceStoryEventSchema>;

export const sourceCharacterParticipationSchema = z.object({
  characterId: stableIdSchema,
  characterName: nonEmptyStringSchema.max(200),
  motivations: z.array(nonEmptyStringSchema.max(500)).default([]),
  keyActions: z.array(nonEmptyStringSchema.max(500)).default([]),
  dialogueIntents: z.array(nonEmptyStringSchema.max(500)).default([]),
});
export type SourceCharacterParticipation = z.infer<typeof sourceCharacterParticipationSchema>;

export const sourceConflictOutcomeSchema = z.object({
  conflict: nonEmptyStringSchema.max(600),
  outcome: nonEmptyStringSchema.max(600),
});

export const untranslatableElementGuidanceSchema = z.object({
  sourceElement: nonEmptyStringSchema.max(500),
  adaptationGuidance: nonEmptyStringSchema.max(600),
});

export const sourceStoryBlueprintSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  sourceVersionId: uuidSchema,
  sourceFormat: outputFormatSchema,
  episodeTitle: nonEmptyStringSchema.max(200),
  synopsis: z.string().trim().max(3000).default(""),
  objective: nonEmptyStringSchema.max(1500),
  hook: nonEmptyStringSchema.max(1000),
  storyEvents: z.array(sourceStoryEventSchema).min(1),
  characterParticipation: z.array(sourceCharacterParticipationSchema).default([]),
  revelations: z.array(nonEmptyStringSchema.max(800)).default([]),
  conflictsAndOutcomes: z.array(sourceConflictOutcomeSchema).default([]),
  episodeEnding: nonEmptyStringSchema.max(1000),
  continuityConstraints: z.array(nonEmptyStringSchema.max(800)).default([]),
  untranslatableOrFormatSpecificElements: z.array(untranslatableElementGuidanceSchema).default([]),
});
export type SourceStoryBlueprint = z.infer<typeof sourceStoryBlueprintSchema>;

export const storyPreservationFindingCategorySchema = z.enum([
  "missing_event",
  "contradictory_event",
  "invented_canon_event",
  "changed_character_motivation",
  "changed_character_identity",
  "changed_dialogue_intent",
  "missing_revelation",
  "changed_outcome",
  "inconsistent_ending",
  "missing_character_participation",
  "continuity_mismatch",
]);
export type StoryPreservationFindingCategory = z.infer<
  typeof storyPreservationFindingCategorySchema
>;

export const storyPreservationFindingSchema = z.object({
  id: stableIdSchema,
  checkType: continuityCheckTypeSchema,
  category: storyPreservationFindingCategorySchema,
  severity: findingSeveritySchema,
  message: nonEmptyStringSchema.max(1500),
  sourceReference: z.string().trim().max(500).optional(),
  targetLocationRef: z.string().trim().max(300).optional(),
  recommendedFix: z.string().trim().max(1000).optional(),
  acknowledgedAsIntentional: z.boolean().default(false),
  intentionalNote: z.string().trim().max(1000).optional(),
});
export type StoryPreservationFinding = z.infer<typeof storyPreservationFindingSchema>;

export const storyPreservationReportSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  sourceVersionId: uuidSchema,
  sourceFormat: outputFormatSchema,
  targetFormat: outputFormatSchema,
  preservationScore: z.number().min(1).max(10),
  passed: z.boolean(),
  blockerCount: z.number().int().nonnegative(),
  warningCount: z.number().int().nonnegative(),
  suggestionCount: z.number().int().nonnegative(),
  summary: nonEmptyStringSchema.max(1500),
  findings: z.array(storyPreservationFindingSchema).default([]),
});
export type StoryPreservationReport = z.infer<typeof storyPreservationReportSchema>;

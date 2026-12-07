import { z } from "zod";
import { nonEmptyStringSchema, stableIdSchema, uuidSchema } from "./common.js";

export const arcStatusSchema = z.enum([
  "draft",
  "approved",
  "active",
  "paused",
  "completed",
  "archived",
]);
export type ArcStatus = z.infer<typeof arcStatusSchema>;

export const roadmapItemStatusSchema = z.enum([
  "planned",
  "ready",
  "generating",
  "review",
  "approved",
  "published",
  "skipped",
]);
export type RoadmapItemStatus = z.infer<typeof roadmapItemStatusSchema>;

export const endingTypeSchema = z.enum([
  "closure",
  "reveal",
  "cliffhanger",
  "emotional_resolution",
  "transition",
  "open_question",
]);
export type EndingType = z.infer<typeof endingTypeSchema>;

export const plotThreadStatusSchema = z.enum([
  "active",
  "escalating",
  "resolved",
  "abandoned",
  "dormant",
]);
export type PlotThreadStatus = z.infer<typeof plotThreadStatusSchema>;

export const CANONICAL_EPISODE_FORMAT_IDS = [
  "novel_prose",
  "short_story",
  "screenplay",
  "audio_drama",
  "audiobook_narration",
  "stage_play",
  "interactive_fiction",
] as const;

export const LEGACY_EPISODE_FORMAT_IDS = ["prose", "narration_script"] as const;

export type CanonicalEpisodeFormat = (typeof CANONICAL_EPISODE_FORMAT_IDS)[number];
export type LegacyEpisodeFormat = (typeof LEGACY_EPISODE_FORMAT_IDS)[number];

export interface EpisodeFormatCatalogItem {
  id: CanonicalEpisodeFormat;
  displayName: string;
  description: string;
}

export const EPISODE_FORMAT_CATALOG: ReadonlyArray<EpisodeFormatCatalogItem> = [
  {
    id: "novel_prose",
    displayName: "Novel-style prose",
    description: "Traditional book reading experience",
  },
  {
    id: "short_story",
    displayName: "Short story",
    description: "Compact, complete literary narrative",
  },
  {
    id: "screenplay",
    displayName: "Screenplay",
    description: "Film and video production",
  },
  {
    id: "audio_drama",
    displayName: "Audio drama",
    description: "Voice actors, SFX, ambience and music",
  },
  {
    id: "audiobook_narration",
    displayName: "Audiobook narration",
    description: "Spoken version of literary prose",
  },
  {
    id: "stage_play",
    displayName: "Stage play",
    description: "Theatre and live performance",
  },
  {
    id: "interactive_fiction",
    displayName: "Interactive fiction",
    description: "Branching choices and alternative story paths",
  },
];

export const outputFormatChoiceSchema = z.enum([
  ...CANONICAL_EPISODE_FORMAT_IDS,
  ...LEGACY_EPISODE_FORMAT_IDS,
]);

export const autoGenerationConfigSchema = z.object({
  enabled: z.boolean().default(false),
  approvalPolicy: z.literal("review_required").default("review_required"),
  defaultFormat: outputFormatChoiceSchema.nullable().default(null),
  defaultDurationMinutes: z.number().int().min(1).max(180).nullable().default(null),
  maxPendingDrafts: z.number().int().min(1).max(5).default(1),
});
export type AutoGenerationConfig = z.infer<typeof autoGenerationConfigSchema>;

export const arcCreationInputSchema = z.object({
  universeId: uuidSchema,
  name: z.string().trim().min(1).max(160).optional(),
  concept: nonEmptyStringSchema.max(5000),
  theme: z.string().trim().max(300).optional(),
  tone: z.string().trim().max(300).optional(),
  targetEpisodeCount: z.number().int().min(2).max(24).optional(),
  focusCharacterIds: z.array(uuidSchema).default([]),
  constraints: z.array(nonEmptyStringSchema.max(500)).default([]),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
});
export type ArcCreationInput = z.infer<typeof arcCreationInputSchema>;

export const generateStoryArcRequestSchema = arcCreationInputSchema
  .omit({ universeId: true })
  .extend({
    universeId: uuidSchema.optional(),
  });
export type GenerateStoryArcRequest = z.infer<typeof generateStoryArcRequestSchema>;

export const reorderRoadmapRequestSchema = z.object({
  items: z
    .array(
      z.object({
        id: uuidSchema,
        sequence: z.number().int().positive(),
        dependencies: z.array(uuidSchema).optional(),
      }),
    )
    .min(1),
});
export type ReorderRoadmapRequest = z.infer<typeof reorderRoadmapRequestSchema>;

export const narrativePhaseSchema = z.object({
  id: stableIdSchema,
  name: nonEmptyStringSchema.max(160),
  sequence: z.number().int().positive(),
  description: nonEmptyStringSchema.max(2000),
  objectives: z.array(nonEmptyStringSchema.max(500)).min(1),
});
export type NarrativePhaseContract = z.infer<typeof narrativePhaseSchema>;

export const characterJourneySchema = z.object({
  characterId: stableIdSchema,
  startingState: nonEmptyStringSchema.max(1000),
  arcTrajectory: nonEmptyStringSchema.max(2000),
  keyTurningPoints: z.array(nonEmptyStringSchema.max(500)).min(1),
  intendedEndingState: nonEmptyStringSchema.max(1000),
});
export type CharacterJourney = z.infer<typeof characterJourneySchema>;

export const arcMilestoneSchema = z.object({
  id: stableIdSchema,
  title: nonEmptyStringSchema.max(200),
  description: nonEmptyStringSchema.max(2000),
  phaseId: stableIdSchema.optional(),
  sequence: z.number().int().positive(),
  requiredConditions: z.array(nonEmptyStringSchema.max(400)).default([]),
  outcomes: z.array(nonEmptyStringSchema.max(400)).default([]),
});
export type ArcMilestone = z.infer<typeof arcMilestoneSchema>;

export const plotThreadSchema = z.object({
  id: stableIdSchema,
  title: nonEmptyStringSchema.max(200),
  description: nonEmptyStringSchema.max(2000),
  status: plotThreadStatusSchema.default("active"),
  introducedByEpisodeId: uuidSchema.nullable().default(null),
  resolvedByEpisodeId: uuidSchema.nullable().default(null),
  metadata: z.record(z.unknown()).default({}),
});
export type PlotThreadContract = z.infer<typeof plotThreadSchema>;

export const arcSubplotSchema = z.object({
  id: stableIdSchema,
  title: nonEmptyStringSchema.max(200),
  description: nonEmptyStringSchema.max(1500),
  involvedCharacterIds: z.array(stableIdSchema).default([]),
  episodeIds: z.array(stableIdSchema).default([]),
  status: plotThreadStatusSchema.default("active"),
});
export type ArcSubplot = z.infer<typeof arcSubplotSchema>;

export const arcForeshadowingPayoffSchema = z.object({
  id: stableIdSchema,
  setupDescription: nonEmptyStringSchema.max(1000),
  payoffDescription: nonEmptyStringSchema.max(1000),
  setupEpisodeSequence: z.number().int().positive(),
  payoffEpisodeSequence: z.number().int().positive().nullable().default(null),
  relatedCharacterIds: z.array(stableIdSchema).default([]),
  status: z.enum(["seeded", "developing", "paid_off", "orphaned"]).default("seeded"),
});
export type ArcForeshadowingPayoff = z.infer<typeof arcForeshadowingPayoffSchema>;

export const arcNarrativePlanSchema = z.object({
  centralConflict: z.string().trim().max(2000).optional(),
  dramaticQuestion: z.string().trim().max(1000).optional(),
  actStructureSummary: z.string().trim().max(3000).optional(),
  turningPoints: z
    .object({
      incitingIncident: z.string().trim().max(1000).optional(),
      midpointShift: z.string().trim().max(1000).optional(),
      crisis: z.string().trim().max(1000).optional(),
      climax: z.string().trim().max(1000).optional(),
      resolution: z.string().trim().max(1000).optional(),
    })
    .optional(),
  endingConcept: z.string().trim().max(2000).optional(),
  endingImplications: z.string().trim().max(2000).optional(),
  targetEpisodeCount: z.number().int().min(1).max(30).optional(),
  subplots: z.array(arcSubplotSchema).default([]),
  foreshadowingAndPayoffs: z.array(arcForeshadowingPayoffSchema).default([]),
});
export type ArcNarrativePlan = z.infer<typeof arcNarrativePlanSchema>;

export const arcRestructureOperationTypeSchema = z.enum([
  "redesign_ending",
  "change_midpoint",
  "change_climax",
  "introduce_subplot",
  "resolve_subplot",
  "change_character_arc",
  "expand_episode_count",
  "reduce_episode_count",
  "merge_episodes",
  "split_episode",
  "reorder_episodes",
  "redistribute_events",
]);
export type ArcRestructureOperationType = z.infer<typeof arcRestructureOperationTypeSchema>;

export const arcRestructureParametersSchema = z.object({
  targetEpisodeCount: z.number().int().min(1).max(30).optional(),
  sourceEpisodeIds: z.array(stableIdSchema).optional(),
  targetEpisodeId: stableIdSchema.optional(),
  newSequenceOrder: z.array(stableIdSchema).optional(),
  endingDescription: z.string().trim().max(2000).optional(),
  turningPointFocus: z
    .enum(["inciting_incident", "midpoint", "crisis", "climax", "resolution"])
    .optional(),
  subplotTitle: z.string().trim().max(200).optional(),
  subplotDescription: z.string().trim().max(1500).optional(),
  characterId: stableIdSchema.optional(),
  characterArcDirection: z.string().trim().max(1500).optional(),
  eventSummary: z.string().trim().max(1500).optional(),
  rationale: z.string().trim().max(1500).optional(),
});
export type ArcRestructureParameters = z.infer<typeof arcRestructureParametersSchema>;

export const affectedEpisodeImpactSchema = z.object({
  episodeId: stableIdSchema.optional(),
  roadmapItemId: stableIdSchema,
  sequence: z.number().int().positive(),
  title: nonEmptyStringSchema.max(200),
  existingStatus: z.string().trim().max(80),
  impactClassification: z.enum([
    "must_revise",
    "should_review",
    "may_revise",
    "unaffected",
    "conflicting",
  ]),
  actionTaken: z.enum([
    "preserved",
    "updated",
    "merged",
    "split",
    "added",
    "removed",
    "flagged_for_review",
  ]),
  reason: nonEmptyStringSchema.max(1000),
});
export type AffectedEpisodeImpact = z.infer<typeof affectedEpisodeImpactSchema>;

export const arcRestructureProposalSchema = z.object({
  operation: arcRestructureOperationTypeSchema,
  summary: nonEmptyStringSchema.max(2000),
  creativeReasoning: nonEmptyStringSchema.max(2000),
  tradeoffs: z.array(nonEmptyStringSchema.max(500)).default([]),
  parameters: arcRestructureParametersSchema,
  beforeEpisodeCount: z.number().int().positive(),
  afterEpisodeCount: z.number().int().positive(),
  episodeImpacts: z.array(affectedEpisodeImpactSchema).default([]),
  preservesApprovedEpisodes: z.boolean().default(true),
  requiresUserConfirmation: z.boolean().default(true),
});
export type ArcRestructureProposal = z.infer<typeof arcRestructureProposalSchema>;

export const episodeRoadmapItemSchema = z.object({
  id: stableIdSchema,
  sequence: z.number().int().positive(),
  title: nonEmptyStringSchema.max(200),
  premise: nonEmptyStringSchema.max(2000),
  objective: nonEmptyStringSchema.max(1500),
  requiredSetup: z.array(nonEmptyStringSchema.max(500)).default([]),
  expectedPayoff: nonEmptyStringSchema.max(1000),
  dependencies: z.array(stableIdSchema).default([]),
  focusCharacterIds: z.array(stableIdSchema).default([]),
  plotThreadIds: z.array(stableIdSchema).default([]),
  expectedCharacterDevelopment: z.string().trim().max(1500).default(""),
  endingType: endingTypeSchema,
  estimatedDurationMinutes: z.number().int().min(1).max(60).default(7),
  status: roadmapItemStatusSchema.default("planned"),
  narrativePurpose: z.string().trim().max(1500).optional(),
  majorEvents: z.array(nonEmptyStringSchema.max(500)).optional(),
  revelations: z.array(nonEmptyStringSchema.max(500)).optional(),
  foreshadowingRefs: z.array(nonEmptyStringSchema.max(200)).optional(),
  payoffRefs: z.array(nonEmptyStringSchema.max(200)).optional(),
});
export type EpisodeRoadmapItemContract = z.infer<typeof episodeRoadmapItemSchema>;

export const storyArcPlanSchema = z.object({
  schemaVersion: z.literal(1).default(1),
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
  roadmap: z.array(episodeRoadmapItemSchema).min(1),
  narrativeStructure: arcNarrativePlanSchema.optional(),
});
export type StoryArcPlan = z.infer<typeof storyArcPlanSchema>;

export const createStoryArcRequestSchema = z.object({
  name: nonEmptyStringSchema.max(200),
  synopsis: nonEmptyStringSchema.max(4000),
  plan: storyArcPlanSchema.optional(),
  autoGenerationConfig: autoGenerationConfigSchema.optional(),
});
export type CreateStoryArcRequest = z.infer<typeof createStoryArcRequestSchema>;

export const updateStoryArcRequestSchema = z.object({
  name: nonEmptyStringSchema.max(200).optional(),
  synopsis: nonEmptyStringSchema.max(4000).optional(),
  status: arcStatusSchema.optional(),
  plan: storyArcPlanSchema.optional(),
  autoGenerationConfig: autoGenerationConfigSchema.optional(),
  expectedVersion: z.number().int().positive().optional(),
  changeSummary: z.string().trim().max(500).optional(),
});
export type UpdateStoryArcRequest = z.infer<typeof updateStoryArcRequestSchema>;

export const updateRoadmapItemRequestSchema = z.object({
  sequence: z.number().int().positive().optional(),
  title: nonEmptyStringSchema.max(200).optional(),
  premise: nonEmptyStringSchema.max(2000).optional(),
  objective: nonEmptyStringSchema.max(1500).optional(),
  expectedPayoff: nonEmptyStringSchema.max(1000).optional(),
  dependencies: z.array(stableIdSchema).optional(),
  focusCharacterIds: z.array(stableIdSchema).optional(),
  plotThreadIds: z.array(stableIdSchema).optional(),
  endingType: endingTypeSchema.optional(),
  estimatedDurationMinutes: z.number().int().min(1).max(60).optional(),
  status: roadmapItemStatusSchema.optional(),
});
export type UpdateRoadmapItemRequest = z.infer<typeof updateRoadmapItemRequestSchema>;

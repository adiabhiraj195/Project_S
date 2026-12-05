import { z } from "zod";
import { nonEmptyStringSchema, stableIdSchema, uuidSchema } from "./common.js";
import {
  CANONICAL_EPISODE_FORMAT_IDS,
  endingTypeSchema,
  outputFormatChoiceSchema,
} from "./story-arc.js";

export const canonicalOutputFormatSchema = z.enum(CANONICAL_EPISODE_FORMAT_IDS);
export type CanonicalOutputFormat = z.infer<typeof canonicalOutputFormatSchema>;

export const versionGenerationStatusSchema = z.enum([
  "queued",
  "generating",
  "validating",
  "evaluating",
  "completed",
  "failed",
]);
export type VersionGenerationStatus = z.infer<typeof versionGenerationStatusSchema>;

export const versionReviewStatusSchema = z.enum([
  "pending_review",
  "approved",
  "rejected",
  "superseded",
]);
export type VersionReviewStatus = z.infer<typeof versionReviewStatusSchema>;

export const episodeTypeSchema = z.enum(["standalone", "arc_dependent"]);
export type EpisodeType = z.infer<typeof episodeTypeSchema>;

export const outputFormatSchema = outputFormatChoiceSchema;
export type OutputFormat = z.infer<typeof outputFormatSchema>;

export const narrativePerspectiveSchema = z.enum([
  "first_person",
  "second_person",
  "third_person_limited",
  "third_person_omniscient",
  "multiple_pov",
]);
export type NarrativePerspective = z.infer<typeof narrativePerspectiveSchema>;

export const narrativeTenseSchema = z.enum(["past", "present"]);
export type NarrativeTense = z.infer<typeof narrativeTenseSchema>;

export const narrativeConfigSchema = z.object({
  narrativePerspective: narrativePerspectiveSchema.optional(),
  povCharacterId: stableIdSchema.optional(),
  tense: narrativeTenseSchema.optional(),
  style: z.string().trim().max(200).optional(),
});
export type NarrativeConfig = z.infer<typeof narrativeConfigSchema>;

export const episodeStatusSchema = z.enum([
  "draft",
  "generating",
  "review",
  "approved",
  "published",
  "rejected",
  "archived",
]);
export type EpisodeStatus = z.infer<typeof episodeStatusSchema>;

export const beatTypeSchema = z.enum([
  "action",
  "narration",
  "dialogue",
  "sound",
  "music",
  "transition",
]);
export type BeatType = z.infer<typeof beatTypeSchema>;

export const soundCueCategorySchema = z.enum(["ambience", "effect", "music", "transition"]);
export type SoundCueCategory = z.infer<typeof soundCueCategorySchema>;

export const actionBeatSchema = z.object({
  id: stableIdSchema,
  type: z.literal("action"),
  description: nonEmptyStringSchema.max(2000),
  characterIds: z.array(stableIdSchema).default([]),
  blocking: z.string().trim().max(500).optional(),
});

export const narrationBeatSchema = z.object({
  id: stableIdSchema,
  type: z.literal("narration"),
  text: nonEmptyStringSchema.max(4000),
  delivery: z.string().trim().max(200).optional(),
  speakerCharacterId: stableIdSchema.optional(),
});

export const dialogueBeatSchema = z.object({
  id: stableIdSchema,
  type: z.literal("dialogue"),
  speakerCharacterId: stableIdSchema,
  text: nonEmptyStringSchema.max(4000),
  delivery: z.string().trim().max(300).optional(),
  emotion: z.string().trim().max(200).optional(),
  pronunciationNotes: z.string().trim().max(300).optional(),
  voiceProfileRef: z.string().trim().max(160).optional(),
});

export const soundBeatSchema = z.object({
  id: stableIdSchema,
  type: z.literal("sound"),
  category: soundCueCategorySchema.default("effect"),
  soundCue: nonEmptyStringSchema.max(500),
  timing: z.string().trim().max(120).optional(),
  intensity: z.enum(["subtle", "moderate", "prominent"]).optional(),
});

export const musicBeatSchema = z.object({
  id: stableIdSchema,
  type: z.literal("music"),
  category: z.literal("music").default("music"),
  cue: nonEmptyStringSchema.max(500),
  mood: z.string().trim().max(200).optional(),
  intensity: z.enum(["subtle", "moderate", "prominent"]).optional(),
});

export const transitionBeatSchema = z.object({
  id: stableIdSchema,
  type: z.literal("transition"),
  transitionType: nonEmptyStringSchema.max(120),
  description: z.string().trim().max(300).optional(),
});

export const episodeBeatSchema = z.discriminatedUnion("type", [
  actionBeatSchema,
  narrationBeatSchema,
  dialogueBeatSchema,
  soundBeatSchema,
  musicBeatSchema,
  transitionBeatSchema,
]);
export type EpisodeBeat = z.infer<typeof episodeBeatSchema>;

export const structuredSceneSchema = z.object({
  id: stableIdSchema,
  sequence: z.number().int().positive(),
  heading: nonEmptyStringSchema.max(300),
  locationId: stableIdSchema.nullable().default(null),
  environment: z.string().trim().max(500).default(""),
  time: nonEmptyStringSchema.max(120),
  mood: nonEmptyStringSchema.max(160),
  lighting: z.string().trim().max(300).optional(),
  visualDescription: nonEmptyStringSchema.max(3000),
  cameraFraming: z.string().trim().max(500).optional(),
  continuityNotes: z.array(nonEmptyStringSchema.max(500)).default([]),
  charactersPresent: z.array(stableIdSchema).default([]),
  beats: z.array(episodeBeatSchema).min(1),
  soundDesign: z.array(nonEmptyStringSchema.max(300)).default([]),
  transition: z.string().trim().max(120).default("cut"),
});
export type StructuredScene = z.infer<typeof structuredSceneSchema>;

export const proseParagraphSchema = z.object({
  id: stableIdSchema,
  kind: z
    .enum(["narrative", "dialogue", "internal_thought", "sensory_description"])
    .default("narrative"),
  text: nonEmptyStringSchema.max(8000),
  speakerCharacterId: stableIdSchema.optional(),
  characterIds: z.array(stableIdSchema).default([]),
});
export type ProseParagraph = z.infer<typeof proseParagraphSchema>;

export const proseSectionSchema = z.object({
  id: stableIdSchema,
  sequence: z.number().int().positive(),
  heading: z.string().trim().max(300).optional(),
  locationId: stableIdSchema.nullable().default(null),
  time: nonEmptyStringSchema.max(120),
  mood: nonEmptyStringSchema.max(160),
  charactersPresent: z.array(stableIdSchema).default([]),
  continuityNotes: z.array(nonEmptyStringSchema.max(500)).default([]),
  paragraphs: z.array(proseParagraphSchema).min(1),
  transition: z.string().trim().max(200).optional(),
});
export type ProseSection = z.infer<typeof proseSectionSchema>;

export const novelProseOutputSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  outputFormat: z.literal("novel_prose").default("novel_prose"),
  episodeTitle: nonEmptyStringSchema.max(200),
  synopsis: nonEmptyStringSchema.max(3000),
  narrativePerspective: narrativePerspectiveSchema.optional(),
  tense: narrativeTenseSchema.optional(),
  sections: z.array(proseSectionSchema).min(1),
});
export type NovelProseOutput = z.infer<typeof novelProseOutputSchema>;

export const shortStoryOutputSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  outputFormat: z.literal("short_story").default("short_story"),
  episodeTitle: nonEmptyStringSchema.max(200),
  synopsis: nonEmptyStringSchema.max(3000),
  openingHook: nonEmptyStringSchema.max(1000),
  centralConflict: nonEmptyStringSchema.max(1500),
  endingResolution: nonEmptyStringSchema.max(1500),
  narrativePerspective: narrativePerspectiveSchema.optional(),
  tense: narrativeTenseSchema.optional(),
  sections: z.array(proseSectionSchema).min(1),
});
export type ShortStoryOutput = z.infer<typeof shortStoryOutputSchema>;

export const screenplayActionElementSchema = z.object({
  id: stableIdSchema,
  type: z.literal("action"),
  text: nonEmptyStringSchema.max(3000),
  characterIds: z.array(stableIdSchema).default([]),
});

export const screenplayDialogueElementSchema = z.object({
  id: stableIdSchema,
  type: z.literal("dialogue"),
  speakerCharacterId: stableIdSchema,
  extension: z.enum(["NONE", "V.O.", "O.S.", "CONT'D"]).optional(),
  parenthetical: z.string().trim().max(300).optional(),
  text: nonEmptyStringSchema.max(4000),
});

export const screenplayTransitionElementSchema = z.object({
  id: stableIdSchema,
  type: z.literal("transition"),
  transitionText: nonEmptyStringSchema.max(120),
});

export const screenplayElementSchema = z.discriminatedUnion("type", [
  screenplayActionElementSchema,
  screenplayDialogueElementSchema,
  screenplayTransitionElementSchema,
]);
export type ScreenplayElement = z.infer<typeof screenplayElementSchema>;

export const screenplaySceneSchema = z.object({
  id: stableIdSchema,
  sequence: z.number().int().positive(),
  slugline: nonEmptyStringSchema.max(300),
  locationId: stableIdSchema.nullable().default(null),
  timeOfDay: nonEmptyStringSchema.max(120),
  mood: nonEmptyStringSchema.max(160),
  charactersPresent: z.array(stableIdSchema).default([]),
  continuityNotes: z.array(nonEmptyStringSchema.max(500)).default([]),
  elements: z.array(screenplayElementSchema).min(1),
});
export type ScreenplayScene = z.infer<typeof screenplaySceneSchema>;

export const screenplayOutputSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  outputFormat: z.literal("screenplay").default("screenplay"),
  episodeTitle: nonEmptyStringSchema.max(200),
  synopsis: nonEmptyStringSchema.max(3000),
  scenes: z.array(screenplaySceneSchema).min(1),
});
export type ScreenplayOutput = z.infer<typeof screenplayOutputSchema>;

export const audiobookPassageSchema = z.object({
  id: stableIdSchema,
  kind: z.enum(["narration", "spoken_dialogue", "breath_pause"]).default("narration"),
  text: nonEmptyStringSchema.max(6000),
  speakerCharacterId: stableIdSchema.optional(),
  characterIds: z.array(stableIdSchema).default([]),
  pacingNote: z.string().trim().max(200).optional(),
});
export type AudiobookPassage = z.infer<typeof audiobookPassageSchema>;

export const audiobookSegmentSchema = z.object({
  id: stableIdSchema,
  sequence: z.number().int().positive(),
  sectionTitle: nonEmptyStringSchema.max(300),
  locationId: stableIdSchema.nullable().default(null),
  time: nonEmptyStringSchema.max(120),
  mood: nonEmptyStringSchema.max(160),
  charactersPresent: z.array(stableIdSchema).default([]),
  continuityNotes: z.array(nonEmptyStringSchema.max(500)).default([]),
  passages: z.array(audiobookPassageSchema).min(1),
});
export type AudiobookSegment = z.infer<typeof audiobookSegmentSchema>;

export const audiobookNarrationOutputSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  outputFormat: z.literal("audiobook_narration").default("audiobook_narration"),
  episodeTitle: nonEmptyStringSchema.max(200),
  synopsis: nonEmptyStringSchema.max(3000),
  narrativePerspective: narrativePerspectiveSchema.optional(),
  tense: narrativeTenseSchema.optional(),
  segments: z.array(audiobookSegmentSchema).min(1),
});
export type AudiobookNarrationOutput = z.infer<typeof audiobookNarrationOutputSchema>;

export const stagePlayDirectionElementSchema = z.object({
  id: stableIdSchema,
  type: z.literal("stage_direction"),
  directionType: z
    .enum(["entrance", "exit", "blocking", "action", "lighting_cue", "sound_cue"])
    .default("action"),
  text: nonEmptyStringSchema.max(2000),
  characterIds: z.array(stableIdSchema).default([]),
});

export const stagePlayDialogueElementSchema = z.object({
  id: stableIdSchema,
  type: z.literal("dialogue"),
  speakerCharacterId: stableIdSchema,
  stageNote: z.string().trim().max(300).optional(),
  text: nonEmptyStringSchema.max(4000),
});

export const stagePlayElementSchema = z.discriminatedUnion("type", [
  stagePlayDirectionElementSchema,
  stagePlayDialogueElementSchema,
]);
export type StagePlayElement = z.infer<typeof stagePlayElementSchema>;

export const stagePlaySceneSchema = z.object({
  id: stableIdSchema,
  sequence: z.number().int().positive(),
  heading: nonEmptyStringSchema.max(300),
  locationId: stableIdSchema.nullable().default(null),
  time: nonEmptyStringSchema.max(120),
  mood: nonEmptyStringSchema.max(160),
  settingDescription: nonEmptyStringSchema.max(2000),
  propsUsed: z.array(nonEmptyStringSchema.max(200)).default([]),
  charactersPresent: z.array(stableIdSchema).default([]),
  continuityNotes: z.array(nonEmptyStringSchema.max(500)).default([]),
  elements: z.array(stagePlayElementSchema).min(1),
});
export type StagePlayScene = z.infer<typeof stagePlaySceneSchema>;

export const stagePlayActSchema = z.object({
  id: stableIdSchema,
  actNumber: z.number().int().positive(),
  actTitle: z.string().trim().max(200).optional(),
  scenes: z.array(stagePlaySceneSchema).min(1),
});
export type StagePlayAct = z.infer<typeof stagePlayActSchema>;

export const stagePlayOutputSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  outputFormat: z.literal("stage_play").default("stage_play"),
  episodeTitle: nonEmptyStringSchema.max(200),
  synopsis: nonEmptyStringSchema.max(3000),
  castList: z
    .array(
      z.object({
        characterId: stableIdSchema,
        roleDescription: nonEmptyStringSchema.max(300),
      }),
    )
    .default([]),
  setAndProps: z.array(nonEmptyStringSchema.max(400)).default([]),
  acts: z.array(stagePlayActSchema).min(1),
});
export type StagePlayOutput = z.infer<typeof stagePlayOutputSchema>;

export const interactiveStateValueSchema = z.union([z.string(), z.number(), z.boolean()]);
export type InteractiveStateValue = z.infer<typeof interactiveStateValueSchema>;

export const interactiveChoiceSchema = z.object({
  id: stableIdSchema,
  label: nonEmptyStringSchema.max(300),
  targetNodeId: stableIdSchema,
  condition: z.string().trim().max(300).optional(),
  consequenceSummary: nonEmptyStringSchema.max(500),
  stateEffects: z.record(interactiveStateValueSchema).default({}),
  isCanonPath: z.boolean().optional(),
});
export type InteractiveChoice = z.infer<typeof interactiveChoiceSchema>;

export const interactiveNodeSchema = z.object({
  id: stableIdSchema,
  sequence: z.number().int().positive(),
  title: nonEmptyStringSchema.max(200),
  locationId: stableIdSchema.nullable().default(null),
  time: nonEmptyStringSchema.max(120),
  mood: nonEmptyStringSchema.max(160),
  charactersPresent: z.array(stableIdSchema).default([]),
  continuityNotes: z.array(nonEmptyStringSchema.max(500)).default([]),
  narrativeText: nonEmptyStringSchema.max(6000),
  stateChanges: z.record(interactiveStateValueSchema).default({}),
  isEnding: z.boolean().default(false),
  endingType: z
    .enum(["canon_continuation", "alternate_outcome", "failure", "cliffhanger"])
    .optional(),
  choices: z.array(interactiveChoiceSchema).default([]),
});
export type InteractiveNode = z.infer<typeof interactiveNodeSchema>;

export const interactiveFictionOutputSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  outputFormat: z.literal("interactive_fiction").default("interactive_fiction"),
  episodeTitle: nonEmptyStringSchema.max(200),
  synopsis: nonEmptyStringSchema.max(3000),
  startNodeId: stableIdSchema,
  initialState: z.record(interactiveStateValueSchema).default({}),
  canonAnchors: z.array(nonEmptyStringSchema.max(500)).default([]),
  nodes: z.array(interactiveNodeSchema).min(2),
});
export type InteractiveFictionOutput = z.infer<typeof interactiveFictionOutputSchema>;

export const formatSpecificPayloadSchema = z.discriminatedUnion("outputFormat", [
  novelProseOutputSchema,
  shortStoryOutputSchema,
  screenplayOutputSchema,
  audiobookNarrationOutputSchema,
  stagePlayOutputSchema,
  interactiveFictionOutputSchema,
]);
export type FormatSpecificPayload = z.infer<typeof formatSpecificPayloadSchema>;

export const formatValidationIssueSchema = z.object({
  id: stableIdSchema,
  ruleId: nonEmptyStringSchema.max(120),
  severity: z.enum(["blocker", "warning", "suggestion"]),
  message: nonEmptyStringSchema.max(1500),
  locationRef: z.string().trim().max(300).optional(),
});
export type FormatValidationIssue = z.infer<typeof formatValidationIssueSchema>;

export const formatValidationReportSchema = z.object({
  format: outputFormatSchema,
  passed: z.boolean(),
  blockerCount: z.number().int().nonnegative(),
  warningCount: z.number().int().nonnegative(),
  issues: z.array(formatValidationIssueSchema).default([]),
});
export type FormatValidationReport = z.infer<typeof formatValidationReportSchema>;

export const structuredEpisodeSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  episodeTitle: nonEmptyStringSchema.max(200),
  synopsis: nonEmptyStringSchema.max(3000),
  format: outputFormatSchema,
  outputFormat: outputFormatSchema.optional(),
  narrativeConfig: narrativeConfigSchema.optional(),
  formatPayload: formatSpecificPayloadSchema.optional(),
  scenes: z.array(structuredSceneSchema).min(1),
});
export type StructuredEpisode = z.infer<typeof structuredEpisodeSchema>;

export const renderedEpisodeSchema = z.object({
  format: outputFormatSchema,
  outputFormat: outputFormatSchema.optional(),
  text: nonEmptyStringSchema,
  narrationWordCount: z.number().int().nonnegative(),
  totalWordCount: z.number().int().nonnegative(),
  estimatedDurationMinutes: z.number().nonnegative(),
});
export type RenderedEpisode = z.infer<typeof renderedEpisodeSchema>;

export const episodeGenerationRequestBaseSchema = z.object({
  universeId: uuidSchema,
  storyArcId: uuidSchema.nullable().optional(),
  roadmapItemId: uuidSchema.nullable().optional(),
  episodeType: episodeTypeSchema.default("standalone"),
  durationMinutes: z.number().int().min(1).max(60).default(7),
  narrationWordsPerMinute: z.number().int().min(100).max(200).default(145),
  format: outputFormatSchema.optional(),
  outputFormat: outputFormatSchema.optional(),
  narrativeConfig: narrativeConfigSchema.optional(),
  prompt: nonEmptyStringSchema.max(5000),
  focusCharacterIds: z.array(uuidSchema).default([]),
  endingPreference: endingTypeSchema.optional(),
  contentConstraints: z.array(nonEmptyStringSchema.max(500)).default([]),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
});

export const episodeGenerationRequestSchema = episodeGenerationRequestBaseSchema
  .superRefine((value, ctx) => {
    if (value.format && value.outputFormat && value.format !== value.outputFormat) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["outputFormat"],
        message: `Conflicting format ('${value.format}') and outputFormat ('${value.outputFormat}') values provided`,
      });
    }
    if (value.episodeType === "arc_dependent" && !value.storyArcId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["storyArcId"],
        message: "storyArcId is required when episodeType is 'arc_dependent'",
      });
    }
    if (value.episodeType === "standalone" && (value.storyArcId || value.roadmapItemId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["episodeType"],
        message: "Standalone episodes must not reference a storyArcId or roadmapItemId",
      });
    }
  })
  .transform((value) => {
    const resolvedFormat = value.outputFormat ?? value.format ?? "audio_drama";
    return {
      ...value,
      format: resolvedFormat,
      outputFormat: resolvedFormat,
    };
  });
export type EpisodeGenerationRequest = z.infer<typeof episodeGenerationRequestSchema>;
export type EpisodeGenerationRequestInput = z.input<typeof episodeGenerationRequestSchema>;

export const generateEpisodeBodySchema = z
  .object({
    durationMinutes: z.number().int().min(1).max(60).optional(),
    narrationWordsPerMinute: z.number().int().min(100).max(200).optional(),
    format: outputFormatSchema.optional(),
    outputFormat: outputFormatSchema.optional(),
    narrativeConfig: narrativeConfigSchema.optional(),
    prompt: nonEmptyStringSchema.max(5000).optional(),
    focusCharacterIds: z.array(uuidSchema).default([]),
    endingPreference: endingTypeSchema.optional(),
    contentConstraints: z.array(nonEmptyStringSchema.max(500)).default([]),
    idempotencyKey: z.string().trim().min(1).max(128).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.format && value.outputFormat && value.format !== value.outputFormat) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["outputFormat"],
        message: `Conflicting format ('${value.format}') and outputFormat ('${value.outputFormat}') values provided`,
      });
    }
  });
export type GenerateEpisodeBody = z.infer<typeof generateEpisodeBodySchema>;

export const createEpisodeRequestSchema = z
  .object({
    storyArcId: uuidSchema.nullable().optional(),
    roadmapItemId: uuidSchema.nullable().optional(),
    type: episodeTypeSchema.default("standalone"),
    title: nonEmptyStringSchema.max(200),
    synopsis: z.string().trim().max(3000).default(""),
    durationMinutes: z.number().int().min(1).max(60).default(7),
    format: outputFormatSchema.optional(),
    outputFormat: outputFormatSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.format && value.outputFormat && value.format !== value.outputFormat) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["outputFormat"],
        message: `Conflicting format ('${value.format}') and outputFormat ('${value.outputFormat}') values provided`,
      });
    }
    if (value.type === "arc_dependent" && !value.storyArcId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["storyArcId"],
        message: "storyArcId is required when type is 'arc_dependent'",
      });
    }
    if (value.type === "standalone" && (value.storyArcId || value.roadmapItemId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["type"],
        message: "Standalone episodes cannot belong to an arc or roadmap item",
      });
    }
  })
  .transform((value) => {
    const resolvedFormat = value.outputFormat ?? value.format ?? "audio_drama";
    return {
      ...value,
      format: resolvedFormat,
      outputFormat: resolvedFormat,
    };
  });
export type CreateEpisodeRequest = z.infer<typeof createEpisodeRequestSchema>;
export type CreateEpisodeRequestInput = z.input<typeof createEpisodeRequestSchema>;

export const updateEpisodeDraftRequestSchema = z.object({
  title: nonEmptyStringSchema.max(200).optional(),
  synopsis: z.string().trim().max(3000).optional(),
  structuredContent: structuredEpisodeSchema.optional(),
  renderedContent: z.string().trim().min(1).optional(),
  expectedDraftVersion: z.number().int().positive(),
  changeSummary: z.string().trim().max(500).optional(),
});
export type UpdateEpisodeDraftRequest = z.infer<typeof updateEpisodeDraftRequestSchema>;

export const playbackProgressSchema = z.object({
  episodeId: uuidSchema,
  episodeVersionId: uuidSchema,
  positionSeconds: z.number().nonnegative(),
  completed: z.boolean().default(false),
  updatedAt: z.string(),
});
export type PlaybackProgressContract = z.infer<typeof playbackProgressSchema>;

export const upsertPlaybackProgressRequestSchema = z.object({
  episodeVersionId: uuidSchema,
  positionSeconds: z.number().nonnegative().max(86400),
  completed: z.boolean().default(false),
});
export type UpsertPlaybackProgressRequest = z.infer<typeof upsertPlaybackProgressRequestSchema>;

export const ttsAudioStatusSchema = z.object({
  configured: z.boolean(),
  provider: z.string(),
  status: z.enum(["unconfigured", "pending", "ready", "failed"]),
  segments: z
    .array(
      z.object({
        sceneId: stableIdSchema,
        beatId: stableIdSchema.optional(),
        audioUrl: z.string().url().optional(),
        durationSeconds: z.number().nonnegative().optional(),
        status: z.enum(["pending", "ready", "failed"]),
      }),
    )
    .default([]),
});
export type TtsAudioStatus = z.infer<typeof ttsAudioStatusSchema>;

export const convertEpisodeFormatRequestSchema = z
  .object({
    sourceVersionId: uuidSchema,
    targetFormat: canonicalOutputFormatSchema,
    narrativeConfig: narrativeConfigSchema.optional(),
    instructions: z.string().trim().max(3000).optional(),
    idempotencyKey: z.string().trim().min(1).max(128).optional(),
  });
export type ConvertEpisodeFormatRequest = z.infer<typeof convertEpisodeFormatRequestSchema>;

export const reviewEpisodeVersionRequestSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  comment: z.string().trim().max(2000).optional(),
  intentionalWarningNotes: z.record(nonEmptyStringSchema.max(1000)).default({}),
});
export type ReviewEpisodeVersionRequest = z.infer<typeof reviewEpisodeVersionRequestSchema>;

export const regenerateEpisodeVersionRequestSchema = z.object({
  instructions: z.string().trim().max(3000).optional(),
  narrativeConfig: narrativeConfigSchema.optional(),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
});
export type RegenerateEpisodeVersionRequest = z.infer<typeof regenerateEpisodeVersionRequestSchema>;

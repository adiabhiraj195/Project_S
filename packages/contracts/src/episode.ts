import { z } from "zod";
import { nonEmptyStringSchema, stableIdSchema, uuidSchema } from "./common.js";
import { endingTypeSchema, outputFormatChoiceSchema } from "./story-arc.js";

export const episodeTypeSchema = z.enum(["standalone", "arc_dependent"]);
export type EpisodeType = z.infer<typeof episodeTypeSchema>;

export const outputFormatSchema = outputFormatChoiceSchema;
export type OutputFormat = z.infer<typeof outputFormatSchema>;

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

export const structuredEpisodeSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  episodeTitle: nonEmptyStringSchema.max(200),
  synopsis: nonEmptyStringSchema.max(3000),
  format: outputFormatSchema,
  scenes: z.array(structuredSceneSchema).min(1),
});
export type StructuredEpisode = z.infer<typeof structuredEpisodeSchema>;

export const renderedEpisodeSchema = z.object({
  format: outputFormatSchema,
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
  format: outputFormatSchema.default("audio_drama"),
  prompt: nonEmptyStringSchema.max(5000),
  focusCharacterIds: z.array(uuidSchema).default([]),
  endingPreference: endingTypeSchema.optional(),
  contentConstraints: z.array(nonEmptyStringSchema.max(500)).default([]),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
});

export const episodeGenerationRequestSchema = episodeGenerationRequestBaseSchema.superRefine(
  (value, ctx) => {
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
  },
);
export type EpisodeGenerationRequest = z.infer<typeof episodeGenerationRequestSchema>;

export const generateEpisodeBodySchema = z.object({
  durationMinutes: z.number().int().min(1).max(60).optional(),
  narrationWordsPerMinute: z.number().int().min(100).max(200).optional(),
  format: outputFormatSchema.optional(),
  prompt: nonEmptyStringSchema.max(5000).optional(),
  focusCharacterIds: z.array(uuidSchema).default([]),
  endingPreference: endingTypeSchema.optional(),
  contentConstraints: z.array(nonEmptyStringSchema.max(500)).default([]),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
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
    format: outputFormatSchema.default("audio_drama"),
  })
  .superRefine((value, ctx) => {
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
  });
export type CreateEpisodeRequest = z.infer<typeof createEpisodeRequestSchema>;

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

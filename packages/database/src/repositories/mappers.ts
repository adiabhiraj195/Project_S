import {
  autoGenerationConfigSchema,
  characterCurrentStateSchema,
  characterProfileSchema,
  characterVoiceProfileSchema,
  contentBoundariesSchema,
  continuityReportSchema,
  qualityEvaluationSchema,
  relationshipCurrentStateSchema,
  storyPreservationReportSchema,
  structuredEpisodeSchema,
  type AutoGenerationConfig,
  type CharacterCurrentState,
  type CharacterProfile,
  type CharacterVoiceProfile,
  type ContentBoundaries,
  type ContinuityReport,
  type OutputFormat,
  type QualityEvaluation,
  type RelationshipCurrentState,
  type StoryPreservationReport,
  type StructuredEpisode,
} from "@story-engine/contracts";
import type { Prisma, PrismaClient } from "../client.js";

export type DbClient = Prisma.TransactionClient | PrismaClient;

export function toInputJson(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

export function asRecord(value: Prisma.JsonValue | null | undefined): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value;
  }
  return {};
}

export function asRecordArray(
  value: Prisma.JsonValue | null | undefined,
): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) return [];
  const objects: Array<Record<string, unknown>> = [];
  for (const entry of value) {
    if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
      objects.push(entry);
    }
  }
  return objects;
}

export function asStringArray(value: Prisma.JsonValue | null | undefined): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

export function parseContentBoundaries(value: Prisma.JsonValue): ContentBoundaries {
  const parsed = contentBoundariesSchema.safeParse(value);
  return parsed.success ? parsed.data : { ageRating: "PG-13", exclusions: [] };
}

export function parseCharacterProfile(value: Prisma.JsonValue): CharacterProfile {
  const parsed = characterProfileSchema.safeParse(value);
  return parsed.success
    ? parsed.data
    : {
        personalityTraits: [],
        motivations: [],
        goals: [],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      };
}

export function parseVoiceProfile(value: Prisma.JsonValue): CharacterVoiceProfile {
  const parsed = characterVoiceProfileSchema.safeParse(value);
  return parsed.success ? parsed.data : { voiceDescription: "Natural balanced narration." };
}

export function parseCharacterCurrentState(value: Prisma.JsonValue): CharacterCurrentState {
  const parsed = characterCurrentStateSchema.safeParse(value);
  return parsed.success
    ? parsed.data
    : {
        locationId: null,
        physicalCondition: "healthy",
        emotionalState: "composed",
        possessions: [],
        injuries: [],
        activeGoals: [],
      };
}

export function parseRelationshipCurrentState(value: Prisma.JsonValue): RelationshipCurrentState {
  const parsed = relationshipCurrentStateSchema.safeParse(value);
  return parsed.success
    ? parsed.data
    : {
        trustLevel: "neutral",
        status: "active",
        summary: "Unclassified relationship state.",
        tensions: [],
      };
}

export function parseAutoGenConfig(value: Prisma.JsonValue): AutoGenerationConfig {
  const parsed = autoGenerationConfigSchema.safeParse(value);
  return parsed.success
    ? parsed.data
    : {
        enabled: false,
        approvalPolicy: "review_required",
        defaultFormat: "audio_drama",
        defaultDurationMinutes: 7,
        maxPendingDrafts: 1,
      };
}

export function parseStructuredEpisode(
  value: Prisma.JsonValue,
  fallbackTitle: string,
  fallbackFormat: OutputFormat,
): StructuredEpisode {
  const parsed = structuredEpisodeSchema.safeParse(value);
  if (parsed.success) {
    return {
      ...parsed.data,
      outputFormat: parsed.data.outputFormat ?? parsed.data.format,
    };
  }
  return {
    schemaVersion: 1,
    episodeTitle: fallbackTitle,
    synopsis: "",
    format: fallbackFormat,
    outputFormat: fallbackFormat,
    scenes: [
      {
        id: "scene_fallback",
        sequence: 1,
        heading: "SCENE 1",
        locationId: null,
        environment: "",
        time: "unspecified",
        mood: "neutral",
        visualDescription: "",
        continuityNotes: [],
        charactersPresent: [],
        beats: [
          {
            id: "beat_fallback",
            type: "action",
            description: "Empty draft scene.",
            characterIds: [],
          },
        ],
        soundDesign: [],
        transition: "cut",
      },
    ],
  };
}

export function parseQualityEvaluation(value: Prisma.JsonValue | null): QualityEvaluation | null {
  if (!value) return null;
  const parsed = qualityEvaluationSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseContinuityReport(value: Prisma.JsonValue | null): ContinuityReport | null {
  if (!value) return null;
  const parsed = continuityReportSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseStoryPreservationReport(
  value: Prisma.JsonValue | null,
): StoryPreservationReport | null {
  if (!value) return null;
  const parsed = storyPreservationReportSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

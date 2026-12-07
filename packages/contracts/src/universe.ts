import { z } from "zod";
import { nonEmptyStringSchema, stableIdSchema, uuidSchema } from "./common.js";

export const universeStatusSchema = z.enum(["draft", "approved", "archived"]);
export type UniverseStatus = z.infer<typeof universeStatusSchema>;

export const worldRuleConstraintTypeSchema = z.enum([
  "possible",
  "impossible",
  "limited",
  "costly",
  "unknown",
]);
export type WorldRuleConstraintType = z.infer<typeof worldRuleConstraintTypeSchema>;

export const worldRuleSeveritySchema = z.enum(["hard", "soft", "guideline"]);
export type WorldRuleSeverity = z.infer<typeof worldRuleSeveritySchema>;

export const locationStatusSchema = z.enum([
  "active",
  "destroyed",
  "hidden",
  "abandoned",
  "archived",
]);
export type LocationStatus = z.infer<typeof locationStatusSchema>;

export const characterStatusSchema = z.enum([
  "active",
  "missing",
  "dead",
  "unknown",
  "retired",
  "archived",
]);
export type CharacterStatus = z.infer<typeof characterStatusSchema>;

export const relationshipScopeSchema = z.enum(["UNIVERSE", "ARC"]);
export type RelationshipScope = z.infer<typeof relationshipScopeSchema>;

export const relationshipTrustLevelSchema = z.enum([
  "hostile",
  "distrustful",
  "neutral",
  "cautious",
  "trusted",
  "devoted",
  "unknown",
]);
export type RelationshipTrustLevel = z.infer<typeof relationshipTrustLevelSchema>;

export const contentBoundariesSchema = z.object({
  ageRating: z.string().trim().min(1).max(64).nullable().default(null),
  exclusions: z.array(nonEmptyStringSchema.max(200)).default([]),
  notes: z.string().trim().max(2000).optional(),
});
export type ContentBoundaries = z.infer<typeof contentBoundariesSchema>;

export const universeCreationInputSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  concept: nonEmptyStringSchema.max(5000),
  genre: nonEmptyStringSchema.max(100),
  subgenres: z.array(nonEmptyStringSchema.max(80)).max(10).default([]),
  tone: nonEmptyStringSchema.max(300),
  targetAudience: z.string().trim().max(200).nullable().default(null),
  contentBoundaries: contentBoundariesSchema.default({ ageRating: null, exclusions: [] }),
  inspiration: z.string().trim().max(3000).optional(),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
});
export type UniverseCreationInput = z.infer<typeof universeCreationInputSchema>;

export const createUniverseRequestSchema = z.object({
  name: nonEmptyStringSchema.max(160),
  description: nonEmptyStringSchema.max(2000),
  premise: nonEmptyStringSchema.max(5000),
  genre: nonEmptyStringSchema.max(100),
  subgenres: z.array(nonEmptyStringSchema.max(80)).max(10).default([]),
  tone: nonEmptyStringSchema.max(300),
  targetAudience: z.string().trim().max(200).nullable().default(null),
  contentBoundaries: contentBoundariesSchema.default({ ageRating: null, exclusions: [] }),
});
export type CreateUniverseRequest = z.infer<typeof createUniverseRequestSchema>;

export const worldRuleSchema = z.object({
  id: stableIdSchema,
  title: nonEmptyStringSchema.max(200),
  description: nonEmptyStringSchema.max(2000),
  category: nonEmptyStringSchema.max(100),
  constraintType: worldRuleConstraintTypeSchema,
  severity: worldRuleSeveritySchema.default("hard"),
  examples: z.array(nonEmptyStringSchema.max(500)).default([]),
  isCanonical: z.boolean().default(false),
  version: z.number().int().positive().default(1),
});
export type WorldRuleContract = z.infer<typeof worldRuleSchema>;

export const createWorldRuleRequestSchema = worldRuleSchema.omit({
  id: true,
  isCanonical: true,
  version: true,
});
export type CreateWorldRuleRequest = z.infer<typeof createWorldRuleRequestSchema>;

export const updateWorldRuleRequestSchema = createWorldRuleRequestSchema.partial();
export type UpdateWorldRuleRequest = z.infer<typeof updateWorldRuleRequestSchema>;

export const locationSchema = z.object({
  id: stableIdSchema,
  name: nonEmptyStringSchema.max(200),
  description: nonEmptyStringSchema.max(3000),
  region: z.string().trim().max(200).default("Unknown"),
  attributes: z
    .object({
      atmosphere: z.string().trim().max(500).optional(),
      climate: z.string().trim().max(200).optional(),
      notableFeatures: z.array(nonEmptyStringSchema.max(300)).default([]),
      hazards: z.array(nonEmptyStringSchema.max(300)).default([]),
      audioAmbienceHints: z.array(nonEmptyStringSchema.max(300)).default([]),
    })
    .default({}),
  status: locationStatusSchema.default("active"),
  version: z.number().int().positive().default(1),
});
export type LocationContract = z.infer<typeof locationSchema>;

export const createLocationRequestSchema = locationSchema.omit({ id: true, version: true });
export type CreateLocationRequest = z.infer<typeof createLocationRequestSchema>;

export const updateLocationRequestSchema = createLocationRequestSchema.partial();
export type UpdateLocationRequest = z.infer<typeof updateLocationRequestSchema>;

export const characterProfileSchema = z.object({
  ageOrRange: z.string().trim().max(100).optional(),
  occupation: z.string().trim().max(200).optional(),
  physicalAppearance: z.string().trim().max(2000).optional(),
  personalityTraits: z.array(nonEmptyStringSchema.max(120)).default([]),
  motivations: z.array(nonEmptyStringSchema.max(300)).default([]),
  goals: z.array(nonEmptyStringSchema.max(300)).default([]),
  fears: z.array(nonEmptyStringSchema.max(300)).default([]),
  weaknessesAndLimitations: z.array(nonEmptyStringSchema.max(300)).default([]),
  skillsAndAbilities: z.array(nonEmptyStringSchema.max(300)).default([]),
  secrets: z.array(nonEmptyStringSchema.max(500)).default([]),
  backstory: z.string().trim().max(4000).optional(),
  valuesAndBeliefs: z.array(nonEmptyStringSchema.max(300)).default([]),
  arcIntentions: z.string().trim().max(2000).optional(),
});
export type CharacterProfile = z.infer<typeof characterProfileSchema>;

export const characterVoiceProfileSchema = z.object({
  voiceDescription: nonEmptyStringSchema.max(500),
  pitch: z.string().trim().max(100).optional(),
  pacing: z.string().trim().max(100).optional(),
  accentOrCadence: z.string().trim().max(200).optional(),
  deliveryNotes: z.string().trim().max(500).optional(),
  providerVoiceId: z.string().trim().max(128).optional(),
});
export type CharacterVoiceProfile = z.infer<typeof characterVoiceProfileSchema>;

export const characterCurrentStateSchema = z.object({
  locationId: stableIdSchema.nullable().default(null),
  physicalCondition: z.string().trim().max(500).default("healthy"),
  emotionalState: z.string().trim().max(500).default("composed"),
  possessions: z.array(nonEmptyStringSchema.max(200)).default([]),
  injuries: z.array(nonEmptyStringSchema.max(200)).default([]),
  activeGoals: z.array(nonEmptyStringSchema.max(300)).default([]),
  notes: z.string().trim().max(1000).optional(),
});
export type CharacterCurrentState = z.infer<typeof characterCurrentStateSchema>;

export const characterSchema = z.object({
  id: stableIdSchema,
  name: nonEmptyStringSchema.max(160),
  aliases: z.array(nonEmptyStringSchema.max(120)).default([]),
  role: nonEmptyStringSchema.max(160),
  profile: characterProfileSchema,
  voiceProfile: characterVoiceProfileSchema,
  currentState: characterCurrentStateSchema.default({}),
  status: characterStatusSchema.default("active"),
  version: z.number().int().positive().default(1),
});
export type CharacterContract = z.infer<typeof characterSchema>;

export const createCharacterRequestSchema = characterSchema.omit({ id: true, version: true });
export type CreateCharacterRequest = z.infer<typeof createCharacterRequestSchema>;

export const updateCharacterRequestSchema = createCharacterRequestSchema.partial().extend({
  expectedVersion: z.number().int().positive().optional(),
  changeSummary: z.string().trim().max(500).optional(),
});
export type UpdateCharacterRequest = z.infer<typeof updateCharacterRequestSchema>;

export const relationshipCurrentStateSchema = z.object({
  trustLevel: relationshipTrustLevelSchema.default("neutral"),
  status: nonEmptyStringSchema.max(120),
  summary: nonEmptyStringSchema.max(1000),
  tensions: z.array(nonEmptyStringSchema.max(300)).default([]),
});
export type RelationshipCurrentState = z.infer<typeof relationshipCurrentStateSchema>;

export const characterRelationshipSchema = z.object({
  id: stableIdSchema,
  sourceCharacterId: stableIdSchema,
  targetCharacterId: stableIdSchema,
  scopeType: relationshipScopeSchema.default("UNIVERSE"),
  scopeId: uuidSchema.nullable().default(null),
  relationshipType: nonEmptyStringSchema.max(120),
  description: nonEmptyStringSchema.max(1500),
  isSymmetric: z.boolean().default(false),
  currentState: relationshipCurrentStateSchema,
  version: z.number().int().positive().default(1),
});
export type CharacterRelationshipContract = z.infer<typeof characterRelationshipSchema>;

export const createRelationshipRequestSchema = characterRelationshipSchema
  .omit({ id: true, version: true })
  .refine((data) => data.sourceCharacterId !== data.targetCharacterId, {
    message: "Source and target character must be different",
    path: ["targetCharacterId"],
  });
export type CreateRelationshipRequest = z.infer<typeof createRelationshipRequestSchema>;

export const updateRelationshipRequestSchema = z.object({
  relationshipType: nonEmptyStringSchema.max(120).optional(),
  description: nonEmptyStringSchema.max(1500).optional(),
  currentState: relationshipCurrentStateSchema.optional(),
  reason: z.string().trim().max(500).optional(),
  expectedVersion: z.number().int().positive().optional(),
});
export type UpdateRelationshipRequest = z.infer<typeof updateRelationshipRequestSchema>;

export const timelineEraSchema = z.object({
  id: stableIdSchema,
  eraName: nonEmptyStringSchema.max(160),
  timeframe: nonEmptyStringSchema.max(160),
  summary: nonEmptyStringSchema.max(2000),
  keyEvents: z.array(nonEmptyStringSchema.max(500)).default([]),
});

export const factionSchema = z.object({
  id: stableIdSchema,
  name: nonEmptyStringSchema.max(160),
  description: nonEmptyStringSchema.max(2000),
  goals: z.array(nonEmptyStringSchema.max(400)).default([]),
  influence: z.string().trim().max(500).optional(),
});

export const updateUniverseRequestSchema = createUniverseRequestSchema.partial().extend({
  worldOverview: z.string().trim().max(8000).optional(),
  geographySummary: z.string().trim().max(4000).optional(),
  historyAndTimeline: z
    .object({
      summary: z.string().trim().max(4000),
      eras: z.array(timelineEraSchema).default([]),
    })
    .optional(),
  societyAndCulture: z.string().trim().max(5000).optional(),
  factions: z.array(factionSchema).optional(),
  powerOrTechSystems: z
    .object({
      name: z.string().trim().max(160).optional(),
      overview: z.string().trim().max(4000),
      limitations: z.array(nonEmptyStringSchema.max(500)).default([]),
      costs: z.array(nonEmptyStringSchema.max(500)).default([]),
    })
    .optional(),
  centralConflicts: z.array(nonEmptyStringSchema.max(1000)).optional(),
  centralMysteries: z.array(nonEmptyStringSchema.max(1000)).optional(),
  expectedVersion: z.number().int().positive().optional(),
  changeSummary: z.string().trim().max(500).optional(),
});
export type UpdateUniverseRequest = z.infer<typeof updateUniverseRequestSchema>;

export const universeBibleSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  name: nonEmptyStringSchema.max(160),
  description: nonEmptyStringSchema.max(2000),
  premise: nonEmptyStringSchema.max(5000),
  genre: nonEmptyStringSchema.max(100),
  subgenres: z.array(nonEmptyStringSchema.max(80)).default([]),
  tone: nonEmptyStringSchema.max(300),
  emotionalPalette: z.array(nonEmptyStringSchema.max(100)).default([]),
  targetAudience: z.string().trim().max(200).nullable().default(null),
  contentBoundaries: contentBoundariesSchema,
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
  characters: z.array(characterSchema).min(1),
  relationships: z.array(characterRelationshipSchema).default([]),
});
export type UniverseBible = z.infer<typeof universeBibleSchema>;

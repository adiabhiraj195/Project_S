import { z } from "zod";
import { nonEmptyStringSchema, stableIdSchema, uuidSchema } from "./common.js";
import { evidenceReferenceSchema, findingSeveritySchema } from "./evaluation.js";

export const eventScopeSchema = z.enum(["UNIVERSE", "ARC", "EPISODE", "CHARACTER", "PROPOSED"]);
export type EventScope = z.infer<typeof eventScopeSchema>;

export const knowledgeStateSchema = z.enum([
  "knows",
  "suspects",
  "believes",
  "disbelieves",
  "forgot",
  "was_told",
]);
export type KnowledgeState = z.infer<typeof knowledgeStateSchema>;

export const knowledgeSourceSchema = z.enum([
  "witnessed",
  "told_by_character",
  "inferred",
  "document_evidence",
]);
export type KnowledgeSource = z.infer<typeof knowledgeSourceSchema>;

export const memoryLayerSchema = z.enum(["UNIVERSE", "CHARACTER", "NARRATIVE", "EPISODE"]);
export type MemoryLayer = z.infer<typeof memoryLayerSchema>;

export const proposedChangeTypeSchema = z.enum([
  "WORLD_EVENT",
  "CHARACTER_STATE_CHANGE",
  "CHARACTER_KNOWLEDGE_CHANGE",
  "RELATIONSHIP_TRANSITION",
  "PLOT_THREAD_CHANGE",
  "NEW_ENTITY",
  "SECRET_REVELATION",
  "WORLD_RULE_ADDITION",
  "UNRESOLVED_QUESTION",
]);
export type ProposedChangeType = z.infer<typeof proposedChangeTypeSchema>;

export const proposalStatusSchema = z.enum([
  "pending",
  "approved",
  "rejected",
  "edited",
  "superseded",
]);
export type ProposalStatus = z.infer<typeof proposalStatusSchema>;

export const characterKnowledgeRecordSchema = z.object({
  id: stableIdSchema,
  universeId: uuidSchema,
  characterId: uuidSchema,
  canonicalEventId: uuidSchema.nullable().default(null),
  factSummary: nonEmptyStringSchema.max(1000),
  knowledgeState: knowledgeStateSchema,
  sourceType: knowledgeSourceSchema,
  sourceCharacterId: uuidSchema.nullable().default(null),
  evidence: z.array(evidenceReferenceSchema).default([]),
  confidence: z.number().min(0).max(1),
  scopeType: z.enum(["UNIVERSE", "ARC"]),
  scopeId: uuidSchema.nullable().default(null),
  validFrom: z.string(),
  validUntil: z.string().nullable().default(null),
});
export type CharacterKnowledgeRecord = z.infer<typeof characterKnowledgeRecordSchema>;

export const proposedMemoryChangeSchema = z.object({
  id: stableIdSchema,
  changeType: proposedChangeTypeSchema,
  scope: eventScopeSchema,
  targetEntityType: nonEmptyStringSchema.max(100),
  targetEntityId: stableIdSchema.nullable().default(null),
  targetEntityLabel: z.string().trim().max(200).optional(),
  proposal: z.record(z.unknown()),
  evidence: z.array(evidenceReferenceSchema).min(1),
  rationale: nonEmptyStringSchema.max(2000),
  confidence: z.number().min(0).max(1),
  potentialConflicts: z.array(nonEmptyStringSchema.max(500)).default([]),
  requiresUserApproval: z.boolean().default(true),
  severity: findingSeveritySchema.default("warning"),
  status: proposalStatusSchema.default("pending"),
});
export type ProposedMemoryChange = z.infer<typeof proposedMemoryChangeSchema>;

export const updateProposedChangeRequestSchema = z.object({
  scope: eventScopeSchema.optional(),
  proposal: z.record(z.unknown()).optional(),
  rationale: nonEmptyStringSchema.max(2000).optional(),
  reviewNote: z.string().trim().max(1000).optional(),
});
export type UpdateProposedChangeRequest = z.infer<typeof updateProposedChangeRequestSchema>;

export const reviewProposedChangeActionSchema = z.object({
  reviewNote: z.string().trim().max(1000).optional(),
});
export type ReviewProposedChangeAction = z.infer<typeof reviewProposedChangeActionSchema>;

export const retrievedMemoryItemSchema = z.object({
  id: stableIdSchema,
  memoryLayer: memoryLayerSchema,
  sourceType: nonEmptyStringSchema.max(100),
  sourceId: stableIdSchema,
  sourceVersion: z.number().int().positive(),
  content: nonEmptyStringSchema,
  relevanceScore: z.number().min(0).max(1),
  selectionReason: nonEmptyStringSchema.max(500),
  tokenEstimate: z.number().int().nonnegative(),
});
export type RetrievedMemoryItem = z.infer<typeof retrievedMemoryItemSchema>;

export const memoryRetrievalResultSchema = z.object({
  records: z.array(retrievedMemoryItemSchema),
  totalTokenEstimate: z.number().int().nonnegative(),
  missingContext: z.array(nonEmptyStringSchema.max(500)).default([]),
  detectedConflicts: z.array(nonEmptyStringSchema.max(500)).default([]),
});
export type MemoryRetrievalResult = z.infer<typeof memoryRetrievalResultSchema>;

import {
  Annotation,
  Command,
  END,
  START,
  StateGraph,
  interrupt,
  isInterrupted,
  type BaseCheckpointSaver,
} from "@langchain/langgraph";
import { z } from "zod";
import {
  getPromptTemplate,
  traceWorkflowExecution,
  type ChatModelProvider,
  type LangSmithTraceContext,
  type TokenUsage,
} from "@story-engine/ai";
import {
  characterRelationshipSchema,
  characterSchema,
  factionSchema,
  locationSchema,
  timelineEraSchema,
  universeBibleSchema,
  universeCreationInputSchema,
  worldRuleSchema,
  type UniverseBible,
  type UniverseCreationInput,
} from "@story-engine/contracts";
import {
  normalizeRelationshipPair,
  resolveRelationshipScopeKey,
  type RepositoryRegistry,
  type UnitOfWork,
} from "@story-engine/domain";
import { ConflictError, ValidationError, type AppLogger } from "@story-engine/shared";
import type { GenerationWorkflowExecutor } from "../processors/generation-processor.js";

const worldConceptOutputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(2000),
  premise: z.string().trim().min(1).max(5000),
  emotionalPalette: z.array(z.string().trim().min(1).max(100)).min(1),
  worldOverview: z.string().trim().min(1).max(8000),
});

const worldSystemsOutputSchema = z.object({
  geographySummary: z.string().trim().min(1).max(4000),
  historyAndTimeline: z.object({
    summary: z.string().trim().min(1).max(4000),
    eras: z.array(timelineEraSchema).default([]),
  }),
  societyAndCulture: z.string().trim().min(1).max(5000),
  factions: z.array(factionSchema).default([]),
  powerOrTechSystems: z.object({
    name: z.string().trim().max(160).optional(),
    overview: z.string().trim().max(4000),
    limitations: z.array(z.string().trim().min(1).max(500)).default([]),
    costs: z.array(z.string().trim().min(1).max(500)).default([]),
  }),
  locations: z.array(locationSchema).min(1),
});

const worldRulesOutputSchema = z.object({
  worldRules: z.array(worldRuleSchema).min(1),
  centralConflicts: z.array(z.string().trim().min(1).max(1000)).min(1),
  centralMysteries: z.array(z.string().trim().min(1).max(1000)).default([]),
});

const charactersOutputSchema = z.object({
  characters: z.array(characterSchema).min(1),
});

const relationshipsOutputSchema = z.object({
  relationships: z.array(characterRelationshipSchema).default([]),
});

const universeValidationOutputSchema = z.object({
  passed: z.boolean(),
  issues: z.array(
    z.object({
      section: z.enum(["concept", "systems", "rules", "characters", "relationships"]),
      severity: z.enum(["blocker", "warning"]),
      message: z.string().trim().min(1),
      repairInstruction: z.string().trim().min(1),
    }),
  ),
});

export const universeHumanReviewDecisionSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  userId: z.string().uuid(),
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().max(1000).optional(),
});

export type UniverseHumanReviewDecision = z.infer<typeof universeHumanReviewDecisionSchema>;

const UniverseGraphAnnotation = Annotation.Root({
  runId: Annotation<string>(),
  userId: Annotation<string>(),
  universeId: Annotation<string>(),
  request: Annotation<UniverseCreationInput>(),
  concept: Annotation<z.infer<typeof worldConceptOutputSchema> | undefined>(),
  systems: Annotation<z.infer<typeof worldSystemsOutputSchema> | undefined>(),
  rulesData: Annotation<z.infer<typeof worldRulesOutputSchema> | undefined>(),
  charactersData: Annotation<z.infer<typeof charactersOutputSchema> | undefined>(),
  relationshipsData: Annotation<z.infer<typeof relationshipsOutputSchema> | undefined>(),
  draftBible: Annotation<UniverseBible | undefined>(),
  draftVersion: Annotation<number>(),
  validationIssues: Annotation<z.infer<typeof universeValidationOutputSchema>["issues"]>({
    reducer: (_left, right) => right,
    default: () => [],
  }),
  revisionCount: Annotation<number>({
    reducer: (_left, right) => right,
    default: () => 0,
  }),
  reviewDecision: Annotation<UniverseHumanReviewDecision | undefined>(),
  usage: Annotation<TokenUsage>({
    reducer: (left, right) => ({
      promptTokens: left.promptTokens + right.promptTokens,
      completionTokens: left.completionTokens + right.completionTokens,
      totalTokens: left.totalTokens + right.totalTokens,
    }),
    default: () => ({ promptTokens: 0, completionTokens: 0, totalTokens: 0 }),
  }),
  outboxQueued: Annotation<boolean>({
    reducer: (_left, right) => right,
    default: () => false,
  }),
  status: Annotation<"running" | "awaiting_review" | "approved" | "rejected">({
    reducer: (_left, right) => right,
    default: () => "running",
  }),
});

type UniverseGraphState = typeof UniverseGraphAnnotation.State;

export interface UniverseWorkflowDeps {
  chatModel: ChatModelProvider;
  repos: RepositoryRegistry;
  uow: UnitOfWork;
  checkpointer: BaseCheckpointSaver;
  logger: AppLogger;
  onOutboxTriggered?: () => Promise<void>;
  maxRevisions?: number;
  langsmith?: LangSmithTraceContext;
}

export function validateUniverseBibleDeterministic(
  bible: UniverseBible,
): z.infer<typeof universeValidationOutputSchema>["issues"] {
  const issues: z.infer<typeof universeValidationOutputSchema>["issues"] = [];
  const charIds = new Set(bible.characters.map((c) => c.id));
  const seenPairs = new Set<string>();

  if (charIds.size !== bible.characters.length) {
    issues.push({
      section: "characters",
      severity: "blocker",
      message: "Duplicate character IDs detected in generated cast.",
      repairInstruction: "Ensure every character has a unique stable ID.",
    });
  }

  for (const rel of bible.relationships) {
    if (!charIds.has(rel.sourceCharacterId) || !charIds.has(rel.targetCharacterId)) {
      issues.push({
        section: "relationships",
        severity: "blocker",
        message: `Relationship ${rel.id} references unknown character ID.`,
        repairInstruction: "Reference only character IDs defined in the characters list.",
      });
      continue;
    }
    if (rel.sourceCharacterId === rel.targetCharacterId) {
      issues.push({
        section: "relationships",
        severity: "blocker",
        message: `Relationship ${rel.id} references the same character as source and target.`,
        repairInstruction: "Remove self-referential character relationships.",
      });
      continue;
    }
    const normalized = normalizeRelationshipPair(
      rel.sourceCharacterId,
      rel.targetCharacterId,
      rel.isSymmetric,
    );
    const key = `${normalized.sourceCharacterId}:${normalized.targetCharacterId}:${rel.scopeType}`;
    if (seenPairs.has(key)) {
      issues.push({
        section: "relationships",
        severity: "blocker",
        message: `Duplicate relationship edge detected for pair ${key}.`,
        repairInstruction: "Deduplicate symmetric or repeated character pairs.",
      });
    }
    seenPairs.add(key);
  }

  const locationIds = new Set(bible.locations.map((loc) => loc.id));
  for (const ch of bible.characters) {
    if (ch.currentState.locationId && !locationIds.has(ch.currentState.locationId)) {
      issues.push({
        section: "characters",
        severity: "warning",
        message: `Character ${ch.name} references unknown starting locationId ${ch.currentState.locationId}.`,
        repairInstruction: "Set locationId to an existing location ID or null.",
      });
    }
  }

  return issues;
}

export function buildUniverseCreationGraph(deps: UniverseWorkflowDeps) {
  const maxRevisions = deps.maxRevisions ?? 2;

  async function markNode(runId: string, nodeName: string): Promise<void> {
    await deps.repos.generationRuns.update(runId, { currentNode: nodeName });
  }

  const validateRequest = async (state: UniverseGraphState) => {
    await markNode(state.runId, "validateRequest");
    const parsed = universeCreationInputSchema.safeParse(state.request);
    if (!parsed.success) {
      throw new ValidationError("Invalid universe creation workflow input.");
    }
    const existingUniverse = await deps.repos.universes.findById(state.universeId);
    if (!existingUniverse || existingUniverse.ownerId !== state.userId) {
      throw new ValidationError("Target universe does not exist or is not owned by user.");
    }
    return { request: parsed.data };
  };

  const buildWorldConcept = async (state: UniverseGraphState) => {
    await markNode(state.runId, "buildWorldConcept");
    const tpl = getPromptTemplate("universe.world-concept.v1");
    const result = await deps.chatModel.generateStructured({
      promptId: tpl.id,
      promptVersion: tpl.version,
      systemPrompt: tpl.systemPrompt,
      userPrompt: tpl.buildUserPrompt({ request: state.request }),
      schema: worldConceptOutputSchema,
      schemaName: "WorldConcept",
    });
    return {
      concept: {
        ...result.data,
        name: state.request.name ?? result.data.name,
      },
      usage: result.metadata.usage,
    };
  };

  const generateWorldSystems = async (state: UniverseGraphState) => {
    await markNode(state.runId, "generateWorldSystems");
    const tpl = getPromptTemplate("universe.world-systems.v1");
    const result = await deps.chatModel.generateStructured({
      promptId: tpl.id,
      promptVersion: tpl.version,
      systemPrompt: tpl.systemPrompt,
      userPrompt: tpl.buildUserPrompt({
        request: state.request,
        concept: state.concept,
      }),
      schema: worldSystemsOutputSchema,
      schemaName: "WorldSystems",
    });
    return { systems: result.data, usage: result.metadata.usage };
  };

  const generateWorldRules = async (state: UniverseGraphState) => {
    await markNode(state.runId, "generateWorldRules");
    const tpl = getPromptTemplate("universe.world-rules.v1");
    const result = await deps.chatModel.generateStructured({
      promptId: tpl.id,
      promptVersion: tpl.version,
      systemPrompt: tpl.systemPrompt,
      userPrompt: tpl.buildUserPrompt({
        request: state.request,
        concept: state.concept,
        systems: state.systems,
      }),
      schema: worldRulesOutputSchema,
      schemaName: "WorldRules",
    });
    return { rulesData: result.data, usage: result.metadata.usage };
  };

  const generateCharacters = async (state: UniverseGraphState) => {
    await markNode(state.runId, "generateCharacters");
    const tpl = getPromptTemplate("universe.character-architect.v1");
    const result = await deps.chatModel.generateStructured({
      promptId: tpl.id,
      promptVersion: tpl.version,
      systemPrompt: tpl.systemPrompt,
      userPrompt: tpl.buildUserPrompt({
        request: state.request,
        concept: state.concept,
        locations: state.systems?.locations ?? [],
        factions: state.systems?.factions ?? [],
      }),
      schema: charactersOutputSchema,
      schemaName: "Characters",
    });
    return { charactersData: result.data, usage: result.metadata.usage };
  };

  const generateRelationships = async (state: UniverseGraphState) => {
    await markNode(state.runId, "generateRelationships");
    const tpl = getPromptTemplate("universe.relationship-architect.v1");
    const result = await deps.chatModel.generateStructured({
      promptId: tpl.id,
      promptVersion: tpl.version,
      systemPrompt: tpl.systemPrompt,
      userPrompt: tpl.buildUserPrompt({
        characters: (state.charactersData?.characters ?? []).map((c) => ({
          id: c.id,
          name: c.name,
          role: c.role,
        })),
        centralConflicts: state.rulesData?.centralConflicts ?? [],
      }),
      schema: relationshipsOutputSchema,
      schemaName: "CharacterRelationships",
    });
    return { relationshipsData: result.data, usage: result.metadata.usage };
  };

  const assembleUniverseBible = async (state: UniverseGraphState) => {
    await markNode(state.runId, "assembleUniverseBible");
    if (!state.concept || !state.systems || !state.rulesData || !state.charactersData) {
      throw new ValidationError("Incomplete universe sections cannot be assembled.");
    }
    const bible = universeBibleSchema.parse({
      schemaVersion: 1,
      name: state.concept.name,
      description: state.concept.description,
      premise: state.concept.premise,
      genre: state.request.genre,
      subgenres: state.request.subgenres,
      tone: state.request.tone,
      emotionalPalette: state.concept.emotionalPalette,
      targetAudience: state.request.targetAudience,
      contentBoundaries: state.request.contentBoundaries,
      worldOverview: state.concept.worldOverview,
      geographySummary: state.systems.geographySummary,
      historyAndTimeline: state.systems.historyAndTimeline,
      societyAndCulture: state.systems.societyAndCulture,
      factions: state.systems.factions,
      powerOrTechSystems: state.systems.powerOrTechSystems,
      centralConflicts: state.rulesData.centralConflicts,
      centralMysteries: state.rulesData.centralMysteries,
      worldRules: state.rulesData.worldRules.map((rule) => ({ ...rule, isCanonical: false })),
      locations: state.systems.locations,
      characters: state.charactersData.characters,
      relationships: state.relationshipsData?.relationships ?? [],
    });
    return { draftBible: bible };
  };

  const validateUniverse = async (state: UniverseGraphState) => {
    await markNode(state.runId, "validateUniverse");
    if (!state.draftBible) {
      throw new ValidationError("Missing draftBible in validateUniverse.");
    }

    const deterministicIssues = validateUniverseBibleDeterministic(state.draftBible);
    const tpl = getPromptTemplate("universe.validator.v1");
    const llmValidation = await deps.chatModel.generateStructured({
      promptId: tpl.id,
      promptVersion: tpl.version,
      systemPrompt: tpl.systemPrompt,
      userPrompt: tpl.buildUserPrompt({ draftBible: state.draftBible }),
      schema: universeValidationOutputSchema,
      schemaName: "UniverseValidation",
    });

    const combinedIssues = [...deterministicIssues, ...llmValidation.data.issues];
    return {
      validationIssues: combinedIssues,
      usage: llmValidation.metadata.usage,
    };
  };

  const reviseUniverse = async (state: UniverseGraphState) => {
    await markNode(state.runId, "reviseUniverse");
    const failedSections = new Set(
      state.validationIssues.filter((i) => i.severity === "blocker").map((i) => i.section),
    );
    const nextUsage: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
    const updates: Partial<UniverseGraphState> = {
      revisionCount: state.revisionCount + 1,
    };

    if (failedSections.has("rules")) {
      const tpl = getPromptTemplate("universe.world-rules.v1");
      const res = await deps.chatModel.generateStructured({
        promptId: tpl.id,
        promptVersion: tpl.version,
        systemPrompt: tpl.systemPrompt,
        userPrompt: tpl.buildUserPrompt({
          request: state.request,
          concept: state.concept,
          systems: state.systems,
          repairIssues: state.validationIssues.filter((i) => i.section === "rules"),
        }),
        schema: worldRulesOutputSchema,
        schemaName: "WorldRulesRepair",
      });
      updates.rulesData = res.data;
      nextUsage.promptTokens += res.metadata.usage.promptTokens;
      nextUsage.completionTokens += res.metadata.usage.completionTokens;
      nextUsage.totalTokens += res.metadata.usage.totalTokens;
    }

    if (failedSections.has("characters")) {
      const tpl = getPromptTemplate("universe.character-architect.v1");
      const res = await deps.chatModel.generateStructured({
        promptId: tpl.id,
        promptVersion: tpl.version,
        systemPrompt: tpl.systemPrompt,
        userPrompt: tpl.buildUserPrompt({
          request: state.request,
          concept: state.concept,
          locations: state.systems?.locations ?? [],
          repairIssues: state.validationIssues.filter((i) => i.section === "characters"),
        }),
        schema: charactersOutputSchema,
        schemaName: "CharactersRepair",
      });
      updates.charactersData = res.data;
      nextUsage.promptTokens += res.metadata.usage.promptTokens;
      nextUsage.completionTokens += res.metadata.usage.completionTokens;
      nextUsage.totalTokens += res.metadata.usage.totalTokens;
    }

    if (failedSections.has("relationships") || failedSections.has("characters")) {
      const tpl = getPromptTemplate("universe.relationship-architect.v1");
      const chars = (updates.charactersData ?? state.charactersData)?.characters ?? [];
      const res = await deps.chatModel.generateStructured({
        promptId: tpl.id,
        promptVersion: tpl.version,
        systemPrompt: tpl.systemPrompt,
        userPrompt: tpl.buildUserPrompt({
          characters: chars.map((c) => ({ id: c.id, name: c.name, role: c.role })),
          repairIssues: state.validationIssues.filter((i) => i.section === "relationships"),
        }),
        schema: relationshipsOutputSchema,
        schemaName: "RelationshipsRepair",
      });
      updates.relationshipsData = res.data;
      nextUsage.promptTokens += res.metadata.usage.promptTokens;
      nextUsage.completionTokens += res.metadata.usage.completionTokens;
      nextUsage.totalTokens += res.metadata.usage.totalTokens;
    }

    updates.usage = nextUsage;
    return updates;
  };

  const saveUniverseDraft = async (state: UniverseGraphState) => {
    await markNode(state.runId, "saveUniverseDraft");
    if (!state.draftBible) {
      throw new ValidationError("Missing draftBible in saveUniverseDraft.");
    }
    const bible = state.draftBible;

    const saved = await deps.uow.runInTransaction(async (tx) => {
      const current = await tx.universes.findById(state.universeId);
      if (!current) {
        throw new ValidationError("Target universe not found.");
      }
      const nextVersion = current.currentVersion + 1;
      const updated = await tx.universes.updateWithVersion(current.id, current.currentVersion, {
        name: bible.name,
        description: bible.description,
        premise: bible.premise,
        genre: bible.genre,
        subgenres: bible.subgenres,
        tone: bible.tone,
        targetAudience: bible.targetAudience ?? "",
        contentBoundaries: bible.contentBoundaries,
        worldOverview: bible.worldOverview,
        geographySummary: bible.geographySummary,
        historyAndTimeline: bible.historyAndTimeline,
        societyAndCulture: bible.societyAndCulture,
        factions: bible.factions,
        powerOrTechSystems: bible.powerOrTechSystems,
        centralConflicts: bible.centralConflicts,
        centralMysteries: bible.centralMysteries,
        status: current.status === "approved" ? "approved" : "draft",
        currentVersion: nextVersion,
      });

      if (!updated) {
        throw new ConflictError("Universe draft updated concurrently.", "STALE_VERSION");
      }

      await tx.universes.createVersion({
        universeId: updated.id,
        version: nextVersion,
        snapshot: bible,
        createdBy: state.userId,
        changeSummary: `AI-generated universe bible draft (run ${state.runId})`,
      });

      await tx.generationRuns.update(state.runId, {
        currentNode: "awaitHumanReview",
        status: "awaiting_review",
        result: {
          draftVersion: nextVersion,
          draftBible: bible,
          validationIssues: state.validationIssues,
        },
        usage: {
          promptTokens: state.usage.promptTokens,
          completionTokens: state.usage.completionTokens,
          totalTokens: state.usage.totalTokens,
        },
      });

      return updated;
    });

    return {
      draftVersion: saved.currentVersion,
      status: "awaiting_review" as const,
    };
  };

  const awaitHumanReview = (state: UniverseGraphState) => {
    // Do NOT catch GraphInterrupt here; LangGraph uses it to checkpoint and pause cleanly.
    const rawDecision: unknown = interrupt({
      runId: state.runId,
      universeId: state.universeId,
      draftVersion: state.draftVersion,
      validationIssues: state.validationIssues,
    });
    const decision = universeHumanReviewDecisionSchema.parse(rawDecision);
    return {
      reviewDecision: decision,
      status: decision.decision === "approve" ? ("approved" as const) : ("rejected" as const),
    };
  };

  const approveUniverse = async (state: UniverseGraphState) => {
    await markNode(state.runId, "approveUniverse");
    const decision = state.reviewDecision;
    if (!decision || decision.decision !== "approve") {
      throw new ValidationError("approveUniverse entered without approval decision.");
    }
    if (!state.draftBible) {
      throw new ValidationError("Missing draftBible during approval.");
    }
    let bible = state.draftBible;

    await deps.uow.runInTransaction(async (tx) => {
      const currentRun = await tx.generationRuns.findById(state.runId);
      const editedDraftBible =
        currentRun?.result &&
        typeof currentRun.result === "object" &&
        "draftBible" in currentRun.result
          ? universeBibleSchema.safeParse(currentRun.result.draftBible)
          : null;
      if (editedDraftBible?.success) {
        bible = editedDraftBible.data;
      }

      const current = await tx.universes.findById(state.universeId);
      if (!current || current.ownerId !== decision.userId) {
        throw new ValidationError("Universe ownership validation failed during approval.");
      }
      if (current.currentVersion !== decision.expectedVersion) {
        throw new ConflictError("Universe draft version is stale.", "STALE_VERSION");
      }

      const nextVersion = current.currentVersion + 1;
      const updated = await tx.universes.updateWithVersion(current.id, current.currentVersion, {
        status: "approved",
        currentVersion: nextVersion,
      });
      if (!updated) {
        throw new ConflictError("Universe version changed concurrently.", "STALE_VERSION");
      }

      // Persist canonical locations, rules, characters, and relationships from draftBible
      const locationIdMap = new Map<string, string>();
      for (const loc of bible.locations) {
        const createdLoc = await tx.locations.create({
          universeId: current.id,
          name: loc.name,
          description: loc.description,
          region: loc.region,
          attributes: loc.attributes,
          status: loc.status,
          version: 1,
        });
        locationIdMap.set(loc.id, createdLoc.id);
      }

      await tx.worldRules.replaceUniverseRules(
        current.id,
        bible.worldRules.map((rule) => ({
          title: rule.title,
          description: rule.description,
          category: rule.category,
          constraintType: rule.constraintType,
          severity: rule.severity,
          examples: rule.examples,
          isCanonical: true,
          version: 1,
        })),
      );

      const characterIdMap = new Map<string, string>();
      for (const ch of bible.characters) {
        const mappedLocationId = ch.currentState.locationId
          ? (locationIdMap.get(ch.currentState.locationId) ?? null)
          : null;
        const createdChar = await tx.characters.create({
          universeId: current.id,
          name: ch.name,
          aliases: ch.aliases,
          role: ch.role,
          profile: ch.profile,
          voiceProfile: ch.voiceProfile,
          currentState: {
            ...ch.currentState,
            locationId: mappedLocationId,
          },
          status: ch.status,
          version: 1,
        });
        characterIdMap.set(ch.id, createdChar.id);
      }

      for (const rel of bible.relationships) {
        const mappedSource = characterIdMap.get(rel.sourceCharacterId);
        const mappedTarget = characterIdMap.get(rel.targetCharacterId);
        if (!mappedSource || !mappedTarget || mappedSource === mappedTarget) continue;

        const pair = normalizeRelationshipPair(mappedSource, mappedTarget, rel.isSymmetric);
        const scope = resolveRelationshipScopeKey("UNIVERSE", null);
        const existingRel = await tx.relationships.findByPairAndScope({
          universeId: current.id,
          sourceCharacterId: pair.sourceCharacterId,
          targetCharacterId: pair.targetCharacterId,
          scopeType: scope.scopeType,
          scopeKey: scope.scopeKey,
        });
        if (!existingRel) {
          const createdRel = await tx.relationships.create({
            universeId: current.id,
            sourceCharacterId: pair.sourceCharacterId,
            targetCharacterId: pair.targetCharacterId,
            scopeType: scope.scopeType,
            scopeId: scope.scopeId,
            scopeKey: scope.scopeKey,
            relationshipType: rel.relationshipType,
            description: rel.description,
            isSymmetric: rel.isSymmetric,
            currentState: rel.currentState,
            version: 1,
          });
          await tx.relationships.addEvent({
            relationshipId: createdRel.id,
            eventId: null,
            previousState: rel.currentState,
            newState: rel.currentState,
            reason: "Approved initial universe relationship",
            episodeId: null,
          });
        }
      }

      await tx.universes.createVersion({
        universeId: current.id,
        version: nextVersion,
        snapshot: {
          ...bible,
          name: current.name,
          description: current.description,
          premise: current.premise,
          genre: current.genre,
          subgenres: current.subgenres,
          tone: current.tone,
          targetAudience: current.targetAudience,
          contentBoundaries: current.contentBoundaries,
          worldOverview: current.worldOverview,
          geographySummary: current.geographySummary,
          historyAndTimeline: current.historyAndTimeline,
          societyAndCulture: current.societyAndCulture,
          factions: current.factions,
          powerOrTechSystems: current.powerOrTechSystems,
          centralConflicts: current.centralConflicts,
          centralMysteries: current.centralMysteries,
          status: "approved",
        },
        createdBy: decision.userId,
        changeSummary: "Approved generated universe canon",
      });

      await tx.auditLogs.create({
        userId: decision.userId,
        universeId: current.id,
        action: "UNIVERSE_WORKFLOW_APPROVED",
        entityType: "universe",
        entityId: current.id,
        before: { status: current.status, version: current.currentVersion },
        after: { status: "approved", version: nextVersion },
        metadata: { runId: state.runId },
      });

      await tx.outbox.create({
        eventType: "MEMORY_INDEX_REQUESTED",
        aggregateType: "universe",
        aggregateId: current.id,
        payload: {
          universeId: current.id,
          sourceType: "universe",
          sourceId: current.id,
          sourceVersion: nextVersion,
        },
      });
    });

    return { status: "approved" as const };
  };

  const indexUniverseMemory = async (state: UniverseGraphState) => {
    await markNode(state.runId, "indexUniverseMemory");
    if (deps.onOutboxTriggered) {
      try {
        await deps.onOutboxTriggered();
        return { outboxQueued: true };
      } catch (err) {
        // Outbox event is already safely persisted in DB; do not fail or roll back approval.
        deps.logger.warn(
          { runId: state.runId, err: err instanceof Error ? err.message : String(err) },
          "universe_memory_outbox_trigger_deferred",
        );
        return { outboxQueued: false };
      }
    }
    return { outboxQueued: true };
  };

  const graph = new StateGraph(UniverseGraphAnnotation)
    .addNode("validateRequest", validateRequest)
    .addNode("buildWorldConcept", buildWorldConcept)
    .addNode("generateWorldSystems", generateWorldSystems)
    .addNode("generateWorldRules", generateWorldRules)
    .addNode("generateCharacters", generateCharacters)
    .addNode("generateRelationships", generateRelationships)
    .addNode("assembleUniverseBible", assembleUniverseBible)
    .addNode("validateUniverse", validateUniverse)
    .addNode("reviseUniverse", reviseUniverse)
    .addNode("saveUniverseDraft", saveUniverseDraft)
    .addNode("awaitHumanReview", awaitHumanReview)
    .addNode("approveUniverse", approveUniverse)
    .addNode("indexUniverseMemory", indexUniverseMemory)
    .addEdge(START, "validateRequest")
    .addEdge("validateRequest", "buildWorldConcept")
    .addEdge("buildWorldConcept", "generateWorldSystems")
    .addEdge("generateWorldSystems", "generateWorldRules")
    .addEdge("generateWorldRules", "generateCharacters")
    .addEdge("generateCharacters", "generateRelationships")
    .addEdge("generateRelationships", "assembleUniverseBible")
    .addEdge("assembleUniverseBible", "validateUniverse")
    .addConditionalEdges("validateUniverse", (state) => {
      const hasBlockers = state.validationIssues.some((issue) => issue.severity === "blocker");
      if (hasBlockers && state.revisionCount < maxRevisions) {
        return "reviseUniverse";
      }
      return "saveUniverseDraft";
    })
    .addEdge("reviseUniverse", "assembleUniverseBible")
    .addEdge("saveUniverseDraft", "awaitHumanReview")
    .addConditionalEdges("awaitHumanReview", (state) => {
      if (state.reviewDecision?.decision === "approve") {
        return "approveUniverse";
      }
      return END;
    })
    .addEdge("approveUniverse", "indexUniverseMemory")
    .addEdge("indexUniverseMemory", END)
    .compile({ checkpointer: deps.checkpointer });

  return graph;
}

export class UniverseWorkflowExecutor implements GenerationWorkflowExecutor {
  private readonly graph;

  constructor(private readonly deps: UniverseWorkflowDeps) {
    this.graph = buildUniverseCreationGraph(deps);
  }

  async execute(params: {
    run: {
      id: string;
      userId: string;
      universeId: string;
      threadId: string;
      input: Record<string, unknown>;
    };
    action: "start" | "resume";
    resumeData?: Record<string, unknown>;
    logger: AppLogger;
  }) {
    return traceWorkflowExecution(
      {
        workflowType: "universe",
        graphName: "UniverseCreationGraph",
        run: params.run,
        action: params.action,
        ...(params.resumeData ? { resumeData: params.resumeData } : {}),
        provider: this.deps.chatModel.providerName,
        model: this.deps.chatModel.modelName,
        ...(this.deps.langsmith ? { langsmith: this.deps.langsmith } : {}),
      },
      async (config) => {
        let output: Awaited<ReturnType<typeof this.graph.invoke>>;

        if (params.action === "resume") {
          const decision = universeHumanReviewDecisionSchema.parse(params.resumeData);
          const current = await this.deps.repos.universes.findById(params.run.universeId);
          if (!current || current.ownerId !== decision.userId) {
            throw new ValidationError("Universe ownership validation failed during resume.");
          }
          if (current.currentVersion !== decision.expectedVersion) {
            throw new ConflictError("Universe draft version is stale.", "STALE_VERSION");
          }
          output = await this.graph.invoke(new Command({ resume: decision }), config);
        } else {
          const request = universeCreationInputSchema.parse(params.run.input);
          output = await this.graph.invoke(
            {
              runId: params.run.id,
              userId: params.run.userId,
              universeId: params.run.universeId,
              request,
              draftVersion: 1,
              revisionCount: 0,
              validationIssues: [],
              status: "running",
            },
            config,
          );
        }

        if (isInterrupted(output)) {
          return {
            status: "awaiting_review" as const,
            checkpointRef: params.run.threadId,
            promptVersion: "universe.workflow.v1",
            modelMetadata: {
              provider: this.deps.chatModel.providerName,
              model: this.deps.chatModel.modelName,
            },
            usage: output.usage as unknown as Record<string, unknown>,
          };
        }

        if (output.status === "rejected") {
          await this.deps.repos.auditLogs.create({
            userId: params.run.userId,
            universeId: params.run.universeId,
            action: "UNIVERSE_WORKFLOW_REJECTED",
            entityType: "universe",
            entityId: params.run.universeId,
            before: null,
            after: { status: "draft" },
            metadata: {
              runId: params.run.id,
              ...(output.reviewDecision?.reason ? { reason: output.reviewDecision.reason } : {}),
            },
          });
        }

        return {
          status: output.status === "approved" ? ("approved" as const) : ("rejected" as const),
          checkpointRef: params.run.threadId,
          result: {
            draftVersion: output.draftVersion,
            draftBible: output.draftBible,
            validationIssues: output.validationIssues,
            outboxQueued: output.outboxQueued,
          },
          promptVersion: "universe.workflow.v1",
          modelMetadata: {
            provider: this.deps.chatModel.providerName,
            model: this.deps.chatModel.modelName,
          },
          usage: output.usage as unknown as Record<string, unknown>,
        };
      },
    );
  }
}

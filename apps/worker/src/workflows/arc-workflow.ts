import { randomUUID } from "node:crypto";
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
  selectWithinTokenBudget,
  traceWorkflowExecution,
  withLangSmithTrace,
  type ChatModelProvider,
  type LangSmithTraceContext,
  type TokenUsage,
} from "@story-engine/ai";
import { PROVISIONAL_SYSTEM_ARC_EPISODE_COUNT } from "./director/production-preferences.js";
import {
  arcCreationInputSchema,
  arcMilestoneSchema,
  characterJourneySchema,
  episodeRoadmapItemSchema,
  narrativePhaseSchema,
  plotThreadSchema,
  storyArcPlanSchema,
  type ArcCreationInput,
  type ArcRestructureProposal,
  type StoryArcPlan,
} from "@story-engine/contracts";
import {
  remapRoadmapItemsForRestructure,
  validateRoadmapIntegrity,
  type CharacterEntity,
  type CharacterRelationshipEntity,
  type EpisodeEntity,
  type LocationEntity,
  type RepositoryRegistry,
  type UnitOfWork,
  type UniverseEntity,
  type WorldRuleEntity,
} from "@story-engine/domain";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  type AppLogger,
} from "@story-engine/shared";
import type { GenerationWorkflowExecutor } from "../processors/generation-processor.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const arcPremiseOutputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  synopsis: z.string().trim().min(1).max(4000),
  centralConflict: z.string().trim().min(1).max(2000),
  theme: z.string().trim().min(1).max(500),
  tone: z.string().trim().min(1).max(300),
  stakes: z.string().trim().min(1).max(2000),
  mainDramaticQuestion: z.string().trim().min(1).max(1000),
  beginningState: z.string().trim().min(1).max(2000),
  middleState: z.string().trim().min(1).max(2000),
  endState: z.string().trim().min(1).max(2000),
  phases: z.array(narrativePhaseSchema).min(1),
});

const characterJourneysOutputSchema = z.object({
  characterJourneys: z.array(characterJourneySchema).default([]),
});

const conflictsMysteriesOutputSchema = z.object({
  primaryAntagonists: z.array(z.string().trim().min(1).max(400)).default([]),
  secondaryAntagonists: z.array(z.string().trim().min(1).max(400)).default([]),
  majorRevelations: z.array(z.string().trim().min(1).max(1000)).default([]),
  unresolvedPlotThreads: z.array(plotThreadSchema).default([]),
});

const milestonesOutputSchema = z.object({
  milestones: z.array(arcMilestoneSchema).min(1),
});

const roadmapOutputSchema = z.object({
  roadmap: z.array(episodeRoadmapItemSchema).min(1),
});

const arcValidationIssueSchema = z.object({
  section: z.enum(["premise", "journeys", "conflicts", "milestones", "roadmap"]),
  severity: z.enum(["blocker", "warning"]),
  message: z.string().trim().min(1),
  repairInstruction: z.string().trim().min(1),
});

const arcValidationOutputSchema = z.object({
  passed: z.boolean(),
  issues: z.array(arcValidationIssueSchema),
});

export const arcHumanReviewDecisionSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  userId: z.string().uuid(),
  expectedVersion: z.number().int().positive(),
  reason: z.string().trim().max(1000).optional(),
});

export type ArcHumanReviewDecision = z.infer<typeof arcHumanReviewDecisionSchema>;
export type ArcValidationIssue = z.infer<typeof arcValidationIssueSchema>;

interface CanonicalUniverseSnapshot {
  universe: UniverseEntity;
  worldRules: WorldRuleEntity[];
  locations: LocationEntity[];
  characters: CharacterEntity[];
  relationships: CharacterRelationshipEntity[];
}

interface ArcMemorySnippet {
  sourceId: string;
  sourceVersion: number;
  memoryLayer: string;
  content: string;
}

const ArcGraphAnnotation = Annotation.Root({
  runId: Annotation<string>(),
  userId: Annotation<string>(),
  universeId: Annotation<string>(),
  storyArcId: Annotation<string>(),
  request: Annotation<ArcCreationInput>(),
  canonicalUniverse: Annotation<CanonicalUniverseSnapshot | undefined>(),
  retrievedContext: Annotation<ArcMemorySnippet[]>({
    reducer: (_, right) => right,
    default: () => [],
  }),
  premisePart: Annotation<z.infer<typeof arcPremiseOutputSchema> | undefined>(),
  journeysPart: Annotation<z.infer<typeof characterJourneysOutputSchema> | undefined>(),
  conflictsPart: Annotation<z.infer<typeof conflictsMysteriesOutputSchema> | undefined>(),
  milestonesPart: Annotation<z.infer<typeof milestonesOutputSchema> | undefined>(),
  roadmapPart: Annotation<z.infer<typeof roadmapOutputSchema> | undefined>(),
  draftPlan: Annotation<StoryArcPlan | undefined>(),
  validationIssues: Annotation<ArcValidationIssue[]>({
    reducer: (_, right) => right,
    default: () => [],
  }),
  revisionCount: Annotation<number>({
    reducer: (_, right) => right,
    default: () => 0,
  }),
  draftVersion: Annotation<number>({
    reducer: (_, right) => right,
    default: () => 1,
  }),
  usage: Annotation<TokenUsage>({
    reducer: (left, right) => ({
      promptTokens: left.promptTokens + right.promptTokens,
      completionTokens: left.completionTokens + right.completionTokens,
      totalTokens: left.totalTokens + right.totalTokens,
    }),
    default: () => ({ promptTokens: 0, completionTokens: 0, totalTokens: 0 }),
  }),
  reviewDecision: Annotation<ArcHumanReviewDecision | undefined>(),
  status: Annotation<"running" | "awaiting_review" | "approved" | "rejected">({
    reducer: (_, right) => right,
    default: () => "running",
  }),
  outboxQueued: Annotation<boolean>({
    reducer: (_, right) => right,
    default: () => false,
  }),
});

type ArcGraphState = typeof ArcGraphAnnotation.State;

export interface ArcWorkflowDeps {
  chatModel: ChatModelProvider;
  repos: RepositoryRegistry;
  uow: UnitOfWork;
  checkpointer: BaseCheckpointSaver;
  logger: AppLogger;
  maxRevisions?: number;
  onOutboxTriggered?: () => Promise<void>;
  langsmith?: LangSmithTraceContext;
  retrieveArcMemory?: (params: {
    universeId: string;
    query: string;
    tokenBudget?: number;
  }) => Promise<ArcMemorySnippet[]>;
}

function normalizeRoadmapIdsToUuids(roadmap: StoryArcPlan["roadmap"]): StoryArcPlan["roadmap"] {
  const sorted = [...roadmap].sort((a, b) => a.sequence - b.sequence);
  const idMap = new Map<string, string>();
  for (const item of sorted) {
    idMap.set(item.id, UUID_REGEX.test(item.id) ? item.id : randomUUID());
  }
  return sorted.map((item) => ({
    ...item,
    id: idMap.get(item.id) ?? randomUUID(),
    dependencies: item.dependencies.map((depId) => idMap.get(depId) ?? depId),
  }));
}

export function validateArcPlanDeterministic(params: {
  plan: StoryArcPlan;
  validCharacterIds: Set<string>;
}): ArcValidationIssue[] {
  const issues: ArcValidationIssue[] = [];
  const { plan, validCharacterIds } = params;

  try {
    validateRoadmapIntegrity(
      plan.roadmap.map((item) => ({
        id: item.id,
        sequence: item.sequence,
        dependencies: item.dependencies,
      })),
    );
  } catch (err) {
    issues.push({
      section: "roadmap",
      severity: "blocker",
      message: err instanceof Error ? err.message : "Roadmap dependency integrity failed.",
      repairInstruction:
        "Ensure unique sequence numbers, unique item IDs, no dependency cycles, and dependencies strictly referencing earlier sequence items.",
    });
  }

  for (const journey of plan.characterJourneys) {
    if (!validCharacterIds.has(journey.characterId)) {
      issues.push({
        section: "journeys",
        severity: "blocker",
        message: `Character journey references non-existent character ID '${journey.characterId}'.`,
        repairInstruction: "Use only canonical character IDs from the approved universe.",
      });
    }
  }

  for (const item of plan.roadmap) {
    for (const charId of item.focusCharacterIds) {
      if (!validCharacterIds.has(charId)) {
        issues.push({
          section: "roadmap",
          severity: "blocker",
          message: `Roadmap item '${item.title}' references unknown focusCharacterId '${charId}'.`,
          repairInstruction:
            "Restrict focusCharacterIds to canonical character IDs provided in the universe context.",
        });
      }
    }
  }

  const phaseIds = new Set(plan.phases.map((p) => p.id));
  for (const milestone of plan.milestones) {
    if (milestone.phaseId && !phaseIds.has(milestone.phaseId)) {
      issues.push({
        section: "milestones",
        severity: "blocker",
        message: `Milestone '${milestone.title}' references unknown phaseId '${milestone.phaseId}'.`,
        repairInstruction: "Reference valid phase IDs from the arc narrative phases.",
      });
    }
  }

  return issues;
}

export function buildStoryArcGraph(deps: ArcWorkflowDeps) {
  const maxRevisions = deps.maxRevisions ?? 2;

  const markNode = async (runId: string, nodeName: string) => {
    await deps.repos.generationRuns.update(runId, { currentNode: nodeName });
  };

  const assemblePlan = (params: {
    premise: z.infer<typeof arcPremiseOutputSchema>;
    journeys: z.infer<typeof characterJourneysOutputSchema>;
    conflicts: z.infer<typeof conflictsMysteriesOutputSchema>;
    milestones: z.infer<typeof milestonesOutputSchema>;
    roadmap: z.infer<typeof roadmapOutputSchema>;
  }): StoryArcPlan =>
    storyArcPlanSchema.parse({
      schemaVersion: 1,
      name: params.premise.name,
      synopsis: params.premise.synopsis,
      centralConflict: params.premise.centralConflict,
      theme: params.premise.theme,
      tone: params.premise.tone,
      stakes: params.premise.stakes,
      mainDramaticQuestion: params.premise.mainDramaticQuestion,
      primaryAntagonists: params.conflicts.primaryAntagonists,
      secondaryAntagonists: params.conflicts.secondaryAntagonists,
      beginningState: params.premise.beginningState,
      middleState: params.premise.middleState,
      endState: params.premise.endState,
      phases: params.premise.phases,
      characterJourneys: params.journeys.characterJourneys,
      milestones: params.milestones.milestones,
      majorRevelations: params.conflicts.majorRevelations,
      unresolvedPlotThreads: params.conflicts.unresolvedPlotThreads,
      roadmap: params.roadmap.roadmap,
    });

  // 1. validateRequest
  const validateRequest = async (state: ArcGraphState) => {
    await markNode(state.runId, "validateRequest");
    const parsed = arcCreationInputSchema.parse(state.request);
    if (parsed.universeId !== state.universeId) {
      throw new ValidationError("Arc creation request universeId does not match run universeId.");
    }

    const universe = await deps.repos.universes.findById(state.universeId);
    if (!universe || universe.ownerId !== state.userId) {
      throw new ValidationError("Universe ownership check failed for arc workflow.");
    }
    if (universe.status !== "approved") {
      throw new ConflictError("Universe must be approved before generating a story arc.");
    }

    const arc = await deps.repos.storyArcs.findById(state.storyArcId);
    if (!arc || arc.universeId !== state.universeId) {
      throw new NotFoundError("Target story arc not found in this universe.");
    }

    return { request: parsed };
  };

  // 2. loadCanonicalUniverse
  const loadCanonicalUniverse = async (state: ArcGraphState) => {
    await markNode(state.runId, "loadCanonicalUniverse");
    const [universe, worldRules, locations, characters, relationships] = await Promise.all([
      deps.repos.universes.findById(state.universeId),
      deps.repos.worldRules.listByUniverse(state.universeId),
      deps.repos.locations.listByUniverse(state.universeId),
      deps.repos.characters.listAllByUniverse(state.universeId),
      deps.repos.relationships.listAllByUniverse(state.universeId, {
        scopeType: "UNIVERSE",
        scopeId: null,
      }),
    ]);

    if (!universe || universe.status !== "approved") {
      throw new ConflictError("Canonical approved universe unavailable.");
    }

    const characterIdSet = new Set(characters.map((c) => c.id));
    for (const focusId of state.request.focusCharacterIds) {
      if (!characterIdSet.has(focusId)) {
        throw new ValidationError(
          `Focus character ID '${focusId}' does not belong to this universe.`,
        );
      }
    }

    return {
      canonicalUniverse: {
        universe,
        worldRules,
        locations,
        characters,
        relationships,
      },
    };
  };

  // 3. retrieveArcContext
  const retrieveArcContext = async (state: ArcGraphState) => {
    await markNode(state.runId, "retrieveArcContext");
    const memoryQuery =
      `${state.request.name ?? ""} ${state.request.concept} ${state.request.theme ?? ""}`.trim();
    if (deps.retrieveArcMemory) {
      const retrieveArcMemory = deps.retrieveArcMemory;
      const memories = await withLangSmithTrace(
        {
          name: "retrieveArcMemory",
          runType: "retriever",
          metadata: { universeId: state.universeId, storyArcId: state.storyArcId },
          inputs: { universeId: state.universeId, query: memoryQuery, tokenBudget: 1800 },
          processOutputs: (records) => ({ count: Array.isArray(records) ? records.length : 0 }),
        },
        () =>
          retrieveArcMemory({
            universeId: state.universeId,
            query: memoryQuery,
            tokenBudget: 1800,
          }),
      );
      return { retrievedContext: memories };
    }

    const [existingArcs, events, plotThreads] = await Promise.all([
      deps.repos.storyArcs.listByUniverse(state.universeId, { limit: 20 }),
      deps.repos.canonAndMemory.listCanonicalEvents(state.universeId),
      deps.repos.canonAndMemory.listPlotThreads(state.universeId),
    ]);

    const candidates: ArcMemorySnippet[] = [];
    for (const priorArc of existingArcs.items) {
      if (priorArc.id !== state.storyArcId && priorArc.status !== "archived") {
        candidates.push({
          sourceId: priorArc.id,
          sourceVersion: priorArc.currentVersion,
          memoryLayer: "narrative",
          content: `Existing Arc (${priorArc.status}): ${priorArc.name} — ${priorArc.synopsis}`,
        });
      }
    }
    for (const ev of events.slice(0, 25)) {
      candidates.push({
        sourceId: ev.id,
        sourceVersion: ev.effectiveSequence,
        memoryLayer: "universe",
        content: `Canon Event [${ev.eventType}]: ${ev.description}`,
      });
    }
    for (const pt of plotThreads.slice(0, 20)) {
      candidates.push({
        sourceId: pt.id,
        sourceVersion: 1,
        memoryLayer: "narrative",
        content: `Plot Thread (${pt.status}): ${pt.title} — ${pt.description}`,
      });
    }

    const { selected } = selectWithinTokenBudget(candidates, 1800);
    return { retrievedContext: selected };
  };

  // 4. planArcPremise
  const planArcPremise = async (state: ArcGraphState) => {
    await markNode(state.runId, "planArcPremise");
    const canon = state.canonicalUniverse;
    if (!canon) throw new ValidationError("Missing canonicalUniverse.");

    const tmpl = getPromptTemplate("arc.narrative-planner.v1");
    const res = await deps.chatModel.generateStructured({
      promptId: tmpl.id,
      promptVersion: tmpl.version,
      systemPrompt: tmpl.systemPrompt,
      userPrompt: tmpl.buildUserPrompt({
        request: state.request,
        universeSummary: {
          name: canon.universe.name,
          premise: canon.universe.premise,
          genre: canon.universe.genre,
          tone: canon.universe.tone,
          centralConflicts: canon.universe.centralConflicts,
          centralMysteries: canon.universe.centralMysteries,
          contentBoundaries: canon.universe.contentBoundaries,
        },
        worldRules: canon.worldRules.map((r) => ({
          title: r.title,
          constraintType: r.constraintType,
          severity: r.severity,
          description: r.description,
        })),
        priorContext: state.retrievedContext.map((m) => m.content),
      }),
      schema: arcPremiseOutputSchema,
      schemaName: "ArcPremiseOutput",
      temperature: 0.7,
    });

    return { premisePart: res.data, usage: res.metadata.usage };
  };

  // 5. planCharacterJourneys
  const planCharacterJourneys = async (state: ArcGraphState) => {
    await markNode(state.runId, "planCharacterJourneys");
    const canon = state.canonicalUniverse;
    if (!canon || !state.premisePart) {
      throw new ValidationError("Missing universe or premisePart before planCharacterJourneys.");
    }

    const tmpl = getPromptTemplate("arc.character-journeys.v1");
    const res = await deps.chatModel.generateStructured({
      promptId: tmpl.id,
      promptVersion: tmpl.version,
      systemPrompt: tmpl.systemPrompt,
      userPrompt: tmpl.buildUserPrompt({
        premise: state.premisePart,
        focusCharacterIds: state.request.focusCharacterIds,
        characters: canon.characters.map((c) => ({
          id: c.id,
          name: c.name,
          role: c.role,
          status: c.status,
          motivations: c.profile.motivations,
          secrets: c.profile.secrets,
          currentState: c.currentState,
        })),
        relationships: canon.relationships.map((r) => ({
          sourceCharacterId: r.sourceCharacterId,
          targetCharacterId: r.targetCharacterId,
          relationshipType: r.relationshipType,
          currentState: r.currentState,
        })),
      }),
      schema: characterJourneysOutputSchema,
      schemaName: "ArcCharacterJourneysOutput",
      temperature: 0.65,
    });

    return { journeysPart: res.data, usage: res.metadata.usage };
  };

  // 6. planConflictsAndMysteries
  const planConflictsAndMysteries = async (state: ArcGraphState) => {
    await markNode(state.runId, "planConflictsAndMysteries");
    const canon = state.canonicalUniverse;
    if (!canon || !state.premisePart || !state.journeysPart) {
      throw new ValidationError("Missing prerequisites before planConflictsAndMysteries.");
    }

    const tmpl = getPromptTemplate("arc.conflicts-mysteries.v1");
    const res = await deps.chatModel.generateStructured({
      promptId: tmpl.id,
      promptVersion: tmpl.version,
      systemPrompt: tmpl.systemPrompt,
      userPrompt: tmpl.buildUserPrompt({
        premise: state.premisePart,
        characterJourneys: state.journeysPart.characterJourneys,
        worldRules: canon.worldRules,
        existingContext: state.retrievedContext.map((m) => m.content),
      }),
      schema: conflictsMysteriesOutputSchema,
      schemaName: "ArcConflictsMysteriesOutput",
      temperature: 0.65,
    });

    return { conflictsPart: res.data, usage: res.metadata.usage };
  };

  // 7. planMilestones
  const planMilestones = async (state: ArcGraphState) => {
    await markNode(state.runId, "planMilestones");
    if (!state.premisePart || !state.conflictsPart) {
      throw new ValidationError("Missing prerequisites before planMilestones.");
    }

    const tmpl = getPromptTemplate("arc.milestones.v1");
    const res = await deps.chatModel.generateStructured({
      promptId: tmpl.id,
      promptVersion: tmpl.version,
      systemPrompt: tmpl.systemPrompt,
      userPrompt: tmpl.buildUserPrompt({
        phases: state.premisePart.phases,
        conflictsAndMysteries: state.conflictsPart,
        targetEpisodeCount: state.request.targetEpisodeCount ?? PROVISIONAL_SYSTEM_ARC_EPISODE_COUNT,
      }),
      schema: milestonesOutputSchema,
      schemaName: "ArcMilestonesOutput",
      temperature: 0.55,
    });

    return { milestonesPart: res.data, usage: res.metadata.usage };
  };

  // 8. generateEpisodeRoadmap
  const generateEpisodeRoadmap = async (state: ArcGraphState) => {
    await markNode(state.runId, "generateEpisodeRoadmap");
    const canon = state.canonicalUniverse;
    if (
      !canon ||
      !state.premisePart ||
      !state.journeysPart ||
      !state.conflictsPart ||
      !state.milestonesPart
    ) {
      throw new ValidationError("Missing prerequisites before generateEpisodeRoadmap.");
    }

    const tmpl = getPromptTemplate("arc.roadmap-generator.v1");
    const res = await deps.chatModel.generateStructured({
      promptId: tmpl.id,
      promptVersion: tmpl.version,
      systemPrompt: tmpl.systemPrompt,
      userPrompt: tmpl.buildUserPrompt({
        targetEpisodeCount: state.request.targetEpisodeCount ?? PROVISIONAL_SYSTEM_ARC_EPISODE_COUNT,
        premise: state.premisePart,
        phases: state.premisePart.phases,
        characterIds: canon.characters.map((c) => ({ id: c.id, name: c.name })),
        milestones: state.milestonesPart.milestones,
        plotThreads: state.conflictsPart.unresolvedPlotThreads.map((pt) => ({
          id: pt.id,
          title: pt.title,
        })),
      }),
      schema: roadmapOutputSchema,
      schemaName: "ArcRoadmapOutput",
      temperature: 0.55,
    });

    const draftPlan = assemblePlan({
      premise: state.premisePart,
      journeys: state.journeysPart,
      conflicts: state.conflictsPart,
      milestones: state.milestonesPart,
      roadmap: res.data,
    });

    return {
      roadmapPart: res.data,
      draftPlan,
      usage: res.metadata.usage,
    };
  };

  // 9. validateArcConsistency
  const validateArcConsistency = async (state: ArcGraphState) => {
    await markNode(state.runId, "validateArcConsistency");
    const canon = state.canonicalUniverse;
    if (!canon || !state.draftPlan) {
      throw new ValidationError("Missing draftPlan before validateArcConsistency.");
    }

    const validCharacterIds = new Set(canon.characters.map((c) => c.id));
    const deterministicIssues = validateArcPlanDeterministic({
      plan: state.draftPlan,
      validCharacterIds,
    });

    const tmpl = getPromptTemplate("arc.validator.v1");
    const llmCheck = await deps.chatModel.generateStructured({
      promptId: tmpl.id,
      promptVersion: tmpl.version,
      systemPrompt: tmpl.systemPrompt,
      userPrompt: tmpl.buildUserPrompt({
        draftPlan: state.draftPlan,
        universeWorldRules: canon.worldRules.map((r) => ({
          title: r.title,
          constraintType: r.constraintType,
          description: r.description,
        })),
        canonicalCharacters: canon.characters.map((c) => ({
          id: c.id,
          name: c.name,
          status: c.status,
          motivations: c.profile.motivations,
        })),
        existingDeterministicIssues: deterministicIssues,
      }),
      schema: arcValidationOutputSchema,
      schemaName: "ArcValidationOutput",
      temperature: 0.2,
    });

    return {
      validationIssues: [...deterministicIssues, ...llmCheck.data.issues],
      usage: llmCheck.metadata.usage,
    };
  };

  // 10. reviseArcPlan
  const reviseArcPlan = async (state: ArcGraphState) => {
    await markNode(state.runId, "reviseArcPlan");
    const canon = state.canonicalUniverse;
    if (
      !canon ||
      !state.premisePart ||
      !state.journeysPart ||
      !state.conflictsPart ||
      !state.milestonesPart ||
      !state.roadmapPart
    ) {
      throw new ValidationError("Missing state parts during reviseArcPlan.");
    }

    const blockers = state.validationIssues.filter((i) => i.severity === "blocker");
    const targetSections = new Set(blockers.map((b) => b.section));
    let nextPremise = state.premisePart;
    let nextJourneys = state.journeysPart;
    let nextConflicts = state.conflictsPart;
    let nextMilestones = state.milestonesPart;
    let nextRoadmap = state.roadmapPart;
    let totalUsage: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

    const addUsage = (u: TokenUsage) => {
      totalUsage = {
        promptTokens: totalUsage.promptTokens + u.promptTokens,
        completionTokens: totalUsage.completionTokens + u.completionTokens,
        totalTokens: totalUsage.totalTokens + u.totalTokens,
      };
    };

    const issuesNote = blockers
      .map((b) => `[${b.section}] ${b.message} — Fix: ${b.repairInstruction}`)
      .join("\n");

    if (targetSections.has("premise")) {
      const tmpl = getPromptTemplate("arc.narrative-planner.v1");
      const res = await deps.chatModel.generateStructured({
        promptId: tmpl.id,
        promptVersion: tmpl.version,
        systemPrompt: tmpl.systemPrompt,
        userPrompt: tmpl.buildUserPrompt({
          repairMode: true,
          issuesToFix: issuesNote,
          previous: nextPremise,
          request: state.request,
        }),
        schema: arcPremiseOutputSchema,
        schemaName: "ArcPremiseOutput",
        temperature: 0.4,
      });
      nextPremise = res.data;
      addUsage(res.metadata.usage);
    }

    if (targetSections.has("journeys")) {
      const tmpl = getPromptTemplate("arc.character-journeys.v1");
      const res = await deps.chatModel.generateStructured({
        promptId: tmpl.id,
        promptVersion: tmpl.version,
        systemPrompt: tmpl.systemPrompt,
        userPrompt: tmpl.buildUserPrompt({
          repairMode: true,
          issuesToFix: issuesNote,
          previous: nextJourneys,
          validCharacterIds: canon.characters.map((c) => ({ id: c.id, name: c.name })),
        }),
        schema: characterJourneysOutputSchema,
        schemaName: "ArcCharacterJourneysOutput",
        temperature: 0.4,
      });
      nextJourneys = res.data;
      addUsage(res.metadata.usage);
    }

    if (targetSections.has("conflicts")) {
      const tmpl = getPromptTemplate("arc.conflicts-mysteries.v1");
      const res = await deps.chatModel.generateStructured({
        promptId: tmpl.id,
        promptVersion: tmpl.version,
        systemPrompt: tmpl.systemPrompt,
        userPrompt: tmpl.buildUserPrompt({
          repairMode: true,
          issuesToFix: issuesNote,
          previous: nextConflicts,
        }),
        schema: conflictsMysteriesOutputSchema,
        schemaName: "ArcConflictsMysteriesOutput",
        temperature: 0.4,
      });
      nextConflicts = res.data;
      addUsage(res.metadata.usage);
    }

    if (targetSections.has("milestones")) {
      const tmpl = getPromptTemplate("arc.milestones.v1");
      const res = await deps.chatModel.generateStructured({
        promptId: tmpl.id,
        promptVersion: tmpl.version,
        systemPrompt: tmpl.systemPrompt,
        userPrompt: tmpl.buildUserPrompt({
          repairMode: true,
          issuesToFix: issuesNote,
          previous: nextMilestones,
          phases: nextPremise.phases,
        }),
        schema: milestonesOutputSchema,
        schemaName: "ArcMilestonesOutput",
        temperature: 0.4,
      });
      nextMilestones = res.data;
      addUsage(res.metadata.usage);
    }

    if (targetSections.has("roadmap")) {
      const tmpl = getPromptTemplate("arc.roadmap-generator.v1");
      const res = await deps.chatModel.generateStructured({
        promptId: tmpl.id,
        promptVersion: tmpl.version,
        systemPrompt: tmpl.systemPrompt,
        userPrompt: tmpl.buildUserPrompt({
          repairMode: true,
          issuesToFix: issuesNote,
          previous: nextRoadmap,
          validCharacterIds: canon.characters.map((c) => ({ id: c.id, name: c.name })),
        }),
        schema: roadmapOutputSchema,
        schemaName: "ArcRoadmapOutput",
        temperature: 0.4,
      });
      nextRoadmap = res.data;
      addUsage(res.metadata.usage);
    }

    const rebuiltPlan = assemblePlan({
      premise: nextPremise,
      journeys: nextJourneys,
      conflicts: nextConflicts,
      milestones: nextMilestones,
      roadmap: nextRoadmap,
    });

    return {
      premisePart: nextPremise,
      journeysPart: nextJourneys,
      conflictsPart: nextConflicts,
      milestonesPart: nextMilestones,
      roadmapPart: nextRoadmap,
      draftPlan: rebuiltPlan,
      revisionCount: state.revisionCount + 1,
      usage: totalUsage,
    };
  };

  // 11. saveArcDraft
  const saveArcDraft = async (state: ArcGraphState) => {
    await markNode(state.runId, "saveArcDraft");
    if (!state.draftPlan) {
      throw new ValidationError("Missing draftPlan before saveArcDraft.");
    }

    const normalizedRoadmap = normalizeRoadmapIdsToUuids(state.draftPlan.roadmap);
    const normalizedPlan: StoryArcPlan = {
      ...state.draftPlan,
      roadmap: normalizedRoadmap,
    };

    const saved = await deps.uow.runInTransaction(async (tx) => {
      const existing = await tx.storyArcs.findById(state.storyArcId);
      if (!existing || existing.universeId !== state.universeId) {
        throw new NotFoundError("Story arc not found while saving draft.");
      }

      const nextVersion = existing.currentVersion + 1;
      const updated = await tx.storyArcs.updateWithVersion(existing.id, existing.currentVersion, {
        name: normalizedPlan.name,
        synopsis: normalizedPlan.synopsis,
        plan: normalizedPlan,
        status: "draft",
        currentVersion: nextVersion,
      });
      if (!updated) {
        throw new ConflictError("Story arc version changed concurrently.", "STALE_VERSION");
      }

      await tx.storyArcs.replacePhases(
        existing.id,
        normalizedPlan.phases.map((phase) => ({
          name: phase.name,
          sequence: phase.sequence,
          description: phase.description,
          objectives: phase.objectives,
        })),
      );

      await tx.storyArcs.replaceRoadmapItems(
        existing.id,
        normalizedRoadmap.map((item) => ({
          id: item.id,
          sequence: item.sequence,
          title: item.title,
          premise: item.premise,
          objective: item.objective,
          requiredSetup: item.requiredSetup,
          expectedPayoff: item.expectedPayoff,
          dependencies: item.dependencies,
          focusCharacterIds: item.focusCharacterIds,
          plotThreadIds: item.plotThreadIds,
          expectedCharacterDevelopment: item.expectedCharacterDevelopment,
          endingType: item.endingType,
          estimatedDurationMinutes: item.estimatedDurationMinutes,
          status: "planned",
        })),
      );

      await tx.storyArcs.createVersion({
        storyArcId: existing.id,
        version: nextVersion,
        snapshot: {
          name: updated.name,
          synopsis: updated.synopsis,
          plan: normalizedPlan,
          status: "draft",
        },
        changeSummary: `AI-generated story arc draft (run ${state.runId})`,
      });

      await tx.generationRuns.update(state.runId, {
        currentNode: "awaitHumanReview",
        status: "awaiting_review",
        result: {
          draftVersion: nextVersion,
          draftPlan: normalizedPlan,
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
      draftPlan: normalizedPlan,
      draftVersion: saved.currentVersion,
      status: "awaiting_review" as const,
    };
  };

  // 12. awaitHumanReview
  const awaitHumanReview = (state: ArcGraphState) => {
    const rawDecision: unknown = interrupt({
      runId: state.runId,
      universeId: state.universeId,
      storyArcId: state.storyArcId,
      draftVersion: state.draftVersion,
      validationIssues: state.validationIssues,
    });
    const decision = arcHumanReviewDecisionSchema.parse(rawDecision);
    return {
      reviewDecision: decision,
      status: decision.decision === "approve" ? ("approved" as const) : ("rejected" as const),
    };
  };

  // 13. approveArc
  const approveArc = async (state: ArcGraphState) => {
    await markNode(state.runId, "approveArc");
    const decision = state.reviewDecision;
    if (!decision || decision.decision !== "approve") {
      throw new ValidationError("approveArc entered without approval decision.");
    }
    if (!state.draftPlan) {
      throw new ValidationError("Missing draftPlan during approval.");
    }
    const plan = state.draftPlan;

    await deps.uow.runInTransaction(async (tx) => {
      const universe = await tx.universes.findById(state.universeId);
      if (!universe || universe.ownerId !== decision.userId) {
        throw new ValidationError("Universe ownership validation failed during arc approval.");
      }
      if (universe.status !== "approved") {
        throw new ConflictError("Universe must remain approved to approve a story arc.");
      }

      const arc = await tx.storyArcs.findById(state.storyArcId);
      if (!arc || arc.universeId !== state.universeId) {
        throw new NotFoundError("Story arc not found during approval.");
      }
      if (arc.currentVersion !== decision.expectedVersion) {
        throw new ConflictError("Story arc draft version is stale.", "STALE_VERSION");
      }

      // Preserve any human roadmap edits made while awaiting review, validating DAG integrity
      const dbRoadmap = await tx.storyArcs.listRoadmapItems(arc.id);
      validateRoadmapIntegrity(
        dbRoadmap.map((item) => ({
          id: item.id,
          sequence: item.sequence,
          dependencies: item.dependencies,
        })),
      );

      const nextVersion = arc.currentVersion + 1;
      const updated = await tx.storyArcs.updateWithVersion(arc.id, arc.currentVersion, {
        status: "approved",
        currentVersion: nextVersion,
      });
      if (!updated) {
        throw new ConflictError("Story arc version changed concurrently.", "STALE_VERSION");
      }

      const existingThreads = await tx.canonAndMemory.listPlotThreads(state.universeId, arc.id);
      const parsedEditedPlan = storyArcPlanSchema.safeParse(arc.plan);
      const effectivePlotThreads = parsedEditedPlan.success
        ? parsedEditedPlan.data.unresolvedPlotThreads
        : plan.unresolvedPlotThreads;
      const existingTitles = new Set(existingThreads.map((t) => t.title.toLowerCase()));
      for (const pt of effectivePlotThreads) {
        if (!existingTitles.has(pt.title.toLowerCase())) {
          await tx.canonAndMemory.createPlotThread({
            universeId: state.universeId,
            storyArcId: arc.id,
            title: pt.title,
            description: pt.description,
            status: pt.status,
            introducedByEpisodeId: null,
            resolvedByEpisodeId: null,
            metadata: pt.metadata,
          });
          existingTitles.add(pt.title.toLowerCase());
        }
      }

      await tx.storyArcs.createVersion({
        storyArcId: arc.id,
        version: nextVersion,
        snapshot: {
          name: updated.name,
          synopsis: updated.synopsis,
          plan: updated.plan,
          roadmapCount: dbRoadmap.length,
          status: "approved",
        },
        changeSummary: "Approved generated story arc canon",
      });

      await tx.auditLogs.create({
        userId: decision.userId,
        universeId: state.universeId,
        action: "ARC_WORKFLOW_APPROVED",
        entityType: "story_arc",
        entityId: arc.id,
        before: { status: arc.status, version: arc.currentVersion },
        after: { status: "approved", version: nextVersion },
        metadata: { runId: state.runId },
      });

      await tx.outbox.create({
        eventType: "MEMORY_INDEX_REQUESTED",
        aggregateType: "story_arc",
        aggregateId: arc.id,
        payload: {
          universeId: state.universeId,
          sourceType: "story_arc",
          sourceId: arc.id,
          sourceVersion: nextVersion,
        },
      });
    });

    return { status: "approved" as const };
  };

  // 14. indexArcMemory
  const indexArcMemory = async (state: ArcGraphState) => {
    await markNode(state.runId, "indexArcMemory");
    if (deps.onOutboxTriggered) {
      try {
        await deps.onOutboxTriggered();
        return { outboxQueued: true };
      } catch (err) {
        deps.logger.warn(
          { runId: state.runId, err: err instanceof Error ? err.message : String(err) },
          "arc_memory_outbox_trigger_deferred",
        );
        return { outboxQueued: false };
      }
    }
    return { outboxQueued: true };
  };

  return new StateGraph(ArcGraphAnnotation)
    .addNode("validateRequest", validateRequest)
    .addNode("loadCanonicalUniverse", loadCanonicalUniverse)
    .addNode("retrieveArcContext", retrieveArcContext)
    .addNode("planArcPremise", planArcPremise)
    .addNode("planCharacterJourneys", planCharacterJourneys)
    .addNode("planConflictsAndMysteries", planConflictsAndMysteries)
    .addNode("planMilestones", planMilestones)
    .addNode("generateEpisodeRoadmap", generateEpisodeRoadmap)
    .addNode("validateArcConsistency", validateArcConsistency)
    .addNode("reviseArcPlan", reviseArcPlan)
    .addNode("saveArcDraft", saveArcDraft)
    .addNode("awaitHumanReview", awaitHumanReview)
    .addNode("approveArc", approveArc)
    .addNode("indexArcMemory", indexArcMemory)
    .addEdge(START, "validateRequest")
    .addEdge("validateRequest", "loadCanonicalUniverse")
    .addEdge("loadCanonicalUniverse", "retrieveArcContext")
    .addEdge("retrieveArcContext", "planArcPremise")
    .addEdge("planArcPremise", "planCharacterJourneys")
    .addEdge("planCharacterJourneys", "planConflictsAndMysteries")
    .addEdge("planConflictsAndMysteries", "planMilestones")
    .addEdge("planMilestones", "generateEpisodeRoadmap")
    .addEdge("generateEpisodeRoadmap", "validateArcConsistency")
    .addConditionalEdges("validateArcConsistency", (state) => {
      const hasBlockers = state.validationIssues.some((i) => i.severity === "blocker");
      if (hasBlockers && state.revisionCount < maxRevisions) {
        return "reviseArcPlan";
      }
      return "saveArcDraft";
    })
    .addEdge("reviseArcPlan", "validateArcConsistency")
    .addEdge("saveArcDraft", "awaitHumanReview")
    .addConditionalEdges("awaitHumanReview", (state) => {
      if (state.reviewDecision?.decision === "approve") {
        return "approveArc";
      }
      return END;
    })
    .addEdge("approveArc", "indexArcMemory")
    .addEdge("indexArcMemory", END)
    .compile({ checkpointer: deps.checkpointer });
}

export class ArcWorkflowExecutor implements GenerationWorkflowExecutor {
  private readonly graph;

  constructor(private readonly deps: ArcWorkflowDeps) {
    this.graph = buildStoryArcGraph(deps);
  }

  async execute(params: {
    run: {
      id: string;
      userId: string;
      universeId: string;
      storyArcId: string | null;
      threadId: string;
      input: Record<string, unknown>;
    };
    action: "start" | "resume";
    resumeData?: Record<string, unknown>;
    logger: AppLogger;
  }) {
    if (!params.run.storyArcId) {
      throw new ValidationError("Story arc workflow requires GenerationRun.storyArcId.");
    }
    const storyArcId = params.run.storyArcId;

    return traceWorkflowExecution(
      {
        workflowType: "arc",
        graphName: "StoryArcGraph",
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
          const decision = arcHumanReviewDecisionSchema.parse(params.resumeData);
          const universe = await this.deps.repos.universes.findById(params.run.universeId);
          if (!universe || universe.ownerId !== decision.userId) {
            throw new ValidationError("Universe ownership validation failed during arc resume.");
          }
          const arc = await this.deps.repos.storyArcs.findById(storyArcId);
          if (!arc || arc.universeId !== params.run.universeId) {
            throw new NotFoundError("Story arc not found during resume.");
          }
          if (arc.currentVersion !== decision.expectedVersion) {
            throw new ConflictError("Story arc draft version is stale.", "STALE_VERSION");
          }
          output = await this.graph.invoke(new Command({ resume: decision }), config);
        } else {
          const request = arcCreationInputSchema.parse(params.run.input);
          output = await this.graph.invoke(
            {
              runId: params.run.id,
              userId: params.run.userId,
              universeId: params.run.universeId,
              storyArcId,
              request,
              revisionCount: 0,
              draftVersion: 1,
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
            promptVersion: "arc.workflow.v1",
            modelMetadata: {
              provider: this.deps.chatModel.providerName,
              model: this.deps.chatModel.modelName,
            },
            usage: {
              promptTokens: output.usage.promptTokens,
              completionTokens: output.usage.completionTokens,
              totalTokens: output.usage.totalTokens,
            },
          };
        }

        if (output.status === "rejected") {
          await this.deps.repos.auditLogs.create({
            userId: params.run.userId,
            universeId: params.run.universeId,
            action: "ARC_WORKFLOW_REJECTED",
            entityType: "story_arc",
            entityId: storyArcId,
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
            draftPlan: output.draftPlan,
            validationIssues: output.validationIssues,
            outboxQueued: output.outboxQueued,
          },
          promptVersion: "arc.workflow.v1",
          modelMetadata: {
            provider: this.deps.chatModel.providerName,
            model: this.deps.chatModel.modelName,
          },
          usage: {
            promptTokens: output.usage.promptTokens,
            completionTokens: output.usage.completionTokens,
            totalTokens: output.usage.totalTokens,
          },
        };
      },
    );
  }

  async restructureExistingArc(params: {
    universeId: string;
    currentPlan: StoryArcPlan;
    proposal: ArcRestructureProposal;
    creatorFeedback: string;
    existingEpisodes: EpisodeEntity[];
  }): Promise<{
    restructuredPlan: StoryArcPlan;
    validationIssues: ArcValidationIssue[];
    usedFallback: boolean;
  }> {
    const [universe, worldRules, locations, characters, relationshipsPage] = await Promise.all([
      this.deps.repos.universes.findById(params.universeId),
      this.deps.repos.worldRules.listByUniverse(params.universeId),
      this.deps.repos.locations.listByUniverse(params.universeId),
      this.deps.repos.characters.listAllByUniverse(params.universeId),
      this.deps.repos.relationships.listByUniverse(params.universeId, { limit: 100 }),
    ]);
    const validCharacterIds = new Set(characters.map((c) => c.id));
    let candidatePlan: StoryArcPlan | null = null;
    let usedFallback = false;

    try {
      const prompt = getPromptTemplate("arc.restructure.v1");
      const generated = await this.deps.chatModel.generateStructured({
        promptId: prompt.id,
        promptVersion: prompt.version,
        systemPrompt: prompt.systemPrompt,
        userPrompt: prompt.buildUserPrompt({
          operation: params.proposal.operation,
          parameters: params.proposal.parameters,
          creatorFeedback: params.creatorFeedback,
          currentPlan: params.currentPlan,
          existingEpisodes: params.existingEpisodes.map((ep) => ({
            id: ep.id,
            title: ep.title,
            status: ep.status,
            roadmapItemId: ep.roadmapItemId,
          })),
          canonicalUniverse: {
            name: universe?.name,
            tone: universe?.tone,
            worldRules: worldRules.slice(0, 8).map((r) => ({ id: r.id, title: r.title, description: r.description })),
            locations: locations.slice(0, 8).map((l) => ({ id: l.id, name: l.name })),
            characters: characters.slice(0, 12).map((c) => ({ id: c.id, name: c.name, role: c.role })),
            relationships: relationshipsPage.items.slice(0, 12).map((r) => ({
              sourceCharacterId: r.sourceCharacterId,
              targetCharacterId: r.targetCharacterId,
              type: r.relationshipType,
            })),
          },
        }),
        schema: storyArcPlanSchema.omit({ schemaVersion: true }),
        schemaName: "RestructuredStoryArcPlan",
        temperature: 0.4,
      });

      const remappedRoadmap = normalizeRoadmapIdsToUuids(
        remapRoadmapItemsForRestructure({
          currentItems: params.currentPlan.roadmap,
          proposal: params.proposal,
          suggestedItems: generated.data.roadmap,
        }),
      );

      candidatePlan = storyArcPlanSchema.parse({
        ...generated.data,
        schemaVersion: 1,
        roadmap: remappedRoadmap,
        narrativeStructure:
          generated.data.narrativeStructure ??
          params.currentPlan.narrativeStructure ?? {
            centralConflict: generated.data.centralConflict,
            dramaticQuestion: generated.data.mainDramaticQuestion,
            endingConcept: generated.data.endState,
            targetEpisodeCount: remappedRoadmap.length,
            subplots: [],
            foreshadowingAndPayoffs: [],
          },
      });
    } catch {
      usedFallback = true;
      const remappedRoadmap = normalizeRoadmapIdsToUuids(
        remapRoadmapItemsForRestructure({
          currentItems: params.currentPlan.roadmap,
          proposal: params.proposal,
        }),
      );
      const nextEndState =
        params.proposal.operation === "redesign_ending" &&
        params.proposal.parameters.endingDescription
          ? params.proposal.parameters.endingDescription
          : params.currentPlan.endState;
      const nextThreads =
        params.proposal.operation === "introduce_subplot" &&
        params.proposal.parameters.subplotTitle
          ? [
              ...params.currentPlan.unresolvedPlotThreads,
              {
                id: `subplot_${params.currentPlan.unresolvedPlotThreads.length + 1}`,
                title: params.proposal.parameters.subplotTitle,
                description:
                  params.proposal.parameters.subplotDescription ??
                  params.creatorFeedback.slice(0, 400),
                status: "active" as const,
                introducedByEpisodeId: null,
                resolvedByEpisodeId: null,
                metadata: params.proposal.parameters.characterId
                  ? { characterId: params.proposal.parameters.characterId }
                  : {},
              },
            ]
          : params.currentPlan.unresolvedPlotThreads;

      candidatePlan = storyArcPlanSchema.parse({
        ...params.currentPlan,
        schemaVersion: 1,
        endState: nextEndState,
        unresolvedPlotThreads: nextThreads,
        roadmap: remappedRoadmap,
        narrativeStructure: {
          ...(params.currentPlan.narrativeStructure ?? {
            subplots: [],
            foreshadowingAndPayoffs: [],
          }),
          centralConflict: params.currentPlan.centralConflict,
          dramaticQuestion: params.currentPlan.mainDramaticQuestion,
          endingConcept: nextEndState,
          targetEpisodeCount: remappedRoadmap.length,
        },
      });
    }

    const validationIssues = validateArcPlanDeterministic({
      plan: candidatePlan,
      validCharacterIds,
    });

    return {
      restructuredPlan: candidatePlan,
      validationIssues,
      usedFallback,
    };
  }
}

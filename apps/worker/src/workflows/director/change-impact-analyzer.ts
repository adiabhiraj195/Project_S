import { getPromptTemplate, type ChatModelProvider } from "@story-engine/ai";
import {
  changeImpactReportSchema,
  proposedChangeOperationSchema,
  storyChangePlanSchema,
  type ArtifactPatch,
  type ChangeImpactReport,
  type CreationArtifactType,
  type ProposedChangeOperation,
  type StoryChangePlan,
} from "@story-engine/contracts";
import {
  buildDeterministicImpactItems,
  classifyImpactReportScope,
  extractDeterministicStoryDependencies,
  findPatchDecisionViolations,
  traverseDownstreamDependencies,
  type DependencySeed,
} from "@story-engine/domain";
import { z } from "zod";
import type { CreativeContextPackage } from "./creative-context-builder.js";

export type ChangeExecutionMode =
  | "hypothetical_discussion_only"
  | "immediate_single_turn"
  | "propose_plan_first";

export interface ChangeImpactAnalysisOutcome {
  executionMode: ChangeExecutionMode;
  impactReport: ChangeImpactReport;
  decisionViolations: string[];
  proposedPlanDraft: Omit<StoryChangePlan, "id" | "sessionId" | "createdAt" | "updatedAt"> | null;
}

function inferChangedSeeds(params: {
  targetArtifactType: CreationArtifactType;
  requestedChangeText: string;
  patches?: ArtifactPatch[];
  context: CreativeContextPackage;
}): DependencySeed[] {
  const seeds: DependencySeed[] = [
    {
      type: params.targetArtifactType,
      id: params.targetArtifactType,
    },
  ];
  const lower = params.requestedChangeText.toLowerCase();

  const charContent = params.context.artifactsByType.character_collection?.content;
  if (charContent && Array.isArray(charContent.characters)) {
    for (const rawChar of charContent.characters) {
      if (!rawChar || typeof rawChar !== "object") continue;
      const char = rawChar as Record<string, unknown>;
      const id = typeof char.id === "string" ? char.id : "";
      const name = typeof char.name === "string" ? char.name : "";
      if (id && name && lower.includes(name.toLowerCase())) {
        seeds.push({ type: "character", id });
      }
    }
  }

  const worldContent = params.context.artifactsByType.world_foundation?.content;
  if (worldContent && Array.isArray(worldContent.worldRules)) {
    for (const rawRule of worldContent.worldRules) {
      if (!rawRule || typeof rawRule !== "object") continue;
      const rule = rawRule as Record<string, unknown>;
      const id = typeof rule.id === "string" ? rule.id : "";
      const name =
        typeof rule.title === "string"
          ? rule.title
          : typeof rule.name === "string"
            ? rule.name
            : "";
      if (id && name && lower.includes(name.toLowerCase())) {
        seeds.push({ type: "world_rule", id });
      }
    }
  }

  const roadmapContent = params.context.artifactsByType.episode_roadmap?.content;
  if (roadmapContent && Array.isArray(roadmapContent.items)) {
    for (const rawItem of roadmapContent.items) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const item = rawItem as Record<string, unknown>;
      const id = typeof item.id === "string" ? item.id : "";
      const title = typeof item.title === "string" ? item.title : "";
      const seq = typeof item.sequence === "number" ? item.sequence : null;
      if (
        id &&
        ((title && lower.includes(title.toLowerCase())) ||
          (seq !== null && new RegExp(`episode\\s*${seq}\\b`, "i").test(lower)))
      ) {
        seeds.push({ type: "episode_roadmap_item", id });
      }
    }
  }

  for (const patch of params.patches ?? []) {
    seeds.push({
      type: patch.targetArtifactType,
      id: patch.targetArtifactType,
      field: patch.path,
    });
  }

  return seeds;
}

function isArcMajorStructuralText(text: string): boolean {
  return /\b(merge episode|split episode|change episode count|expand to \d+|reduce to \d+|rebuild arc|restructure)\b/i.test(
    text,
  );
}

function isMajorStructuralText(text: string): boolean {
  return /\b(remove character|kill off|write out|delete character|change antagonist|swap antagonist|replace antagonist|rewrite ending|change the ending|new ending|change world rule|break the rule|rebuild the whole story|overhaul the premise|complete rewrite)\b/i.test(
    text,
  );
}

function isFoundationalConceptChangeText(text: string, targetSection?: string): boolean {
  const targetLower = (targetSection ?? "").toLowerCase();
  if (
    targetLower === "premise" ||
    targetLower === "protagonisthook" ||
    targetLower === "settinghook" ||
    targetLower === "centralconflict" ||
    targetLower === "centralmystery" ||
    targetLower === "genre"
  ) {
    return true;
  }
  return /\b(protagonist|main character|lead character|antagonist|central conflict|central mystery|premise|world rule|setting|genre|instead of a|swap out|rebuild the concept|change the ending|major shift)\b/i.test(
    text,
  );
}

function inferConceptCascadeImpactItems(params: {
  requestedChangeText: string;
  targetSection?: string;
  context: CreativeContextPackage;
}): ChangeImpactReport["impacts"] {
  const { requestedChangeText, targetSection, context } = params;
  const conceptArtifact = context.artifactsByType.story_concept;
  if (!conceptArtifact) return [];
  const lower = `${requestedChangeText} ${targetSection ?? ""}`.toLowerCase();
  const isProtagonistShift =
    /\b(protagonist|lead|detective|journalist|surgeon|antagonist)\b/.test(lower) ||
    lower.includes("protagonisthook");
  const isSettingOrGenreShift =
    /\b(setting|world|genre|era|city|planet|sci-fi|fantasy|historical)\b/.test(lower) ||
    lower.includes("settinghook");
  const isConflictOrMysteryShift =
    /\b(conflict|mystery|secret|conspiracy|villain|antagonist|premise|stakes)\b/.test(lower) ||
    lower.includes("centralconflict") ||
    lower.includes("centralmystery");

  const dependentSections: Array<{ field: string; reason: string; level: "must_revise" | "should_review" }> =
    [];
  if (isProtagonistShift) {
    dependentSections.push(
      {
        field: "protagonistHook",
        reason: "Primary protagonist identity and personal flaw/drive shift directly.",
        level: "must_revise",
      },
      {
        field: "logline",
        reason: "Logline must reflect the updated protagonist role without stale role references.",
        level: "must_revise",
      },
      {
        field: "premise",
        reason: "Core premise hinges on how the updated protagonist enters the story.",
        level: "must_revise",
      },
      {
        field: "centralConflict",
        reason: "Central conflict methods and antagonism must align with the protagonist's new role.",
        level: "should_review",
      },
      {
        field: "episode1Hook",
        reason: "Opening hook scene and inciting incident depend on the updated protagonist.",
        level: "must_revise",
      },
    );
  }
  if (isSettingOrGenreShift) {
    dependentSections.push(
      {
        field: "settingHook",
        reason: "Setting atmosphere and world rules must match the updated direction.",
        level: "must_revise",
      },
      {
        field: "premise",
        reason: "Premise causal logic and constraints depend on the setting and genre.",
        level: "should_review",
      },
      {
        field: "episode1Hook",
        reason: "Episode 1 opening imagery and social rules depend on setting shifts.",
        level: "should_review",
      },
    );
  }
  if (isConflictOrMysteryShift) {
    dependentSections.push(
      {
        field: "centralConflict",
        reason: "Core dramatic opposition and conflict framing update directly.",
        level: "must_revise",
      },
      {
        field: "stakes",
        reason: "Personal and external stakes must escalate meaningfully from the revised conflict.",
        level: "should_review",
      },
      {
        field: "episode1Hook",
        reason: "Opening hook sets up the revised central question or conflict.",
        level: "should_review",
      },
    );
  }

  const deduped = new Map<string, ChangeImpactReport["impacts"][number]>();
  for (const dep of dependentSections) {
    if (!deduped.has(dep.field)) {
      deduped.set(dep.field, {
        targetArtifactType: "story_concept",
        targetPath: dep.field,
        targetTitle: `Story Concept · ${dep.field}`,
        classification: dep.level,
        reason: dep.reason,
        preservesApprovedCanon: conceptArtifact.status !== "approved",
      });
    }
  }
  if (context.artifactsByType.universe_creation_brief) {
    deduped.set("universe_creation_brief", {
      targetArtifactType: "universe_creation_brief",
      targetTitle: context.artifactsByType.universe_creation_brief.title,
      classification: "must_revise",
      reason: "Existing Universe Creation Brief is built on the prior concept revision and must be regenerated/reconciled.",
      preservesApprovedCanon: false,
    });
  }
  return Array.from(deduped.values());
}

export class ChangeImpactAnalyzer {
  constructor(private readonly chatProvider: ChatModelProvider) {}

  async analyzeChangeImpact(input: {
    context: CreativeContextPackage;
    requestedChangeText: string;
    targetArtifactType: CreationArtifactType;
    targetSection?: string;
    patches?: ArtifactPatch[];
    isHypothetical?: boolean;
    hasExplicitExecutionIntent?: boolean;
  }): Promise<ChangeImpactAnalysisOutcome> {
    const {
      context,
      requestedChangeText,
      targetArtifactType,
      targetSection,
      patches = [],
      isHypothetical = false,
      hasExplicitExecutionIntent = true,
    } = input;

    const latestArtifacts = Object.values(context.artifactsByType).filter(
      (a): a is NonNullable<typeof a> => Boolean(a),
    );
    const derivedDeps = extractDeterministicStoryDependencies({
      stage: context.stage,
      artifacts: latestArtifacts,
      decisions: context.decisions.all,
    });
    const combinedDeps = [
      ...context.storyDependencies,
      ...derivedDeps.map((d, idx) => ({
        ...d,
        id: `derived_${idx}`,
        sessionId: context.session.id,
        sourceField: d.sourceField ?? "",
        targetField: d.targetField ?? "",
        provenance: d.provenance ?? ("deterministic" as const),
        confidence: d.confidence ?? 1,
        status: d.status ?? ("active" as const),
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
    ];

    const seeds = inferChangedSeeds({
      targetArtifactType,
      requestedChangeText,
      patches,
      context,
    });
    const downstream = traverseDownstreamDependencies(combinedDeps, seeds);
    const deterministic = buildDeterministicImpactItems({
      downstreamNodes: downstream,
      artifacts: latestArtifacts,
      rejectedDecisions: context.decisions.userRejected,
    });

    const decisionViolations =
      patches.length > 0
        ? findPatchDecisionViolations({
            patches,
            decisions: context.decisions.all,
            userFeedbackText: requestedChangeText,
            targetSection,
          })
        : [];

    const approvedEpisodeWarnings = context.relevantEpisodes
      .filter((ep) => ep.status === "approved" || ep.status === "published")
      .map(
        (ep) =>
          `Approved episode "${ep.title}" (${ep.status}) exists and must not be silently overwritten.`,
      );

    const conceptCascadeImpacts =
      targetArtifactType === "story_concept"
        ? inferConceptCascadeImpactItems({
            requestedChangeText,
            ...(targetSection !== undefined ? { targetSection } : {}),
            context,
          })
        : [];

    let impacts = [...deterministic.impacts];
    for (const ci of conceptCascadeImpacts) {
      if (
        !impacts.some(
          (existing) =>
            existing.targetArtifactType === ci.targetArtifactType &&
            existing.targetPath === ci.targetPath,
        )
      ) {
        impacts.push(ci);
      }
    }
    let canonConflicts = [...decisionViolations];

    const hasDownstreamCanonArtifacts = Boolean(
      context.artifactsByType.world_foundation ||
        context.artifactsByType.character_collection ||
        context.artifactsByType.story_arc ||
        context.artifactsByType.episode_roadmap ||
        context.artifactsByType.episode_draft ||
        context.artifactsByType.universe_creation_brief ||
        context.artifactsByType.story_concept?.status === "approved",
    );
    const isConceptFoundationalPivot =
      targetArtifactType === "story_concept" &&
      isFoundationalConceptChangeText(requestedChangeText, targetSection);

    if (
      hasDownstreamCanonArtifacts ||
      isMajorStructuralText(requestedChangeText) ||
      (isArcMajorStructuralText(requestedChangeText) && Boolean(context.artifactsByType.story_arc)) ||
      isConceptFoundationalPivot
    ) {
      try {
        const prompt = getPromptTemplate("director.impact-analyzer.v1");
        const llmImpact = await this.chatProvider.generateStructured({
          promptId: prompt.id,
          promptVersion: prompt.version,
          systemPrompt: prompt.systemPrompt,
          userPrompt: prompt.buildUserPrompt({
            requestedChangeText,
            targetArtifactType,
            targetSection,
            deterministicImpacts: impacts,
            approvedDecisions: context.decisions.userEstablishedOrApproved.map((d) => ({
              topic: d.topic,
              value: d.value,
            })),
            rejectedDecisions: context.decisions.userRejected.map((d) => ({
              topic: d.topic,
              value: d.value,
            })),
            approvedEpisodes: context.relevantEpisodes,
            artifactsSummary: latestArtifacts.map((a) => ({
              artifactType: a.artifactType,
              status: a.status,
              revision: a.revision,
              title: a.title,
            })),
          }),
          schema: changeImpactReportSchema,
          schemaName: "ChangeImpactReport",
          temperature: 0.2,
        });
        if (llmImpact.data.impacts.length > 0) {
          impacts = llmImpact.data.impacts;
        }
        canonConflicts = Array.from(
          new Set([...canonConflicts, ...llmImpact.data.canonConflicts]),
        );
      } catch {
        // Fallback deterministically when test providers do not queue director.impact-analyzer.v1.
      }
    }

    const baseScope = classifyImpactReportScope({
      impacts,
      canonConflicts,
      approvedEpisodeWarnings,
    });
    const isMultiPillarStructuralConceptChange =
      isMajorStructuralText(requestedChangeText) ||
      (isArcMajorStructuralText(requestedChangeText) && hasDownstreamCanonArtifacts) ||
      (isConceptFoundationalPivot &&
        impacts.filter((i) => i.classification === "must_revise").length >= 3 &&
        hasDownstreamCanonArtifacts);
    const scope =
      isMultiPillarStructuralConceptChange
        ? "major_structural"
        : isConceptFoundationalPivot && !hasDownstreamCanonArtifacts && canonConflicts.length === 0
          ? "moderate_revision"
          : targetArtifactType === "story_concept" &&
              !hasDownstreamCanonArtifacts &&
              canonConflicts.length === 0
            ? "minor_surgical"
            : baseScope;

    const requiresConfirmation =
      isHypothetical ||
      canonConflicts.length > 0 ||
      approvedEpisodeWarnings.length > 0 ||
      scope === "major_structural" ||
      (scope === "moderate_revision" && hasDownstreamCanonArtifacts && !hasExplicitExecutionIntent);

    const impactReport = changeImpactReportSchema.parse({
      requestedChangeSummary: requestedChangeText.slice(0, 1450),
      scope,
      impacts,
      canonConflicts,
      rejectedDirectionConflicts: deterministic.rejectedConflicts,
      approvedEpisodeWarnings,
      requiresConfirmation,
    });

    if (isHypothetical) {
      return {
        executionMode: "hypothetical_discussion_only",
        impactReport,
        decisionViolations,
        proposedPlanDraft: null,
      };
    }

    if (!requiresConfirmation && hasExplicitExecutionIntent) {
      return {
        executionMode: "immediate_single_turn",
        impactReport,
        decisionViolations,
        proposedPlanDraft: null,
      };
    }

    const planDraft = await this.buildProposedChangePlanDraft({
      context,
      requestedChangeText,
      targetArtifactType,
      impactReport,
      patches,
    });

    return {
      executionMode: "propose_plan_first",
      impactReport,
      decisionViolations,
      proposedPlanDraft: planDraft,
    };
  }

  private async buildProposedChangePlanDraft(input: {
    context: CreativeContextPackage;
    requestedChangeText: string;
    targetArtifactType: CreationArtifactType;
    impactReport: ChangeImpactReport;
    patches: ArtifactPatch[];
  }): Promise<Omit<StoryChangePlan, "id" | "sessionId" | "createdAt" | "updatedAt">> {
    try {
      const prompt = getPromptTemplate("director.change-planner.v1");
      const result = await this.chatProvider.generateStructured({
        promptId: prompt.id,
        promptVersion: prompt.version,
        systemPrompt: prompt.systemPrompt,
        userPrompt: prompt.buildUserPrompt({
          requestedChangeText: input.requestedChangeText,
          targetArtifactType: input.targetArtifactType,
          impactReport: input.impactReport,
          patches: input.patches,
        }),
        schema: z.object({
          title: z.string().trim().min(1).max(240),
          summary: z.string().trim().min(1).max(2000),
          creativeRationale: z.string().trim().min(1).max(2000),
          tradeoffs: z.array(z.string().trim().min(1).max(500)).default([]),
          operations: z.array(proposedChangeOperationSchema).min(1),
        }),
        schemaName: "ProposedStoryChangePlanDraft",
        temperature: 0.3,
      });

      return storyChangePlanSchema
        .omit({ id: true, sessionId: true, createdAt: true, updatedAt: true })
        .parse({
          title: result.data.title,
          summary: result.data.summary,
          creativeRationale: result.data.creativeRationale,
          tradeoffs: result.data.tradeoffs,
          scope: input.impactReport.scope,
          status: "proposed",
          impactReport: input.impactReport,
          operations: result.data.operations,
        });
    } catch {
      const ops: ProposedChangeOperation[] = [];
      if (input.patches.length > 0) {
        ops.push({
          stepIndex: 0,
          operationType: "patch_artifact",
          targetArtifactType: input.targetArtifactType,
          description: `Update ${input.targetArtifactType.replace(/_/g, " ")} per requested direction.`,
          patches: input.patches,
          executionOrder: 1,
          executed: false,
        });
      }
      for (const imp of input.impactReport.impacts) {
        if (imp.targetArtifactType === input.targetArtifactType && ops.length > 0) continue;
        if (imp.classification === "unaffected") continue;
        ops.push({
          stepIndex: ops.length,
          operationType: imp.preservesApprovedCanon ? "regenerate_artifact" : "flag_episode_review",
          targetArtifactType: imp.targetArtifactType,
          targetEntityId: imp.targetEntityId,
          description: `${imp.classification.replace(/_/g, " ")}: ${imp.reason}`,
          patches: [],
          executionOrder: ops.length + 1,
          executed: false,
        });
      }
      if (ops.length === 0) {
        ops.push({
          stepIndex: 0,
          operationType: "patch_artifact",
          targetArtifactType: input.targetArtifactType,
          description: input.requestedChangeText.slice(0, 900),
          patches: [],
          executionOrder: 1,
          executed: false,
        });
      }

      return {
        title: `Change Plan: ${input.requestedChangeText.slice(0, 120)}`,
        summary: `This ${input.impactReport.scope.replace(/_/g, " ")} update affects ${Math.max(1, input.impactReport.impacts.length)} linked story area(s) and preserves existing approved canon until confirmed.`,
        creativeRationale:
          "Coordinating downstream dependencies together prevents broken character motivations, dangling clues, and continuity contradictions.",
        tradeoffs: [
          ...(input.impactReport.approvedEpisodeWarnings.length > 0
            ? ["Existing approved episodes will be preserved and flagged for manual review rather than overwritten."]
            : ["Requires updating linked downstream artifacts to stay coherent."]),
        ],
        scope: input.impactReport.scope,
        status: "proposed",
        impactReport: input.impactReport,
        operations: ops,
      };
    }
  }
}

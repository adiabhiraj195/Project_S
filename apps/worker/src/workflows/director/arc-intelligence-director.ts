import {
  arcRestructureProposalSchema,
  episodeRoadmapArtifactSchema,
  storyArcArtifactSchema,
  storyArcPlanSchema,
  type ArcRestructureOperationType,
  type ArcRestructureProposal,
  type StoryArcPlan,
} from "@story-engine/contracts";
import {
  analyzeArcStructuralHealth,
  computeEpisodeImpactForArcChange,
  type EpisodeEntity,
} from "@story-engine/domain";
import type { ArcWorkflowExecutor } from "../arc-workflow.js";
import type { CreativeContextPackage } from "./creative-context-builder.js";

function parseEpisodeCountTarget(text: string): number | undefined {
  const match = text.match(/\b(\d{1,2})\s*(?:episodes?|chapters?|parts?)\b/i);
  if (!match?.[1]) return undefined;
  const count = Number(match[1]);
  return Number.isInteger(count) && count >= 1 && count <= 30 ? count : undefined;
}

function findMentionedEpisodeIds(
  text: string,
  roadmapItems: Array<{ id: string; sequence: number; title: string }>,
): string[] {
  const lower = text.toLowerCase();
  const ids: string[] = [];
  const epNumbers = Array.from(lower.matchAll(/\bepisode\s*(\d{1,2})\b/g)).map((m) =>
    Number(m[1]),
  );
  for (const seq of epNumbers) {
    const match = roadmapItems.find((it) => it.sequence === seq);
    if (match && !ids.includes(match.id)) ids.push(match.id);
  }
  for (const item of roadmapItems) {
    if (item.title.length >= 4 && lower.includes(item.title.toLowerCase()) && !ids.includes(item.id)) {
      ids.push(item.id);
    }
  }
  return ids;
}

export function inferArcRestructureRequest(params: {
  messageText: string;
  currentPlan: StoryArcPlan;
}): {
  operation: ArcRestructureOperationType;
  parameters: ArcRestructureProposal["parameters"];
} {
  const lower = params.messageText.toLowerCase();
  const roadmap = params.currentPlan.roadmap;
  const mentionedIds = findMentionedEpisodeIds(params.messageText, roadmap);
  const countTarget = parseEpisodeCountTarget(params.messageText);

  if (/\bmerge\b/.test(lower)) {
    const pair = mentionedIds.length >= 2 ? mentionedIds : roadmap.slice(-2).map((r) => r.id);
    return {
      operation: "merge_episodes",
      parameters: { sourceEpisodeIds: pair, rationale: params.messageText.slice(0, 500) },
    };
  }
  if (/\bsplit\b/.test(lower)) {
    const targetId = mentionedIds[0] ?? roadmap[Math.floor(roadmap.length / 2)]?.id;
    return {
      operation: "split_episode",
      parameters: {
        ...(targetId ? { targetEpisodeId: targetId } : {}),
        eventSummary: params.messageText.slice(0, 500),
      },
    };
  }
  if (typeof countTarget === "number" && countTarget > roadmap.length) {
    return {
      operation: "expand_episode_count",
      parameters: { targetEpisodeCount: countTarget, eventSummary: params.messageText.slice(0, 500) },
    };
  }
  if (typeof countTarget === "number" && countTarget < roadmap.length) {
    return {
      operation: "reduce_episode_count",
      parameters: { targetEpisodeCount: countTarget, rationale: params.messageText.slice(0, 500) },
    };
  }
  if (/\b(expand|longer|add episodes?|more episodes?)\b/.test(lower)) {
    return {
      operation: "expand_episode_count",
      parameters: {
        targetEpisodeCount: Math.min(30, roadmap.length + 2),
        eventSummary: params.messageText.slice(0, 500),
      },
    };
  }
  if (/\b(shorten|tighten|fewer episodes?|condense)\b/.test(lower) && roadmap.length > 2) {
    return {
      operation: "reduce_episode_count",
      parameters: {
        targetEpisodeCount: Math.max(2, roadmap.length - 1),
        rationale: params.messageText.slice(0, 500),
      },
    };
  }
  if (/\b(ending|finale|finish|resolution)\b/.test(lower)) {
    return {
      operation: "redesign_ending",
      parameters: {
        endingDescription: params.messageText.slice(0, 1200),
        turningPointFocus: "resolution",
      },
    };
  }
  if (/\bmidpoint\b/.test(lower)) {
    return {
      operation: "change_midpoint",
      parameters: {
        turningPointFocus: "midpoint",
        eventSummary: params.messageText.slice(0, 800),
      },
    };
  }
  if (/\bclimax\b/.test(lower)) {
    return {
      operation: "change_climax",
      parameters: {
        turningPointFocus: "climax",
        eventSummary: params.messageText.slice(0, 800),
      },
    };
  }
  if (/\bsubplot\b/.test(lower)) {
    if (/\b(resolve|close|end|wrap up)\b/.test(lower)) {
      return {
        operation: "resolve_subplot",
        parameters: {
          subplotDescription: params.messageText.slice(0, 800),
        },
      };
    }
    return {
      operation: "introduce_subplot",
      parameters: {
        subplotTitle: "New Subplot",
        subplotDescription: params.messageText.slice(0, 800),
      },
    };
  }
  if (/\b(reorder|swap|move episode)\b/.test(lower)) {
    return {
      operation: "reorder_episodes",
      parameters: {
        sourceEpisodeIds: mentionedIds,
        rationale: params.messageText.slice(0, 500),
      },
    };
  }

  return {
    operation: "redistribute_events",
    parameters: {
      sourceEpisodeIds: mentionedIds,
      eventSummary: params.messageText.slice(0, 800),
    },
  };
}

export class ArcIntelligenceDirector {
  constructor(private readonly arcExecutor: ArcWorkflowExecutor) {}

  extractCurrentArcPlan(context: CreativeContextPackage): StoryArcPlan | null {
    const arcArtifact = context.artifactsByType.story_arc;
    const roadmapArtifact = context.artifactsByType.episode_roadmap;
    if (!arcArtifact || !roadmapArtifact) {
      return null;
    }
    const arc = storyArcArtifactSchema.parse(arcArtifact.content);
    const roadmap = episodeRoadmapArtifactSchema.parse(roadmapArtifact.content);
    return storyArcPlanSchema.parse({
      schemaVersion: 1,
      name: arc.name,
      synopsis: arc.synopsis,
      centralConflict: arc.centralConflict,
      theme: arc.theme,
      tone: arc.tone,
      stakes: arc.stakes,
      mainDramaticQuestion: arc.mainDramaticQuestion,
      primaryAntagonists: arc.primaryAntagonists,
      secondaryAntagonists: arc.secondaryAntagonists,
      beginningState: arc.beginningState,
      middleState: arc.middleState,
      endState: arc.endState,
      phases: arc.phases,
      characterJourneys: arc.characterJourneys,
      milestones: arc.milestones,
      majorRevelations: arc.majorRevelations,
      unresolvedPlotThreads: arc.unresolvedPlotThreads,
      roadmap: roadmap.items,
      ...(arc.narrativeStructure ? { narrativeStructure: arc.narrativeStructure } : {}),
    });
  }

  evaluateStructuralHealth(context: CreativeContextPackage) {
    const plan = this.extractCurrentArcPlan(context);
    if (!plan) return null;
    return analyzeArcStructuralHealth({
      storyArc: plan,
      roadmapItems: plan.roadmap,
    });
  }

  buildRestructureProposal(input: {
    currentPlan: StoryArcPlan;
    messageText: string;
    existingEpisodes: EpisodeEntity[];
  }): ArcRestructureProposal {
    const inferred = inferArcRestructureRequest({
      messageText: input.messageText,
      currentPlan: input.currentPlan,
    });

    const impact = computeEpisodeImpactForArcChange({
      operation: inferred.operation,
      parameters: inferred.parameters,
      roadmapItems: input.currentPlan.roadmap,
      existingEpisodes: input.existingEpisodes,
    });

    const afterCount =
      inferred.operation === "expand_episode_count" || inferred.operation === "reduce_episode_count"
        ? (inferred.parameters.targetEpisodeCount ?? input.currentPlan.roadmap.length)
        : inferred.operation === "split_episode"
          ? input.currentPlan.roadmap.length + 1
          : inferred.operation === "merge_episodes"
            ? Math.max(
                1,
                input.currentPlan.roadmap.length -
                  Math.max(1, (inferred.parameters.sourceEpisodeIds?.length ?? 2) - 1),
              )
            : input.currentPlan.roadmap.length;

    return arcRestructureProposalSchema.parse({
      operation: inferred.operation,
      summary: `Restructure "${input.currentPlan.name}" (${inferred.operation.replace(/_/g, " ")}) from ${input.currentPlan.roadmap.length} to ${afterCount} episode(s).`,
      creativeReasoning:
        impact.protectedWarnings.length > 0
          ? `Adjusts arc structure while protecting already-approved episodes (${impact.protectedWarnings.join(" ")}).`
          : `Realigns phases, turning points, dependencies, and setups cleanly around "${input.messageText.slice(0, 120)}".`,
      tradeoffs: [
        ...(afterCount !== input.currentPlan.roadmap.length
          ? [`Shifts overall season cadence from ${input.currentPlan.roadmap.length} to ${afterCount} episodes.`]
          : []),
        ...(impact.protectedWarnings.length > 0
          ? ["Approved/published episodes will stay intact and be flagged for explicit review."]
          : []),
      ],
      parameters: inferred.parameters,
      beforeEpisodeCount: input.currentPlan.roadmap.length,
      afterEpisodeCount: afterCount,
      episodeImpacts: impact.episodeImpacts,
      preservesApprovedEpisodes: impact.preservesApprovedEpisodes,
      requiresUserConfirmation: true,
    });
  }

  async generateRestructuredPlan(input: {
    universeId: string;
    currentPlan: StoryArcPlan;
    proposal: ArcRestructureProposal;
    creatorFeedback: string;
    existingEpisodes: EpisodeEntity[];
  }) {
    return this.arcExecutor.restructureExistingArc({
      universeId: input.universeId,
      currentPlan: input.currentPlan,
      proposal: input.proposal,
      creatorFeedback: input.creatorFeedback,
      existingEpisodes: input.existingEpisodes,
    });
  }
}

import type {
  AffectedEpisodeImpact,
  ArcRestructureProposal,
  EpisodeRoadmapItemContract,
  StoryArcPlan,
} from "@story-engine/contracts";
import type { EpisodeEntity } from "../repositories.js";
import { validateRoadmapIntegrity } from "./roadmap-rules.js";

const PROTECTED_EPISODE_STATUSES = new Set(["approved", "published"]);

export function isProtectedEpisodeStatus(status: string | undefined | null): boolean {
  return Boolean(status && PROTECTED_EPISODE_STATUSES.has(status));
}

export interface ArcStructuralHealthReport {
  healthy: boolean;
  warnings: string[];
  recommendedOperations: Array<ArcRestructureProposal["operation"]>;
}

export function analyzeArcStructuralHealth(input: {
  storyArc: Partial<StoryArcPlan>;
  roadmapItems: EpisodeRoadmapItemContract[];
}): ArcStructuralHealthReport {
  const warnings: string[] = [];
  const recommendedOperations = new Set<ArcRestructureProposal["operation"]>();
  const items = [...input.roadmapItems].sort((a, b) => a.sequence - b.sequence);

  try {
    validateRoadmapIntegrity(items);
  } catch (err) {
    warnings.push(err instanceof Error ? err.message : String(err));
    recommendedOperations.add("reorder_episodes");
  }

  if (!input.storyArc.endState || input.storyArc.endState.trim().length < 15) {
    warnings.push("Story arc lacks a clearly articulated end state or resolution payoff.");
    recommendedOperations.add("redesign_ending");
  }

  if ((input.storyArc.milestones ?? []).length < 2 && items.length >= 4) {
    warnings.push("Multi-episode arc needs distinct midpoint and climax turning points.");
    recommendedOperations.add("change_midpoint");
    recommendedOperations.add("change_climax");
  }

  if ((input.storyArc.unresolvedPlotThreads ?? []).length === 0 && items.length >= 5) {
    warnings.push("Longer arc lacks tracked subplots or secondary threads to sustain tension.");
    recommendedOperations.add("introduce_subplot");
  }

  const thinEpisodes = items.filter(
    (item) => item.premise.trim().length < 25 || item.expectedPayoff.trim().length < 10,
  );
  if (thinEpisodes.length >= 2 && items.length > 4) {
    warnings.push(
      `Several episodes (${thinEpisodes.map((e) => `#${e.sequence}`).join(", ")}) look padded and could be merged for stronger pacing.`,
    );
    recommendedOperations.add("merge_episodes");
  }

  const overloadedEpisodes = items.filter((item) => item.requiredSetup.length >= 4);
  if (overloadedEpisodes.length > 0) {
    warnings.push(
      `Episode ${overloadedEpisodes[0]?.sequence} carries heavy setup requirements and may benefit from splitting or redistributing events.`,
    );
    recommendedOperations.add("redistribute_events");
  }

  return {
    healthy: warnings.length === 0,
    warnings,
    recommendedOperations: Array.from(recommendedOperations),
  };
}

export function computeEpisodeImpactForArcChange(input: {
  operation: ArcRestructureProposal["operation"];
  parameters: ArcRestructureProposal["parameters"];
  roadmapItems: EpisodeRoadmapItemContract[];
  existingEpisodes: EpisodeEntity[];
}): {
  episodeImpacts: AffectedEpisodeImpact[];
  preservesApprovedEpisodes: boolean;
  protectedWarnings: string[];
} {
  const sortedItems = [...input.roadmapItems].sort((a, b) => a.sequence - b.sequence);
  const episodeByRoadmapId = new Map<string, EpisodeEntity>();

  for (const ep of input.existingEpisodes) {
    if (ep.roadmapItemId) {
      episodeByRoadmapId.set(ep.roadmapItemId, ep);
    }
  }

  const total = sortedItems.length;
  const sourceIds = new Set(input.parameters.sourceEpisodeIds ?? []);
  const targetId = input.parameters.targetEpisodeId;
  const targetCharId = input.parameters.characterId;
  const targetCount = input.parameters.targetEpisodeCount;

  const protectedWarnings: string[] = [];
  const episodeImpacts: AffectedEpisodeImpact[] = [];

  for (let i = 0; i < sortedItems.length; i += 1) {
    const item = sortedItems[i];
    if (!item) continue;
    const linkedEpisode = episodeByRoadmapId.get(item.id) ?? null;
    const existingStatus = linkedEpisode?.status ?? item.status;
    const isProtected = isProtectedEpisodeStatus(linkedEpisode?.status);

    let impactClassification: AffectedEpisodeImpact["impactClassification"] = "unaffected";
    let actionTaken: AffectedEpisodeImpact["actionTaken"] = "preserved";
    let reason = "Episode aligns with updated arc structure.";

    if (input.operation === "merge_episodes") {
      const ids = input.parameters.sourceEpisodeIds ?? [];
      if (ids.includes(item.id)) {
        const isPrimaryKeep = ids[0] === item.id;
        if (isProtected) {
          impactClassification = "conflicting";
          actionTaken = "flagged_for_review";
          reason = `Episode ${item.sequence} ("${item.title}") is ${existingStatus}; merging requires explicit creator review rather than silent overwrite.`;
          protectedWarnings.push(reason);
        } else {
          impactClassification = "must_revise";
          actionTaken = isPrimaryKeep ? "merged" : "removed";
          reason = isPrimaryKeep
            ? `Primary destination episode absorbing merged story beats.`
            : `Episode beats consolidated into earlier merged episode.`;
        }
      } else if (sourceIds.size > 0) {
        const minSeq = Math.min(
          ...sortedItems.filter((it) => sourceIds.has(it.id)).map((it) => it.sequence),
        );
        if (item.sequence > minSeq) {
          impactClassification = "should_review";
          actionTaken = isProtected ? "flagged_for_review" : "updated";
          reason = "Subsequent episode sequence and dependencies renumbered after merge.";
        }
      }
    } else if (input.operation === "split_episode") {
      if (item.id === targetId || sourceIds.has(item.id)) {
        if (isProtected) {
          impactClassification = "conflicting";
          actionTaken = "flagged_for_review";
          reason = `Episode ${item.sequence} is already ${existingStatus}; splitting creates a follow-up installment and flags existing content for review.`;
          protectedWarnings.push(reason);
        } else {
          impactClassification = "must_revise";
          actionTaken = "split";
          reason = "Episode objective and beats split across two sequential episodes.";
        }
      } else {
        const splitTarget = sortedItems.find((it) => it.id === targetId || sourceIds.has(it.id));
        if (splitTarget && item.sequence > splitTarget.sequence) {
          impactClassification = "should_review";
          actionTaken = isProtected ? "flagged_for_review" : "updated";
          reason = "Sequence shifted and prerequisite dependency updated after split.";
        }
      }
    } else if (input.operation === "reduce_episode_count" && typeof targetCount === "number") {
      if (item.sequence > targetCount) {
        if (isProtected) {
          impactClassification = "conflicting";
          actionTaken = "flagged_for_review";
          reason = `Episode ${item.sequence} is ${existingStatus} and cannot be silently dropped when reducing to ${targetCount} episodes.`;
          protectedWarnings.push(reason);
        } else {
          impactClassification = "must_revise";
          actionTaken = "removed";
          reason = `Folded into earlier episodes to achieve ${targetCount}-episode pacing.`;
        }
      } else if (item.sequence >= Math.max(1, targetCount - 1)) {
        impactClassification = isProtected ? "should_review" : "must_revise";
        actionTaken = isProtected ? "flagged_for_review" : "updated";
        reason = "Pacing and climax/payoff compressed to absorb reduced episode count.";
      }
    } else if (input.operation === "expand_episode_count") {
      if (i >= Math.floor(total * 0.5)) {
        impactClassification = isProtected ? "should_review" : "may_revise";
        actionTaken = isProtected ? "preserved" : "updated";
        reason = "Pacing expanded in later episodes to give room for breathing room and setups.";
      }
    } else if (input.operation === "redesign_ending" || input.operation === "change_climax") {
      const threshold = Math.max(1, Math.ceil(total * 0.65));
      if (item.sequence >= threshold || i === total - 1) {
        impactClassification = isProtected ? "conflicting" : "must_revise";
        actionTaken = isProtected ? "flagged_for_review" : "updated";
        reason = "Directly shapes the climax or ending resolution and must reflect the new direction.";
        if (isProtected) {
          protectedWarnings.push(
            `Approved/published Episode ${item.sequence} ("${item.title}") is impacted by ending/climax changes and flagged for manual revision.`,
          );
        }
      } else {
        impactClassification = "should_review";
        actionTaken = "preserved";
        reason = "Earlier setups should be checked for alignment with the redesigned ending.";
      }
    } else if (input.operation === "change_midpoint") {
      const midStart = Math.max(1, Math.floor(total * 0.35));
      const midEnd = Math.min(total, Math.ceil(total * 0.75));
      if (item.sequence >= midStart && item.sequence <= midEnd) {
        impactClassification = isProtected ? "conflicting" : "must_revise";
        actionTaken = isProtected ? "flagged_for_review" : "updated";
        reason = "Covers or directly follows the revised midpoint reversal.";
        if (isProtected) {
          protectedWarnings.push(
            `Approved/published Episode ${item.sequence} falls inside the revised midpoint window.`,
          );
        }
      }
    } else if (input.operation === "change_character_arc" && targetCharId) {
      if (item.focusCharacterIds.includes(targetCharId)) {
        impactClassification = isProtected ? "should_review" : "must_revise";
        actionTaken = isProtected ? "flagged_for_review" : "updated";
        reason = "Features the character whose arc is being reshaped.";
      }
    } else if (
      input.operation === "introduce_subplot" ||
      input.operation === "resolve_subplot" ||
      input.operation === "redistribute_events" ||
      input.operation === "reorder_episodes"
    ) {
      const explicitlyTargeted =
        item.id === targetId ||
        sourceIds.has(item.id) ||
        (input.operation === "resolve_subplot" && i === total - 1);
      if (explicitlyTargeted) {
        impactClassification = isProtected ? "should_review" : "must_revise";
        actionTaken = isProtected ? "flagged_for_review" : "updated";
        reason = "Directly targeted by subplot or event redistribution.";
      }
    }

    episodeImpacts.push({
      episodeId: linkedEpisode?.id,
      roadmapItemId: item.id,
      sequence: item.sequence,
      title: item.title,
      existingStatus,
      impactClassification,
      actionTaken,
      reason,
    });
  }

  if (
    input.operation === "expand_episode_count" &&
    typeof targetCount === "number" &&
    targetCount > total
  ) {
    for (let seq = total + 1; seq <= targetCount; seq += 1) {
      episodeImpacts.push({
        roadmapItemId: `ep_${seq}`,
        sequence: seq,
        title: `Episode ${seq} (New)`,
        existingStatus: "planned",
        impactClassification: "must_revise",
        actionTaken: "added",
        reason: `New episode added to expand arc from ${total} to ${targetCount} episodes.`,
      });
    }
  } else if (input.operation === "split_episode" && targetId) {
    const splitTarget = sortedItems.find((it) => it.id === targetId);
    if (splitTarget) {
      episodeImpacts.push({
        roadmapItemId: `${splitTarget.id}_part2`,
        sequence: splitTarget.sequence + 1,
        title: `${splitTarget.title} — Part II`,
        existingStatus: "planned",
        impactClassification: "must_revise",
        actionTaken: "added",
        reason: `Second installment created from splitting Episode ${splitTarget.sequence}.`,
      });
    }
  }

  const preservesApprovedEpisodes = !episodeImpacts.some(
    (impact) =>
      isProtectedEpisodeStatus(impact.existingStatus) &&
      (impact.actionTaken === "removed" || impact.actionTaken === "merged"),
  );

  return {
    episodeImpacts,
    preservesApprovedEpisodes,
    protectedWarnings,
  };
}

function makeUniqueRoadmapId(baseId: string, existingIds: Set<string>): string {
  const clean = baseId.trim().replace(/[^a-zA-Z0-9_-]+/g, "_") || "ep_item";
  if (!existingIds.has(clean)) {
    existingIds.add(clean);
    return clean;
  }
  let suffix = 2;
  while (existingIds.has(`${clean}_${suffix}`)) {
    suffix += 1;
  }
  const unique = `${clean}_${suffix}`;
  existingIds.add(unique);
  return unique;
}

export function remapRoadmapItemsForRestructure(input: {
  currentItems: EpisodeRoadmapItemContract[];
  proposal: ArcRestructureProposal;
  suggestedItems?: EpisodeRoadmapItemContract[];
}): EpisodeRoadmapItemContract[] {
  const sorted = [...input.currentItems].sort((a, b) => a.sequence - b.sequence);
  if (input.suggestedItems && input.suggestedItems.length > 0) {
    const currentById = new Map(sorted.map((item) => [item.id, item]));
    const normalized = input.suggestedItems
      .slice()
      .sort((a, b) => a.sequence - b.sequence)
      .map((item, idx) => {
        const preserved = currentById.get(item.id);
        return {
          ...item,
          id: preserved ? preserved.id : item.id,
          sequence: idx + 1,
        };
      });
    const validIds = new Set(normalized.map((it) => it.id));
    const seqMap = new Map(normalized.map((it) => [it.id, it.sequence]));
    return normalized.map((item) => ({
      ...item,
      dependencies: item.dependencies.filter(
        (dep) => validIds.has(dep) && (seqMap.get(dep) ?? 999) < item.sequence,
      ),
    }));
  }

  const usedIds = new Set(sorted.map((it) => it.id));
  const redirectMap = new Map<string, string>();
  let nextItems: EpisodeRoadmapItemContract[] = sorted.map((it) => ({ ...it }));

  const op = input.proposal.operation;
  const params = input.proposal.parameters;

  if (op === "merge_episodes" && (params.sourceEpisodeIds ?? []).length >= 2) {
    const sourceIds = params.sourceEpisodeIds ?? [];
    const primaryId = sourceIds[0];
    if (primaryId) {
      const absorbedIds = new Set(sourceIds.slice(1));
      const primary = nextItems.find((it) => it.id === primaryId);
      const absorbedList = nextItems.filter((it) => absorbedIds.has(it.id));
      const lastAbsorbed = absorbedList[absorbedList.length - 1];
      if (primary && lastAbsorbed) {
        for (const ab of absorbedList) {
          redirectMap.set(ab.id, primary.id);
        }
        const mergedSetup = Array.from(
          new Set([...primary.requiredSetup, ...absorbedList.flatMap((a) => a.requiredSetup)]),
        );
        const mergedFocus = Array.from(
          new Set([
            ...primary.focusCharacterIds,
            ...absorbedList.flatMap((a) => a.focusCharacterIds),
          ]),
        );
        const mergedThreads = Array.from(
          new Set([...primary.plotThreadIds, ...absorbedList.flatMap((a) => a.plotThreadIds)]),
        );
        nextItems = nextItems
          .filter((it) => !absorbedIds.has(it.id))
          .map((it) =>
            it.id === primary.id
              ? {
                  ...primary,
                  premise: `${primary.premise} ${absorbedList.map((a) => a.premise).join(" ")}`.slice(
                    0,
                    2000,
                  ),
                  objective: `${primary.objective}; ${absorbedList.map((a) => a.objective).join("; ")}`.slice(
                    0,
                    1500,
                  ),
                  requiredSetup: mergedSetup.slice(0, 12),
                  expectedPayoff: lastAbsorbed.expectedPayoff || primary.expectedPayoff,
                  focusCharacterIds: mergedFocus,
                  plotThreadIds: mergedThreads,
                  endingType: lastAbsorbed.endingType,
                  estimatedDurationMinutes: Math.min(
                    60,
                    primary.estimatedDurationMinutes +
                      absorbedList.reduce(
                        (acc, a) => acc + Math.max(2, Math.floor(a.estimatedDurationMinutes / 2)),
                        0,
                      ),
                  ),
                }
              : it,
          );
      }
    }
  } else if (op === "split_episode" && (params.targetEpisodeId ?? (params.sourceEpisodeIds ?? [])[0])) {
    const targetId = params.targetEpisodeId ?? (params.sourceEpisodeIds ?? [])[0];
    const idx = targetId ? nextItems.findIndex((it) => it.id === targetId) : -1;
    const target = idx !== -1 ? nextItems[idx] : undefined;
    if (target && idx !== -1) {
      const part2Id = makeUniqueRoadmapId(`${target.id}_part2`, usedIds);
      redirectMap.set(target.id, part2Id);
      const halfDur = Math.max(3, Math.ceil(target.estimatedDurationMinutes / 2));
      const part1: EpisodeRoadmapItemContract = {
        ...target,
        title: `${target.title} (Part I)`,
        expectedPayoff: `Mid-beat escalation setting up ${target.title} (Part II).`,
        estimatedDurationMinutes: halfDur,
      };
      const part2: EpisodeRoadmapItemContract = {
        ...target,
        id: part2Id,
        sequence: target.sequence + 1,
        title: `${target.title} (Part II)`,
        premise: params.eventSummary ?? `Escalation and payoff following ${part1.title}.`,
        dependencies: [part1.id],
        status: "planned",
        estimatedDurationMinutes: halfDur,
      };
      nextItems = [
        ...nextItems.slice(0, idx),
        part1,
        part2,
        ...nextItems.slice(idx + 1).map((later) => ({
          ...later,
          dependencies: later.dependencies.map((d) => (d === target.id ? part2Id : d)),
        })),
      ];
    }
  } else if (op === "expand_episode_count" && typeof params.targetEpisodeCount === "number") {
    const targetCount = Math.max(nextItems.length, Math.min(30, params.targetEpisodeCount));
    const finale = nextItems[nextItems.length - 1];
    const insertIdx = Math.max(1, nextItems.length - 1);
    const additions: EpisodeRoadmapItemContract[] = [];
    const needed = targetCount - nextItems.length;
    for (let k = 0; k < needed; k += 1) {
      const prev = k === 0 ? nextItems[insertIdx - 1] : additions[k - 1];
      const newId = makeUniqueRoadmapId(`ep_${nextItems.length + k + 1}`, usedIds);
      additions.push({
        id: newId,
        sequence: insertIdx + k + 1,
        title: `Escalation Chapter ${k + 1}`,
        premise:
          params.eventSummary ??
          `Expanded development bridge deepening stakes before the climax.`,
        objective: `Advance key character pressure and seed payoff for the finale.`,
        requiredSetup: prev ? [prev.expectedPayoff] : [],
        expectedPayoff: `Raises tension and sharpens stakes heading into the next episode.`,
        dependencies: prev ? [prev.id] : [],
        focusCharacterIds: finale?.focusCharacterIds ?? [],
        plotThreadIds: finale?.plotThreadIds ?? [],
        expectedCharacterDevelopment: "Deepens protagonist dilemma under mounting pressure.",
        endingType: "cliffhanger",
        estimatedDurationMinutes: finale?.estimatedDurationMinutes ?? 7,
        status: "planned",
      });
    }
    if (needed > 0) {
      const lastAdded = additions[additions.length - 1];
      nextItems = [
        ...nextItems.slice(0, insertIdx),
        ...additions,
        ...(finale && lastAdded
          ? [
              {
                ...finale,
                dependencies: Array.from(new Set([...finale.dependencies, lastAdded.id])),
              },
            ]
          : []),
      ];
    }
  } else if (op === "reduce_episode_count" && typeof params.targetEpisodeCount === "number") {
    const targetCount = Math.max(1, Math.min(nextItems.length, params.targetEpisodeCount));
    if (nextItems.length > targetCount) {
      const kept = nextItems.slice(0, targetCount - 1);
      const folded = nextItems.slice(targetCount - 1);
      const lastKept = folded[0];
      const finalEpisode = folded[folded.length - 1];
      if (lastKept && finalEpisode) {
        for (const removed of folded.slice(1)) {
          redirectMap.set(removed.id, lastKept.id);
        }
        nextItems = [
          ...kept,
          {
            ...lastKept,
            title: finalEpisode.title,
            premise: folded.map((f) => f.premise).join(" ").slice(0, 2000),
            objective: finalEpisode.objective,
            expectedPayoff: finalEpisode.expectedPayoff,
            endingType: finalEpisode.endingType,
            requiredSetup: Array.from(
              new Set(folded.flatMap((f) => f.requiredSetup)),
            ).slice(0, 12),
            focusCharacterIds: Array.from(
              new Set(folded.flatMap((f) => f.focusCharacterIds)),
            ),
            plotThreadIds: Array.from(
              new Set(folded.flatMap((f) => f.plotThreadIds)),
            ),
          },
        ];
      }
    }
  } else if (op === "reorder_episodes" && (params.newSequenceOrder ?? []).length > 0) {
    const byId = new Map(nextItems.map((it) => [it.id, it]));
    const reordered: EpisodeRoadmapItemContract[] = [];
    for (const id of params.newSequenceOrder ?? []) {
      const found = byId.get(id);
      if (found) {
        reordered.push(found);
        byId.delete(id);
      }
    }
    for (const remaining of byId.values()) {
      reordered.push(remaining);
    }
    nextItems = reordered;
  }

  const renumbered = nextItems.map((item, idx) => ({
    ...item,
    sequence: idx + 1,
  }));
  const seqById = new Map(renumbered.map((item) => [item.id, item.sequence]));
  const existingSet = new Set(renumbered.map((item) => item.id));

  return renumbered.map((item) => ({
    ...item,
    dependencies: Array.from(
      new Set(
        item.dependencies
          .map((dep) => redirectMap.get(dep) ?? dep)
          .filter(
            (dep) =>
              dep !== item.id &&
              existingSet.has(dep) &&
              (seqById.get(dep) ?? Number.MAX_SAFE_INTEGER) < item.sequence,
          ),
      ),
    ),
  }));
}

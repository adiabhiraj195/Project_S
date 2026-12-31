import { describe, expect, it } from "vitest";
import {
  analyzeArcStructuralHealth,
  computeEpisodeImpactForArcChange,
  extractCreatorPreferencesFromMessage,
  extractDeterministicStoryDependencies,
  findPatchDecisionViolations,
  mergeCreativeBrief,
  reconcileCreativeDecisions,
  remapRoadmapItemsForRestructure,
  traverseDownstreamDependencies,
  validatePostChangeConsistency,
  type CreationArtifactEntity,
  type CreationDecisionEntity,
  type EpisodeEntity,
} from "../src/index.js";
import type { ArcRestructureProposal, EpisodeRoadmapItemContract } from "@story-engine/contracts";

function makeDecision(overrides: Partial<CreationDecisionEntity>): CreationDecisionEntity {
  const now = new Date();
  return {
    id: overrides.id ?? "dec-1",
    sessionId: "11111111-1111-4111-8111-111111111111",
    decisionKey: overrides.decisionKey ?? "protagonist:active",
    topic: overrides.topic ?? "protagonist",
    value: overrides.value ?? "Former forensic diver",
    status: overrides.status ?? "user_established",
    origin: overrides.origin ?? "user",
    rationale: overrides.rationale ?? null,
    relatedSections: overrides.relatedSections ?? ["protagonistHook"],
    revision: overrides.revision ?? 1,
    artifactType: overrides.artifactType ?? "story_concept",
    artifactRevision: overrides.artifactRevision ?? 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeRoadmapItems(count: number): EpisodeRoadmapItemContract[] {
  return Array.from({ length: count }, (_, idx) => {
    const seq = idx + 1;
    return {
      id: `ep_${seq}`,
      sequence: seq,
      title: `Episode ${seq}`,
      premise: `Events unfold around chapter ${seq} involving Mara Vance and the tribunal.`,
      objective: `Advance investigation phase ${seq}`,
      requiredSetup: seq > 1 ? [`Setup from episode ${seq - 1}`] : [],
      expectedPayoff: `Payoff ${seq} triggers the next escalation`,
      dependencies: seq > 1 ? [`ep_${seq - 1}`] : [],
      focusCharacterIds: ["char_mara"],
      plotThreadIds: ["thread_signal"],
      expectedCharacterDevelopment: "Deepens resolve",
      endingType: seq === count ? "emotional_resolution" : "cliffhanger",
      estimatedDurationMinutes: 7,
      status: "planned",
    };
  });
}

describe("Director domain intelligence", () => {
  it("extracts cross-artifact deterministic dependencies and traverses downstream ripple effects", () => {
    const now = new Date();
    const sessionId = "11111111-1111-4111-8111-111111111111";
    const artifacts: CreationArtifactEntity[] = [
      {
        id: "a1",
        sessionId,
        artifactType: "character_collection",
        status: "approved",
        revision: 1,
        source: "ai",
        title: "Cast",
        content: {
          universeName: "Sunken Harbor",
          characters: [{ id: "char_mara", name: "Mara Vance", role: "protagonist" }],
        },
        changeSummary: null,
        linkedEntityType: null,
        linkedEntityId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "a2",
        sessionId,
        artifactType: "relationship_overview",
        status: "approved",
        revision: 1,
        source: "ai",
        title: "Relationships",
        content: {
          relationships: [
            {
              id: "rel_1",
              characterAId: "char_mara",
              characterBId: "char_vane",
              relationshipType: "rivalry",
            },
          ],
        },
        changeSummary: null,
        linkedEntityType: null,
        linkedEntityId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "a3",
        sessionId,
        artifactType: "story_arc",
        status: "in_review",
        revision: 1,
        source: "ai",
        title: "Arc",
        content: {
          name: "Tide of Brass",
          centralConflict: "Expose the tribunal",
          primaryAntagonists: ["Director Vane"],
          characterJourneys: [{ characterId: "char_mara", characterName: "Mara Vance" }],
          narrativeStructure: {
            foreshadowingAndPayoffs: [
              {
                id: "fs_1",
                setupDescription: "Keycard glitch",
                payoffDescription: "Vault unlock",
                setupEpisodeSequence: 1,
                payoffEpisodeSequence: 3,
              },
            ],
          },
        },
        changeSummary: null,
        linkedEntityType: null,
        linkedEntityId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "a4",
        sessionId,
        artifactType: "episode_roadmap",
        status: "in_review",
        revision: 1,
        source: "ai",
        title: "Roadmap",
        content: {
          arcName: "Tide of Brass",
          items: makeRoadmapItems(3),
        },
        changeSummary: null,
        linkedEntityType: null,
        linkedEntityId: null,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const deps = extractDeterministicStoryDependencies({
      stage: "arc_review",
      artifacts,
      decisions: [],
    });

    expect(deps.some((d) => d.sourceType === "character" && d.targetType === "relationship")).toBe(true);
    expect(deps.some((d) => d.dependencyType === "setups")).toBe(true);

    const impacted = traverseDownstreamDependencies(
      deps.map((d, i) => ({
        ...d,
        id: `d_${i}`,
        sessionId,
        sourceField: d.sourceField ?? "",
        targetField: d.targetField ?? "",
        provenance: d.provenance ?? "deterministic",
        confidence: d.confidence ?? 1,
        status: "active",
        createdAt: now,
        updatedAt: now,
      })),
      [{ type: "character", id: "char_mara" }],
    );

    expect(impacted.some((n) => n.type === "relationship" && n.id === "rel_1")).toBe(true);
    expect(impacted.some((n) => n.type === "story_arc")).toBe(true);
    expect(impacted.some((n) => n.type === "episode_roadmap_item")).toBe(true);
  });

  it("detects post-change dangling references after character removal", () => {
    const consistency = validatePostChangeConsistency({
      artifactsByType: {
        character_collection: {
          characters: [{ id: "char_other", name: "Iris" }],
        },
        relationship_overview: {
          relationships: [{ id: "rel_1", characterAId: "char_mara", characterBId: "char_other" }],
        },
        episode_roadmap: {
          items: makeRoadmapItems(2),
        },
      },
    });

    expect(consistency.valid).toBe(false);
    expect(consistency.issues.some((i) => i.code === "dangling_relationship_character")).toBe(true);
    expect(consistency.issues.some((i) => i.code === "roadmap_missing_focus_character")).toBe(true);
  });

  it("reconciles user mind-changes to supersede old active decisions and ignore superseded decisions in patch checks", () => {
    const oldDecision = makeDecision({
      id: "dec-old",
      topic: "tone",
      value: "Lighthearted caper",
      status: "user_approved",
    });

    const reconciled = reconcileCreativeDecisions({
      existingDecisions: [oldDecision],
      incomingUpdates: [
        {
          topic: "tone",
          value: "Claustrophobic noir thriller",
          status: "user_established",
          origin: "user",
          relatedSections: ["tone"],
        },
      ],
      sourceMessageId: "msg-22",
    });

    expect(reconciled.supersededDecisionIds).toEqual(["dec-old"]);
    expect(reconciled.updatesToApply[0]?.sourceMessageId).toBe("msg-22");

    const supersededDecision = makeDecision({
      id: "dec-sup",
      topic: "tone",
      value: "Lighthearted caper",
      status: "superseded",
    });
    const violations = findPatchDecisionViolations({
      patches: [
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "tone",
          value: "Gritty procedural thriller",
          reason: "Creator updated tone",
          affectedFields: ["tone"],
        },
      ],
      decisions: [supersededDecision],
      userFeedbackText: "Keep it dark",
    });
    expect(violations).toHaveLength(0);
  });

  it("extracts durable creator preferences across conversation turns", () => {
    const prefs = extractCreatorPreferencesFromMessage({
      messageText: "Keep it slow-burn noir, short episodes under 10 minutes, and no graphic gore.",
      nowIso: "2026-12-06T12:00:00.000Z",
    });
    expect(prefs.map((p) => p.category)).toEqual(
      expect.arrayContaining(["pacing", "tone", "content_boundary"]),
    );
  });

  it("supports expanding, reducing, merging, and splitting episode roadmaps while protecting approved episodes", () => {
    const items8 = makeRoadmapItems(8);
    const expandProposal: ArcRestructureProposal = {
      operation: "expand_episode_count",
      summary: "Expand to 10 episodes",
      creativeReasoning: "Add room for midpoint fallout",
      tradeoffs: [],
      parameters: { targetEpisodeCount: 10 },
      beforeEpisodeCount: 8,
      afterEpisodeCount: 10,
      episodeImpacts: [],
      preservesApprovedEpisodes: true,
      requiresUserConfirmation: true,
    };
    const expanded = remapRoadmapItemsForRestructure({
      currentItems: items8,
      proposal: expandProposal,
    });
    expect(expanded).toHaveLength(10);
    expect(expanded.map((it) => it.sequence)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const merged = remapRoadmapItemsForRestructure({
      currentItems: expanded,
      proposal: {
        ...expandProposal,
        operation: "merge_episodes",
        parameters: { sourceEpisodeIds: ["ep_4", "ep_5"] },
        beforeEpisodeCount: 10,
        afterEpisodeCount: 9,
      },
    });
    expect(merged).toHaveLength(9);
    // Downstream episode depending on ep_5 must now point cleanly to ep_4.
    expect(merged.some((it) => it.dependencies.includes("ep_5"))).toBe(false);

    const split = remapRoadmapItemsForRestructure({
      currentItems: items8.slice(0, 4),
      proposal: {
        ...expandProposal,
        operation: "split_episode",
        parameters: { targetEpisodeId: "ep_2" },
        beforeEpisodeCount: 4,
        afterEpisodeCount: 5,
      },
    });
    expect(split).toHaveLength(5);
    expect(split.some((it) => it.id === "ep_2_part2")).toBe(true);

    const protectedEpisodes: EpisodeEntity[] = [
      {
        id: "real-ep-8",
        universeId: "u1",
        storyArcId: "arc1",
        roadmapItemId: "ep_8",
        type: "arc_dependent",
        title: "Episode 8",
        synopsis: "Approved finale",
        durationMinutes: 8,
        narrationWordsPerMinute: 145,
        format: "audio_drama",
        status: "approved",
        currentDraftVersion: 2,
        publishedVersionId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];
    const impact = computeEpisodeImpactForArcChange({
      operation: "reduce_episode_count",
      parameters: { targetEpisodeCount: 7 },
      roadmapItems: items8,
      existingEpisodes: protectedEpisodes,
    });
    expect(impact.protectedWarnings.length).toBeGreaterThan(0);
    const ep8Impact = impact.episodeImpacts.find((e) => e.roadmapItemId === "ep_8");
    expect(ep8Impact?.actionTaken).toBe("flagged_for_review");

    const health = analyzeArcStructuralHealth({
      storyArc: {
        endState: "",
        milestones: [],
        unresolvedPlotThreads: [],
      },
      roadmapItems: items8,
    });
    expect(health.healthy).toBe(false);
    expect(health.recommendedOperations).toEqual(
      expect.arrayContaining(["redesign_ending", "change_midpoint"]),
    );

    const brief = mergeCreativeBrief(undefined, { premise: "Test", targetEpisodeCount: 8 });
    expect(brief.targetEpisodeCount).toBe(8);

    const turnMessageUuid = "99999999-9999-4999-8999-999999999999";
    const reconciled = reconcileCreativeDecisions({
      existingDecisions: [],
      sourceMessageId: turnMessageUuid,
      incomingUpdates: [
        {
          topic: "central_mystery",
          value: "Black-market memory clinics erase key witnesses.",
          status: "ai_proposed",
          origin: "ai",
          relatedSections: ["centralMystery"],
          sourceMessageId: "message_1",
          supersededByDecisionId: "memory_prior",
        },
      ],
    });
    expect(reconciled.updatesToApply[0]?.sourceMessageId).toBe(turnMessageUuid);
    expect(reconciled.updatesToApply[0]?.supersededByDecisionId).toBeUndefined();
  });
});

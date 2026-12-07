import type {
  ChangeImpactReport,
  CreationArtifactType,
  CreationStage,
  CreativeDecisionStatus,
  ImpactClassification,
  ImpactedArtifactItem,
  StoryDependency,
  StoryDependencyType,
} from "@story-engine/contracts";
import type {
  CreationArtifactEntity,
  CreationDecisionEntity,
  StoryDependencyEntity,
  StoryDependencyUpsertInput,
} from "../repositories.js";
import { validateRoadmapIntegrity } from "./roadmap-rules.js";

export interface ConsistencyIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  artifactType: CreationArtifactType;
  targetId?: string;
}

export interface PostChangeConsistencyResult {
  valid: boolean;
  issues: ConsistencyIssue[];
}

export interface DependencySeed {
  type: string;
  id: string;
  field?: string;
}

export interface DownstreamImpactNode {
  type: string;
  id: string;
  field: string;
  depth: number;
  viaDependencyType: StoryDependencyType;
  reason: string;
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function asArray(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (item): item is Record<string, unknown> => Boolean(item) && typeof item === "object",
  );
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function containsMention(haystack: string, needle: string): boolean {
  const cleanNeedle = needle.trim().toLowerCase();
  if (cleanNeedle.length < 3) {
    return false;
  }
  return haystack.toLowerCase().includes(cleanNeedle);
}

function makeDependencyKey(
  sourceType: string,
  sourceId: string,
  targetType: string,
  targetId: string,
  depType: StoryDependencyType,
): string {
  return `${normalizeToken(sourceType)}:${normalizeToken(sourceId)}->${depType}->${normalizeToken(targetType)}:${normalizeToken(targetId)}`.slice(
    0,
    180,
  );
}

export function extractDeterministicStoryDependencies(input: {
  stage: CreationStage;
  artifacts: CreationArtifactEntity[];
  decisions: CreationDecisionEntity[];
}): StoryDependencyUpsertInput[] {
  const latestByType = new Map<CreationArtifactType, Record<string, unknown>>();
  for (const artifact of input.artifacts) {
    const existing = latestByType.get(artifact.artifactType);
    if (!existing) {
      latestByType.set(artifact.artifactType, artifact.content);
    }
  }

  const deps = new Map<string, StoryDependencyUpsertInput>();
  const addDep = (dep: Omit<StoryDependencyUpsertInput, "dependencyKey">) => {
    const key = makeDependencyKey(
      dep.sourceType,
      dep.sourceId,
      dep.targetType,
      dep.targetId,
      dep.dependencyType,
    );
    deps.set(key, {
      ...dep,
      dependencyKey: key,
    });
  };

  const concept = latestByType.get("story_concept");
  const brief = latestByType.get("universe_creation_brief");
  const world = latestByType.get("world_foundation");
  const charactersContent = latestByType.get("character_collection");
  const relationshipsContent = latestByType.get("relationship_overview");
  const storyArc = latestByType.get("story_arc");
  const roadmapContent = latestByType.get("episode_roadmap");
  const episodeDraft = latestByType.get("episode_draft");

  if (concept && brief) {
    addDep({
      sourceType: "story_concept",
      sourceId: "story_concept",
      sourceField: "centralConflict",
      targetType: "universe_creation_brief",
      targetId: "universe_creation_brief",
      targetField: "initialConflicts",
      dependencyType: "constrains",
      description: "Approved story concept anchors universe brief goals, tone, and boundaries.",
      provenance: "deterministic",
      confidence: 1,
    });
  }

  const characters = asArray(charactersContent?.characters);
  const roadmapItems = asArray(roadmapContent?.items);
  const worldRules = asArray(world?.worldRules);
  const locations = asArray(world?.locations);
  const relationships = asArray(relationshipsContent?.relationships);
  const journeys = asArray(storyArc?.characterJourneys);
  const primaryAntagonists = asStringArray(storyArc?.primaryAntagonists);

  for (const char of characters) {
    const charId = asString(char.id);
    const charName = asString(char.name);
    if (!charId || !charName) continue;

    for (const rel of relationships) {
      const aId = asString(rel.characterAId);
      const bId = asString(rel.characterBId);
      const relId = asString(rel.id) || `${aId}_${bId}`;
      if (aId === charId || bId === charId) {
        addDep({
          sourceType: "character",
          sourceId: charId,
          sourceField: "role_and_motivation",
          targetType: "relationship",
          targetId: relId,
          targetField: "dynamic",
          dependencyType: "defines",
          description: `Character ${charName} defines relationship ${relId}.`,
          provenance: "deterministic",
          confidence: 1,
        });
      }
    }

    for (const journey of journeys) {
      const jCharId = asString(journey.characterId);
      const jCharName = asString(journey.characterName);
      if (jCharId === charId || (jCharName && jCharName.toLowerCase() === charName.toLowerCase())) {
        addDep({
          sourceType: "character",
          sourceId: charId,
          sourceField: "arcSeed",
          targetType: "story_arc",
          targetId: "story_arc",
          targetField: `characterJourneys.${charId}`,
          dependencyType: "motivates",
          description: `Character ${charName} drives arc journey trajectory.`,
          provenance: "deterministic",
          confidence: 1,
        });
      }
    }

    for (const antagonist of primaryAntagonists) {
      if (containsMention(antagonist, charName)) {
        addDep({
          sourceType: "character",
          sourceId: charId,
          sourceField: "role",
          targetType: "story_arc",
          targetId: "story_arc",
          targetField: "primaryAntagonists",
          dependencyType: "constrains",
          description: `${charName} serves as a primary antagonist force in the story arc.`,
          provenance: "deterministic",
          confidence: 0.95,
        });
      }
    }

    for (const item of roadmapItems) {
      const itemId = asString(item.id);
      if (!itemId) continue;
      const focusIds = asStringArray(item.focusCharacterIds);
      const textBlob = `${asString(item.title)} ${asString(item.premise)} ${asString(item.objective)}`;
      if (focusIds.includes(charId) || containsMention(textBlob, charName)) {
        addDep({
          sourceType: "character",
          sourceId: charId,
          sourceField: "profile",
          targetType: "episode_roadmap_item",
          targetId: itemId,
          targetField: "focusCharacterIds",
          dependencyType: focusIds.includes(charId) ? "motivates" : "references",
          description: `Episode ${asString(item.title) || itemId} relies on character ${charName}.`,
          provenance: "deterministic",
          confidence: focusIds.includes(charId) ? 1 : 0.85,
        });
      }
    }
  }

  for (const rule of worldRules) {
    const ruleId = asString(rule.id) || normalizeToken(asString(rule.name));
    const ruleName = asString(rule.name);
    if (!ruleId || !ruleName) continue;
    if (storyArc) {
      addDep({
        sourceType: "world_rule",
        sourceId: ruleId,
        sourceField: "constraints",
        targetType: "story_arc",
        targetId: "story_arc",
        targetField: "centralConflict",
        dependencyType: "constrains",
        description: `World rule "${ruleName}" constrains the story arc stakes and conflict.`,
        provenance: "deterministic",
        confidence: 0.9,
      });
    }
    for (const item of roadmapItems) {
      const itemId = asString(item.id);
      if (!itemId) continue;
      const itemBlob = `${asString(item.premise)} ${asString(item.objective)} ${asStringArray(item.requiredSetup).join(" ")}`;
      if (containsMention(itemBlob, ruleName)) {
        addDep({
          sourceType: "world_rule",
          sourceId: ruleId,
          sourceField: "mechanics",
          targetType: "episode_roadmap_item",
          targetId: itemId,
          targetField: "premise",
          dependencyType: "constrains",
          description: `World rule "${ruleName}" shapes events in ${asString(item.title) || itemId}.`,
          provenance: "deterministic",
          confidence: 0.9,
        });
      }
    }
  }

  for (const location of locations) {
    const locId = asString(location.id) || normalizeToken(asString(location.name));
    const locName = asString(location.name);
    if (!locId || !locName) continue;
    for (const item of roadmapItems) {
      const itemId = asString(item.id);
      if (!itemId) continue;
      const itemBlob = `${asString(item.title)} ${asString(item.premise)} ${asString(item.objective)}`;
      if (containsMention(itemBlob, locName)) {
        addDep({
          sourceType: "location",
          sourceId: locId,
          sourceField: "setting",
          targetType: "episode_roadmap_item",
          targetId: itemId,
          targetField: "premise",
          dependencyType: "references",
          description: `Episode ${asString(item.title) || itemId} uses location ${locName}.`,
          provenance: "deterministic",
          confidence: 0.85,
        });
      }
    }
  }

  if (storyArc) {
    const narrativeStructure =
      storyArc.narrativeStructure && typeof storyArc.narrativeStructure === "object"
        ? (storyArc.narrativeStructure as Record<string, unknown>)
        : null;
    const foreshadowings = asArray(narrativeStructure?.foreshadowingAndPayoffs);
    const itemsBySeq = new Map<number, string>();
    for (const item of roadmapItems) {
      if (typeof item.sequence === "number" && asString(item.id)) {
        itemsBySeq.set(item.sequence, asString(item.id));
      }
    }
    for (const fs of foreshadowings) {
      const setupSeq = typeof fs.setupEpisodeSequence === "number" ? fs.setupEpisodeSequence : null;
      const payoffSeq = typeof fs.payoffEpisodeSequence === "number" ? fs.payoffEpisodeSequence : null;
      const setupId = setupSeq ? itemsBySeq.get(setupSeq) : undefined;
      const payoffId = payoffSeq ? itemsBySeq.get(payoffSeq) : undefined;
      if (setupId && payoffId && setupId !== payoffId) {
        addDep({
          sourceType: "episode_roadmap_item",
          sourceId: setupId,
          sourceField: "foreshadowingRefs",
          targetType: "episode_roadmap_item",
          targetId: payoffId,
          targetField: "payoffRefs",
          dependencyType: "setups",
          description: asString(fs.setupDescription) || `Episode ${setupSeq} sets up payoff in Episode ${payoffSeq}.`,
          provenance: "deterministic",
          confidence: 0.95,
        });
      }
    }
  }

  for (const item of roadmapItems) {
    const itemId = asString(item.id);
    if (!itemId) continue;
    for (const depId of asStringArray(item.dependencies)) {
      addDep({
        sourceType: "episode_roadmap_item",
        sourceId: depId,
        sourceField: "expectedPayoff",
        targetType: "episode_roadmap_item",
        targetId: itemId,
        targetField: "requiredSetup",
        dependencyType: "depends_on",
        description: `Episode ${asString(item.title) || itemId} depends on ${depId}.`,
        provenance: "deterministic",
        confidence: 1,
      });
    }
  }

  if (episodeDraft && roadmapItems.length > 0) {
    const firstItem = roadmapItems[0];
    const itemId = firstItem ? asString(firstItem.id) : "";
    if (itemId) {
      addDep({
        sourceType: "episode_roadmap_item",
        sourceId: itemId,
        sourceField: "premise",
        targetType: "episode_draft",
        targetId: asString(episodeDraft.episodeId) || "episode_draft",
        targetField: "structuredContent",
        dependencyType: "constrains",
        description: "Episode 1 roadmap blueprint governs Episode 1 draft structure and payoff.",
        provenance: "deterministic",
        confidence: 1,
      });
    }
  }

  const protectedStatuses = new Set<CreativeDecisionStatus>([
    "user_approved",
    "user_established",
    "user_rejected",
  ]);
  for (const decision of input.decisions) {
    if (!protectedStatuses.has(decision.status)) continue;
    for (const section of decision.relatedSections) {
      addDep({
        sourceType: "creative_decision",
        sourceId: decision.decisionKey,
        sourceField: decision.topic,
        targetType: decision.artifactType ?? "story_concept",
        targetId: decision.artifactType ?? "story_concept",
        targetField: section,
        dependencyType: "constrains",
        description: `Creator decision "${decision.topic}: ${decision.value}" constrains ${section}.`,
        provenance: "deterministic",
        confidence: 1,
      });
    }
  }

  return Array.from(deps.values());
}

export function traverseDownstreamDependencies(
  dependencies: Array<Pick<StoryDependencyEntity | StoryDependency, "sourceType" | "sourceId" | "targetType" | "targetId" | "targetField" | "dependencyType" | "description" | "status">>,
  seeds: DependencySeed[],
  maxDepth = 4,
): DownstreamImpactNode[] {
  const active = dependencies.filter((d) => d.status === "active");
  const queue: Array<{ type: string; id: string; depth: number }> = seeds.map((s) => ({
    type: s.type,
    id: s.id,
    depth: 0,
  }));
  const visited = new Set<string>(seeds.map((s) => `${s.type}:${s.id}`));
  const impacted: DownstreamImpactNode[] = [];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || current.depth >= maxDepth) continue;

    for (const edge of active) {
      const matchesSource =
        (edge.sourceType === current.type && edge.sourceId === current.id) ||
        (current.type === "creation_artifact" && edge.sourceType === current.id);
      if (!matchesSource) continue;

      const nodeKey = `${edge.targetType}:${edge.targetId}:${edge.targetField}`;
      if (!visited.has(nodeKey)) {
        visited.add(nodeKey);
        impacted.push({
          type: edge.targetType,
          id: edge.targetId,
          field: edge.targetField,
          depth: current.depth + 1,
          viaDependencyType: edge.dependencyType,
          reason: edge.description,
        });
        queue.push({
          type: edge.targetType,
          id: edge.targetId,
          depth: current.depth + 1,
        });
      }
    }
  }

  return impacted;
}

export function mapEntityTypeToArtifactType(
  entityType: string,
): CreationArtifactType {
  switch (entityType) {
    case "story_concept":
      return "story_concept";
    case "universe_creation_brief":
      return "universe_creation_brief";
    case "world_foundation":
    case "world_rule":
    case "location":
      return "world_foundation";
    case "character_collection":
    case "character":
      return "character_collection";
    case "relationship_overview":
    case "relationship":
      return "relationship_overview";
    case "universe_summary":
      return "universe_summary";
    case "story_arc":
      return "story_arc";
    case "episode_roadmap":
    case "episode_roadmap_item":
      return "episode_roadmap";
    case "episode_draft":
      return "episode_draft";
    default:
      return "story_arc";
  }
}

export function buildDeterministicImpactItems(input: {
  downstreamNodes: DownstreamImpactNode[];
  artifacts: CreationArtifactEntity[];
  rejectedDecisions: CreationDecisionEntity[];
}): {
  impacts: ImpactedArtifactItem[];
  rejectedConflicts: string[];
} {
  const artifactsByType = new Map<CreationArtifactType, CreationArtifactEntity>();
  for (const artifact of input.artifacts) {
    if (!artifactsByType.has(artifact.artifactType)) {
      artifactsByType.set(artifact.artifactType, artifact);
    }
  }

  const byKey = new Map<string, ImpactedArtifactItem>();
  for (const node of input.downstreamNodes) {
    const artifactType = mapEntityTypeToArtifactType(node.type);
    const artifact = artifactsByType.get(artifactType);
    const classification: ImpactClassification =
      node.depth === 1 && (node.viaDependencyType === "defines" || node.viaDependencyType === "constrains")
        ? "must_revise"
        : node.depth <= 2
          ? "should_review"
          : "may_revise";

    const key = `${artifactType}:${node.id}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        targetArtifactType: artifactType,
        targetEntityId: node.id,
        targetPath: node.field || undefined,
        targetTitle: artifact?.title ?? artifactType.replace(/_/g, " "),
        classification,
        reason: node.reason,
        preservesApprovedCanon: artifact?.status !== "approved",
      });
    }
  }

  const rejectedConflicts = input.rejectedDecisions.map(
    (d) => `Rejected direction (${d.topic}): ${d.value}`,
  );

  return {
    impacts: Array.from(byKey.values()),
    rejectedConflicts,
  };
}

export function validatePostChangeConsistency(input: {
  artifactsByType: Partial<Record<CreationArtifactType, Record<string, unknown>>>;
}): PostChangeConsistencyResult {
  const issues: ConsistencyIssue[] = [];
  const charContent = input.artifactsByType.character_collection;
  const relContent = input.artifactsByType.relationship_overview;
  const arcContent = input.artifactsByType.story_arc;
  const roadmapContent = input.artifactsByType.episode_roadmap;

  const characterIds = new Set<string>();
  const characterNames = new Set<string>();
  for (const char of asArray(charContent?.characters)) {
    const id = asString(char.id);
    const name = asString(char.name);
    if (id) characterIds.add(id);
    if (name) characterNames.add(name.toLowerCase());
  }

  if (charContent && relContent && characterIds.size > 0) {
    for (const rel of asArray(relContent.relationships)) {
      const aId = asString(rel.characterAId);
      const bId = asString(rel.characterBId);
      const relId = asString(rel.id) || undefined;
      if (aId && !characterIds.has(aId)) {
        issues.push({
          severity: "error",
          code: "dangling_relationship_character",
          message: `Relationship references missing character ID "${aId}".`,
          artifactType: "relationship_overview",
          targetId: relId,
        });
      }
      if (bId && !characterIds.has(bId)) {
        issues.push({
          severity: "error",
          code: "dangling_relationship_character",
          message: `Relationship references missing character ID "${bId}".`,
          artifactType: "relationship_overview",
          targetId: relId,
        });
      }
    }
  }

  if (charContent && arcContent && characterIds.size > 0) {
    for (const journey of asArray(arcContent.characterJourneys)) {
      const charId = asString(journey.characterId);
      const charName = asString(journey.characterName);
      if (charId && !characterIds.has(charId)) {
        issues.push({
          severity: "warning",
          code: "arc_journey_missing_character",
          message: `Character journey references removed or unknown character "${charName || charId}".`,
          artifactType: "story_arc",
          targetId: charId,
        });
      }
    }
  }

  if (roadmapContent) {
    const items = asArray(roadmapContent.items);
    if (items.length > 0) {
      const normalized = items.map((item, idx) => ({
        id: asString(item.id) || `ep_${idx + 1}`,
        sequence: typeof item.sequence === "number" ? item.sequence : idx + 1,
        dependencies: asStringArray(item.dependencies),
        focusCharacterIds: asStringArray(item.focusCharacterIds),
      }));

      try {
        validateRoadmapIntegrity(
          normalized.map((item) => ({
            id: item.id,
            sequence: item.sequence,
            dependencies: item.dependencies,
          })),
        );
      } catch (err) {
        issues.push({
          severity: "error",
          code: "roadmap_dependency_invalid",
          message: err instanceof Error ? err.message : String(err),
          artifactType: "episode_roadmap",
        });
      }

      if (charContent && characterIds.size > 0) {
        for (const item of normalized) {
          for (const focusId of item.focusCharacterIds) {
            if (!characterIds.has(focusId)) {
              issues.push({
                severity: "warning",
                code: "roadmap_missing_focus_character",
                message: `Roadmap item "${item.id}" references missing focus character "${focusId}".`,
                artifactType: "episode_roadmap",
                targetId: item.id,
              });
            }
          }
        }
      }

      if (arcContent?.narrativeStructure && typeof arcContent.narrativeStructure === "object") {
        const ns = arcContent.narrativeStructure as Record<string, unknown>;
        for (const fs of asArray(ns.foreshadowingAndPayoffs)) {
          const setupSeq = typeof fs.setupEpisodeSequence === "number" ? fs.setupEpisodeSequence : 0;
          const payoffSeq = typeof fs.payoffEpisodeSequence === "number" ? fs.payoffEpisodeSequence : null;
          if (setupSeq > normalized.length) {
            issues.push({
              severity: "warning",
              code: "foreshadowing_setup_out_of_range",
              message: `Foreshadowing "${asString(fs.id)}" setup episode (${setupSeq}) exceeds roadmap count (${normalized.length}).`,
              artifactType: "story_arc",
              targetId: asString(fs.id) || undefined,
            });
          }
          if (payoffSeq !== null && (payoffSeq <= setupSeq || payoffSeq > normalized.length)) {
            issues.push({
              severity: "warning",
              code: "foreshadowing_payoff_invalid",
              message: `Foreshadowing "${asString(fs.id)}" payoff episode (${payoffSeq}) must follow setup (${setupSeq}) within ${normalized.length} episodes.`,
              artifactType: "story_arc",
              targetId: asString(fs.id) || undefined,
            });
          }
        }
      }
    }
  }

  return {
    valid: !issues.some((issue) => issue.severity === "error"),
    issues,
  };
}

export function classifyImpactReportScope(
  report: Pick<ChangeImpactReport, "impacts" | "canonConflicts" | "approvedEpisodeWarnings">,
): ChangeImpactReport["scope"] {
  const mustCount = report.impacts.filter(
    (item) => item.classification === "must_revise" || item.classification === "conflicting",
  ).length;
  if (
    report.canonConflicts.length > 0 ||
    report.approvedEpisodeWarnings.length > 0 ||
    mustCount >= 2 ||
    report.impacts.length >= 4
  ) {
    return "major_structural";
  }
  if (mustCount === 1 || report.impacts.length >= 2) {
    return "moderate_revision";
  }
  return "minor_surgical";
}

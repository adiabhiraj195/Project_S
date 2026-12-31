import {
  artifactPatchSchema,
  characterCollectionArtifactSchema,
  creativeBriefSchema,
  episodeDraftArtifactSchema,
  episodeRoadmapArtifactSchema,
  relationshipOverviewArtifactSchema,
  storyArcArtifactSchema,
  storyConceptArtifactSchema,
  universeCreationBriefArtifactSchema,
  universeSummaryArtifactSchema,
  worldFoundationArtifactSchema,
  type ArtifactPatch,
  type CharacterCollectionArtifact,
  type CreationArtifactType,
  type CreationSessionMode,
  type CreationStage,
  type CreativeBrief,
  type CreativeDecision,
  type CreativeDecisionOrigin,
  type CreativeDecisionStatus,
  type CreativeDecisionUpdate,
  type CreatorPreference,
  type GenerationRunStatus,
  type RelationshipOverviewArtifact,
  type StoryConceptArtifact,
  type UniverseSummaryArtifact,
  type UserIntent,
  type WorkflowType,
  type WorldFoundationArtifact,
} from "@story-engine/contracts";
import { ConflictError, ForbiddenError, ValidationError } from "@story-engine/shared";
import type {
  CreationArtifactEntity,
  CreationDecisionEntity,
  CreationSessionEntity,
} from "../repositories.js";

const CANONICAL_DECISION_TOPIC_ALIASES: Record<string, string> = {
  central_conflict: "central_conflict",
  centralconflict: "central_conflict",
  core_conflict: "central_conflict",
  main_conflict: "central_conflict",
  primary_conflict: "central_conflict",
  conflict: "central_conflict",
  central_mystery: "central_mystery",
  centralmystery: "central_mystery",
  core_mystery: "central_mystery",
  main_mystery: "central_mystery",
  mystery: "central_mystery",
  protagonist: "protagonist",
  protagonist_hook: "protagonist",
  protagonisthook: "protagonist",
  protagonist_concept: "protagonist",
  protagonistconcept: "protagonist",
  lead_character: "protagonist",
  main_character: "protagonist",
  antagonist: "antagonist",
  antagonist_concept: "antagonist",
  antagonistconcept: "antagonist",
  opposing_force: "antagonist",
  villain: "antagonist",
  setting: "setting",
  setting_hook: "setting",
  settinghook: "setting",
  setting_summary: "setting",
  settingsummary: "setting",
  world_setting: "setting",
  genre: "genre",
  primary_genre: "genre",
  subgenres: "subgenres",
  subgenre: "subgenres",
  sub_genre: "subgenres",
  sub_genres: "subgenres",
  tone: "tone",
  mood: "tone",
  atmosphere: "tone",
  themes: "themes",
  theme: "themes",
  thematic_core: "themes",
  narrative_perspective: "narrative_perspective",
  narrativeperspective: "narrative_perspective",
  pov: "narrative_perspective",
  point_of_view: "narrative_perspective",
  working_title: "working_title",
  workingtitle: "working_title",
  title: "working_title",
  story_title: "working_title",
  premise: "premise",
  story_premise: "premise",
  core_premise: "premise",
  logline: "logline",
  narrative_hook: "logline",
  stakes: "stakes",
  story_stakes: "stakes",
  personal_stakes: "stakes",
  target_audience: "target_audience",
  targetaudience: "target_audience",
  audience: "target_audience",
  age_rating: "age_rating",
  agerating: "age_rating",
  rating: "age_rating",
  content_boundaries: "content_boundaries",
  contentboundaries: "content_boundaries",
  exclusions: "content_boundaries",
  content_exclusions: "content_boundaries",
  content_guardrail: "content_boundaries",
  target_format: "target_format",
  targetformat: "target_format",
  requested_format: "target_format",
  requestedformat: "target_format",
  output_format: "target_format",
  format: "target_format",
  target_duration: "target_duration",
  targetduration: "target_duration",
  target_duration_minutes: "target_duration",
  targetdurationminutes: "target_duration",
  requested_duration: "target_duration",
  requested_duration_minutes: "target_duration",
  duration: "target_duration",
  target_episode_count: "target_episode_count",
  targetepisodecount: "target_episode_count",
  episode_count: "target_episode_count",
  episodecount: "target_episode_count",
  story_engine: "story_engine",
  storyengine: "story_engine",
  ending_policy: "ending_policy",
  endingpolicy: "ending_policy",
};

export function normalizeCanonicalDecisionTopic(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "general";
  const withoutSuffix = trimmed.split(":")[0] ?? trimmed;
  const snakeCased = withoutSuffix
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  if (!snakeCased) return "general";
  return CANONICAL_DECISION_TOPIC_ALIASES[snakeCased] ?? snakeCased;
}

export function normalizeDecisionValueSlug(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 80) || "value"
  );
}

export function buildCanonicalDecisionKey(params: {
  topic: string;
  value?: string;
  status?: CreativeDecisionStatus;
}): string {
  const canonicalTopic = normalizeCanonicalDecisionTopic(params.topic);
  if (params.status === "user_rejected") {
    return `${canonicalTopic}:rejected:${normalizeDecisionValueSlug(params.value ?? "")}`;
  }
  return `${canonicalTopic}:active`;
}

export function extractCanonicalTopicFromDecisionKey(decisionKey: string, fallbackTopic?: string): string {
  const rawPrefix = decisionKey.split(":")[0]?.trim();
  return normalizeCanonicalDecisionTopic(rawPrefix || fallbackTopic || "general");
}

export const CREATION_STAGE_TRANSITIONS: Record<CreationStage, CreationStage[]> = {
  idea_capture: ["idea_capture", "concept_review", "concept_approval"],
  concept_review: [
    "concept_review",
    "concept_approval",
    "universe_creation_confirmation",
    "idea_capture",
  ],
  concept_approval: ["concept_approval", "universe_creation_confirmation", "concept_review"],
  universe_creation_confirmation: [
    "universe_creation_confirmation",
    "universe_building",
    "concept_review",
  ],
  universe_building: [
    "universe_building",
    "world_foundation_review",
    "character_review",
    "universe_review",
    "universe_approval",
    "universe_creation_confirmation",
    "concept_review",
  ],
  world_foundation_review: [
    "world_foundation_review",
    "character_review",
    "universe_review",
    "universe_approval",
    "universe_building",
    "concept_review",
  ],
  character_review: [
    "character_review",
    "universe_review",
    "universe_approval",
    "world_foundation_review",
    "universe_building",
    "concept_review",
  ],
  universe_review: [
    "universe_review",
    "universe_approval",
    "character_review",
    "world_foundation_review",
    "arc_building",
    "universe_building",
    "concept_review",
  ],
  universe_approval: ["universe_approval", "arc_building", "universe_review"],
  arc_building: ["arc_building", "arc_review", "arc_approval", "universe_review"],
  arc_review: [
    "arc_review",
    "arc_approval",
    "episode_building",
    "arc_building",
    "universe_review",
    "world_foundation_review",
    "character_review",
    "concept_review",
  ],
  arc_approval: ["arc_approval", "episode_building", "arc_review"],
  episode_building: ["episode_building", "episode_review", "episode_approval", "arc_review"],
  episode_review: [
    "episode_review",
    "episode_approval",
    "completed",
    "episode_building",
    "arc_review",
    "universe_review",
    "story_director",
  ],
  episode_approval: ["episode_approval", "completed", "episode_review", "story_director"],
  completed: ["completed", "story_director", "arc_building", "episode_building"],
  story_director: [
    "story_director",
    "arc_building",
    "arc_review",
    "arc_approval",
    "episode_building",
    "episode_review",
    "episode_approval",
    "completed",
  ],
};

export function isValidStageTransition(fromStage: CreationStage, toStage: CreationStage): boolean {
  return CREATION_STAGE_TRANSITIONS[fromStage].includes(toStage);
}

export function assertValidStageTransition(fromStage: CreationStage, toStage: CreationStage): void {
  if (!isValidStageTransition(fromStage, toStage)) {
    throw new ConflictError(
      `Stage transition from '${fromStage}' to '${toStage}' is not permitted.`,
    );
  }
}

export function isStageActiveGeneration(stage: CreationStage): boolean {
  return stage === "universe_building" || stage === "arc_building" || stage === "episode_building";
}

export const STAGE_ALLOWED_ARTIFACTS: Record<CreationStage, CreationArtifactType[]> = {
  idea_capture: ["story_concept"],
  concept_review: ["story_concept"],
  concept_approval: ["story_concept"],
  universe_creation_confirmation: ["universe_creation_brief", "story_concept"],
  universe_building: [],
  world_foundation_review: ["world_foundation", "universe_summary"],
  character_review: ["character_collection", "relationship_overview", "universe_summary"],
  universe_review: [
    "universe_summary",
    "world_foundation",
    "character_collection",
    "relationship_overview",
  ],
  universe_approval: [
    "universe_summary",
    "world_foundation",
    "character_collection",
    "relationship_overview",
  ],
  arc_building: [],
  arc_review: ["story_arc", "episode_roadmap"],
  arc_approval: ["story_arc", "episode_roadmap"],
  episode_building: [],
  episode_review: ["episode_draft"],
  episode_approval: ["episode_draft"],
  completed: ["episode_draft", "story_arc", "episode_roadmap", "universe_summary"],
  story_director: [
    "universe_summary",
    "world_foundation",
    "character_collection",
    "relationship_overview",
    "story_arc",
    "episode_roadmap",
    "episode_draft",
  ],
};

export interface ApprovalGateResolution {
  approvalKind:
    | "concept"
    | "universe_creation_authorize"
    | "universe_section"
    | "universe_final"
    | "arc_final"
    | "episode_final";
  nextStage: CreationStage;
  nextActiveArtifactType: CreationArtifactType | null;
  artifactsToApprove: CreationArtifactType[];
  triggersWorkflow: WorkflowType | null;
}

export function validateApprovalGate(params: {
  session: CreationSessionEntity;
  artifact: CreationArtifactEntity;
  userId: string;
  expectedRevision: number;
  intent?: UserIntent;
}): ApprovalGateResolution {
  const { session, artifact, userId, expectedRevision, intent = "approve" } = params;

  if (session.userId !== userId) {
    throw new ForbiddenError("You do not have permission to approve this creation session.");
  }
  if (session.status === "archived") {
    throw new ConflictError("Cannot approve artifacts on an archived creation session.");
  }
  if (session.status === "paused") {
    throw new ConflictError("Resume this paused session before approving artifacts.");
  }
  const isAuthorizeBriefIntent =
    intent === "authorize_universe_creation" &&
    session.stage === "universe_creation_confirmation" &&
    artifact.artifactType === "universe_creation_brief";
  if (intent !== "approve" && !isAuthorizeBriefIntent) {
    throw new ConflictError(
      `Intent '${intent}' cannot advance an approval gate; explicit approval is required.`,
    );
  }
  if (artifact.sessionId !== session.id) {
    throw new ForbiddenError("Artifact does not belong to this creation session.");
  }
  if (artifact.status === "superseded") {
    throw new ConflictError("Cannot approve a superseded artifact revision.", "STALE_VERSION");
  }
  if (artifact.revision !== expectedRevision) {
    throw new ConflictError(
      `Artifact revision mismatch (expected ${expectedRevision}, actual ${artifact.revision}).`,
      "STALE_VERSION",
    );
  }

  const allowedTypes = STAGE_ALLOWED_ARTIFACTS[session.stage];
  if (!allowedTypes.includes(artifact.artifactType)) {
    throw new ConflictError(
      `Artifact '${artifact.artifactType}' cannot be approved during stage '${session.stage}'.`,
    );
  }

  if (
    artifact.artifactType === "story_concept" &&
    (session.stage === "concept_review" || session.stage === "concept_approval")
  ) {
    return {
      approvalKind: "concept",
      nextStage: "universe_creation_confirmation",
      nextActiveArtifactType: "universe_creation_brief",
      artifactsToApprove: ["story_concept"],
      triggersWorkflow: null,
    };
  }

  if (
    artifact.artifactType === "universe_creation_brief" &&
    session.stage === "universe_creation_confirmation"
  ) {
    return {
      approvalKind: "universe_creation_authorize",
      nextStage: "universe_building",
      nextActiveArtifactType: null,
      artifactsToApprove: ["universe_creation_brief"],
      triggersWorkflow: "universe",
    };
  }

  if (artifact.artifactType === "world_foundation" && session.stage === "world_foundation_review") {
    return {
      approvalKind: "universe_section",
      nextStage: "character_review",
      nextActiveArtifactType: "character_collection",
      artifactsToApprove: ["world_foundation"],
      triggersWorkflow: null,
    };
  }

  if (
    (artifact.artifactType === "character_collection" ||
      artifact.artifactType === "relationship_overview") &&
    session.stage === "character_review"
  ) {
    return {
      approvalKind: "universe_section",
      nextStage: "universe_review",
      nextActiveArtifactType: "universe_summary",
      artifactsToApprove: ["character_collection", "relationship_overview"],
      triggersWorkflow: null,
    };
  }

  if (
    (artifact.artifactType === "universe_summary" ||
      artifact.artifactType === "world_foundation" ||
      artifact.artifactType === "character_collection" ||
      artifact.artifactType === "relationship_overview") &&
    (session.stage === "world_foundation_review" ||
      session.stage === "character_review" ||
      session.stage === "universe_review" ||
      session.stage === "universe_approval")
  ) {
    return {
      approvalKind: "universe_final",
      nextStage: "arc_building",
      nextActiveArtifactType: null,
      artifactsToApprove: [
        "world_foundation",
        "character_collection",
        "relationship_overview",
        "universe_summary",
      ],
      triggersWorkflow: "arc",
    };
  }

  if (
    (artifact.artifactType === "story_arc" || artifact.artifactType === "episode_roadmap") &&
    (session.stage === "arc_review" ||
      session.stage === "arc_approval" ||
      session.stage === "story_director")
  ) {
    return {
      approvalKind: "arc_final",
      nextStage: "episode_building",
      nextActiveArtifactType: null,
      artifactsToApprove: ["story_arc", "episode_roadmap"],
      triggersWorkflow: "episode",
    };
  }

  if (
    artifact.artifactType === "episode_draft" &&
    (session.stage === "episode_review" ||
      session.stage === "episode_approval" ||
      session.stage === "story_director")
  ) {
    return {
      approvalKind: "episode_final",
      nextStage: session.mode === "story_director" ? "story_director" : "completed",
      nextActiveArtifactType: "episode_draft",
      artifactsToApprove: ["episode_draft"],
      triggersWorkflow: null,
    };
  }

  throw new ConflictError(
    `No approval transition exists for '${artifact.artifactType}' at stage '${session.stage}'.`,
  );
}

const ARTIFACT_SCHEMA_BY_TYPE = {
  story_concept: storyConceptArtifactSchema,
  universe_creation_brief: universeCreationBriefArtifactSchema,
  world_foundation: worldFoundationArtifactSchema,
  character_collection: characterCollectionArtifactSchema,
  relationship_overview: relationshipOverviewArtifactSchema,
  universe_summary: universeSummaryArtifactSchema,
  story_arc: storyArcArtifactSchema,
  episode_roadmap: episodeRoadmapArtifactSchema,
  episode_draft: episodeDraftArtifactSchema,
} as const;

export function validateArtifactContent(
  artifactType: CreationArtifactType,
  content: unknown,
): Record<string, unknown> {
  const schema = ARTIFACT_SCHEMA_BY_TYPE[artifactType];
  const parsed = schema.safeParse(content);
  if (!parsed.success) {
    throw new ValidationError(`Invalid ${artifactType} artifact content.`, {
      issues: parsed.error.issues,
    });
  }
  return parsed.data;
}

const PATCHABLE_TOP_LEVEL_FIELDS: Record<CreationArtifactType, ReadonlySet<string>> = {
  story_concept: new Set([
    "title",
    "logline",
    "premise",
    "genre",
    "subgenres",
    "tone",
    "targetAudience",
    "contentBoundaries",
    "settingHook",
    "protagonistHook",
    "centralConflict",
    "centralMystery",
    "stakes",
    "narrativePotential",
    "episode1Hook",
    "themes",
    "targetFormat",
    "targetDurationMinutes",
    "targetEpisodeCount",
    "notes",
  ]),
  universe_creation_brief: new Set([
    "workingUniverseTitle",
    "universeType",
    "genre",
    "tone",
    "settingDirection",
    "worldCharacteristics",
    "importantWorldRulesOrAssumptions",
    "plannedCharacters",
    "relationshipsAndConflicts",
    "narrativeFoundation",
    "creativeDirection",
    "willEstablish",
    "nextStepsSummary",
    "confirmationPrompt",
  ]),
  world_foundation: new Set([
    "name",
    "description",
    "premise",
    "genre",
    "subgenres",
    "tone",
    "emotionalPalette",
    "targetAudience",
    "contentBoundaries",
    "worldOverview",
    "geographySummary",
    "historyAndTimeline",
    "societyAndCulture",
    "factions",
    "powerOrTechSystems",
    "centralConflicts",
    "centralMysteries",
    "worldRules",
    "locations",
  ]),
  character_collection: new Set(["characters", "notes"]),
  relationship_overview: new Set(["relationships", "summary"]),
  universe_summary: new Set([
    "name",
    "description",
    "premise",
    "genre",
    "tone",
    "worldOverview",
    "centralConflicts",
    "highlights",
    "readinessSummary",
  ]),
  story_arc: new Set([
    "name",
    "synopsis",
    "centralConflict",
    "theme",
    "tone",
    "stakes",
    "mainDramaticQuestion",
    "primaryAntagonists",
    "secondaryAntagonists",
    "beginningState",
    "middleState",
    "endState",
    "phases",
    "characterJourneys",
    "milestones",
    "majorRevelations",
    "unresolvedPlotThreads",
    "autoGenerationConfig",
  ]),
  episode_roadmap: new Set(["arcName", "items"]),
  episode_draft: new Set([
    "title",
    "synopsis",
    "format",
    "durationMinutes",
    "structuredContent",
    "renderedContent",
  ]),
};

const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

function structuredCloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function hasMatchingId(item: unknown, targetId: string): boolean {
  return isPlainRecord(item) && item.id === targetId;
}

function decodeJsonPointerToken(token: string): string {
  return token.replace(/~1/g, "/").replace(/~0/g, "~");
}

function parsePatchPathSegments(
  rawPath: string,
  operation: ArtifactPatch["operation"],
  artifactType: CreationArtifactType,
): string[] {
  let normalized = rawPath.trim();
  if (!normalized || normalized === "$") {
    return [];
  }

  if (normalized.startsWith("$.") || normalized.startsWith("$/") || normalized.startsWith("$[")) {
    normalized = normalized.slice(1);
  }

  const isJsonPointer = normalized.startsWith("/");
  const sep = isJsonPointer ? "/" : ".";
  normalized = normalized.replace(/\[(['"]?)([^[\]'"]+)\1\]/g, `${sep}$2`);

  const rawSegments = isJsonPointer
    ? normalized.split("/").map((s) => decodeJsonPointerToken(s.trim()))
    : normalized.split(/[./]/).map((s) => s.trim());

  const segments = rawSegments.filter(Boolean);

  for (const segment of segments) {
    if (FORBIDDEN_PATH_SEGMENTS.has(segment)) {
      throw new ValidationError(`Forbidden patch path segment '${segment}'.`);
    }
  }

  if (
    segments.length > 1 &&
    (segments[0] === "artifactContent" || segments[0] === "content") &&
    !PATCHABLE_TOP_LEVEL_FIELDS[artifactType].has(segments[0])
  ) {
    segments.shift();
  }

  if (operation === "append_item" && segments.length > 1 && segments[segments.length - 1] === "-") {
    segments.pop();
  }

  return segments;
}

function resolveArrayTargetIndex(arr: unknown[], key: string, fullPath: string): number {
  if (/^\d+$/.test(key)) {
    const idx = Number.parseInt(key, 10);
    if (idx >= 0 && idx < arr.length) {
      return idx;
    }
  }
  const byId = arr.findIndex((item) => hasMatchingId(item, key));
  if (byId !== -1) {
    return byId;
  }
  throw new ValidationError(`Array element '${key}' not found in '${fullPath}'.`);
}

function mergePlainRecords(existing: unknown, updates: Record<string, unknown>): Record<string, unknown> {
  const existingObj = isPlainRecord(existing) ? existing : {};
  return {
    ...existingObj,
    ...updates,
  };
}

function updateArrayElementWithValue(
  arr: unknown[],
  targetIndex: number,
  rawValue: unknown,
  requireObjectPayload: boolean,
): void {
  const currentItem = arr[targetIndex];
  if (isPlainRecord(currentItem)) {
    if (!isPlainRecord(rawValue)) {
      throw new ValidationError("update_item value must be an object when updating object items.");
    }
    const patchFields = isPlainRecord(rawValue.fields) ? rawValue.fields : rawValue;
    const { index: _ignoredIndex, fields: _ignoredFields, ...rest } = patchFields;
    arr[targetIndex] = {
      ...currentItem,
      ...rest,
    };
    return;
  }
  if (requireObjectPayload && !isPlainRecord(rawValue)) {
    throw new ValidationError("update_item value must be an object containing 'id' or 'index'.");
  }
  arr[targetIndex] = isPlainRecord(rawValue) && "value" in rawValue ? rawValue.value : rawValue;
}

function applySinglePatch(
  target: Record<string, unknown>,
  artifactType: CreationArtifactType,
  patch: ArtifactPatch,
): string[] {
  const segments = parsePatchPathSegments(patch.path, patch.operation, artifactType);

  if (segments.length === 0) {
    throw new ValidationError("Patch path must not be empty.");
  }

  const topField = segments[0];
  if (!topField || !PATCHABLE_TOP_LEVEL_FIELDS[artifactType].has(topField)) {
    throw new ValidationError(
      `Field '${topField ?? ""}' cannot be patched on artifact type '${artifactType}'.`,
    );
  }

  let cursor: unknown = target;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const key = segments[i];
    if (!key) {
      throw new ValidationError(`Patch path '${patch.path}' contains an empty segment.`);
    }
    if (isUnknownArray(cursor)) {
      const targetIdx = resolveArrayTargetIndex(cursor, key, patch.path);
      cursor = cursor[targetIdx];
    } else if (isPlainRecord(cursor)) {
      if (
        cursor[key] === undefined &&
        (patch.operation === "replace_field" || patch.operation === "merge_object")
      ) {
        cursor[key] = {};
      }
      cursor = cursor[key];
    } else {
      throw new ValidationError(`Patch path '${patch.path}' does not resolve to a container.`);
    }
  }

  const leafKey = segments[segments.length - 1];
  if (!leafKey) {
    throw new ValidationError("Patch path must not be empty.");
  }

  if (patch.operation === "replace_field") {
    if (isUnknownArray(cursor)) {
      const targetIdx = resolveArrayTargetIndex(cursor, leafKey, patch.path);
      cursor[targetIdx] = patch.value;
    } else if (isPlainRecord(cursor)) {
      cursor[leafKey] = patch.value;
    } else {
      throw new ValidationError(`Cannot replace field at '${patch.path}'.`);
    }
  } else if (patch.operation === "merge_object") {
    if (!isPlainRecord(patch.value)) {
      throw new ValidationError("merge_object patch value must be a plain object.");
    }
    if (isUnknownArray(cursor)) {
      const targetIdx = resolveArrayTargetIndex(cursor, leafKey, patch.path);
      cursor[targetIdx] = mergePlainRecords(cursor[targetIdx], patch.value);
    } else if (isPlainRecord(cursor)) {
      cursor[leafKey] = mergePlainRecords(cursor[leafKey], patch.value);
    } else {
      throw new ValidationError(`merge_object requires object container at '${patch.path}'.`);
    }
  } else if (patch.operation === "append_item") {
    if (!isPlainRecord(cursor)) {
      throw new ValidationError(`append_item requires object container at '${patch.path}'.`);
    }
    const arr = cursor[leafKey];
    if (!isUnknownArray(arr)) {
      throw new ValidationError(`append_item target '${patch.path}' must be an array.`);
    }
    arr.push(patch.value);
  } else if (patch.operation === "update_item") {
    if (isUnknownArray(cursor)) {
      const targetIndex = resolveArrayTargetIndex(cursor, leafKey, patch.path);
      updateArrayElementWithValue(cursor, targetIndex, patch.value, false);
    } else if (isPlainRecord(cursor)) {
      const arr = cursor[leafKey];
      if (!isUnknownArray(arr)) {
        throw new ValidationError(`update_item target '${patch.path}' must be an array.`);
      }
      if (!isPlainRecord(patch.value)) {
        throw new ValidationError("update_item value must be an object containing 'id' or 'index'.");
      }
      const payload = patch.value;
      let targetIndex = -1;
      if (typeof payload.id === "string") {
        const targetId = payload.id;
        targetIndex = arr.findIndex((item) => hasMatchingId(item, targetId));
      } else if (typeof payload.index === "number" && Number.isInteger(payload.index)) {
        targetIndex = payload.index;
      }
      if (targetIndex < 0 || targetIndex >= arr.length) {
        throw new ValidationError(`update_item could not find item in '${patch.path}'.`);
      }
      updateArrayElementWithValue(arr, targetIndex, payload, true);
    } else {
      throw new ValidationError(`update_item requires object container at '${patch.path}'.`);
    }
  } else if (isUnknownArray(cursor)) {
    const targetIndex = resolveArrayTargetIndex(cursor, leafKey, patch.path);
    cursor.splice(targetIndex, 1);
  } else if (isPlainRecord(cursor)) {
    const arr = cursor[leafKey];
    if (!isUnknownArray(arr)) {
      throw new ValidationError(`remove_item target '${patch.path}' must be an array.`);
    }
    const valueRecord = isPlainRecord(patch.value) ? patch.value : null;
    const matchId =
      typeof patch.value === "string"
        ? patch.value
        : valueRecord && typeof valueRecord.id === "string"
          ? valueRecord.id
          : null;
    if (matchId) {
      cursor[leafKey] = arr.filter((item) =>
        typeof item === "string" ? item !== matchId : !hasMatchingId(item, matchId),
      );
    } else if (typeof patch.value === "number" && Number.isInteger(patch.value)) {
      arr.splice(patch.value, 1);
    } else {
      throw new ValidationError("remove_item value must be an item id string or index.");
    }
  } else {
    throw new ValidationError(`remove_item requires object container at '${patch.path}'.`);
  }

  return patch.affectedFields.length > 0 ? patch.affectedFields : [segments.join(".")];
}

export function applyArtifactPatches(params: {
  artifactType: CreationArtifactType;
  baseRevision: number;
  currentContent: Record<string, unknown>;
  patches: ArtifactPatch[];
}): {
  content: Record<string, unknown>;
  affectedFields: string[];
} {
  const { artifactType, baseRevision, currentContent, patches } = params;
  if (patches.length === 0) {
    throw new ValidationError("At least one patch is required.");
  }

  const draft = structuredCloneJson(currentContent);
  const affected = new Set<string>();

  for (const rawPatch of patches) {
    const parsedPatch = artifactPatchSchema.safeParse(rawPatch);
    if (!parsedPatch.success) {
      throw new ValidationError("Invalid artifact patch.", {
        issues: parsedPatch.error.issues,
      });
    }
    const patch = parsedPatch.data;
    if (patch.targetArtifactType !== artifactType) {
      throw new ValidationError(
        `Patch targetArtifactType '${patch.targetArtifactType}' does not match '${artifactType}'.`,
      );
    }
    if (patch.baseRevision !== baseRevision) {
      throw new ConflictError(
        `Patch baseRevision (${patch.baseRevision}) does not match artifact revision (${baseRevision}).`,
        "STALE_VERSION",
      );
    }
    const fields = applySinglePatch(draft, artifactType, patch);
    for (const field of fields) {
      affected.add(field);
    }
  }

  const validated = validateArtifactContent(artifactType, draft);
  return {
    content: validated,
    affectedFields: Array.from(affected),
  };
}

export interface CreativeBriefUpdate {
  workingTitle?: string;
  titleHint?: string;
  premise?: string;
  genre?: string;
  subgenres?: string[];
  tone?: string;
  narrativeHook?: string;
  targetAudience?: string | null;
  contentBoundaries?: CreativeBrief["contentBoundaries"];
  settingSummary?: string;
  protagonistConcept?: string;
  antagonistConcept?: string;
  centralConflict?: string;
  centralMystery?: string;
  stakes?: string;
  themes?: string[];
  requestedFormat?: CreativeBrief["requestedFormat"];
  requestedDurationMinutes?: number | null;
  targetEpisodeCount?: number | null;
  addUserConstraints?: string[];
  addAiProposals?: string[];
  addAcceptedDecisions?: CreativeBrief["acceptedDecisions"];
  addDelegatedDimensions?: string[];
  openQuestions?: string[];
}

function dedupeStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of values) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

export function mergeCreativeBrief(
  existingRaw: CreativeBrief | Record<string, unknown> | undefined,
  update: CreativeBriefUpdate,
): CreativeBrief {
  const existing = creativeBriefSchema.parse(existingRaw ?? {});
  const decisionMap = new Map(existing.acceptedDecisions.map((d) => [d.field, d]));

  for (const nextDecision of update.addAcceptedDecisions ?? []) {
    const current = decisionMap.get(nextDecision.field);
    // Preserve explicit user-pinned decisions unless the user explicitly updates them.
    if (current && current.source === "user" && nextDecision.source !== "user") {
      continue;
    }
    decisionMap.set(nextDecision.field, nextDecision);
  }

  const userDecisionFields = new Set(
    Array.from(decisionMap.values())
      .filter((d) => d.source === "user")
      .map((d) => d.field),
  );

  const pickField = <T>(fieldName: string, currentValue: T, candidate: T | undefined): T => {
    if (candidate === undefined) {
      return currentValue;
    }
    if (
      userDecisionFields.has(fieldName) &&
      !(update.addAcceptedDecisions ?? []).some((d) => d.field === fieldName && d.source === "user")
    ) {
      return currentValue;
    }
    if (typeof candidate === "string" && candidate.trim().length === 0) {
      return currentValue;
    }
    return candidate;
  };

  return creativeBriefSchema.parse({
    ...existing,
    workingTitle: pickField(
      "workingTitle",
      existing.workingTitle ?? existing.titleHint,
      update.workingTitle ?? update.titleHint,
    ),
    titleHint: pickField("titleHint", existing.titleHint, update.titleHint ?? update.workingTitle),
    premise: pickField("premise", existing.premise, update.premise),
    genre: pickField("genre", existing.genre, update.genre),
    subgenres:
      update.subgenres && update.subgenres.length > 0
        ? dedupeStrings([...existing.subgenres, ...update.subgenres]).slice(0, 10)
        : existing.subgenres,
    tone: pickField("tone", existing.tone, update.tone),
    narrativeHook: pickField("narrativeHook", existing.narrativeHook, update.narrativeHook),
    targetAudience: pickField("targetAudience", existing.targetAudience, update.targetAudience),
    contentBoundaries:
      update.contentBoundaries !== undefined
        ? {
            ageRating: pickField(
              "ageRating",
              existing.contentBoundaries.ageRating,
              update.contentBoundaries.ageRating,
            ),
            exclusions:
              update.contentBoundaries.exclusions.length > 0
                ? dedupeStrings([
                    ...existing.contentBoundaries.exclusions,
                    ...update.contentBoundaries.exclusions,
                  ])
                : existing.contentBoundaries.exclusions,
            notes: update.contentBoundaries.notes ?? existing.contentBoundaries.notes,
          }
        : existing.contentBoundaries,
    settingSummary: pickField("settingSummary", existing.settingSummary, update.settingSummary),
    protagonistConcept: pickField(
      "protagonistConcept",
      existing.protagonistConcept,
      update.protagonistConcept,
    ),
    antagonistConcept: pickField(
      "antagonistConcept",
      existing.antagonistConcept,
      update.antagonistConcept,
    ),
    centralConflict: pickField("centralConflict", existing.centralConflict, update.centralConflict),
    centralMystery: pickField("centralMystery", existing.centralMystery, update.centralMystery),
    stakes: pickField("stakes", existing.stakes, update.stakes),
    themes:
      update.themes && update.themes.length > 0
        ? dedupeStrings([...existing.themes, ...update.themes]).slice(0, 12)
        : existing.themes,
    requestedFormat: pickField("requestedFormat", existing.requestedFormat, update.requestedFormat),
    requestedDurationMinutes: pickField(
      "requestedDurationMinutes",
      existing.requestedDurationMinutes,
      update.requestedDurationMinutes,
    ),
    targetEpisodeCount: pickField(
      "targetEpisodeCount",
      existing.targetEpisodeCount,
      update.targetEpisodeCount,
    ),
    userConstraints: dedupeStrings([
      ...existing.userConstraints,
      ...(update.addUserConstraints ?? []),
    ]),
    aiProposals: dedupeStrings([...existing.aiProposals, ...(update.addAiProposals ?? [])]),
    acceptedDecisions: Array.from(decisionMap.values()),
    delegatedDimensions: dedupeStrings([
      ...existing.delegatedDimensions,
      ...(update.addDelegatedDimensions ?? []),
    ]),
    openQuestions:
      update.openQuestions !== undefined
        ? dedupeStrings(update.openQuestions).slice(0, 3)
        : existing.openQuestions,
  });
}

const CONCEPT_FIELD_TO_DECISION_TOPIC: ReadonlyArray<{
  field: keyof StoryConceptArtifact;
  topic: string;
  relatedSections: string[];
}> = [
  { field: "title", topic: "working_title", relatedSections: ["title"] },
  { field: "logline", topic: "logline", relatedSections: ["logline", "premise"] },
  { field: "premise", topic: "premise", relatedSections: ["premise", "logline"] },
  { field: "genre", topic: "genre", relatedSections: ["genre", "tone"] },
  { field: "tone", topic: "tone", relatedSections: ["tone", "episode1Hook"] },
  {
    field: "protagonistHook",
    topic: "protagonist",
    relatedSections: ["protagonistHook", "centralConflict", "episode1Hook"],
  },
  {
    field: "settingHook",
    topic: "setting",
    relatedSections: ["settingHook", "premise", "episode1Hook"],
  },
  {
    field: "centralConflict",
    topic: "central_conflict",
    relatedSections: ["centralConflict", "stakes", "episode1Hook"],
  },
  {
    field: "centralMystery",
    topic: "central_mystery",
    relatedSections: ["centralMystery", "centralConflict"],
  },
  { field: "stakes", topic: "stakes", relatedSections: ["stakes", "centralConflict"] },
  { field: "themes", topic: "themes", relatedSections: ["themes", "premise"] },
  {
    field: "targetAudience",
    topic: "target_audience",
    relatedSections: ["targetAudience", "contentBoundaries"],
  },
  {
    field: "targetFormat",
    topic: "target_format",
    relatedSections: ["targetFormat"],
  },
  {
    field: "targetDurationMinutes",
    topic: "target_duration",
    relatedSections: ["targetDurationMinutes"],
  },
  {
    field: "targetEpisodeCount",
    topic: "target_episode_count",
    relatedSections: ["targetEpisodeCount"],
  },
];

export function buildBriefPatchFromConcept(
  concept: StoryConceptArtifact,
  options?: {
    existingBrief?: CreativeBrief | null;
    source?: "user" | "ai" | "mixed";
    changedFields?: string[];
    decidedAt?: string;
  },
): Partial<CreativeBrief> & {
  addUserConstraints?: string[];
  addAiProposals?: string[];
  recordDecisions?: Array<{
    field: string;
    value: string;
    source: "user" | "ai" | "mixed";
    decidedAt?: string;
  }>;
} {
  const source = options?.source ?? "mixed";
  const changed = options?.changedFields ? new Set(options.changedFields) : null;
  const decidedAt = options?.decidedAt ?? new Date().toISOString();
  const recordDecisions: Array<{
    field: string;
    value: string;
    source: "user" | "ai" | "mixed";
    decidedAt?: string;
  }> = [];

  const maybeRecord = (field: string, value: string | null | undefined, conceptField: string) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    if (changed && !changed.has(conceptField)) return;
    recordDecisions.push({
      field,
      value: trimmed.slice(0, 2000),
      source,
      decidedAt,
    });
  };

  maybeRecord("workingTitle", concept.title, "title");
  maybeRecord("premise", concept.premise, "premise");
  maybeRecord("genre", concept.genre, "genre");
  maybeRecord("tone", concept.tone, "tone");
  maybeRecord("centralConflict", concept.centralConflict, "centralConflict");
  maybeRecord("protagonistConcept", concept.protagonistHook, "protagonistHook");
  maybeRecord("settingSummary", concept.settingHook, "settingHook");
  maybeRecord("centralMystery", concept.centralMystery, "centralMystery");
  maybeRecord("stakes", concept.stakes, "stakes");
  maybeRecord("targetAudience", concept.targetAudience, "targetAudience");
  maybeRecord("requestedFormat", concept.targetFormat, "targetFormat");
  if (typeof concept.targetDurationMinutes === "number") {
    maybeRecord("requestedDurationMinutes", String(concept.targetDurationMinutes), "targetDurationMinutes");
  }
  if (typeof concept.targetEpisodeCount === "number") {
    maybeRecord("targetEpisodeCount", String(concept.targetEpisodeCount), "targetEpisodeCount");
  }
  if (concept.contentBoundaries.ageRating) {
    maybeRecord("ageRating", concept.contentBoundaries.ageRating, "contentBoundaries");
  }

  return {
    workingTitle: concept.title,
    titleHint: concept.title,
    premise: concept.premise,
    genre: concept.genre,
    subgenres: concept.subgenres,
    tone: concept.tone,
    narrativeHook: concept.logline,
    settingSummary: concept.settingHook,
    protagonistConcept: concept.protagonistHook,
    targetAudience: concept.targetAudience,
    contentBoundaries: concept.contentBoundaries,
    centralConflict: concept.centralConflict,
    ...(concept.centralMystery ? { centralMystery: concept.centralMystery } : {}),
    ...(concept.stakes ? { stakes: concept.stakes } : {}),
    themes: concept.themes,
    ...(concept.targetFormat ? { requestedFormat: concept.targetFormat } : {}),
    ...(typeof concept.targetDurationMinutes === "number"
      ? { requestedDurationMinutes: concept.targetDurationMinutes }
      : {}),
    ...(typeof concept.targetEpisodeCount === "number"
      ? { targetEpisodeCount: concept.targetEpisodeCount }
      : {}),
    ...(recordDecisions.length > 0 ? { recordDecisions } : {}),
  };
}

export function buildDecisionUpdatesFromConcept(params: {
  concept: StoryConceptArtifact;
  origin: CreativeDecisionOrigin;
  status: CreativeDecisionStatus;
  artifactRevision: number;
  changedFields?: string[];
  rationale?: string;
}): CreativeDecisionUpdate[] {
  const { concept, origin, artifactRevision, changedFields, rationale } = params;
  // Rule 1.4: AI proposals must never be automatically promoted to user_approved/user_established.
  const safeStatus: CreativeDecisionStatus =
    origin === "ai" && (params.status === "user_approved" || params.status === "user_established")
      ? "ai_proposed"
      : params.status;
  const changedSet = changedFields ? new Set(changedFields) : null;
  const updates: CreativeDecisionUpdate[] = [];

  for (const mapping of CONCEPT_FIELD_TO_DECISION_TOPIC) {
    if (changedSet && !changedSet.has(mapping.field)) continue;
    const raw = concept[mapping.field];
    const normalizedVal =
      typeof raw === "string"
        ? raw.trim()
        : typeof raw === "number" && Number.isFinite(raw)
          ? String(raw)
          : Array.isArray(raw)
            ? raw.filter((v): v is string => typeof v === "string" && v.trim().length > 0).join(", ")
            : "";
    if (!normalizedVal) continue;
    const canonicalTopic = normalizeCanonicalDecisionTopic(mapping.topic);
    updates.push({
      decisionKey: buildCanonicalDecisionKey({ topic: canonicalTopic, value: normalizedVal, status: safeStatus }),
      topic: canonicalTopic,
      value: normalizedVal.slice(0, 1950),
      status: safeStatus,
      origin,
      relatedSections: mapping.relatedSections,
      artifactType: "story_concept",
      artifactRevision,
      ...(rationale ? { rationale: rationale.trim().slice(0, 990) } : {}),
    });
  }
  const ageRating = concept.contentBoundaries.ageRating?.trim() ?? "";
  if (
    ageRating &&
    (!changedSet || changedSet.has("contentBoundaries") || changedSet.has("ageRating"))
  ) {
    updates.push({
      decisionKey: buildCanonicalDecisionKey({ topic: "age_rating", value: ageRating, status: safeStatus }),
      topic: "age_rating",
      value: ageRating.slice(0, 1950),
      status: safeStatus,
      origin,
      relatedSections: ["contentBoundaries"],
      artifactType: "story_concept",
      artifactRevision,
      ...(rationale ? { rationale: rationale.trim().slice(0, 990) } : {}),
    });
  }
  if (
    concept.contentBoundaries.exclusions.length > 0 &&
    (!changedSet || changedSet.has("contentBoundaries") || changedSet.has("exclusions"))
  ) {
    const exclusionsVal = concept.contentBoundaries.exclusions.join(", ");
    updates.push({
      decisionKey: buildCanonicalDecisionKey({
        topic: "content_boundaries",
        value: exclusionsVal,
        status: safeStatus,
      }),
      topic: "content_boundaries",
      value: exclusionsVal.slice(0, 1950),
      status: safeStatus,
      origin,
      relatedSections: ["contentBoundaries"],
      artifactType: "story_concept",
      artifactRevision,
      ...(rationale ? { rationale: rationale.trim().slice(0, 990) } : {}),
    });
  }
  return updates;
}

export function findPatchDecisionViolations(params: {
  patches: ArtifactPatch[];
  decisions: Array<CreationDecisionEntity | CreativeDecision>;
  userFeedbackText: string;
  targetSection?: string;
}): string[] {
  const { patches, decisions, userFeedbackText, targetSection } = params;
  const feedbackLower = userFeedbackText.toLowerCase();
  const targetLower = (targetSection ?? "").toLowerCase();
  const violations: string[] = [];

  const activeDecisions = decisions.filter((d) => d.status !== "superseded");
  const rejected = activeDecisions.filter((d) => d.status === "user_rejected");
  const protectedDecisions = activeDecisions.filter(
    (d) => d.status === "user_approved" || d.status === "user_established",
  );

  for (const patch of patches) {
    const serializedVal =
      typeof patch.value === "string"
        ? patch.value.toLowerCase()
        : JSON.stringify(patch.value ?? "").toLowerCase();

    for (const rej of rejected) {
      const rejVal = rej.value.toLowerCase().trim();
      if (rejVal.length < 4) continue;
      const userExplicitlyRevisited =
        feedbackLower.includes(rejVal) &&
        /\b(revisit|bring back|actually use|keep|restore|override|allow)\b/.test(feedbackLower);
      if (!userExplicitlyRevisited && serializedVal.includes(rejVal)) {
        violations.push(
          `Patch for '${patch.path}' reintroduces rejected idea '${rej.value}' (${rej.topic}).`,
        );
      }
    }

    const patchTopField = patch.path.split(/[./]/).filter(Boolean)[0] ?? "";
    const matchingMapping = CONCEPT_FIELD_TO_DECISION_TOPIC.find((m) => m.field === patchTopField);
    if (matchingMapping) {
      const canonicalMappingTopic = normalizeCanonicalDecisionTopic(matchingMapping.topic);
      const protectedMatch = protectedDecisions.find(
        (d) => normalizeCanonicalDecisionTopic(d.topic) === canonicalMappingTopic,
      );
      if (protectedMatch) {
        const topicKeywords = matchingMapping.topic.split("_");
        const fieldKeywords = [patchTopField.toLowerCase(), ...topicKeywords];
        const userTargetedField =
          fieldKeywords.some((kw) => feedbackLower.includes(kw) || targetLower.includes(kw)) ||
          feedbackLower.includes(protectedMatch.value.toLowerCase().slice(0, 24));
        // Note: if the user requested a change to protagonist/premise/setting, dependent fields may legitimately shift,
        // so only flag if an explicit 'user_approved' or 'user_established' production/axis decision is mutated silently.
        const isIndependentAxis =
          matchingMapping.topic === "genre" ||
          matchingMapping.topic === "tone" ||
          matchingMapping.topic === "working_title" ||
          matchingMapping.topic === "target_audience" ||
          matchingMapping.topic === "target_format" ||
          matchingMapping.topic === "target_duration" ||
          matchingMapping.topic === "target_episode_count";
        const isProductionAxis =
          matchingMapping.topic === "target_format" ||
          matchingMapping.topic === "target_duration" ||
          matchingMapping.topic === "target_episode_count";
        if (
          (protectedMatch.status === "user_approved" ||
            (isProductionAxis && protectedMatch.status === "user_established")) &&
          isIndependentAxis &&
          !userTargetedField &&
          serializedVal !== protectedMatch.value.toLowerCase().trim()
        ) {
          violations.push(
            `Patch for '${patch.path}' alters approved decision '${protectedMatch.topic}' without user request.`,
          );
        }
      }
    }
    if (patchTopField === "contentBoundaries") {
      const protectedRating = protectedDecisions.find((d) => d.topic.toLowerCase() === "age_rating");
      if (
        protectedRating &&
        !feedbackLower.includes("rating") &&
        !feedbackLower.includes("age") &&
        !targetLower.includes("rating") &&
        !serializedVal.includes(protectedRating.value.toLowerCase().trim())
      ) {
        violations.push(
          `Patch for '${patch.path}' alters approved decision 'age_rating' without user request.`,
        );
      }
    }
  }

  return violations;
}

export function buildUniverseSummaryFromArtifacts(params: {
  worldFoundation: WorldFoundationArtifact;
  characterCollection?: CharacterCollectionArtifact | null;
  relationshipOverview?: RelationshipOverviewArtifact | null;
}): UniverseSummaryArtifact {
  const { worldFoundation, characterCollection, relationshipOverview } = params;
  const characters = characterCollection?.characters ?? [];
  const relationships = relationshipOverview?.relationships ?? [];
  const highlights: string[] = [
    ...worldFoundation.worldRules.slice(0, 2).map((r) => `Rule: ${r.title}`),
    ...worldFoundation.locations.slice(0, 2).map((l) => `Location: ${l.name}`),
    ...characters.slice(0, 3).map((c) => `Character: ${c.name} (${c.role})`),
  ];

  return universeSummaryArtifactSchema.parse({
    name: worldFoundation.name,
    description: worldFoundation.description,
    premise: worldFoundation.premise,
    genre: worldFoundation.genre,
    tone: worldFoundation.tone,
    worldOverview: worldFoundation.worldOverview,
    ruleCount: worldFoundation.worldRules.length,
    locationCount: worldFoundation.locations.length,
    characterCount: characters.length,
    relationshipCount: relationships.length,
    centralConflicts: worldFoundation.centralConflicts,
    highlights: highlights.slice(0, 8),
    readinessSummary:
      characters.length > 0
        ? `${worldFoundation.worldRules.length} world rules, ${worldFoundation.locations.length} locations, ${characters.length} cast members, and ${relationships.length} relationships ready for Story Arc planning.`
        : "World foundation ready for character review.",
  });
}

export function inferCreationProgressPercent(
  stage: CreationStage,
  runStatus?: GenerationRunStatus | null,
): number {
  switch (stage) {
    case "idea_capture":
      return 5;
    case "concept_review":
    case "concept_approval":
      return 15;
    case "universe_creation_confirmation":
      return 22;
    case "universe_building":
      return runStatus === "awaiting_review" ? 40 : 28;
    case "world_foundation_review":
      return 45;
    case "character_review":
      return 55;
    case "universe_review":
    case "universe_approval":
      return 65;
    case "arc_building":
      return runStatus === "awaiting_review" ? 75 : 70;
    case "arc_review":
    case "arc_approval":
      return 80;
    case "episode_building":
      return runStatus === "awaiting_review" ? 90 : 85;
    case "episode_review":
    case "episode_approval":
      return 95;
    case "completed":
    case "story_director":
      return 100;
  }
}

export function inferCreationStageStatusMessage(params: {
  stage: CreationStage;
  mode: CreationSessionMode;
  runStatus?: GenerationRunStatus | null;
  currentNode?: string | null;
}): string {
  const { stage, runStatus, currentNode } = params;
  if (runStatus === "failed") {
    return "Generation paused due to a recoverable error. You can retry the step right here.";
  }
  if (isStageActiveGeneration(stage)) {
    const nodeSuffix = currentNode ? ` (${currentNode})` : "";
    if (stage === "universe_building") {
      return `Building your Universe Bible, rules, locations, and cast${nodeSuffix}...`;
    }
    if (stage === "arc_building") {
      return `Planning your Story Arc and episode roadmap${nodeSuffix}...`;
    }
    return `Writing, structuring, evaluating, and voicing Episode 1${nodeSuffix}...`;
  }

  switch (stage) {
    case "idea_capture":
      return "Share your story spark or ask me to pitch an opening direction.";
    case "concept_review":
    case "concept_approval":
      return "Review and refine your Story Concept, or approve it to prepare the Universe Creation Brief.";
    case "universe_creation_confirmation":
      return "Concept approved. Review the Universe Creation Brief and confirm when you are ready to build this universe.";
    case "world_foundation_review":
      return "Review your World Foundation, rules, and key locations.";
    case "character_review":
      return "Review your cast profiles and key character relationships.";
    case "universe_review":
    case "universe_approval":
      return "Final Universe review — approve to lock canon and generate your Story Arc.";
    case "arc_review":
    case "arc_approval":
      return "Review your Story Arc and Episode Roadmap, or approve to generate Episode 1.";
    case "episode_review":
    case "episode_approval":
      return "Episode 1 draft is ready — read, listen, request revisions, or approve.";
    case "universe_building":
    case "arc_building":
    case "episode_building":
      return "Generation in progress...";
    case "completed":
    case "story_director":
      return "Your Universe, Story Arc, and Episode 1 are live. Continue directing what happens next.";
  }
}

export interface ReconciledDecisionResult {
  supersededDecisionIds: string[];
  updatesToApply: CreativeDecisionUpdate[];
}

const UUID_VALUE_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuidValue(value: unknown): value is string {
  return typeof value === "string" && UUID_VALUE_REGEX.test(value.trim());
}

export function reconcileCreativeDecisions(params: {
  existingDecisions: Array<CreationDecisionEntity | CreativeDecision>;
  incomingUpdates: CreativeDecisionUpdate[];
  sourceMessageId?: string;
  supersedeProtectedOnUserDirectedRevision?: boolean;
}): ReconciledDecisionResult {
  const {
    existingDecisions,
    incomingUpdates,
    sourceMessageId,
    supersedeProtectedOnUserDirectedRevision = false,
  } = params;
  const activeByCanonicalTopic = new Map<string, Array<CreationDecisionEntity | CreativeDecision>>();
  const rejectedValuesByCanonicalTopic = new Map<string, Set<string>>();

  for (const decision of existingDecisions) {
    const canonicalTopic = normalizeCanonicalDecisionTopic(decision.topic);
    if (decision.status === "user_rejected") {
      const rejectedSet = rejectedValuesByCanonicalTopic.get(canonicalTopic) ?? new Set<string>();
      rejectedSet.add(decision.value.trim().toLowerCase());
      rejectedValuesByCanonicalTopic.set(canonicalTopic, rejectedSet);
      continue;
    }
    if (decision.status === "superseded") {
      continue;
    }
    const existingList = activeByCanonicalTopic.get(canonicalTopic) ?? [];
    existingList.push(decision);
    activeByCanonicalTopic.set(canonicalTopic, existingList);
  }

  const supersededDecisionIds: string[] = [];
  const updatesByKey = new Map<string, CreativeDecisionUpdate>();
  const normalizedCallerSourceMessageId =
    typeof sourceMessageId === "string" && sourceMessageId.trim().length > 0
      ? sourceMessageId.trim()
      : undefined;

  for (const update of incomingUpdates) {
    const canonicalTopic = normalizeCanonicalDecisionTopic(update.topic);
    const normalizedVal = update.value.trim().toLowerCase();
    // Never automatically promote AI-origin updates to user_approved or user_established.
    const safeStatus: CreativeDecisionStatus =
      update.origin === "ai" &&
      (update.status === "user_approved" || update.status === "user_established")
        ? "ai_proposed"
        : update.status;

    const priorList = activeByCanonicalTopic.get(canonicalTopic) ?? [];
    const rejectedSet = rejectedValuesByCanonicalTopic.get(canonicalTopic);
    if (
      rejectedSet?.has(normalizedVal) &&
      !update.allowOverrideRejected &&
      update.origin === "ai"
    ) {
      // Do not re-propose an explicitly rejected direction via AI unless user overrides.
      continue;
    }

    const isAuthoritativeChange =
      update.origin === "user" ||
      safeStatus === "user_approved" ||
      safeStatus === "user_established" ||
      safeStatus === "superseded";

    const hasProtectedPrior = priorList.some(
      (prior) =>
        (prior.status === "user_approved" || prior.status === "user_established") &&
        prior.value.trim().toLowerCase() !== normalizedVal,
    );

    if (hasProtectedPrior && !isAuthoritativeChange && !supersedeProtectedOnUserDirectedRevision) {
      // Preserve user-approved/established decisions against unrequested AI proposal overwrites.
      continue;
    }

    for (const prior of priorList) {
      const priorVal = prior.value.trim().toLowerCase();
      const priorCanonicalMatch = prior.topic.trim().toLowerCase() === canonicalTopic;
      const shouldSupersede =
        safeStatus === "user_rejected"
          ? priorVal === normalizedVal
          : isAuthoritativeChange
            ? priorVal !== normalizedVal || !priorCanonicalMatch
            : (prior.status === "ai_proposed" || prior.status === "needs_clarification") &&
              (priorVal !== normalizedVal || !priorCanonicalMatch);

      if (shouldSupersede) {
        supersededDecisionIds.push(prior.id);
      } else if (supersedeProtectedOnUserDirectedRevision && priorVal !== normalizedVal) {
        supersededDecisionIds.push(prior.id);
      }
    }

    const safeSourceMessageId = isValidUuidValue(update.sourceMessageId)
      ? update.sourceMessageId.trim()
      : normalizedCallerSourceMessageId;
    const safeSupersededById = isValidUuidValue(update.supersededByDecisionId)
      ? update.supersededByDecisionId.trim()
      : undefined;

    const decisionKey =
      update.decisionKey ??
      buildCanonicalDecisionKey({
        topic: canonicalTopic,
        value: update.value,
        status: safeStatus,
      });

    const {
      sourceMessageId: _dropSourceMsg,
      supersededByDecisionId: _dropSuperseded,
      status: _dropStatus,
      topic: _dropTopic,
      decisionKey: _dropKey,
      ...rest
    } = update;

    updatesByKey.set(decisionKey, {
      ...rest,
      decisionKey,
      topic: canonicalTopic,
      status: safeStatus,
      ...(safeSourceMessageId ? { sourceMessageId: safeSourceMessageId } : {}),
      ...(safeSupersededById ? { supersededByDecisionId: safeSupersededById } : {}),
    });
  }

  return {
    supersededDecisionIds: Array.from(new Set(supersededDecisionIds)),
    updatesToApply: Array.from(updatesByKey.values()),
  };
}

export function extractCreatorPreferencesFromMessage(params: {
  messageText: string;
  existingPreferences?: CreatorPreference[];
  nowIso: string;
}): CreatorPreference[] {
  const { messageText, existingPreferences = [], nowIso } = params;
  const byKey = new Map<string, CreatorPreference>(
    existingPreferences.map((pref) => [pref.preferenceKey, pref]),
  );
  const text = messageText.trim();
  const lower = text.toLowerCase();

  const rules: Array<{
    key: string;
    category: CreatorPreference["category"];
    pattern: RegExp;
    buildLabel: (match: RegExpMatchArray) => string;
  }> = [
    {
      key: "pacing_style",
      category: "pacing",
      pattern: /\b(slow[\s-]?burn|fast[\s-]?paced|tight pacing|concise episodes?|short episodes?|under \d+ minutes?)\b/i,
      buildLabel: (m) => `Prefers ${m[0].toLowerCase()}`,
    },
    {
      key: "tone_preference",
      category: "tone",
      pattern: /\b(noir|dark and gritty|hopeful|character[\s-]?driven|psychological|grounded realism|bleak|bittersweet|satirical)\b/i,
      buildLabel: (m) => `Favors ${m[0].toLowerCase()} tone`,
    },
    {
      key: "content_guardrail",
      category: "content_boundary",
      pattern: /\b(no graphic gore|no excessive violence|avoid cliches?|keep it pg-13|family[\s-]?friendly|no gratuitous)\b/i,
      buildLabel: (m) => `Content boundary: ${m[0].toLowerCase()}`,
    },
    {
      key: "collaboration_preference",
      category: "collaboration_style",
      pattern: /\b(stop asking too many questions|just suggest|challenge me|always run changes by me|explain your reasoning|give me alternatives?)\b/i,
      buildLabel: (m) => `Collaboration style: ${m[0].toLowerCase()}`,
    },
  ];

  for (const rule of rules) {
    const match = text.match(rule.pattern);
    if (match) {
      byKey.set(rule.key, {
        preferenceKey: rule.key,
        category: rule.category,
        preference: rule.buildLabel(match),
        evidence: text.slice(0, 200),
        confidence: lower.includes("always") || lower.includes("never") || lower.includes("no ") ? 0.92 : 0.78,
        updatedAt: nowIso,
      });
    }
  }

  return Array.from(byKey.values()).slice(-16);
}

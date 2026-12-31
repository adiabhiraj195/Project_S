import type {
  EpisodePlan,
  OutputFormat,
  SourceStoryBlueprint,
  StoryPreservationFinding,
  StoryPreservationReport,
  StructuredEpisode,
} from "@story-engine/contracts";
import { computeRequestFingerprint } from "@story-engine/shared";
import type {
  CharacterEntity,
  EpisodeEntity,
  EpisodeVersionEntity,
  LocationEntity,
} from "../repositories.js";

export interface SourceEpisodeRepresentation {
  episodeId: string;
  sourceVersionId: string;
  sourceVersionNumber: number;
  sourceFormat: OutputFormat;
  episodeTitle: string;
  synopsis: string;
  durationMinutes: number;
  narrationWordsPerMinute: number;
  wordCount: number;
  narrationWordCount: number;
  renderedContent: string;
  structuredContent: StructuredEpisode;
  participantCharacterIds: string[];
  locationIds: string[];
  canonAnchors: string[];
}

export function resolveVersionOutputFormat(
  _episode: Pick<EpisodeEntity, "format" | "outputFormat">,
  version: Pick<EpisodeVersionEntity, "outputFormat" | "structuredContent">,
): OutputFormat {
  return (
    version.outputFormat ??
    version.structuredContent.outputFormat ??
    version.structuredContent.format
  );
}

export function isEpisodeEligibleForConversion(episode: Pick<EpisodeEntity, "status">): boolean {
  return episode.status === "published" || episode.status === "approved";
}

export function isVersionApproved(
  episode: Pick<EpisodeEntity, "status" | "publishedVersionId">,
  version: Pick<EpisodeVersionEntity, "id" | "isPublished" | "reviewStatus" | "generationStatus">,
): boolean {
  if ((version.generationStatus ?? "completed") !== "completed") {
    return false;
  }
  if (version.reviewStatus === "approved" || version.isPublished) {
    return true;
  }
  return (
    episode.publishedVersionId === version.id &&
    (episode.status === "published" || episode.status === "approved")
  );
}

export function computeSourceVersionHash(
  version: Pick<EpisodeVersionEntity, "structuredContent" | "renderedContent">,
): string {
  return computeRequestFingerprint({
    structuredContent: version.structuredContent,
    renderedContent: version.renderedContent,
  });
}

export function collectStructuredCharacterIds(structured: StructuredEpisode): Set<string> {
  const ids = new Set<string>();

  for (const scene of structured.scenes) {
    for (const id of scene.charactersPresent) ids.add(id);
    for (const beat of scene.beats) {
      if (beat.type === "dialogue" && beat.speakerCharacterId) {
        ids.add(beat.speakerCharacterId);
      } else if (beat.type === "narration" && beat.speakerCharacterId) {
        ids.add(beat.speakerCharacterId);
      } else if (beat.type === "action") {
        for (const id of beat.characterIds) ids.add(id);
      }
    }
  }

  const payload = structured.formatPayload;
  if (payload) {
    switch (payload.outputFormat) {
      case "novel_prose":
      case "short_story":
        for (const sec of payload.sections) {
          for (const id of sec.charactersPresent) ids.add(id);
          for (const p of sec.paragraphs) {
            if (p.speakerCharacterId) ids.add(p.speakerCharacterId);
            for (const id of p.characterIds) ids.add(id);
          }
        }
        break;
      case "screenplay":
        for (const sc of payload.scenes) {
          for (const id of sc.charactersPresent) ids.add(id);
          for (const el of sc.elements) {
            if (el.type === "dialogue" && el.speakerCharacterId) {
              ids.add(el.speakerCharacterId);
            } else if (el.type === "action") {
              for (const id of el.characterIds) ids.add(id);
            }
          }
        }
        break;
      case "audiobook_narration":
        for (const seg of payload.segments) {
          for (const id of seg.charactersPresent) ids.add(id);
          for (const pas of seg.passages) {
            if (pas.speakerCharacterId) ids.add(pas.speakerCharacterId);
            for (const id of pas.characterIds) ids.add(id);
          }
        }
        break;
      case "stage_play":
        for (const cast of payload.castList) ids.add(cast.characterId);
        for (const act of payload.acts) {
          for (const sc of act.scenes) {
            for (const id of sc.charactersPresent) ids.add(id);
            for (const el of sc.elements) {
              if (el.type === "dialogue" && el.speakerCharacterId) {
                ids.add(el.speakerCharacterId);
              } else if (el.type === "stage_direction") {
                for (const id of el.characterIds) ids.add(id);
              }
            }
          }
        }
        break;
      case "interactive_fiction":
        for (const node of payload.nodes) {
          for (const id of node.charactersPresent) ids.add(id);
        }
        break;
    }
  }

  return ids;
}

export function collectStructuredLocationIds(structured: StructuredEpisode): Set<string> {
  const ids = new Set<string>();
  for (const scene of structured.scenes) {
    if (scene.locationId) ids.add(scene.locationId);
  }
  const payload = structured.formatPayload;
  if (payload) {
    switch (payload.outputFormat) {
      case "novel_prose":
      case "short_story":
        for (const sec of payload.sections) if (sec.locationId) ids.add(sec.locationId);
        break;
      case "screenplay":
        for (const sc of payload.scenes) if (sc.locationId) ids.add(sc.locationId);
        break;
      case "audiobook_narration":
        for (const seg of payload.segments) if (seg.locationId) ids.add(seg.locationId);
        break;
      case "stage_play":
        for (const act of payload.acts) {
          for (const sc of act.scenes) if (sc.locationId) ids.add(sc.locationId);
        }
        break;
      case "interactive_fiction":
        for (const node of payload.nodes) if (node.locationId) ids.add(node.locationId);
        break;
    }
  }
  return ids;
}

export function buildSourceEpisodeRepresentation(params: {
  episode: EpisodeEntity;
  sourceVersion: EpisodeVersionEntity;
}): SourceEpisodeRepresentation {
  const { episode, sourceVersion } = params;
  const sourceFormat = resolveVersionOutputFormat(episode, sourceVersion);
  const participantCharacterIds = Array.from(
    collectStructuredCharacterIds(sourceVersion.structuredContent),
  );
  const locationIds = Array.from(collectStructuredLocationIds(sourceVersion.structuredContent));
  const canonAnchors =
    sourceVersion.structuredContent.formatPayload?.outputFormat === "interactive_fiction"
      ? sourceVersion.structuredContent.formatPayload.canonAnchors
      : [];

  return {
    episodeId: episode.id,
    sourceVersionId: sourceVersion.id,
    sourceVersionNumber: sourceVersion.version,
    sourceFormat,
    episodeTitle: sourceVersion.structuredContent.episodeTitle || episode.title,
    synopsis: sourceVersion.structuredContent.synopsis || episode.synopsis,
    durationMinutes: episode.durationMinutes,
    narrationWordsPerMinute: episode.narrationWordsPerMinute,
    wordCount: sourceVersion.wordCount,
    narrationWordCount: sourceVersion.narrationWordCount,
    renderedContent: sourceVersion.renderedContent,
    structuredContent: sourceVersion.structuredContent,
    participantCharacterIds,
    locationIds,
    canonAnchors,
  };
}

export function synthesizeEpisodePlanFromBlueprint(
  episode: Pick<EpisodeEntity, "title" | "synopsis" | "type">,
  blueprint: SourceStoryBlueprint,
): EpisodePlan {
  const keyBeats = blueprint.storyEvents
    .slice()
    .sort((a, b) => a.sequence - b.sequence)
    .map((ev) => ev.summary);

  return {
    episodeTitle: blueprint.episodeTitle || episode.title,
    synopsis: blueprint.synopsis || episode.synopsis || episode.title,
    objective: blueprint.objective,
    hook: blueprint.hook,
    emotionalProgression:
      blueprint.conflictsAndOutcomes.length > 0
        ? blueprint.conflictsAndOutcomes.map((c) => `${c.conflict} -> ${c.outcome}`)
        : ["setup", "escalation", "resolution"],
    keyBeats: keyBeats.length > 0 ? keyBeats : [blueprint.objective],
    endingType: "closure",
    endingSummary: blueprint.episodeEnding,
  };
}

export function runDeterministicStoryPreservationChecks(params: {
  blueprint: SourceStoryBlueprint;
  sourceVersion: EpisodeVersionEntity;
  convertedStructured: StructuredEpisode;
  convertedRenderedText: string;
  targetFormat: OutputFormat;
  characters: CharacterEntity[];
  locations: LocationEntity[];
}): StoryPreservationFinding[] {
  const findings: StoryPreservationFinding[] = [];
  let counter = 1;
  const nextId = () => `sp_det_${counter++}`;

  const validCharIds = new Set(params.characters.map((c) => c.id));
  const validLocIds = new Set(params.locations.map((l) => l.id));
  const charById = new Map(params.characters.map((c) => [c.id, c]));

  const convertedCharIds = collectStructuredCharacterIds(params.convertedStructured);
  const convertedLocIds = collectStructuredLocationIds(params.convertedStructured);
  const renderedLower = params.convertedRenderedText.toLowerCase();

  // 1. Check no unknown character IDs were invented during conversion
  for (const id of convertedCharIds) {
    if (!validCharIds.has(id)) {
      findings.push({
        id: nextId(),
        checkType: "deterministic",
        category: "changed_character_identity",
        severity: "blocker",
        message: `Converted episode references unknown characterId '${id}' not present in universe canon.`,
        targetLocationRef: id,
        recommendedFix: `Replace '${id}' with the established canonical character ID.`,
        acknowledgedAsIntentional: false,
      });
    }
  }

  // 2. Check no unknown location IDs were invented
  for (const locId of convertedLocIds) {
    if (!validLocIds.has(locId)) {
      findings.push({
        id: nextId(),
        checkType: "deterministic",
        category: "continuity_mismatch",
        severity: "blocker",
        message: `Converted episode references unknown locationId '${locId}' not present in universe canon.`,
        targetLocationRef: locId,
        recommendedFix: `Use the established canonical locationId or null.`,
        acknowledgedAsIntentional: false,
      });
    }
  }

  // 3. Verify all source participant characters appear in the converted output
  for (const participant of params.blueprint.characterParticipation) {
    if (!validCharIds.has(participant.characterId)) {
      continue;
    }
    const char = charById.get(participant.characterId);
    const nameLower = (char?.name ?? participant.characterName).toLowerCase();
    const firstNameLower = nameLower.split(/\s+/)[0] ?? nameLower;
    const isReferencedById = convertedCharIds.has(participant.characterId);
    const isMentionedByName =
      nameLower.length >= 2 &&
      (renderedLower.includes(nameLower) ||
        (firstNameLower.length >= 3 && renderedLower.includes(firstNameLower)));

    if (!isReferencedById && !isMentionedByName) {
      const hasMajorRole =
        participant.keyActions.length > 0 || participant.dialogueIntents.length > 0;
      findings.push({
        id: nextId(),
        checkType: "deterministic",
        category: "missing_character_participation",
        severity: hasMajorRole ? "blocker" : "warning",
        message: `Approved source character '${participant.characterName}' (${participant.characterId}) is missing from converted ${params.targetFormat} version.`,
        sourceReference: participant.characterId,
        recommendedFix: `Restore ${participant.characterName}'s actions and dialogue intent from the approved source.`,
        acknowledgedAsIntentional: false,
      });
    }
  }

  // 4. For interactive fiction targets, require canonAnchors & canon continuation preservation
  if (params.targetFormat === "interactive_fiction") {
    const payload = params.convertedStructured.formatPayload;
    if (!payload || payload.outputFormat !== "interactive_fiction") {
      findings.push({
        id: nextId(),
        checkType: "deterministic",
        category: "continuity_mismatch",
        severity: "blocker",
        message: "Interactive fiction conversion must include structured interactive_fiction formatPayload.",
        recommendedFix: "Provide full interactive_fiction node graph in formatPayload.",
        acknowledgedAsIntentional: false,
      });
    } else {
      if (payload.canonAnchors.length === 0) {
        findings.push({
          id: nextId(),
          checkType: "deterministic",
          category: "continuity_mismatch",
          severity: "blocker",
          message:
            "Interactive fiction conversion must declare canonAnchors distinguishing original canon events from hypothetical branches.",
          recommendedFix: "Populate canonAnchors with core events from the approved source episode.",
          acknowledgedAsIntentional: false,
        });
      }
      const hasCanonPathChoice = payload.nodes.some((n) =>
        n.choices.some((c) => c.isCanonPath === true),
      );
      const hasCanonContinuationEnding = payload.nodes.some(
        (n) => n.isEnding && n.endingType === "canon_continuation",
      );
      if (!hasCanonPathChoice && !hasCanonContinuationEnding) {
        findings.push({
          id: nextId(),
          checkType: "deterministic",
          category: "inconsistent_ending",
          severity: "blocker",
          message:
            "Interactive fiction conversion must preserve at least one canon continuation path/ending matching the approved episode.",
          recommendedFix:
            "Mark the canonical path with isCanonPath: true leading to a canon_continuation ending node.",
          acknowledgedAsIntentional: false,
        });
      }
    }
  }

  return findings;
}

export function mergeStoryPreservationReports(params: {
  sourceVersionId: string;
  sourceFormat: OutputFormat;
  targetFormat: OutputFormat;
  deterministicFindings: StoryPreservationFinding[];
  llmReport: StoryPreservationReport;
}): StoryPreservationReport {
  const merged: StoryPreservationFinding[] = [...params.deterministicFindings];
  const seen = new Set(
    params.deterministicFindings.map((f) => `${f.category}:${f.message.toLowerCase()}`),
  );

  for (const finding of params.llmReport.findings) {
    const key = `${finding.category}:${finding.message.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push({
        ...finding,
        checkType: "llm_assisted",
      });
    }
  }

  const blockerCount = merged.filter((f) => f.severity === "blocker").length;
  const warningCount = merged.filter((f) => f.severity === "warning").length;
  const suggestionCount = merged.filter((f) => f.severity === "suggestion").length;

  const adjustedScore =
    blockerCount > 0
      ? Math.min(params.llmReport.preservationScore, Math.max(1, 6 - blockerCount))
      : params.llmReport.preservationScore;

  const passed = blockerCount === 0 && adjustedScore >= 7;

  return {
    schemaVersion: 1,
    sourceVersionId: params.sourceVersionId,
    sourceFormat: params.sourceFormat,
    targetFormat: params.targetFormat,
    preservationScore: adjustedScore,
    passed,
    blockerCount,
    warningCount,
    suggestionCount,
    summary:
      blockerCount > 0 && params.llmReport.passed
        ? `Story preservation check flagged ${blockerCount} blocker(s): ${params.llmReport.summary}`
        : params.llmReport.summary,
    findings: merged,
  };
}

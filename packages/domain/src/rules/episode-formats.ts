import {
  audiobookNarrationOutputSchema,
  interactiveFictionOutputSchema,
  novelProseOutputSchema,
  screenplayOutputSchema,
  shortStoryOutputSchema,
  stagePlayOutputSchema,
  structuredEpisodeSchema,
  type FormatValidationIssue,
  type FormatValidationReport,
  type InteractiveFictionOutput,
  type NarrativeConfig,
  type OutputFormat,
  type StructuredEpisode,
  type StructuredScene,
} from "@story-engine/contracts";
import { ValidationError } from "@story-engine/shared";

const FORBIDDEN_AUDIO_DRAMA_TAGS_RE =
  /\[(?:SFX|MUSIC|AUDIO CUE|SCENE AMBIENCE|TRANSITION)\b[^\]]*\]/i;
const SCREENPLAY_SLUG_RE = /^\s*(?:INT\.|EXT\.|INT\.\/EXT\.|I\/E\.)\s+/i;
const TIMESTAMP_RE = /\b\d{1,2}:\d{2}(?::\d{2})?\b/;
const VOICE_PERFORMANCE_BRACKET_RE = /^[A-Z][A-Z0-9 _-]{1,30}\s*\[[^\]]+\]:/m;

function formatInteractiveChoicesSummary(choices: InteractiveFictionOutput["nodes"][number]["choices"]): string {
  if (choices.length === 0) return "Ending node";
  return choices
    .map((c) => `Choice "${c.label}" -> ${c.targetNodeId} (${c.consequenceSummary})`)
    .join("; ");
}

export function normalizeFormatOutputToStructuredEpisode(params: {
  rawOutput: unknown;
  outputFormat: OutputFormat;
  narrativeConfig?: NarrativeConfig;
}): StructuredEpisode {
  const { rawOutput, outputFormat, narrativeConfig } = params;

  switch (outputFormat) {
    case "novel_prose": {
      const parsed = novelProseOutputSchema.safeParse(rawOutput);
      if (parsed.success) {
        const data = parsed.data;
        const scenes: StructuredScene[] = data.sections.map((section) => ({
          id: section.id,
          sequence: section.sequence,
          heading: section.heading || `Chapter Section ${section.sequence}`,
          locationId: section.locationId ?? null,
          environment: "",
          time: section.time,
          mood: section.mood,
          visualDescription: section.paragraphs[0]?.text.slice(0, 240) ?? "",
          continuityNotes: section.continuityNotes,
          charactersPresent: section.charactersPresent,
          beats: section.paragraphs.map((p) =>
            p.kind === "dialogue" && p.speakerCharacterId
              ? {
                  id: p.id,
                  type: "dialogue" as const,
                  speakerCharacterId: p.speakerCharacterId,
                  text: p.text,
                }
              : {
                  id: p.id,
                  type: "narration" as const,
                  text: p.text,
                  ...(p.speakerCharacterId ? { speakerCharacterId: p.speakerCharacterId } : {}),
                },
          ),
          soundDesign: [],
          transition: section.transition ?? "scene break",
        }));
        return structuredEpisodeSchema.parse({
          schemaVersion: 1,
          episodeTitle: data.episodeTitle,
          synopsis: data.synopsis,
          format: "novel_prose",
          outputFormat: "novel_prose",
          ...(narrativeConfig ? { narrativeConfig } : {}),
          formatPayload: data,
          scenes,
        });
      }
      break;
    }

    case "short_story": {
      const parsed = shortStoryOutputSchema.safeParse(rawOutput);
      if (parsed.success) {
        const data = parsed.data;
        const scenes: StructuredScene[] = data.sections.map((section) => ({
          id: section.id,
          sequence: section.sequence,
          heading: section.heading || `Part ${section.sequence}`,
          locationId: section.locationId ?? null,
          environment: "",
          time: section.time,
          mood: section.mood,
          visualDescription: section.paragraphs[0]?.text.slice(0, 240) ?? "",
          continuityNotes: section.continuityNotes,
          charactersPresent: section.charactersPresent,
          beats: section.paragraphs.map((p) =>
            p.kind === "dialogue" && p.speakerCharacterId
              ? {
                  id: p.id,
                  type: "dialogue" as const,
                  speakerCharacterId: p.speakerCharacterId,
                  text: p.text,
                }
              : {
                  id: p.id,
                  type: "narration" as const,
                  text: p.text,
                  ...(p.speakerCharacterId ? { speakerCharacterId: p.speakerCharacterId } : {}),
                },
          ),
          soundDesign: [],
          transition: section.transition ?? "break",
        }));
        return structuredEpisodeSchema.parse({
          schemaVersion: 1,
          episodeTitle: data.episodeTitle,
          synopsis: data.synopsis,
          format: "short_story",
          outputFormat: "short_story",
          ...(narrativeConfig ? { narrativeConfig } : {}),
          formatPayload: data,
          scenes,
        });
      }
      break;
    }

    case "screenplay": {
      const parsed = screenplayOutputSchema.safeParse(rawOutput);
      if (parsed.success) {
        const data = parsed.data;
        const scenes: StructuredScene[] = data.scenes.map((scene) => {
          const actionVisual = scene.elements
            .filter((el) => el.type === "action")
            .map((el) => el.text)
            .slice(0, 2)
            .join(" ");
          return {
            id: scene.id,
            sequence: scene.sequence,
            heading: scene.slugline,
            locationId: scene.locationId ?? null,
            environment: scene.slugline,
            time: scene.timeOfDay,
            mood: scene.mood,
            visualDescription: actionVisual.slice(0, 500) || scene.slugline,
            continuityNotes: scene.continuityNotes,
            charactersPresent: scene.charactersPresent,
            beats: scene.elements.map((el) => {
              if (el.type === "action") {
                return {
                  id: el.id,
                  type: "action" as const,
                  description: el.text,
                  characterIds: el.characterIds,
                };
              }
              if (el.type === "dialogue") {
                const deliveryParts = [
                  el.extension && el.extension !== "NONE" ? el.extension : undefined,
                  el.parenthetical,
                ].filter((part): part is string => Boolean(part));
                return {
                  id: el.id,
                  type: "dialogue" as const,
                  speakerCharacterId: el.speakerCharacterId,
                  text: el.text,
                  ...(deliveryParts.length > 0 ? { delivery: deliveryParts.join(", ") } : {}),
                };
              }
              return {
                id: el.id,
                type: "transition" as const,
                transitionType: el.transitionText,
              };
            }),
            soundDesign: [],
            transition: "CUT TO:",
          };
        });
        return structuredEpisodeSchema.parse({
          schemaVersion: 1,
          episodeTitle: data.episodeTitle,
          synopsis: data.synopsis,
          format: "screenplay",
          outputFormat: "screenplay",
          ...(narrativeConfig ? { narrativeConfig } : {}),
          formatPayload: data,
          scenes,
        });
      }
      break;
    }

    case "audiobook_narration": {
      const parsed = audiobookNarrationOutputSchema.safeParse(rawOutput);
      if (parsed.success) {
        const data = parsed.data;
        const scenes: StructuredScene[] = data.segments.map((segment) => ({
          id: segment.id,
          sequence: segment.sequence,
          heading: segment.sectionTitle,
          locationId: segment.locationId ?? null,
          environment: "",
          time: segment.time,
          mood: segment.mood,
          visualDescription: segment.passages[0]?.text.slice(0, 240) ?? "",
          continuityNotes: segment.continuityNotes,
          charactersPresent: segment.charactersPresent,
          beats: segment.passages.map((passage) =>
            passage.kind === "spoken_dialogue" && passage.speakerCharacterId
              ? {
                  id: passage.id,
                  type: "dialogue" as const,
                  speakerCharacterId: passage.speakerCharacterId,
                  text: passage.text,
                  ...(passage.pacingNote ? { delivery: passage.pacingNote } : {}),
                }
              : {
                  id: passage.id,
                  type: "narration" as const,
                  text: passage.text,
                  ...(passage.pacingNote ? { delivery: passage.pacingNote } : {}),
                },
          ),
          soundDesign: [],
          transition: "pause",
        }));
        return structuredEpisodeSchema.parse({
          schemaVersion: 1,
          episodeTitle: data.episodeTitle,
          synopsis: data.synopsis,
          format: "audiobook_narration",
          outputFormat: "audiobook_narration",
          ...(narrativeConfig ? { narrativeConfig } : {}),
          formatPayload: data,
          scenes,
        });
      }
      break;
    }

    case "stage_play": {
      const parsed = stagePlayOutputSchema.safeParse(rawOutput);
      if (parsed.success) {
        const data = parsed.data;
        const scenes: StructuredScene[] = [];
        for (const act of data.acts) {
          for (const scene of act.scenes) {
            scenes.push({
              id: scene.id,
              sequence: scenes.length + 1,
              heading: `ACT ${act.actNumber}${act.actTitle ? ` (${act.actTitle})` : ""} — ${scene.heading}`,
              locationId: scene.locationId ?? null,
              environment: scene.settingDescription,
              time: scene.time,
              mood: scene.mood,
              visualDescription: scene.settingDescription,
              continuityNotes: scene.continuityNotes,
              charactersPresent: scene.charactersPresent,
              beats: scene.elements.map((el) => {
                if (el.type === "dialogue") {
                  return {
                    id: el.id,
                    type: "dialogue" as const,
                    speakerCharacterId: el.speakerCharacterId,
                    text: el.text,
                    ...(el.stageNote ? { delivery: el.stageNote } : {}),
                  };
                }
                if (el.directionType === "sound_cue") {
                  return {
                    id: el.id,
                    type: "sound" as const,
                    category: "effect" as const,
                    soundCue: el.text,
                  };
                }
                return {
                  id: el.id,
                  type: "action" as const,
                  description: el.text,
                  characterIds: el.characterIds,
                  blocking: el.directionType,
                };
              }),
              soundDesign: [],
              transition: "curtain",
            });
          }
        }
        return structuredEpisodeSchema.parse({
          schemaVersion: 1,
          episodeTitle: data.episodeTitle,
          synopsis: data.synopsis,
          format: "stage_play",
          outputFormat: "stage_play",
          ...(narrativeConfig ? { narrativeConfig } : {}),
          formatPayload: data,
          scenes,
        });
      }
      break;
    }

    case "interactive_fiction": {
      const parsed = interactiveFictionOutputSchema.safeParse(rawOutput);
      if (parsed.success) {
        const data = parsed.data;
        const sortedNodes = [...data.nodes].sort((a, b) => a.sequence - b.sequence);
        const scenes: StructuredScene[] = sortedNodes.map((node, index) => ({
          id: node.id,
          sequence: index + 1,
          heading: node.title,
          locationId: node.locationId ?? null,
          environment: `Interactive Node (${node.id})${node.isEnding ? " [ENDING]" : ""}`,
          time: node.time,
          mood: node.mood,
          visualDescription: node.narrativeText.slice(0, 300),
          continuityNotes: [
            ...node.continuityNotes,
            formatInteractiveChoicesSummary(node.choices),
          ],
          charactersPresent: node.charactersPresent,
          beats: [
            {
              id: `${node.id}_passage`,
              type: "narration" as const,
              text: node.narrativeText,
            },
          ],
          soundDesign: [],
          transition: node.isEnding ? "ending" : "choice",
        }));
        return structuredEpisodeSchema.parse({
          schemaVersion: 1,
          episodeTitle: data.episodeTitle,
          synopsis: data.synopsis,
          format: "interactive_fiction",
          outputFormat: "interactive_fiction",
          ...(narrativeConfig ? { narrativeConfig } : {}),
          formatPayload: data,
          scenes,
        });
      }
      break;
    }

    case "audio_drama":
    case "prose":
    case "narration_script":
      break;
  }

  // Fallback for audio_drama, legacy prose/narration_script, or already-normalized StructuredEpisode
  const parsedStructured = structuredEpisodeSchema.safeParse(rawOutput);
  if (parsedStructured.success) {
    return {
      ...parsedStructured.data,
      format: outputFormat,
      outputFormat,
      ...(narrativeConfig ? { narrativeConfig } : {}),
    };
  }

  throw new ValidationError(
    `Generated episode payload does not match schema for outputFormat '${outputFormat}'.`,
  );
}

export function validateInteractiveFictionGraph(
  payload: InteractiveFictionOutput,
): FormatValidationIssue[] {
  const issues: FormatValidationIssue[] = [];
  let counter = 1;
  const nextId = () => `if_val_${counter++}`;

  const nodeMap = new Map(payload.nodes.map((node) => [node.id, node]));

  if (!nodeMap.has(payload.startNodeId)) {
    issues.push({
      id: nextId(),
      ruleId: "if_valid_start_node",
      severity: "blocker",
      message: `Interactive fiction startNodeId '${payload.startNodeId}' does not match any node in nodes[].`,
      locationRef: payload.startNodeId,
    });
    return issues;
  }

  // 1. Validate every choice targetNodeId exists and non-ending nodes have choices
  for (const node of payload.nodes) {
    if (!node.isEnding && node.choices.length === 0) {
      issues.push({
        id: nextId(),
        ruleId: "if_dead_end_non_ending",
        severity: "blocker",
        message: `Non-ending node '${node.id}' ("${node.title}") has zero player choices.`,
        locationRef: node.id,
      });
    }

    for (const choice of node.choices) {
      if (!nodeMap.has(choice.targetNodeId)) {
        issues.push({
          id: nextId(),
          ruleId: "if_broken_choice_target",
          severity: "blocker",
          message: `Choice '${choice.id}' in node '${node.id}' points to missing targetNodeId '${choice.targetNodeId}'.`,
          locationRef: `${node.id}:${choice.id}`,
        });
      }
    }

    if (node.choices.length > 1) {
      const uniqueTargets = new Set(node.choices.map((c) => c.targetNodeId));
      const hasDistinctStateEffects = new Set(
        node.choices.map((c) => JSON.stringify(c.stateEffects)),
      ).size > 1;
      if (uniqueTargets.size === 1 && !hasDistinctStateEffects) {
        issues.push({
          id: nextId(),
          ruleId: "if_meaningful_choices",
          severity: "warning",
          message: `All choices in node '${node.id}' lead to the exact same target '${[...uniqueTargets][0]}' with identical state effects.`,
          locationRef: node.id,
        });
      }
    }
  }

  // 2. BFS forward reachability from startNodeId
  const reachable = new Set<string>();
  const queue: string[] = [payload.startNodeId];
  while (queue.length > 0) {
    const currentId = queue.shift();
    if (!currentId || reachable.has(currentId)) continue;
    reachable.add(currentId);
    const node = nodeMap.get(currentId);
    if (!node) continue;
    for (const choice of node.choices) {
      if (nodeMap.has(choice.targetNodeId) && !reachable.has(choice.targetNodeId)) {
        queue.push(choice.targetNodeId);
      }
    }
  }

  for (const node of payload.nodes) {
    if (!reachable.has(node.id)) {
      issues.push({
        id: nextId(),
        ruleId: "if_unreachable_node",
        severity: "blocker",
        message: `Node '${node.id}' ("${node.title}") is unreachable from startNodeId '${payload.startNodeId}'.`,
        locationRef: node.id,
      });
    }
  }

  // 3. Reverse BFS from ending nodes to detect trapped cycles / inescapable loops
  const reverseAdj = new Map<string, string[]>();
  for (const node of payload.nodes) {
    for (const choice of node.choices) {
      if (!nodeMap.has(choice.targetNodeId)) continue;
      const list = reverseAdj.get(choice.targetNodeId) ?? [];
      list.push(node.id);
      reverseAdj.set(choice.targetNodeId, list);
    }
  }

  const endingNodes = payload.nodes.filter((n) => n.isEnding || n.choices.length === 0);
  if (endingNodes.length === 0) {
    issues.push({
      id: nextId(),
      ruleId: "if_missing_ending",
      severity: "blocker",
      message: "Interactive fiction graph must contain at least one ending or continuation node.",
    });
  } else {
    const canReachEnding = new Set<string>();
    const revQueue = endingNodes.map((n) => n.id);
    while (revQueue.length > 0) {
      const id = revQueue.shift();
      if (!id || canReachEnding.has(id)) continue;
      canReachEnding.add(id);
      for (const prev of reverseAdj.get(id) ?? []) {
        if (!canReachEnding.has(prev)) {
          revQueue.push(prev);
        }
      }
    }

    for (const nodeId of reachable) {
      if (!canReachEnding.has(nodeId)) {
        issues.push({
          id: nextId(),
          ruleId: "if_trapped_cycle",
          severity: "blocker",
          message: `Reachable node '${nodeId}' cannot reach any ending node (unintended infinite loop or dead branch).`,
          locationRef: nodeId,
        });
      }
    }
  }

  return issues;
}

function collectTextSnippets(episode: StructuredEpisode): Array<{ ref: string; text: string }> {
  const snippets: Array<{ ref: string; text: string }> = [];
  for (const scene of episode.scenes) {
    snippets.push({ ref: scene.id, text: scene.heading });
    for (const beat of scene.beats) {
      if (beat.type === "dialogue" || beat.type === "narration") {
        snippets.push({ ref: `${scene.id}:${beat.id}`, text: beat.text });
      } else if (beat.type === "action") {
        snippets.push({ ref: `${scene.id}:${beat.id}`, text: beat.description });
      } else if (beat.type === "sound") {
        snippets.push({ ref: `${scene.id}:${beat.id}`, text: beat.soundCue });
      } else if (beat.type === "music") {
        snippets.push({ ref: `${scene.id}:${beat.id}`, text: beat.cue });
      }
    }
  }
  return snippets;
}

export function validateEpisodeForFormat(
  episode: StructuredEpisode,
  explicitFormat?: OutputFormat,
): FormatValidationReport {
  const format = explicitFormat ?? episode.outputFormat ?? episode.format;
  const issues: FormatValidationIssue[] = [];
  let counter = 1;
  const nextId = () => `fmt_${counter++}`;

  const snippets = collectTextSnippets(episode);

  switch (format) {
    case "novel_prose":
    case "short_story": {
      if (episode.formatPayload && episode.formatPayload.outputFormat !== format) {
        issues.push({
          id: nextId(),
          ruleId: "format_payload_mismatch",
          severity: "blocker",
          message: `formatPayload outputFormat '${episode.formatPayload.outputFormat}' does not match expected '${format}'.`,
        });
      }

      for (const scene of episode.scenes) {
        if (scene.beats.some((b) => b.type === "sound" || b.type === "music")) {
          issues.push({
            id: nextId(),
            ruleId: "literary_no_audio_beats",
            severity: "blocker",
            message: `Format '${format}' must not contain audio-drama sound or music cue beats in scene '${scene.id}'.`,
            locationRef: scene.id,
          });
        }
        if (SCREENPLAY_SLUG_RE.test(scene.heading)) {
          issues.push({
            id: nextId(),
            ruleId: "literary_no_screenplay_sluglines",
            severity: "blocker",
            message: `Format '${format}' should use literary section/chapter phrasing instead of screenplay heading '${scene.heading}'.`,
            locationRef: scene.id,
          });
        }
      }

      for (const snip of snippets) {
        if (FORBIDDEN_AUDIO_DRAMA_TAGS_RE.test(snip.text)) {
          issues.push({
            id: nextId(),
            ruleId: "literary_no_production_tags",
            severity: "blocker",
            message: `Format '${format}' must not include [SFX]/[MUSIC]/audio cue tags ("${snip.text.slice(0, 80)}").`,
            locationRef: snip.ref,
          });
        }
        if (TIMESTAMP_RE.test(snip.text) && /\b0?\d:\d{2}\b/.test(snip.text)) {
          issues.push({
            id: nextId(),
            ruleId: "literary_no_timestamps",
            severity: "warning",
            message: `Format '${format}' appears to contain production timestamp markers.`,
            locationRef: snip.ref,
          });
        }
        if (VOICE_PERFORMANCE_BRACKET_RE.test(snip.text)) {
          issues.push({
            id: nextId(),
            ruleId: "literary_no_voice_cues",
            severity: "blocker",
            message: `Format '${format}' must not include audio-drama speaker voice cues.`,
            locationRef: snip.ref,
          });
        }
      }
      break;
    }

    case "audiobook_narration": {
      for (const scene of episode.scenes) {
        if (scene.beats.some((b) => b.type === "sound" || b.type === "music")) {
          issues.push({
            id: nextId(),
            ruleId: "audiobook_no_production_beats",
            severity: "blocker",
            message: `Audiobook narration must not contain SFX or music cue beats (scene '${scene.id}').`,
            locationRef: scene.id,
          });
        }
        if (SCREENPLAY_SLUG_RE.test(scene.heading)) {
          issues.push({
            id: nextId(),
            ruleId: "audiobook_no_screenplay_slugs",
            severity: "blocker",
            message: `Audiobook narration must not use screenplay INT./EXT. headings ('${scene.heading}').`,
            locationRef: scene.id,
          });
        }
      }
      for (const snip of snippets) {
        if (FORBIDDEN_AUDIO_DRAMA_TAGS_RE.test(snip.text)) {
          issues.push({
            id: nextId(),
            ruleId: "audiobook_no_sfx_tags",
            severity: "blocker",
            message: `Audiobook narration must not contain [SFX]/[AUDIO CUE]/[MUSIC] production instructions.`,
            locationRef: snip.ref,
          });
        }
      }
      break;
    }

    case "screenplay": {
      const screenplayPayload =
        episode.formatPayload?.outputFormat === "screenplay" ? episode.formatPayload : null;
      const headings = screenplayPayload
        ? screenplayPayload.scenes.map((s) => ({ id: s.id, heading: s.slugline }))
        : episode.scenes.map((s) => ({ id: s.id, heading: s.heading }));

      for (const item of headings) {
        if (!SCREENPLAY_SLUG_RE.test(item.heading)) {
          issues.push({
            id: nextId(),
            ruleId: "screenplay_valid_slugline",
            severity: "blocker",
            message: `Screenplay scene '${item.id}' heading '${item.heading}' must begin with INT., EXT., or INT./EXT.`,
            locationRef: item.id,
          });
        }
      }

      for (const snip of snippets) {
        if (FORBIDDEN_AUDIO_DRAMA_TAGS_RE.test(snip.text)) {
          issues.push({
            id: nextId(),
            ruleId: "screenplay_no_audio_drama_tags",
            severity: "blocker",
            message: `Screenplay should express sound visually/parenthetically rather than audio-drama cue tags ("${snip.text.slice(0, 80)}").`,
            locationRef: snip.ref,
          });
        }
      }

      const hasAction = episode.scenes.some((s) => s.beats.some((b) => b.type === "action"));
      const hasDialogue = episode.scenes.some((s) => s.beats.some((b) => b.type === "dialogue"));
      if (!hasAction && !hasDialogue) {
        issues.push({
          id: nextId(),
          ruleId: "screenplay_elements_present",
          severity: "blocker",
          message: "Screenplay must include visual action or character dialogue blocks.",
        });
      }
      break;
    }

    case "stage_play": {
      const hasDialogue = episode.scenes.some((s) => s.beats.some((b) => b.type === "dialogue"));
      const hasDirection = episode.scenes.some((s) => s.beats.some((b) => b.type === "action"));
      if (!hasDialogue) {
        issues.push({
          id: nextId(),
          ruleId: "stage_play_dialogue_required",
          severity: "blocker",
          message: "Stage play must contain performable character dialogue blocks.",
        });
      }
      if (!hasDirection) {
        issues.push({
          id: nextId(),
          ruleId: "stage_play_directions_recommended",
          severity: "warning",
          message: "Stage play should include stage directions, entrances/exits, or physical blocking.",
        });
      }
      for (const snip of snippets) {
        if (/\[SFX\b/i.test(snip.text)) {
          issues.push({
            id: nextId(),
            ruleId: "stage_play_no_audio_drama_sfx",
            severity: "blocker",
            message: "Stage play should use theatre sound/stage directions rather than audio-drama [SFX] tags.",
            locationRef: snip.ref,
          });
        }
      }
      break;
    }

    case "audio_drama": {
      const hasSpoken = episode.scenes.some((s) =>
        s.beats.some((b) => b.type === "dialogue" || b.type === "narration"),
      );
      if (!hasSpoken) {
        issues.push({
          id: nextId(),
          ruleId: "audio_drama_spoken_content_required",
          severity: "blocker",
          message: "Audio drama must contain dialogue or narration beats.",
        });
      }
      const hasAudioCue = episode.scenes.some(
        (s) =>
          s.soundDesign.length > 0 ||
          s.beats.some((b) => b.type === "sound" || b.type === "music"),
      );
      if (!hasAudioCue) {
        issues.push({
          id: nextId(),
          ruleId: "audio_drama_sound_cues_recommended",
          severity: "warning",
          message: "Audio drama should include scene ambience, sound effects (SFX), or music cues.",
        });
      }
      break;
    }

    case "interactive_fiction": {
      if (episode.formatPayload?.outputFormat !== "interactive_fiction") {
        issues.push({
          id: nextId(),
          ruleId: "if_structured_graph_required",
          severity: "blocker",
          message:
            "Interactive fiction must preserve a structured branching graph in formatPayload (cannot be flattened into linear scenes only).",
        });
      } else {
        issues.push(...validateInteractiveFictionGraph(episode.formatPayload));
      }
      break;
    }

    case "prose":
    case "narration_script":
      break;
  }

  const blockerCount = issues.filter((i) => i.severity === "blocker").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;

  return {
    format,
    passed: blockerCount === 0,
    blockerCount,
    warningCount,
    issues,
  };
}

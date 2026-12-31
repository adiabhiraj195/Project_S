import type {
  AudiobookNarrationOutput,
  InteractiveFictionOutput,
  NovelProseOutput,
  OutputFormat,
  RenderedEpisode,
  ScreenplayOutput,
  ShortStoryOutput,
  StagePlayOutput,
  StructuredEpisode,
} from "@story-engine/contracts";
import {
  countFormatWordCount,
  countWords,
  estimateDurationMinutes,
} from "./word-count.js";

function resolveSpeakerName(
  speakerId: string,
  characterNames?: ReadonlyMap<string, string>,
): string {
  return characterNames?.get(speakerId) ?? speakerId;
}

function renderNovelOrShortStoryFromPayload(
  payload: NovelProseOutput | ShortStoryOutput,
  characterNames?: ReadonlyMap<string, string>,
): string {
  const parts: string[] = [`# ${payload.episodeTitle}`, "", payload.synopsis, ""];

  for (const [sectionIndex, section] of payload.sections.entries()) {
    if (sectionIndex > 0) {
      parts.push("* * *", "");
    }
    if (section.heading) {
      parts.push(`## ${section.heading}`, "");
    }
    for (const para of section.paragraphs) {
      if (para.kind === "dialogue" && para.speakerCharacterId && !para.text.includes('"')) {
        const speaker = resolveSpeakerName(para.speakerCharacterId, characterNames);
        parts.push(`"${para.text}" — ${speaker}`, "");
      } else {
        parts.push(para.text, "");
      }
    }
  }

  return parts.join("\n").trim();
}

function renderNovelOrShortStoryFromScenes(
  episode: StructuredEpisode,
  characterNames?: ReadonlyMap<string, string>,
): string {
  const parts: string[] = [`# ${episode.episodeTitle}`, "", episode.synopsis, ""];

  for (const [sceneIndex, scene] of episode.scenes.entries()) {
    if (sceneIndex > 0) {
      parts.push("* * *", "");
    }
    if (scene.heading) {
      parts.push(`## ${scene.heading}`, "");
    }
    for (const beat of scene.beats) {
      switch (beat.type) {
        case "action":
          parts.push(beat.description, "");
          break;
        case "narration":
          parts.push(beat.text, "");
          break;
        case "dialogue": {
          const speaker = resolveSpeakerName(beat.speakerCharacterId, characterNames);
          parts.push(`"${beat.text}" ${speaker} said.`, "");
          break;
        }
        case "sound":
        case "music":
        case "transition":
          // Literary prose omits production cues cleanly.
          break;
      }
    }
  }

  return parts.join("\n").trim();
}

function renderNovelProse(
  episode: StructuredEpisode,
  characterNames?: ReadonlyMap<string, string>,
): string {
  if (episode.formatPayload?.outputFormat === "novel_prose") {
    return renderNovelOrShortStoryFromPayload(episode.formatPayload, characterNames);
  }
  return renderNovelOrShortStoryFromScenes(episode, characterNames);
}

function renderShortStory(
  episode: StructuredEpisode,
  characterNames?: ReadonlyMap<string, string>,
): string {
  if (episode.formatPayload?.outputFormat === "short_story") {
    return renderNovelOrShortStoryFromPayload(episode.formatPayload, characterNames);
  }
  return renderNovelOrShortStoryFromScenes(episode, characterNames);
}

function renderProse(
  episode: StructuredEpisode,
  characterNames?: ReadonlyMap<string, string>,
): string {
  const parts: string[] = [`# ${episode.episodeTitle}`, "", episode.synopsis, ""];

  for (const [sceneIndex, scene] of episode.scenes.entries()) {
    if (sceneIndex > 0) {
      parts.push("* * *", "");
    }
    parts.push(`## ${scene.heading}`, "");
    for (const beat of scene.beats) {
      switch (beat.type) {
        case "action":
          parts.push(beat.description, "");
          break;
        case "narration":
          parts.push(beat.text, "");
          break;
        case "dialogue": {
          const speaker = resolveSpeakerName(beat.speakerCharacterId, characterNames);
          const cue = beat.delivery ?? beat.emotion;
          parts.push(
            cue ? `${speaker} (${cue}): "${beat.text}"` : `${speaker}: "${beat.text}"`,
            "",
          );
          break;
        }
        case "sound":
        case "music":
        case "transition":
          // Prose omits production cue markers cleanly while keeping narrative pacing intact.
          break;
      }
    }
  }

  return parts.join("\n").trim();
}

function renderScreenplayFromPayload(
  payload: ScreenplayOutput,
  characterNames?: ReadonlyMap<string, string>,
): string {
  const parts: string[] = [payload.episodeTitle.toUpperCase(), `Synopsis: ${payload.synopsis}`, ""];

  for (const scene of payload.scenes) {
    const slugUpper = scene.slugline.toUpperCase();
    const timeUpper = scene.timeOfDay.toUpperCase();
    const headingLine = slugUpper.includes(timeUpper)
      ? `${scene.sequence}. ${slugUpper}`
      : `${scene.sequence}. ${slugUpper} — ${timeUpper}`;
    parts.push(headingLine, "");

    for (const el of scene.elements) {
      switch (el.type) {
        case "action":
          parts.push(el.text, "");
          break;
        case "dialogue": {
          const speaker = resolveSpeakerName(el.speakerCharacterId, characterNames).toUpperCase();
          const ext = el.extension && el.extension !== "NONE" ? ` (${el.extension})` : "";
          parts.push(`${speaker}${ext}`);
          if (el.parenthetical) {
            parts.push(`(${el.parenthetical})`);
          }
          parts.push(el.text, "");
          break;
        }
        case "transition":
          parts.push(`${el.transitionText.toUpperCase()}${el.transitionText.endsWith(":") ? "" : ":"}`, "");
          break;
      }
    }
  }

  return parts.join("\n").trim();
}

function renderScreenplay(
  episode: StructuredEpisode,
  characterNames?: ReadonlyMap<string, string>,
): string {
  if (episode.formatPayload?.outputFormat === "screenplay") {
    return renderScreenplayFromPayload(episode.formatPayload, characterNames);
  }

  const parts: string[] = [episode.episodeTitle.toUpperCase(), `Synopsis: ${episode.synopsis}`, ""];

  for (const scene of episode.scenes) {
    parts.push(`${scene.sequence}. ${scene.heading.toUpperCase()} — ${scene.time.toUpperCase()}`);
    if (scene.visualDescription) {
      parts.push("", scene.visualDescription, "");
    }

    for (const beat of scene.beats) {
      switch (beat.type) {
        case "action":
          parts.push(beat.description, "");
          break;
        case "narration":
          parts.push("NARRATOR (V.O.)", beat.text, "");
          break;
        case "dialogue": {
          const speaker = resolveSpeakerName(beat.speakerCharacterId, characterNames).toUpperCase();
          parts.push(speaker);
          const paren = [beat.delivery, beat.emotion].filter(Boolean).join(", ");
          if (paren) {
            parts.push(`(${paren})`);
          }
          parts.push(beat.text, "");
          break;
        }
        case "sound":
          parts.push(`[SFX: ${beat.soundCue}]`, "");
          break;
        case "music":
          parts.push(`[MUSIC: ${beat.cue}${beat.mood ? ` — ${beat.mood}` : ""}]`, "");
          break;
        case "transition":
          parts.push(`${beat.transitionType.toUpperCase()}:`, "");
          break;
      }
    }
  }

  return parts.join("\n").trim();
}

function renderAudiobookNarrationFromPayload(
  payload: AudiobookNarrationOutput,
  characterNames?: ReadonlyMap<string, string>,
): string {
  const parts: string[] = [`# ${payload.episodeTitle}`, "", payload.synopsis, ""];

  for (const segment of payload.segments) {
    if (segment.sectionTitle) {
      parts.push(`## ${segment.sectionTitle}`, "");
    }
    for (const passage of segment.passages) {
      if (passage.kind === "spoken_dialogue" && passage.speakerCharacterId) {
        const speaker = resolveSpeakerName(passage.speakerCharacterId, characterNames);
        const alreadyAttributed =
          passage.text.toLowerCase().includes(speaker.toLowerCase()) ||
          passage.text.includes('"');
        parts.push(
          alreadyAttributed ? passage.text : `"${passage.text}" ${speaker} said.`,
          "",
        );
      } else {
        parts.push(passage.text, "");
      }
    }
  }

  return parts.join("\n").trim();
}

function renderAudiobookNarration(
  episode: StructuredEpisode,
  characterNames?: ReadonlyMap<string, string>,
): string {
  if (episode.formatPayload?.outputFormat === "audiobook_narration") {
    return renderAudiobookNarrationFromPayload(episode.formatPayload, characterNames);
  }

  const parts: string[] = [`# ${episode.episodeTitle}`, "", episode.synopsis, ""];
  for (const scene of episode.scenes) {
    parts.push(`## ${scene.heading}`, "");
    for (const beat of scene.beats) {
      if (beat.type === "narration") {
        parts.push(beat.text, "");
      } else if (beat.type === "dialogue") {
        const speaker = resolveSpeakerName(beat.speakerCharacterId, characterNames);
        parts.push(`"${beat.text}" ${speaker} said.`, "");
      } else if (beat.type === "action") {
        parts.push(beat.description, "");
      }
    }
  }
  return parts.join("\n").trim();
}

function renderStagePlayFromPayload(
  payload: StagePlayOutput,
  characterNames?: ReadonlyMap<string, string>,
): string {
  const parts: string[] = [`# ${payload.episodeTitle} — Stage Play`, "", payload.synopsis, ""];

  if (payload.castList.length > 0) {
    parts.push("CAST OF CHARACTERS:");
    for (const member of payload.castList) {
      const name = resolveSpeakerName(member.characterId, characterNames);
      parts.push(`- ${name}: ${member.roleDescription}`);
    }
    parts.push("");
  }

  if (payload.setAndProps.length > 0) {
    parts.push("SET & PROPS:");
    for (const item of payload.setAndProps) {
      parts.push(`- ${item}`);
    }
    parts.push("");
  }

  for (const act of payload.acts) {
    parts.push(`=== ACT ${act.actNumber}${act.actTitle ? `: ${act.actTitle.toUpperCase()}` : ""} ===`, "");
    for (const scene of act.scenes) {
      parts.push(`SCENE ${scene.sequence}: ${scene.heading} (${scene.time})`);
      parts.push(`[SETTING: ${scene.settingDescription}]`);
      if (scene.propsUsed.length > 0) {
        parts.push(`[PROPS: ${scene.propsUsed.join(", ")}]`);
      }
      parts.push("");

      for (const el of scene.elements) {
        if (el.type === "stage_direction") {
          const prefix =
            el.directionType === "lighting_cue"
              ? "LIGHTING CUE: "
              : el.directionType === "sound_cue"
                ? "SOUND CUE: "
                : "";
          parts.push(`[${prefix}${el.text}]`, "");
        } else {
          const speaker = resolveSpeakerName(el.speakerCharacterId, characterNames).toUpperCase();
          parts.push(
            el.stageNote ? `${speaker} (${el.stageNote}): ${el.text}` : `${speaker}: ${el.text}`,
            "",
          );
        }
      }
    }
  }

  return parts.join("\n").trim();
}

function renderStagePlay(
  episode: StructuredEpisode,
  characterNames?: ReadonlyMap<string, string>,
): string {
  if (episode.formatPayload?.outputFormat === "stage_play") {
    return renderStagePlayFromPayload(episode.formatPayload, characterNames);
  }

  const parts: string[] = [`# ${episode.episodeTitle} — Stage Play`, "", episode.synopsis, ""];
  for (const scene of episode.scenes) {
    parts.push(`SCENE ${scene.sequence}: ${scene.heading} (${scene.time})`);
    if (scene.visualDescription) {
      parts.push(`[SETTING: ${scene.visualDescription}]`);
    }
    parts.push("");
    for (const beat of scene.beats) {
      if (beat.type === "action") {
        parts.push(`[${beat.description}]`, "");
      } else if (beat.type === "dialogue") {
        const speaker = resolveSpeakerName(beat.speakerCharacterId, characterNames).toUpperCase();
        parts.push(
          beat.delivery ? `${speaker} (${beat.delivery}): ${beat.text}` : `${speaker}: ${beat.text}`,
          "",
        );
      } else if (beat.type === "narration") {
        parts.push(`[NARRATOR]: ${beat.text}`, "");
      } else if (beat.type === "sound") {
        parts.push(`[SOUND CUE: ${beat.soundCue}]`, "");
      }
    }
  }
  return parts.join("\n").trim();
}

function renderInteractiveFictionFromPayload(payload: InteractiveFictionOutput): string {
  const parts: string[] = [
    `# ${payload.episodeTitle} (Interactive Fiction)`,
    "",
    payload.synopsis,
    "",
    `Start Node: ${payload.startNodeId}`,
  ];

  if (Object.keys(payload.initialState).length > 0) {
    parts.push(`Initial State: ${JSON.stringify(payload.initialState)}`);
  }
  if (payload.canonAnchors.length > 0) {
    parts.push(`Canon Anchors: ${payload.canonAnchors.join(" | ")}`);
  }
  parts.push("");

  const sortedNodes = [...payload.nodes].sort((a, b) => a.sequence - b.sequence);
  for (const node of sortedNodes) {
    parts.push(`=== NODE ${node.id}: ${node.title}${node.isEnding ? " [ENDING]" : ""} ===`);
    parts.push(node.narrativeText, "");
    if (Object.keys(node.stateChanges).length > 0) {
      parts.push(`[STATE UPDATE: ${JSON.stringify(node.stateChanges)}]`, "");
    }
    if (node.choices.length > 0) {
      parts.push("CHOICES:");
      for (const [idx, choice] of node.choices.entries()) {
        const cond = choice.condition ? ` [Requires: ${choice.condition}]` : "";
        parts.push(
          `  ${idx + 1}. ${choice.label}${cond} -> ${choice.targetNodeId} (${choice.consequenceSummary})`,
        );
      }
      parts.push("");
    }
  }

  return parts.join("\n").trim();
}

function renderInteractiveFiction(episode: StructuredEpisode): string {
  if (episode.formatPayload?.outputFormat === "interactive_fiction") {
    return renderInteractiveFictionFromPayload(episode.formatPayload);
  }
  const parts: string[] = [`# ${episode.episodeTitle} (Interactive Fiction)`, "", episode.synopsis, ""];
  for (const scene of episode.scenes) {
    parts.push(`=== NODE ${scene.id}: ${scene.heading} ===`);
    for (const beat of scene.beats) {
      if (beat.type === "narration" || beat.type === "dialogue") {
        parts.push(beat.text, "");
      } else if (beat.type === "action") {
        parts.push(beat.description, "");
      }
    }
  }
  return parts.join("\n").trim();
}

function renderNarrationScript(
  episode: StructuredEpisode,
  characterNames?: ReadonlyMap<string, string>,
): string {
  const parts: string[] = [
    `# ${episode.episodeTitle} — Narration Script`,
    "",
    `> ${episode.synopsis}`,
    "",
  ];

  for (const scene of episode.scenes) {
    parts.push(`### Scene ${scene.sequence}: ${scene.heading} [${scene.mood} | ${scene.time}]`, "");
    for (const beat of scene.beats) {
      switch (beat.type) {
        case "narration": {
          const delivery = beat.delivery ? ` [${beat.delivery}]` : "";
          parts.push(`NARRATOR${delivery}: ${beat.text}`, "");
          break;
        }
        case "dialogue": {
          const speaker = resolveSpeakerName(beat.speakerCharacterId, characterNames);
          const delivery = [beat.delivery, beat.emotion].filter(Boolean).join(" / ");
          parts.push(
            delivery ? `${speaker} (${delivery}): "${beat.text}"` : `${speaker}: "${beat.text}"`,
            "",
          );
          break;
        }
        case "action":
          parts.push(beat.description, "");
          break;
        case "sound":
          parts.push(`[AUDIO CUE - SFX]: ${beat.soundCue}`, "");
          break;
        case "music":
          parts.push(`[AUDIO CUE - MUSIC]: ${beat.cue}`, "");
          break;
        case "transition":
          parts.push(`[TRANSITION]: ${beat.transitionType}`, "");
          break;
      }
    }
  }

  return parts.join("\n").trim();
}

function renderAudioDrama(
  episode: StructuredEpisode,
  characterNames?: ReadonlyMap<string, string>,
): string {
  const parts: string[] = [`=== ${episode.episodeTitle.toUpperCase()} (AUDIO DRAMA) ===`, ""];

  for (const scene of episode.scenes) {
    parts.push(`=== SCENE ${scene.sequence}: ${scene.heading} (${scene.mood}) ===`);
    if (scene.soundDesign.length > 0) {
      parts.push(`[SCENE AMBIENCE: ${scene.soundDesign.join("; ")}]`);
    }
    parts.push("");

    for (const beat of scene.beats) {
      switch (beat.type) {
        case "sound":
          parts.push(
            `[SFX${beat.intensity ? ` | ${beat.intensity}` : ""}${beat.timing ? ` | ${beat.timing}` : ""}]: ${beat.soundCue}`,
            "",
          );
          break;
        case "music":
          parts.push(
            `[MUSIC${beat.intensity ? ` | ${beat.intensity}` : ""}${beat.mood ? ` | ${beat.mood}` : ""}]: ${beat.cue}`,
            "",
          );
          break;
        case "narration": {
          const speaker = beat.speakerCharacterId
            ? resolveSpeakerName(beat.speakerCharacterId, characterNames)
            : "NARRATOR";
          parts.push(
            `[${speaker.toUpperCase()}${beat.delivery ? ` (${beat.delivery})` : ""}]: ${beat.text}`,
            "",
          );
          break;
        }
        case "dialogue": {
          const speaker = resolveSpeakerName(beat.speakerCharacterId, characterNames);
          const tags = [beat.voiceProfileRef, beat.emotion, beat.delivery]
            .filter(Boolean)
            .join(", ");
          parts.push(
            tags
              ? `${speaker.toUpperCase()} [${tags}]: ${beat.text}`
              : `${speaker.toUpperCase()}: ${beat.text}`,
            "",
          );
          break;
        }
        case "action":
          parts.push(`[ACTION]: ${beat.description}`, "");
          break;
        case "transition":
          parts.push(
            `[TRANSITION: ${beat.transitionType}${beat.description ? ` — ${beat.description}` : ""}]`,
            "",
          );
          break;
      }
    }
  }

  return parts.join("\n").trim();
}

export function renderStructuredEpisode(
  episode: StructuredEpisode,
  options?: {
    targetFormat?: OutputFormat;
    characterNames?: ReadonlyMap<string, string>;
    wordsPerMinute?: number;
  },
): RenderedEpisode {
  const format = options?.targetFormat ?? episode.outputFormat ?? episode.format;
  let text: string;
  switch (format) {
    case "novel_prose":
      text = renderNovelProse(episode, options?.characterNames);
      break;
    case "short_story":
      text = renderShortStory(episode, options?.characterNames);
      break;
    case "prose":
      text = renderProse(episode, options?.characterNames);
      break;
    case "screenplay":
      text = renderScreenplay(episode, options?.characterNames);
      break;
    case "audiobook_narration":
      text = renderAudiobookNarration(episode, options?.characterNames);
      break;
    case "narration_script":
      text = renderNarrationScript(episode, options?.characterNames);
      break;
    case "stage_play":
      text = renderStagePlay(episode, options?.characterNames);
      break;
    case "interactive_fiction":
      text = renderInteractiveFiction(episode);
      break;
    case "audio_drama":
      text = renderAudioDrama(episode, options?.characterNames);
      break;
  }

  const narrationWordCount = countFormatWordCount(episode, format);
  const totalWordCount = countWords(text);
  const estimatedDurationMinutes = estimateDurationMinutes(
    narrationWordCount,
    options?.wordsPerMinute ?? 145,
  );

  return {
    format,
    outputFormat: format,
    text,
    narrationWordCount,
    totalWordCount,
    estimatedDurationMinutes,
  };
}

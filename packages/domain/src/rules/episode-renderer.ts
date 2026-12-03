import type { OutputFormat, RenderedEpisode, StructuredEpisode } from "@story-engine/contracts";
import {
  countNarrationWordsFromStructuredEpisode,
  countWords,
  estimateDurationMinutes,
} from "./word-count.js";

function resolveSpeakerName(
  speakerId: string,
  characterNames?: ReadonlyMap<string, string>,
): string {
  return characterNames?.get(speakerId) ?? speakerId;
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

function renderScreenplay(
  episode: StructuredEpisode,
  characterNames?: ReadonlyMap<string, string>,
): string {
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
  const format = options?.targetFormat ?? episode.format;
  let text: string;
  switch (format) {
    case "prose":
      text = renderProse(episode, options?.characterNames);
      break;
    case "screenplay":
      text = renderScreenplay(episode, options?.characterNames);
      break;
    case "narration_script":
      text = renderNarrationScript(episode, options?.characterNames);
      break;
    case "audio_drama":
      text = renderAudioDrama(episode, options?.characterNames);
      break;
  }

  const narrationWordCount = countNarrationWordsFromStructuredEpisode(episode);
  const totalWordCount = countWords(text);
  const estimatedDurationMinutes = estimateDurationMinutes(
    narrationWordCount,
    options?.wordsPerMinute ?? 145,
  );

  return {
    format,
    text,
    narrationWordCount,
    totalWordCount,
    estimatedDurationMinutes,
  };
}

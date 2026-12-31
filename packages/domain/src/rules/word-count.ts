import type {
  InteractiveFictionOutput,
  OutputFormat,
  StructuredEpisode,
  WordCountAssessment,
} from "@story-engine/contracts";

export interface WordCountTargets {
  targetWordCount: number;
  minimumWords: number;
  maximumWords: number;
}

export function calculateWordCountTargets(
  durationMinutes: number,
  narrationWordsPerMinute = 145,
  toleranceRatio = 0.1,
): WordCountTargets {
  const targetWordCount = Math.round(durationMinutes * narrationWordsPerMinute);
  const delta = Math.round(targetWordCount * toleranceRatio);
  return {
    targetWordCount,
    minimumWords: Math.max(1, targetWordCount - delta),
    maximumWords: targetWordCount + delta,
  };
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length === 0) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function countNarrationWordsFromStructuredEpisode(episode: StructuredEpisode): number {
  let words = 0;
  for (const scene of episode.scenes) {
    for (const beat of scene.beats) {
      if (beat.type === "dialogue" || beat.type === "narration") {
        words += countWords(beat.text);
      } else if (beat.type === "action") {
        words += countWords(beat.description);
      }
    }
  }
  return words;
}

export function estimateDurationMinutes(wordCount: number, wordsPerMinute = 145): number {
  if (wordsPerMinute <= 0) return 0;
  return Math.round((wordCount / wordsPerMinute) * 100) / 100;
}

export function assessWordCountTolerance(
  actualWords: number,
  durationMinutes: number,
  wordsPerMinute = 145,
  toleranceRatio = 0.1,
): WordCountAssessment {
  const targets = calculateWordCountTargets(durationMinutes, wordsPerMinute, toleranceRatio);
  return {
    targetWordCount: targets.targetWordCount,
    minimumWords: targets.minimumWords,
    maximumWords: targets.maximumWords,
    actualWords,
    withinTolerance: actualWords >= targets.minimumWords && actualWords <= targets.maximumWords,
  };
}

function measureInteractivePathWords(payload: InteractiveFictionOutput): number {
  const nodeMap = new Map(payload.nodes.map((node) => [node.id, node]));
  const dfsMax = (nodeId: string, visited: Set<string>): number => {
    if (visited.has(nodeId)) return 0;
    const node = nodeMap.get(nodeId);
    if (!node) return 0;
    const ownWords = countWords(node.narrativeText);
    if (node.isEnding || node.choices.length === 0) {
      return ownWords;
    }
    const nextVisited = new Set(visited);
    nextVisited.add(nodeId);
    let maxChild = 0;
    for (const choice of node.choices) {
      maxChild = Math.max(maxChild, dfsMax(choice.targetNodeId, nextVisited));
    }
    return ownWords + maxChild;
  };
  return dfsMax(payload.startNodeId, new Set());
}

export function getFormatToleranceRatio(format: OutputFormat): number {
  switch (format) {
    case "interactive_fiction":
      return 0.35;
    case "novel_prose":
    case "short_story":
    case "screenplay":
    case "stage_play":
      return 0.2;
    case "audio_drama":
    case "audiobook_narration":
    case "prose":
    case "narration_script":
      return 0.1;
  }
}

export function countFormatWordCount(
  episode: StructuredEpisode,
  explicitFormat?: OutputFormat,
): number {
  const format = explicitFormat ?? episode.outputFormat ?? episode.format;
  const payload = episode.formatPayload;

  if (format === "interactive_fiction" && payload?.outputFormat === "interactive_fiction") {
    return measureInteractivePathWords(payload);
  }
  if (payload?.outputFormat === "novel_prose" || payload?.outputFormat === "short_story") {
    return payload.sections.reduce(
      (sum, section) =>
        sum + section.paragraphs.reduce((pSum, p) => pSum + countWords(p.text), 0),
      0,
    );
  }
  if (payload?.outputFormat === "audiobook_narration") {
    return payload.segments.reduce(
      (sum, seg) => sum + seg.passages.reduce((pSum, p) => pSum + countWords(p.text), 0),
      0,
    );
  }
  if (payload?.outputFormat === "screenplay") {
    return payload.scenes.reduce(
      (sum, scene) =>
        sum +
        scene.elements.reduce(
          (eSum, el) => eSum + (el.type === "transition" ? 0 : countWords(el.text)),
          0,
        ),
      0,
    );
  }
  if (payload?.outputFormat === "stage_play") {
    return payload.acts.reduce(
      (actSum, act) =>
        actSum +
        act.scenes.reduce(
          (sceneSum, scene) =>
            sceneSum +
            scene.elements.reduce((eSum, el) => eSum + countWords(el.text), 0),
          0,
        ),
      0,
    );
  }

  return countNarrationWordsFromStructuredEpisode(episode);
}

export function assessFormatWordCountTolerance(
  episode: StructuredEpisode,
  format: OutputFormat,
  durationMinutes: number,
  wordsPerMinute = 145,
): WordCountAssessment {
  const actualWords = countFormatWordCount(episode, format);
  return assessWordCountTolerance(
    actualWords,
    durationMinutes,
    wordsPerMinute,
    getFormatToleranceRatio(format),
  );
}

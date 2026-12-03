import type { StructuredEpisode, WordCountAssessment } from "@story-engine/contracts";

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

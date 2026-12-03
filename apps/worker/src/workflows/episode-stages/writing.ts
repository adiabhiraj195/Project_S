import { getPromptTemplate, type TokenUsage } from "@story-engine/ai";
import {
  renderedEpisodeSchema,
  structuredEpisodeSchema,
  type EpisodeGenerationRequest,
  type EpisodePlan,
  type NarrativeStateAnalysis,
  type RenderedEpisode,
  type SceneOutline,
  type StructuredEpisode,
  type WordCountAssessment,
} from "@story-engine/contracts";
import {
  assessWordCountTolerance,
  renderStructuredEpisode,
  type WordCountTargets,
} from "@story-engine/domain";
import { addTokenUsage, type EpisodeCanonicalContext, type EpisodeStageDeps } from "./types.js";

export async function writeEpisodeStep(params: {
  deps: EpisodeStageDeps;
  context: EpisodeCanonicalContext;
  request: EpisodeGenerationRequest;
  targets: WordCountTargets;
  analysis: NarrativeStateAnalysis;
  plan: EpisodePlan;
  outline: SceneOutline;
  revisionInstructions?: string[];
  previousEpisode?: StructuredEpisode;
}): Promise<{
  structuredEpisode: StructuredEpisode;
  usage: TokenUsage;
}> {
  const tmpl = getPromptTemplate("episode.scene-writer.v1");
  const writerMaxTokens = Math.min(32_768, Math.max(16_384, params.targets.maximumWords * 12));
  const writerTimeoutMs = Math.min(300_000, Math.max(180_000, params.targets.maximumWords * 100));

  const firstRes = await params.deps.chatModel.generateStructured({
    promptId: tmpl.id,
    promptVersion: tmpl.version,
    systemPrompt: tmpl.systemPrompt,
    userPrompt: tmpl.buildUserPrompt({
      format: params.request.format,
      wordCountTargets: params.targets,
      narrativeAnalysis: params.analysis,
      episodePlan: params.plan,
      sceneOutline: params.outline,
      characters: params.context.characters.map((c) => ({
        id: c.id,
        name: c.name,
        role: c.role,
        voiceProfile: c.voiceProfile,
        currentState: c.currentState,
      })),
      locations: params.context.locations.map((l) => ({
        id: l.id,
        name: l.name,
        region: l.region,
        attributes: l.attributes,
      })),
      worldRules: params.context.worldRules.map((r) => ({
        title: r.title,
        constraintType: r.constraintType,
        severity: r.severity,
        description: r.description,
      })),
      contentConstraints: params.request.contentConstraints,
      ...(params.revisionInstructions && params.revisionInstructions.length > 0
        ? { revisionInstructions: params.revisionInstructions }
        : {}),
      ...(params.previousEpisode ? { previousDraft: params.previousEpisode } : {}),
    }),
    schema: structuredEpisodeSchema,
    schemaName: "StructuredEpisode",
    temperature: 0.72,
    maxTokens: writerMaxTokens,
    timeoutMs: writerTimeoutMs,
  });

  let structured = firstRes.data;
  let totalUsage = firstRes.metadata.usage;

  // Deterministic WPM narration length check + optional targeted length adjustment pass
  const charNames = new Map(params.context.characters.map((c) => [c.id, c.name]));
  const initialRendered = renderStructuredEpisode(structured, {
    targetFormat: params.request.format,
    characterNames: charNames,
    wordsPerMinute: params.request.narrationWordsPerMinute,
  });

  const assessment = assessWordCountTolerance(
    initialRendered.narrationWordCount,
    params.request.durationMinutes,
    params.request.narrationWordsPerMinute,
  );

  if (!assessment.withinTolerance && !params.revisionInstructions) {
    const direction =
      assessment.actualWords < assessment.minimumWords
        ? `EXPAND dialogue, narration, and dramatic beats from ${assessment.actualWords} narration words up into ${assessment.minimumWords}..${assessment.maximumWords} words without filler.`
        : `TIGHTEN prose/dialogue cleanly from ${assessment.actualWords} narration words down into ${assessment.minimumWords}..${assessment.maximumWords} words while keeping all core beats intact.`;

    try {
      const lengthRepair = await params.deps.chatModel.generateStructured({
        promptId: tmpl.id,
        promptVersion: tmpl.version,
        systemPrompt: tmpl.systemPrompt,
        userPrompt: tmpl.buildUserPrompt({
          lengthRepairMode: true,
          instruction: direction,
          wordCountTargets: params.targets,
          previousDraft: structured,
          format: params.request.format,
        }),
        schema: structuredEpisodeSchema,
        schemaName: "StructuredEpisode",
        temperature: 0.55,
        maxTokens: writerMaxTokens,
        timeoutMs: writerTimeoutMs,
      });
      structured = lengthRepair.data;
      totalUsage = addTokenUsage(totalUsage, lengthRepair.metadata.usage);
    } catch {
      // If optional length-repair mock isn't queued or provider errors non-fatally, keep initial structured draft
      // so evaluator/continuity stages can surface word-count feedback transparently.
    }
  }

  return {
    structuredEpisode: {
      ...structured,
      format: params.request.format,
    },
    usage: totalUsage,
  };
}

export function renderEpisodeStep(params: {
  structuredEpisode: StructuredEpisode;
  request: EpisodeGenerationRequest;
  context: EpisodeCanonicalContext;
}): {
  renderedEpisode: RenderedEpisode;
  wordCountAssessment: WordCountAssessment;
} {
  const charNames = new Map(params.context.characters.map((c) => [c.id, c.name]));
  const rendered = renderedEpisodeSchema.parse(
    renderStructuredEpisode(params.structuredEpisode, {
      targetFormat: params.request.format,
      characterNames: charNames,
      wordsPerMinute: params.request.narrationWordsPerMinute,
    }),
  );

  const wordCountAssessment = assessWordCountTolerance(
    rendered.narrationWordCount,
    params.request.durationMinutes,
    params.request.narrationWordsPerMinute,
  );

  return { renderedEpisode: rendered, wordCountAssessment };
}

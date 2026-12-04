import {
  buildNarrativeConfigInstructions,
  getEpisodeFormatDefinition,
  getPromptTemplate,
  type TokenUsage,
} from "@story-engine/ai";
import {
  renderedEpisodeSchema,
  type EpisodeGenerationRequest,
  type EpisodePlan,
  type FormatValidationReport,
  type NarrativeStateAnalysis,
  type RenderedEpisode,
  type SceneOutline,
  type StructuredEpisode,
  type WordCountAssessment,
} from "@story-engine/contracts";
import {
  assessFormatWordCountTolerance,
  normalizeFormatOutputToStructuredEpisode,
  renderStructuredEpisode,
  validateEpisodeForFormat,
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
  const format = params.request.outputFormat;
  const formatDef = getEpisodeFormatDefinition(format);
  const narrativeInstructions = buildNarrativeConfigInstructions(params.request.narrativeConfig);
  const effectiveSystemPrompt = `${formatDef.systemPrompt}\n\nNarrative Configuration: ${narrativeInstructions}`;
  const writerMaxTokens = Math.min(32_768, Math.max(16_384, params.targets.maximumWords * 12));
  const writerTimeoutMs = Math.min(300_000, Math.max(180_000, params.targets.maximumWords * 100));

  const previousDraftForFormat =
    params.previousEpisode?.formatPayload?.outputFormat === format
      ? params.previousEpisode.formatPayload
      : params.previousEpisode;

  const firstRes = await params.deps.chatModel.generateStructured({
    promptId: tmpl.id,
    promptVersion: `${tmpl.version}:${format}`,
    systemPrompt: effectiveSystemPrompt,
    userPrompt: tmpl.buildUserPrompt({
      format,
      outputFormat: format,
      formatDisplayName: formatDef.displayName,
      generationInstructions: formatDef.generationInstructions,
      validationRules: formatDef.validationRules,
      narrativeInstructions,
      ...(params.request.narrativeConfig
        ? { narrativeConfig: params.request.narrativeConfig }
        : {}),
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
        ? {
            revisionInstructions: params.revisionInstructions,
            formatRevisionGuidance: formatDef.revisionInstructions,
          }
        : {}),
      ...(previousDraftForFormat ? { previousDraft: previousDraftForFormat } : {}),
    }),
    schema: formatDef.outputSchema,
    schemaName: formatDef.schemaName,
    temperature: 0.72,
    maxTokens: writerMaxTokens,
    timeoutMs: writerTimeoutMs,
  });

  let structured = normalizeFormatOutputToStructuredEpisode({
    rawOutput: firstRes.data,
    outputFormat: format,
    ...(params.request.narrativeConfig ? { narrativeConfig: params.request.narrativeConfig } : {}),
  });
  let totalUsage = firstRes.metadata.usage;

  // Format-aware word count check + optional targeted length adjustment pass
  const charNames = new Map(params.context.characters.map((c) => [c.id, c.name]));
  renderStructuredEpisode(structured, {
    targetFormat: format,
    characterNames: charNames,
    wordsPerMinute: params.request.narrationWordsPerMinute,
  });

  const assessment = assessFormatWordCountTolerance(
    structured,
    format,
    params.request.durationMinutes,
    params.request.narrationWordsPerMinute,
  );

  if (!assessment.withinTolerance && !params.revisionInstructions) {
    const direction =
      assessment.actualWords < assessment.minimumWords
        ? `EXPAND dialogue, narration, and dramatic content from ${assessment.actualWords} words up into ${assessment.minimumWords}..${assessment.maximumWords} words without filler while strictly maintaining ${formatDef.displayName} rules.`
        : `TIGHTEN prose/dialogue cleanly from ${assessment.actualWords} words down into ${assessment.minimumWords}..${assessment.maximumWords} words while keeping all core beats and ${formatDef.displayName} rules intact.`;

    try {
      const lengthRepair = await params.deps.chatModel.generateStructured({
        promptId: tmpl.id,
        promptVersion: `${tmpl.version}:${format}`,
        systemPrompt: effectiveSystemPrompt,
        userPrompt: tmpl.buildUserPrompt({
          lengthRepairMode: true,
          instruction: direction,
          wordCountTargets: params.targets,
          previousDraft:
            structured.formatPayload?.outputFormat === format
              ? structured.formatPayload
              : structured,
          format,
          outputFormat: format,
          generationInstructions: formatDef.generationInstructions,
        }),
        schema: formatDef.outputSchema,
        schemaName: formatDef.schemaName,
        temperature: 0.55,
        maxTokens: writerMaxTokens,
        timeoutMs: writerTimeoutMs,
      });
      structured = normalizeFormatOutputToStructuredEpisode({
        rawOutput: lengthRepair.data,
        outputFormat: format,
        ...(params.request.narrativeConfig ? { narrativeConfig: params.request.narrativeConfig } : {}),
      });
      totalUsage = addTokenUsage(totalUsage, lengthRepair.metadata.usage);
    } catch {
      // If optional length-repair mock isn't queued or provider errors non-fatally, keep initial structured draft
      // so evaluator/continuity stages can surface word-count feedback transparently.
    }
  }

  return {
    structuredEpisode: {
      ...structured,
      format,
      outputFormat: format,
      ...(params.request.narrativeConfig ? { narrativeConfig: params.request.narrativeConfig } : {}),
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
  const format = params.request.outputFormat;
  const charNames = new Map(params.context.characters.map((c) => [c.id, c.name]));
  const rendered = renderedEpisodeSchema.parse(
    renderStructuredEpisode(params.structuredEpisode, {
      targetFormat: format,
      characterNames: charNames,
      wordsPerMinute: params.request.narrationWordsPerMinute,
    }),
  );

  const wordCountAssessment = assessFormatWordCountTolerance(
    params.structuredEpisode,
    format,
    params.request.durationMinutes,
    params.request.narrationWordsPerMinute,
  );

  return { renderedEpisode: rendered, wordCountAssessment };
}

export function validateEpisodeFormatStep(params: {
  structuredEpisode: StructuredEpisode;
  request: EpisodeGenerationRequest;
}): FormatValidationReport {
  return validateEpisodeForFormat(params.structuredEpisode, params.request.outputFormat);
}

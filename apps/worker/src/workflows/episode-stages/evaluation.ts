import { getEpisodeFormatDefinition, getPromptTemplate, type TokenUsage } from "@story-engine/ai";
import {
  continuityReportSchema,
  qualityEvaluationSchema,
  type ContinuityFinding,
  type ContinuityReport,
  type EpisodeGenerationRequest,
  type EpisodePlan,
  type EvaluationFinding,
  type EvidenceReference,
  type FormatValidationReport,
  type OutputFormat,
  type QualityEvaluation,
  type RenderedEpisode,
  type RetrievedMemoryItem,
  type StructuredEpisode,
  type StructuredScene,
  type WordCountAssessment,
} from "@story-engine/contracts";
import { assessFormatWordCountTolerance, validateEpisodeForFormat } from "@story-engine/domain";
import { addTokenUsage, type EpisodeCanonicalContext, type EpisodeStageDeps } from "./types.js";

const FLASHBACK_OR_RECORDING_PATTERN =
  /\b(flashback|memory|memories|recording|recorded|playback|ghost|vision|hallucination|dream|echo|voice log|archival|past)\b/i;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isFlashbackOrRecordingScene(scene: StructuredScene, extraText?: string): boolean {
  const combined = [scene.heading, scene.time, ...scene.continuityNotes, extraText ?? ""].join(" ");
  return FLASHBACK_OR_RECORDING_PATTERN.test(combined);
}

function firstSceneId(structuredEpisode: StructuredEpisode): string {
  return structuredEpisode.scenes[0]?.id ?? "sc_1";
}

function normalizeEvidenceSceneIds(
  evidence: EvidenceReference[],
  structuredEpisode: StructuredEpisode,
): EvidenceReference[] {
  const validSceneIds = new Set(structuredEpisode.scenes.map((s) => s.id));
  const fallbackId = firstSceneId(structuredEpisode);
  return evidence.map((ref) => ({
    ...ref,
    sceneId: validSceneIds.has(ref.sceneId) ? ref.sceneId : fallbackId,
  }));
}

export function runDeterministicContinuityChecks(params: {
  structuredEpisode: StructuredEpisode;
  renderedEpisode: RenderedEpisode;
  wordCountAssessment: WordCountAssessment;
  context: EpisodeCanonicalContext;
  request: EpisodeGenerationRequest;
}): ContinuityFinding[] {
  const findings: ContinuityFinding[] = [];
  const charById = new Map(params.context.characters.map((c) => [c.id, c]));
  const locById = new Map(params.context.locations.map((l) => [l.id, l]));

  let counter = 1;
  const nextId = (prefix: string): string => `${prefix}_${counter++}`;

  for (const scene of params.structuredEpisode.scenes) {
    // 1. Location validity & status
    if (scene.locationId !== null) {
      const location = locById.get(scene.locationId);
      if (!location) {
        findings.push({
          id: nextId("det"),
          checkType: "deterministic",
          category: "unknown_location",
          severity: "blocker",
          message: `Scene "${scene.heading}" references unknown locationId "${scene.locationId}".`,
          evidence: [{ sceneId: scene.id, quote: scene.heading }],
          ruleOrSourceId: scene.locationId,
          acknowledgedAsIntentional: false,
        });
      } else if (
        location.status === "destroyed" &&
        !isFlashbackOrRecordingScene(scene, scene.environment)
      ) {
        findings.push({
          id: nextId("det"),
          checkType: "deterministic",
          category: "location_status_conflict",
          severity: "blocker",
          message: `Scene "${scene.heading}" takes place at "${location.name}", whose canonical status is "destroyed" without flashback/ruin framing.`,
          evidence: [{ sceneId: scene.id, quote: `${scene.heading} (${scene.time})` }],
          ruleOrSourceId: location.id,
          acknowledgedAsIntentional: false,
        });
      }
    }

    // 2. Scene charactersPresent existence & dead/missing check
    for (const charId of scene.charactersPresent) {
      const character = charById.get(charId);
      if (!character) {
        findings.push({
          id: nextId("det"),
          checkType: "deterministic",
          category: "unknown_character",
          severity: "blocker",
          message: `Scene "${scene.heading}" lists unknown characterId "${charId}" in charactersPresent.`,
          evidence: [{ sceneId: scene.id, quote: scene.heading }],
          ruleOrSourceId: charId,
          acknowledgedAsIntentional: false,
        });
        continue;
      }

      if (
        (character.status === "dead" ||
          character.status === "missing" ||
          character.status === "archived") &&
        !isFlashbackOrRecordingScene(scene)
      ) {
        findings.push({
          id: nextId("det"),
          checkType: "deterministic",
          category: "character_status_violation",
          severity: "blocker",
          message: `Character "${character.name}" has canonical status "${character.status}" but appears in scene "${scene.heading}" without flashback, recording, or vision explanation.`,
          evidence: [{ sceneId: scene.id, quote: scene.heading }],
          ruleOrSourceId: character.id,
          acknowledgedAsIntentional: false,
        });
      }
    }

    // 3. Per-beat speaker, action participants & content exclusion checks
    for (const beat of scene.beats) {
      if (beat.type === "dialogue" || (beat.type === "narration" && beat.speakerCharacterId)) {
        const speakerId = beat.speakerCharacterId;
        if (speakerId) {
          const speaker = charById.get(speakerId);
          if (!speaker) {
            findings.push({
              id: nextId("det"),
              checkType: "deterministic",
              category: "unknown_speaker",
              severity: "blocker",
              message: `Beat "${beat.id}" in scene "${scene.heading}" attributes speech to unknown speakerCharacterId "${speakerId}".`,
              evidence: [{ sceneId: scene.id, beatId: beat.id, quote: beat.text.slice(0, 140) }],
              ruleOrSourceId: speakerId,
              acknowledgedAsIntentional: false,
            });
          } else if (
            (speaker.status === "dead" ||
              speaker.status === "missing" ||
              speaker.status === "archived") &&
            !isFlashbackOrRecordingScene(scene, beat.delivery)
          ) {
            findings.push({
              id: nextId("det"),
              checkType: "deterministic",
              category: "dead_or_missing_speaker",
              severity: "blocker",
              message: `Dead or missing character "${speaker.name}" speaks in beat "${beat.id}" without flashback or archival/recording framing.`,
              evidence: [{ sceneId: scene.id, beatId: beat.id, quote: beat.text.slice(0, 140) }],
              ruleOrSourceId: speaker.id,
              acknowledgedAsIntentional: false,
            });
          }
        }
      }

      if (beat.type === "action") {
        for (const actorId of beat.characterIds) {
          const actor = charById.get(actorId);
          if (!actor) {
            findings.push({
              id: nextId("det"),
              checkType: "deterministic",
              category: "unknown_character",
              severity: "blocker",
              message: `Action beat "${beat.id}" references unknown characterId "${actorId}".`,
              evidence: [
                { sceneId: scene.id, beatId: beat.id, quote: beat.description.slice(0, 140) },
              ],
              ruleOrSourceId: actorId,
              acknowledgedAsIntentional: false,
            });
          } else if (
            (actor.status === "dead" ||
              actor.status === "missing" ||
              actor.status === "archived") &&
            !isFlashbackOrRecordingScene(scene, beat.description)
          ) {
            findings.push({
              id: nextId("det"),
              checkType: "deterministic",
              category: "character_status_violation",
              severity: "blocker",
              message: `Character "${actor.name}" (${actor.status}) performs action in beat "${beat.id}" without flashback/vision framing.`,
              evidence: [
                { sceneId: scene.id, beatId: beat.id, quote: beat.description.slice(0, 140) },
              ],
              ruleOrSourceId: actor.id,
              acknowledgedAsIntentional: false,
            });
          }
        }
      }

      const beatText =
        beat.type === "dialogue" || beat.type === "narration"
          ? beat.text
          : beat.type === "action"
            ? beat.description
            : beat.type === "sound"
              ? beat.soundCue
              : beat.type === "music"
                ? beat.cue
                : (beat.description ?? "");

      for (const exclusion of params.context.universe.contentBoundaries.exclusions) {
        const trimmed = exclusion.trim();
        if (trimmed.length < 3) continue;
        const pattern = new RegExp(`\\b${escapeRegex(trimmed)}\\b`, "i");
        if (pattern.test(beatText)) {
          findings.push({
            id: nextId("det"),
            checkType: "deterministic",
            category: "content_boundary_violation",
            severity: "blocker",
            message: `Beat "${beat.id}" contains excluded content term "${trimmed}" defined in universe contentBoundaries.`,
            evidence: [{ sceneId: scene.id, beatId: beat.id, quote: beatText.slice(0, 140) }],
            acknowledgedAsIntentional: false,
          });
        }
      }
    }
  }

  // Also check rendered output for any excluded content terms not already flagged inside beats
  const alreadyFlaggedExclusions = new Set(
    findings
      .filter((f) => f.category === "content_boundary_violation")
      .map((f) => f.message.toLowerCase()),
  );
  for (const exclusion of params.context.universe.contentBoundaries.exclusions) {
    const trimmed = exclusion.trim();
    if (trimmed.length < 3) continue;
    const alreadyCaught = [...alreadyFlaggedExclusions].some((m) =>
      m.includes(`"${trimmed.toLowerCase()}"`),
    );
    if (alreadyCaught) continue;
    const pattern = new RegExp(`\\b${escapeRegex(trimmed)}\\b`, "i");
    if (pattern.test(params.renderedEpisode.text)) {
      findings.push({
        id: nextId("det"),
        checkType: "deterministic",
        category: "content_boundary_violation",
        severity: "blocker",
        message: `Rendered episode contains excluded content term "${trimmed}" defined in universe contentBoundaries.`,
        evidence: [
          {
            sceneId: firstSceneId(params.structuredEpisode),
            quote: params.renderedEpisode.text.slice(0, 140),
          },
        ],
        acknowledgedAsIntentional: false,
      });
    }
  }

  // 4. Hard/impossible world rule violation hints via rule title or explicit "no <X>" constraints when directly contradicted
  // Note: Deep semantic world-rule verification runs in checkContinuityStep via LLM with all canonical rules supplied.
  if (!params.wordCountAssessment.withinTolerance) {
    const deviationRatio =
      Math.abs(
        params.wordCountAssessment.actualWords - params.wordCountAssessment.targetWordCount,
      ) / Math.max(1, params.wordCountAssessment.targetWordCount);

    findings.push({
      id: nextId("det"),
      checkType: "deterministic",
      category: "word_count_deviation",
      severity: deviationRatio > 0.3 ? "blocker" : "warning",
      message: `Word count (${params.wordCountAssessment.actualWords}) is outside allowed range (${params.wordCountAssessment.minimumWords}–${params.wordCountAssessment.maximumWords} words for ${params.request.durationMinutes} min at ${params.request.narrationWordsPerMinute} WPM, format '${params.request.outputFormat}').`,
      evidence: [
        {
          sceneId: firstSceneId(params.structuredEpisode),
          quote: `Target ${params.wordCountAssessment.targetWordCount}, actual ${params.wordCountAssessment.actualWords}`,
        },
      ],
      acknowledgedAsIntentional: false,
    });
  }

  return findings;
}

export async function evaluateStoryStep(params: {
  deps: EpisodeStageDeps;
  context: EpisodeCanonicalContext;
  request: EpisodeGenerationRequest;
  plan: EpisodePlan;
  structuredEpisode: StructuredEpisode;
  renderedEpisode: RenderedEpisode;
  formatValidationReport?: FormatValidationReport;
}): Promise<{
  evaluation: QualityEvaluation;
  wordCountAssessment: WordCountAssessment;
  formatValidationReport: FormatValidationReport;
  usage: TokenUsage;
}> {
  const format = params.request.outputFormat;
  const formatDef = getEpisodeFormatDefinition(format);
  const formatValidationReport =
    params.formatValidationReport ?? validateEpisodeForFormat(params.structuredEpisode, format);

  const wordCountAssessment = assessFormatWordCountTolerance(
    params.structuredEpisode,
    format,
    params.request.durationMinutes,
    params.request.narrationWordsPerMinute,
  );

  const tmpl = getPromptTemplate("episode.story-evaluator.v1");
  const res = await params.deps.chatModel.generateStructured({
    promptId: tmpl.id,
    promptVersion: `${tmpl.version}:${format}`,
    systemPrompt: tmpl.systemPrompt,
    userPrompt: tmpl.buildUserPrompt({
      request: {
        format,
        outputFormat: format,
        formatDisplayName: formatDef.displayName,
        durationMinutes: params.request.durationMinutes,
        narrationWordsPerMinute: params.request.narrationWordsPerMinute,
        prompt: params.request.prompt,
        endingPreference: params.request.endingPreference ?? null,
        narrativeConfig: params.request.narrativeConfig ?? null,
      },
      evaluationCriteria: formatDef.evaluationCriteria,
      validationRules: formatDef.validationRules,
      formatValidationReport,
      episodePlan: params.plan,
      wordCountAssessment,
      structuredEpisode: params.structuredEpisode,
      renderedText: params.renderedEpisode.text,
      characters: params.context.characters.map((c) => ({
        id: c.id,
        name: c.name,
        role: c.role,
        voiceProfile: c.voiceProfile,
        profile: {
          personalityTraits: c.profile.personalityTraits,
          motivations: c.profile.motivations,
          fears: c.profile.fears,
        },
      })),
      storyArc: params.context.storyArc
        ? {
            name: params.context.storyArc.name,
            synopsis: params.context.storyArc.synopsis,
          }
        : null,
      currentRoadmapItem: params.context.currentRoadmapItem,
    }),
    schema: qualityEvaluationSchema,
    schemaName: "QualityEvaluation",
    temperature: 0.1,
    maxTokens: 8192,
    timeoutMs: 120_000,
  });

  const normalizedFindings: EvaluationFinding[] = res.data.findings.map((finding) => ({
    ...finding,
    evidence: normalizeEvidenceSceneIds(finding.evidence, params.structuredEpisode),
  }));

  const fallbackSceneId = firstSceneId(params.structuredEpisode);
  for (const fmtIssue of formatValidationReport.issues) {
    if (fmtIssue.severity === "blocker") {
      normalizedFindings.push({
        id: fmtIssue.id,
        dimension: format === "screenplay" || format === "stage_play" ? "visualizability" : "audioSuitability",
        severity: "blocker",
        message: `[Format: ${formatDef.displayName}] ${fmtIssue.message}`,
        recommendedRevision: `Fix ${fmtIssue.ruleId} so output strictly follows ${formatDef.displayName} format rules.`,
        evidence: [
          {
            sceneId:
              fmtIssue.locationRef &&
              params.structuredEpisode.scenes.some((s) => s.id === fmtIssue.locationRef)
                ? fmtIssue.locationRef
                : fallbackSceneId,
          },
        ],
      });
    }
  }

  const hasBlocker = normalizedFindings.some((f) => f.severity === "blocker");
  const computedPass =
    res.data.passed &&
    res.data.overallScore >= 6.5 &&
    !hasBlocker &&
    formatValidationReport.passed;

  const evaluation: QualityEvaluation = {
    ...res.data,
    findings: normalizedFindings,
    wordCountAssessment,
    formatValidation: formatValidationReport,
    passed: computedPass,
    passReason: !formatValidationReport.passed
      ? `Format validation failed (${formatValidationReport.blockerCount} blocker(s) for ${formatDef.displayName}): ${res.data.passReason}`
      : res.data.passReason,
  };

  return {
    evaluation,
    wordCountAssessment,
    formatValidationReport,
    usage: res.metadata.usage,
  };
}

export async function checkContinuityStep(params: {
  deps: EpisodeStageDeps;
  context: EpisodeCanonicalContext;
  request: EpisodeGenerationRequest;
  memories: RetrievedMemoryItem[];
  structuredEpisode: StructuredEpisode;
  renderedEpisode: RenderedEpisode;
  wordCountAssessment: WordCountAssessment;
}): Promise<{
  continuityReport: ContinuityReport;
  usage: TokenUsage;
}> {
  const format = params.request.outputFormat;
  const formatDef = getEpisodeFormatDefinition(format);

  const deterministicFindings = runDeterministicContinuityChecks({
    structuredEpisode: params.structuredEpisode,
    renderedEpisode: params.renderedEpisode,
    wordCountAssessment: params.wordCountAssessment,
    context: params.context,
    request: params.request,
  });

  const tmpl = getPromptTemplate("episode.continuity-checker.v1");
  const res = await params.deps.chatModel.generateStructured({
    promptId: tmpl.id,
    promptVersion: `${tmpl.version}:${format}`,
    systemPrompt: tmpl.systemPrompt,
    userPrompt: tmpl.buildUserPrompt({
      outputFormat: format,
      formatDisplayName: formatDef.displayName,
      continuityGuidance: formatDef.continuityGuidance,
      universe: {
        name: params.context.universe.name,
        tone: params.context.universe.tone,
        contentBoundaries: params.context.universe.contentBoundaries,
        powerOrTechSystems: params.context.universe.powerOrTechSystems,
      },
      worldRules: params.context.worldRules.map((r) => ({
        id: r.id,
        title: r.title,
        constraintType: r.constraintType,
        severity: r.severity,
        description: r.description,
      })),
      locations: params.context.locations.map((l) => ({
        id: l.id,
        name: l.name,
        status: l.status,
        region: l.region,
      })),
      characters: params.context.characters.map((c) => ({
        id: c.id,
        name: c.name,
        status: c.status,
        currentState: c.currentState,
        voiceProfile: c.voiceProfile,
        secrets: c.profile.secrets,
      })),
      relationships: params.context.relationships.map((rel) => ({
        id: rel.id,
        sourceCharacterId: rel.sourceCharacterId,
        targetCharacterId: rel.targetCharacterId,
        scopeType: rel.scopeType,
        relationshipType: rel.relationshipType,
        currentState: rel.currentState,
      })),
      characterKnowledge: params.context.characterKnowledge.map((k) => ({
        characterId: k.characterId,
        factSummary: k.factSummary,
        knowledgeState: k.knowledgeState,
        scopeType: k.scopeType,
      })),
      canonicalEvents: params.context.canonicalEvents.slice(-20).map((e) => ({
        id: e.id,
        scope: e.scope,
        eventType: e.eventType,
        description: e.description,
      })),
      plotThreads: params.context.plotThreads.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        description: t.description,
      })),
      retrievedMemories: params.memories,
      structuredEpisode: params.structuredEpisode,
    }),
    schema: continuityReportSchema,
    schemaName: "ContinuityReport",
    temperature: 0.1,
    maxTokens: 8192,
    timeoutMs: 120_000,
  });

  const llmFindings: ContinuityFinding[] = res.data.findings.map((finding) => ({
    ...finding,
    checkType: "llm_assisted",
    evidence: normalizeEvidenceSceneIds(finding.evidence, params.structuredEpisode),
  }));

  const merged: ContinuityFinding[] = [...deterministicFindings];
  const seenKeys = new Set(
    deterministicFindings.map((f) => `${f.category}:${f.message.toLowerCase()}`),
  );
  for (const finding of llmFindings) {
    const key = `${finding.category}:${finding.message.toLowerCase()}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      merged.push(finding);
    }
  }

  const blockerCount = merged.filter((f) => f.severity === "blocker").length;
  const warningCount = merged.filter((f) => f.severity === "warning").length;
  const suggestionCount = merged.filter((f) => f.severity === "suggestion").length;

  return {
    continuityReport: {
      schemaVersion: 1,
      passed: blockerCount === 0,
      blockerCount,
      warningCount,
      suggestionCount,
      findings: merged,
    },
    usage: res.metadata.usage,
  };
}

export function shouldReviseEpisode(params: {
  evaluation: QualityEvaluation;
  continuityReport: ContinuityReport;
  wordCountAssessment: WordCountAssessment;
  formatValidationReport?: FormatValidationReport;
  revisionCount: number;
  maxRevisions?: number;
}): boolean {
  const maxRevisions = params.maxRevisions ?? 2;
  if (params.revisionCount >= maxRevisions) {
    return false;
  }

  if (params.formatValidationReport && !params.formatValidationReport.passed) {
    return true;
  }

  if (params.continuityReport.blockerCount > 0) {
    return true;
  }

  if (!params.evaluation.passed) {
    return true;
  }

  if (!params.wordCountAssessment.withinTolerance) {
    return true;
  }

  return false;
}

export function buildRevisionInstructions(params: {
  evaluation: QualityEvaluation;
  continuityReport: ContinuityReport;
  wordCountAssessment: WordCountAssessment;
  formatValidationReport?: FormatValidationReport;
  outputFormat?: OutputFormat;
}): string[] {
  const instructions: string[] = [];

  if (params.formatValidationReport) {
    for (const issue of params.formatValidationReport.issues) {
      if (issue.severity === "blocker" || issue.severity === "warning") {
        instructions.push(`[Format ${issue.ruleId}] ${issue.message}`);
      }
    }
    if (!params.formatValidationReport.passed && params.outputFormat) {
      instructions.push(getEpisodeFormatDefinition(params.outputFormat).revisionInstructions);
    }
  }

  for (const finding of params.continuityReport.findings) {
    if (finding.severity === "blocker") {
      instructions.push(`[Continuity Blocker] ${finding.message}`);
    }
  }

  for (const finding of params.evaluation.findings) {
    if (finding.severity === "blocker" || finding.severity === "warning") {
      instructions.push(`[Quality ${finding.dimension}] ${finding.recommendedRevision}`);
    }
  }

  for (const rev of params.evaluation.recommendedRevisions) {
    instructions.push(rev);
  }

  if (!params.wordCountAssessment.withinTolerance) {
    instructions.push(
      `Adjust word count from ${params.wordCountAssessment.actualWords} words into ${params.wordCountAssessment.minimumWords}–${params.wordCountAssessment.maximumWords} words.`,
    );
  }

  return [...new Set(instructions)].slice(0, 12);
}

export async function runEvaluationAndContinuityPass(params: {
  deps: EpisodeStageDeps;
  context: EpisodeCanonicalContext;
  request: EpisodeGenerationRequest;
  memories: RetrievedMemoryItem[];
  plan: EpisodePlan;
  structuredEpisode: StructuredEpisode;
  renderedEpisode: RenderedEpisode;
  formatValidationReport?: FormatValidationReport;
}): Promise<{
  evaluation: QualityEvaluation;
  continuityReport: ContinuityReport;
  wordCountAssessment: WordCountAssessment;
  formatValidationReport: FormatValidationReport;
  usage: TokenUsage;
}> {
  const evalResult = await evaluateStoryStep({
    deps: params.deps,
    context: params.context,
    request: params.request,
    plan: params.plan,
    structuredEpisode: params.structuredEpisode,
    renderedEpisode: params.renderedEpisode,
    ...(params.formatValidationReport
      ? { formatValidationReport: params.formatValidationReport }
      : {}),
  });

  const continuityResult = await checkContinuityStep({
    deps: params.deps,
    context: params.context,
    request: params.request,
    memories: params.memories,
    structuredEpisode: params.structuredEpisode,
    renderedEpisode: params.renderedEpisode,
    wordCountAssessment: evalResult.wordCountAssessment,
  });

  return {
    evaluation: evalResult.evaluation,
    continuityReport: continuityResult.continuityReport,
    wordCountAssessment: evalResult.wordCountAssessment,
    formatValidationReport: evalResult.formatValidationReport,
    usage: addTokenUsage(evalResult.usage, continuityResult.usage),
  };
}

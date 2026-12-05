import {
  Annotation,
  Command,
  END,
  interrupt,
  type MemorySaver,
  START,
  StateGraph,
} from "@langchain/langgraph";
import type { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import {
  buildNarrativeConfigInstructions,
  getEpisodeFormatDefinition,
  getPromptTemplate,
  traceWorkflowExecution,
  type ChatModelProvider,
  type LangSmithTraceContext,
  type TokenUsage,
} from "@story-engine/ai";
import {
  canonicalOutputFormatSchema,
  narrativeConfigSchema,
  outputFormatSchema,
  storyPreservationReportSchema,
  sourceStoryBlueprintSchema,
  type ContinuityReport,
  type EpisodeGenerationRequest,
  type EpisodePlan,
  type FormatValidationReport,
  type NarrativeConfig,
  type OutputFormat,
  type QualityEvaluation,
  type RenderedEpisode,
  type RetrievedMemoryItem,
  type SourceStoryBlueprint,
  type StoryPreservationReport,
  type StructuredEpisode,
  type WordCountAssessment,
} from "@story-engine/contracts";
import {
  EpisodeConversionService,
  buildSourceEpisodeRepresentation,
  calculateWordCountTargets,
  computeSourceVersionHash,
  getFormatToleranceRatio,
  isEpisodeEligibleForConversion,
  isVersionApproved,
  mergeStoryPreservationReports,
  normalizeFormatOutputToStructuredEpisode,
  resolveVersionOutputFormat,
  runDeterministicStoryPreservationChecks,
  synthesizeEpisodePlanFromBlueprint,
  type EpisodeEntity,
  type EpisodeVersionEntity,
  type GenerationRunEntity,
  type RepositoryRegistry,
  type SourceEpisodeRepresentation,
  type UnitOfWork,
  type WordCountTargets,
} from "@story-engine/domain";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  type AppLogger,
} from "@story-engine/shared";
import { z } from "zod";
import type { GenerationWorkflowExecutor } from "../processors/generation-processor.js";
import {
  buildRevisionInstructions,
  checkContinuityStep,
  evaluateStoryStep,
} from "./episode-stages/evaluation.js";
import { loadEpisodeCanonicalContextStep } from "./episode-stages/planning.js";
import {
  addTokenUsage,
  ZERO_USAGE,
  type EpisodeCanonicalContext,
  type EpisodeStageDeps,
} from "./episode-stages/types.js";
import { renderEpisodeStep, validateEpisodeFormatStep } from "./episode-stages/writing.js";

const conversionReviewResumeSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  userId: z.string().uuid(),
  expectedVersion: z.number().int().positive().optional(),
  intentionalWarningNotes: z.record(z.string().max(1000)).default({}),
  comment: z.string().max(2000).optional(),
});

type ConversionReviewDecision = z.infer<typeof conversionReviewResumeSchema>;

function toTokenUsageRecord(usage: TokenUsage): Record<string, unknown> {
  return {
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    totalTokens: usage.totalTokens,
  };
}

const EpisodeConversionGraphAnnotation = Annotation.Root({
  runId: Annotation<string>,
  userId: Annotation<string>,
  universeId: Annotation<string>,
  episodeId: Annotation<string>,
  sourceVersionId: Annotation<string>,
  targetVersionId: Annotation<string>,
  sourceFormat: Annotation<OutputFormat>,
  targetFormat: Annotation<OutputFormat>,
  expectedSourceHash: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  narrativeConfig: Annotation<NarrativeConfig | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  instructions: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  episode: Annotation<EpisodeEntity | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  sourceVersion: Annotation<EpisodeVersionEntity | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  canonicalContext: Annotation<EpisodeCanonicalContext | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  sourceRepresentation: Annotation<SourceEpisodeRepresentation | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  targets: Annotation<WordCountTargets | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  sourceBlueprint: Annotation<SourceStoryBlueprint | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  synthesizedPlan: Annotation<EpisodePlan | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  syntheticRequest: Annotation<EpisodeGenerationRequest | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  convertedStructured: Annotation<StructuredEpisode | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  renderedEpisode: Annotation<RenderedEpisode | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  wordCountAssessment: Annotation<WordCountAssessment | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  storyPreservationReport: Annotation<StoryPreservationReport | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  formatValidationReport: Annotation<FormatValidationReport | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  qualityEvaluation: Annotation<QualityEvaluation | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  continuityReport: Annotation<ContinuityReport | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  revisionCount: Annotation<number>({
    reducer: (_, next) => next,
    default: () => 0,
  }),
  revisionInstructions: Annotation<string[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  targetVersionNumber: Annotation<number | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  reviewDecision: Annotation<ConversionReviewDecision | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  outcome: Annotation<"approved" | "rejected" | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  tokenUsage: Annotation<TokenUsage>({
    reducer: (prev, next) => addTokenUsage(prev, next),
    default: () => ({ ...ZERO_USAGE }),
  }),
});

export interface EpisodeConversionWorkflowDependencies {
  chatModel: ChatModelProvider;
  repos: RepositoryRegistry;
  uow: UnitOfWork;
  checkpointer: PostgresSaver | MemorySaver;
  logger: AppLogger;
  conversionService?: EpisodeConversionService;
  langsmith?: LangSmithTraceContext;
}

export function shouldReviseConversion(params: {
  storyPreservationReport: StoryPreservationReport;
  formatValidationReport: FormatValidationReport;
  qualityEvaluation: QualityEvaluation;
  continuityReport: ContinuityReport;
  revisionCount: number;
  maxRevisions?: number;
}): boolean {
  const maxRevisions = params.maxRevisions ?? 2;
  if (params.revisionCount >= maxRevisions) {
    return false;
  }
  if (!params.storyPreservationReport.passed || params.storyPreservationReport.blockerCount > 0) {
    return true;
  }
  if (!params.formatValidationReport.passed) {
    return true;
  }
  if (params.continuityReport.blockerCount > 0) {
    return true;
  }
  if (!params.qualityEvaluation.passed) {
    return true;
  }
  return false;
}

export class EpisodeFormatConversionWorkflowExecutor implements GenerationWorkflowExecutor {
  private readonly graph;
  private readonly conversionService: EpisodeConversionService;

  constructor(private readonly deps: EpisodeConversionWorkflowDependencies) {
    this.conversionService =
      deps.conversionService ?? new EpisodeConversionService(deps.repos, deps.uow);
    this.graph = this.buildCompiledGraph();
  }

  private stageDeps(): EpisodeStageDeps {
    return {
      chatModel: this.deps.chatModel,
      repos: this.deps.repos,
      uow: this.deps.uow,
      logger: this.deps.logger,
    };
  }

  private async markNode(runId: string, node: string): Promise<void> {
    await this.deps.repos.generationRuns.update(runId, { currentNode: node });
  }

  private async markVersionGenerationStatus(
    versionId: string,
    generationStatus: "queued" | "generating" | "validating" | "evaluating" | "completed" | "failed",
  ): Promise<void> {
    if (this.deps.repos.episodes.updateVersion) {
      await this.deps.repos.episodes.updateVersion(versionId, { generationStatus });
    }
  }

  private buildCompiledGraph() {
    const workflow = new StateGraph(EpisodeConversionGraphAnnotation)
      .addNode("validateConversionRequest", async (state) => {
        await this.markNode(state.runId, "validateConversionRequest");
        await this.markVersionGenerationStatus(state.targetVersionId, "generating");

        const universe = await this.deps.repos.universes.findById(state.universeId);
        if (!universe || universe.ownerId !== state.userId) {
          throw new ValidationError("Universe ownership verification failed for conversion.");
        }
        if (universe.status !== "approved") {
          throw new ConflictError("Universe must be approved before converting an episode.");
        }

        const episode = await this.deps.repos.episodes.findById(state.episodeId);
        if (!episode || episode.universeId !== state.universeId) {
          throw new NotFoundError("Episode not found in target universe.");
        }
        if (!isEpisodeEligibleForConversion(episode)) {
          throw new ConflictError(
            `Only approved or published episodes can be converted (status: '${episode.status}').`,
          );
        }

        const sourceVersion = await this.deps.repos.episodes.findVersionById(state.sourceVersionId);
        if (!sourceVersion || sourceVersion.episodeId !== episode.id) {
          throw new NotFoundError(
            `Source episode version '${state.sourceVersionId}' was deleted or does not belong to episode '${episode.id}'.`,
          );
        }
        if ((sourceVersion.generationStatus ?? "completed") !== "completed") {
          throw new ConflictError("Source episode version is not in a completed state.");
        }
        if (!isVersionApproved(episode, sourceVersion)) {
          throw new ConflictError(
            `Source version v${sourceVersion.version} is not approved and cannot be converted.`,
          );
        }

        const actualSourceFormat = resolveVersionOutputFormat(episode, sourceVersion);
        if (actualSourceFormat !== state.sourceFormat) {
          throw new ConflictError(
            `Source version format '${actualSourceFormat}' no longer matches requested sourceFormat '${state.sourceFormat}'.`,
          );
        }
        if (state.targetFormat === actualSourceFormat) {
          throw new ValidationError(
            `Target format '${state.targetFormat}' cannot be the same as source format '${actualSourceFormat}'.`,
          );
        }
        if (state.expectedSourceHash) {
          const currentHash = computeSourceVersionHash(sourceVersion);
          if (currentHash !== state.expectedSourceHash) {
            throw new ConflictError(
              "Immutable source version content changed after conversion was queued; aborting without fallback.",
            );
          }
        }

        const targetVersion = await this.deps.repos.episodes.findVersionById(state.targetVersionId);
        if (!targetVersion || targetVersion.episodeId !== episode.id) {
          throw new NotFoundError("Target conversion version record disappeared.");
        }

        const effectiveNarrativeConfig =
          state.narrativeConfig ?? sourceVersion.structuredContent.narrativeConfig ?? null;

        const syntheticRequest: EpisodeGenerationRequest = {
          universeId: episode.universeId,
          ...(episode.storyArcId ? { storyArcId: episode.storyArcId } : {}),
          ...(episode.roadmapItemId ? { roadmapItemId: episode.roadmapItemId } : {}),
          episodeType: episode.type,
          durationMinutes: episode.durationMinutes,
          narrationWordsPerMinute: episode.narrationWordsPerMinute,
          format: state.targetFormat,
          outputFormat: state.targetFormat,
          ...(effectiveNarrativeConfig ? { narrativeConfig: effectiveNarrativeConfig } : {}),
          prompt: `Convert approved v${sourceVersion.version} (${actualSourceFormat}) of "${episode.title}" into ${state.targetFormat} while preserving all story events and canon.`,
          focusCharacterIds: [],
          contentConstraints: [],
        };

        const targets = calculateWordCountTargets(
          episode.durationMinutes,
          episode.narrationWordsPerMinute,
          getFormatToleranceRatio(state.targetFormat),
        );

        return {
          episode,
          sourceVersion,
          narrativeConfig: effectiveNarrativeConfig,
          syntheticRequest,
          targets,
          targetVersionNumber: targetVersion.version,
        };
      })

      .addNode("loadConversionContext", async (state) => {
        await this.markNode(state.runId, "loadConversionContext");
        if (!state.episode || !state.sourceVersion || !state.syntheticRequest) {
          throw new ValidationError("Missing source state before loadConversionContext.");
        }

        const canonicalContext = await loadEpisodeCanonicalContextStep({
          deps: this.stageDeps(),
          universeId: state.universeId,
          episodeId: state.episodeId,
          request: state.syntheticRequest,
        });

        const sourceRepresentation = buildSourceEpisodeRepresentation({
          episode: state.episode,
          sourceVersion: state.sourceVersion,
        });

        return { canonicalContext, sourceRepresentation };
      })

      .addNode("extractSourceStoryCanon", async (state) => {
        await this.markNode(state.runId, "extractSourceStoryCanon");
        if (
          !state.canonicalContext ||
          !state.sourceRepresentation ||
          !state.sourceVersion ||
          !state.episode
        ) {
          throw new ValidationError("Missing context before extractSourceStoryCanon.");
        }

        const tmpl = getPromptTemplate("episode.source-story-extractor.v1");
        const res = await this.deps.chatModel.generateStructured({
          promptId: tmpl.id,
          promptVersion: `${tmpl.version}:${state.sourceFormat}->${state.targetFormat}`,
          systemPrompt: tmpl.systemPrompt,
          userPrompt: tmpl.buildUserPrompt({
            sourceVersionId: state.sourceVersionId,
            sourceFormat: state.sourceFormat,
            targetFormat: state.targetFormat,
            episodeMetadata: {
              id: state.episode.id,
              title: state.sourceRepresentation.episodeTitle,
              synopsis: state.sourceRepresentation.synopsis,
              type: state.episode.type,
              durationMinutes: state.episode.durationMinutes,
              storyArcId: state.episode.storyArcId,
            },
            sourceEpisodeContent: {
              renderedContent: state.sourceRepresentation.renderedContent,
              structuredContent: state.sourceRepresentation.structuredContent,
              canonAnchors: state.sourceRepresentation.canonAnchors,
            },
            characters: state.canonicalContext.characters.map((c) => ({
              id: c.id,
              name: c.name,
              role: c.role,
              motivations: c.profile.motivations,
              currentState: c.currentState,
            })),
            locations: state.canonicalContext.locations.map((l) => ({
              id: l.id,
              name: l.name,
              region: l.region,
            })),
            worldRules: state.canonicalContext.worldRules.map((r) => ({
              id: r.id,
              title: r.title,
              constraintType: r.constraintType,
              description: r.description,
            })),
            storyArc: state.canonicalContext.storyArc
              ? {
                  name: state.canonicalContext.storyArc.name,
                  synopsis: state.canonicalContext.storyArc.synopsis,
                  roadmapItem: state.canonicalContext.currentRoadmapItem,
                }
              : null,
          }),
          schema: sourceStoryBlueprintSchema,
          schemaName: "SourceStoryBlueprint",
          temperature: 0.15,
          maxTokens: 8192,
          timeoutMs: 120_000,
        });

        const blueprint: SourceStoryBlueprint = {
          ...res.data,
          sourceVersionId: state.sourceVersionId,
          sourceFormat: state.sourceFormat,
        };
        const synthesizedPlan = synthesizeEpisodePlanFromBlueprint(state.episode, blueprint);

        return {
          sourceBlueprint: blueprint,
          synthesizedPlan,
          tokenUsage: res.metadata.usage,
        };
      })

      .addNode("convertToTargetFormat", async (state) => {
        await this.markNode(state.runId, "convertToTargetFormat");
        await this.markVersionGenerationStatus(state.targetVersionId, "generating");

        if (
          !state.canonicalContext ||
          !state.sourceRepresentation ||
          !state.sourceBlueprint ||
          !state.targets ||
          !state.syntheticRequest ||
          !state.episode
        ) {
          throw new ValidationError("Missing context before convertToTargetFormat.");
        }

        const sourceFormatDef = getEpisodeFormatDefinition(state.sourceFormat);
        const targetFormatDef = getEpisodeFormatDefinition(state.targetFormat);
        const narrativeInstructions = buildNarrativeConfigInstructions(
          state.narrativeConfig ?? undefined,
        );
        const tmpl = getPromptTemplate("episode.format-converter.v1");

        const effectiveSystemPrompt = `${tmpl.systemPrompt}\n\nTarget Format System Guidance (${targetFormatDef.displayName}): ${targetFormatDef.systemPrompt}\n\nNarrative Configuration: ${narrativeInstructions}`;
        const writerMaxTokens = Math.min(32_768, Math.max(16_384, state.targets.maximumWords * 12));
        const writerTimeoutMs = Math.min(300_000, Math.max(180_000, state.targets.maximumWords * 100));

        const previousPayload =
          state.convertedStructured?.formatPayload?.outputFormat === state.targetFormat
            ? state.convertedStructured.formatPayload
            : state.convertedStructured;

        const res = await this.deps.chatModel.generateStructured({
          promptId: tmpl.id,
          promptVersion: `${tmpl.version}:${state.sourceFormat}->${state.targetFormat}`,
          systemPrompt: effectiveSystemPrompt,
          userPrompt: tmpl.buildUserPrompt({
            sourceFormat: state.sourceFormat,
            sourceFormatDisplayName: sourceFormatDef.displayName,
            targetFormat: state.targetFormat,
            outputFormat: state.targetFormat,
            targetFormatDisplayName: targetFormatDef.displayName,
            targetSchemaName: targetFormatDef.schemaName,
            targetGenerationInstructions: targetFormatDef.generationInstructions,
            targetValidationRules: targetFormatDef.validationRules,
            narrativeInstructions,
            ...(state.narrativeConfig ? { narrativeConfig: state.narrativeConfig } : {}),
            ...(state.instructions ? { userConversionInstructions: state.instructions } : {}),
            wordCountTargets: state.targets,
            episodeMetadata: {
              id: state.episode.id,
              title: state.sourceRepresentation.episodeTitle,
              synopsis: state.sourceRepresentation.synopsis,
              type: state.episode.type,
              durationMinutes: state.episode.durationMinutes,
              narrationWordsPerMinute: state.episode.narrationWordsPerMinute,
            },
            universeContext: {
              name: state.canonicalContext.universe.name,
              genre: state.canonicalContext.universe.genre,
              tone: state.canonicalContext.universe.tone,
              contentBoundaries: state.canonicalContext.universe.contentBoundaries,
              powerOrTechSystems: state.canonicalContext.universe.powerOrTechSystems,
            },
            storyArcContext: state.canonicalContext.storyArc
              ? {
                  name: state.canonicalContext.storyArc.name,
                  synopsis: state.canonicalContext.storyArc.synopsis,
                  roadmapItem: state.canonicalContext.currentRoadmapItem,
                }
              : null,
            characters: state.canonicalContext.characters.map((c) => ({
              id: c.id,
              name: c.name,
              role: c.role,
              motivations: c.profile.motivations,
              voiceProfile: c.voiceProfile,
              currentState: c.currentState,
            })),
            locations: state.canonicalContext.locations.map((l) => ({
              id: l.id,
              name: l.name,
              region: l.region,
              attributes: l.attributes,
            })),
            continuityConstraints: {
              worldRules: state.canonicalContext.worldRules.map((r) => ({
                id: r.id,
                title: r.title,
                constraintType: r.constraintType,
                severity: r.severity,
                description: r.description,
              })),
              relationships: state.canonicalContext.relationships.map((rel) => ({
                sourceCharacterId: rel.sourceCharacterId,
                targetCharacterId: rel.targetCharacterId,
                relationshipType: rel.relationshipType,
                currentState: rel.currentState,
              })),
              characterKnowledge: state.canonicalContext.characterKnowledge.map((ck) => ({
                characterId: ck.characterId,
                factSummary: ck.factSummary,
                knowledgeState: ck.knowledgeState,
              })),
              blueprintConstraints: state.sourceBlueprint.continuityConstraints,
            },
            sourceStoryBlueprint: state.sourceBlueprint,
            sourceEpisodeContent: {
              renderedContent: state.sourceRepresentation.renderedContent,
              structuredContent: state.sourceRepresentation.structuredContent,
            },
            ...(state.revisionInstructions.length > 0
              ? {
                  revisionInstructions: state.revisionInstructions,
                  targetRevisionGuidance: targetFormatDef.revisionInstructions,
                }
              : {}),
            ...(previousPayload ? { previousConvertedDraft: previousPayload } : {}),
          }),
          schema: targetFormatDef.outputSchema,
          schemaName: targetFormatDef.schemaName,
          temperature: 0.45,
          maxTokens: writerMaxTokens,
          timeoutMs: writerTimeoutMs,
        });

        const normalized = normalizeFormatOutputToStructuredEpisode({
          rawOutput: res.data,
          outputFormat: state.targetFormat,
          ...(state.narrativeConfig ? { narrativeConfig: state.narrativeConfig } : {}),
        });

        const convertedStructured: StructuredEpisode = {
          ...normalized,
          format: state.targetFormat,
          outputFormat: state.targetFormat,
          ...(state.narrativeConfig ? { narrativeConfig: state.narrativeConfig } : {}),
        };

        const { renderedEpisode, wordCountAssessment } = renderEpisodeStep({
          structuredEpisode: convertedStructured,
          request: state.syntheticRequest,
          context: state.canonicalContext,
        });

        return {
          convertedStructured,
          renderedEpisode,
          wordCountAssessment,
          tokenUsage: res.metadata.usage,
        };
      })

      .addNode("validateStoryPreservation", async (state) => {
        await this.markNode(state.runId, "validateStoryPreservation");
        await this.markVersionGenerationStatus(state.targetVersionId, "validating");

        if (
          !state.canonicalContext ||
          !state.sourceVersion ||
          !state.sourceRepresentation ||
          !state.sourceBlueprint ||
          !state.convertedStructured ||
          !state.renderedEpisode
        ) {
          throw new ValidationError("Missing artifacts before validateStoryPreservation.");
        }

        const deterministicFindings = runDeterministicStoryPreservationChecks({
          blueprint: state.sourceBlueprint,
          sourceVersion: state.sourceVersion,
          convertedStructured: state.convertedStructured,
          convertedRenderedText: state.renderedEpisode.text,
          targetFormat: state.targetFormat,
          characters: state.canonicalContext.characters,
          locations: state.canonicalContext.locations,
        });

        const tmpl = getPromptTemplate("episode.story-preservation-validator.v1");
        const res = await this.deps.chatModel.generateStructured({
          promptId: tmpl.id,
          promptVersion: `${tmpl.version}:${state.sourceFormat}->${state.targetFormat}`,
          systemPrompt: tmpl.systemPrompt,
          userPrompt: tmpl.buildUserPrompt({
            sourceVersionId: state.sourceVersionId,
            sourceFormat: state.sourceFormat,
            targetFormat: state.targetFormat,
            sourceStoryBlueprint: state.sourceBlueprint,
            sourceRenderedContent: state.sourceRepresentation.renderedContent,
            convertedStructuredEpisode: state.convertedStructured,
            convertedRenderedContent: state.renderedEpisode.text,
            characters: state.canonicalContext.characters.map((c) => ({
              id: c.id,
              name: c.name,
              motivations: c.profile.motivations,
            })),
          }),
          schema: storyPreservationReportSchema,
          schemaName: "StoryPreservationReport",
          temperature: 0.1,
          maxTokens: 8192,
          timeoutMs: 120_000,
        });

        const mergedReport = mergeStoryPreservationReports({
          sourceVersionId: state.sourceVersionId,
          sourceFormat: state.sourceFormat,
          targetFormat: state.targetFormat,
          deterministicFindings,
          llmReport: {
            ...res.data,
            sourceVersionId: state.sourceVersionId,
            sourceFormat: state.sourceFormat,
            targetFormat: state.targetFormat,
          },
        });

        return {
          storyPreservationReport: mergedReport,
          tokenUsage: res.metadata.usage,
        };
      })

      .addNode("validateTargetFormat", async (state) => {
        await this.markNode(state.runId, "validateTargetFormat");
        if (!state.convertedStructured || !state.syntheticRequest) {
          throw new ValidationError("Missing converted episode before validateTargetFormat.");
        }
        const formatValidationReport = validateEpisodeFormatStep({
          structuredEpisode: state.convertedStructured,
          request: state.syntheticRequest,
        });
        return { formatValidationReport };
      })

      .addNode("evaluateConvertedVersion", async (state) => {
        await this.markNode(state.runId, "evaluateConvertedVersion");
        await this.markVersionGenerationStatus(state.targetVersionId, "evaluating");

        if (
          !state.canonicalContext ||
          !state.syntheticRequest ||
          !state.synthesizedPlan ||
          !state.convertedStructured ||
          !state.renderedEpisode ||
          !state.wordCountAssessment
        ) {
          throw new ValidationError("Missing artifacts before evaluateConvertedVersion.");
        }

        const evalRes = await evaluateStoryStep({
          deps: this.stageDeps(),
          context: state.canonicalContext,
          request: state.syntheticRequest,
          plan: state.synthesizedPlan,
          structuredEpisode: state.convertedStructured,
          renderedEpisode: state.renderedEpisode,
          ...(state.formatValidationReport
            ? { formatValidationReport: state.formatValidationReport }
            : {}),
        });

        const retrievedMemories: RetrievedMemoryItem[] = [];
        const continuityRes = await checkContinuityStep({
          deps: this.stageDeps(),
          context: state.canonicalContext,
          request: state.syntheticRequest,
          memories: retrievedMemories,
          structuredEpisode: state.convertedStructured,
          renderedEpisode: state.renderedEpisode,
          wordCountAssessment: evalRes.wordCountAssessment,
        });

        return {
          qualityEvaluation: evalRes.evaluation,
          wordCountAssessment: evalRes.wordCountAssessment,
          formatValidationReport: evalRes.formatValidationReport,
          continuityReport: continuityRes.continuityReport,
          tokenUsage: addTokenUsage(evalRes.usage, continuityRes.usage),
        };
      })

      .addNode("prepareConversionRevision", async (state) => {
        await this.markNode(state.runId, "prepareConversionRevision");
        await this.markVersionGenerationStatus(state.targetVersionId, "generating");

        const baseInstructions =
          state.qualityEvaluation && state.continuityReport && state.wordCountAssessment
            ? buildRevisionInstructions({
                evaluation: state.qualityEvaluation,
                continuityReport: state.continuityReport,
                wordCountAssessment: state.wordCountAssessment,
                ...(state.formatValidationReport
                  ? { formatValidationReport: state.formatValidationReport }
                  : {}),
                outputFormat: state.targetFormat,
              })
            : [];

        const preservationInstructions: string[] = [];
        if (state.storyPreservationReport) {
          for (const f of state.storyPreservationReport.findings) {
            if (f.severity === "blocker" || f.severity === "warning") {
              preservationInstructions.push(
                `[Story Preservation ${f.category}] ${f.message}${f.recommendedFix ? ` Fix: ${f.recommendedFix}` : ""}`,
              );
            }
          }
        }

        const combined = [...new Set([...preservationInstructions, ...baseInstructions])].slice(
          0,
          15,
        );

        return {
          revisionCount: state.revisionCount + 1,
          revisionInstructions:
            combined.length > 0
              ? combined
              : [
                  "Strictly preserve every source story event, character motivation, and ending while conforming to target format rules.",
                ],
        };
      })

      .addNode("persistConvertedVersion", async (state) => {
        await this.markNode(state.runId, "persistConvertedVersion");
        const convertedStructured = state.convertedStructured;
        const renderedEpisode = state.renderedEpisode;
        const qualityEvaluation = state.qualityEvaluation;
        const continuityReport = state.continuityReport;
        const storyPreservationReport = state.storyPreservationReport;
        const sourceVersion = state.sourceVersion;
        if (
          !convertedStructured ||
          !renderedEpisode ||
          !qualityEvaluation ||
          !continuityReport ||
          !storyPreservationReport ||
          !sourceVersion
        ) {
          throw new ValidationError("Missing artifacts before persistConvertedVersion.");
        }

        const saved = await this.deps.uow.runInTransaction(async (tx) => {
          const episode = await tx.episodes.findById(state.episodeId);
          if (!episode) {
            throw new NotFoundError("Parent episode disappeared during format conversion.");
          }

          // Re-verify immutable source version did not disappear or become unapproved mid-flight
          const freshSource = await tx.episodes.findVersionById(state.sourceVersionId);
          if (!freshSource || freshSource.episodeId !== episode.id) {
            throw new NotFoundError(
              `Immutable source version '${state.sourceVersionId}' disappeared during conversion; aborting without fallback.`,
            );
          }
          if (!isVersionApproved(episode, freshSource)) {
            throw new ConflictError(
              `Source version v${freshSource.version} is no longer approved; aborting conversion.`,
            );
          }
          if (
            state.expectedSourceHash &&
            computeSourceVersionHash(freshSource) !== state.expectedSourceHash
          ) {
            throw new ConflictError(
              "Immutable source version changed during conversion; aborting without fallback.",
            );
          }

          const metadata: Record<string, unknown> = {
            sourceVersionId: state.sourceVersionId,
            sourceVersionNumber: freshSource.version,
            sourceFormat: state.sourceFormat,
            targetFormat: state.targetFormat,
            ...(state.expectedSourceHash ? { sourceContentHash: state.expectedSourceHash } : {}),
            ...(state.narrativeConfig ? { narrativeConfig: state.narrativeConfig } : {}),
            ...(state.instructions ? { instructions: state.instructions } : {}),
            revisionCount: state.revisionCount,
            provider: this.deps.chatModel.providerName,
            model: this.deps.chatModel.modelName,
            preservationScore: storyPreservationReport.preservationScore,
            preservationPassed: storyPreservationReport.passed,
            tokenUsage: toTokenUsageRecord(state.tokenUsage),
          };

          const updatedVersion = tx.episodes.updateVersion
            ? await tx.episodes.updateVersion(state.targetVersionId, {
                outputFormat: state.targetFormat,
                sourceVersionId: state.sourceVersionId,
                sourceFormat: state.sourceFormat,
                structuredContent: convertedStructured,
                renderedContent: renderedEpisode.text,
                wordCount: renderedEpisode.totalWordCount,
                narrationWordCount: renderedEpisode.narrationWordCount,
                generationStatus: "completed",
                reviewStatus: "pending_review",
                qualityEvaluation,
                continuityReport,
                storyPreservationReport,
                isPublished: false,
                changeSummary: `Converted from v${freshSource.version} (${state.sourceFormat}) to ${state.targetFormat}`,
                generationMetadata: metadata,
              })
            : sourceVersion;

          await tx.generationRuns.update(state.runId, {
            status: "awaiting_review",
            currentNode: "awaitConversionReview",
            checkpointRef: state.runId,
            usage: toTokenUsageRecord(state.tokenUsage),
            modelMetadata: {
              provider: this.deps.chatModel.providerName,
              model: this.deps.chatModel.modelName,
              sourceVersionId: state.sourceVersionId,
              sourceFormat: state.sourceFormat,
              targetFormat: state.targetFormat,
              targetVersionId: state.targetVersionId,
            },
          });

          await tx.auditLogs.create({
            userId: state.userId,
            universeId: state.universeId,
            action: "EPISODE_VERSION_CONVERTED",
            entityType: "episode_version",
            entityId: state.targetVersionId,
            before: null,
            after: {
              episodeId: episode.id,
              version: updatedVersion.version,
              sourceVersionId: state.sourceVersionId,
              sourceFormat: state.sourceFormat,
              targetFormat: state.targetFormat,
              preservationPassed: storyPreservationReport.passed,
              formatValidationPassed: state.formatValidationReport?.passed ?? true,
            },
            metadata: {
              generationRunId: state.runId,
            },
          });

          return { version: updatedVersion };
        });

        return { targetVersionNumber: saved.version.version };
      })

      .addNode("awaitConversionReview", (state) => {
        const rawDecision: unknown = interrupt({
          type: "episode_conversion_review",
          episodeId: state.episodeId,
          sourceVersionId: state.sourceVersionId,
          targetVersionId: state.targetVersionId,
          sourceFormat: state.sourceFormat,
          targetFormat: state.targetFormat,
          targetVersionNumber: state.targetVersionNumber,
          preservationPassed: state.storyPreservationReport?.passed ?? true,
          formatValidationPassed: state.formatValidationReport?.passed ?? true,
        });
        const decision = conversionReviewResumeSchema.parse(rawDecision);
        return { reviewDecision: decision };
      })

      .addNode("approveConvertedVersion", async (state) => {
        await this.markNode(state.runId, "approveConvertedVersion");
        const decision = state.reviewDecision;
        if (!decision || decision.decision !== "approve") {
          throw new ValidationError("Missing approval decision for converted version.");
        }
        await this.conversionService.reviewConvertedVersion({
          userId: decision.userId,
          episodeId: state.episodeId,
          versionId: state.targetVersionId,
          input: {
            decision: "approve",
            intentionalWarningNotes: decision.intentionalWarningNotes,
            ...(decision.comment ? { comment: decision.comment } : {}),
          },
        });
        return { outcome: "approved" as const };
      })

      .addNode("rejectConvertedVersion", async (state) => {
        await this.markNode(state.runId, "rejectConvertedVersion");
        const decision = state.reviewDecision;
        if (!decision || decision.decision !== "reject") {
          throw new ValidationError("Missing rejection decision for converted version.");
        }
        await this.conversionService.reviewConvertedVersion({
          userId: decision.userId,
          episodeId: state.episodeId,
          versionId: state.targetVersionId,
          input: {
            decision: "reject",
            intentionalWarningNotes: {},
            ...(decision.comment ? { comment: decision.comment } : {}),
          },
        });
        return { outcome: "rejected" as const };
      })

      .addEdge(START, "validateConversionRequest")
      .addEdge("validateConversionRequest", "loadConversionContext")
      .addEdge("loadConversionContext", "extractSourceStoryCanon")
      .addEdge("extractSourceStoryCanon", "convertToTargetFormat")
      .addEdge("convertToTargetFormat", "validateStoryPreservation")
      .addEdge("validateStoryPreservation", "validateTargetFormat")
      .addEdge("validateTargetFormat", "evaluateConvertedVersion")
      .addConditionalEdges("evaluateConvertedVersion", (state) => {
        if (
          !state.storyPreservationReport ||
          !state.formatValidationReport ||
          !state.qualityEvaluation ||
          !state.continuityReport
        ) {
          return "persistConvertedVersion";
        }
        return shouldReviseConversion({
          storyPreservationReport: state.storyPreservationReport,
          formatValidationReport: state.formatValidationReport,
          qualityEvaluation: state.qualityEvaluation,
          continuityReport: state.continuityReport,
          revisionCount: state.revisionCount,
          maxRevisions: 2,
        })
          ? "prepareConversionRevision"
          : "persistConvertedVersion";
      })
      .addEdge("prepareConversionRevision", "convertToTargetFormat")
      .addEdge("persistConvertedVersion", "awaitConversionReview")
      .addConditionalEdges("awaitConversionReview", (state) => {
        return state.reviewDecision?.decision === "approve"
          ? "approveConvertedVersion"
          : "rejectConvertedVersion";
      })
      .addEdge("approveConvertedVersion", END)
      .addEdge("rejectConvertedVersion", END);

    return workflow.compile({ checkpointer: this.deps.checkpointer });
  }

  private resolveConversionJobParams(params: {
    run: GenerationRunEntity;
    jobEpisodeId?: string;
    jobSourceVersionId?: string;
    jobTargetVersionId?: string;
    jobSourceFormat?: OutputFormat;
    jobTargetFormat?: OutputFormat;
    jobOutputFormat?: OutputFormat;
    jobNarrativeConfig?: NarrativeConfig;
  }) {
    const inp = params.run.input;
    const episodeId = params.run.episodeId ?? params.jobEpisodeId;
    if (!episodeId) {
      throw new ValidationError("Format conversion workflow requires episodeId.");
    }
    if (params.jobEpisodeId && params.jobEpisodeId !== episodeId) {
      throw new ValidationError("BullMQ job episodeId does not match generation run episodeId.");
    }

    const runSourceVersionId =
      typeof inp["sourceVersionId"] === "string" ? inp["sourceVersionId"] : undefined;
    const sourceVersionId = runSourceVersionId ?? params.jobSourceVersionId;
    if (!sourceVersionId) {
      throw new ValidationError("Format conversion workflow requires sourceVersionId.");
    }
    if (params.jobSourceVersionId && runSourceVersionId && params.jobSourceVersionId !== runSourceVersionId) {
      throw new ValidationError("BullMQ job sourceVersionId does not match run sourceVersionId.");
    }

    const runTargetVersionId =
      typeof inp["targetVersionId"] === "string" ? inp["targetVersionId"] : undefined;
    const targetVersionId = runTargetVersionId ?? params.jobTargetVersionId;
    if (!targetVersionId) {
      throw new ValidationError("Format conversion workflow requires targetVersionId.");
    }
    if (params.jobTargetVersionId && runTargetVersionId && params.jobTargetVersionId !== runTargetVersionId) {
      throw new ValidationError("BullMQ job targetVersionId does not match run targetVersionId.");
    }

    const rawSourceFmt = inp["sourceFormat"] ?? params.jobSourceFormat;
    const parsedSourceFmt = outputFormatSchema.safeParse(rawSourceFmt);
    if (!parsedSourceFmt.success) {
      const label =
        typeof rawSourceFmt === "string" ? rawSourceFmt : JSON.stringify(rawSourceFmt ?? null);
      throw new ValidationError(`Invalid sourceFormat '${label}' in conversion run.`);
    }
    if (params.jobSourceFormat && params.jobSourceFormat !== parsedSourceFmt.data) {
      throw new ValidationError("BullMQ job sourceFormat does not match run sourceFormat.");
    }

    const rawTargetFmt = inp["targetFormat"] ?? inp["outputFormat"] ?? params.jobTargetFormat ?? params.jobOutputFormat;
    const parsedTargetFmt = canonicalOutputFormatSchema.safeParse(rawTargetFmt);
    if (!parsedTargetFmt.success) {
      const label =
        typeof rawTargetFmt === "string" ? rawTargetFmt : JSON.stringify(rawTargetFmt ?? null);
      throw new ValidationError(`Invalid targetFormat '${label}' in conversion run.`);
    }
    const jobTargetCandidate = params.jobTargetFormat ?? params.jobOutputFormat;
    if (jobTargetCandidate && jobTargetCandidate !== parsedTargetFmt.data) {
      throw new ValidationError("BullMQ job targetFormat does not match run targetFormat.");
    }

    const rawNarrative = params.jobNarrativeConfig ?? inp["narrativeConfig"];
    const parsedNarrative =
      rawNarrative !== undefined && rawNarrative !== null
        ? narrativeConfigSchema.safeParse(rawNarrative)
        : null;
    if (parsedNarrative && !parsedNarrative.success) {
      throw new ValidationError("Invalid narrativeConfig in format conversion run.");
    }

    return {
      episodeId,
      sourceVersionId,
      targetVersionId,
      sourceFormat: parsedSourceFmt.data,
      targetFormat: parsedTargetFmt.data,
      expectedSourceHash:
        typeof inp["sourceContentHash"] === "string" ? inp["sourceContentHash"] : null,
      narrativeConfig: parsedNarrative?.success ? parsedNarrative.data : null,
      instructions:
        typeof inp["instructions"] === "string" && inp["instructions"].trim().length > 0
          ? inp["instructions"].trim()
          : null,
    };
  }

  async execute(params: {
    run: GenerationRunEntity;
    action: "start" | "resume";
    resumeData?: Record<string, unknown>;
    jobType?: "episode_generation" | "episode_format_conversion";
    jobEpisodeId?: string;
    jobSourceVersionId?: string;
    jobTargetVersionId?: string;
    jobSourceFormat?: OutputFormat;
    jobTargetFormat?: OutputFormat;
    jobOutputFormat?: OutputFormat;
    jobNarrativeConfig?: NarrativeConfig;
    logger: AppLogger;
  }): Promise<{
    status: "awaiting_review" | "approved" | "rejected";
    checkpointRef?: string;
    result?: Record<string, unknown>;
    promptVersion?: string;
    modelMetadata?: Record<string, unknown>;
    usage?: Record<string, unknown>;
  }> {
    const resolved = this.resolveConversionJobParams(params);

    return traceWorkflowExecution(
      {
        workflowType: "episode_format_conversion",
        graphName: "EpisodeFormatConversionGraph",
        run: params.run,
        action: params.action,
        ...(params.resumeData ? { resumeData: params.resumeData } : {}),
        provider: this.deps.chatModel.providerName,
        model: this.deps.chatModel.modelName,
        ...(this.deps.langsmith ? { langsmith: this.deps.langsmith } : {}),
      },
      async (config) => {
        let graphOutput: typeof EpisodeConversionGraphAnnotation.State;

        if (params.action === "resume") {
          if (!params.resumeData) {
            throw new ValidationError("Resume payload is required for conversion review.");
          }
          const parsedResume = conversionReviewResumeSchema.parse(params.resumeData);
          graphOutput = await this.graph.invoke(new Command({ resume: parsedResume }), {
            ...config,
            recursionLimit: 60,
          });
        } else {
          graphOutput = await this.graph.invoke(
            {
              runId: params.run.id,
              userId: params.run.userId,
              universeId: params.run.universeId,
              episodeId: resolved.episodeId,
              sourceVersionId: resolved.sourceVersionId,
              targetVersionId: resolved.targetVersionId,
              sourceFormat: resolved.sourceFormat,
              targetFormat: resolved.targetFormat,
              expectedSourceHash: resolved.expectedSourceHash,
              narrativeConfig: resolved.narrativeConfig,
              instructions: resolved.instructions,
            },
            {
              ...config,
              recursionLimit: 60,
            },
          );
        }

        const commonMeta = {
          checkpointRef: params.run.threadId,
          promptVersion: "episode-conversion.v1",
          modelMetadata: {
            provider: this.deps.chatModel.providerName,
            model: this.deps.chatModel.modelName,
            sourceVersionId: resolved.sourceVersionId,
            sourceFormat: resolved.sourceFormat,
            targetFormat: resolved.targetFormat,
            targetVersionId: resolved.targetVersionId,
          },
          usage: toTokenUsageRecord(graphOutput.tokenUsage),
        };

        if (graphOutput.outcome === "approved") {
          return {
            status: "approved",
            ...commonMeta,
            result: {
              episodeId: resolved.episodeId,
              sourceVersionId: resolved.sourceVersionId,
              targetVersionId: resolved.targetVersionId,
              sourceFormat: resolved.sourceFormat,
              targetFormat: resolved.targetFormat,
              targetVersionNumber: graphOutput.targetVersionNumber,
              outcome: "approved",
            },
          };
        }

        if (graphOutput.outcome === "rejected") {
          return {
            status: "rejected",
            ...commonMeta,
            result: {
              episodeId: resolved.episodeId,
              sourceVersionId: resolved.sourceVersionId,
              targetVersionId: resolved.targetVersionId,
              sourceFormat: resolved.sourceFormat,
              targetFormat: resolved.targetFormat,
              targetVersionNumber: graphOutput.targetVersionNumber,
              outcome: "rejected",
            },
          };
        }

        return {
          status: "awaiting_review",
          ...commonMeta,
          result: {
            episodeId: resolved.episodeId,
            sourceVersionId: resolved.sourceVersionId,
            targetVersionId: resolved.targetVersionId,
            sourceFormat: resolved.sourceFormat,
            targetFormat: resolved.targetFormat,
            targetVersionNumber: graphOutput.targetVersionNumber,
            preservationPassed: graphOutput.storyPreservationReport?.passed ?? true,
            preservationScore: graphOutput.storyPreservationReport?.preservationScore ?? null,
            preservationBlockerCount: graphOutput.storyPreservationReport?.blockerCount ?? 0,
            formatValidationPassed: graphOutput.formatValidationReport?.passed ?? true,
          },
        };
      },
    );
  }
}

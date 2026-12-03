import { randomUUID } from "node:crypto";
import { Annotation, Command, END, interrupt, START, StateGraph } from "@langchain/langgraph";
import type { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import {
  traceWorkflowExecution,
  type ChatModelProvider,
  type LangSmithTraceContext,
  type TokenUsage,
} from "@story-engine/ai";
import {
  endingTypeSchema,
  outputFormatSchema,
  type ContinuityReport,
  type EpisodeGenerationRequest,
  type EpisodePlan,
  type NarrativeStateAnalysis,
  type ProposedMemoryChange,
  type QualityEvaluation,
  type RenderedEpisode,
  type RetrievedMemoryItem,
  type SceneOutline,
  type StructuredEpisode,
  type WordCountAssessment,
} from "@story-engine/contracts";
import {
  ReviewApprovalService,
  type GenerationRunEntity,
  type RepositoryRegistry,
  type StoryMemoryService,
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
  shouldReviseEpisode,
} from "./episode-stages/evaluation.js";
import {
  extractMemoryChangesStep,
  validateMemoryProposalsStep,
} from "./episode-stages/memory-extraction.js";
import {
  analyzeNarrativeStateStep,
  architectScenesStep,
  createEpisodePlanStep,
  loadEpisodeCanonicalContextStep,
  retrieveEpisodeMemoryStep,
  validateEpisodeRequestStep,
} from "./episode-stages/planning.js";
import {
  addTokenUsage,
  ZERO_USAGE,
  type EpisodeCanonicalContext,
  type EpisodeStageDeps,
} from "./episode-stages/types.js";
import { renderEpisodeStep, writeEpisodeStep } from "./episode-stages/writing.js";

const episodeReviewResumeSchema = z.object({
  decision: z.enum(["approve", "reject", "regenerate"]),
  userId: z.string().uuid(),
  expectedVersion: z.number().int().positive(),
  approvedProposalIds: z.array(z.string().uuid()).default([]),
  rejectedProposalIds: z.array(z.string().uuid()).default([]),
  intentionalWarningNotes: z.record(z.string().max(1000)).default({}),
  comment: z.string().max(2000).optional(),
  regeneratePrompt: z.string().max(5000).optional(),
  regenerateFormat: outputFormatSchema.optional(),
});

type EpisodeReviewDecision = z.infer<typeof episodeReviewResumeSchema>;

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : fallback;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
}

function toTokenUsageRecord(usage: TokenUsage): Record<string, unknown> {
  return {
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    totalTokens: usage.totalTokens,
  };
}

const EpisodeGraphAnnotation = Annotation.Root({
  runId: Annotation<string>,
  userId: Annotation<string>,
  universeId: Annotation<string>,
  episodeId: Annotation<string>,
  rawRequest: Annotation<Record<string, unknown>>,
  request: Annotation<EpisodeGenerationRequest | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  targets: Annotation<WordCountTargets | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  canonicalContext: Annotation<EpisodeCanonicalContext | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  retrievedMemories: Annotation<RetrievedMemoryItem[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  narrativeAnalysis: Annotation<NarrativeStateAnalysis | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  episodePlan: Annotation<EpisodePlan | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  sceneOutline: Annotation<SceneOutline | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  structuredEpisode: Annotation<StructuredEpisode | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  renderedEpisode: Annotation<RenderedEpisode | null>({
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
  wordCountAssessment: Annotation<WordCountAssessment | null>({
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
  candidateProposals: Annotation<ProposedMemoryChange[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  draftVersion: Annotation<number | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  draftVersionId: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  persistedProposalIds: Annotation<string[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  reviewDecision: Annotation<EpisodeReviewDecision | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  publishedVersionId: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  appliedProposalIds: Annotation<string[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  rejectedProposalIds: Annotation<string[]>({
    reducer: (_, next) => next,
    default: () => [],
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

export interface EpisodeWorkflowDependencies {
  chatModel: ChatModelProvider;
  repos: RepositoryRegistry;
  uow: UnitOfWork;
  checkpointer: PostgresSaver;
  logger: AppLogger;
  memoryService?: StoryMemoryService;
  reviewApprovalService?: ReviewApprovalService;
  langsmith?: LangSmithTraceContext;
  onMemoryIndexRequested?: (params: {
    universeId: string;
    sourceType: "episode_version";
    sourceId: string;
    sourceVersion: number;
  }) => Promise<void>;
}

export class EpisodeWorkflowExecutor implements GenerationWorkflowExecutor {
  private readonly graph;
  private readonly reviewApprovalService: ReviewApprovalService;

  constructor(private readonly deps: EpisodeWorkflowDependencies) {
    this.reviewApprovalService =
      deps.reviewApprovalService ?? new ReviewApprovalService(deps.repos, deps.uow);
    this.graph = this.buildCompiledGraph();
  }

  private stageDeps(): EpisodeStageDeps {
    return {
      chatModel: this.deps.chatModel,
      repos: this.deps.repos,
      uow: this.deps.uow,
      logger: this.deps.logger,
      ...(this.deps.memoryService ? { memoryService: this.deps.memoryService } : {}),
    };
  }

  private async markNode(runId: string, node: string): Promise<void> {
    await this.deps.repos.generationRuns.update(runId, { currentNode: node });
  }

  private buildCompiledGraph() {
    const workflow = new StateGraph(EpisodeGraphAnnotation)
      .addNode("validateRequest", async (state) => {
        await this.markNode(state.runId, "validateRequest");
        const { request, targets } = await validateEpisodeRequestStep({
          deps: this.stageDeps(),
          userId: state.userId,
          universeId: state.universeId,
          episodeId: state.episodeId,
          rawRequest: state.rawRequest,
        });
        await this.deps.repos.episodes.update(state.episodeId, { status: "generating" });
        return { request, targets };
      })

      .addNode("loadCanonicalContext", async (state) => {
        await this.markNode(state.runId, "loadCanonicalContext");
        if (!state.request) {
          throw new ValidationError("Episode request missing prior to loadCanonicalContext.");
        }
        const canonicalContext = await loadEpisodeCanonicalContextStep({
          deps: this.stageDeps(),
          universeId: state.universeId,
          episodeId: state.episodeId,
          request: state.request,
        });
        return { canonicalContext };
      })

      .addNode("retrieveRelevantMemory", async (state) => {
        await this.markNode(state.runId, "retrieveRelevantMemory");
        if (!state.canonicalContext || !state.request) {
          throw new ValidationError("Context missing before retrieveRelevantMemory.");
        }
        const mem = await retrieveEpisodeMemoryStep({
          deps: this.stageDeps(),
          context: state.canonicalContext,
          request: state.request,
        });
        return { retrievedMemories: mem.memories };
      })

      .addNode("analyzeNarrativeState", async (state) => {
        await this.markNode(state.runId, "analyzeNarrativeState");
        if (!state.canonicalContext || !state.request) {
          throw new ValidationError("Context missing before analyzeNarrativeState.");
        }
        const { analysis, usage } = await analyzeNarrativeStateStep({
          deps: this.stageDeps(),
          context: state.canonicalContext,
          request: state.request,
          memories: state.retrievedMemories,
        });
        return { narrativeAnalysis: analysis, tokenUsage: usage };
      })

      .addNode("planEpisode", async (state) => {
        await this.markNode(state.runId, "planEpisode");
        if (
          !state.canonicalContext ||
          !state.request ||
          !state.targets ||
          !state.narrativeAnalysis
        ) {
          throw new ValidationError("Inputs missing before planEpisode.");
        }
        const { plan, usage } = await createEpisodePlanStep({
          deps: this.stageDeps(),
          context: state.canonicalContext,
          request: state.request,
          targets: state.targets,
          analysis: state.narrativeAnalysis,
        });
        return { episodePlan: plan, tokenUsage: usage };
      })

      .addNode("architectScenes", async (state) => {
        await this.markNode(state.runId, "architectScenes");
        if (!state.canonicalContext || !state.request || !state.targets || !state.episodePlan) {
          throw new ValidationError("Inputs missing before architectScenes.");
        }
        const { outline, usage } = await architectScenesStep({
          deps: this.stageDeps(),
          context: state.canonicalContext,
          request: state.request,
          targets: state.targets,
          plan: state.episodePlan,
        });
        return { sceneOutline: outline, tokenUsage: usage };
      })

      .addNode("writeEpisode", async (state) => {
        await this.markNode(state.runId, "writeEpisode");
        if (
          !state.canonicalContext ||
          !state.request ||
          !state.targets ||
          !state.narrativeAnalysis ||
          !state.episodePlan ||
          !state.sceneOutline
        ) {
          throw new ValidationError("Inputs missing before writeEpisode.");
        }
        const { structuredEpisode, usage } = await writeEpisodeStep({
          deps: this.stageDeps(),
          context: state.canonicalContext,
          request: state.request,
          targets: state.targets,
          analysis: state.narrativeAnalysis,
          plan: state.episodePlan,
          outline: state.sceneOutline,
          ...(state.revisionInstructions.length > 0
            ? { revisionInstructions: state.revisionInstructions }
            : {}),
          ...(state.structuredEpisode ? { previousEpisode: state.structuredEpisode } : {}),
        });
        return { structuredEpisode, tokenUsage: usage };
      })

      .addNode("renderEpisodeFormat", async (state) => {
        await this.markNode(state.runId, "renderEpisodeFormat");
        if (!state.structuredEpisode || !state.request || !state.canonicalContext) {
          throw new ValidationError("Inputs missing before renderEpisodeFormat.");
        }
        const { renderedEpisode, wordCountAssessment } = renderEpisodeStep({
          structuredEpisode: state.structuredEpisode,
          request: state.request,
          context: state.canonicalContext,
        });
        return { renderedEpisode, wordCountAssessment };
      })

      .addNode("evaluateQuality", async (state) => {
        await this.markNode(state.runId, "evaluateQuality");
        if (
          !state.canonicalContext ||
          !state.request ||
          !state.episodePlan ||
          !state.structuredEpisode ||
          !state.renderedEpisode
        ) {
          throw new ValidationError("Inputs missing before evaluateQuality.");
        }
        const { evaluation, wordCountAssessment, usage } = await evaluateStoryStep({
          deps: this.stageDeps(),
          context: state.canonicalContext,
          request: state.request,
          plan: state.episodePlan,
          structuredEpisode: state.structuredEpisode,
          renderedEpisode: state.renderedEpisode,
        });
        return {
          qualityEvaluation: evaluation,
          wordCountAssessment,
          tokenUsage: usage,
        };
      })

      .addNode("checkContinuity", async (state) => {
        await this.markNode(state.runId, "checkContinuity");
        if (
          !state.canonicalContext ||
          !state.request ||
          !state.structuredEpisode ||
          !state.renderedEpisode ||
          !state.wordCountAssessment
        ) {
          throw new ValidationError("Inputs missing before checkContinuity.");
        }
        const { continuityReport, usage } = await checkContinuityStep({
          deps: this.stageDeps(),
          context: state.canonicalContext,
          request: state.request,
          memories: state.retrievedMemories,
          structuredEpisode: state.structuredEpisode,
          renderedEpisode: state.renderedEpisode,
          wordCountAssessment: state.wordCountAssessment,
        });
        return { continuityReport, tokenUsage: usage };
      })

      .addNode("prepareRevision", async (state) => {
        await this.markNode(state.runId, "prepareRevision");
        if (!state.qualityEvaluation || !state.continuityReport || !state.wordCountAssessment) {
          return {
            revisionCount: state.revisionCount + 1,
            revisionInstructions: ["Improve narrative flow, continuity, and word count accuracy."],
          };
        }
        const instructions = buildRevisionInstructions({
          evaluation: state.qualityEvaluation,
          continuityReport: state.continuityReport,
          wordCountAssessment: state.wordCountAssessment,
        });
        return {
          revisionCount: state.revisionCount + 1,
          revisionInstructions: instructions,
        };
      })

      .addNode("extractMemoryChanges", async (state) => {
        await this.markNode(state.runId, "extractMemoryChanges");
        if (
          !state.canonicalContext ||
          !state.request ||
          !state.structuredEpisode ||
          !state.renderedEpisode
        ) {
          throw new ValidationError("Inputs missing before extractMemoryChanges.");
        }
        const { proposals, usage } = await extractMemoryChangesStep({
          deps: this.stageDeps(),
          context: state.canonicalContext,
          request: state.request,
          structuredEpisode: state.structuredEpisode,
          renderedEpisode: state.renderedEpisode,
        });
        return { candidateProposals: proposals, tokenUsage: usage };
      })

      .addNode("validateMemoryProposals", async (state) => {
        await this.markNode(state.runId, "validateMemoryProposals");
        if (!state.canonicalContext || !state.structuredEpisode) {
          throw new ValidationError("Inputs missing before validateMemoryProposals.");
        }
        const { proposals, usage } = await validateMemoryProposalsStep({
          deps: this.stageDeps(),
          context: state.canonicalContext,
          structuredEpisode: state.structuredEpisode,
          rawProposals: state.candidateProposals,
        });
        return { candidateProposals: proposals, tokenUsage: usage };
      })

      .addNode("saveEpisodeDraft", async (state) => {
        await this.markNode(state.runId, "saveEpisodeDraft");
        const request = state.request;
        const structuredEpisode = state.structuredEpisode;
        const renderedEpisode = state.renderedEpisode;
        const qualityEvaluation = state.qualityEvaluation;
        const continuityReport = state.continuityReport;
        if (
          !request ||
          !structuredEpisode ||
          !renderedEpisode ||
          !qualityEvaluation ||
          !continuityReport
        ) {
          throw new ValidationError("Missing artifacts before saveEpisodeDraft.");
        }

        const saved = await this.deps.uow.runInTransaction(async (tx) => {
          const episode = await tx.episodes.findById(state.episodeId);
          if (!episode) {
            throw new NotFoundError("Episode not found during draft persistence.");
          }

          const existingVersions = await tx.episodes.listVersions(episode.id);
          const highestVersion = existingVersions.reduce((max, v) => Math.max(max, v.version), 0);
          const nextVersion =
            existingVersions.length === 0
              ? 1
              : Math.max(episode.currentDraftVersion, highestVersion) + 1;

          const updatedEpisode = await tx.episodes.updateDraftWithConcurrency(
            episode.id,
            episode.currentDraftVersion,
            {
              title: structuredEpisode.episodeTitle,
              synopsis: structuredEpisode.synopsis,
              format: request.format,
              durationMinutes: request.durationMinutes,
              narrationWordsPerMinute: request.narrationWordsPerMinute,
              status: "review",
              currentDraftVersion: nextVersion,
            },
          );
          if (!updatedEpisode) {
            throw new ConflictError("Episode draft updated concurrently.", "STALE_VERSION");
          }

          const createdVersion = await tx.episodes.createVersion({
            episodeId: episode.id,
            version: nextVersion,
            structuredContent: structuredEpisode,
            renderedContent: renderedEpisode.text,
            wordCount: renderedEpisode.totalWordCount,
            narrationWordCount: renderedEpisode.narrationWordCount,
            generationRunId: state.runId,
            qualityEvaluation,
            continuityReport,
            isPublished: false,
            createdBy: state.userId,
            changeSummary:
              state.revisionCount > 0
                ? `Generated draft v${nextVersion} after ${state.revisionCount} revision pass(es)`
                : `Generated draft v${nextVersion}`,
          });

          await tx.proposedChanges.supersedePendingForEpisode(episode.id, createdVersion.id);

          const persistedProposals =
            state.candidateProposals.length > 0
              ? await tx.proposedChanges.createMany(
                  state.candidateProposals.map((prop) => ({
                    id: randomUUID(),
                    generationRunId: state.runId,
                    episodeId: episode.id,
                    episodeVersionId: createdVersion.id,
                    changeType: prop.changeType,
                    scope: prop.scope,
                    targetEntityType: prop.targetEntityType,
                    targetEntityId: prop.targetEntityId,
                    targetEntityLabel: prop.targetEntityLabel ?? null,
                    proposal: prop.proposal,
                    evidence: prop.evidence,
                    rationale: prop.rationale,
                    confidence: prop.confidence,
                    potentialConflicts: prop.potentialConflicts,
                    requiresUserApproval: true,
                    severity: prop.severity,
                    status: "pending",
                    reviewedBy: null,
                    reviewedAt: null,
                    reviewNote: null,
                  })),
                )
              : [];

          if (updatedEpisode.roadmapItemId) {
            await tx.storyArcs.updateRoadmapItem(updatedEpisode.roadmapItemId, {
              status: "review",
            });
          }

          await tx.generationRuns.update(state.runId, {
            status: "awaiting_review",
            currentNode: "awaitHumanReview",
            checkpointRef: state.runId,
            usage: toTokenUsageRecord(state.tokenUsage),
            modelMetadata: {
              provider: this.deps.chatModel.providerName,
              model: this.deps.chatModel.modelName,
            },
          });

          await tx.auditLogs.create({
            userId: state.userId,
            universeId: state.universeId,
            action: "EPISODE_DRAFT_GENERATED",
            entityType: "episode",
            entityId: episode.id,
            before: {
              status: episode.status,
              currentDraftVersion: episode.currentDraftVersion,
            },
            after: {
              status: updatedEpisode.status,
              currentDraftVersion: nextVersion,
              versionId: createdVersion.id,
              proposalCount: persistedProposals.length,
            },
            metadata: { generationRunId: state.runId },
          });

          return {
            draftVersion: nextVersion,
            draftVersionId: createdVersion.id,
            persistedProposalIds: persistedProposals.map((p) => p.id),
          };
        });

        return {
          draftVersion: saved.draftVersion,
          draftVersionId: saved.draftVersionId,
          persistedProposalIds: saved.persistedProposalIds,
        };
      })

      .addNode("awaitHumanReview", (state) => {
        const rawDecision: unknown = interrupt({
          type: "episode_review",
          episodeId: state.episodeId,
          draftVersion: state.draftVersion,
          draftVersionId: state.draftVersionId,
          proposalCount: state.persistedProposalIds.length,
          blockerCount: state.continuityReport?.blockerCount ?? 0,
        });
        const decision = episodeReviewResumeSchema.parse(rawDecision);
        return { reviewDecision: decision };
      })

      .addNode("prepareRegenerate", async (state) => {
        await this.markNode(state.runId, "prepareRegenerate");
        const decision = state.reviewDecision;
        if (!decision || decision.decision !== "regenerate") {
          throw new ValidationError("Invalid regenerate state.");
        }
        const nextRawRequest: Record<string, unknown> = {
          ...state.rawRequest,
          ...(decision.regeneratePrompt ? { prompt: decision.regeneratePrompt } : {}),
          ...(decision.regenerateFormat ? { format: decision.regenerateFormat } : {}),
        };

        const { request, targets } = await validateEpisodeRequestStep({
          deps: this.stageDeps(),
          userId: state.userId,
          universeId: state.universeId,
          episodeId: state.episodeId,
          rawRequest: nextRawRequest,
        });

        await this.deps.repos.episodes.update(state.episodeId, { status: "generating" });
        await this.deps.repos.generationRuns.update(state.runId, {
          status: "running",
          currentNode: "planEpisode",
        });

        return {
          rawRequest: nextRawRequest,
          request,
          targets,
          revisionCount: 0,
          revisionInstructions: [],
          reviewDecision: null,
        };
      })

      .addNode("rejectEpisode", async (state) => {
        await this.markNode(state.runId, "rejectEpisode");
        const decision = state.reviewDecision;
        if (!decision) {
          throw new ValidationError("Missing rejection decision.");
        }
        await this.reviewApprovalService.publishEpisodeWithReview({
          userId: decision.userId,
          episodeId: state.episodeId,
          input: {
            draftVersion: decision.expectedVersion,
            decision: "reject",
            approvedProposalIds: [],
            rejectedProposalIds: [],
            intentionalWarningNotes: {},
            ...(decision.comment ? { comment: decision.comment } : {}),
          },
        });
        return { outcome: "rejected" as const };
      })

      .addNode("approveEpisode", async (state) => {
        await this.markNode(state.runId, "approveEpisode");
        const decision = state.reviewDecision;
        if (!decision || decision.decision !== "approve") {
          throw new ValidationError("Missing approval decision.");
        }

        const result = await this.reviewApprovalService.publishEpisodeWithReview({
          userId: decision.userId,
          episodeId: state.episodeId,
          input: {
            draftVersion: decision.expectedVersion,
            decision: "approve",
            approvedProposalIds: decision.approvedProposalIds,
            rejectedProposalIds: decision.rejectedProposalIds,
            intentionalWarningNotes: decision.intentionalWarningNotes,
            ...(decision.comment ? { comment: decision.comment } : {}),
          },
        });

        return {
          publishedVersionId: result.publishedVersion.id,
          appliedProposalIds: result.appliedProposalIds,
          rejectedProposalIds: result.rejectedProposalIds,
          outcome: "approved" as const,
        };
      })

      .addNode("updateRoadmapProgress", async (state) => {
        await this.markNode(state.runId, "updateRoadmapProgress");
        const episode = await this.deps.repos.episodes.findById(state.episodeId);
        if (episode?.roadmapItemId) {
          const item = await this.deps.repos.storyArcs.findRoadmapItemById(episode.roadmapItemId);
          if (item && item.status !== "published") {
            await this.deps.repos.storyArcs.updateRoadmapItem(item.id, { status: "published" });
          }
        }
        return {};
      })

      .addNode("enqueueMemoryIndexing", async (state) => {
        await this.markNode(state.runId, "enqueueMemoryIndexing");
        if (state.publishedVersionId && state.draftVersion && this.deps.onMemoryIndexRequested) {
          try {
            await this.deps.onMemoryIndexRequested({
              universeId: state.universeId,
              sourceType: "episode_version",
              sourceId: state.publishedVersionId,
              sourceVersion: state.draftVersion,
            });
          } catch (error) {
            this.deps.logger.warn(
              {
                err: error instanceof Error ? error.message : String(error),
                episodeId: state.episodeId,
                versionId: state.publishedVersionId,
              },
              "episode_immediate_memory_index_trigger_failed",
            );
          }
        }
        return {};
      })

      .addEdge(START, "validateRequest")
      .addEdge("validateRequest", "loadCanonicalContext")
      .addEdge("loadCanonicalContext", "retrieveRelevantMemory")
      .addEdge("retrieveRelevantMemory", "analyzeNarrativeState")
      .addEdge("analyzeNarrativeState", "planEpisode")
      .addEdge("planEpisode", "architectScenes")
      .addEdge("architectScenes", "writeEpisode")
      .addEdge("writeEpisode", "renderEpisodeFormat")
      .addEdge("renderEpisodeFormat", "evaluateQuality")
      .addEdge("evaluateQuality", "checkContinuity")
      .addConditionalEdges("checkContinuity", (state) => {
        if (!state.qualityEvaluation || !state.continuityReport || !state.wordCountAssessment) {
          return "extractMemoryChanges";
        }
        return shouldReviseEpisode({
          evaluation: state.qualityEvaluation,
          continuityReport: state.continuityReport,
          wordCountAssessment: state.wordCountAssessment,
          revisionCount: state.revisionCount,
          maxRevisions: 2,
        })
          ? "prepareRevision"
          : "extractMemoryChanges";
      })
      .addEdge("prepareRevision", "writeEpisode")
      .addEdge("extractMemoryChanges", "validateMemoryProposals")
      .addEdge("validateMemoryProposals", "saveEpisodeDraft")
      .addEdge("saveEpisodeDraft", "awaitHumanReview")
      .addConditionalEdges("awaitHumanReview", (state) => {
        if (state.reviewDecision?.decision === "approve") return "approveEpisode";
        if (state.reviewDecision?.decision === "regenerate") return "prepareRegenerate";
        return "rejectEpisode";
      })
      .addEdge("prepareRegenerate", "planEpisode")
      .addEdge("rejectEpisode", END)
      .addEdge("approveEpisode", "updateRoadmapProgress")
      .addEdge("updateRoadmapProgress", "enqueueMemoryIndexing")
      .addEdge("enqueueMemoryIndexing", END);

    return workflow.compile({ checkpointer: this.deps.checkpointer });
  }

  private buildInitialRawRequest(
    run: GenerationRunEntity,
    episodeId: string,
  ): Record<string, unknown> {
    const inp = run.input;
    const episodeType =
      inp["episodeType"] === "arc_dependent" || run.storyArcId ? "arc_dependent" : "standalone";
    const parsedEnding = endingTypeSchema.safeParse(inp["endingPreference"]);
    const parsedFormat = outputFormatSchema.safeParse(inp["format"]);

    return {
      universeId: run.universeId,
      ...(episodeType === "arc_dependent" && run.storyArcId ? { storyArcId: run.storyArcId } : {}),
      ...(typeof inp["roadmapItemId"] === "string" && inp["roadmapItemId"].length > 0
        ? { roadmapItemId: inp["roadmapItemId"] }
        : {}),
      episodeType,
      durationMinutes:
        typeof inp["durationMinutes"] === "number" && inp["durationMinutes"] >= 1
          ? inp["durationMinutes"]
          : 7,
      narrationWordsPerMinute:
        typeof inp["narrationWordsPerMinute"] === "number" && inp["narrationWordsPerMinute"] >= 100
          ? inp["narrationWordsPerMinute"]
          : 145,
      format: parsedFormat.success ? parsedFormat.data : "audio_drama",
      prompt: asString(
        inp["prompt"],
        `Generate an immersive episode draft for episode ${episodeId}.`,
      ),
      focusCharacterIds: asStringArray(inp["focusCharacterIds"]),
      ...(parsedEnding.success ? { endingPreference: parsedEnding.data } : {}),
      contentConstraints: asStringArray(inp["contentConstraints"]),
      ...(typeof inp["idempotencyKey"] === "string"
        ? { idempotencyKey: inp["idempotencyKey"] }
        : {}),
    };
  }

  async execute(params: {
    run: GenerationRunEntity;
    action: "start" | "resume";
    resumeData?: Record<string, unknown>;
    logger: AppLogger;
  }): Promise<{
    status: "awaiting_review" | "approved" | "rejected";
    checkpointRef?: string;
    result?: Record<string, unknown>;
    promptVersion?: string;
    modelMetadata?: Record<string, unknown>;
    usage?: Record<string, unknown>;
  }> {
    if (!params.run.episodeId) {
      throw new ValidationError("Episode workflow requires run.episodeId.");
    }

    const episodeId = params.run.episodeId;

    return traceWorkflowExecution(
      {
        workflowType: "episode",
        graphName: "EpisodeGenerationGraph",
        run: params.run,
        action: params.action,
        ...(params.resumeData ? { resumeData: params.resumeData } : {}),
        provider: this.deps.chatModel.providerName,
        model: this.deps.chatModel.modelName,
        ...(this.deps.langsmith ? { langsmith: this.deps.langsmith } : {}),
      },
      async (config) => {
        let graphOutput: typeof EpisodeGraphAnnotation.State;

        if (params.action === "resume") {
          if (!params.resumeData) {
            throw new ValidationError(
              "Resume payload is required to continue awaiting episode review.",
            );
          }
          const parsedResume = episodeReviewResumeSchema.parse(params.resumeData);

          // Verify ownership and optimistic concurrency BEFORE advancing the LangGraph checkpoint
          const episode = await this.deps.repos.episodes.findById(episodeId);
          if (!episode || episode.universeId !== params.run.universeId) {
            throw new NotFoundError("Target episode not found for workflow resume.");
          }
          const universe = await this.deps.repos.universes.findById(params.run.universeId);
          if (!universe || universe.ownerId !== parsedResume.userId) {
            throw new ValidationError("You do not own the target episode for review.");
          }
          if (parsedResume.expectedVersion !== episode.currentDraftVersion) {
            throw new ConflictError(
              `Expected draftVersion ${parsedResume.expectedVersion} does not match current version ${episode.currentDraftVersion}.`,
              "STALE_VERSION",
            );
          }

          graphOutput = await this.graph.invoke(new Command({ resume: parsedResume }), config);
        } else {
          const rawRequest = this.buildInitialRawRequest(params.run, episodeId);
          graphOutput = await this.graph.invoke(
            {
              runId: params.run.id,
              userId: params.run.userId,
              universeId: params.run.universeId,
              episodeId,
              rawRequest,
            },
            config,
          );
        }

        const commonMeta = {
          checkpointRef: params.run.threadId,
          promptVersion: "episode.v1",
          modelMetadata: {
            provider: this.deps.chatModel.providerName,
            model: this.deps.chatModel.modelName,
          },
          usage: toTokenUsageRecord(graphOutput.tokenUsage),
        };

        if (graphOutput.outcome === "approved") {
          return {
            status: "approved",
            ...commonMeta,
            result: {
              episodeId,
              draftVersion: graphOutput.draftVersion,
              publishedVersionId: graphOutput.publishedVersionId,
              appliedProposalIds: graphOutput.appliedProposalIds,
              rejectedProposalIds: graphOutput.rejectedProposalIds,
              outcome: "approved",
            },
          };
        }

        if (graphOutput.outcome === "rejected") {
          return {
            status: "rejected",
            ...commonMeta,
            result: {
              episodeId,
              draftVersion: graphOutput.draftVersion,
              outcome: "rejected",
            },
          };
        }

        return {
          status: "awaiting_review",
          ...commonMeta,
          result: {
            episodeId,
            draftVersion: graphOutput.draftVersion,
            draftVersionId: graphOutput.draftVersionId,
            proposalCount: graphOutput.persistedProposalIds.length,
            blockerCount: graphOutput.continuityReport?.blockerCount ?? 0,
          },
        };
      },
    );
  }
}

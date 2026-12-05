import { UnrecoverableError, type Job } from "bullmq";
import { ZodError } from "zod";
import {
  generationJobPayloadSchema,
  type GenerationJobPayload,
  type NarrativeConfig,
  type OutputFormat,
  type WorkflowType,
} from "@story-engine/contracts";
import type { GenerationRunEntity, RepositoryRegistry } from "@story-engine/domain";
import { AppError, withLogContext, type AppLogger } from "@story-engine/shared";

export interface GenerationWorkflowExecutor {
  execute(params: {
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
  }>;
}

export type WorkflowExecutorRegistry = Partial<Record<WorkflowType, GenerationWorkflowExecutor>>;

function isTerminalError(error: unknown): boolean {
  if (error instanceof UnrecoverableError) return true;
  if (error instanceof ZodError) return true;
  if (error instanceof AppError) {
    return !error.isRetryable;
  }
  return false;
}

function toSafeErrorPayload(
  error: unknown,
  retryable: boolean,
): { code: string; message: string; retryable: boolean } {
  if (error instanceof AppError) {
    return {
      code: error.code,
      message: error.message,
      retryable,
    };
  }
  if (error instanceof ZodError) {
    return {
      code: "VALIDATION_ERROR",
      message: "Workflow payload or output schema validation failed.",
      retryable: false,
    };
  }
  return {
    code: "WORKFLOW_ERROR",
    message: error instanceof Error ? error.message : "Workflow execution failed.",
    retryable,
  };
}

export type GenerationRunLifecycleEvent = {
  runId: string;
  userId: string;
  workflowType: GenerationJobPayload["workflowType"];
  status: "awaiting_review" | "approved" | "rejected" | "failed";
};

export function createGenerationJobProcessor(deps: {
  repos: RepositoryRegistry;
  executors: WorkflowExecutorRegistry;
  logger: AppLogger;
  onRunLifecycleEvent?: (event: GenerationRunLifecycleEvent) => Promise<void>;
}) {
  return async (job: Job<GenerationJobPayload & { resumeData?: Record<string, unknown> }>) => {
    const parsed = generationJobPayloadSchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError("Invalid generation job payload.");
    }

    const payload = parsed.data;
    const action: "start" | "resume" = job.name === "resume" ? "resume" : "start";
    const jobLog = withLogContext(deps.logger, {
      jobId: job.id ?? "unknown",
      generationRunId: payload.runId,
      userId: payload.userId,
      workflowType: payload.workflowType,
    });

    const run = await deps.repos.generationRuns.findById(payload.runId);
    if (!run) {
      throw new UnrecoverableError(`GenerationRun ${payload.runId} not found.`);
    }

    // Idempotency guard against duplicate queue deliveries
    if (action === "start") {
      if (
        run.status === "awaiting_review" ||
        run.status === "approved" ||
        run.status === "rejected" ||
        run.status === "cancelled"
      ) {
        jobLog.info({ status: run.status }, "generation_job_duplicate_delivery_skipped");
        return { skipped: true, status: run.status };
      }
    } else if (
      run.status === "approved" ||
      run.status === "rejected" ||
      run.status === "cancelled"
    ) {
      jobLog.info({ status: run.status }, "generation_resume_already_finalized");
      return { skipped: true, status: run.status };
    }

    const executor = deps.executors[payload.workflowType];
    const targetVersionId =
      payload.targetVersionId ??
      (typeof run.input["targetVersionId"] === "string" ? run.input["targetVersionId"] : undefined);

    if (!executor) {
      await deps.repos.generationRuns.update(run.id, {
        status: "failed",
        error: {
          code: "WORKFLOW_ERROR",
          message: `No workflow executor registered for '${payload.workflowType}'.`,
          retryable: false,
        },
        completedAt: new Date(),
      });
      if (
        payload.workflowType === "episode_format_conversion" &&
        targetVersionId &&
        deps.repos.episodes.updateVersion
      ) {
        try {
          await deps.repos.episodes.updateVersion(targetVersionId, {
            generationStatus: "failed",
            generationMetadata: {
              ...run.input,
              error: {
                code: "WORKFLOW_ERROR",
                message: `No workflow executor registered for '${payload.workflowType}'.`,
                retryable: false,
              },
            },
          });
        } catch (versionErr) {
          jobLog.warn(
            { err: versionErr instanceof Error ? versionErr.message : String(versionErr) },
            "failed_to_mark_conversion_version_failed",
          );
        }
      }
      throw new UnrecoverableError(`No workflow executor for '${payload.workflowType}'.`);
    }

    await deps.repos.generationRuns.update(run.id, {
      status: "running",
      startedAt: run.startedAt ?? new Date(),
      error: null,
    });

    const startedMs = Date.now();
    try {
      const outcome = await executor.execute({
        run,
        action,
        ...(job.data.resumeData ? { resumeData: job.data.resumeData } : {}),
        ...(payload.jobType ? { jobType: payload.jobType } : {}),
        ...(payload.episodeId ? { jobEpisodeId: payload.episodeId } : {}),
        ...(payload.sourceVersionId ? { jobSourceVersionId: payload.sourceVersionId } : {}),
        ...(payload.targetVersionId ? { jobTargetVersionId: payload.targetVersionId } : {}),
        ...(payload.sourceFormat ? { jobSourceFormat: payload.sourceFormat } : {}),
        ...(payload.targetFormat ? { jobTargetFormat: payload.targetFormat } : {}),
        ...(payload.outputFormat ? { jobOutputFormat: payload.outputFormat } : {}),
        ...(payload.narrativeConfig ? { jobNarrativeConfig: payload.narrativeConfig } : {}),
        logger: jobLog,
      });

      const isCompleted = outcome.status === "approved" || outcome.status === "rejected";
      await deps.repos.generationRuns.update(run.id, {
        status: outcome.status,
        ...(outcome.checkpointRef !== undefined ? { checkpointRef: outcome.checkpointRef } : {}),
        ...(outcome.result !== undefined ? { result: outcome.result } : {}),
        ...(outcome.promptVersion !== undefined ? { promptVersion: outcome.promptVersion } : {}),
        ...(outcome.modelMetadata !== undefined ? { modelMetadata: outcome.modelMetadata } : {}),
        ...(outcome.usage !== undefined ? { usage: outcome.usage } : {}),
        ...(isCompleted ? { completedAt: new Date() } : {}),
      });

      jobLog.info(
        { durationMs: Date.now() - startedMs, status: outcome.status },
        "generation_job_completed",
      );
      if (deps.onRunLifecycleEvent) {
        try {
          await deps.onRunLifecycleEvent({
            runId: run.id,
            userId: run.userId,
            workflowType: run.workflowType,
            status: outcome.status,
          });
        } catch (observerError) {
          jobLog.warn(
            {
              err: observerError instanceof Error ? observerError.message : String(observerError),
            },
            "generation_run_lifecycle_observer_error",
          );
        }
      }
      return { status: outcome.status };
    } catch (error) {
      const terminal = isTerminalError(error);
      const maxAttempts = job.opts.attempts ?? 4;
      const attemptsExhausted = job.attemptsMade + 1 >= maxAttempts;

      const safeErr = toSafeErrorPayload(error, !terminal);
      jobLog.error(
        {
          durationMs: Date.now() - startedMs,
          errorCode: safeErr.code,
          attempt: job.attemptsMade + 1,
          maxAttempts,
          terminal,
        },
        "generation_job_failed",
      );

      if (terminal || attemptsExhausted) {
        await deps.repos.generationRuns.update(run.id, {
          status: "failed",
          error: safeErr,
          completedAt: new Date(),
        });
        if (
          payload.workflowType === "episode_format_conversion" &&
          targetVersionId &&
          deps.repos.episodes.updateVersion
        ) {
          try {
            await deps.repos.episodes.updateVersion(targetVersionId, {
              generationStatus: "failed",
              generationMetadata: {
                ...run.input,
                error: safeErr,
              },
            });
          } catch (versionErr) {
            jobLog.warn(
              { err: versionErr instanceof Error ? versionErr.message : String(versionErr) },
              "failed_to_mark_conversion_version_failed",
            );
          }
        }
        if (deps.onRunLifecycleEvent) {
          try {
            await deps.onRunLifecycleEvent({
              runId: run.id,
              userId: run.userId,
              workflowType: run.workflowType,
              status: "failed",
            });
          } catch (observerError) {
            jobLog.warn(
              {
                err: observerError instanceof Error ? observerError.message : String(observerError),
              },
              "generation_run_lifecycle_observer_error",
            );
          }
        }
      } else {
        await deps.repos.generationRuns.update(run.id, {
          error: safeErr,
        });
      }

      if (terminal) {
        throw new UnrecoverableError(safeErr.message);
      }
      throw error;
    }
  };
}

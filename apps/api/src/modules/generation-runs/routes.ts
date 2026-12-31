import { Router } from "express";
import { z } from "zod";
import {
  canonicalOutputFormatSchema,
  generationRunStatusSchema,
  outputFormatSchema,
  paginationQuerySchema,
  queueNameSchema,
  reviewActionRequestSchema,
  uuidSchema,
} from "@story-engine/contracts";
import type { GenerationRunService } from "@story-engine/domain";
import {
  InternalError,
  NotFoundError,
  ValidationError,
  queueNameForWorkflow,
} from "@story-engine/shared";
import { asyncHandler } from "../../middleware/async-handler.js";
import { getAuthContext, type createAuthMiddleware } from "../../middleware/auth.js";
import { parseUuidParam, parseWithSchema } from "../../middleware/validate.js";
import { inferRunIdFromJobId, type JobDispatcher } from "./job-dispatcher.js";

const listRunsQuerySchema = paginationQuerySchema.extend({
  status: generationRunStatusSchema.optional(),
  universeId: uuidSchema.optional(),
});

const jobQuerySchema = z.object({
  queue: queueNameSchema.optional(),
});

export function createGenerationRunsRouter(params: {
  generationRunService: GenerationRunService;
  jobDispatcher?: JobDispatcher;
  authMiddleware: ReturnType<typeof createAuthMiddleware>;
}): Router {
  const router = Router();
  router.use(params.authMiddleware.requireAuth);

  router.get(
    "/generation-runs",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const query = parseWithSchema(listRunsQuerySchema, req.query);
      const result = await params.generationRunService.listOwnedRuns(user.id, {
        limit: query.limit,
        cursor: query.cursor,
        ...(query.status ? { status: query.status } : {}),
        ...(query.universeId ? { universeId: query.universeId } : {}),
      });
      res.status(200).json({
        data: result.items,
        meta: {
          limit: query.limit,
          nextCursor: result.nextCursor,
          hasMore: result.hasMore,
        },
      });
    }),
  );

  router.get(
    "/generation-runs/:runId",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const runId = parseUuidParam(req.params["runId"], "runId");
      const run = await params.generationRunService.getOwnedRun(user.id, runId);
      res.status(200).json({ data: run });
    }),
  );

  router.get(
    "/generation-runs/:runId/proposals",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const runId = parseUuidParam(req.params["runId"], "runId");
      const proposals = await params.generationRunService.listRunProposals(user.id, runId);
      res.status(200).json({ data: proposals });
    }),
  );

  router.post(
    "/generation-runs/:runId/review",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const runId = parseUuidParam(req.params["runId"], "runId");
      const body = parseWithSchema(reviewActionRequestSchema, req.body);

      if (!params.jobDispatcher) {
        throw new InternalError("Generation job dispatcher is not configured.");
      }

      const run = await params.generationRunService.validateReviewPreconditions(
        user.id,
        runId,
        body,
      );

      let resumeData: Record<string, unknown>;
      if (run.workflowType === "universe" || run.workflowType === "arc") {
        if (body.decision === "regenerate") {
          throw new ValidationError(
            `${run.workflowType} generation runs only support 'approve' or 'reject' review actions.`,
          );
        }
        resumeData = {
          decision: body.decision,
          userId: user.id,
          expectedVersion: body.draftVersion,
          ...(body.comment ? { reason: body.comment } : {}),
        };
      } else if (run.workflowType === "episode_format_conversion") {
        if (body.decision === "regenerate") {
          throw new ValidationError(
            "episode_format_conversion runs must be regenerated via the episode version regenerate endpoint.",
          );
        }
        resumeData = {
          decision: body.decision,
          userId: user.id,
          expectedVersion: body.draftVersion,
          intentionalWarningNotes: body.intentionalWarningNotes,
          ...(body.comment ? { comment: body.comment } : {}),
        };
      } else {
        if (
          body.regenerateFormat &&
          body.regenerateOutputFormat &&
          body.regenerateFormat !== body.regenerateOutputFormat
        ) {
          throw new ValidationError(
            `Conflicting regenerateFormat ('${body.regenerateFormat}') and regenerateOutputFormat ('${body.regenerateOutputFormat}') values provided.`,
          );
        }
        const resolvedRegenFormat = body.regenerateOutputFormat ?? body.regenerateFormat;
        resumeData = {
          decision: body.decision,
          userId: user.id,
          expectedVersion: body.draftVersion,
          approvedProposalIds: body.approvedProposalIds,
          rejectedProposalIds: body.rejectedProposalIds,
          intentionalWarningNotes: body.intentionalWarningNotes,
          ...(body.comment ? { comment: body.comment } : {}),
          ...(body.regeneratePrompt ? { regeneratePrompt: body.regeneratePrompt } : {}),
          ...(resolvedRegenFormat
            ? {
                regenerateFormat: resolvedRegenFormat,
                regenerateOutputFormat: resolvedRegenFormat,
              }
            : {}),
        };
      }

      const rawRunFormat = run.input["outputFormat"] ?? run.input["format"];
      let parsedJobOutputFormat: ReturnType<typeof outputFormatSchema.parse> | undefined;
      let parsedSourceFormat: ReturnType<typeof outputFormatSchema.parse> | undefined;
      let parsedTargetFormat: ReturnType<typeof canonicalOutputFormatSchema.parse> | undefined;
      if (run.workflowType === "episode") {
        const candidate = body.regenerateOutputFormat ?? body.regenerateFormat ?? rawRunFormat;
        if (candidate !== undefined) {
          const parsedCandidate = outputFormatSchema.safeParse(candidate);
          if (!parsedCandidate.success) {
            const label =
              typeof candidate === "string" ? candidate : JSON.stringify(candidate);
            throw new ValidationError(
              `Invalid episode outputFormat '${label}' in generation run.`,
            );
          }
          parsedJobOutputFormat = parsedCandidate.data;
        }
      } else if (run.workflowType === "episode_format_conversion") {
        const targetCandidate = run.input["targetFormat"] ?? rawRunFormat;
        const parsedTarget = canonicalOutputFormatSchema.safeParse(targetCandidate);
        if (parsedTarget.success) {
          parsedTargetFormat = parsedTarget.data;
          parsedJobOutputFormat = parsedTarget.data;
        }
        const parsedSource = outputFormatSchema.safeParse(run.input["sourceFormat"]);
        if (parsedSource.success) {
          parsedSourceFormat = parsedSource.data;
        }
      }

      const conversionEpisodeId =
        run.workflowType === "episode_format_conversion" ? run.episodeId ?? undefined : undefined;
      const conversionSourceVersionId =
        run.workflowType === "episode_format_conversion" &&
        typeof run.input["sourceVersionId"] === "string"
          ? run.input["sourceVersionId"]
          : undefined;
      const conversionTargetVersionId =
        run.workflowType === "episode_format_conversion" &&
        typeof run.input["targetVersionId"] === "string"
          ? run.input["targetVersionId"]
          : undefined;

      const dispatched = await params.jobDispatcher.enqueueGenerationJob(
        {
          runId: run.id,
          userId: user.id,
          workflowType: run.workflowType,
          idempotencyKey: run.idempotencyKey,
          ...(run.workflowType === "episode_format_conversion"
            ? { jobType: "episode_format_conversion" as const }
            : {}),
          ...(conversionEpisodeId ? { episodeId: conversionEpisodeId } : {}),
          ...(conversionSourceVersionId ? { sourceVersionId: conversionSourceVersionId } : {}),
          ...(conversionTargetVersionId ? { targetVersionId: conversionTargetVersionId } : {}),
          ...(parsedSourceFormat ? { sourceFormat: parsedSourceFormat } : {}),
          ...(parsedTargetFormat ? { targetFormat: parsedTargetFormat } : {}),
          ...(parsedJobOutputFormat ? { outputFormat: parsedJobOutputFormat } : {}),
        },
        {
          jobName: "resume",
          resumeData,
        },
      );

      res.status(202).json({
        data: {
          run,
          jobId: dispatched.jobId,
          queue: dispatched.queue,
        },
      });
    }),
  );

  router.get(
    "/generation-runs/:runId/events",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const runId = parseUuidParam(req.params["runId"], "runId");
      const initialRun = await params.generationRunService.getOwnedRun(user.id, runId);

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders();

      let closed = false;
      let eventIndex = 0;

      const sendSnapshot = (runPayload: unknown): void => {
        if (closed) return;
        eventIndex += 1;
        res.write(`id: ${eventIndex}\n`);
        res.write(`event: run-status\n`);
        res.write(`data: ${JSON.stringify(runPayload)}\n\n`);
      };

      sendSnapshot({
        id: initialRun.id,
        status: initialRun.status,
        currentNode: initialRun.currentNode,
        updatedAt: initialRun.updatedAt.toISOString(),
      });

      const isTerminal = (status: string): boolean =>
        status === "awaiting_review" ||
        status === "approved" ||
        status === "rejected" ||
        status === "failed" ||
        status === "cancelled";

      if (isTerminal(initialRun.status)) {
        res.end();
        return;
      }

      const timer = setInterval(() => {
        void params.generationRunService
          .getOwnedRun(user.id, runId)
          .then((run) => {
            sendSnapshot({
              id: run.id,
              status: run.status,
              currentNode: run.currentNode,
              updatedAt: run.updatedAt.toISOString(),
            });
            if (isTerminal(run.status)) {
              clearInterval(timer);
              res.end();
            }
          })
          .catch(() => {
            clearInterval(timer);
            res.end();
          });
      }, 1500);

      req.on("close", () => {
        closed = true;
        clearInterval(timer);
      });
    }),
  );

  router.get(
    "/jobs/:jobId",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const rawJobId = req.params["jobId"];
      const jobId = typeof rawJobId === "string" ? rawJobId.trim() : "";
      if (!jobId) {
        throw new NotFoundError("Job not found.");
      }

      const runId = inferRunIdFromJobId(jobId);
      if (!runId) {
        throw new NotFoundError("Job not found.");
      }

      const run = await params.generationRunService.getOwnedRun(user.id, runId);
      const query = parseWithSchema(jobQuerySchema, req.query);
      const targetQueue = query.queue ?? queueNameForWorkflow(run.workflowType);
      const queueStatus = params.jobDispatcher
        ? await params.jobDispatcher.getSafeJobStatus(targetQueue, jobId)
        : null;

      res.status(200).json({
        data: {
          jobId,
          runId: run.id,
          workflowType: run.workflowType,
          runStatus: run.status,
          currentNode: run.currentNode,
          queueState: queueStatus?.state ?? run.status,
          attemptsMade: queueStatus?.attemptsMade ?? 0,
        },
      });
    }),
  );

  return router;
}

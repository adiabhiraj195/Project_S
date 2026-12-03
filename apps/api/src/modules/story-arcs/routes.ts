import { Router } from "express";
import { z } from "zod";
import {
  createStoryArcRequestSchema,
  generateStoryArcRequestSchema,
  paginationQuerySchema,
  reorderRoadmapRequestSchema,
  updateRoadmapItemRequestSchema,
  updateStoryArcRequestSchema,
} from "@story-engine/contracts";
import type { GenerationRunService, StoryArcService, UniverseService } from "@story-engine/domain";
import {
  ConflictError,
  InternalError,
  buildGenerationJobId,
  queueNameForWorkflow,
  resolveIdempotencyKey,
} from "@story-engine/shared";
import { asyncHandler } from "../../middleware/async-handler.js";
import { getAuthContext, type createAuthMiddleware } from "../../middleware/auth.js";
import { createRateLimiter } from "../../middleware/rate-limit.js";
import { parseUuidParam, parseWithSchema } from "../../middleware/validate.js";
import type { JobDispatcher } from "../generation-runs/job-dispatcher.js";

const approveRejectArcSchema = z
  .object({
    expectedVersion: z.number().int().positive().optional(),
    reason: z.string().trim().max(1000).optional(),
  })
  .default({});

export function createStoryArcsRouter(params: {
  storyArcService: StoryArcService;
  universeService?: UniverseService;
  generationRunService?: GenerationRunService;
  jobDispatcher?: JobDispatcher;
  generationRateLimitMax?: number;
  authMiddleware: ReturnType<typeof createAuthMiddleware>;
}): Router {
  const router = Router();
  router.use(params.authMiddleware.requireAuth);

  const generationLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: params.generationRateLimitMax ?? 20,
  });

  router.post(
    "/universes/:universeId/arcs",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const input = parseWithSchema(createStoryArcRequestSchema, req.body);
      const arc = await params.storyArcService.createStoryArc(user.id, universeId, input);
      res.status(201).json({ data: arc });
    }),
  );

  router.get(
    "/universes/:universeId/arcs",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const pagination = parseWithSchema(paginationQuerySchema, req.query);
      const result = await params.storyArcService.listByUniverse(user.id, universeId, pagination);
      res.status(200).json({
        data: result.items,
        meta: {
          limit: pagination.limit,
          nextCursor: result.nextCursor,
          hasMore: result.hasMore,
        },
      });
    }),
  );

  router.get(
    "/arcs/:arcId",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const arcId = parseUuidParam(req.params["arcId"], "arcId");
      const arc = await params.storyArcService.getOwnedArc(user.id, arcId);
      res.status(200).json({ data: arc });
    }),
  );

  router.patch(
    "/arcs/:arcId",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const arcId = parseUuidParam(req.params["arcId"], "arcId");
      const input = parseWithSchema(updateStoryArcRequestSchema, req.body);
      const updated = await params.storyArcService.updateStoryArc(user.id, arcId, input);
      res.status(200).json({ data: updated });
    }),
  );

  router.post(
    "/arcs/:arcId/approve",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const arcId = parseUuidParam(req.params["arcId"], "arcId");
      const body = parseWithSchema(approveRejectArcSchema, req.body);
      const approved = await params.storyArcService.approveStoryArc(
        user.id,
        arcId,
        body.expectedVersion,
      );
      res.status(200).json({ data: approved });
    }),
  );

  router.post(
    "/arcs/:arcId/reject",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const arcId = parseUuidParam(req.params["arcId"], "arcId");
      const body = parseWithSchema(approveRejectArcSchema, req.body);
      const rejected = await params.storyArcService.rejectStoryArcDraft(
        user.id,
        arcId,
        body.reason,
      );
      res.status(200).json({ data: rejected });
    }),
  );

  router.get(
    "/arcs/:arcId/versions",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const arcId = parseUuidParam(req.params["arcId"], "arcId");
      const versions = await params.storyArcService.listVersions(user.id, arcId);
      res.status(200).json({ data: versions });
    }),
  );

  router.get(
    "/arcs/:arcId/roadmap",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const arcId = parseUuidParam(req.params["arcId"], "arcId");
      const items = await params.storyArcService.getRoadmap(user.id, arcId);
      res.status(200).json({ data: items });
    }),
  );

  router.get(
    "/arcs/:arcId/phases",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const arcId = parseUuidParam(req.params["arcId"], "arcId");
      const phases = await params.storyArcService.listPhases(user.id, arcId);
      res.status(200).json({ data: phases });
    }),
  );

  router.get(
    "/arcs/:arcId/plot-threads",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const arcId = parseUuidParam(req.params["arcId"], "arcId");
      const threads = await params.storyArcService.listPlotThreads(user.id, arcId);
      res.status(200).json({ data: threads });
    }),
  );

  router.post(
    "/arcs/:arcId/roadmap/reorder",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const arcId = parseUuidParam(req.params["arcId"], "arcId");
      const input = parseWithSchema(reorderRoadmapRequestSchema, req.body);
      const updated = await params.storyArcService.reorderRoadmap(user.id, arcId, input);
      res.status(200).json({ data: updated });
    }),
  );

  router.post(
    "/arcs/:arcId/generate",
    generationLimiter,
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const arcId = parseUuidParam(req.params["arcId"], "arcId");
      const rawInput = parseWithSchema(generateStoryArcRequestSchema, req.body);

      if (!params.generationRunService || !params.jobDispatcher || !params.universeService) {
        throw new InternalError("Story arc generation pipeline is not configured.");
      }

      const arc = await params.storyArcService.getOwnedArc(user.id, arcId);
      const universe = await params.universeService.getOwnedUniverse(user.id, arc.universeId);
      if (universe.status !== "approved") {
        throw new ConflictError("Universe must be approved before generating a story arc.");
      }

      const fullInput = {
        ...rawInput,
        universeId: arc.universeId,
      };

      const idempotencyKey = resolveIdempotencyKey({
        explicitKey: req.header("idempotency-key") ?? rawInput.idempotencyKey,
        userId: user.id,
        operation: "arc.generate",
        targetId: arc.id,
        payload: fullInput,
      });

      const { run, created } = await params.generationRunService.createOrGetRun({
        userId: user.id,
        universeId: arc.universeId,
        storyArcId: arc.id,
        workflowType: "arc",
        idempotencyKey,
        input: fullInput,
        promptVersion: "arc.workflow.v1",
      });

      let jobId = buildGenerationJobId(run.id, "start");
      const queue = queueNameForWorkflow("arc");
      if (created || run.status === "queued") {
        const dispatched = await params.jobDispatcher.enqueueGenerationJob(
          {
            runId: run.id,
            userId: user.id,
            workflowType: "arc",
            idempotencyKey: run.idempotencyKey,
          },
          { jobName: "start" },
        );
        jobId = dispatched.jobId;
      }

      res.status(202).json({
        data: {
          run,
          created,
          jobId,
          queue,
        },
      });
    }),
  );

  router.patch(
    "/roadmap-items/:itemId",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const itemId = parseUuidParam(req.params["itemId"], "itemId");
      const input = parseWithSchema(updateRoadmapItemRequestSchema, req.body);
      const updated = await params.storyArcService.updateRoadmapItem(user.id, itemId, input);
      res.status(200).json({ data: updated });
    }),
  );

  return router;
}

import { Router } from "express";
import { z } from "zod";
import {
  createLocationRequestSchema,
  createUniverseRequestSchema,
  createWorldRuleRequestSchema,
  paginationQuerySchema,
  universeCreationInputSchema,
  updateLocationRequestSchema,
  updateUniverseRequestSchema,
  updateWorldRuleRequestSchema,
} from "@story-engine/contracts";
import type { GenerationRunService, UniverseService } from "@story-engine/domain";
import {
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

const approveRejectBodySchema = z
  .object({
    expectedVersion: z.number().int().positive().optional(),
    reason: z.string().trim().max(1000).optional(),
  })
  .default({});

export function createUniversesRouter(params: {
  universeService: UniverseService;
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
    "/",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const input = parseWithSchema(createUniverseRequestSchema, req.body);
      const universe = await params.universeService.createDraftUniverse(user.id, input);
      res.status(201).json({ data: universe });
    }),
  );

  router.get(
    "/",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const pagination = parseWithSchema(paginationQuerySchema, req.query);
      const result = await params.universeService.listOwnedUniverses(user.id, pagination);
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
    "/:universeId",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const universe = await params.universeService.getOwnedUniverse(user.id, universeId);
      res.status(200).json({ data: universe });
    }),
  );

  router.patch(
    "/:universeId",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const input = parseWithSchema(updateUniverseRequestSchema, req.body);
      const updated = await params.universeService.updateUniverse(user.id, universeId, input);
      res.status(200).json({ data: updated });
    }),
  );

  router.delete(
    "/:universeId",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const archived = await params.universeService.archiveUniverse(user.id, universeId);
      res.status(200).json({ data: archived });
    }),
  );

  router.get(
    "/:universeId/versions",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const pagination = parseWithSchema(paginationQuerySchema, req.query);
      const result = await params.universeService.listVersions(user.id, universeId, pagination);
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

  router.post(
    "/:universeId/approve",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const body = parseWithSchema(approveRejectBodySchema, req.body);
      const approved = await params.universeService.approveUniverse(
        user.id,
        universeId,
        body.expectedVersion,
      );
      res.status(200).json({ data: approved });
    }),
  );

  router.post(
    "/:universeId/reject",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const body = parseWithSchema(approveRejectBodySchema, req.body);
      const rejected = await params.universeService.rejectUniverseDraft(
        user.id,
        universeId,
        body.reason,
      );
      res.status(200).json({ data: rejected });
    }),
  );

  router.get(
    "/:universeId/rules",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const rules = await params.universeService.listWorldRules(user.id, universeId);
      res.status(200).json({ data: rules });
    }),
  );

  router.post(
    "/:universeId/rules",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const input = parseWithSchema(createWorldRuleRequestSchema, req.body);
      const rule = await params.universeService.createWorldRule(user.id, universeId, input);
      res.status(201).json({ data: rule });
    }),
  );

  router.get(
    "/:universeId/locations",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const locations = await params.universeService.listLocations(user.id, universeId);
      res.status(200).json({ data: locations });
    }),
  );

  router.post(
    "/:universeId/locations",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const input = parseWithSchema(createLocationRequestSchema, req.body);
      const location = await params.universeService.createLocation(user.id, universeId, input);
      res.status(201).json({ data: location });
    }),
  );

  router.patch(
    "/:universeId/rules/:ruleId",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const ruleId = parseUuidParam(req.params["ruleId"], "ruleId");
      const input = parseWithSchema(updateWorldRuleRequestSchema, req.body);
      const updated = await params.universeService.updateWorldRule(
        user.id,
        universeId,
        ruleId,
        input,
      );
      res.status(200).json({ data: updated });
    }),
  );

  router.delete(
    "/:universeId/rules/:ruleId",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const ruleId = parseUuidParam(req.params["ruleId"], "ruleId");
      await params.universeService.deleteWorldRule(user.id, universeId, ruleId);
      res.status(200).json({ data: { deleted: true, ruleId } });
    }),
  );

  router.patch(
    "/:universeId/locations/:locationId",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const locationId = parseUuidParam(req.params["locationId"], "locationId");
      const input = parseWithSchema(updateLocationRequestSchema, req.body);
      const updated = await params.universeService.updateLocation(
        user.id,
        universeId,
        locationId,
        input,
      );
      res.status(200).json({ data: updated });
    }),
  );

  router.post(
    "/:universeId/generate",
    generationLimiter,
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const input = parseWithSchema(universeCreationInputSchema, req.body);

      if (!params.generationRunService || !params.jobDispatcher) {
        throw new InternalError("Universe generation pipeline is not configured.");
      }

      await params.universeService.getOwnedUniverse(user.id, universeId);

      const idempotencyKey = resolveIdempotencyKey({
        explicitKey: req.header("idempotency-key") ?? input.idempotencyKey,
        userId: user.id,
        operation: "universe.generate",
        targetId: universeId,
        payload: input,
      });

      const { run, created } = await params.generationRunService.createOrGetRun({
        userId: user.id,
        universeId,
        workflowType: "universe",
        idempotencyKey,
        input,
        promptVersion: "universe.workflow.v1",
      });

      let jobId = buildGenerationJobId(run.id, "start");
      const queue = queueNameForWorkflow("universe");
      if (created || run.status === "queued") {
        const dispatched = await params.jobDispatcher.enqueueGenerationJob(
          {
            runId: run.id,
            userId: user.id,
            workflowType: "universe",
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

  return router;
}

import { Router, type Request } from "express";
import {
  canonicalOutputFormatSchema,
  convertEpisodeFormatRequestSchema,
  createEpisodeRequestSchema,
  generateEpisodeBodySchema,
  outputFormatSchema,
  paginationQuerySchema,
  regenerateEpisodeVersionRequestSchema,
  reviewActionRequestSchema,
  reviewEpisodeVersionRequestSchema,
  reviewProposedChangeActionSchema,
  ttsAudioStatusSchema,
  updateEpisodeDraftRequestSchema,
  updateProposedChangeRequestSchema,
  upsertPlaybackProgressRequestSchema,
  uuidSchema,
  type GenerateEpisodeBody,
} from "@story-engine/contracts";
import {
  areRoadmapDependenciesSatisfied,
  type EpisodeAudioProvider,
  type EpisodeConversionService,
  type EpisodeService,
  type GenerationRunService,
  type ReviewApprovalService,
  type StoryArcService,
  type UniverseService,
} from "@story-engine/domain";
import {
  buildGenerationJobId,
  ConflictError,
  InternalError,
  NotFoundError,
  queueNameForWorkflow,
  resolveIdempotencyKey,
} from "@story-engine/shared";
import { asyncHandler } from "../../middleware/async-handler.js";
import { getAuthContext, type createAuthMiddleware } from "../../middleware/auth.js";
import { createRateLimiter } from "../../middleware/rate-limit.js";
import { parseUuidParam, parseWithSchema } from "../../middleware/validate.js";
import type { JobDispatcher } from "../generation-runs/job-dispatcher.js";

const episodeListQuerySchema = paginationQuerySchema.extend({
  storyArcId: uuidSchema.optional(),
});

async function dispatchEpisodeGenerationRun(params: {
  req: Request;
  userId: string;
  episodeId: string;
  body: GenerateEpisodeBody;
  operation: "episode.generate" | "episode.regenerate";
  episodeService: EpisodeService;
  universeService: UniverseService;
  storyArcService: StoryArcService;
  generationRunService: GenerationRunService;
  jobDispatcher: JobDispatcher;
}) {
  const episode = await params.episodeService.getOwnedEpisode(params.userId, params.episodeId);
  const universe = await params.universeService.getOwnedUniverse(params.userId, episode.universeId);
  if (universe.status !== "approved") {
    throw new ConflictError("Universe must be approved before generating an episode.");
  }

  let arc: Awaited<ReturnType<StoryArcService["getOwnedArc"]>> | null = null;
  if (episode.type === "arc_dependent") {
    if (!episode.storyArcId) {
      throw new ConflictError("Arc-dependent episode must reference a story arc.");
    }
    arc = await params.storyArcService.getOwnedArc(params.userId, episode.storyArcId);
    if (arc.status !== "approved" && arc.status !== "active") {
      throw new ConflictError(
        `Story arc must be approved or active before generating episodes (current status: '${arc.status}').`,
      );
    }

    if (episode.roadmapItemId) {
      const roadmap = await params.storyArcService.getRoadmap(params.userId, arc.id);
      const targetItem = roadmap.find((item) => item.id === episode.roadmapItemId);
      if (!targetItem) {
        throw new NotFoundError("Target roadmap item not found in story arc.");
      }
      const depCheck = areRoadmapDependenciesSatisfied(targetItem, roadmap);
      if (!depCheck.satisfied) {
        throw new ConflictError(
          `Roadmap prerequisite episodes (${depCheck.unmetDependencyIds.join(", ")}) must be approved or published first.`,
        );
      }
    }
  }

  const explicitRequestFormat = params.body.outputFormat ?? params.body.format;
  const requestedFormat =
    explicitRequestFormat ??
    (episode.type === "arc_dependent" && arc?.autoGenerationConfig.defaultFormat
      ? arc.autoGenerationConfig.defaultFormat
      : episode.format);

  const fullInput: Record<string, unknown> = {
    universeId: episode.universeId,
    ...(episode.storyArcId ? { storyArcId: episode.storyArcId } : {}),
    ...(episode.roadmapItemId ? { roadmapItemId: episode.roadmapItemId } : {}),
    episodeType: episode.type,
    durationMinutes: params.body.durationMinutes ?? episode.durationMinutes,
    narrationWordsPerMinute: params.body.narrationWordsPerMinute ?? episode.narrationWordsPerMinute,
    format: requestedFormat,
    outputFormat: requestedFormat,
    ...(params.body.narrativeConfig ? { narrativeConfig: params.body.narrativeConfig } : {}),
    prompt: params.body.prompt ?? (episode.synopsis.trim() || episode.title),
    focusCharacterIds: params.body.focusCharacterIds,
    ...(params.body.endingPreference ? { endingPreference: params.body.endingPreference } : {}),
    contentConstraints: params.body.contentConstraints,
  };

  const idempotencyPayload =
    params.operation === "episode.regenerate"
      ? { ...fullInput, currentDraftVersion: episode.currentDraftVersion }
      : fullInput;

  const idempotencyKey = resolveIdempotencyKey({
    explicitKey: params.req.header("idempotency-key") ?? params.body.idempotencyKey,
    userId: params.userId,
    operation: params.operation,
    targetId: episode.id,
    payload: idempotencyPayload,
  });

  const { run, created } = await params.generationRunService.createOrGetRun({
    userId: params.userId,
    universeId: episode.universeId,
    storyArcId: episode.storyArcId,
    episodeId: episode.id,
    workflowType: "episode",
    idempotencyKey,
    input: fullInput,
    promptVersion: "episode.v1",
  });

  let jobId = buildGenerationJobId(run.id, "start");
  const queue = queueNameForWorkflow("episode");
  if (created || run.status === "queued") {
    const dispatched = await params.jobDispatcher.enqueueGenerationJob(
      {
        runId: run.id,
        userId: params.userId,
        workflowType: "episode",
        idempotencyKey: run.idempotencyKey,
        outputFormat: requestedFormat,
        ...(params.body.narrativeConfig ? { narrativeConfig: params.body.narrativeConfig } : {}),
      },
      { jobName: "start" },
    );
    jobId = dispatched.jobId;
  }

  return { run, created, jobId, queue };
}

export function createEpisodesRouter(params: {
  episodeService: EpisodeService;
  episodeConversionService?: EpisodeConversionService;
  universeService?: UniverseService;
  storyArcService?: StoryArcService;
  reviewApprovalService?: ReviewApprovalService;
  generationRunService?: GenerationRunService;
  jobDispatcher?: JobDispatcher;
  ttsProvider?: EpisodeAudioProvider;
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
    "/universes/:universeId/episodes",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const rawBody =
        req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
      const explicitFormatProvided =
        rawBody["format"] !== undefined || rawBody["outputFormat"] !== undefined;
      const input = parseWithSchema(createEpisodeRequestSchema, req.body);
      const episode = await params.episodeService.createEpisode(user.id, universeId, input, {
        explicitFormatProvided,
      });
      res.status(201).json({ data: episode });
    }),
  );

  router.get(
    "/universes/:universeId/episodes",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const query = parseWithSchema(episodeListQuerySchema, req.query);
      const result = await params.episodeService.listByUniverse(user.id, universeId, {
        limit: query.limit,
        cursor: query.cursor,
        ...(query.storyArcId ? { storyArcId: query.storyArcId } : {}),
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
    "/episodes/:episodeId",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      const episode = await params.episodeService.getOwnedEpisode(user.id, episodeId);
      res.status(200).json({ data: episode });
    }),
  );

  router.patch(
    "/episodes/:episodeId",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      const input = parseWithSchema(updateEpisodeDraftRequestSchema, req.body);
      const updated = await params.episodeService.updateEpisodeDraft(user.id, episodeId, input);
      res.status(200).json({ data: updated });
    }),
  );

  router.post(
    "/episodes/:episodeId/generate",
    generationLimiter,
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      const body = parseWithSchema(generateEpisodeBodySchema, req.body ?? {});

      if (
        !params.generationRunService ||
        !params.jobDispatcher ||
        !params.universeService ||
        !params.storyArcService
      ) {
        throw new InternalError("Episode generation pipeline is not configured.");
      }

      const data = await dispatchEpisodeGenerationRun({
        req,
        userId: user.id,
        episodeId,
        body,
        operation: "episode.generate",
        episodeService: params.episodeService,
        universeService: params.universeService,
        storyArcService: params.storyArcService,
        generationRunService: params.generationRunService,
        jobDispatcher: params.jobDispatcher,
      });

      res.status(202).json({ data });
    }),
  );

  router.post(
    "/episodes/:episodeId/regenerate",
    generationLimiter,
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      const body = parseWithSchema(generateEpisodeBodySchema, req.body ?? {});

      if (
        !params.generationRunService ||
        !params.jobDispatcher ||
        !params.universeService ||
        !params.storyArcService
      ) {
        throw new InternalError("Episode regeneration pipeline is not configured.");
      }

      const data = await dispatchEpisodeGenerationRun({
        req,
        userId: user.id,
        episodeId,
        body,
        operation: "episode.regenerate",
        episodeService: params.episodeService,
        universeService: params.universeService,
        storyArcService: params.storyArcService,
        generationRunService: params.generationRunService,
        jobDispatcher: params.jobDispatcher,
      });

      res.status(202).json({ data });
    }),
  );

  router.post(
    "/episodes/:episodeId/publish",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      const input = parseWithSchema(reviewActionRequestSchema, req.body);

      if (!params.reviewApprovalService) {
        throw new InternalError("Episode review and publish service is not configured.");
      }

      const result = await params.reviewApprovalService.publishEpisodeWithReview({
        userId: user.id,
        episodeId,
        input,
      });

      res.status(200).json({ data: result });
    }),
  );

  router.get(
    "/episodes/:episodeId/versions",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      const versions = await params.episodeService.listVersions(user.id, episodeId);
      res.status(200).json({ data: versions });
    }),
  );

  router.get(
    "/episodes/:episodeId/versions/:versionId",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      const versionId = parseUuidParam(req.params["versionId"], "versionId");
      const version = await params.episodeService.getVersion(user.id, episodeId, versionId);
      res.status(200).json({ data: version });
    }),
  );

  router.post(
    "/episodes/:episodeId/versions/convert",
    generationLimiter,
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");

      if (!params.episodeConversionService || !params.jobDispatcher) {
        throw new InternalError(
          "Episode format conversion service or job dispatcher is not configured.",
        );
      }

      const rawBody =
        typeof req.body === "object" && req.body !== null ? { ...(req.body as Record<string, unknown>) } : {};
      if (rawBody["sourceVersionId"] === undefined) {
        const episode = await params.episodeService.getOwnedEpisode(user.id, episodeId);
        if (episode.status !== "published" && episode.status !== "approved") {
          throw new ConflictError(
            `Episode must be approved before generating an alternate format version (current status: '${episode.status}').`,
          );
        }
        if (episode.publishedVersionId) {
          rawBody["sourceVersionId"] = episode.publishedVersionId;
        }
      }

      const body = parseWithSchema(convertEpisodeFormatRequestSchema, rawBody);
      const result = await params.episodeConversionService.requestFormatConversion({
        userId: user.id,
        episodeId,
        input: body,
        explicitIdempotencyKey: req.header("idempotency-key") ?? body.idempotencyKey,
      });

      const resolvedSourceVersionId =
        result.version.sourceVersionId ??
        (typeof result.run.input["sourceVersionId"] === "string"
          ? result.run.input["sourceVersionId"]
          : body.sourceVersionId);
      const resolvedSourceFormat =
        result.version.sourceFormat ??
        (typeof result.run.input["sourceFormat"] === "string"
          ? (result.run.input["sourceFormat"] as typeof body.targetFormat)
          : undefined);

      let jobId = buildGenerationJobId(result.run.id, "convert");
      const queue = queueNameForWorkflow("episode_format_conversion");
      if (result.created || result.run.status === "queued") {
        const dispatched = await params.jobDispatcher.enqueueGenerationJob(
          {
            runId: result.run.id,
            userId: user.id,
            workflowType: "episode_format_conversion",
            jobType: "episode_format_conversion",
            idempotencyKey: result.run.idempotencyKey,
            episodeId,
            sourceVersionId: resolvedSourceVersionId,
            targetVersionId: result.version.id,
            ...(resolvedSourceFormat ? { sourceFormat: resolvedSourceFormat } : {}),
            targetFormat: body.targetFormat,
            outputFormat: body.targetFormat,
            ...(body.narrativeConfig ? { narrativeConfig: body.narrativeConfig } : {}),
          },
          { jobName: "convert" },
        );
        jobId = dispatched.jobId;
      }

      res.status(202).json({
        data: {
          run: result.run,
          version: result.version,
          created: result.created,
          jobId,
          queue,
        },
      });
    }),
  );

  router.post(
    "/episodes/:episodeId/versions/:versionId/review",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      const versionId = parseUuidParam(req.params["versionId"], "versionId");

      if (!params.episodeConversionService) {
        throw new InternalError("Episode format conversion service is not configured.");
      }

      const body = parseWithSchema(reviewEpisodeVersionRequestSchema, req.body ?? {});
      const result = await params.episodeConversionService.reviewConvertedVersion({
        userId: user.id,
        episodeId,
        versionId,
        input: body,
      });

      res.status(200).json({ data: result });
    }),
  );

  router.post(
    "/episodes/:episodeId/versions/:versionId/approve",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      const versionId = parseUuidParam(req.params["versionId"], "versionId");

      if (!params.episodeConversionService) {
        throw new InternalError("Episode format conversion service is not configured.");
      }

      const rawBody =
        typeof req.body === "object" && req.body !== null ? { ...(req.body as Record<string, unknown>) } : {};
      rawBody["decision"] = "approve";
      const body = parseWithSchema(reviewEpisodeVersionRequestSchema, rawBody);
      const result = await params.episodeConversionService.reviewConvertedVersion({
        userId: user.id,
        episodeId,
        versionId,
        input: body,
      });

      res.status(200).json({ data: result });
    }),
  );

  router.post(
    "/episodes/:episodeId/versions/:versionId/reject",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      const versionId = parseUuidParam(req.params["versionId"], "versionId");

      if (!params.episodeConversionService) {
        throw new InternalError("Episode format conversion service is not configured.");
      }

      const rawBody =
        typeof req.body === "object" && req.body !== null ? { ...(req.body as Record<string, unknown>) } : {};
      rawBody["decision"] = "reject";
      const body = parseWithSchema(reviewEpisodeVersionRequestSchema, rawBody);
      const result = await params.episodeConversionService.reviewConvertedVersion({
        userId: user.id,
        episodeId,
        versionId,
        input: body,
      });

      res.status(200).json({ data: result });
    }),
  );

  router.post(
    "/episodes/:episodeId/versions/:versionId/regenerate",
    generationLimiter,
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      const versionId = parseUuidParam(req.params["versionId"], "versionId");

      if (!params.episodeConversionService || !params.jobDispatcher) {
        throw new InternalError(
          "Episode format conversion service or job dispatcher is not configured.",
        );
      }

      const body = parseWithSchema(regenerateEpisodeVersionRequestSchema, req.body ?? {});
      const result = await params.episodeConversionService.regenerateConvertedVersion({
        userId: user.id,
        episodeId,
        versionId,
        input: body,
        explicitIdempotencyKey: req.header("idempotency-key") ?? body.idempotencyKey,
      });

      const resolvedSourceVersionId =
        result.version.sourceVersionId ??
        (typeof result.run.input["sourceVersionId"] === "string"
          ? result.run.input["sourceVersionId"]
          : undefined);
      const parsedSourceFormat = outputFormatSchema.safeParse(
        result.version.sourceFormat ?? result.run.input["sourceFormat"],
      );
      const parsedTargetFormat = canonicalOutputFormatSchema.safeParse(
        result.version.outputFormat ?? result.run.input["targetFormat"],
      );

      let jobId = buildGenerationJobId(result.run.id, "convert");
      const queue = queueNameForWorkflow("episode_format_conversion");
      if (result.created || result.run.status === "queued") {
        const dispatched = await params.jobDispatcher.enqueueGenerationJob(
          {
            runId: result.run.id,
            userId: user.id,
            workflowType: "episode_format_conversion",
            jobType: "episode_format_conversion",
            idempotencyKey: result.run.idempotencyKey,
            episodeId,
            ...(resolvedSourceVersionId ? { sourceVersionId: resolvedSourceVersionId } : {}),
            targetVersionId: result.version.id,
            ...(parsedSourceFormat.success ? { sourceFormat: parsedSourceFormat.data } : {}),
            ...(parsedTargetFormat.success
              ? {
                  targetFormat: parsedTargetFormat.data,
                  outputFormat: parsedTargetFormat.data,
                }
              : {}),
            ...(body.narrativeConfig ? { narrativeConfig: body.narrativeConfig } : {}),
          },
          { jobName: "convert" },
        );
        jobId = dispatched.jobId;
      }

      res.status(202).json({
        data: {
          run: result.run,
          version: result.version,
          created: result.created,
          jobId,
          queue,
        },
      });
    }),
  );

  router.get(
    "/episodes/:episodeId/proposals",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      const versionId =
        typeof req.query["versionId"] === "string"
          ? parseUuidParam(req.query["versionId"], "versionId")
          : undefined;

      if (!params.reviewApprovalService) {
        throw new InternalError("Episode review service is not configured.");
      }

      const proposals = await params.reviewApprovalService.listEpisodeProposals(
        user.id,
        episodeId,
        versionId,
      );
      res.status(200).json({ data: proposals });
    }),
  );

  router.post(
    "/proposed-changes/:changeId/approve",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const changeId = parseUuidParam(req.params["changeId"], "changeId");
      const body = parseWithSchema(reviewProposedChangeActionSchema, req.body ?? {});

      if (!params.reviewApprovalService) {
        throw new InternalError("Episode review service is not configured.");
      }

      const updated = await params.reviewApprovalService.approveProposal(
        user.id,
        changeId,
        body.reviewNote,
      );
      res.status(200).json({ data: updated });
    }),
  );

  router.post(
    "/proposed-changes/:changeId/reject",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const changeId = parseUuidParam(req.params["changeId"], "changeId");
      const body = parseWithSchema(reviewProposedChangeActionSchema, req.body ?? {});

      if (!params.reviewApprovalService) {
        throw new InternalError("Episode review service is not configured.");
      }

      const updated = await params.reviewApprovalService.rejectProposal(
        user.id,
        changeId,
        body.reviewNote,
      );
      res.status(200).json({ data: updated });
    }),
  );

  router.patch(
    "/proposed-changes/:changeId",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const changeId = parseUuidParam(req.params["changeId"], "changeId");
      const body = parseWithSchema(updateProposedChangeRequestSchema, req.body);

      if (!params.reviewApprovalService) {
        throw new InternalError("Episode review service is not configured.");
      }

      const updated = await params.reviewApprovalService.editProposal(user.id, changeId, body);
      res.status(200).json({ data: updated });
    }),
  );

  router.get(
    "/episodes/:episodeId/audio",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      await params.episodeService.getOwnedEpisode(user.id, episodeId);

      const provider = params.ttsProvider;
      if (!provider || !provider.isConfigured()) {
        const unconfigured = ttsAudioStatusSchema.parse({
          configured: false,
          provider: provider?.providerName ?? "none",
          status: "unconfigured",
          segments: [],
        });
        res.status(200).json({ data: unconfigured });
        return;
      }

      const versions = await params.episodeService.listVersions(user.id, episodeId);
      const latestVersion = versions[0];
      const segments =
        latestVersion?.structuredContent.scenes.flatMap((scene) =>
          scene.beats
            .filter((beat) => beat.type === "dialogue" || beat.type === "narration")
            .map((beat) => ({
              sceneId: scene.id,
              beatId: beat.id,
              status: "pending" as const,
            })),
        ) ?? [];

      const configuredStatus = ttsAudioStatusSchema.parse({
        configured: true,
        provider: provider.providerName,
        status: "pending",
        segments,
      });
      res.status(200).json({ data: configuredStatus });
    }),
  );

  router.get(
    "/episodes/:episodeId/playback-progress",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      const versionId =
        typeof req.query["episodeVersionId"] === "string"
          ? parseUuidParam(req.query["episodeVersionId"], "episodeVersionId")
          : undefined;
      const progress = await params.episodeService.getPlaybackProgress(
        user.id,
        episodeId,
        versionId,
      );
      res.status(200).json({ data: progress });
    }),
  );

  router.put(
    "/episodes/:episodeId/playback-progress",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const episodeId = parseUuidParam(req.params["episodeId"], "episodeId");
      const input = parseWithSchema(upsertPlaybackProgressRequestSchema, req.body);
      const progress = await params.episodeService.upsertPlaybackProgress(
        user.id,
        episodeId,
        input,
      );
      res.status(200).json({ data: progress });
    }),
  );

  return router;
}

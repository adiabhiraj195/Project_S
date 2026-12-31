import { Router } from "express";
import { z } from "zod";
import {
  approveCreationArtifactRequestSchema,
  authorizeUniverseCreationRequestSchema,
  createCreationSessionRequestSchema,
  creationSessionModeSchema,
  creationSessionStatusSchema,
  decideChangePlanRequestSchema,
  patchCreationArtifactRequestSchema,
  reviseCreationArtifactRequestSchema,
  selectAlternativeRequestSchema,
  sendCreationMessageRequestSchema,
  undoCreationMutationRequestSchema,
  uuidSchema,
  type CreationArtifactType,
  type CreationProgressEvent,
  type CreationStage,
} from "@story-engine/contracts";
import {
  CreationSessionService,
  isExplicitUniverseAuthorizationText,
  isValidStageTransition,
  mergeCreativeBrief,
  toCreationArtifactDto,
  toCreationMessageDto,
  toCreationSessionDto,
  toUniverseAuthorizationDto,
  type GenerationRunService,
  type UnitOfWork,
} from "@story-engine/domain";
import { ConflictError, ForbiddenError, InternalError, NotFoundError } from "@story-engine/shared";
import { asyncHandler } from "../../middleware/async-handler.js";
import { getAuthContext, type createAuthMiddleware } from "../../middleware/auth.js";
import { createRateLimiter } from "../../middleware/rate-limit.js";
import { parseUuidParam, parseWithSchema } from "../../middleware/validate.js";
import type { JobDispatcher } from "../generation-runs/job-dispatcher.js";

const listSessionsQuerySchema = z.object({
  status: creationSessionStatusSchema.optional(),
  mode: creationSessionModeSchema.optional(),
  universeId: uuidSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

async function dispatchTurnJob(
  jobDispatcher: JobDispatcher | undefined,
  params: {
    sessionId: string;
    userId: string;
    messageId: string;
  },
): Promise<{ jobId: string; queue: string }> {
  if (!jobDispatcher?.enqueueCreationJob) {
    throw new InternalError("Creation orchestration job dispatcher is not configured.");
  }
  return jobDispatcher.enqueueCreationJob({
    sessionId: params.sessionId,
    userId: params.userId,
    messageId: params.messageId,
    action: "process_turn",
    generationRunId: null,
    idempotencyKey: `creation:${params.sessionId}:turn:${params.messageId}`,
  });
}

export function createCreationSessionsRouter(params: {
  uow: UnitOfWork;
  generationRunService: GenerationRunService;
  jobDispatcher?: JobDispatcher;
  generationRateLimitMax?: number;
  authMiddleware: ReturnType<typeof createAuthMiddleware>;
}): Router {
  const router = Router();
  const creationSessionService = new CreationSessionService(params.uow);
  router.use(params.authMiddleware.requireAuth);

  const turnLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: Math.max(120, (params.generationRateLimitMax ?? 60) * 3),
  });

  router.post(
    "/creation-sessions",
    params.authMiddleware.requireCsrf,
    turnLimiter,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const body = parseWithSchema(createCreationSessionRequestSchema, req.body ?? {});
      const created = await creationSessionService.createSession(user.id, body);

      if (created.shouldEnqueueTurn) {
        await dispatchTurnJob(params.jobDispatcher, {
          sessionId: created.session.id,
          userId: user.id,
          messageId: created.initialMessage.id,
        });
      }

      res.status(201).json({
        data: {
          session: toCreationSessionDto(created.session),
          initialMessage: toCreationMessageDto(created.initialMessage),
          jobEnqueued: created.shouldEnqueueTurn,
        },
      });
    }),
  );

  router.get(
    "/creation-sessions",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const query = parseWithSchema(listSessionsQuerySchema, req.query);
      const sessions = await creationSessionService.listSessions(user.id, {
        ...(query.status ? { status: query.status } : {}),
        ...(query.mode ? { mode: query.mode } : {}),
        ...(query.universeId ? { universeId: query.universeId } : {}),
        limit: query.limit,
      });
      res.status(200).json({
        data: sessions.map(toCreationSessionDto),
      });
    }),
  );

  router.get(
    "/creation-sessions/:sessionId",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const detail = await creationSessionService.getSessionDetail(user.id, sessionId);
      res.status(200).json({ data: detail });
    }),
  );

  router.post(
    "/creation-sessions/:sessionId/messages",
    params.authMiddleware.requireCsrf,
    turnLimiter,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const body = parseWithSchema(sendCreationMessageRequestSchema, req.body);

      const result = await creationSessionService.addUserMessage(user.id, sessionId, body);
      if (result.dto.jobEnqueued) {
        await dispatchTurnJob(params.jobDispatcher, {
          sessionId,
          userId: user.id,
          messageId: result.messageEntity.id,
        });
      }

      const statusCode = result.dto.jobEnqueued ? 202 : 200;
      res.status(statusCode).json({ data: result.dto });
    }),
  );

  router.get(
    "/creation-sessions/:sessionId/messages",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const messages = await creationSessionService.listMessages(user.id, sessionId);
      res.status(200).json({ data: messages.map(toCreationMessageDto) });
    }),
  );

  router.get(
    "/creation-sessions/:sessionId/artifacts",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const artifacts = await creationSessionService.listArtifacts(user.id, sessionId);
      res.status(200).json({ data: artifacts.map(toCreationArtifactDto) });
    }),
  );

  router.patch(
    "/creation-sessions/:sessionId/artifacts/:artifactId",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const artifactId = parseUuidParam(req.params["artifactId"], "artifactId");
      const body = parseWithSchema(patchCreationArtifactRequestSchema, req.body);

      const updated = await creationSessionService.patchArtifact(
        user.id,
        sessionId,
        artifactId,
        body,
        { sourceMode: "direct_user" },
      );

      res.status(200).json({
        data: {
          session: toCreationSessionDto(updated.session),
          artifact: toCreationArtifactDto(updated.artifact),
          updatedArtifacts: updated.updatedArtifacts.map(toCreationArtifactDto),
        },
      });
    }),
  );

  router.post(
    "/creation-sessions/:sessionId/artifacts/:artifactId/approve",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const artifactId = parseUuidParam(req.params["artifactId"], "artifactId");
      const body = parseWithSchema(approveCreationArtifactRequestSchema, req.body);

      const prepared = await creationSessionService.prepareApprovalTransition(
        user.id,
        sessionId,
        artifactId,
        body,
      );
      const { session, artifact, resolution } = prepared;

      if (resolution.approvalKind === "universe_section") {
        const result = await params.uow.runInTransaction(async (tx) => {
          const fresh = await tx.creationSessions.findById(session.id);
          if (!fresh) throw new NotFoundError("Creation session not found.");
          for (const type of resolution.artifactsToApprove) {
            const art = await tx.creationArtifacts.findLatestByType(fresh.id, type);
            if (art) {
              await tx.creationArtifacts.updateStatus(art.id, "approved", "Approved by creator");
            }
          }
          const nextArt = resolution.nextActiveArtifactType
            ? await tx.creationArtifacts.findLatestByType(
                fresh.id,
                resolution.nextActiveArtifactType,
              )
            : null;

          const nextSession = await tx.creationSessions.update(
            fresh.id,
            {
              stage: resolution.nextStage,
              ...(nextArt ? { activeArtifactId: nextArt.id } : {}),
            },
            fresh.version,
          );

          await tx.creationMessages.create({
            sessionId: fresh.id,
            role: "assistant",
            messageType: "review_prompt",
            content:
              resolution.nextStage === "character_review"
                ? "World Foundation approved! Next, review your Cast & Character Relationships in the preview panel."
                : "Cast & Relationships approved! Review the final Universe Summary and click Approve & Continue when ready to generate your Story Arc.",
            structuredPayload: {
              stage: resolution.nextStage,
              artifactId: nextArt?.id ?? null,
              artifactType: nextArt?.artifactType ?? null,
            },
          });

          return { nextSession, nextArt };
        });

        res.status(200).json({
          data: {
            session: toCreationSessionDto(result.nextSession),
            artifact: result.nextArt ? toCreationArtifactDto(result.nextArt) : null,
            nextStage: result.nextSession.stage,
            generationRunId: result.nextSession.activeGenerationRunId,
            approvalKind: resolution.approvalKind,
          },
        });
        return;
      }

      if (resolution.approvalKind === "concept") {
        const prepared = await creationSessionService.approveConceptAndPrepareBrief({
          userId: user.id,
          sessionId,
          conceptArtifactId: artifact.id,
          expectedRevision: body.expectedRevision,
          ...(body.comment ? { comment: body.comment } : {}),
        });

        res.status(200).json({
          data: {
            session: toCreationSessionDto(prepared.session),
            artifact: toCreationArtifactDto(prepared.briefArtifact),
            nextStage: prepared.session.stage,
            generationRunId: null,
            approvalKind: resolution.approvalKind,
          },
        });
        return;
      }

      if (!params.jobDispatcher) {
        throw new InternalError("Generation job dispatcher is not configured.");
      }

      if (resolution.approvalKind === "universe_creation_authorize") {
        if (!body.comment || !isExplicitUniverseAuthorizationText(body.comment)) {
          throw new ConflictError(
            "Explicit authorization via POST /creation-sessions/:sessionId/authorize-universe (or an explicit universe authorization statement) is required before building the universe.",
          );
        }
        const artifacts = await creationSessionService.listArtifacts(user.id, sessionId);
        const conceptArtifact = artifacts.find((a) => a.artifactType === "story_concept");
        if (!conceptArtifact) {
          throw new NotFoundError("Story Concept artifact not found.");
        }
        const authResult = await creationSessionService.authorizeUniverseCreation({
          userId: user.id,
          sessionId,
          expectedConceptRevision: conceptArtifact.revision,
          expectedBriefRevision: artifact.revision,
          explicitAuthorization: true,
          authorizationMethod: "natural_language",
          authorizationText: body.comment,
        });

        if (authResult.shouldEnqueue) {
          const dispatched = await params.jobDispatcher.enqueueGenerationJob(
            {
              runId: authResult.run.id,
              userId: user.id,
              workflowType: "universe",
              idempotencyKey: authResult.run.idempotencyKey,
            },
            { jobName: "start" },
          );
          if (authResult.authorization) {
            await creationSessionService.recordUniverseDispatchJobId(
              authResult.authorization.id,
              dispatched.jobId,
            );
          }
        }

        res.status(authResult.deduplicated ? 200 : 202).json({
          data: {
            session: toCreationSessionDto(authResult.session),
            artifact: toCreationArtifactDto(artifact),
            nextStage: authResult.session.stage,
            generationRunId: authResult.run.id,
            universeId: authResult.universeId,
            approvalKind: resolution.approvalKind,
            deduplicated: authResult.deduplicated,
          },
        });
        return;
      }

      if (resolution.approvalKind === "universe_final") {
        const universeId = session.universeId;
        const activeGenerationRunId = session.activeGenerationRunId;
        if (!universeId || !activeGenerationRunId) {
          throw new ConflictError("Universe workflow run is missing for this session.");
        }
        const universe = await params.uow.runInTransaction((tx) =>
          tx.universes.findById(universeId),
        );
        if (!universe) throw new NotFoundError("Universe not found.");

        const validatedRun = await params.generationRunService.validateReviewPreconditions(
          user.id,
          activeGenerationRunId,
          {
            draftVersion: universe.currentVersion,
            decision: "approve",
            approvedProposalIds: [],
            rejectedProposalIds: [],
            intentionalWarningNotes: {},
            ...(body.comment ? { comment: body.comment } : {}),
          },
        );

        const nextSession = await params.uow.runInTransaction(async (tx) => {
          const fresh = await tx.creationSessions.findById(session.id);
          if (!fresh) throw new NotFoundError("Creation session not found.");
          const updated = await tx.creationSessions.update(
            fresh.id,
            { stage: "universe_approval" },
            fresh.version,
          );
          await tx.creationMessages.create({
            sessionId: fresh.id,
            role: "assistant",
            messageType: "status",
            content: "Approving canonical Universe and preparing automatic Story Arc generation...",
          });
          return updated;
        });

        await params.jobDispatcher.enqueueGenerationJob(
          {
            runId: validatedRun.id,
            userId: user.id,
            workflowType: "universe",
            idempotencyKey: validatedRun.idempotencyKey,
          },
          {
            jobName: "resume",
            resumeData: {
              decision: "approve",
              userId: user.id,
              expectedVersion: universe.currentVersion,
              ...(body.comment ? { reason: body.comment } : {}),
            },
          },
        );

        res.status(202).json({
          data: {
            session: toCreationSessionDto(nextSession),
            artifact: toCreationArtifactDto(artifact),
            nextStage: nextSession.stage,
            generationRunId: validatedRun.id,
            approvalKind: resolution.approvalKind,
          },
        });
        return;
      }

      if (resolution.approvalKind === "arc_final") {
        const storyArcId = session.storyArcId;
        const activeGenerationRunId = session.activeGenerationRunId;
        if (!storyArcId || !activeGenerationRunId) {
          throw new ConflictError("Story arc workflow run is missing for this session.");
        }
        const arc = await params.uow.runInTransaction((tx) => tx.storyArcs.findById(storyArcId));
        if (!arc) throw new NotFoundError("Story arc not found.");

        const validatedRun = await params.generationRunService.validateReviewPreconditions(
          user.id,
          activeGenerationRunId,
          {
            draftVersion: arc.currentVersion,
            decision: "approve",
            approvedProposalIds: [],
            rejectedProposalIds: [],
            intentionalWarningNotes: {},
            ...(body.comment ? { comment: body.comment } : {}),
          },
        );

        const nextSession = await params.uow.runInTransaction(async (tx) => {
          const fresh = await tx.creationSessions.findById(session.id);
          if (!fresh) throw new NotFoundError("Creation session not found.");
          const updatedBrief = mergeCreativeBrief(fresh.briefSummary, {
            ...(body.episodeFormat ? { requestedFormat: body.episodeFormat } : {}),
            ...(body.episodeDurationMinutes
              ? { requestedDurationMinutes: body.episodeDurationMinutes }
              : {}),
          });
          const resolvedArcDefaultFormat =
            body.episodeFormat ??
            (arc.autoGenerationConfig.defaultFormat === null
              ? fresh.briefSummary.requestedFormat
              : null);
          if (
            resolvedArcDefaultFormat &&
            arc.autoGenerationConfig.defaultFormat !== resolvedArcDefaultFormat
          ) {
            const updatedArc = await tx.storyArcs.updateWithVersion(arc.id, arc.currentVersion, {
              autoGenerationConfig: {
                ...arc.autoGenerationConfig,
                defaultFormat: resolvedArcDefaultFormat,
              },
            });
            if (!updatedArc) {
              throw new ConflictError("Story arc draft version is stale.", "STALE_VERSION");
            }
          }
          const updated = await tx.creationSessions.update(
            fresh.id,
            {
              stage: "arc_approval",
              briefSummary: updatedBrief,
            },
            fresh.version,
          );
          await tx.creationMessages.create({
            sessionId: fresh.id,
            role: "assistant",
            messageType: "status",
            content:
              "Approving Story Arc & Roadmap — Episode 1 will start generating automatically next...",
          });
          return updated;
        });

        await params.jobDispatcher.enqueueGenerationJob(
          {
            runId: validatedRun.id,
            userId: user.id,
            workflowType: "arc",
            idempotencyKey: validatedRun.idempotencyKey,
          },
          {
            jobName: "resume",
            resumeData: {
              decision: "approve",
              userId: user.id,
              expectedVersion: arc.currentVersion,
              ...(body.comment ? { reason: body.comment } : {}),
            },
          },
        );

        res.status(202).json({
          data: {
            session: toCreationSessionDto(nextSession),
            artifact: toCreationArtifactDto(artifact),
            nextStage: nextSession.stage,
            generationRunId: validatedRun.id,
            approvalKind: resolution.approvalKind,
          },
        });
        return;
      }

      // episode_final
      const episodeId = session.episodeId;
      const activeGenerationRunId = session.activeGenerationRunId;
      if (!episodeId || !activeGenerationRunId) {
        throw new ConflictError("Episode generation run is missing for this session.");
      }
      const episode = await params.uow.runInTransaction((tx) => tx.episodes.findById(episodeId));
      if (!episode) throw new NotFoundError("Episode not found.");

      const reviewPayload = {
        draftVersion: episode.currentDraftVersion,
        decision: "approve" as const,
        approvedProposalIds: body.approvedProposalIds,
        rejectedProposalIds: body.rejectedProposalIds,
        intentionalWarningNotes: body.intentionalWarningNotes,
        ...(body.comment ? { comment: body.comment } : {}),
      };

      const validatedRun = await params.generationRunService.validateReviewPreconditions(
        user.id,
        activeGenerationRunId,
        reviewPayload,
      );

      const nextSession = await params.uow.runInTransaction(async (tx) => {
        const fresh = await tx.creationSessions.findById(session.id);
        if (!fresh) throw new NotFoundError("Creation session not found.");
        const updated = await tx.creationSessions.update(
          fresh.id,
          { stage: "episode_approval" },
          fresh.version,
        );
        await tx.creationMessages.create({
          sessionId: fresh.id,
          role: "assistant",
          messageType: "status",
          content: `Approving Episode draft (${body.approvedProposalIds.length} selected memory proposals) and publishing...`,
        });
        return updated;
      });

      await params.jobDispatcher.enqueueGenerationJob(
        {
          runId: validatedRun.id,
          userId: user.id,
          workflowType: "episode",
          idempotencyKey: validatedRun.idempotencyKey,
        },
        {
          jobName: "resume",
          resumeData: {
            decision: "approve",
            userId: user.id,
            expectedVersion: episode.currentDraftVersion,
            approvedProposalIds: body.approvedProposalIds,
            rejectedProposalIds: body.rejectedProposalIds,
            intentionalWarningNotes: body.intentionalWarningNotes,
            ...(body.comment ? { comment: body.comment } : {}),
          },
        },
      );

      res.status(202).json({
        data: {
          session: toCreationSessionDto(nextSession),
          artifact: toCreationArtifactDto(artifact),
          nextStage: nextSession.stage,
          generationRunId: validatedRun.id,
          approvalKind: resolution.approvalKind,
        },
      });
    }),
  );

  router.post(
    "/creation-sessions/:sessionId/artifacts/:artifactId/revise",
    params.authMiddleware.requireCsrf,
    turnLimiter,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const artifactId = parseUuidParam(req.params["artifactId"], "artifactId");
      const body = parseWithSchema(reviseCreationArtifactRequestSchema, req.body);

      const checked = await params.uow.runInTransaction(async (tx) => {
        const session = await tx.creationSessions.findById(sessionId);
        if (!session) throw new NotFoundError("Creation session was not found.");
        if (session.userId !== user.id) {
          throw new ForbiddenError("You do not have permission to revise this session.");
        }
        const artifact = await tx.creationArtifacts.findById(artifactId);
        if (!artifact || artifact.sessionId !== session.id) {
          throw new NotFoundError("Creation artifact not found.");
        }
        if (body.expectedRevision !== undefined && artifact.revision !== body.expectedRevision) {
          throw new ConflictError(
            `Artifact revision mismatch (expected ${body.expectedRevision}, actual ${artifact.revision}).`,
            "STALE_VERSION",
          );
        }

        if (body.goBackToStage) {
          if (!isValidStageTransition(session.stage, body.goBackToStage)) {
            throw new ConflictError(
              `Cannot move back from '${session.stage}' to '${body.goBackToStage}'.`,
            );
          }
          const stageArtifactMap: Partial<Record<CreationStage, CreationArtifactType>> = {
            concept_review: "story_concept",
            universe_creation_confirmation: "universe_creation_brief",
            world_foundation_review: "world_foundation",
            character_review: "character_collection",
            universe_review: "universe_summary",
            arc_review: "story_arc",
            episode_review: "episode_draft",
          };
          const targetType = stageArtifactMap[body.goBackToStage];
          const targetArt = targetType
            ? await tx.creationArtifacts.findLatestByType(session.id, targetType)
            : null;
          const nextSession = await tx.creationSessions.update(
            session.id,
            {
              stage: body.goBackToStage,
              ...(targetArt ? { activeArtifactId: targetArt.id } : {}),
            },
            session.version,
          );
          await tx.creationMessages.create({
            sessionId: session.id,
            role: "assistant",
            messageType: "review_prompt",
            content: `Switched back to **${body.goBackToStage.replace(/_/g, " ")}**. Share what you want to adjust.`,
          });
          return { mode: "go_back" as const, nextSession, targetArt };
        }

        return { mode: "revise" as const, session, artifact };
      });

      if (checked.mode === "go_back") {
        res.status(200).json({
          data: {
            session: toCreationSessionDto(checked.nextSession),
            artifact: checked.targetArt ? toCreationArtifactDto(checked.targetArt) : null,
            jobEnqueued: false,
          },
        });
        return;
      }

      const combinedPrompt = [
        body.requestAlternatives ? "[REQUEST_ALTERNATIVES]" : "",
        body.targetSection ? `[Section: ${body.targetSection}]` : "",
        body.targetItemId ? `[Item: ${body.targetItemId}]` : "",
        body.feedback,
      ]
        .filter(Boolean)
        .join(" ");

      const messageResult = await creationSessionService.addUserMessage(user.id, sessionId, {
        content: combinedPrompt,
        ...(body.clientMessageId ? { clientMessageId: body.clientMessageId } : {}),
      });

      if (messageResult.dto.jobEnqueued) {
        await dispatchTurnJob(params.jobDispatcher, {
          sessionId,
          userId: user.id,
          messageId: messageResult.messageEntity.id,
        });
      }

      res.status(messageResult.dto.jobEnqueued ? 202 : 200).json({
        data: messageResult.dto,
      });
    }),
  );

  router.post(
    "/creation-sessions/:sessionId/authorize-universe",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const body = parseWithSchema(authorizeUniverseCreationRequestSchema, req.body);

      if (!params.jobDispatcher) {
        throw new InternalError("Generation job dispatcher is not configured.");
      }

      const result = await creationSessionService.authorizeUniverseCreation({
        userId: user.id,
        sessionId,
        expectedConceptRevision: body.expectedConceptRevision,
        expectedBriefRevision: body.expectedBriefRevision,
        explicitAuthorization: body.confirmBuild,
        authorizationMethod: "button",
        ...(body.comment ? { authorizationText: body.comment } : {}),
        ...(body.idempotencyKey ? { idempotencyKey: body.idempotencyKey } : {}),
      });

      if (result.shouldEnqueue) {
        const dispatched = await params.jobDispatcher.enqueueGenerationJob(
          {
            runId: result.run.id,
            userId: user.id,
            workflowType: "universe",
            idempotencyKey: result.run.idempotencyKey,
          },
          { jobName: "start" },
        );
        if (result.authorization) {
          await creationSessionService.recordUniverseDispatchJobId(
            result.authorization.id,
            dispatched.jobId,
          );
        }
      }

      res.status(result.deduplicated ? 200 : 202).json({
        data: {
          session: toCreationSessionDto(result.session),
          authorization: result.authorization
            ? toUniverseAuthorizationDto(result.authorization)
            : null,
          universeId: result.universeId,
          generationRunId: result.run.id,
          deduplicated: result.deduplicated,
        },
      });
    }),
  );

  router.post(
    "/creation-sessions/:sessionId/change-plans/:planId/approve",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const planId = parseUuidParam(req.params["planId"], "planId");
      const body = parseWithSchema(decideChangePlanRequestSchema, req.body ?? {});

      const approvedPlan = await creationSessionService.approveChangePlan(
        user.id,
        sessionId,
        planId,
        body,
      );

      let jobEnqueued = false;
      if (params.jobDispatcher?.enqueueCreationJob) {
        await params.jobDispatcher.enqueueCreationJob({
          sessionId,
          userId: user.id,
          messageId: null,
          changePlanId: approvedPlan.id,
          generationRunId: null,
          action: "execute_change_plan",
          idempotencyKey: `creation:${sessionId}:plan:${approvedPlan.id}:execute`,
        });
        jobEnqueued = true;
      }

      res.status(jobEnqueued ? 202 : 200).json({
        data: {
          changePlan: approvedPlan,
          jobEnqueued,
        },
      });
    }),
  );

  router.post(
    "/creation-sessions/:sessionId/change-plans/:planId/reject",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const planId = parseUuidParam(req.params["planId"], "planId");
      const body = parseWithSchema(decideChangePlanRequestSchema, req.body ?? {});

      const rejectedPlan = await creationSessionService.rejectChangePlan(
        user.id,
        sessionId,
        planId,
        body,
      );

      res.status(200).json({
        data: {
          changePlan: rejectedPlan,
        },
      });
    }),
  );

  router.post(
    "/creation-sessions/:sessionId/pause",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const paused = await creationSessionService.pauseSession(user.id, sessionId);
      res.status(200).json({
        data: {
          session: toCreationSessionDto(paused.session),
          message: toCreationMessageDto(paused.systemMessage),
        },
      });
    }),
  );

  router.post(
    "/creation-sessions/:sessionId/resume",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const resumed = await creationSessionService.resumeSession(user.id, sessionId);

      if (resumed.session.activeGenerationRunId && params.jobDispatcher?.enqueueCreationJob) {
        await params.jobDispatcher.enqueueCreationJob({
          sessionId: resumed.session.id,
          userId: user.id,
          messageId: null,
          action: "sync_workflow",
          generationRunId: resumed.session.activeGenerationRunId,
          idempotencyKey: `creation:${resumed.session.id}:sync:${Date.now()}`,
        });
      }

      res.status(200).json({
        data: {
          session: toCreationSessionDto(resumed.session),
          message: toCreationMessageDto(resumed.systemMessage),
        },
      });
    }),
  );

  router.get(
    "/creation-sessions/:sessionId/progress",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const progress = await creationSessionService.getProgress(user.id, sessionId);
      res.status(200).json({ data: progress });
    }),
  );

  router.get(
    "/creation-sessions/:sessionId/events",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");

      // Validate ownership upfront before switching headers to SSE
      const initial = await creationSessionService.getProgress(user.id, sessionId);

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders();

      const writeEvent = (eventName: string, payload: CreationProgressEvent) => {
        if (res.writableEnded || res.destroyed) return;
        res.write(`event: ${eventName}\n`);
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      };

      writeEvent("progress", initial);

      let lastFingerprint = JSON.stringify(initial);
      let ticks = 0;

      const timer = setInterval(() => {
        ticks += 1;
        void creationSessionService
          .getProgress(user.id, sessionId)
          .then((nextProgress) => {
            if (res.writableEnded || res.destroyed) return;
            const fp = JSON.stringify(nextProgress);
            if (fp !== lastFingerprint) {
              lastFingerprint = fp;
              writeEvent("progress", nextProgress);
            } else if (ticks % 15 === 0) {
              res.write(": keepalive\n\n");
            }
          })
          .catch(() => {
            if (!res.writableEnded && !res.destroyed) {
              res.end();
            }
          });
      }, 1000);

      req.on("close", () => {
        clearInterval(timer);
        if (!res.writableEnded) {
          res.end();
        }
      });
    }),
  );

  router.post(
    "/creation-sessions/:sessionId/alternatives/select",
    params.authMiddleware.requireCsrf,
    turnLimiter,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const body = parseWithSchema(selectAlternativeRequestSchema, req.body);

      const resolved = await creationSessionService.resolveAlternativeSelection({
        userId: user.id,
        sessionId,
        request: body,
      });

      const result = await creationSessionService.addUserMessage(user.id, sessionId, {
        content: `Apply option "${resolved.alternative.title}"`,
        ...(body.clientMessageId ? { clientMessageId: body.clientMessageId } : {}),
        selectedAlternative: {
          alternativeSetId: resolved.alternativeSet.id,
          alternativeId: resolved.alternative.id,
          expectedRevision: resolved.activeArtifact.revision,
        },
      });

      if (result.dto.jobEnqueued) {
        await dispatchTurnJob(params.jobDispatcher, {
          sessionId,
          userId: user.id,
          messageId: result.messageEntity.id,
        });
      }

      const statusCode = result.dto.jobEnqueued ? 202 : 200;
      res.status(statusCode).json({ data: result.dto });
    }),
  );

  router.post(
    "/creation-sessions/:sessionId/undo",
    params.authMiddleware.requireCsrf,
    turnLimiter,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const sessionId = parseUuidParam(req.params["sessionId"], "sessionId");
      const body = parseWithSchema(undoCreationMutationRequestSchema, req.body ?? {});

      const outcome = await creationSessionService.undoLastArtifactMutation({
        userId: user.id,
        sessionId,
        request: body,
      });

      if (!outcome.undone) {
        if (outcome.reason === "requires_confirmation") {
          throw new ConflictError(
            "This concept revision has already been approved or locked for downstream creation. Pass confirmApprovedOverride=true to roll it back.",
          );
        }
        throw new ConflictError("There is no previous revision available to undo.");
      }

      const restoredArtifact = outcome.restoredArtifact;
      if (!outcome.idempotentReplay && restoredArtifact) {
        const msgText = `Undid revision ${outcome.revertedRevision} and restored **${restoredArtifact.title}** back to its revision ${outcome.targetRevision} state (saved as revision ${restoredArtifact.revision}).`;
        await params.uow.runInTransaction(async (tx) => {
          await tx.creationMessages.create({
            sessionId: outcome.session.id,
            role: "assistant",
            messageType: "review_prompt",
            content: msgText,
            structuredPayload: {
              artifactId: restoredArtifact.id,
              artifactType: restoredArtifact.artifactType,
              revision: restoredArtifact.revision,
              undoResult: {
                undone: true,
                revertedRevision: outcome.revertedRevision,
                restoredFromRevision: outcome.targetRevision,
                newRevision: restoredArtifact.revision,
              },
            },
          });
        });
      }

      res.status(200).json({
        data: {
          undone: outcome.undone,
          idempotentReplay: outcome.idempotentReplay ?? false,
          session: toCreationSessionDto(outcome.session),
          restoredArtifact: outcome.restoredArtifact
            ? toCreationArtifactDto(outcome.restoredArtifact)
            : null,
          revertedRevision: outcome.revertedRevision ?? null,
          targetRevision: outcome.targetRevision ?? null,
          consistencyResult: outcome.consistencyResult ?? null,
        },
      });
    }),
  );

  return router;
}

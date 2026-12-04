import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import {
  approveCreationArtifactRequestSchema,
  createCreationSessionRequestSchema,
  creationSessionModeSchema,
  creationSessionStatusSchema,
  patchCreationArtifactRequestSchema,
  reviseCreationArtifactRequestSchema,
  sendCreationMessageRequestSchema,
  storyConceptArtifactSchema,
  universeCreationInputSchema,
  uuidSchema,
  type CreationArtifactType,
  type CreationProgressEvent,
  type CreationStage,
  type UniverseCreationInput,
} from "@story-engine/contracts";
import {
  CreationSessionService,
  isValidStageTransition,
  mergeCreativeBrief,
  toCreationArtifactDto,
  toCreationMessageDto,
  toCreationSessionDto,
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

function buildSlugBase(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return cleaned || "story-universe";
}

function compileUniverseInputFromConcept(
  conceptContent: Record<string, unknown>,
  brief: ReturnType<typeof mergeCreativeBrief>,
  idempotencyKey: string,
): UniverseCreationInput {
  const concept = storyConceptArtifactSchema.parse(conceptContent);
  const constraintsSuffix =
    brief.userConstraints.length > 0
      ? ` User constraints: ${brief.userConstraints.slice(0, 6).join("; ")}.`
      : "";
  return universeCreationInputSchema.parse({
    name: concept.title,
    concept:
      `${concept.premise}\nSetting: ${concept.settingHook}\nProtagonist: ${concept.protagonistHook}\nCentral Conflict: ${concept.centralConflict}.${constraintsSuffix}`.slice(
        0,
        4900,
      ),
    genre: concept.genre || brief.genre || "Speculative Mystery",
    subgenres: concept.subgenres.length > 0 ? concept.subgenres : brief.subgenres,
    tone: concept.tone || brief.tone || "Atmospheric and suspenseful",
    targetAudience: concept.targetAudience || brief.targetAudience || "Adult",
    contentBoundaries: concept.contentBoundaries,
    inspiration: brief.themes.length > 0 ? `Themes: ${brief.themes.join(", ")}` : undefined,
    idempotencyKey,
  });
}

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

      if (!params.jobDispatcher) {
        throw new InternalError("Generation job dispatcher is not configured.");
      }

      if (resolution.approvalKind === "concept") {
        const concept = storyConceptArtifactSchema.parse(artifact.content);
        const idempotencyKey = `creation:${session.id}:universe:r${artifact.revision}`;
        const universeInput = compileUniverseInputFromConcept(
          artifact.content,
          session.briefSummary,
          idempotencyKey,
        );

        const txResult = await params.uow.runInTransaction(async (tx) => {
          const fresh = await tx.creationSessions.findById(session.id);
          if (!fresh) throw new NotFoundError("Creation session not found.");

          const existingRun = await tx.generationRuns.findByIdempotencyKey(idempotencyKey);
          if (existingRun) {
            await tx.creationArtifacts.updateStatus(artifact.id, "approved", "Concept approved");
            const nextSession = await tx.creationSessions.update(
              fresh.id,
              {
                stage: "universe_building",
                universeId: existingRun.universeId,
                activeGenerationRunId: existingRun.id,
              },
              fresh.version,
            );
            return {
              nextSession,
              run: existingRun,
              shouldEnqueue: existingRun.status === "queued",
            };
          }

          const universe = await tx.universes.create({
            ownerId: user.id,
            name: concept.title,
            slug: `${buildSlugBase(concept.title)}-${randomUUID().slice(0, 6)}`,
            description: concept.logline,
            premise: concept.premise,
            genre: concept.genre,
            subgenres: concept.subgenres,
            tone: concept.tone,
            targetAudience: concept.targetAudience,
            contentBoundaries: concept.contentBoundaries,
            worldOverview: concept.settingHook,
            geographySummary: concept.settingHook,
            historyAndTimeline: { summary: "Pending generation", eras: [] },
            societyAndCulture: "Pending generation",
            factions: [],
            powerOrTechSystems: { overview: "Pending generation", limitations: [], costs: [] },
            centralConflicts: [concept.centralConflict],
            centralMysteries: [],
            status: "draft",
            currentVersion: 1,
            isSample: false,
          });

          const run = await tx.generationRuns.create({
            userId: user.id,
            universeId: universe.id,
            storyArcId: null,
            episodeId: null,
            workflowType: "universe",
            status: "queued",
            idempotencyKey,
            currentNode: null,
            input: universeInput,
            result: null,
            error: null,
            threadId: `run-${randomUUID()}`,
            checkpointRef: null,
            promptVersion: "universe.v1",
            modelMetadata: {},
            usage: null,
            startedAt: null,
            completedAt: null,
          });

          await tx.creationArtifacts.updateStatus(
            artifact.id,
            "approved",
            body.comment?.trim() || "Concept approved",
          );

          const nextSession = await tx.creationSessions.update(
            fresh.id,
            {
              title: concept.title,
              universeId: universe.id,
              stage: "universe_building",
              activeGenerationRunId: run.id,
              briefSummary: mergeCreativeBrief(fresh.briefSummary, {
                titleHint: concept.title,
                premise: concept.premise,
                genre: concept.genre,
                tone: concept.tone,
                targetAudience: concept.targetAudience,
                contentBoundaries: concept.contentBoundaries,
                centralConflict: concept.centralConflict,
                requestedFormat: concept.targetFormat,
                requestedDurationMinutes: concept.targetDurationMinutes,
              }),
            },
            fresh.version,
          );

          await tx.creationMessages.create({
            sessionId: fresh.id,
            role: "assistant",
            messageType: "status",
            content: `Concept approved for **${concept.title}**. Building your Universe Bible, rules, locations, and cast...`,
            structuredPayload: { generationRunId: run.id, universeId: universe.id },
          });

          await tx.creationAnalytics.record({
            sessionId: fresh.id,
            userId: user.id,
            eventName: "concept_approved",
            stage: "concept_review",
            artifactType: "story_concept",
            metadata: { revision: artifact.revision },
          });
          await tx.creationAnalytics.record({
            sessionId: fresh.id,
            userId: user.id,
            eventName: "universe_workflow_started",
            stage: "universe_building",
            metadata: { generationRunId: run.id, universeId: universe.id },
          });

          return { nextSession, run, shouldEnqueue: true };
        });

        if (txResult.shouldEnqueue) {
          await params.jobDispatcher.enqueueGenerationJob(
            {
              runId: txResult.run.id,
              userId: user.id,
              workflowType: "universe",
              idempotencyKey: txResult.run.idempotencyKey,
            },
            { jobName: "start" },
          );
        }

        res.status(202).json({
          data: {
            session: toCreationSessionDto(txResult.nextSession),
            artifact: toCreationArtifactDto(artifact),
            nextStage: txResult.nextSession.stage,
            generationRunId: txResult.run.id,
            approvalKind: resolution.approvalKind,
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

  return router;
}

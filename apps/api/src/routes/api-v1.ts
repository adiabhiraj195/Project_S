import { Router } from "express";
import {
  EpisodeConversionService,
  GenerationRunService,
  NOOP_EPISODE_AUDIO_PROVIDER,
  ReviewApprovalService,
  type EpisodeAudioProvider,
  type EpisodeService,
  type RepositoryRegistry,
  type StoryArcService,
  type UnitOfWork,
  type UniverseService,
} from "@story-engine/domain";
import { createAuthMiddleware } from "../middleware/auth.js";
import { AuthService } from "../modules/auth/auth-service.js";
import { createAuthRouter } from "../modules/auth/routes.js";
import { createCharactersAndRelationshipsRouter } from "../modules/characters/routes.js";
import { createCreationSessionsRouter } from "../modules/creation-sessions/routes.js";
import { createEpisodesRouter } from "../modules/episodes/routes.js";
import type { JobDispatcher } from "../modules/generation-runs/job-dispatcher.js";
import { createGenerationRunsRouter } from "../modules/generation-runs/routes.js";
import { createStoryArcsRouter } from "../modules/story-arcs/routes.js";
import { createUniversesRouter } from "../modules/universes/routes.js";

export interface ApiV1Dependencies {
  repos: RepositoryRegistry;
  uow: UnitOfWork;
  universeService: UniverseService;
  storyArcService: StoryArcService;
  episodeService: EpisodeService;
  episodeConversionService?: EpisodeConversionService;
  reviewApprovalService?: ReviewApprovalService;
  generationRunService?: GenerationRunService;
  jobDispatcher?: JobDispatcher;
  ttsProvider?: EpisodeAudioProvider;
  corsOrigin: string;
  cookieSecure: boolean;
  sessionTtlHours: number;
  authRateLimitMax?: number;
  generationRateLimitMax?: number;
}

export function createApiV1Router(deps: ApiV1Dependencies): Router {
  const router = Router();

  const authService = new AuthService(deps.repos, deps.uow, deps.sessionTtlHours);
  const generationRunService =
    deps.generationRunService ?? new GenerationRunService(deps.repos, deps.uow);
  const reviewApprovalService =
    deps.reviewApprovalService ?? new ReviewApprovalService(deps.repos, deps.uow);
  const episodeConversionService =
    deps.episodeConversionService ?? new EpisodeConversionService(deps.repos, deps.uow);
  const ttsProvider = deps.ttsProvider ?? NOOP_EPISODE_AUDIO_PROVIDER;
  const allowedOrigins = deps.corsOrigin.split(",").map((origin) => origin.trim());
  const authMiddleware = createAuthMiddleware(authService, allowedOrigins);

  router.use(
    "/auth",
    createAuthRouter({
      authService,
      authMiddleware,
      cookieSecure: deps.cookieSecure,
      sessionTtlHours: deps.sessionTtlHours,
      ...(deps.authRateLimitMax !== undefined ? { authRateLimitMax: deps.authRateLimitMax } : {}),
    }),
  );

  router.use(
    "/universes",
    createUniversesRouter({
      universeService: deps.universeService,
      generationRunService,
      ...(deps.jobDispatcher ? { jobDispatcher: deps.jobDispatcher } : {}),
      ...(deps.generationRateLimitMax !== undefined
        ? { generationRateLimitMax: deps.generationRateLimitMax }
        : {}),
      authMiddleware,
    }),
  );

  router.use(
    createCharactersAndRelationshipsRouter({
      universeService: deps.universeService,
      authMiddleware,
    }),
  );

  router.use(
    createStoryArcsRouter({
      storyArcService: deps.storyArcService,
      universeService: deps.universeService,
      generationRunService,
      ...(deps.jobDispatcher ? { jobDispatcher: deps.jobDispatcher } : {}),
      ...(deps.generationRateLimitMax !== undefined
        ? { generationRateLimitMax: deps.generationRateLimitMax }
        : {}),
      authMiddleware,
    }),
  );

  router.use(
    createEpisodesRouter({
      episodeService: deps.episodeService,
      episodeConversionService,
      universeService: deps.universeService,
      storyArcService: deps.storyArcService,
      reviewApprovalService,
      generationRunService,
      ttsProvider,
      ...(deps.jobDispatcher ? { jobDispatcher: deps.jobDispatcher } : {}),
      ...(deps.generationRateLimitMax !== undefined
        ? { generationRateLimitMax: deps.generationRateLimitMax }
        : {}),
      authMiddleware,
    }),
  );

  router.use(
    createGenerationRunsRouter({
      generationRunService,
      ...(deps.jobDispatcher ? { jobDispatcher: deps.jobDispatcher } : {}),
      authMiddleware,
    }),
  );

  router.use(
    createCreationSessionsRouter({
      uow: deps.uow,
      generationRunService,
      ...(deps.jobDispatcher ? { jobDispatcher: deps.jobDispatcher } : {}),
      ...(deps.generationRateLimitMax !== undefined
        ? { generationRateLimitMax: deps.generationRateLimitMax }
        : {}),
      authMiddleware,
    }),
  );

  return router;
}

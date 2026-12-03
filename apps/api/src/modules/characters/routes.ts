import { Router } from "express";
import {
  createCharacterRequestSchema,
  createRelationshipRequestSchema,
  paginationQuerySchema,
  updateCharacterRequestSchema,
  updateRelationshipRequestSchema,
} from "@story-engine/contracts";
import type { UniverseService } from "@story-engine/domain";
import { asyncHandler } from "../../middleware/async-handler.js";
import { getAuthContext, type createAuthMiddleware } from "../../middleware/auth.js";
import { parseUuidParam, parseWithSchema } from "../../middleware/validate.js";

export function createCharactersAndRelationshipsRouter(params: {
  universeService: UniverseService;
  authMiddleware: ReturnType<typeof createAuthMiddleware>;
}): Router {
  const router = Router();
  router.use(params.authMiddleware.requireAuth);

  router.get(
    "/universes/:universeId/characters",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const pagination = parseWithSchema(paginationQuerySchema, req.query);
      const result = await params.universeService.listCharacters(user.id, universeId, pagination);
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
    "/universes/:universeId/characters",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const input = parseWithSchema(createCharacterRequestSchema, req.body);
      const character = await params.universeService.createCharacter(user.id, universeId, input);
      res.status(201).json({ data: character });
    }),
  );

  router.get(
    "/characters/:characterId",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const characterId = parseUuidParam(req.params["characterId"], "characterId");
      const character = await params.universeService.getCharacter(user.id, characterId);
      res.status(200).json({ data: character });
    }),
  );

  router.patch(
    "/characters/:characterId",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const characterId = parseUuidParam(req.params["characterId"], "characterId");
      const input = parseWithSchema(updateCharacterRequestSchema, req.body);
      const updated = await params.universeService.updateCharacter(user.id, characterId, input);
      res.status(200).json({ data: updated });
    }),
  );

  router.get(
    "/universes/:universeId/relationships",
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const pagination = parseWithSchema(paginationQuerySchema, req.query);
      const result = await params.universeService.listRelationships(
        user.id,
        universeId,
        pagination,
      );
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
    "/universes/:universeId/relationships",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const universeId = parseUuidParam(req.params["universeId"], "universeId");
      const input = parseWithSchema(createRelationshipRequestSchema, req.body);
      const rel = await params.universeService.createRelationship(user.id, universeId, input);
      res.status(201).json({ data: rel });
    }),
  );

  router.patch(
    "/relationships/:relationshipId",
    params.authMiddleware.requireCsrf,
    asyncHandler(async (req, res) => {
      const { user } = getAuthContext(req);
      const relationshipId = parseUuidParam(req.params["relationshipId"], "relationshipId");
      const input = parseWithSchema(updateRelationshipRequestSchema, req.body);
      const updated = await params.universeService.updateRelationship(
        user.id,
        relationshipId,
        input,
      );
      res.status(200).json({ data: updated });
    }),
  );

  return router;
}

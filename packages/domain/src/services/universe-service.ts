import type {
  CreateCharacterRequest,
  CreateLocationRequest,
  CreateRelationshipRequest,
  CreateUniverseRequest,
  CreateWorldRuleRequest,
  UpdateCharacterRequest,
  UpdateLocationRequest,
  UpdateRelationshipRequest,
  UpdateUniverseRequest,
  UpdateWorldRuleRequest,
} from "@story-engine/contracts";
import { ConflictError, NotFoundError, ValidationError } from "@story-engine/shared";
import type {
  CharacterEntity,
  CharacterRelationshipEntity,
  LocationEntity,
  PaginatedResult,
  PaginationParams,
  RelationshipEventEntity,
  RepositoryRegistry,
  UnitOfWork,
  UniverseEntity,
  UniverseVersionEntity,
  WorldRuleEntity,
} from "../repositories.js";
import {
  normalizeRelationshipPair,
  resolveRelationshipScopeKey,
  slugifyName,
} from "../rules/universe-rules.js";
import { requireOwnedUniverse } from "./authorization.js";

export class UniverseService {
  constructor(
    private readonly repos: RepositoryRegistry,
    private readonly uow: UnitOfWork,
  ) {}

  async createDraftUniverse(userId: string, input: CreateUniverseRequest): Promise<UniverseEntity> {
    const baseSlug = slugifyName(input.name);
    let slug = baseSlug;
    let suffix = 2;
    while (await this.repos.universes.findByOwnerAndSlug(userId, slug)) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }

    return this.uow.runInTransaction(async (tx) => {
      const universe = await tx.universes.create({
        ownerId: userId,
        name: input.name,
        slug,
        description: input.description,
        premise: input.premise,
        genre: input.genre,
        subgenres: input.subgenres,
        tone: input.tone,
        targetAudience: input.targetAudience ?? "",
        contentBoundaries: input.contentBoundaries,
        worldOverview: "",
        geographySummary: "",
        historyAndTimeline: { summary: "", eras: [] },
        societyAndCulture: "",
        factions: [],
        powerOrTechSystems: { overview: "", limitations: [], costs: [] },
        centralConflicts: [],
        centralMysteries: [],
        status: "draft",
        currentVersion: 1,
        isSample: false,
      });

      await tx.universes.createVersion({
        universeId: universe.id,
        version: 1,
        snapshot: {
          name: universe.name,
          description: universe.description,
          premise: universe.premise,
          genre: universe.genre,
          subgenres: universe.subgenres,
          tone: universe.tone,
          targetAudience: universe.targetAudience,
          contentBoundaries: universe.contentBoundaries,
        },
        createdBy: userId,
        changeSummary: "Initial universe draft created",
      });

      await tx.auditLogs.create({
        userId,
        universeId: universe.id,
        action: "UNIVERSE_CREATED",
        entityType: "universe",
        entityId: universe.id,
        before: null,
        after: { status: universe.status, currentVersion: universe.currentVersion },
        metadata: {},
      });

      return universe;
    });
  }

  async listOwnedUniverses(
    userId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<UniverseEntity>> {
    return this.repos.universes.listByOwner(userId, pagination);
  }

  async getOwnedUniverse(userId: string, universeId: string): Promise<UniverseEntity> {
    return requireOwnedUniverse(this.repos, universeId, userId);
  }

  async listVersions(
    userId: string,
    universeId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<UniverseVersionEntity>> {
    await requireOwnedUniverse(this.repos, universeId, userId);
    return this.repos.universes.listVersions(universeId, pagination);
  }

  async updateUniverse(
    userId: string,
    universeId: string,
    input: UpdateUniverseRequest,
  ): Promise<UniverseEntity> {
    const existing = await requireOwnedUniverse(this.repos, universeId, userId);
    const expectedVersion = input.expectedVersion ?? existing.currentVersion;

    if (expectedVersion !== existing.currentVersion) {
      throw new ConflictError("Universe has been modified since your last read.", "STALE_VERSION");
    }

    return this.uow.runInTransaction(async (tx) => {
      const nextVersion = existing.currentVersion + 1;
      const updated = await tx.universes.updateWithVersion(universeId, expectedVersion, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.premise !== undefined ? { premise: input.premise } : {}),
        ...(input.genre !== undefined ? { genre: input.genre } : {}),
        ...(input.subgenres !== undefined ? { subgenres: input.subgenres } : {}),
        ...(input.tone !== undefined ? { tone: input.tone } : {}),
        ...(input.targetAudience !== undefined
          ? { targetAudience: input.targetAudience ?? "" }
          : {}),
        ...(input.contentBoundaries !== undefined
          ? { contentBoundaries: input.contentBoundaries }
          : {}),
        ...(input.worldOverview !== undefined ? { worldOverview: input.worldOverview } : {}),
        ...(input.geographySummary !== undefined
          ? { geographySummary: input.geographySummary }
          : {}),
        ...(input.historyAndTimeline !== undefined
          ? { historyAndTimeline: input.historyAndTimeline }
          : {}),
        ...(input.societyAndCulture !== undefined
          ? { societyAndCulture: input.societyAndCulture }
          : {}),
        ...(input.factions !== undefined ? { factions: input.factions } : {}),
        ...(input.powerOrTechSystems !== undefined
          ? { powerOrTechSystems: input.powerOrTechSystems }
          : {}),
        ...(input.centralConflicts !== undefined
          ? { centralConflicts: input.centralConflicts }
          : {}),
        ...(input.centralMysteries !== undefined
          ? { centralMysteries: input.centralMysteries }
          : {}),
        currentVersion: nextVersion,
      });

      if (!updated) {
        throw new ConflictError("Universe version changed concurrently.", "STALE_VERSION");
      }

      await tx.universes.createVersion({
        universeId: updated.id,
        version: nextVersion,
        snapshot: {
          name: updated.name,
          description: updated.description,
          premise: updated.premise,
          genre: updated.genre,
          subgenres: updated.subgenres,
          tone: updated.tone,
          targetAudience: updated.targetAudience,
          contentBoundaries: updated.contentBoundaries,
          worldOverview: updated.worldOverview,
          geographySummary: updated.geographySummary,
          historyAndTimeline: updated.historyAndTimeline,
          societyAndCulture: updated.societyAndCulture,
          factions: updated.factions,
          powerOrTechSystems: updated.powerOrTechSystems,
          centralConflicts: updated.centralConflicts,
          centralMysteries: updated.centralMysteries,
        },
        createdBy: userId,
        changeSummary: input.changeSummary ?? "Updated universe details",
      });

      await tx.auditLogs.create({
        userId,
        universeId: updated.id,
        action: "UNIVERSE_UPDATED",
        entityType: "universe",
        entityId: updated.id,
        before: { currentVersion: existing.currentVersion, name: existing.name },
        after: { currentVersion: updated.currentVersion, name: updated.name },
        metadata: {},
      });

      if (updated.status === "approved") {
        await tx.outbox.create({
          eventType: "MEMORY_INDEX_REQUESTED",
          aggregateType: "universe",
          aggregateId: updated.id,
          payload: {
            universeId: updated.id,
            sourceType: "universe",
            sourceId: updated.id,
            sourceVersion: updated.currentVersion,
          },
        });
      }

      return updated;
    });
  }

  async approveUniverse(
    userId: string,
    universeId: string,
    expectedVersion?: number,
  ): Promise<UniverseEntity> {
    const existing = await requireOwnedUniverse(this.repos, universeId, userId);
    const targetVersion = expectedVersion ?? existing.currentVersion;
    if (targetVersion !== existing.currentVersion) {
      throw new ConflictError("Universe draft version is stale.", "STALE_VERSION");
    }

    return this.uow.runInTransaction(async (tx) => {
      const nextVersion = existing.currentVersion + 1;
      const updated = await tx.universes.updateWithVersion(universeId, targetVersion, {
        status: "approved",
        currentVersion: nextVersion,
      });
      if (!updated) {
        throw new ConflictError("Universe version changed concurrently.", "STALE_VERSION");
      }

      await tx.worldRules.markAllCanonical(universeId);

      await tx.universes.createVersion({
        universeId: updated.id,
        version: nextVersion,
        snapshot: {
          name: updated.name,
          description: updated.description,
          premise: updated.premise,
          genre: updated.genre,
          subgenres: updated.subgenres,
          tone: updated.tone,
          targetAudience: updated.targetAudience,
          contentBoundaries: updated.contentBoundaries,
          worldOverview: updated.worldOverview,
          geographySummary: updated.geographySummary,
          historyAndTimeline: updated.historyAndTimeline,
          societyAndCulture: updated.societyAndCulture,
          factions: updated.factions,
          powerOrTechSystems: updated.powerOrTechSystems,
          centralConflicts: updated.centralConflicts,
          centralMysteries: updated.centralMysteries,
          status: "approved",
        },
        createdBy: userId,
        changeSummary: "Approved universe canon baseline",
      });

      await tx.auditLogs.create({
        userId,
        universeId: updated.id,
        action: "UNIVERSE_APPROVED",
        entityType: "universe",
        entityId: updated.id,
        before: { status: existing.status, version: existing.currentVersion },
        after: { status: updated.status, version: updated.currentVersion },
        metadata: {},
      });

      await tx.outbox.create({
        eventType: "MEMORY_INDEX_REQUESTED",
        aggregateType: "universe",
        aggregateId: updated.id,
        payload: {
          universeId: updated.id,
          sourceType: "universe",
          sourceId: updated.id,
          sourceVersion: updated.currentVersion,
        },
      });

      return updated;
    });
  }

  async rejectUniverseDraft(
    userId: string,
    universeId: string,
    reason?: string,
  ): Promise<UniverseEntity> {
    const existing = await requireOwnedUniverse(this.repos, universeId, userId);
    if (existing.status === "approved") {
      throw new ConflictError("Cannot reject an already approved canonical universe.");
    }

    return this.uow.runInTransaction(async (tx) => {
      const updated = await tx.universes.updateWithVersion(universeId, existing.currentVersion, {
        status: "draft",
      });
      if (!updated) {
        throw new ConflictError("Universe version changed concurrently.", "STALE_VERSION");
      }
      await tx.auditLogs.create({
        userId,
        universeId: updated.id,
        action: "UNIVERSE_DRAFT_REJECTED",
        entityType: "universe",
        entityId: updated.id,
        before: { status: existing.status },
        after: { status: updated.status },
        metadata: reason ? { reason } : {},
      });
      return updated;
    });
  }

  async archiveUniverse(userId: string, universeId: string): Promise<UniverseEntity> {
    const existing = await requireOwnedUniverse(this.repos, universeId, userId);
    return this.uow.runInTransaction(async (tx) => {
      const updated = await tx.universes.updateWithVersion(universeId, existing.currentVersion, {
        status: "archived",
        currentVersion: existing.currentVersion + 1,
      });
      if (!updated) {
        throw new ConflictError("Universe version changed concurrently.", "STALE_VERSION");
      }
      await tx.auditLogs.create({
        userId,
        universeId: updated.id,
        action: "UNIVERSE_ARCHIVED",
        entityType: "universe",
        entityId: updated.id,
        before: { status: existing.status },
        after: { status: updated.status },
        metadata: {},
      });
      return updated;
    });
  }

  async listWorldRules(userId: string, universeId: string): Promise<WorldRuleEntity[]> {
    await requireOwnedUniverse(this.repos, universeId, userId);
    return this.repos.worldRules.listByUniverse(universeId);
  }

  async createWorldRule(
    userId: string,
    universeId: string,
    input: CreateWorldRuleRequest,
  ): Promise<WorldRuleEntity> {
    const universe = await requireOwnedUniverse(this.repos, universeId, userId);
    return this.uow.runInTransaction(async (tx) => {
      const rule = await tx.worldRules.create({
        universeId,
        title: input.title,
        description: input.description,
        category: input.category,
        constraintType: input.constraintType,
        severity: input.severity,
        examples: input.examples,
        isCanonical: universe.status === "approved",
        version: 1,
      });
      await tx.auditLogs.create({
        userId,
        universeId,
        action: "WORLD_RULE_CREATED",
        entityType: "world_rule",
        entityId: rule.id,
        before: null,
        after: { title: rule.title, constraintType: rule.constraintType },
        metadata: {},
      });
      return rule;
    });
  }

  async updateWorldRule(
    userId: string,
    universeId: string,
    ruleId: string,
    input: UpdateWorldRuleRequest,
  ): Promise<WorldRuleEntity> {
    const universe = await requireOwnedUniverse(this.repos, universeId, userId);
    const existing = await this.repos.worldRules.findById(ruleId);
    if (!existing || existing.universeId !== universeId) {
      throw new NotFoundError("World rule not found.");
    }

    return this.uow.runInTransaction(async (tx) => {
      const updated = await tx.worldRules.update(ruleId, {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.constraintType !== undefined ? { constraintType: input.constraintType } : {}),
        ...(input.severity !== undefined ? { severity: input.severity } : {}),
        ...(input.examples !== undefined ? { examples: input.examples } : {}),
        version: existing.version + 1,
      });

      await tx.auditLogs.create({
        userId,
        universeId,
        action: "WORLD_RULE_UPDATED",
        entityType: "world_rule",
        entityId: updated.id,
        before: { title: existing.title, version: existing.version },
        after: { title: updated.title, version: updated.version },
        metadata: {},
      });

      if (universe.status === "approved") {
        await tx.outbox.create({
          eventType: "MEMORY_INDEX_REQUESTED",
          aggregateType: "universe",
          aggregateId: universeId,
          payload: {
            universeId,
            sourceType: "universe",
            sourceId: universeId,
            sourceVersion: universe.currentVersion,
          },
        });
      }

      return updated;
    });
  }

  async deleteWorldRule(userId: string, universeId: string, ruleId: string): Promise<void> {
    const universe = await requireOwnedUniverse(this.repos, universeId, userId);
    const existing = await this.repos.worldRules.findById(ruleId);
    if (!existing || existing.universeId !== universeId) {
      throw new NotFoundError("World rule not found.");
    }

    await this.uow.runInTransaction(async (tx) => {
      await tx.worldRules.delete(ruleId);
      await tx.auditLogs.create({
        userId,
        universeId,
        action: "WORLD_RULE_DELETED",
        entityType: "world_rule",
        entityId: ruleId,
        before: { title: existing.title },
        after: null,
        metadata: {},
      });
      if (universe.status === "approved") {
        await tx.outbox.create({
          eventType: "MEMORY_INDEX_REQUESTED",
          aggregateType: "universe",
          aggregateId: universeId,
          payload: {
            universeId,
            sourceType: "universe",
            sourceId: universeId,
            sourceVersion: universe.currentVersion,
          },
        });
      }
    });
  }

  async listLocations(userId: string, universeId: string): Promise<LocationEntity[]> {
    await requireOwnedUniverse(this.repos, universeId, userId);
    return this.repos.locations.listByUniverse(universeId);
  }

  async createLocation(
    userId: string,
    universeId: string,
    input: CreateLocationRequest,
  ): Promise<LocationEntity> {
    await requireOwnedUniverse(this.repos, universeId, userId);
    return this.uow.runInTransaction(async (tx) => {
      const loc = await tx.locations.create({
        universeId,
        name: input.name,
        description: input.description,
        region: input.region,
        attributes: input.attributes,
        status: input.status,
        version: 1,
      });
      await tx.auditLogs.create({
        userId,
        universeId,
        action: "LOCATION_CREATED",
        entityType: "location",
        entityId: loc.id,
        before: null,
        after: { name: loc.name, region: loc.region },
        metadata: {},
      });
      return loc;
    });
  }

  async updateLocation(
    userId: string,
    universeId: string,
    locationId: string,
    input: UpdateLocationRequest,
  ): Promise<LocationEntity> {
    const universe = await requireOwnedUniverse(this.repos, universeId, userId);
    const existing = await this.repos.locations.findById(locationId);
    if (!existing || existing.universeId !== universeId) {
      throw new NotFoundError("Location not found.");
    }

    return this.uow.runInTransaction(async (tx) => {
      const updated = await tx.locations.update(locationId, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.region !== undefined ? { region: input.region } : {}),
        ...(input.attributes !== undefined ? { attributes: input.attributes } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        version: existing.version + 1,
      });

      await tx.auditLogs.create({
        userId,
        universeId,
        action: "LOCATION_UPDATED",
        entityType: "location",
        entityId: updated.id,
        before: { name: existing.name, status: existing.status, version: existing.version },
        after: { name: updated.name, status: updated.status, version: updated.version },
        metadata: {},
      });

      if (universe.status === "approved") {
        await tx.outbox.create({
          eventType: "MEMORY_INDEX_REQUESTED",
          aggregateType: "universe",
          aggregateId: universeId,
          payload: {
            universeId,
            sourceType: "universe",
            sourceId: universeId,
            sourceVersion: universe.currentVersion,
          },
        });
      }

      return updated;
    });
  }

  async listCharacters(
    userId: string,
    universeId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<CharacterEntity>> {
    await requireOwnedUniverse(this.repos, universeId, userId);
    return this.repos.characters.listByUniverse(universeId, pagination);
  }

  async getCharacter(userId: string, characterId: string): Promise<CharacterEntity> {
    const character = await this.repos.characters.findById(characterId);
    if (!character) {
      throw new NotFoundError("Character not found.");
    }
    await requireOwnedUniverse(this.repos, character.universeId, userId);
    return character;
  }

  async createCharacter(
    userId: string,
    universeId: string,
    input: CreateCharacterRequest,
  ): Promise<CharacterEntity> {
    await requireOwnedUniverse(this.repos, universeId, userId);
    return this.uow.runInTransaction(async (tx) => {
      const created = await tx.characters.create({
        universeId,
        name: input.name,
        aliases: input.aliases,
        role: input.role,
        profile: input.profile,
        voiceProfile: input.voiceProfile,
        currentState: input.currentState,
        status: input.status,
        version: 1,
      });

      await tx.auditLogs.create({
        userId,
        universeId,
        action: "CHARACTER_CREATED",
        entityType: "character",
        entityId: created.id,
        before: null,
        after: { name: created.name, role: created.role },
        metadata: {},
      });

      await tx.outbox.create({
        eventType: "MEMORY_INDEX_REQUESTED",
        aggregateType: "character",
        aggregateId: created.id,
        payload: {
          universeId,
          sourceType: "character",
          sourceId: created.id,
          sourceVersion: created.version,
        },
      });

      return created;
    });
  }

  async updateCharacter(
    userId: string,
    characterId: string,
    input: UpdateCharacterRequest,
  ): Promise<CharacterEntity> {
    const existing = await this.getCharacter(userId, characterId);
    const expectedVersion = input.expectedVersion ?? existing.version;
    if (expectedVersion !== existing.version) {
      throw new ConflictError("Character was updated concurrently.", "STALE_VERSION");
    }

    return this.uow.runInTransaction(async (tx) => {
      const updated = await tx.characters.updateWithVersion(characterId, expectedVersion, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.aliases !== undefined ? { aliases: input.aliases } : {}),
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.profile !== undefined ? { profile: input.profile } : {}),
        ...(input.voiceProfile !== undefined ? { voiceProfile: input.voiceProfile } : {}),
        ...(input.currentState !== undefined ? { currentState: input.currentState } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        version: existing.version + 1,
      });

      if (!updated) {
        throw new ConflictError("Character was updated concurrently.", "STALE_VERSION");
      }

      await tx.auditLogs.create({
        userId,
        universeId: existing.universeId,
        action: "CHARACTER_UPDATED",
        entityType: "character",
        entityId: updated.id,
        before: { name: existing.name, status: existing.status, version: existing.version },
        after: { name: updated.name, status: updated.status, version: updated.version },
        metadata: input.changeSummary ? { changeSummary: input.changeSummary } : {},
      });

      await tx.outbox.create({
        eventType: "MEMORY_INDEX_REQUESTED",
        aggregateType: "character",
        aggregateId: updated.id,
        payload: {
          universeId: existing.universeId,
          sourceType: "character",
          sourceId: updated.id,
          sourceVersion: updated.version,
        },
      });

      return updated;
    });
  }

  async listRelationships(
    userId: string,
    universeId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<CharacterRelationshipEntity>> {
    await requireOwnedUniverse(this.repos, universeId, userId);
    return this.repos.relationships.listByUniverse(universeId, pagination);
  }

  async getRelationship(
    userId: string,
    relationshipId: string,
  ): Promise<CharacterRelationshipEntity> {
    const relationship = await this.repos.relationships.findById(relationshipId);
    if (!relationship) {
      throw new NotFoundError("Relationship not found.");
    }
    await requireOwnedUniverse(this.repos, relationship.universeId, userId);
    return relationship;
  }

  async createRelationship(
    userId: string,
    universeId: string,
    input: CreateRelationshipRequest,
  ): Promise<CharacterRelationshipEntity> {
    await requireOwnedUniverse(this.repos, universeId, userId);

    const [sourceChar, targetChar] = await Promise.all([
      this.repos.characters.findById(input.sourceCharacterId),
      this.repos.characters.findById(input.targetCharacterId),
    ]);
    if (!sourceChar || sourceChar.universeId !== universeId) {
      throw new ValidationError("sourceCharacterId does not belong to this universe.");
    }
    if (!targetChar || targetChar.universeId !== universeId) {
      throw new ValidationError("targetCharacterId does not belong to this universe.");
    }

    const pair = normalizeRelationshipPair(
      input.sourceCharacterId,
      input.targetCharacterId,
      input.isSymmetric,
    );
    const scope = resolveRelationshipScopeKey(input.scopeType, input.scopeId);

    if (scope.scopeType === "ARC" && scope.scopeId) {
      const arc = await this.repos.storyArcs.findById(scope.scopeId);
      if (!arc || arc.universeId !== universeId) {
        throw new ValidationError("scopeId arc does not belong to this universe.");
      }
    }

    const existing = await this.repos.relationships.findByPairAndScope({
      universeId,
      sourceCharacterId: pair.sourceCharacterId,
      targetCharacterId: pair.targetCharacterId,
      scopeType: scope.scopeType,
      scopeKey: scope.scopeKey,
    });
    if (existing) {
      throw new ConflictError("A relationship already exists for this character pair and scope.");
    }

    return this.uow.runInTransaction(async (tx) => {
      const rel = await tx.relationships.create({
        universeId,
        sourceCharacterId: pair.sourceCharacterId,
        targetCharacterId: pair.targetCharacterId,
        scopeType: scope.scopeType,
        scopeId: scope.scopeId,
        scopeKey: scope.scopeKey,
        relationshipType: input.relationshipType,
        description: input.description,
        isSymmetric: input.isSymmetric,
        currentState: input.currentState,
        version: 1,
      });

      await tx.relationships.addEvent({
        relationshipId: rel.id,
        eventId: null,
        previousState: input.currentState,
        newState: input.currentState,
        reason: "Initial relationship created",
        episodeId: null,
      });

      await tx.auditLogs.create({
        userId,
        universeId,
        action: "RELATIONSHIP_CREATED",
        entityType: "character_relationship",
        entityId: rel.id,
        before: null,
        after: {
          sourceCharacterId: rel.sourceCharacterId,
          targetCharacterId: rel.targetCharacterId,
          relationshipType: rel.relationshipType,
        },
        metadata: {},
      });

      return rel;
    });
  }

  async updateRelationship(
    userId: string,
    relationshipId: string,
    input: UpdateRelationshipRequest,
  ): Promise<{ relationship: CharacterRelationshipEntity; events: RelationshipEventEntity[] }> {
    const existing = await this.getRelationship(userId, relationshipId);
    const expectedVersion = input.expectedVersion ?? existing.version;
    if (expectedVersion !== existing.version) {
      throw new ConflictError("Relationship was updated concurrently.", "STALE_VERSION");
    }

    const updated = await this.uow.runInTransaction(async (tx) => {
      const next = await tx.relationships.updateWithVersion(relationshipId, expectedVersion, {
        ...(input.relationshipType !== undefined
          ? { relationshipType: input.relationshipType }
          : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.currentState !== undefined ? { currentState: input.currentState } : {}),
        version: existing.version + 1,
      });
      if (!next) {
        throw new ConflictError("Relationship was updated concurrently.", "STALE_VERSION");
      }

      if (input.currentState) {
        await tx.relationships.addEvent({
          relationshipId: next.id,
          eventId: null,
          previousState: existing.currentState,
          newState: input.currentState,
          reason: input.reason ?? "Manual relationship state update",
          episodeId: null,
        });
      }

      await tx.auditLogs.create({
        userId,
        universeId: existing.universeId,
        action: "RELATIONSHIP_UPDATED",
        entityType: "character_relationship",
        entityId: next.id,
        before: { currentState: existing.currentState, version: existing.version },
        after: { currentState: next.currentState, version: next.version },
        metadata: {},
      });

      return next;
    });

    const events = await this.repos.relationships.listEvents(updated.id);
    return { relationship: updated, events };
  }
}

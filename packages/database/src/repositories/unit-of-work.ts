import type { RepositoryRegistry, UnitOfWork } from "@story-engine/domain";
import type { PrismaClient } from "../client.js";
import {
  PrismaCanonAndMemoryRepository,
  PrismaProposedChangeRepository,
} from "./canon-memory-repo.js";
import {
  PrismaCharacterRepository,
  PrismaRelationshipRepository,
} from "./character-relationship-repo.js";
import { PrismaEpisodeRepository } from "./episode-repo.js";
import type { DbClient } from "./mappers.js";
import { PrismaStoryArcRepository } from "./story-arc-repo.js";
import {
  PrismaLocationRepository,
  PrismaUniverseRepository,
  PrismaWorldRuleRepository,
} from "./universe-repo.js";
import { PrismaSessionRepository, PrismaUserRepository } from "./user-session-repo.js";
import {
  PrismaAuditLogRepository,
  PrismaGenerationRunRepository,
  PrismaOutboxRepository,
} from "./workflow-audit-outbox-repo.js";
import {
  PrismaCreationAnalyticsRepository,
  PrismaCreationArtifactRepository,
  PrismaCreationDecisionRepository,
  PrismaCreationMessageRepository,
  PrismaCreationSessionRepository,
  PrismaStoryChangePlanRepository,
  PrismaStoryDependencyRepository,
  PrismaUniverseCreationAuthorizationRepository,
} from "./creation-session-repo.js";

export function createRepositoryRegistry(db: DbClient): RepositoryRegistry {
  return {
    users: new PrismaUserRepository(db),
    sessions: new PrismaSessionRepository(db),
    universes: new PrismaUniverseRepository(db),
    worldRules: new PrismaWorldRuleRepository(db),
    locations: new PrismaLocationRepository(db),
    characters: new PrismaCharacterRepository(db),
    relationships: new PrismaRelationshipRepository(db),
    storyArcs: new PrismaStoryArcRepository(db),
    episodes: new PrismaEpisodeRepository(db),
    canonAndMemory: new PrismaCanonAndMemoryRepository(db),
    proposedChanges: new PrismaProposedChangeRepository(db),
    generationRuns: new PrismaGenerationRunRepository(db),
    auditLogs: new PrismaAuditLogRepository(db),
    outbox: new PrismaOutboxRepository(db),
    creationSessions: new PrismaCreationSessionRepository(db),
    creationMessages: new PrismaCreationMessageRepository(db),
    creationArtifacts: new PrismaCreationArtifactRepository(db),
    creationAnalytics: new PrismaCreationAnalyticsRepository(db),
    creationDecisions: new PrismaCreationDecisionRepository(db),
    universeAuthorizations: new PrismaUniverseCreationAuthorizationRepository(db),
    storyDependencies: new PrismaStoryDependencyRepository(db),
    storyChangePlans: new PrismaStoryChangePlanRepository(db),
  };
}

export class PrismaUnitOfWork implements UnitOfWork {
  constructor(private readonly prisma: PrismaClient) {}

  async runInTransaction<T>(fn: (repos: RepositoryRegistry) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      const repos = createRepositoryRegistry(tx);
      return fn(repos);
    });
  }
}

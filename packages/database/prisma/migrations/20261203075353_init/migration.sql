-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "vector";

-- CreateEnum
CREATE TYPE "UniverseStatus" AS ENUM ('draft', 'approved', 'archived');

-- CreateEnum
CREATE TYPE "WorldRuleConstraintType" AS ENUM ('possible', 'impossible', 'limited', 'costly', 'unknown');

-- CreateEnum
CREATE TYPE "WorldRuleSeverity" AS ENUM ('hard', 'soft', 'guideline');

-- CreateEnum
CREATE TYPE "LocationStatus" AS ENUM ('active', 'destroyed', 'hidden', 'abandoned', 'archived');

-- CreateEnum
CREATE TYPE "CharacterStatus" AS ENUM ('active', 'missing', 'dead', 'unknown', 'retired', 'archived');

-- CreateEnum
CREATE TYPE "RelationshipScope" AS ENUM ('UNIVERSE', 'ARC');

-- CreateEnum
CREATE TYPE "ArcStatus" AS ENUM ('draft', 'approved', 'active', 'paused', 'completed', 'archived');

-- CreateEnum
CREATE TYPE "EndingType" AS ENUM ('closure', 'reveal', 'cliffhanger', 'emotional_resolution', 'transition', 'open_question');

-- CreateEnum
CREATE TYPE "RoadmapItemStatus" AS ENUM ('planned', 'ready', 'generating', 'review', 'approved', 'published', 'skipped');

-- CreateEnum
CREATE TYPE "EpisodeType" AS ENUM ('standalone', 'arc_dependent');

-- CreateEnum
CREATE TYPE "OutputFormat" AS ENUM ('prose', 'screenplay', 'narration_script', 'audio_drama');

-- CreateEnum
CREATE TYPE "EpisodeStatus" AS ENUM ('draft', 'generating', 'review', 'approved', 'published', 'rejected', 'archived');

-- CreateEnum
CREATE TYPE "EventScope" AS ENUM ('UNIVERSE', 'ARC', 'EPISODE', 'CHARACTER', 'PROPOSED');

-- CreateEnum
CREATE TYPE "KnowledgeState" AS ENUM ('knows', 'suspects', 'believes', 'disbelieves', 'forgot', 'was_told');

-- CreateEnum
CREATE TYPE "KnowledgeSource" AS ENUM ('witnessed', 'told_by_character', 'inferred', 'document_evidence');

-- CreateEnum
CREATE TYPE "PlotThreadStatus" AS ENUM ('active', 'escalating', 'resolved', 'abandoned', 'dormant');

-- CreateEnum
CREATE TYPE "MemoryLayer" AS ENUM ('UNIVERSE', 'CHARACTER', 'NARRATIVE', 'EPISODE');

-- CreateEnum
CREATE TYPE "ProposedChangeType" AS ENUM ('WORLD_EVENT', 'CHARACTER_STATE_CHANGE', 'CHARACTER_KNOWLEDGE_CHANGE', 'RELATIONSHIP_TRANSITION', 'PLOT_THREAD_CHANGE', 'NEW_ENTITY', 'SECRET_REVELATION', 'WORLD_RULE_ADDITION', 'UNRESOLVED_QUESTION');

-- CreateEnum
CREATE TYPE "FindingSeverity" AS ENUM ('blocker', 'warning', 'suggestion');

-- CreateEnum
CREATE TYPE "ProposalStatus" AS ENUM ('pending', 'approved', 'rejected', 'edited', 'superseded');

-- CreateEnum
CREATE TYPE "WorkflowType" AS ENUM ('universe', 'arc', 'episode');

-- CreateEnum
CREATE TYPE "GenerationRunStatus" AS ENUM ('queued', 'running', 'awaiting_review', 'revising', 'approved', 'rejected', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "OutboxStatus" AS ENUM ('pending', 'processing', 'processed', 'failed');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "csrfToken" TEXT NOT NULL,
    "userAgent" TEXT,
    "ipAddress" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "universes" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "premise" TEXT NOT NULL,
    "genre" TEXT NOT NULL,
    "subgenres" JSONB NOT NULL DEFAULT '[]',
    "tone" TEXT NOT NULL,
    "targetAudience" TEXT NOT NULL,
    "contentBoundaries" JSONB NOT NULL DEFAULT '{}',
    "worldOverview" TEXT NOT NULL DEFAULT '',
    "geographySummary" TEXT NOT NULL DEFAULT '',
    "historyAndTimeline" JSONB NOT NULL DEFAULT '{}',
    "societyAndCulture" TEXT NOT NULL DEFAULT '',
    "factions" JSONB NOT NULL DEFAULT '[]',
    "powerOrTechSystems" JSONB NOT NULL DEFAULT '{}',
    "centralConflicts" JSONB NOT NULL DEFAULT '[]',
    "centralMysteries" JSONB NOT NULL DEFAULT '[]',
    "status" "UniverseStatus" NOT NULL DEFAULT 'draft',
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "isSample" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "universes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "universe_versions" (
    "id" UUID NOT NULL,
    "universeId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdBy" UUID NOT NULL,
    "changeSummary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "universe_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "world_rules" (
    "id" UUID NOT NULL,
    "universeId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "constraintType" "WorldRuleConstraintType" NOT NULL,
    "severity" "WorldRuleSeverity" NOT NULL DEFAULT 'hard',
    "examples" JSONB NOT NULL DEFAULT '[]',
    "isCanonical" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "world_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "locations" (
    "id" UUID NOT NULL,
    "universeId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "region" TEXT NOT NULL DEFAULT 'Unknown',
    "attributes" JSONB NOT NULL DEFAULT '{}',
    "status" "LocationStatus" NOT NULL DEFAULT 'active',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "characters" (
    "id" UUID NOT NULL,
    "universeId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "aliases" JSONB NOT NULL DEFAULT '[]',
    "role" TEXT NOT NULL,
    "profile" JSONB NOT NULL DEFAULT '{}',
    "voiceProfile" JSONB NOT NULL DEFAULT '{}',
    "currentState" JSONB NOT NULL DEFAULT '{}',
    "status" "CharacterStatus" NOT NULL DEFAULT 'active',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "characters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "character_relationships" (
    "id" UUID NOT NULL,
    "universeId" UUID NOT NULL,
    "sourceCharacterId" UUID NOT NULL,
    "targetCharacterId" UUID NOT NULL,
    "scopeType" "RelationshipScope" NOT NULL DEFAULT 'UNIVERSE',
    "scopeId" UUID,
    "scopeKey" TEXT NOT NULL DEFAULT 'UNIVERSE',
    "relationshipType" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "isSymmetric" BOOLEAN NOT NULL DEFAULT false,
    "currentState" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "character_relationships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "relationship_events" (
    "id" UUID NOT NULL,
    "relationshipId" UUID NOT NULL,
    "eventId" UUID,
    "previousState" JSONB NOT NULL,
    "newState" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "episodeId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "relationship_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "story_arcs" (
    "id" UUID NOT NULL,
    "universeId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "synopsis" TEXT NOT NULL,
    "plan" JSONB NOT NULL DEFAULT '{}',
    "autoGenerationConfig" JSONB NOT NULL DEFAULT '{"enabled":false,"approvalPolicy":"review_required","defaultFormat":"audio_drama","defaultDurationMinutes":7,"maxPendingDrafts":1}',
    "status" "ArcStatus" NOT NULL DEFAULT 'draft',
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "story_arcs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "story_arc_versions" (
    "id" UUID NOT NULL,
    "storyArcId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "changeSummary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "story_arc_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "narrative_phases" (
    "id" UUID NOT NULL,
    "storyArcId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "objectives" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "narrative_phases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "episode_roadmap_items" (
    "id" UUID NOT NULL,
    "storyArcId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "premise" TEXT NOT NULL,
    "objective" TEXT NOT NULL,
    "requiredSetup" JSONB NOT NULL DEFAULT '[]',
    "expectedPayoff" TEXT NOT NULL,
    "dependencies" JSONB NOT NULL DEFAULT '[]',
    "focusCharacterIds" JSONB NOT NULL DEFAULT '[]',
    "plotThreadIds" JSONB NOT NULL DEFAULT '[]',
    "expectedCharacterDevelopment" TEXT NOT NULL DEFAULT '',
    "endingType" "EndingType" NOT NULL DEFAULT 'closure',
    "estimatedDurationMinutes" INTEGER NOT NULL DEFAULT 7,
    "status" "RoadmapItemStatus" NOT NULL DEFAULT 'planned',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "episode_roadmap_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "episodes" (
    "id" UUID NOT NULL,
    "universeId" UUID NOT NULL,
    "storyArcId" UUID,
    "roadmapItemId" UUID,
    "type" "EpisodeType" NOT NULL DEFAULT 'standalone',
    "title" TEXT NOT NULL,
    "synopsis" TEXT NOT NULL DEFAULT '',
    "durationMinutes" INTEGER NOT NULL DEFAULT 7,
    "narrationWordsPerMinute" INTEGER NOT NULL DEFAULT 145,
    "format" "OutputFormat" NOT NULL DEFAULT 'audio_drama',
    "status" "EpisodeStatus" NOT NULL DEFAULT 'draft',
    "currentDraftVersion" INTEGER NOT NULL DEFAULT 1,
    "publishedVersionId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "episodes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "episode_versions" (
    "id" UUID NOT NULL,
    "episodeId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "structuredContent" JSONB NOT NULL,
    "renderedContent" TEXT NOT NULL,
    "wordCount" INTEGER NOT NULL,
    "narrationWordCount" INTEGER NOT NULL DEFAULT 0,
    "generationRunId" UUID,
    "qualityEvaluation" JSONB,
    "continuityReport" JSONB,
    "isPublished" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" UUID NOT NULL,
    "changeSummary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "episode_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "episode_events" (
    "id" UUID NOT NULL,
    "episodeId" UUID NOT NULL,
    "episodeVersionId" UUID NOT NULL,
    "sceneId" TEXT,
    "beatId" TEXT,
    "eventType" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "scope" "EventScope" NOT NULL DEFAULT 'EPISODE',
    "payload" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "episode_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "canonical_events" (
    "id" UUID NOT NULL,
    "universeId" UUID NOT NULL,
    "storyArcId" UUID,
    "episodeId" UUID,
    "episodeVersionId" UUID,
    "sourceProposalId" UUID,
    "eventType" TEXT NOT NULL,
    "scope" "EventScope" NOT NULL,
    "description" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "effectiveSequence" INTEGER NOT NULL DEFAULT 0,
    "approvedBy" UUID NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "canonical_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "character_knowledge" (
    "id" UUID NOT NULL,
    "universeId" UUID NOT NULL,
    "characterId" UUID NOT NULL,
    "canonicalEventId" UUID,
    "factSummary" TEXT NOT NULL,
    "knowledgeState" "KnowledgeState" NOT NULL,
    "sourceType" "KnowledgeSource" NOT NULL,
    "sourceCharacterId" UUID,
    "evidence" JSONB NOT NULL DEFAULT '[]',
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "scopeType" "RelationshipScope" NOT NULL DEFAULT 'UNIVERSE',
    "scopeId" UUID,
    "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "character_knowledge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plot_threads" (
    "id" UUID NOT NULL,
    "universeId" UUID NOT NULL,
    "storyArcId" UUID,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "PlotThreadStatus" NOT NULL DEFAULT 'active',
    "introducedByEpisodeId" UUID,
    "resolvedByEpisodeId" UUID,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plot_threads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memory_records" (
    "id" UUID NOT NULL,
    "universeId" UUID NOT NULL,
    "storyArcId" UUID,
    "characterId" UUID,
    "episodeId" UUID,
    "memoryLayer" "MemoryLayer" NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" UUID NOT NULL,
    "sourceVersion" INTEGER NOT NULL DEFAULT 1,
    "chunkIndex" INTEGER NOT NULL DEFAULT 0,
    "memoryType" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "embedding" vector(1536),
    "embeddingModel" TEXT,
    "indexedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "memory_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "proposed_memory_changes" (
    "id" UUID NOT NULL,
    "generationRunId" UUID NOT NULL,
    "episodeId" UUID NOT NULL,
    "episodeVersionId" UUID NOT NULL,
    "changeType" "ProposedChangeType" NOT NULL,
    "scope" "EventScope" NOT NULL,
    "targetEntityType" TEXT NOT NULL,
    "targetEntityId" TEXT,
    "targetEntityLabel" TEXT,
    "proposal" JSONB NOT NULL,
    "evidence" JSONB NOT NULL,
    "rationale" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "potentialConflicts" JSONB NOT NULL DEFAULT '[]',
    "requiresUserApproval" BOOLEAN NOT NULL DEFAULT true,
    "severity" "FindingSeverity" NOT NULL DEFAULT 'warning',
    "status" "ProposalStatus" NOT NULL DEFAULT 'pending',
    "reviewedBy" UUID,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "proposed_memory_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generation_runs" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "universeId" UUID NOT NULL,
    "storyArcId" UUID,
    "episodeId" UUID,
    "workflowType" "WorkflowType" NOT NULL,
    "status" "GenerationRunStatus" NOT NULL DEFAULT 'queued',
    "idempotencyKey" TEXT NOT NULL,
    "currentNode" TEXT,
    "input" JSONB NOT NULL,
    "result" JSONB,
    "error" JSONB,
    "threadId" TEXT NOT NULL,
    "checkpointRef" TEXT,
    "promptVersion" TEXT NOT NULL DEFAULT 'v1',
    "modelMetadata" JSONB NOT NULL DEFAULT '{}',
    "usage" JSONB,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "universeId" UUID,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "eventType" TEXT NOT NULL,
    "aggregateType" TEXT NOT NULL,
    "aggregateId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxStatus" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "playback_progress" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "episodeId" UUID NOT NULL,
    "episodeVersionId" UUID NOT NULL,
    "positionSeconds" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "playback_progress_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_tokenHash_key" ON "sessions"("tokenHash");

-- CreateIndex
CREATE INDEX "sessions_userId_expiresAt_idx" ON "sessions"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "universes_ownerId_status_createdAt_idx" ON "universes"("ownerId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "universes_ownerId_slug_key" ON "universes"("ownerId", "slug");

-- CreateIndex
CREATE INDEX "universe_versions_universeId_createdAt_idx" ON "universe_versions"("universeId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "universe_versions_universeId_version_key" ON "universe_versions"("universeId", "version");

-- CreateIndex
CREATE INDEX "world_rules_universeId_category_isCanonical_idx" ON "world_rules"("universeId", "category", "isCanonical");

-- CreateIndex
CREATE INDEX "locations_universeId_status_idx" ON "locations"("universeId", "status");

-- CreateIndex
CREATE INDEX "characters_universeId_status_idx" ON "characters"("universeId", "status");

-- CreateIndex
CREATE INDEX "character_relationships_universeId_sourceCharacterId_idx" ON "character_relationships"("universeId", "sourceCharacterId");

-- CreateIndex
CREATE INDEX "character_relationships_universeId_targetCharacterId_idx" ON "character_relationships"("universeId", "targetCharacterId");

-- CreateIndex
CREATE UNIQUE INDEX "character_relationships_universeId_sourceCharacterId_target_key" ON "character_relationships"("universeId", "sourceCharacterId", "targetCharacterId", "scopeType", "scopeKey");

-- CreateIndex
CREATE INDEX "relationship_events_relationshipId_createdAt_idx" ON "relationship_events"("relationshipId", "createdAt");

-- CreateIndex
CREATE INDEX "story_arcs_universeId_status_createdAt_idx" ON "story_arcs"("universeId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "story_arc_versions_storyArcId_createdAt_idx" ON "story_arc_versions"("storyArcId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "story_arc_versions_storyArcId_version_key" ON "story_arc_versions"("storyArcId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "narrative_phases_storyArcId_sequence_key" ON "narrative_phases"("storyArcId", "sequence");

-- CreateIndex
CREATE INDEX "episode_roadmap_items_storyArcId_status_sequence_idx" ON "episode_roadmap_items"("storyArcId", "status", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "episode_roadmap_items_storyArcId_sequence_key" ON "episode_roadmap_items"("storyArcId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "episodes_publishedVersionId_key" ON "episodes"("publishedVersionId");

-- CreateIndex
CREATE INDEX "episodes_universeId_status_createdAt_idx" ON "episodes"("universeId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "episodes_storyArcId_roadmapItemId_idx" ON "episodes"("storyArcId", "roadmapItemId");

-- CreateIndex
CREATE INDEX "episode_versions_episodeId_isPublished_idx" ON "episode_versions"("episodeId", "isPublished");

-- CreateIndex
CREATE UNIQUE INDEX "episode_versions_episodeId_version_key" ON "episode_versions"("episodeId", "version");

-- CreateIndex
CREATE INDEX "episode_events_episodeId_episodeVersionId_idx" ON "episode_events"("episodeId", "episodeVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "canonical_events_sourceProposalId_key" ON "canonical_events"("sourceProposalId");

-- CreateIndex
CREATE INDEX "canonical_events_universeId_scope_effectiveSequence_idx" ON "canonical_events"("universeId", "scope", "effectiveSequence");

-- CreateIndex
CREATE INDEX "canonical_events_storyArcId_effectiveSequence_idx" ON "canonical_events"("storyArcId", "effectiveSequence");

-- CreateIndex
CREATE INDEX "character_knowledge_universeId_characterId_validUntil_idx" ON "character_knowledge"("universeId", "characterId", "validUntil");

-- CreateIndex
CREATE INDEX "plot_threads_universeId_storyArcId_status_idx" ON "plot_threads"("universeId", "storyArcId", "status");

-- CreateIndex
CREATE INDEX "memory_records_universeId_memoryLayer_sourceType_sourceVers_idx" ON "memory_records"("universeId", "memoryLayer", "sourceType", "sourceVersion");

-- CreateIndex
CREATE INDEX "memory_records_storyArcId_characterId_idx" ON "memory_records"("storyArcId", "characterId");

-- CreateIndex
CREATE UNIQUE INDEX "memory_records_universeId_sourceType_sourceId_memoryType_ch_key" ON "memory_records"("universeId", "sourceType", "sourceId", "memoryType", "chunkIndex");

-- CreateIndex
CREATE INDEX "proposed_memory_changes_generationRunId_status_idx" ON "proposed_memory_changes"("generationRunId", "status");

-- CreateIndex
CREATE INDEX "proposed_memory_changes_episodeId_episodeVersionId_status_idx" ON "proposed_memory_changes"("episodeId", "episodeVersionId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "generation_runs_idempotencyKey_key" ON "generation_runs"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "generation_runs_threadId_key" ON "generation_runs"("threadId");

-- CreateIndex
CREATE INDEX "generation_runs_userId_status_createdAt_idx" ON "generation_runs"("userId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "generation_runs_universeId_workflowType_status_idx" ON "generation_runs"("universeId", "workflowType", "status");

-- CreateIndex
CREATE INDEX "audit_logs_universeId_createdAt_idx" ON "audit_logs"("universeId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_entityType_entityId_createdAt_idx" ON "audit_logs"("entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "outbox_events_status_availableAt_idx" ON "outbox_events"("status", "availableAt");

-- CreateIndex
CREATE INDEX "outbox_events_aggregateType_aggregateId_idx" ON "outbox_events"("aggregateType", "aggregateId");

-- CreateIndex
CREATE INDEX "playback_progress_userId_episodeId_idx" ON "playback_progress"("userId", "episodeId");

-- CreateIndex
CREATE UNIQUE INDEX "playback_progress_userId_episodeId_episodeVersionId_key" ON "playback_progress"("userId", "episodeId", "episodeVersionId");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "universes" ADD CONSTRAINT "universes_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "universe_versions" ADD CONSTRAINT "universe_versions_universeId_fkey" FOREIGN KEY ("universeId") REFERENCES "universes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "world_rules" ADD CONSTRAINT "world_rules_universeId_fkey" FOREIGN KEY ("universeId") REFERENCES "universes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "locations" ADD CONSTRAINT "locations_universeId_fkey" FOREIGN KEY ("universeId") REFERENCES "universes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "characters" ADD CONSTRAINT "characters_universeId_fkey" FOREIGN KEY ("universeId") REFERENCES "universes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "character_relationships" ADD CONSTRAINT "character_relationships_universeId_fkey" FOREIGN KEY ("universeId") REFERENCES "universes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "character_relationships" ADD CONSTRAINT "character_relationships_sourceCharacterId_fkey" FOREIGN KEY ("sourceCharacterId") REFERENCES "characters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "character_relationships" ADD CONSTRAINT "character_relationships_targetCharacterId_fkey" FOREIGN KEY ("targetCharacterId") REFERENCES "characters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "relationship_events" ADD CONSTRAINT "relationship_events_relationshipId_fkey" FOREIGN KEY ("relationshipId") REFERENCES "character_relationships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "relationship_events" ADD CONSTRAINT "relationship_events_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "canonical_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "relationship_events" ADD CONSTRAINT "relationship_events_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "episodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "story_arcs" ADD CONSTRAINT "story_arcs_universeId_fkey" FOREIGN KEY ("universeId") REFERENCES "universes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "story_arc_versions" ADD CONSTRAINT "story_arc_versions_storyArcId_fkey" FOREIGN KEY ("storyArcId") REFERENCES "story_arcs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "narrative_phases" ADD CONSTRAINT "narrative_phases_storyArcId_fkey" FOREIGN KEY ("storyArcId") REFERENCES "story_arcs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "episode_roadmap_items" ADD CONSTRAINT "episode_roadmap_items_storyArcId_fkey" FOREIGN KEY ("storyArcId") REFERENCES "story_arcs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_universeId_fkey" FOREIGN KEY ("universeId") REFERENCES "universes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_storyArcId_fkey" FOREIGN KEY ("storyArcId") REFERENCES "story_arcs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_roadmapItemId_fkey" FOREIGN KEY ("roadmapItemId") REFERENCES "episode_roadmap_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_publishedVersionId_fkey" FOREIGN KEY ("publishedVersionId") REFERENCES "episode_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "episode_versions" ADD CONSTRAINT "episode_versions_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "episodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "episode_versions" ADD CONSTRAINT "episode_versions_generationRunId_fkey" FOREIGN KEY ("generationRunId") REFERENCES "generation_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "episode_events" ADD CONSTRAINT "episode_events_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "episodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "episode_events" ADD CONSTRAINT "episode_events_episodeVersionId_fkey" FOREIGN KEY ("episodeVersionId") REFERENCES "episode_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "canonical_events" ADD CONSTRAINT "canonical_events_universeId_fkey" FOREIGN KEY ("universeId") REFERENCES "universes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "canonical_events" ADD CONSTRAINT "canonical_events_storyArcId_fkey" FOREIGN KEY ("storyArcId") REFERENCES "story_arcs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "canonical_events" ADD CONSTRAINT "canonical_events_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "episodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "canonical_events" ADD CONSTRAINT "canonical_events_episodeVersionId_fkey" FOREIGN KEY ("episodeVersionId") REFERENCES "episode_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "character_knowledge" ADD CONSTRAINT "character_knowledge_universeId_fkey" FOREIGN KEY ("universeId") REFERENCES "universes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "character_knowledge" ADD CONSTRAINT "character_knowledge_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "characters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "character_knowledge" ADD CONSTRAINT "character_knowledge_canonicalEventId_fkey" FOREIGN KEY ("canonicalEventId") REFERENCES "canonical_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "character_knowledge" ADD CONSTRAINT "character_knowledge_sourceCharacterId_fkey" FOREIGN KEY ("sourceCharacterId") REFERENCES "characters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plot_threads" ADD CONSTRAINT "plot_threads_universeId_fkey" FOREIGN KEY ("universeId") REFERENCES "universes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plot_threads" ADD CONSTRAINT "plot_threads_storyArcId_fkey" FOREIGN KEY ("storyArcId") REFERENCES "story_arcs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plot_threads" ADD CONSTRAINT "plot_threads_introducedByEpisodeId_fkey" FOREIGN KEY ("introducedByEpisodeId") REFERENCES "episodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plot_threads" ADD CONSTRAINT "plot_threads_resolvedByEpisodeId_fkey" FOREIGN KEY ("resolvedByEpisodeId") REFERENCES "episodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memory_records" ADD CONSTRAINT "memory_records_universeId_fkey" FOREIGN KEY ("universeId") REFERENCES "universes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memory_records" ADD CONSTRAINT "memory_records_storyArcId_fkey" FOREIGN KEY ("storyArcId") REFERENCES "story_arcs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memory_records" ADD CONSTRAINT "memory_records_characterId_fkey" FOREIGN KEY ("characterId") REFERENCES "characters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memory_records" ADD CONSTRAINT "memory_records_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "episodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposed_memory_changes" ADD CONSTRAINT "proposed_memory_changes_generationRunId_fkey" FOREIGN KEY ("generationRunId") REFERENCES "generation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposed_memory_changes" ADD CONSTRAINT "proposed_memory_changes_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "episodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposed_memory_changes" ADD CONSTRAINT "proposed_memory_changes_episodeVersionId_fkey" FOREIGN KEY ("episodeVersionId") REFERENCES "episode_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_runs" ADD CONSTRAINT "generation_runs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_runs" ADD CONSTRAINT "generation_runs_universeId_fkey" FOREIGN KEY ("universeId") REFERENCES "universes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_runs" ADD CONSTRAINT "generation_runs_storyArcId_fkey" FOREIGN KEY ("storyArcId") REFERENCES "story_arcs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generation_runs" ADD CONSTRAINT "generation_runs_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "episodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_universeId_fkey" FOREIGN KEY ("universeId") REFERENCES "universes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playback_progress" ADD CONSTRAINT "playback_progress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playback_progress" ADD CONSTRAINT "playback_progress_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "episodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "playback_progress" ADD CONSTRAINT "playback_progress_episodeVersionId_fkey" FOREIGN KEY ("episodeVersionId") REFERENCES "episode_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- pgvector HNSW cosine distance index for semantic memory retrieval
CREATE INDEX IF NOT EXISTS "memory_records_embedding_hnsw_idx"
  ON "memory_records" USING hnsw ("embedding" vector_cosine_ops);


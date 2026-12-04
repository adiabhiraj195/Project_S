-- CreateEnum
CREATE TYPE "CreationSessionMode" AS ENUM ('onboarding', 'story_director');

-- CreateEnum
CREATE TYPE "CreationSessionStatus" AS ENUM ('active', 'paused', 'completed', 'archived');

-- CreateEnum
CREATE TYPE "CreationStage" AS ENUM ('idea_capture', 'concept_review', 'concept_approval', 'universe_building', 'world_foundation_review', 'character_review', 'universe_review', 'universe_approval', 'arc_building', 'arc_review', 'arc_approval', 'episode_building', 'episode_review', 'episode_approval', 'completed', 'story_director');

-- CreateEnum
CREATE TYPE "CreationMessageRole" AS ENUM ('user', 'assistant', 'system');

-- CreateEnum
CREATE TYPE "CreationMessageType" AS ENUM ('text', 'status', 'review_prompt', 'question', 'error', 'summary');

-- CreateEnum
CREATE TYPE "CreationArtifactType" AS ENUM ('story_concept', 'world_foundation', 'character_collection', 'relationship_overview', 'universe_summary', 'story_arc', 'episode_roadmap', 'episode_draft');

-- CreateEnum
CREATE TYPE "CreationArtifactStatus" AS ENUM ('draft', 'in_review', 'revision_requested', 'approved', 'superseded');

-- CreateEnum
CREATE TYPE "ArtifactSource" AS ENUM ('ai', 'user', 'mixed');

-- CreateEnum
CREATE TYPE "CreationAnalyticsEventName" AS ENUM ('studio_session_started', 'idea_submitted', 'concept_approved', 'universe_workflow_started', 'universe_approved', 'arc_workflow_started', 'arc_approved', 'episode_1_workflow_started', 'episode_1_approved', 'revision_requested', 'direct_edit_saved', 'session_paused', 'session_resumed', 'workflow_failed');

-- CreateTable
CREATE TABLE "creation_sessions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "universeId" UUID,
    "storyArcId" UUID,
    "episodeId" UUID,
    "mode" "CreationSessionMode" NOT NULL DEFAULT 'onboarding',
    "status" "CreationSessionStatus" NOT NULL DEFAULT 'active',
    "stage" "CreationStage" NOT NULL DEFAULT 'idea_capture',
    "title" TEXT NOT NULL,
    "briefSummary" JSONB NOT NULL DEFAULT '{}',
    "activeArtifactId" UUID,
    "activeGenerationRunId" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "creation_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "creation_messages" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "role" "CreationMessageRole" NOT NULL,
    "messageType" "CreationMessageType" NOT NULL DEFAULT 'text',
    "content" TEXT NOT NULL,
    "structuredPayload" JSONB,
    "clientMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "creation_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "creation_artifacts" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "artifactType" "CreationArtifactType" NOT NULL,
    "status" "CreationArtifactStatus" NOT NULL DEFAULT 'draft',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "source" "ArtifactSource" NOT NULL DEFAULT 'ai',
    "title" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "changeSummary" TEXT,
    "linkedEntityType" TEXT,
    "linkedEntityId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "creation_artifacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "creation_analytics_events" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "eventName" "CreationAnalyticsEventName" NOT NULL,
    "stage" "CreationStage" NOT NULL,
    "artifactType" "CreationArtifactType",
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "creation_analytics_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "creation_sessions_userId_status_updatedAt_idx" ON "creation_sessions"("userId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "creation_sessions_universeId_mode_updatedAt_idx" ON "creation_sessions"("universeId", "mode", "updatedAt");

-- CreateIndex
CREATE INDEX "creation_sessions_activeGenerationRunId_idx" ON "creation_sessions"("activeGenerationRunId");

-- CreateIndex
CREATE INDEX "creation_messages_sessionId_createdAt_idx" ON "creation_messages"("sessionId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "creation_messages_sessionId_clientMessageId_key" ON "creation_messages"("sessionId", "clientMessageId");

-- CreateIndex
CREATE INDEX "creation_artifacts_sessionId_artifactType_status_idx" ON "creation_artifacts"("sessionId", "artifactType", "status");

-- CreateIndex
CREATE INDEX "creation_artifacts_sessionId_createdAt_idx" ON "creation_artifacts"("sessionId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "creation_artifacts_sessionId_artifactType_revision_key" ON "creation_artifacts"("sessionId", "artifactType", "revision");

-- CreateIndex
CREATE INDEX "creation_analytics_events_sessionId_createdAt_idx" ON "creation_analytics_events"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "creation_analytics_events_userId_eventName_createdAt_idx" ON "creation_analytics_events"("userId", "eventName", "createdAt");

-- AddForeignKey
ALTER TABLE "creation_sessions" ADD CONSTRAINT "creation_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creation_sessions" ADD CONSTRAINT "creation_sessions_universeId_fkey" FOREIGN KEY ("universeId") REFERENCES "universes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creation_sessions" ADD CONSTRAINT "creation_sessions_storyArcId_fkey" FOREIGN KEY ("storyArcId") REFERENCES "story_arcs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creation_sessions" ADD CONSTRAINT "creation_sessions_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "episodes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creation_sessions" ADD CONSTRAINT "creation_sessions_activeGenerationRunId_fkey" FOREIGN KEY ("activeGenerationRunId") REFERENCES "generation_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creation_messages" ADD CONSTRAINT "creation_messages_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "creation_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creation_artifacts" ADD CONSTRAINT "creation_artifacts_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "creation_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creation_analytics_events" ADD CONSTRAINT "creation_analytics_events_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "creation_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "creation_analytics_events" ADD CONSTRAINT "creation_analytics_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

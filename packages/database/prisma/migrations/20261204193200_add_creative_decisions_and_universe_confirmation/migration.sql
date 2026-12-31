-- CreateEnum
CREATE TYPE "CreativeDecisionStatus" AS ENUM ('user_established', 'ai_proposed', 'user_approved', 'user_rejected', 'needs_clarification');

-- CreateEnum
CREATE TYPE "CreativeDecisionOrigin" AS ENUM ('user', 'ai', 'system');

-- AlterEnum
ALTER TYPE "CreationStage" ADD VALUE 'universe_creation_confirmation';

-- AlterEnum
ALTER TYPE "CreationArtifactType" ADD VALUE 'universe_creation_brief';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "CreationAnalyticsEventName" ADD VALUE 'concept_readiness_evaluated';
ALTER TYPE "CreationAnalyticsEventName" ADD VALUE 'universe_brief_generated';
ALTER TYPE "CreationAnalyticsEventName" ADD VALUE 'universe_creation_authorized';

-- AlterTable
ALTER TABLE "creation_sessions" ADD COLUMN     "creativeState" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "creation_decisions" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "decisionKey" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "status" "CreativeDecisionStatus" NOT NULL,
    "origin" "CreativeDecisionOrigin" NOT NULL,
    "rationale" TEXT,
    "relatedSections" JSONB NOT NULL DEFAULT '[]',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "artifactType" "CreationArtifactType",
    "artifactRevision" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "creation_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "universe_creation_authorizations" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "conceptArtifactId" UUID NOT NULL,
    "conceptRevision" INTEGER NOT NULL,
    "briefArtifactId" UUID NOT NULL,
    "briefRevision" INTEGER NOT NULL,
    "authorizationMethod" TEXT NOT NULL,
    "authorizationText" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "universeId" UUID,
    "generationRunId" UUID,
    "jobId" TEXT,
    "authorizedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "universe_creation_authorizations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "creation_decisions_sessionId_status_updatedAt_idx" ON "creation_decisions"("sessionId", "status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "creation_decisions_sessionId_decisionKey_key" ON "creation_decisions"("sessionId", "decisionKey");

-- CreateIndex
CREATE UNIQUE INDEX "universe_creation_authorizations_idempotencyKey_key" ON "universe_creation_authorizations"("idempotencyKey");

-- CreateIndex
CREATE INDEX "universe_creation_authorizations_sessionId_authorizedAt_idx" ON "universe_creation_authorizations"("sessionId", "authorizedAt");

-- CreateIndex
CREATE UNIQUE INDEX "universe_creation_authorizations_sessionId_conceptRevision__key" ON "universe_creation_authorizations"("sessionId", "conceptRevision", "briefRevision");

-- AddForeignKey
ALTER TABLE "creation_decisions" ADD CONSTRAINT "creation_decisions_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "creation_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "universe_creation_authorizations" ADD CONSTRAINT "universe_creation_authorizations_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "creation_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

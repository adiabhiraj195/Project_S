-- AlterEnum
ALTER TYPE "CreationAnalyticsEventName" ADD VALUE IF NOT EXISTS 'conversation_summarized';
ALTER TYPE "CreationAnalyticsEventName" ADD VALUE IF NOT EXISTS 'strategy_proposed';
ALTER TYPE "CreationAnalyticsEventName" ADD VALUE IF NOT EXISTS 'impact_analyzed';
ALTER TYPE "CreationAnalyticsEventName" ADD VALUE IF NOT EXISTS 'change_plan_created';
ALTER TYPE "CreationAnalyticsEventName" ADD VALUE IF NOT EXISTS 'change_plan_approved';
ALTER TYPE "CreationAnalyticsEventName" ADD VALUE IF NOT EXISTS 'change_plan_rejected';
ALTER TYPE "CreationAnalyticsEventName" ADD VALUE IF NOT EXISTS 'arc_restructured';
ALTER TYPE "CreationAnalyticsEventName" ADD VALUE IF NOT EXISTS 'story_explained';

-- AlterEnum
ALTER TYPE "CreativeDecisionStatus" ADD VALUE IF NOT EXISTS 'superseded';

-- AlterTable
ALTER TABLE "creation_decisions"
  ADD COLUMN IF NOT EXISTS "sourceMessageId" UUID,
  ADD COLUMN IF NOT EXISTS "confidence" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "relatedDecisionIds" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS "supersededByDecisionId" UUID;

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "StoryDependencyType" AS ENUM ('defines', 'constrains', 'references', 'motivates', 'setups', 'pays_off', 'contradicts', 'depends_on');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "StoryDependencyProvenance" AS ENUM ('deterministic', 'workflow', 'proposed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "StoryDependencyStatus" AS ENUM ('active', 'stale', 'superseded');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "ChangePlanScope" AS ENUM ('minor_surgical', 'moderate_revision', 'major_structural');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "StoryChangePlanStatus" AS ENUM ('proposed', 'approved', 'executing', 'executed', 'partially_executed', 'rejected', 'superseded', 'failed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "story_dependencies" (
  "id" UUID NOT NULL,
  "sessionId" UUID NOT NULL,
  "dependencyKey" TEXT NOT NULL,
  "sourceType" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "sourceField" TEXT NOT NULL DEFAULT '',
  "targetType" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "targetField" TEXT NOT NULL DEFAULT '',
  "dependencyType" "StoryDependencyType" NOT NULL,
  "description" TEXT NOT NULL,
  "provenance" "StoryDependencyProvenance" NOT NULL DEFAULT 'deterministic',
  "confidence" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  "status" "StoryDependencyStatus" NOT NULL DEFAULT 'active',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "story_dependencies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "story_change_plans" (
  "id" UUID NOT NULL,
  "sessionId" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "creativeRationale" TEXT NOT NULL,
  "tradeoffs" JSONB NOT NULL DEFAULT '[]',
  "scope" "ChangePlanScope" NOT NULL,
  "status" "StoryChangePlanStatus" NOT NULL DEFAULT 'proposed',
  "impactReport" JSONB NOT NULL,
  "operations" JSONB NOT NULL,
  "sourceMessageId" UUID,
  "approvedMessageId" UUID,
  "executionSummary" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "story_change_plans_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "story_dependencies_sessionId_dependencyKey_key" ON "story_dependencies"("sessionId", "dependencyKey");
CREATE INDEX IF NOT EXISTS "story_dependencies_sessionId_status_sourceType_sourceId_idx" ON "story_dependencies"("sessionId", "status", "sourceType", "sourceId");
CREATE INDEX IF NOT EXISTS "story_dependencies_sessionId_status_targetType_targetId_idx" ON "story_dependencies"("sessionId", "status", "targetType", "targetId");
CREATE INDEX IF NOT EXISTS "story_change_plans_sessionId_status_updatedAt_idx" ON "story_change_plans"("sessionId", "status", "updatedAt");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "story_dependencies" ADD CONSTRAINT "story_dependencies_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "creation_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "story_change_plans" ADD CONSTRAINT "story_change_plans_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "creation_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

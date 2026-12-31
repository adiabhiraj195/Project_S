-- AlterEnum
ALTER TYPE "WorkflowType" ADD VALUE IF NOT EXISTS 'episode_format_conversion';

-- CreateEnum
CREATE TYPE "VersionGenerationStatus" AS ENUM ('queued', 'generating', 'validating', 'evaluating', 'completed', 'failed');

-- CreateEnum
CREATE TYPE "VersionReviewStatus" AS ENUM ('pending_review', 'approved', 'rejected', 'superseded');

-- AlterTable
ALTER TABLE "episode_versions"
  ADD COLUMN IF NOT EXISTS "outputFormat" "OutputFormat" NOT NULL DEFAULT 'audio_drama',
  ADD COLUMN IF NOT EXISTS "sourceVersionId" UUID,
  ADD COLUMN IF NOT EXISTS "sourceFormat" "OutputFormat",
  ADD COLUMN IF NOT EXISTS "generationStatus" "VersionGenerationStatus" NOT NULL DEFAULT 'completed',
  ADD COLUMN IF NOT EXISTS "reviewStatus" "VersionReviewStatus" NOT NULL DEFAULT 'pending_review',
  ADD COLUMN IF NOT EXISTS "storyPreservationReport" JSONB,
  ADD COLUMN IF NOT EXISTS "approvedBy" UUID,
  ADD COLUMN IF NOT EXISTS "approvedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "reviewComment" TEXT,
  ADD COLUMN IF NOT EXISTS "generationMetadata" JSONB NOT NULL DEFAULT '{}';

-- Backfill existing episode_versions from parent episode / structuredContent
UPDATE "episode_versions" AS ev
SET
  "outputFormat" = COALESCE(
    CASE
      WHEN ev."structuredContent"->>'outputFormat' IN ('novel_prose', 'short_story', 'screenplay', 'audio_drama', 'audiobook_narration', 'stage_play', 'interactive_fiction', 'prose', 'narration_script')
        THEN (ev."structuredContent"->>'outputFormat')::"OutputFormat"
      WHEN ev."structuredContent"->>'format' IN ('novel_prose', 'short_story', 'screenplay', 'audio_drama', 'audiobook_narration', 'stage_play', 'interactive_fiction', 'prose', 'narration_script')
        THEN (ev."structuredContent"->>'format')::"OutputFormat"
      ELSE NULL
    END,
    e."format"
  ),
  "reviewStatus" = CASE
    WHEN ev."isPublished" = true THEN 'approved'::"VersionReviewStatus"
    WHEN e."status" = 'rejected' AND ev."version" = e."currentDraftVersion" THEN 'rejected'::"VersionReviewStatus"
    ELSE 'pending_review'::"VersionReviewStatus"
  END,
  "approvedAt" = CASE
    WHEN ev."isPublished" = true THEN ev."createdAt"
    ELSE NULL
  END,
  "generationStatus" = 'completed'::"VersionGenerationStatus"
FROM "episodes" AS e
WHERE e."id" = ev."episodeId";

-- CreateIndex
CREATE INDEX IF NOT EXISTS "episode_versions_episodeId_generationStatus_idx" ON "episode_versions"("episodeId", "generationStatus");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "episode_versions_episodeId_reviewStatus_idx" ON "episode_versions"("episodeId", "reviewStatus");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "episode_versions_sourceVersionId_idx" ON "episode_versions"("sourceVersionId");

-- CreatePartialUniqueIndex to prevent concurrent duplicate active format conversions
CREATE UNIQUE INDEX IF NOT EXISTS "episode_versions_active_conversion_unique_idx"
  ON "episode_versions"("episodeId", "outputFormat")
  WHERE "sourceVersionId" IS NOT NULL
    AND "generationStatus" IN ('queued', 'generating', 'validating', 'evaluating');

-- AddForeignKey
ALTER TABLE "episode_versions"
  ADD CONSTRAINT "episode_versions_sourceVersionId_fkey"
  FOREIGN KEY ("sourceVersionId") REFERENCES "episode_versions"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

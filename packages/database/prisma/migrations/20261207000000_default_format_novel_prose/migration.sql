-- Switch default episode output format to novel_prose and keep new arc defaultFormat undecided (null)
ALTER TABLE "story_arcs"
  ALTER COLUMN "autoGenerationConfig" SET DEFAULT '{"enabled":false,"approvalPolicy":"review_required","defaultFormat":null,"defaultDurationMinutes":7,"maxPendingDrafts":1}';

ALTER TABLE "episodes"
  ALTER COLUMN "format" SET DEFAULT 'novel_prose';

ALTER TABLE "episode_versions"
  ALTER COLUMN "outputFormat" SET DEFAULT 'novel_prose';

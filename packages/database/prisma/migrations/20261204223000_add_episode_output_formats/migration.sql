-- Add multi-format episode OutputFormat enum values while preserving legacy values
ALTER TYPE "OutputFormat" ADD VALUE IF NOT EXISTS 'novel_prose';
ALTER TYPE "OutputFormat" ADD VALUE IF NOT EXISTS 'short_story';
ALTER TYPE "OutputFormat" ADD VALUE IF NOT EXISTS 'audiobook_narration';
ALTER TYPE "OutputFormat" ADD VALUE IF NOT EXISTS 'stage_play';
ALTER TYPE "OutputFormat" ADD VALUE IF NOT EXISTS 'interactive_fiction';

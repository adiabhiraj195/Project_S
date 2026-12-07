import {
  EPISODE_FORMAT_CATALOG,
  type OutputFormat,
} from "@story-engine/contracts";

export interface EpisodeFormatOption {
  id: OutputFormat;
  displayName: string;
  description: string;
}

const LEGACY_FORMAT_ITEMS: Record<string, EpisodeFormatOption> = {
  prose: {
    id: "prose",
    displayName: "Prose (Legacy)",
    description: "Legacy prose format preserved for existing drafts",
  },
  narration_script: {
    id: "narration_script",
    displayName: "Narration Script (Legacy)",
    description: "Legacy audio narration script preserved for existing drafts",
  },
};

export function getEpisodeFormatOptions(currentFormat?: OutputFormat): EpisodeFormatOption[] {
  const catalogIds = new Set<string>(EPISODE_FORMAT_CATALOG.map((item) => item.id));
  if (currentFormat && !catalogIds.has(currentFormat)) {
    const legacyItem = LEGACY_FORMAT_ITEMS[currentFormat];
    if (legacyItem) {
      return [...EPISODE_FORMAT_CATALOG, legacyItem];
    }
  }
  return [...EPISODE_FORMAT_CATALOG];
}

export function getEpisodeFormatLabel(format: string | null | undefined): string {
  if (!format) return "Undecided";
  const match =
    EPISODE_FORMAT_CATALOG.find((item) => item.id === format) ?? LEGACY_FORMAT_ITEMS[format];
  if (match) return match.displayName;
  return format.replace(/_/g, " ");
}

export function getEpisodeFormatDescription(format: string | null | undefined): string {
  if (!format) return "No output format selected yet";
  const match =
    EPISODE_FORMAT_CATALOG.find((item) => item.id === format) ?? LEGACY_FORMAT_ITEMS[format];
  return match?.description ?? "";
}

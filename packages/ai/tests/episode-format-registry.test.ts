import { describe, expect, it } from "vitest";
import {
  CANONICAL_EPISODE_FORMAT_IDS,
  LEGACY_EPISODE_FORMAT_IDS,
  audiobookNarrationOutputSchema,
  interactiveFictionOutputSchema,
  novelProseOutputSchema,
  screenplayOutputSchema,
  shortStoryOutputSchema,
  stagePlayOutputSchema,
  structuredEpisodeSchema,
} from "@story-engine/contracts";
import { ValidationError } from "@story-engine/shared";
import {
  EPISODE_FORMAT_REGISTRY,
  buildNarrativeConfigInstructions,
  getEpisodeFormatDefinition,
} from "../src/index.js";

describe("EPISODE_FORMAT_REGISTRY", () => {
  it("contains complete format definitions for all 7 canonical formats and 2 legacy formats", () => {
    for (const formatId of [...CANONICAL_EPISODE_FORMAT_IDS, ...LEGACY_EPISODE_FORMAT_IDS]) {
      const def = getEpisodeFormatDefinition(formatId);
      expect(def.id).toBe(formatId);
      expect(def.displayName.length).toBeGreaterThan(2);
      expect(def.description.length).toBeGreaterThan(5);
      expect(def.systemPrompt.length).toBeGreaterThan(40);
      expect(def.generationInstructions.length).toBeGreaterThan(0);
      expect(def.validationRules.length).toBeGreaterThan(0);
      expect(def.evaluationCriteria.length).toBeGreaterThan(0);
      expect(def.schemaName.length).toBeGreaterThan(5);
      expect(EPISODE_FORMAT_REGISTRY[formatId]).toBe(def);
    }
  });

  it("maps each format to its dedicated Zod output schema", () => {
    expect(getEpisodeFormatDefinition("novel_prose").outputSchema).toBe(novelProseOutputSchema);
    expect(getEpisodeFormatDefinition("short_story").outputSchema).toBe(shortStoryOutputSchema);
    expect(getEpisodeFormatDefinition("screenplay").outputSchema).toBe(screenplayOutputSchema);
    expect(getEpisodeFormatDefinition("audiobook_narration").outputSchema).toBe(
      audiobookNarrationOutputSchema,
    );
    expect(getEpisodeFormatDefinition("stage_play").outputSchema).toBe(stagePlayOutputSchema);
    expect(getEpisodeFormatDefinition("interactive_fiction").outputSchema).toBe(
      interactiveFictionOutputSchema,
    );
    expect(getEpisodeFormatDefinition("audio_drama").outputSchema).toBe(structuredEpisodeSchema);
    expect(getEpisodeFormatDefinition("prose").outputSchema).toBe(structuredEpisodeSchema);
    expect(getEpisodeFormatDefinition("narration_script").outputSchema).toBe(
      structuredEpisodeSchema,
    );
  });

  it("fails loudly with ValidationError on unsupported formats instead of silently falling back", () => {
    expect(() => getEpisodeFormatDefinition("comic_book")).toThrow(ValidationError);
    expect(() => getEpisodeFormatDefinition("")).toThrow(ValidationError);
  });

  it("builds narrative perspective, POV, tense, and style instructions", () => {
    const instructions = buildNarrativeConfigInstructions({
      narrativePerspective: "first_person",
      povCharacterId: "char_cora",
      tense: "present",
      style: "razor-sharp nautical mystery",
    });

    expect(instructions).toContain("Narrative perspective: first person.");
    expect(instructions).toContain("char_cora");
    expect(instructions).toContain("Verb tense: present tense.");
    expect(instructions).toContain("razor-sharp nautical mystery");
  });
});

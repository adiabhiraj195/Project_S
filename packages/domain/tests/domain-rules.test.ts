import { describe, expect, it } from "vitest";
import {
  areRoadmapDependenciesSatisfied,
  calculateWordCountTargets,
  countNarrationWordsFromStructuredEpisode,
  countWords,
  normalizeRelationshipPair,
  resolveRelationshipScopeKey,
  slugifyName,
  validateRoadmapIntegrity,
} from "../src/index.js";

describe("domain rules: word counts", () => {
  it("calculates target, minimum, and maximum word counts within 10% band", () => {
    const targets = calculateWordCountTargets(7, 145, 0.1);
    expect(targets).toEqual({
      targetWordCount: 1015,
      minimumWords: 913,
      maximumWords: 1117,
    });
  });

  it("counts narration words from structured episode beats excluding sound tags", () => {
    const count = countNarrationWordsFromStructuredEpisode({
      schemaVersion: 1,
      episodeTitle: "Test",
      synopsis: "Test",
      format: "audio_drama",
      scenes: [
        {
          id: "s1",
          sequence: 1,
          heading: "INT. ROOM — NIGHT",
          locationId: null,
          environment: "Room",
          time: "night",
          mood: "tense",
          visualDescription: "Dim",
          continuityNotes: [],
          charactersPresent: ["c1"],
          soundDesign: ["Rain"],
          transition: "cut",
          beats: [
            { id: "b1", type: "sound", category: "effect", soundCue: "Loud thunder crash outside" },
            { id: "b2", type: "narration", text: "One two three." },
            { id: "b3", type: "dialogue", speakerCharacterId: "c1", text: "Four five." },
            { id: "b4", type: "action", description: "Six seven.", characterIds: [] },
          ],
        },
      ],
    });
    expect(count).toBe(7);
    expect(countWords("  hello   world  ")).toBe(2);
    expect(countWords("   ")).toBe(0);
  });
});

describe("domain rules: universe & relationships", () => {
  it("normalizes symmetric relationship pairs deterministically", () => {
    const a = normalizeRelationshipPair("char_b", "char_a", true);
    const b = normalizeRelationshipPair("char_a", "char_b", true);
    expect(a).toEqual({ sourceCharacterId: "char_a", targetCharacterId: "char_b" });
    expect(b).toEqual({ sourceCharacterId: "char_a", targetCharacterId: "char_b" });

    const directed = normalizeRelationshipPair("char_b", "char_a", false);
    expect(directed).toEqual({ sourceCharacterId: "char_b", targetCharacterId: "char_a" });
  });

  it("rejects self-referential relationships and enforces scope keys", () => {
    expect(() => normalizeRelationshipPair("char_a", "char_a", true)).toThrow();
    expect(resolveRelationshipScopeKey("UNIVERSE", null)).toEqual({
      scopeType: "UNIVERSE",
      scopeId: null,
      scopeKey: "UNIVERSE",
    });
    expect(() => resolveRelationshipScopeKey("ARC", null)).toThrow();
    expect(slugifyName("The Echo Line (Sample)!")).toBe("the-echo-line-sample");
  });
});

describe("domain rules: roadmap integrity", () => {
  it("accepts valid ordered roadmap dependencies and checks satisfaction", () => {
    const items = [
      { id: "ep1", sequence: 1, dependencies: [] },
      { id: "ep2", sequence: 2, dependencies: ["ep1"] },
      { id: "ep3", sequence: 3, dependencies: ["ep2"] },
    ];
    expect(() => {
      validateRoadmapIntegrity(items);
    }).not.toThrow();

    const now = new Date();
    const base = {
      storyArcId: "arc1",
      title: "T",
      premise: "P",
      objective: "O",
      requiredSetup: [],
      expectedPayoff: "E",
      focusCharacterIds: [],
      plotThreadIds: [],
      expectedCharacterDevelopment: "",
      endingType: "closure" as const,
      estimatedDurationMinutes: 7,
      createdAt: now,
      updatedAt: now,
    };

    const ep1 = { ...base, id: "ep1", sequence: 1, dependencies: [], status: "published" as const };
    const ep2 = {
      ...base,
      id: "ep2",
      sequence: 2,
      dependencies: ["ep1"],
      status: "planned" as const,
    };
    const ep3 = {
      ...base,
      id: "ep3",
      sequence: 3,
      dependencies: ["ep2"],
      status: "planned" as const,
    };

    expect(areRoadmapDependenciesSatisfied(ep2, [ep1, ep2, ep3])).toEqual({
      satisfied: true,
      unmetDependencyIds: [],
    });
    expect(areRoadmapDependenciesSatisfied(ep3, [ep1, ep2, ep3])).toEqual({
      satisfied: false,
      unmetDependencyIds: ["ep2"],
    });
  });

  it("rejects duplicate sequence numbers and backward or cyclic dependencies", () => {
    expect(() => {
      validateRoadmapIntegrity([
        { id: "ep1", sequence: 1, dependencies: [] },
        { id: "ep2", sequence: 1, dependencies: [] },
      ]);
    }).toThrow(/Duplicate roadmap sequence/);

    expect(() => {
      validateRoadmapIntegrity([
        { id: "ep1", sequence: 1, dependencies: ["ep2"] },
        { id: "ep2", sequence: 2, dependencies: [] },
      ]);
    }).toThrow(/cannot depend on later or equal sequence/);
  });
});

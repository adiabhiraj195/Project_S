import { describe, expect, it } from "vitest";
import type {
  AudiobookNarrationOutput,
  InteractiveFictionOutput,
  NovelProseOutput,
  ScreenplayOutput,
  ShortStoryOutput,
  StagePlayOutput,
  StructuredEpisode,
} from "@story-engine/contracts";
import {
  assessFormatWordCountTolerance,
  countFormatWordCount,
  normalizeFormatOutputToStructuredEpisode,
  renderStructuredEpisode,
  validateEpisodeForFormat,
  validateInteractiveFictionGraph,
} from "../src/index.js";

const characterNames = new Map<string, string>([
  ["cora", "Cora Vance"],
  ["maren", "Maren Pike"],
]);

describe("Multi-format normalization, validation, word budgets, and rendering", () => {
  it("renders same underlying story events across all 7 canonical formats accurately", () => {
    const sharedTitle = "Signal Over Basalt";
    const sharedSynopsis = "Cora and Maren capture proof of the sunken beacon.";

    const novelPayload: NovelProseOutput = {
      schemaVersion: 1,
      outputFormat: "novel_prose",
      episodeTitle: sharedTitle,
      synopsis: sharedSynopsis,
      narrativePerspective: "third_person_limited",
      tense: "past",
      sections: [
        {
          id: "sec_1",
          sequence: 1,
          heading: "I. The Brass Gallery",
          locationId: "loc_1",
          time: "Midnight",
          mood: "Foreboding",
          charactersPresent: ["cora", "maren"],
          continuityNotes: ["Counterfeit pulse traces to submerged Tower Four."],
          paragraphs: [
            {
              id: "p_1",
              kind: "narrative",
              text: "Freezing gale wind rattled the lantern panes as Cora calibrated the brass bearing ring.",
              characterIds: ["cora"],
            },
            {
              id: "p_2",
              kind: "dialogue",
              speakerCharacterId: "cora",
              characterIds: ["cora", "maren"],
              text: '"It answers from submerged Tower Four," she murmured.',
            },
          ],
        },
      ],
    };

    const novelStructured = normalizeFormatOutputToStructuredEpisode({
      rawOutput: novelPayload,
      outputFormat: "novel_prose",
    });
    const novelRendered = renderStructuredEpisode(novelStructured, { characterNames });
    expect(novelRendered.format).toBe("novel_prose");
    expect(novelRendered.outputFormat).toBe("novel_prose");
    expect(novelRendered.text).toContain("Freezing gale wind rattled");
    expect(novelRendered.text).not.toContain("[SFX");
    expect(novelRendered.text).not.toContain("[MUSIC");
    expect(novelRendered.text).not.toContain("INT.");
    expect(validateEpisodeForFormat(novelStructured, "novel_prose").passed).toBe(true);

    const shortPayload: ShortStoryOutput = {
      schemaVersion: 1,
      outputFormat: "short_story",
      episodeTitle: sharedTitle,
      synopsis: sharedSynopsis,
      openingHook: "At dead tide, the harbor prism answered from under black water.",
      centralConflict: "Cora and Maren must record the signal before dawn.",
      endingResolution: "The wax cylinder locks the bearing forever.",
      sections: novelPayload.sections,
    };
    const shortStructured = normalizeFormatOutputToStructuredEpisode({
      rawOutput: shortPayload,
      outputFormat: "short_story",
    });
    const shortRendered = renderStructuredEpisode(shortStructured, { characterNames });
    expect(shortRendered.outputFormat).toBe("short_story");
    expect(shortRendered.text).not.toContain("[SFX");
    expect(validateEpisodeForFormat(shortStructured, "short_story").passed).toBe(true);

    const screenplayPayload: ScreenplayOutput = {
      schemaVersion: 1,
      outputFormat: "screenplay",
      episodeTitle: sharedTitle,
      synopsis: sharedSynopsis,
      scenes: [
        {
          id: "sc_1",
          sequence: 1,
          slugline: "INT. NORTH SPIRE LANTERN GALLERY - NIGHT",
          locationId: "loc_1",
          timeOfDay: "NIGHT",
          mood: "Foreboding",
          charactersPresent: ["cora", "maren"],
          continuityNotes: ["Counterfeit pulse traces to submerged Tower Four."],
          elements: [
            {
              id: "el_1",
              type: "action",
              text: "Rain sheets the lantern glass. CORA locks the brass calipers over the sea chart.",
              characterIds: ["cora"],
            },
            {
              id: "el_2",
              type: "dialogue",
              speakerCharacterId: "cora",
              parenthetical: "under her breath",
              text: "It answers from submerged Tower Four.",
            },
            {
              id: "el_3",
              type: "transition",
              transitionText: "CUT TO:",
            },
          ],
        },
      ],
    };
    const screenplayStructured = normalizeFormatOutputToStructuredEpisode({
      rawOutput: screenplayPayload,
      outputFormat: "screenplay",
    });
    const screenplayRendered = renderStructuredEpisode(screenplayStructured, { characterNames });
    expect(screenplayRendered.outputFormat).toBe("screenplay");
    expect(screenplayRendered.text).toContain("INT. NORTH SPIRE LANTERN GALLERY - NIGHT");
    expect(screenplayRendered.text).toContain("CORA VANCE");
    expect(screenplayRendered.text).toContain("(under her breath)");
    expect(screenplayRendered.text).not.toContain("[SFX");
    expect(validateEpisodeForFormat(screenplayStructured, "screenplay").passed).toBe(true);

    const audiobookPayload: AudiobookNarrationOutput = {
      schemaVersion: 1,
      outputFormat: "audiobook_narration",
      episodeTitle: sharedTitle,
      synopsis: sharedSynopsis,
      segments: [
        {
          id: "seg_1",
          sequence: 1,
          sectionTitle: "Part One: North Spire",
          locationId: "loc_1",
          time: "Midnight",
          mood: "Tense",
          charactersPresent: ["cora", "maren"],
          continuityNotes: ["Counterfeit pulse traces to submerged Tower Four."],
          passages: [
            {
              id: "pas_1",
              kind: "narration",
              text: "Above the freezing channel, the lantern glass hummed with warning.",
              characterIds: ["cora"],
            },
            {
              id: "pas_2",
              kind: "spoken_dialogue",
              speakerCharacterId: "cora",
              characterIds: ["cora", "maren"],
              text: '"Hold the prism shutter steady, Maren," Cora whispered.',
            },
          ],
        },
      ],
    };
    const audiobookStructured = normalizeFormatOutputToStructuredEpisode({
      rawOutput: audiobookPayload,
      outputFormat: "audiobook_narration",
    });
    const audiobookRendered = renderStructuredEpisode(audiobookStructured, { characterNames });
    expect(audiobookRendered.outputFormat).toBe("audiobook_narration");
    expect(audiobookRendered.text).toContain("Above the freezing channel");
    expect(audiobookRendered.text).not.toContain("[SFX");
    expect(audiobookRendered.text).not.toContain("[AUDIO CUE");
    expect(validateEpisodeForFormat(audiobookStructured, "audiobook_narration").passed).toBe(true);

    const stagePlayPayload: StagePlayOutput = {
      schemaVersion: 1,
      outputFormat: "stage_play",
      episodeTitle: sharedTitle,
      synopsis: sharedSynopsis,
      castList: [
        { characterId: "cora", roleDescription: "Senior lighthouse watchkeeper" },
        { characterId: "maren", roleDescription: "Acoustic specialist" },
      ],
      setAndProps: ["Brass prism frame center stage", "Wax cylinder recorder"],
      acts: [
        {
          id: "act_1",
          actNumber: 1,
          actTitle: "Act I",
          scenes: [
            {
              id: "sc_1",
              sequence: 1,
              heading: "Scene 1 — North Spire Gallery",
              locationId: "loc_1",
              time: "Midnight",
              mood: "Tense",
              settingDescription: "Timber gallery platform surrounded by storm shadow.",
              propsUsed: ["Wax cylinder recorder"],
              charactersPresent: ["cora", "maren"],
              continuityNotes: ["Counterfeit pulse traces to submerged Tower Four."],
              elements: [
                {
                  id: "sd_1",
                  type: "stage_direction",
                  directionType: "lighting_cue",
                  text: "Cold blue beam sweeps across center stage.",
                  characterIds: [],
                },
                {
                  id: "dl_1",
                  type: "dialogue",
                  speakerCharacterId: "cora",
                  stageNote: "leaning over the chart",
                  text: "The pulse belongs to submerged Tower Four.",
                },
              ],
            },
          ],
        },
      ],
    };
    const stagePlayStructured = normalizeFormatOutputToStructuredEpisode({
      rawOutput: stagePlayPayload,
      outputFormat: "stage_play",
    });
    const stagePlayRendered = renderStructuredEpisode(stagePlayStructured, { characterNames });
    expect(stagePlayRendered.outputFormat).toBe("stage_play");
    expect(stagePlayRendered.text).toContain("CAST");
    expect(stagePlayRendered.text).toContain("SET & PROPS");
    expect(stagePlayRendered.text).toContain("CORA VANCE");
    expect(validateEpisodeForFormat(stagePlayStructured, "stage_play").passed).toBe(true);

    const interactivePayload: InteractiveFictionOutput = {
      schemaVersion: 1,
      outputFormat: "interactive_fiction",
      episodeTitle: sharedTitle,
      synopsis: sharedSynopsis,
      startNodeId: "node_watch",
      initialState: { cylinderRecorded: false },
      canonAnchors: ["Counterfeit pulse traces to submerged Tower Four."],
      nodes: [
        {
          id: "node_watch",
          sequence: 1,
          title: "Watch Gallery",
          locationId: "loc_1",
          time: "Midnight",
          mood: "Tense",
          charactersPresent: ["cora", "maren"],
          continuityNotes: ["Tower Four signal active."],
          narrativeText: "Two levers gleam beside the rotating brass lens.",
          stateChanges: {},
          isEnding: false,
          choices: [
            {
              id: "ch_record",
              label: "Record on wax cylinder",
              targetNodeId: "node_canon",
              consequenceSummary: "Captures proof for the Admiralty.",
              stateEffects: { cylinderRecorded: true },
              isCanonPath: true,
            },
            {
              id: "ch_flare",
              label: "Fire warning flare",
              targetNodeId: "node_alt",
              consequenceSummary: "Scatters smugglers without proof.",
              stateEffects: { flareFired: true },
              isCanonPath: false,
            },
          ],
        },
        {
          id: "node_canon",
          sequence: 2,
          title: "Canon Recording",
          locationId: "loc_1",
          time: "Midnight",
          mood: "Resolute",
          charactersPresent: ["cora", "maren"],
          continuityNotes: [],
          narrativeText: "The stylus engraves the exact bearing of Tower Four.",
          stateChanges: { cylinderRecorded: true },
          isEnding: true,
          endingType: "canon_continuation",
          choices: [],
        },
        {
          id: "node_alt",
          sequence: 3,
          title: "Crimson Sky",
          locationId: "loc_1",
          time: "Midnight",
          mood: "Hollow",
          charactersPresent: ["cora"],
          continuityNotes: [],
          narrativeText: "The signal dies beneath the swell before Maren arrives.",
          stateChanges: {},
          isEnding: true,
          endingType: "alternate_outcome",
          choices: [],
        },
      ],
    };
    const ifStructured = normalizeFormatOutputToStructuredEpisode({
      rawOutput: interactivePayload,
      outputFormat: "interactive_fiction",
    });
    const ifRendered = renderStructuredEpisode(ifStructured, { characterNames });
    expect(ifRendered.outputFormat).toBe("interactive_fiction");
    expect(ifRendered.text).toContain("Start Node: node_watch");
    expect(ifRendered.text).toContain("1. Record on wax cylinder -> node_canon");
    expect(validateEpisodeForFormat(ifStructured, "interactive_fiction").passed).toBe(true);

    const audioDramaRaw: StructuredEpisode = {
      schemaVersion: 1,
      episodeTitle: sharedTitle,
      synopsis: sharedSynopsis,
      format: "audio_drama",
      outputFormat: "audio_drama",
      scenes: [
        {
          id: "sc_1",
          sequence: 1,
          heading: "INT. LANTERN GALLERY - NIGHT",
          locationId: "loc_1",
          environment: "Brass prism gallery in storm",
          time: "Midnight",
          mood: "Tense",
          visualDescription: "Rotating lens",
          continuityNotes: ["Tower Four pulse recorded."],
          charactersPresent: ["cora", "maren"],
          soundDesign: ["Foghorn", "Prism hum"],
          transition: "Fade out",
          beats: [
            {
              id: "b_1",
              type: "sound",
              category: "effect",
              soundCue: "Heavy brass latch clicks shut",
              intensity: "moderate",
            },
            {
              id: "b_2",
              type: "dialogue",
              speakerCharacterId: "cora",
              text: "It comes from submerged Tower Four.",
              delivery: "urgent whisper",
            },
          ],
        },
      ],
    };
    const audioRendered = renderStructuredEpisode(audioDramaRaw, { characterNames });
    expect(audioRendered.text).toContain("[SFX | moderate]: Heavy brass latch clicks shut");
    expect(audioRendered.text).toContain("CORA VANCE");
    expect(validateEpisodeForFormat(audioDramaRaw, "audio_drama").passed).toBe(true);
  });

  it("flags SFX/audio-cue contamination in novel_prose, audiobook_narration, and screenplay", () => {
    const pollutedNovel: StructuredEpisode = {
      schemaVersion: 1,
      episodeTitle: "Leaked Cues",
      synopsis: "Contains disallowed SFX cue.",
      format: "novel_prose",
      outputFormat: "novel_prose",
      scenes: [
        {
          id: "sc_1",
          sequence: 1,
          heading: "Chapter 1",
          locationId: null,
          environment: "Pier",
          time: "Night",
          mood: "Tense",
          visualDescription: "Dark storm swells crash beneath the pier.",
          continuityNotes: [],
          charactersPresent: ["cora"],
          soundDesign: [],
          transition: "Scene break",
          beats: [
            {
              id: "b_1",
              type: "narration",
              text: "[SFX: THUNDER] The harbor went dark while rain hammered the pilings.",
            },
          ],
        },
      ],
    };

    const novelReport = validateEpisodeForFormat(pollutedNovel, "novel_prose");
    expect(novelReport.passed).toBe(false);
    expect(novelReport.blockerCount).toBeGreaterThan(0);

    const audiobookReport = validateEpisodeForFormat(
      { ...pollutedNovel, format: "audiobook_narration", outputFormat: "audiobook_narration" },
      "audiobook_narration",
    );
    expect(audiobookReport.passed).toBe(false);

    const brokenScreenplay: StructuredEpisode = {
      schemaVersion: 1,
      episodeTitle: "Bad Script",
      synopsis: "Missing slugline and polluted cue.",
      format: "screenplay",
      outputFormat: "screenplay",
      scenes: [
        {
          id: "sc_1",
          sequence: 1,
          heading: "Chapter One In The Harbor",
          locationId: null,
          environment: "Harbor",
          time: "Night",
          mood: "Tense",
          visualDescription: "Fog obscures the pier.",
          continuityNotes: [],
          charactersPresent: [],
          soundDesign: [],
          transition: "Cut",
          beats: [
            {
              id: "b_1",
              type: "sound",
              category: "effect",
              soundCue: "Crash",
              intensity: "prominent",
            },
          ],
        },
      ],
    };
    const spReport = validateEpisodeForFormat(brokenScreenplay, "screenplay");
    expect(spReport.passed).toBe(false);
    expect(spReport.blockerCount).toBeGreaterThanOrEqual(2);
  });

  it("validates interactive_fiction graph integrity: broken targets, unreachable nodes, and trapped loops", () => {
    const brokenIf: InteractiveFictionOutput = {
      schemaVersion: 1,
      outputFormat: "interactive_fiction",
      episodeTitle: "Broken Graph",
      synopsis: "Tests graph checks.",
      startNodeId: "start",
      initialState: {},
      canonAnchors: [],
      nodes: [
        {
          id: "start",
          sequence: 1,
          title: "Start",
          locationId: null,
          time: "Night",
          mood: "Tense",
          charactersPresent: [],
          continuityNotes: [],
          narrativeText: "Choose carefully.",
          stateChanges: {},
          isEnding: false,
          choices: [
            {
              id: "c_bad",
              label: "Open phantom door",
              targetNodeId: "nonexistent_node",
              consequenceSummary: "Broken link",
              stateEffects: {},
            },
            {
              id: "c_loop",
              label: "Enter loop",
              targetNodeId: "trapped_a",
              consequenceSummary: "Cycles forever",
              stateEffects: {},
            },
          ],
        },
        {
          id: "trapped_a",
          sequence: 2,
          title: "Trapped Room",
          locationId: null,
          time: "Night",
          mood: "Tense",
          charactersPresent: [],
          continuityNotes: [],
          narrativeText: "Nowhere to exit.",
          stateChanges: {},
          isEnding: false,
          choices: [
            {
              id: "c_back",
              label: "Circle back",
              targetNodeId: "trapped_a",
              consequenceSummary: "Stuck",
              stateEffects: {},
            },
          ],
        },
        {
          id: "island_end",
          sequence: 3,
          title: "Unreachable Island",
          locationId: null,
          time: "Night",
          mood: "Calm",
          charactersPresent: [],
          continuityNotes: [],
          narrativeText: "Never reachable.",
          stateChanges: {},
          isEnding: true,
          endingType: "alternate_outcome",
          choices: [],
        },
      ],
    };

    const issues = validateInteractiveFictionGraph(brokenIf);
    const ruleIds = issues.map((issue) => issue.ruleId);
    expect(ruleIds).toContain("if_broken_choice_target");
    expect(ruleIds).toContain("if_unreachable_node");
    expect(ruleIds).toContain("if_trapped_cycle");
  });

  it("measures longest playable path word count for interactive_fiction rather than summing all branches", () => {
    const branchWords = Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ");
    const ifPayload: InteractiveFictionOutput = {
      schemaVersion: 1,
      outputFormat: "interactive_fiction",
      episodeTitle: "Budgeted Choice",
      synopsis: "Tests longest path measurement.",
      startNodeId: "n1",
      initialState: {},
      canonAnchors: [],
      nodes: [
        {
          id: "n1",
          sequence: 1,
          title: "Node 1",
          locationId: null,
          time: "Night",
          mood: "Tense",
          charactersPresent: [],
          continuityNotes: [],
          narrativeText: branchWords, // 120 words
          stateChanges: {},
          isEnding: false,
          choices: [
            {
              id: "c1",
              label: "Path A",
              targetNodeId: "n2",
              consequenceSummary: "Longer",
              stateEffects: {},
            },
            {
              id: "c2",
              label: "Path B",
              targetNodeId: "n3",
              consequenceSummary: "Shorter",
              stateEffects: {},
            },
          ],
        },
        {
          id: "n2",
          sequence: 2,
          title: "Ending A",
          locationId: null,
          time: "Night",
          mood: "Tense",
          charactersPresent: [],
          continuityNotes: [],
          narrativeText: branchWords, // +120 => longest path 240
          stateChanges: {},
          isEnding: true,
          endingType: "canon_continuation",
          choices: [],
        },
        {
          id: "n3",
          sequence: 3,
          title: "Ending B",
          locationId: null,
          time: "Night",
          mood: "Calm",
          charactersPresent: [],
          continuityNotes: [],
          narrativeText: "Short ending.", // 2 words (not added to n1+n2)
          stateChanges: {},
          isEnding: true,
          endingType: "alternate_outcome",
          choices: [],
        },
      ],
    };

    const structured = normalizeFormatOutputToStructuredEpisode({
      rawOutput: ifPayload,
      outputFormat: "interactive_fiction",
    });

    const words = countFormatWordCount(structured, "interactive_fiction");
    expect(words).toBe(240);

    const budget = assessFormatWordCountTolerance(structured, "interactive_fiction", 2, 120);
    expect(budget.actualWords).toBe(240);
    expect(budget.targetWordCount).toBe(240);
    expect(budget.withinTolerance).toBe(true);
  });
});

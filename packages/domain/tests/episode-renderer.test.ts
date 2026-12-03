import { describe, expect, it } from "vitest";
import type { StructuredEpisode } from "@story-engine/contracts";
import { assessWordCountTolerance, renderStructuredEpisode } from "../src/index.js";

const SAMPLE_EPISODE: StructuredEpisode = {
  schemaVersion: 1,
  episodeTitle: "The Dead Tide Chime",
  synopsis: "Cora hears an unauthorized bell during slack water.",
  format: "audio_drama",
  scenes: [
    {
      id: "scene_1",
      sequence: 1,
      heading: "EXT. NORTH SPIRE CATWALK — NIGHT",
      locationId: "loc_1",
      environment: "Wet basalt parapets above roaring tide",
      time: "Night",
      mood: "Tense",
      visualDescription: "Dense sea mist curls around the brass lantern reflector.",
      continuityNotes: ["Cora does not yet know Maren recorded the earlier chime."],
      charactersPresent: ["char_cora", "char_maren"],
      soundDesign: ["Harbor foghorn", "Waves slapping basalt"],
      transition: "Sound match cut to tower interior",
      beats: [
        {
          id: "beat_1",
          type: "sound",
          category: "ambience",
          soundCue: "Low distant harbor bell tolls three times",
          timing: "00:00",
          intensity: "prominent",
        },
        {
          id: "beat_2",
          type: "narration",
          text: "Rain pelted the brass housing while Cora counted every strike.",
          delivery: "measured, low",
        },
        {
          id: "beat_3",
          type: "action",
          description: "Cora grips the rail and leans toward the outer channel.",
          characterIds: ["char_cora"],
        },
        {
          id: "beat_4",
          type: "dialogue",
          speakerCharacterId: "char_cora",
          text: "No keeper rings on dead slack water unless the shoal buoy drifted.",
          delivery: "quiet urgency",
          emotion: "suspicious",
          voiceProfileRef: "cora_alto",
        },
        {
          id: "beat_5",
          type: "music",
          category: "music",
          cue: "Single low cello drone enters",
          mood: "ominous",
          intensity: "subtle",
        },
        {
          id: "beat_6",
          type: "transition",
          transitionType: "SMASH CUT",
          description: "Door bursts open",
        },
      ],
    },
  ],
};

describe("episode format renderers and word-count evaluation", () => {
  const charNames = new Map([
    ["char_cora", "Cora Vance"],
    ["char_maren", "Maren Sato"],
  ]);

  it("renders all 4 formats from the same StructuredEpisode JSON deterministically", () => {
    const prose = renderStructuredEpisode(SAMPLE_EPISODE, {
      targetFormat: "prose",
      characterNames: charNames,
    });
    const screenplay = renderStructuredEpisode(SAMPLE_EPISODE, {
      targetFormat: "screenplay",
      characterNames: charNames,
    });
    const narration = renderStructuredEpisode(SAMPLE_EPISODE, {
      targetFormat: "narration_script",
      characterNames: charNames,
    });
    const audio = renderStructuredEpisode(SAMPLE_EPISODE, {
      targetFormat: "audio_drama",
      characterNames: charNames,
    });

    // Narration word count stays identical across format transformations (beats haven't changed)
    expect(prose.narrationWordCount).toBe(screenplay.narrationWordCount);
    expect(screenplay.narrationWordCount).toBe(narration.narrationWordCount);
    expect(narration.narrationWordCount).toBe(audio.narrationWordCount);

    expect(prose.text).toContain("Cora Vance (quiet urgency)");
    expect(prose.text).not.toContain("[SFX");

    expect(screenplay.text).toContain("1. EXT. NORTH SPIRE CATWALK — NIGHT — NIGHT");
    expect(screenplay.text).toContain("CORA VANCE");
    expect(screenplay.text).toContain("CUT:");

    expect(narration.text).toContain("Narration Script");
    expect(narration.text).toContain("[AUDIO CUE - SFX]");

    expect(audio.text).toContain("(AUDIO DRAMA)");
    expect(audio.text).toContain("[SCENE AMBIENCE: Harbor foghorn; Waves slapping basalt]");
    expect(audio.text).toContain("CORA VANCE [cora_alto, suspicious, quiet urgency]");
  });

  it("evaluates rendered narration words against WPM target ±10% band", () => {
    const within = assessWordCountTolerance(1000, 7, 145);
    expect(within.targetWordCount).toBe(1015);
    expect(within.withinTolerance).toBe(true);

    const tooShort = assessWordCountTolerance(500, 7, 145);
    expect(tooShort.withinTolerance).toBe(false);

    const tooLong = assessWordCountTolerance(1400, 7, 145);
    expect(tooLong.withinTolerance).toBe(false);
  });
});

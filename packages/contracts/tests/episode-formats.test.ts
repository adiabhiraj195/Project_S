import { describe, expect, it } from "vitest";
import {
  CANONICAL_EPISODE_FORMAT_IDS,
  EPISODE_FORMAT_CATALOG,
  LEGACY_EPISODE_FORMAT_IDS,
  audiobookNarrationOutputSchema,
  createEpisodeRequestSchema,
  episodeGenerationRequestSchema,
  formatSpecificPayloadSchema,
  generateEpisodeBodySchema,
  generationJobPayloadSchema,
  interactiveFictionOutputSchema,
  novelProseOutputSchema,
  outputFormatSchema,
  qualityEvaluationSchema,
  reviewActionRequestSchema,
  screenplayOutputSchema,
  shortStoryOutputSchema,
  stagePlayOutputSchema,
} from "../src/index.js";

const UNIVERSE_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const EPISODE_ID = "33333333-3333-4333-8333-333333333333";
const RUN_ID = "44444444-4444-4444-8444-444444444444";

describe("Episode format contracts and schemas", () => {
  it("exposes all 7 canonical formats and preserved legacy format IDs", () => {
    expect(CANONICAL_EPISODE_FORMAT_IDS).toEqual([
      "novel_prose",
      "short_story",
      "screenplay",
      "audio_drama",
      "audiobook_narration",
      "stage_play",
      "interactive_fiction",
    ]);
    expect(LEGACY_EPISODE_FORMAT_IDS).toEqual(["prose", "narration_script"]);
    expect(EPISODE_FORMAT_CATALOG.map((item) => item.id)).toEqual([
      ...CANONICAL_EPISODE_FORMAT_IDS,
    ]);
  });

  it("accepts all 7 canonical formats and legacy formats in episode requests", () => {
    for (const fmt of [...CANONICAL_EPISODE_FORMAT_IDS, ...LEGACY_EPISODE_FORMAT_IDS]) {
      const parsed = episodeGenerationRequestSchema.parse({
        universeId: UNIVERSE_ID,
        episodeId: EPISODE_ID,
        userId: USER_ID,
        prompt: "Write the episode following this format.",
        outputFormat: fmt,
        narrativeConfig: {
          narrativePerspective: "third_person_limited",
          tense: "past",
          style: "tense nautical noir",
        },
      });
      expect(parsed.outputFormat).toBe(fmt);
      expect(parsed.format).toBe(fmt);
      expect(parsed.narrativeConfig?.tense).toBe("past");

      const body = generateEpisodeBodySchema.parse({ outputFormat: fmt });
      expect(body.outputFormat).toBe(fmt);

      const createReq = createEpisodeRequestSchema.parse({
        title: `Episode (${fmt})`,
        outputFormat: fmt,
      });
      expect(createReq.outputFormat).toBe(fmt);
      expect(createReq.format).toBe(fmt);
    }
  });

  it("defaults omitted format only when neither format nor outputFormat is supplied", () => {
    const req = episodeGenerationRequestSchema.parse({
      universeId: UNIVERSE_ID,
      episodeId: EPISODE_ID,
      userId: USER_ID,
      prompt: "Write this episode.",
    });
    expect(req.outputFormat).toBe("audio_drama");
    expect(req.format).toBe("audio_drama");

    const createReq = createEpisodeRequestSchema.parse({ title: "Default Format Ep" });
    expect(createReq.outputFormat).toBe("audio_drama");
    expect(createReq.format).toBe("audio_drama");
  });

  it("rejects invalid formats and conflicting format vs outputFormat values without fallback", () => {
    expect(outputFormatSchema.safeParse("graphic_novel").success).toBe(false);

    expect(
      episodeGenerationRequestSchema.safeParse({
        universeId: UNIVERSE_ID,
        episodeId: EPISODE_ID,
        userId: USER_ID,
        outputFormat: "invalid_format",
      }).success,
    ).toBe(false);

    expect(
      episodeGenerationRequestSchema.safeParse({
        universeId: UNIVERSE_ID,
        episodeId: EPISODE_ID,
        userId: USER_ID,
        format: "screenplay",
        outputFormat: "novel_prose",
      }).success,
    ).toBe(false);

    expect(
      createEpisodeRequestSchema.safeParse({
        title: "Conflict Test",
        format: "audio_drama",
        outputFormat: "stage_play",
      }).success,
    ).toBe(false);

    expect(
      generateEpisodeBodySchema.safeParse({
        format: "screenplay",
        outputFormat: "short_story",
      }).success,
    ).toBe(false);
  });

  it("propagates outputFormat and narrativeConfig in workflow, job, and review schemas", () => {
    const jobPayload = generationJobPayloadSchema.parse({
      runId: RUN_ID,
      userId: USER_ID,
      workflowType: "episode",
      idempotencyKey: "ep-key-1",
      outputFormat: "interactive_fiction",
      narrativeConfig: {
        narrativePerspective: "second_person",
        tense: "present",
      },
    });
    expect(jobPayload.outputFormat).toBe("interactive_fiction");
    expect(jobPayload.narrativeConfig?.narrativePerspective).toBe("second_person");

    const reviewReq = reviewActionRequestSchema.parse({
      decision: "regenerate",
      draftVersion: 1,
      regenerateOutputFormat: "audiobook_narration",
    });
    expect(reviewReq.regenerateOutputFormat).toBe("audiobook_narration");

    const evalPayload = qualityEvaluationSchema.parse({
      overallScore: 8.6,
      dimensionScores: {
        hookStrength: 8,
        narrativeCoherence: 9,
        emotionalImpact: 8,
        dialogueQuality: 8,
        characterConsistency: 9,
        pacing: 9,
        visualizability: 8,
        audioSuitability: 9,
        payoff: 8,
        continuity: 9,
        originality: 8,
        roadmapFulfillment: 8,
      },
      passed: true,
      passReason: "Strong format fidelity.",
      wordCountAssessment: {
        targetWordCount: 300,
        actualWords: 295,
        minimumWords: 255,
        maximumWords: 345,
        withinTolerance: true,
        variancePercent: -1.7,
      },
      formatValidation: {
        format: "audiobook_narration",
        passed: true,
        blockerCount: 0,
        warningCount: 0,
        issues: [],
      },
    });
    expect(evalPayload.formatValidation?.format).toBe("audiobook_narration");
  });

  it("validates format-specific schemas and discriminated formatPayload union", () => {
    const novel = novelProseOutputSchema.parse({
      episodeTitle: "Fog Over Pier Four",
      synopsis: "Cora decodes a harbor warning.",
      narrativePerspective: "third_person_limited",
      tense: "past",
      sections: [
        {
          id: "sec_1",
          sequence: 1,
          heading: "Chapter One",
          time: "Dusk",
          mood: "Tense",
          paragraphs: [{ id: "p_1", kind: "narrative", text: "Rain swept the quay." }],
        },
      ],
    });
    expect(formatSpecificPayloadSchema.parse(novel).outputFormat).toBe("novel_prose");

    const shortStory = shortStoryOutputSchema.parse({
      episodeTitle: "Last Signal",
      synopsis: "A short beacon watch.",
      openingHook: "The shutter clicked three seconds early.",
      centralConflict: "Cora must choose who trusts the false beam.",
      endingResolution: "She seals the true log inside the brass cylinder.",
      sections: [
        {
          id: "sec_1",
          sequence: 1,
          time: "Midnight",
          mood: "Urgent",
          paragraphs: [{ id: "p_1", kind: "narrative", text: "Glass vibrated underfoot." }],
        },
      ],
    });
    expect(formatSpecificPayloadSchema.parse(shortStory).outputFormat).toBe("short_story");

    const screenplay = screenplayOutputSchema.parse({
      episodeTitle: "Harbor Watch",
      synopsis: "Film script edition.",
      scenes: [
        {
          id: "sc_1",
          sequence: 1,
          slugline: "INT. LANTERN GALLERY - NIGHT",
          timeOfDay: "NIGHT",
          mood: "Suspenseful",
          elements: [
            { id: "el_1", type: "action", text: "Steam curls across cold brass." },
            { id: "el_2", type: "dialogue", speakerCharacterId: "cora", text: "Hold steady." },
          ],
        },
      ],
    });
    expect(formatSpecificPayloadSchema.parse(screenplay).outputFormat).toBe("screenplay");

    const audiobook = audiobookNarrationOutputSchema.parse({
      episodeTitle: "Spoken Watch",
      synopsis: "Audiobook edition.",
      segments: [
        {
          id: "seg_1",
          sequence: 1,
          sectionTitle: "Opening Watch",
          time: "Night",
          mood: "Focused",
          passages: [{ id: "pas_1", kind: "narration", text: "Listen carefully to the bell." }],
        },
      ],
    });
    expect(formatSpecificPayloadSchema.parse(audiobook).outputFormat).toBe("audiobook_narration");

    const stagePlay = stagePlayOutputSchema.parse({
      episodeTitle: "Beacon Stage",
      synopsis: "Theatre edition.",
      castList: [{ characterId: "cora", roleDescription: "Keeper" }],
      setAndProps: ["Brass prism table"],
      acts: [
        {
          id: "act_1",
          actNumber: 1,
          scenes: [
            {
              id: "sc_1",
              sequence: 1,
              heading: "Scene 1",
              time: "Night",
              mood: "Tight",
              settingDescription: "Minimalist timber platform.",
              elements: [
                {
                  id: "sd_1",
                  type: "stage_direction",
                  directionType: "entrance",
                  text: "CORA enters downstage left.",
                },
                { id: "dl_1", type: "dialogue", speakerCharacterId: "cora", text: "Look." },
              ],
            },
          ],
        },
      ],
    });
    expect(formatSpecificPayloadSchema.parse(stagePlay).outputFormat).toBe("stage_play");

    const interactive = interactiveFictionOutputSchema.parse({
      episodeTitle: "Choice at the Spire",
      synopsis: "Branching watch.",
      startNodeId: "n1",
      nodes: [
        {
          id: "n1",
          sequence: 1,
          title: "Start",
          time: "Night",
          mood: "Tense",
          narrativeText: "You see two switches.",
          choices: [
            {
              id: "c1",
              label: "Flip left",
              targetNodeId: "n2",
              consequenceSummary: "Signal records.",
            },
          ],
        },
        {
          id: "n2",
          sequence: 2,
          title: "End",
          time: "Night",
          mood: "Calm",
          narrativeText: "The logbook saves.",
          isEnding: true,
          endingType: "canon_continuation",
        },
      ],
    });
    expect(formatSpecificPayloadSchema.parse(interactive).outputFormat).toBe("interactive_fiction");
  });
});

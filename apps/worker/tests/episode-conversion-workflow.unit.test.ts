import { randomUUID } from "node:crypto";
import { MemorySaver } from "@langchain/langgraph";
import type { Job } from "bullmq";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  validateOrRepairStructuredOutput,
  type ChatModelProvider,
  type StructuredGenerationRequest,
  type StructuredGenerationResult,
  type TextGenerationRequest,
  type TextGenerationResult,
} from "@story-engine/ai";
import type {
  GenerationJobPayload,
  OutputFormat,
  SourceStoryBlueprint,
  StoryPreservationReport,
  StructuredEpisode,
} from "@story-engine/contracts";
import {
  EpisodeConversionService,
  renderStructuredEpisode,
  type AuditLogEntity,
  type AuditLogRepository,
  type CanonAndMemoryRepository,
  type CharacterEntity,
  type CharacterRepository,
  type EpisodeEntity,
  type EpisodeRepository,
  type EpisodeVersionEntity,
  type GenerationRunEntity,
  type GenerationRunRepository,
  type LocationEntity,
  type LocationRepository,
  type RelationshipRepository,
  type RepositoryRegistry,
  type StoryArcRepository,
  type UnitOfWork,
  type UniverseEntity,
  type UniverseRepository,
  type WorldRuleRepository,
} from "@story-engine/domain";
import { AppError, createLogger } from "@story-engine/shared";
import { createGenerationJobProcessor } from "../src/processors/generation-processor.js";
import { EpisodeFormatConversionWorkflowExecutor } from "../src/workflows/episode-conversion-workflow.js";

function fillWords(prefix: string, targetWords: number): string {
  const tokens = prefix.trim().split(/\s+/);
  const filler = [
    "Harbor",
    "rain",
    "echoed",
    "across",
    "the",
    "submerged",
    "Tower",
    "Four",
    "channel",
    "while",
    "brass",
    "calipers",
    "held",
    "steady.",
  ];
  let i = 0;
  while (tokens.length < targetWords) {
    tokens.push(filler[i % filler.length] ?? "steady.");
    i += 1;
  }
  return tokens.join(" ");
}

function buildTargetPayloadForFormat(params: {
  format: OutputFormat;
  charAId: string;
  charBId: string;
  locId: string;
  omitCharB?: boolean;
  emptySceneElements?: boolean;
  omitIfCanonSeparation?: boolean;
}) {
  const { charAId, charBId, locId } = params;
  const activeChars = params.omitCharB ? [charAId] : [charAId, charBId];

  if (params.format === "screenplay") {
    return {
      schemaVersion: 1,
      outputFormat: "screenplay",
      episodeTitle: "Echoes Across the Narrows",
      synopsis: "Cora and Maren lock the counterfeit beacon bearing on wax cylinder.",
      scenes: [
        {
          id: "sc_1",
          sequence: 1,
          slugline: "INT. NORTH SPIRE LANTERN GALLERY - NIGHT",
          locationId: locId,
          timeOfDay: "NIGHT",
          mood: "Suspenseful",
          charactersPresent: activeChars,
          continuityNotes: ["Watch equipment operational prior to dead tide."],
          elements: params.emptySceneElements
            ? [
                {
                  id: "el_only_trans",
                  type: "transition",
                  transitionText: "FADE OUT.",
                },
              ]
            : [
                {
                  id: "el_act_1",
                  type: "action",
                  characterIds: activeChars,
                  text: fillWords(
                    "Freezing rain sheets across curved brass panes as Cora Vance studies the trembling tuning fork above submerged Tower Four.",
                    95,
                  ),
                },
                {
                  id: "el_dlg_1",
                  type: "dialogue",
                  speakerCharacterId: charAId,
                  parenthetical: "eyes fixed on the prism bearing",
                  text: fillWords(
                    "Watch the tuning fork bearing, Maren. It locked straight toward submerged Tower Four.",
                    60,
                  ),
                },
                ...(params.omitCharB
                  ? []
                  : [
                      {
                        id: "el_dlg_2",
                        type: "dialogue",
                        speakerCharacterId: charBId,
                        text: fillWords(
                          "The wax cylinder is turning. Keep the beacon prism shutter steady until dead tide passes.",
                          60,
                        ),
                      },
                    ]),
                {
                  id: "el_trans_1",
                  type: "transition",
                  transitionText: "CUT TO:",
                },
              ],
        },
      ],
    };
  }

  if (params.format === "audio_drama") {
    return {
      schemaVersion: 1,
      format: "audio_drama",
      outputFormat: "audio_drama",
      episodeTitle: "Echoes Across the Narrows",
      synopsis: "Cora and Maren lock the counterfeit beacon bearing on wax cylinder.",
      scenes: [
        {
          id: "sc_1",
          sequence: 1,
          heading: "INT. NORTH SPIRE LANTERN GALLERY — NIGHT",
          locationId: locId,
          environment: "Humid brass gallery overlooking channel swells",
          time: "Night",
          mood: "Suspenseful",
          visualDescription: "Rotating glass prisms cut through dense sea mist.",
          continuityNotes: ["Watch equipment operational before dead tide."],
          charactersPresent: activeChars,
          soundDesign: ["Harbor foghorn", "Prism hum"],
          transition: "Cut",
          beats: [
            {
              id: "b_sfx",
              type: "sound",
              category: "ambience",
              soundCue: "Deep foghorn groaning across wet slate cliffs",
              intensity: "moderate",
            },
            {
              id: "b_nar",
              type: "narration",
              text: fillWords(
                "Rain drums on brass casings as Cora adjusts the acoustic receiver while Maren readies the cylinder.",
                80,
              ),
              delivery: "tense measured narration",
            },
            {
              id: "b_dlg_1",
              type: "dialogue",
              speakerCharacterId: charAId,
              text: fillWords(
                "Maren, the tuning fork locked directly onto submerged Tower Four!",
                70,
              ),
              delivery: "urgent whisper",
              emotion: "focused",
            },
            ...(params.omitCharB
              ? []
              : [
                  {
                    id: "b_dlg_2",
                    type: "dialogue",
                    speakerCharacterId: charBId,
                    text: fillWords(
                      "Cylinder is spinning. Hold the prism shutter steady until dead tide passes.",
                      65,
                    ),
                    delivery: "steady crisp confirmation",
                    emotion: "determined",
                  },
                ]),
          ],
        },
      ],
    };
  }

  if (params.format === "audiobook_narration") {
    return {
      schemaVersion: 1,
      outputFormat: "audiobook_narration",
      episodeTitle: "Echoes Across the Narrows",
      synopsis: "Cora and Maren lock the counterfeit beacon bearing on wax cylinder.",
      narrativePerspective: "third_person_limited",
      tense: "past",
      segments: [
        {
          id: "seg_1",
          sequence: 1,
          sectionTitle: "North Spire Watch",
          locationId: locId,
          time: "Night",
          mood: "Suspenseful",
          charactersPresent: activeChars,
          continuityNotes: ["Watch equipment operational before dead tide."],
          passages: [
            {
              id: "p_1",
              kind: "narration",
              characterIds: activeChars,
              text: fillWords(
                "Rain hammered the brass gallery while the rotating prism swept over dark swells.",
                90,
              ),
            },
            {
              id: "p_2",
              kind: "spoken_dialogue",
              speakerCharacterId: charAId,
              characterIds: [charAId],
              text: fillWords(
                '"Watch the bearing, Maren," Cora said softly. "The signal points under Tower Four."',
                65,
              ),
            },
            {
              id: "p_3",
              kind: "spoken_dialogue",
              speakerCharacterId: charBId,
              characterIds: [charBId],
              text: fillWords(
                '"The cylinder has the bearing," Maren answered cleanly. "Keep the shutter locked."',
                65,
              ),
            },
          ],
        },
      ],
    };
  }

  if (params.format === "interactive_fiction") {
    return {
      schemaVersion: 1,
      outputFormat: "interactive_fiction",
      episodeTitle: "Echoes Across the Narrows",
      synopsis: "Cora and Maren lock the counterfeit beacon bearing on wax cylinder.",
      startNodeId: "node_start",
      initialState: { beaconRecorded: false },
      canonAnchors: params.omitIfCanonSeparation
        ? []
        : [
            "Cora traces the false chime beneath submerged Tower Four.",
            "Maren locks the proof onto wax cylinder before dead tide closes.",
          ],
      nodes: [
        {
          id: "node_start",
          sequence: 1,
          title: "North Spire Gallery Watch",
          locationId: locId,
          time: "Night",
          mood: "Suspenseful",
          charactersPresent: activeChars,
          continuityNotes: ["Standard watch gear before dead tide."],
          narrativeText: fillWords(
            "Cora and Maren watch the brass receiver lock toward submerged Tower Four.",
            95,
          ),
          stateChanges: {},
          isEnding: false,
          choices: [
            {
              id: "ch_canon",
              label: "Engage wax cylinder and hold shutter steady",
              targetNodeId: "node_canon",
              consequenceSummary: "Preserves canon proof of the counterfeit chime.",
              stateEffects: { beaconRecorded: true },
              isCanonPath: !params.omitIfCanonSeparation,
            },
            {
              id: "ch_alt",
              label: "Kill the beacon lamp immediately (Hypothetical)",
              targetNodeId: "node_alt",
              consequenceSummary: "Hypothetical unrecorded dark watch branch.",
              stateEffects: { beaconRecorded: false },
              isCanonPath: false,
            },
          ],
        },
        {
          id: "node_canon",
          sequence: 2,
          title: "Bearing Recorded on Wax",
          locationId: locId,
          time: "Night",
          mood: "Resolved",
          charactersPresent: activeChars,
          continuityNotes: ["Proof captured."],
          narrativeText: fillWords(
            "Maren locks the wax cylinder while Cora steadies the prism shutter past dead tide.",
            65,
          ),
          stateChanges: { beaconRecorded: true },
          isEnding: true,
          endingType: params.omitIfCanonSeparation ? "alternate_outcome" : "canon_continuation",
          choices: [],
        },
        {
          id: "node_alt",
          sequence: 3,
          title: "Darkened Gallery",
          locationId: locId,
          time: "Night",
          mood: "Tense",
          charactersPresent: activeChars,
          continuityNotes: ["Hypothetical alternate branch only."],
          narrativeText: fillWords(
            "Storm shutters slam over the dark prism lens while patrol horns sound offshore.",
            60,
          ),
          stateChanges: { beaconRecorded: false },
          isEnding: true,
          endingType: "alternate_outcome",
          choices: [],
        },
      ],
    };
  }

  return {
    schemaVersion: 1,
    outputFormat: "novel_prose",
    episodeTitle: "Echoes Across the Narrows",
    synopsis: "Cora and Maren lock the counterfeit beacon bearing on wax cylinder.",
    narrativePerspective: "third_person_limited",
    tense: "past",
    sections: [
      {
        id: "sec_1",
        sequence: 1,
        heading: "North Spire Gallery",
        locationId: locId,
        time: "Night",
        mood: "Suspenseful",
        charactersPresent: activeChars,
        continuityNotes: ["Watch gear active."],
        paragraphs: [
          {
            id: "p_1",
            kind: "narrative",
            text: fillWords("Lantern glass hummed as Cora tracked Tower Four.", 90),
            characterIds: activeChars,
          },
          {
            id: "p_2",
            kind: "dialogue",
            speakerCharacterId: charAId,
            characterIds: [charAId],
            text: fillWords("The bearing points straight under submerged Tower Four.", 60),
          },
          {
            id: "p_3",
            kind: "dialogue",
            speakerCharacterId: charBId,
            characterIds: [charBId],
            text: fillWords("Cylinder locked. Hold the shutter until dead tide clears.", 60),
          },
        ],
      },
    ],
  };
}

class MockConversionChatModel implements ChatModelProvider {
  readonly providerName = "mock-ai";
  readonly modelName = "mock-conversion-model";
  readonly seenPromptIds: string[] = [];
  readonly converterUserPrompts: string[] = [];

  private convertCalls = 0;
  private preservationCalls = 0;

  constructor(
    private readonly config: {
      charAId: string;
      charBId: string;
      locId: string;
      targetFormat: OutputFormat;
      failFirstPreservationWithRevision?: boolean;
      alwaysFailPreservation?: boolean;
      failFirstFormatValidation?: boolean;
      omitIfCanonSeparation?: boolean;
      throwTransientErrorOnConvertOnce?: boolean;
    },
  ) {}

  private buildRawPayload(promptId: string, userPrompt: string): unknown {
    if (promptId === "episode.source-story-extractor.v1") {
      const sourceVersionIdMatch = /"sourceVersionId"\s*:\s*"([0-9a-f-]+)"/i.exec(userPrompt);
      const sourceFormatMatch = /"sourceFormat"\s*:\s*"([a-z_]+)"/i.exec(userPrompt);
      const blueprint: SourceStoryBlueprint = {
        schemaVersion: 1,
        sourceVersionId: sourceVersionIdMatch?.[1] ?? randomUUID(),
        sourceFormat: (sourceFormatMatch?.[1] as OutputFormat | undefined) ?? "novel_prose",
        episodeTitle: "Echoes Across the Narrows",
        synopsis: "Cora and Maren isolate the counterfeit chime from Tower Four.",
        objective: "Record proof of the counterfeit harbor beacon.",
        hook: "Tuning fork bearing locks onto a submerged tower.",
        storyEvents: [
          {
            id: "ev_1",
            sequence: 1,
            summary: "Cora spots the false chime from submerged Tower Four.",
            involvedCharacterIds: [this.config.charAId, this.config.charBId],
            locationId: this.config.locId,
            outcome: "Bearing locked cleanly.",
            isCanonCritical: true,
          },
          {
            id: "ev_2",
            sequence: 2,
            summary: "Maren records acoustic proof onto a wax cylinder.",
            involvedCharacterIds: [this.config.charBId, this.config.charAId],
            locationId: this.config.locId,
            outcome: "Cylinder secured before dead tide passes.",
            isCanonCritical: true,
          },
        ],
        characterParticipation: [
          {
            characterId: this.config.charAId,
            characterName: "Cora Vance",
            motivations: ["Expose false beacon"],
            keyActions: ["Calibrates tuning fork receiver"],
            dialogueIntents: ["Alerts Maren to Tower Four bearing"],
          },
          {
            characterId: this.config.charBId,
            characterName: "Maren Solis",
            motivations: ["Protect harbor watch"],
            keyActions: ["Engages wax cylinder recorder and locks shutter"],
            dialogueIntents: ["Confirms cylinder recording and directs shutter hold"],
          },
        ],
        revelations: ["Submerged Tower Four is emitting the false chime."],
        conflictsAndOutcomes: [
          {
            conflict: "Rising storm wind threatens optical and acoustic readings",
            outcome: "Keepers record proof on wax cylinder cleanly",
          },
        ],
        episodeEnding: "Both keepers hold the prism shutter steady with the cylinder secured.",
        continuityConstraints: ["Standard watch equipment operational before dead tide."],
        untranslatableOrFormatSpecificElements: [
          {
            sourceElement: "Cora's silent realization over caliper vibration",
            adaptationGuidance: "Express visually or verbally without changing discovery meaning.",
          },
        ],
      };
      return blueprint;
    }

    if (promptId === "episode.format-converter.v1") {
      this.convertCalls += 1;
      this.converterUserPrompts.push(userPrompt);
      if (this.config.throwTransientErrorOnConvertOnce && this.convertCalls === 1) {
        throw new AppError({
          code: "EXTERNAL_PROVIDER_ERROR",
          message: "Temporary upstream timeout",
          statusCode: 502,
          isRetryable: true,
        });
      }
      const omitCharB = Boolean(
        this.config.alwaysFailPreservation ||
          (this.config.failFirstPreservationWithRevision && this.convertCalls === 1),
      );
      const emptyElements = Boolean(
        this.config.failFirstFormatValidation && this.convertCalls === 1,
      );
      return buildTargetPayloadForFormat({
        format: this.config.targetFormat,
        charAId: this.config.charAId,
        charBId: this.config.charBId,
        locId: this.config.locId,
        omitCharB,
        emptySceneElements: emptyElements,
        omitIfCanonSeparation: this.config.omitIfCanonSeparation,
      });
    }

    if (promptId === "episode.story-preservation-validator.v1") {
      this.preservationCalls += 1;
      const shouldFail =
        this.config.alwaysFailPreservation ||
        (this.config.failFirstPreservationWithRevision && this.preservationCalls === 1);
      const sourceVersionIdMatch = /"sourceVersionId"\s*:\s*"([0-9a-f-]+)"/i.exec(userPrompt);
      const report: StoryPreservationReport = {
        schemaVersion: 1,
        sourceVersionId: sourceVersionIdMatch?.[1] ?? randomUUID(),
        sourceFormat: "novel_prose",
        targetFormat: this.config.targetFormat,
        preservationScore: shouldFail ? 4.2 : 9.1,
        passed: !shouldFail,
        blockerCount: shouldFail ? 1 : 0,
        warningCount: 0,
        suggestionCount: 0,
        summary: shouldFail
          ? "Critical event involving Maren Solis cylinder recording was omitted."
          : "All canon events, motivations, revelations, and ending preserved across format conversion.",
        findings: shouldFail
          ? [
              {
                id: "llm_sp_missing",
                checkType: "llm_assisted",
                category: "missing_event",
                severity: "blocker",
                message: "Maren Solis locking the wax cylinder recording is missing.",
                recommendedFix: "Include Maren's cylinder recording beat.",
                acknowledgedAsIntentional: false,
              },
            ]
          : [],
      };
      return report;
    }

    if (promptId === "episode.story-evaluator.v1") {
      const actualWordsMatch = /"actualWords"\s*:\s*(\d+)/.exec(userPrompt);
      const actualWords = actualWordsMatch?.[1] ? Number(actualWordsMatch[1]) : 220;
      const targetWordMatch = /"targetWordCount"\s*:\s*(\d+)/.exec(userPrompt);
      const targetWordCount = targetWordMatch?.[1] ? Number(targetWordMatch[1]) : 220;
      return {
        schemaVersion: 1,
        overallScore: 8.8,
        dimensionScores: {
          hookStrength: 9,
          narrativeCoherence: 9,
          emotionalImpact: 8.5,
          dialogueQuality: 9,
          characterConsistency: 9,
          pacing: 8.5,
          visualizability: 9,
          audioSuitability: 8.5,
          payoff: 9,
          continuity: 9,
          originality: 8.5,
          roadmapFulfillment: 9,
        },
        findings: [],
        recommendedRevisions: [],
        passed: true,
        passReason: "Strong adaptation fidelity and clear target structure.",
        wordCountAssessment: {
          targetWordCount,
          minimumWords: Math.floor(targetWordCount * 0.7),
          maximumWords: Math.ceil(targetWordCount * 1.4),
          actualWords,
          withinTolerance: true,
        },
      };
    }

    if (promptId === "episode.continuity-checker.v1") {
      return {
        schemaVersion: 1,
        passed: true,
        blockerCount: 0,
        warningCount: 0,
        suggestionCount: 0,
        findings: [],
      };
    }

    throw new Error(`Unexpected promptId in format conversion workflow: ${promptId}`);
  }

  async generateStructured<TSchema extends z.ZodTypeAny>(
    request: StructuredGenerationRequest<TSchema>,
  ): Promise<StructuredGenerationResult<z.infer<TSchema>>> {
    this.seenPromptIds.push(request.promptId);
    const raw = this.buildRawPayload(request.promptId, request.userPrompt);
    const validated = await validateOrRepairStructuredOutput({
      schema: request.schema,
      initialRaw: raw,
      maxRepairAttempts: 1,
      repairFn: () => Promise.resolve(raw),
    });

    return {
      data: validated.data,
      metadata: {
        provider: this.providerName,
        model: this.modelName,
        promptVersion: request.promptVersion,
        durationMs: 2,
        repairAttempts: validated.repairAttempts,
        usage: { promptTokens: 40, completionTokens: 20, totalTokens: 60 },
      },
    };
  }

  generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    return Promise.resolve({
      text: `Text ${request.promptId}`,
      metadata: {
        provider: this.providerName,
        model: this.modelName,
        promptVersion: request.promptVersion,
        durationMs: 1,
        repairAttempts: 0,
        usage: { promptTokens: 5, completionTokens: 5, totalTokens: 10 },
      },
    });
  }
}

function makeBullJob(
  data: GenerationJobPayload & { resumeData?: Record<string, unknown> },
  attemptsMade: number,
): Job<GenerationJobPayload & { resumeData?: Record<string, unknown> }> {
  return {
    id: `run-${data.runId}`,
    name: "convert",
    data,
    attemptsMade,
    opts: { attempts: 3 },
  } as unknown as Job<GenerationJobPayload & { resumeData?: Record<string, unknown> }>;
}

function createWorkerConversionHarness(initialFormat: OutputFormat = "novel_prose") {
  const userId = randomUUID();
  const universeId = randomUUID();
  const episodeId = randomUUID();
  const v1Id = randomUUID();
  const charAId = randomUUID();
  const charBId = randomUUID();
  const locId = randomUUID();
  const now = new Date("2026-12-01T10:00:00Z");

  const universe: UniverseEntity = {
    id: universeId,
    ownerId: userId,
    name: "Tidewall Harbor",
    slug: "tidewall-harbor",
    description: "Fogbound lighthouse network.",
    premise: "Maritime acoustic mystery.",
    genre: "Mystery",
    subgenres: [],
    tone: "Suspenseful",
    targetAudience: "Adult",
    contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    worldOverview: "Fogbound lighthouse network.",
    geographySummary: "Stormy basalt islets.",
    historyAndTimeline: { summary: "Built to guard outer narrows.", eras: [] },
    societyAndCulture: "Keepers tend lenses.",
    factions: [],
    powerOrTechSystems: { overview: "Harmonic prisms", limitations: [], costs: [] },
    centralConflicts: ["Sabotaged harbor beacons"],
    centralMysteries: ["Counterfeit chime from Tower Four"],
    status: "approved",
    currentVersion: 1,
    isSample: false,
    createdAt: now,
    updatedAt: now,
  };

  const characters: CharacterEntity[] = [
    {
      id: charAId,
      universeId,
      name: "Cora Vance",
      aliases: [],
      role: "protagonist",
      profile: {
        personalityTraits: ["focused"],
        motivations: ["Expose false beacon"],
        goals: ["Verify bearing"],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Measured alto", pitch: "alto", pacing: "measured" },
      currentState: {
        locationId: locId,
        physicalCondition: "healthy",
        emotionalState: "focused",
        possessions: [],
        injuries: [],
        activeGoals: [],
      },
      status: "active",
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: charBId,
      universeId,
      name: "Maren Solis",
      aliases: [],
      role: "ally",
      profile: {
        personalityTraits: ["steady"],
        motivations: ["Protect harbor watch"],
        goals: ["Lock wax cylinder"],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Steady baritone", pitch: "baritone", pacing: "steady" },
      currentState: {
        locationId: locId,
        physicalCondition: "healthy",
        emotionalState: "composed",
        possessions: [],
        injuries: [],
        activeGoals: [],
      },
      status: "active",
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const locations: LocationEntity[] = [
    {
      id: locId,
      universeId,
      name: "North Spire Gallery",
      description: "Upper lantern watch gallery.",
      region: "Outer Narrows",
      attributes: {},
      status: "active",
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const initialPayload = buildTargetPayloadForFormat({
    format: initialFormat,
    charAId,
    charBId,
    locId,
  });

  const initialStructured: StructuredEpisode = {
    schemaVersion: 1,
    episodeTitle: "Echoes Across the Narrows",
    synopsis: "Cora and Maren lock the counterfeit beacon bearing on wax cylinder.",
    format: initialFormat,
    outputFormat: initialFormat,
    formatPayload: initialPayload as StructuredEpisode["formatPayload"],
    scenes: [
      {
        id: "sc_1",
        sequence: 1,
        heading: "North Spire Gallery",
        locationId: locId,
        environment: "Storm-swept brass lantern turret",
        time: "Night",
        mood: "Suspenseful",
        visualDescription: "Lantern glass trembles.",
        continuityNotes: ["Watch equipment operational prior to dead tide."],
        charactersPresent: [charAId, charBId],
        beats: [
          {
            id: "b_1",
            type: "narration",
            text: fillWords("Rain lashed the turret as Cora studied the acoustic receiver.", 80),
          },
          {
            id: "b_2",
            type: "dialogue",
            speakerCharacterId: charAId,
            text: fillWords("Watch the bearing, Maren. It points straight to Tower Four.", 60),
          },
          {
            id: "b_3",
            type: "dialogue",
            speakerCharacterId: charBId,
            text: fillWords("Cylinder locked. Hold the shutter until dead tide clears.", 60),
          },
        ],
        soundDesign: [],
        transition: "cut",
      },
    ],
  };

  const renderedInitial = renderStructuredEpisode(initialStructured, {
    characterNames: new Map([
      [charAId, "Cora Vance"],
      [charBId, "Maren Solis"],
    ]),
  });

  const episode: EpisodeEntity = {
    id: episodeId,
    universeId,
    storyArcId: null,
    roadmapItemId: null,
    type: "standalone",
    title: "Echoes Across the Narrows",
    synopsis: "Cora and Maren lock the counterfeit beacon bearing on wax cylinder.",
    durationMinutes: 1.5,
    narrationWordsPerMinute: 145,
    format: initialFormat,
    outputFormat: initialFormat,
    status: "published",
    currentDraftVersion: 1,
    publishedVersionId: v1Id,
    createdAt: now,
    updatedAt: now,
  };

  const versions = new Map<string, EpisodeVersionEntity>();
  versions.set(v1Id, {
    id: v1Id,
    episodeId,
    version: 1,
    outputFormat: initialFormat,
    sourceVersionId: null,
    sourceFormat: null,
    structuredContent: initialStructured,
    renderedContent: renderedInitial.text,
    wordCount: renderedInitial.totalWordCount,
    narrationWordCount: renderedInitial.narrationWordCount,
    generationRunId: null,
    generationStatus: "completed",
    reviewStatus: "approved",
    qualityEvaluation: null,
    continuityReport: null,
    storyPreservationReport: null,
    isPublished: true,
    createdBy: userId,
    approvedBy: userId,
    approvedAt: now,
    reviewComment: null,
    changeSummary: `Canonical approved ${initialFormat}`,
    generationMetadata: {},
    createdAt: now,
  });

  const runs = new Map<string, GenerationRunEntity>();
  const auditLogs: AuditLogEntity[] = [];

  const universesRepo: Partial<UniverseRepository> = {
    findById: (id) => Promise.resolve(id === universe.id ? universe : null),
  };
  const worldRulesRepo: Partial<WorldRuleRepository> = {
    listByUniverse: () => Promise.resolve([]),
  };
  const locationsRepo: Partial<LocationRepository> = {
    listByUniverse: () => Promise.resolve(locations),
  };
  const charactersRepo: Partial<CharacterRepository> = {
    listByUniverse: () => Promise.resolve({ items: characters, nextCursor: null, hasMore: false }),
    listAllByUniverse: () => Promise.resolve(characters),
  };
  const relationshipsRepo: Partial<RelationshipRepository> = {
    listByUniverse: () => Promise.resolve({ items: [], nextCursor: null, hasMore: false }),
    listAllByUniverse: () => Promise.resolve([]),
  };
  const storyArcsRepo: Partial<StoryArcRepository> = {
    findById: () => Promise.resolve(null),
    listRoadmapItems: () => Promise.resolve([]),
    findRoadmapItemById: () => Promise.resolve(null),
  };
  const episodesRepo: Partial<EpisodeRepository> = {
    findById: (id) => Promise.resolve(id === episode.id ? { ...episode } : null),
    listByUniverse: () => Promise.resolve({ items: [{ ...episode }], nextCursor: null, hasMore: false }),
    findVersionById: (id) => {
      const v = versions.get(id);
      return Promise.resolve(v ? { ...v } : null);
    },
    listVersions: (epId) =>
      Promise.resolve(
        Array.from(versions.values())
          .filter((v) => v.episodeId === epId)
          .sort((a, b) => b.version - a.version),
      ),
    allocateNextVersionNumber: (epId) => {
      const max = Array.from(versions.values())
        .filter((v) => v.episodeId === epId)
        .reduce((acc, v) => Math.max(acc, v.version), 0);
      return Promise.resolve(max + 1);
    },
    createVersion: (input) => {
      const id = input.id ?? randomUUID();
      const created: EpisodeVersionEntity = {
        id,
        episodeId: input.episodeId,
        version: input.version,
        outputFormat: input.outputFormat,
        sourceVersionId: input.sourceVersionId ?? null,
        sourceFormat: input.sourceFormat ?? null,
        structuredContent: input.structuredContent,
        renderedContent: input.renderedContent,
        wordCount: input.wordCount,
        narrationWordCount: input.narrationWordCount,
        generationRunId: input.generationRunId,
        generationStatus: input.generationStatus ?? "completed",
        reviewStatus: input.reviewStatus ?? "pending_review",
        qualityEvaluation: input.qualityEvaluation,
        continuityReport: input.continuityReport,
        storyPreservationReport: input.storyPreservationReport ?? null,
        isPublished: input.isPublished,
        createdBy: input.createdBy,
        approvedBy: input.approvedBy ?? null,
        approvedAt: input.approvedAt ?? null,
        reviewComment: input.reviewComment ?? null,
        changeSummary: input.changeSummary,
        generationMetadata: input.generationMetadata ?? {},
        createdAt: new Date(),
      };
      versions.set(id, created);
      return Promise.resolve({ ...created });
    },
    updateVersion: (id, data) => {
      const existing = versions.get(id);
      if (!existing) return Promise.reject(new Error(`Missing version ${id}`));
      const next: EpisodeVersionEntity = { ...existing, ...data };
      versions.set(id, next);
      return Promise.resolve({ ...next });
    },
  };
  const canonRepo: Partial<CanonAndMemoryRepository> = {
    listCanonicalEvents: () => Promise.resolve([]),
    listCharacterKnowledge: () => Promise.resolve([]),
    listPlotThreads: () => Promise.resolve([]),
    listMemoryByUniverse: () => Promise.resolve([]),
    searchMemoryBySimilarity: () => Promise.resolve([]),
  };
  const runsRepo: Partial<GenerationRunRepository> = {
    create: (input) => {
      const id = input.id ?? randomUUID();
      const created: GenerationRunEntity = {
        id,
        userId: input.userId,
        universeId: input.universeId,
        storyArcId: input.storyArcId,
        episodeId: input.episodeId,
        workflowType: input.workflowType,
        status: input.status,
        idempotencyKey: input.idempotencyKey,
        currentNode: input.currentNode,
        input: input.input,
        result: input.result,
        error: input.error,
        threadId: input.threadId,
        checkpointRef: input.checkpointRef,
        promptVersion: input.promptVersion,
        modelMetadata: input.modelMetadata,
        usage: input.usage,
        startedAt: input.startedAt,
        completedAt: input.completedAt,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      runs.set(id, created);
      return Promise.resolve({ ...created });
    },
    findById: (id) => {
      const r = runs.get(id);
      return Promise.resolve(r ? { ...r } : null);
    },
    findByIdempotencyKey: (key) => {
      const r = Array.from(runs.values()).find((item) => item.idempotencyKey === key);
      return Promise.resolve(r ? { ...r } : null);
    },
    findActiveConversionForEpisode: (epId, targetFormat) => {
      const r = Array.from(runs.values()).find(
        (item) =>
          item.episodeId === epId &&
          item.workflowType === "episode_format_conversion" &&
          item.input["targetFormat"] === targetFormat &&
          (item.status === "queued" || item.status === "running" || item.status === "revising"),
      );
      return Promise.resolve(r ? { ...r } : null);
    },
    update: (id, data) => {
      const existing = runs.get(id);
      if (!existing) return Promise.reject(new Error(`Missing run ${id}`));
      const next: GenerationRunEntity = { ...existing, ...data, updatedAt: new Date() };
      runs.set(id, next);
      return Promise.resolve({ ...next });
    },
  };
  const auditLogsRepo: Partial<AuditLogRepository> = {
    create: (input) => {
      const log: AuditLogEntity = {
        id: randomUUID(),
        userId: input.userId,
        universeId: input.universeId,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        before: input.before,
        after: input.after,
        metadata: input.metadata,
        createdAt: new Date(),
      };
      auditLogs.push(log);
      return Promise.resolve(log);
    },
  };

  const repos: RepositoryRegistry = {
    users: {} as RepositoryRegistry["users"],
    sessions: {} as RepositoryRegistry["sessions"],
    universes: universesRepo as UniverseRepository,
    worldRules: worldRulesRepo as WorldRuleRepository,
    locations: locationsRepo as LocationRepository,
    characters: charactersRepo as CharacterRepository,
    relationships: relationshipsRepo as RelationshipRepository,
    storyArcs: storyArcsRepo as StoryArcRepository,
    episodes: episodesRepo as EpisodeRepository,
    canonAndMemory: canonRepo as CanonAndMemoryRepository,
    proposedChanges: {} as RepositoryRegistry["proposedChanges"],
    generationRuns: runsRepo as GenerationRunRepository,
    auditLogs: auditLogsRepo as AuditLogRepository,
    outbox: {} as RepositoryRegistry["outbox"],
    creationSessions: {} as RepositoryRegistry["creationSessions"],
    creationMessages: {} as RepositoryRegistry["creationMessages"],
    creationArtifacts: {} as RepositoryRegistry["creationArtifacts"],
    creationAnalytics: {} as RepositoryRegistry["creationAnalytics"],
  };

  const uow: UnitOfWork = {
    runInTransaction: (fn) => fn(repos),
  };

  return {
    userId,
    universe,
    episode,
    v1Id,
    charAId,
    charBId,
    locId,
    versions,
    runs,
    auditLogs,
    repos,
    uow,
    conversionService: new EpisodeConversionService(repos, uow),
    logger: createLogger({ service: "test-conversion-worker" }),
  };
}

describe("EpisodeFormatConversionWorkflowExecutor & BullMQ processor", () => {
  it("converts approved novel_prose -> screenplay, preserves canon/original immutably, and skips memory extraction", async () => {
    const h = createWorkerConversionHarness("novel_prose");
    const v1Before = JSON.stringify(h.versions.get(h.v1Id));
    const episodeBefore = JSON.stringify(h.episode);

    const { run, version } = await h.conversionService.requestFormatConversion({
      userId: h.userId,
      episodeId: h.episode.id,
      input: { sourceVersionId: h.v1Id, targetFormat: "screenplay" },
    });

    const chatModel = new MockConversionChatModel({
      charAId: h.charAId,
      charBId: h.charBId,
      locId: h.locId,
      targetFormat: "screenplay",
    });

    const executor = new EpisodeFormatConversionWorkflowExecutor({
      chatModel,
      repos: h.repos,
      uow: h.uow,
      checkpointer: new MemorySaver(),
      logger: h.logger,
      conversionService: h.conversionService,
    });

    const startOutcome = await executor.execute({
      run,
      action: "start",
      jobType: "episode_format_conversion",
      jobEpisodeId: h.episode.id,
      jobSourceVersionId: h.v1Id,
      jobTargetVersionId: version.id,
      jobSourceFormat: "novel_prose",
      jobTargetFormat: "screenplay",
      jobOutputFormat: "screenplay",
      logger: h.logger,
    });

    expect(startOutcome.status).toBe("awaiting_review");
    expect(chatModel.seenPromptIds).toContain("episode.source-story-extractor.v1");
    expect(chatModel.seenPromptIds).toContain("episode.format-converter.v1");
    expect(chatModel.seenPromptIds).toContain("episode.story-preservation-validator.v1");
    expect(chatModel.seenPromptIds).not.toContain("memory.memory-extractor.v1");

    const updatedTarget = h.versions.get(version.id);
    expect(updatedTarget?.outputFormat).toBe("screenplay");
    expect(updatedTarget?.sourceVersionId).toBe(h.v1Id);
    expect(updatedTarget?.sourceFormat).toBe("novel_prose");
    expect(updatedTarget?.generationStatus).toBe("completed");
    expect(updatedTarget?.reviewStatus).toBe("pending_review");
    expect(updatedTarget?.renderedContent).toContain("INT. NORTH SPIRE LANTERN GALLERY");
    expect(updatedTarget?.storyPreservationReport?.passed).toBe(true);
    expect(updatedTarget?.qualityEvaluation?.formatValidation?.passed).toBe(true);

    const resumeOutcome = await executor.execute({
      run,
      action: "resume",
      resumeData: {
        decision: "approve",
        userId: h.userId,
        intentionalWarningNotes: {},
        comment: "Approved screenplay adaptation",
      },
      logger: h.logger,
    });

    expect(resumeOutcome.status).toBe("approved");
    expect(h.versions.get(version.id)?.reviewStatus).toBe("approved");
    expect(h.versions.get(version.id)?.isPublished).toBe(false);

    expect(JSON.stringify(h.versions.get(h.v1Id))).toBe(v1Before);
    expect(JSON.stringify(h.episode)).toBe(episodeBefore);
  });

  it("supports novel_prose -> audio_drama, chained conversion, and screenplay -> audiobook_narration", async () => {
    const hAudio = createWorkerConversionHarness("novel_prose");
    const audioReq = await hAudio.conversionService.requestFormatConversion({
      userId: hAudio.userId,
      episodeId: hAudio.episode.id,
      input: { sourceVersionId: hAudio.v1Id, targetFormat: "audio_drama" },
    });
    const audioExec = new EpisodeFormatConversionWorkflowExecutor({
      chatModel: new MockConversionChatModel({
        charAId: hAudio.charAId,
        charBId: hAudio.charBId,
        locId: hAudio.locId,
        targetFormat: "audio_drama",
      }),
      repos: hAudio.repos,
      uow: hAudio.uow,
      checkpointer: new MemorySaver(),
      logger: hAudio.logger,
    });
    const audioOutcome = await audioExec.execute({
      run: audioReq.run,
      action: "start",
      jobType: "episode_format_conversion",
      jobEpisodeId: hAudio.episode.id,
      jobSourceVersionId: hAudio.v1Id,
      jobTargetVersionId: audioReq.version.id,
      jobSourceFormat: "novel_prose",
      jobTargetFormat: "audio_drama",
      logger: hAudio.logger,
    });
    expect(audioOutcome.status).toBe("awaiting_review");
    expect(hAudio.versions.get(audioReq.version.id)?.outputFormat).toBe("audio_drama");

    await hAudio.conversionService.reviewConvertedVersion({
      userId: hAudio.userId,
      episodeId: hAudio.episode.id,
      versionId: audioReq.version.id,
      input: { decision: "approve", intentionalWarningNotes: {} },
    });
    const chainedReq = await hAudio.conversionService.requestFormatConversion({
      userId: hAudio.userId,
      episodeId: hAudio.episode.id,
      input: { sourceVersionId: audioReq.version.id, targetFormat: "audiobook_narration" },
    });
    const chainedExec = new EpisodeFormatConversionWorkflowExecutor({
      chatModel: new MockConversionChatModel({
        charAId: hAudio.charAId,
        charBId: hAudio.charBId,
        locId: hAudio.locId,
        targetFormat: "audiobook_narration",
      }),
      repos: hAudio.repos,
      uow: hAudio.uow,
      checkpointer: new MemorySaver(),
      logger: hAudio.logger,
    });
    const chainedOutcome = await chainedExec.execute({
      run: chainedReq.run,
      action: "start",
      jobType: "episode_format_conversion",
      jobEpisodeId: hAudio.episode.id,
      jobSourceVersionId: audioReq.version.id,
      jobTargetVersionId: chainedReq.version.id,
      jobSourceFormat: "audio_drama",
      jobTargetFormat: "audiobook_narration",
      logger: hAudio.logger,
    });
    expect(chainedOutcome.status).toBe("awaiting_review");
    expect(hAudio.versions.get(chainedReq.version.id)?.sourceVersionId).toBe(audioReq.version.id);
    expect(hAudio.versions.get(chainedReq.version.id)?.sourceFormat).toBe("audio_drama");
    expect(hAudio.versions.get(chainedReq.version.id)?.outputFormat).toBe("audiobook_narration");

    const hBook = createWorkerConversionHarness("screenplay");
    const bookReq = await hBook.conversionService.requestFormatConversion({
      userId: hBook.userId,
      episodeId: hBook.episode.id,
      input: { sourceVersionId: hBook.v1Id, targetFormat: "audiobook_narration" },
    });
    const bookExec = new EpisodeFormatConversionWorkflowExecutor({
      chatModel: new MockConversionChatModel({
        charAId: hBook.charAId,
        charBId: hBook.charBId,
        locId: hBook.locId,
        targetFormat: "audiobook_narration",
      }),
      repos: hBook.repos,
      uow: hBook.uow,
      checkpointer: new MemorySaver(),
      logger: hBook.logger,
    });
    const bookOutcome = await bookExec.execute({
      run: bookReq.run,
      action: "start",
      jobType: "episode_format_conversion",
      jobEpisodeId: hBook.episode.id,
      jobSourceVersionId: hBook.v1Id,
      jobTargetVersionId: bookReq.version.id,
      jobSourceFormat: "screenplay",
      jobTargetFormat: "audiobook_narration",
      logger: hBook.logger,
    });
    expect(bookOutcome.status).toBe("awaiting_review");
    expect(hBook.versions.get(bookReq.version.id)?.outputFormat).toBe("audiobook_narration");
    expect(hBook.versions.get(bookReq.version.id)?.sourceFormat).toBe("screenplay");
  });

  it("handles interactive_fiction conversions preserving canonAnchors & distinguishing canon from hypothetical branches", async () => {
    const h = createWorkerConversionHarness("novel_prose");
    const req = await h.conversionService.requestFormatConversion({
      userId: h.userId,
      episodeId: h.episode.id,
      input: { sourceVersionId: h.v1Id, targetFormat: "interactive_fiction" },
    });

    const exec = new EpisodeFormatConversionWorkflowExecutor({
      chatModel: new MockConversionChatModel({
        charAId: h.charAId,
        charBId: h.charBId,
        locId: h.locId,
        targetFormat: "interactive_fiction",
      }),
      repos: h.repos,
      uow: h.uow,
      checkpointer: new MemorySaver(),
      logger: h.logger,
    });

    const outcome = await exec.execute({
      run: req.run,
      action: "start",
      jobType: "episode_format_conversion",
      jobEpisodeId: h.episode.id,
      jobSourceVersionId: h.v1Id,
      jobTargetVersionId: req.version.id,
      jobSourceFormat: "novel_prose",
      jobTargetFormat: "interactive_fiction",
      logger: h.logger,
    });
    expect(outcome.status).toBe("awaiting_review");

    const converted = h.versions.get(req.version.id);
    const ifPayload = converted?.structuredContent.formatPayload;
    expect(ifPayload?.outputFormat).toBe("interactive_fiction");
    if (ifPayload?.outputFormat === "interactive_fiction") {
      expect(ifPayload.canonAnchors.length).toBeGreaterThan(0);
      const start = ifPayload.nodes.find((n) => n.id === ifPayload.startNodeId);
      expect(start?.choices.some((c) => c.isCanonPath === true)).toBe(true);
      expect(start?.choices.some((c) => c.isCanonPath === false)).toBe(true);
      expect(
        ifPayload.nodes.some((n) => n.isEnding && n.endingType === "canon_continuation"),
      ).toBe(true);
      expect(
        ifPayload.nodes.some((n) => n.isEnding && n.endingType === "alternate_outcome"),
      ).toBe(true);
    }
    expect(converted?.storyPreservationReport?.passed).toBe(true);
  });

  it("triggers revision loop on story preservation or format failure, and blocks approval if critical blockers persist", async () => {
    const h = createWorkerConversionHarness("novel_prose");
    const req1 = await h.conversionService.requestFormatConversion({
      userId: h.userId,
      episodeId: h.episode.id,
      input: { sourceVersionId: h.v1Id, targetFormat: "screenplay" },
    });

    const healingModel = new MockConversionChatModel({
      charAId: h.charAId,
      charBId: h.charBId,
      locId: h.locId,
      targetFormat: "screenplay",
      failFirstPreservationWithRevision: true,
    });
    const healingExec = new EpisodeFormatConversionWorkflowExecutor({
      chatModel: healingModel,
      repos: h.repos,
      uow: h.uow,
      checkpointer: new MemorySaver(),
      logger: h.logger,
    });
    const healed = await healingExec.execute({
      run: req1.run,
      action: "start",
      jobType: "episode_format_conversion",
      jobEpisodeId: h.episode.id,
      jobSourceVersionId: h.v1Id,
      jobTargetVersionId: req1.version.id,
      jobSourceFormat: "novel_prose",
      jobTargetFormat: "screenplay",
      logger: h.logger,
    });
    expect(healed.status).toBe("awaiting_review");
    expect(healingModel.converterUserPrompts.length).toBe(2);
    expect(h.versions.get(req1.version.id)?.storyPreservationReport?.passed).toBe(true);

    const fmtScreenReq = await h.conversionService.requestFormatConversion({
      userId: h.userId,
      episodeId: h.episode.id,
      input: { sourceVersionId: h.v1Id, targetFormat: "screenplay" },
    });
    const fmtModel = new MockConversionChatModel({
      charAId: h.charAId,
      charBId: h.charBId,
      locId: h.locId,
      targetFormat: "screenplay",
      failFirstFormatValidation: true,
    });
    const fmtScreenExec = new EpisodeFormatConversionWorkflowExecutor({
      chatModel: fmtModel,
      repos: h.repos,
      uow: h.uow,
      checkpointer: new MemorySaver(),
      logger: h.logger,
    });
    await fmtScreenExec.execute({
      run: fmtScreenReq.run,
      action: "start",
      jobType: "episode_format_conversion",
      jobEpisodeId: h.episode.id,
      jobSourceVersionId: h.v1Id,
      jobTargetVersionId: fmtScreenReq.version.id,
      jobSourceFormat: "novel_prose",
      jobTargetFormat: "screenplay",
      logger: h.logger,
    });
    expect(fmtModel.converterUserPrompts.length).toBe(2);
    expect(h.versions.get(fmtScreenReq.version.id)?.qualityEvaluation?.formatValidation?.passed).toBe(
      true,
    );

    const req2 = await h.conversionService.requestFormatConversion({
      userId: h.userId,
      episodeId: h.episode.id,
      input: { sourceVersionId: h.v1Id, targetFormat: "audio_drama" },
    });
    const failingModel = new MockConversionChatModel({
      charAId: h.charAId,
      charBId: h.charBId,
      locId: h.locId,
      targetFormat: "audio_drama",
      alwaysFailPreservation: true,
    });
    const execFail = new EpisodeFormatConversionWorkflowExecutor({
      chatModel: failingModel,
      repos: h.repos,
      uow: h.uow,
      checkpointer: new MemorySaver(),
      logger: h.logger,
    });
    await execFail.execute({
      run: req2.run,
      action: "start",
      jobType: "episode_format_conversion",
      jobEpisodeId: h.episode.id,
      jobSourceVersionId: h.v1Id,
      jobTargetVersionId: req2.version.id,
      jobSourceFormat: "novel_prose",
      jobTargetFormat: "audio_drama",
      logger: h.logger,
    });
    const failedVer = h.versions.get(req2.version.id);
    expect(failedVer?.storyPreservationReport?.blockerCount).toBeGreaterThan(0);
    await expect(
      h.conversionService.reviewConvertedVersion({
        userId: h.userId,
        episodeId: h.episode.id,
        versionId: req2.version.id,
        input: { decision: "approve", intentionalWarningNotes: {} },
      }),
    ).rejects.toThrow();
  });

  it("preserves conversion metadata across BullMQ job retries and marks version failed when attempts exhaust", async () => {
    const h = createWorkerConversionHarness("novel_prose");
    const req = await h.conversionService.requestFormatConversion({
      userId: h.userId,
      episodeId: h.episode.id,
      input: { sourceVersionId: h.v1Id, targetFormat: "screenplay" },
    });

    const retryChatModel = new MockConversionChatModel({
      charAId: h.charAId,
      charBId: h.charBId,
      locId: h.locId,
      targetFormat: "screenplay",
      throwTransientErrorOnConvertOnce: true,
    });

    const executor = new EpisodeFormatConversionWorkflowExecutor({
      chatModel: retryChatModel,
      repos: h.repos,
      uow: h.uow,
      checkpointer: new MemorySaver(),
      logger: h.logger,
    });

    const processor = createGenerationJobProcessor({
      repos: h.repos,
      executors: { episode_format_conversion: executor },
      logger: h.logger,
    });

    const payload: GenerationJobPayload = {
      runId: req.run.id,
      userId: h.userId,
      workflowType: "episode_format_conversion",
      jobType: "episode_format_conversion",
      idempotencyKey: req.run.idempotencyKey,
      episodeId: h.episode.id,
      sourceVersionId: h.v1Id,
      targetVersionId: req.version.id,
      sourceFormat: "novel_prose",
      targetFormat: "screenplay",
      outputFormat: "screenplay",
    };

    await expect(processor(makeBullJob(payload, 0))).rejects.toThrow("Temporary upstream timeout");
    expect(h.runs.get(req.run.id)?.status).toBe("running");

    const secondAttempt = await processor(makeBullJob(payload, 1));
    expect(secondAttempt.status).toBe("awaiting_review");
    expect(h.versions.get(req.version.id)?.generationStatus).toBe("completed");
    expect(h.versions.get(req.version.id)?.sourceVersionId).toBe(h.v1Id);

    const reqBroken = await h.conversionService.requestFormatConversion({
      userId: h.userId,
      episodeId: h.episode.id,
      input: { sourceVersionId: h.v1Id, targetFormat: "audio_drama" },
    });
    h.versions.delete(h.v1Id);

    const brokenPayload: GenerationJobPayload = {
      ...payload,
      runId: reqBroken.run.id,
      targetVersionId: reqBroken.version.id,
      targetFormat: "audio_drama",
      outputFormat: "audio_drama",
    };

    await expect(processor(makeBullJob(brokenPayload, 0))).rejects.toThrow();
    expect(h.runs.get(reqBroken.run.id)?.status).toBe("failed");
    expect(h.versions.get(reqBroken.version.id)?.generationStatus).toBe("failed");
  });
});

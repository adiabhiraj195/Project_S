import { randomUUID } from "node:crypto";
import { MemorySaver } from "@langchain/langgraph";
import type { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { UnrecoverableError, type Job } from "bullmq";
import { describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import type {
  ChatModelProvider,
  StructuredGenerationRequest,
  StructuredGenerationResult,
  TextGenerationRequest,
  TextGenerationResult,
} from "@story-engine/ai";
import { validateOrRepairStructuredOutput } from "@story-engine/ai";
import {
  type CharacterEntity,
  type EpisodeEntity,
  type EpisodeVersionEntity,
  type GenerationRunEntity,
  type LocationEntity,
  type ProposedMemoryChangeEntity,
  type RepositoryRegistry,
  type StoryArcEntity,
  type UnitOfWork,
  type UniverseEntity,
  type WorldRuleEntity,
} from "@story-engine/domain";
import {
  CANONICAL_EPISODE_FORMAT_IDS,
  type GenerationJobPayload,
  type OutputFormat,
} from "@story-engine/contracts";
import { ValidationError, createLogger } from "@story-engine/shared";
import {
  createGenerationJobProcessor,
  type GenerationWorkflowExecutor,
} from "../src/processors/generation-processor.js";
import { EpisodeWorkflowExecutor } from "../src/workflows/episode-workflow.js";

function buildWords(count: number, seed: string): string {
  const base = seed.trim().split(/\s+/);
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(base[i % base.length] ?? "beacon");
  }
  return out.join(" ");
}

function createScriptedChatProvider(options?: {
  leakSfxOnceForFormat?: OutputFormat;
}): {
  provider: ChatModelProvider;
  recordedRequests: Array<{
    promptId: string;
    promptVersion: string;
    schemaName: string;
  }>;
} {
  const recordedRequests: Array<{
    promptId: string;
    promptVersion: string;
    schemaName: string;
  }> = [];
  let leakedOnce = false;

  const buildResponseByPrompt = (req: {
    promptId: string;
    promptVersion: string;
    userPrompt: string;
  }): unknown => {
    const promptId = req.promptId;
    const versionFormat = req.promptVersion.includes(":")
      ? req.promptVersion.split(":")[1]
      : undefined;
    const formatMatch =
      req.userPrompt.match(
        /<untrusted_context label="(?:outputFormat|format)">\s*([a-z_]+)\s*<\/untrusted_context>/,
      ) ??
      req.userPrompt.match(/"outputFormat":\s*"([a-z_]+)"/) ??
      req.userPrompt.match(/"format":\s*"([a-z_]+)"/);
    const detectedFormat = (versionFormat ?? formatMatch?.[1] ?? "audio_drama") as OutputFormat;

    if (promptId === "episode.narrative-state-analyzer.v1") {
      return {
        currentPositionSummary: "Keepers monitor the harbor beacon before dead tide.",
        openPlotThreads: ["Trace the anomalous beacon pulse"],
        characterKnowledgeConstraints: ["Keepers are testing Tower Four bearing."],
        requiredCanonConstraints: ["Harbor prisms fail during dead slack tide."],
        unresolvedMysteries: ["Who triggered submerged Tower Four?"],
      };
    }

    if (promptId === "episode.episode-planner.v1") {
      return {
        episodeTitle: "Echoes Across the Narrows",
        synopsis: "Cora and Maren capture coordinates of the counterfeit beacon.",
        objective: "Record proof of the counterfeit signal before dawn",
        hook: "At dead tide, the harbor prism answers an impossible signal.",
        emotionalProgression: ["watchful", "urgent", "resolute"],
        keyBeats: [
          "Acoustic spike interrupts watch rotation",
          "Keepers triangulate the sunken tower bearing",
          "Proof is secured against storm failure",
        ],
        endingType: "reveal",
        endingSummary: "Triangulation locks onto submerged Tower Four.",
      };
    }

    if (promptId === "episode.scene-architect.v1") {
      return {
        scenes: [
          {
            id: "sc_1",
            sequence: 1,
            heading: "INT. NORTH SPIRE LANTERN GALLERY - NIGHT",
            locationId: "loc_spire",
            time: "Midnight",
            mood: "Tense",
            charactersPresent: ["char_cora", "char_maren"],
            purpose: "Triangulate the counterfeit harbor pulse.",
            keyActions: ["Calibrate brass prism", "Record true bearing"],
            soundDesignHints: [],
            estimatedWords: 290,
          },
        ],
        totalEstimatedWords: 290,
      };
    }

    if (promptId === "episode.scene-writer.v1") {
      const targetMatch = req.userPrompt.match(/"targetWordCount":\s*(\d+)/);
      const targetWords = targetMatch ? Number(targetMatch[1]) : 290;
      const half = Math.max(40, Math.round(targetWords * 0.5));
      const rest = Math.max(40, targetWords - half);

      if (
        options?.leakSfxOnceForFormat === detectedFormat &&
        !leakedOnce
      ) {
        leakedOnce = true;
        return {
          schemaVersion: 1,
          outputFormat: "novel_prose",
          episodeTitle: "Echoes Across the Narrows",
          synopsis: "Cora and Maren capture coordinates of the counterfeit beacon.",
          sections: [
            {
              id: "sec_1",
              sequence: 1,
              heading: "North Spire",
              locationId: null,
              time: "Midnight",
              mood: "Tense",
              charactersPresent: ["char_cora", "char_maren"],
              continuityNotes: ["Tower Four pulse active."],
              paragraphs: [
                {
                  id: "p_1",
                  kind: "narrative",
                  text: `[SFX: FOGHORN CRASH] ${buildWords(half, "Salt spray rattled the curved panes as Cora steadied the brass compass.")}`,
                  characterIds: ["char_cora"],
                },
                {
                  id: "p_2",
                  kind: "dialogue",
                  speakerCharacterId: "char_cora",
                  characterIds: ["char_cora", "char_maren"],
                  text: `"${buildWords(rest, "Watch the prism bearing Maren it points under Tower Four.")}"`,
                },
              ],
            },
          ],
        };
      }

      if (detectedFormat === "novel_prose") {
        return {
          schemaVersion: 1,
          outputFormat: "novel_prose",
          episodeTitle: "Echoes Across the Narrows",
          synopsis: "Cora and Maren capture coordinates of the counterfeit beacon.",
          narrativePerspective: "third_person_limited",
          tense: "past",
          sections: [
            {
              id: "sec_1",
              sequence: 1,
              heading: "I. North Spire Gallery",
              locationId: null,
              time: "Midnight",
              mood: "Tense",
              charactersPresent: ["char_cora", "char_maren"],
              continuityNotes: ["Tower Four pulse active."],
              paragraphs: [
                {
                  id: "p_1",
                  kind: "narrative",
                  text: buildWords(
                    half,
                    "Freezing rain hammered the brass gallery while Cora leaned across the salt-stained chart table.",
                  ),
                  characterIds: ["char_cora"],
                },
                {
                  id: "p_2",
                  kind: "dialogue",
                  speakerCharacterId: "char_cora",
                  characterIds: ["char_cora", "char_maren"],
                  text: `"${buildWords(rest, "It answers from submerged Tower Four Maren hold the lantern shutter steady until dawn.")}"`,
                },
              ],
            },
          ],
        };
      }

      if (detectedFormat === "short_story") {
        return {
          schemaVersion: 1,
          outputFormat: "short_story",
          episodeTitle: "Echoes Across the Narrows",
          synopsis: "Cora and Maren capture coordinates of the counterfeit beacon.",
          openingHook: "At dead tide, the harbor prism answered an extinguished spire.",
          centralConflict: "Cora and Maren must preserve the true bearing before power drops.",
          endingResolution: "The wax cylinder seals the proof as the beacon shutters close.",
          narrativePerspective: "third_person_limited",
          tense: "past",
          sections: [
            {
              id: "sec_1",
              sequence: 1,
              heading: "Dead Tide Watch",
              locationId: null,
              time: "Midnight",
              mood: "Urgent",
              charactersPresent: ["char_cora", "char_maren"],
              continuityNotes: ["Tower Four pulse active."],
              paragraphs: [
                {
                  id: "p_1",
                  kind: "narrative",
                  text: buildWords(
                    half,
                    "Wind tore over basalt ledges while salt crusts cracked along the prism cradle.",
                  ),
                  characterIds: ["char_cora"],
                },
                {
                  id: "p_2",
                  kind: "dialogue",
                  speakerCharacterId: "char_cora",
                  characterIds: ["char_cora", "char_maren"],
                  text: `"${buildWords(rest, "The false pulse comes straight from submerged Tower Four before dead tide closes.")}"`,
                },
              ],
            },
          ],
        };
      }

      if (detectedFormat === "screenplay") {
        return {
          schemaVersion: 1,
          outputFormat: "screenplay",
          episodeTitle: "Echoes Across the Narrows",
          synopsis: "Cora and Maren capture coordinates of the counterfeit beacon.",
          scenes: [
            {
              id: "sc_1",
              sequence: 1,
              slugline: "INT. NORTH SPIRE LANTERN GALLERY - NIGHT",
              locationId: null,
              timeOfDay: "NIGHT",
              mood: "Tense",
              charactersPresent: ["char_cora", "char_maren"],
              continuityNotes: ["Tower Four pulse active."],
              elements: [
                {
                  id: "el_act_1",
                  type: "action",
                  characterIds: ["char_cora", "char_maren"],
                  text: buildWords(
                    half,
                    "Rain sheets across thick curved glass. CORA steadies brass calipers above the drenched sea chart.",
                  ),
                },
                {
                  id: "el_dlg_1",
                  type: "dialogue",
                  speakerCharacterId: "char_cora",
                  parenthetical: "urgent",
                  text: buildWords(
                    rest,
                    "Watch that compass bearing Maren it locks straight under submerged Tower Four.",
                  ),
                },
                {
                  id: "el_tr_1",
                  type: "transition",
                  transitionText: "CUT TO:",
                },
              ],
            },
          ],
        };
      }

      if (detectedFormat === "audiobook_narration") {
        return {
          schemaVersion: 1,
          outputFormat: "audiobook_narration",
          episodeTitle: "Echoes Across the Narrows",
          synopsis: "Cora and Maren capture coordinates of the counterfeit beacon.",
          narrativePerspective: "third_person_limited",
          tense: "past",
          segments: [
            {
              id: "seg_1",
              sequence: 1,
              sectionTitle: "Midnight at North Spire",
              locationId: null,
              time: "Midnight",
              mood: "Tense",
              charactersPresent: ["char_cora", "char_maren"],
              continuityNotes: ["Tower Four pulse active."],
              passages: [
                {
                  id: "pas_1",
                  kind: "narration",
                  characterIds: ["char_cora"],
                  text: buildWords(
                    half,
                    "High above the channel, storm spray lashed the brass windows while the prism wheel turned silently.",
                  ),
                },
                {
                  id: "pas_2",
                  kind: "spoken_dialogue",
                  speakerCharacterId: "char_cora",
                  characterIds: ["char_cora", "char_maren"],
                  text: `"${buildWords(rest, "Listen closely Maren, Cora said quietly, the signal rises from Tower Four.")}"`,
                },
              ],
            },
          ],
        };
      }

      if (detectedFormat === "stage_play") {
        return {
          schemaVersion: 1,
          outputFormat: "stage_play",
          episodeTitle: "Echoes Across the Narrows",
          synopsis: "Cora and Maren capture coordinates of the counterfeit beacon.",
          castList: [
            { characterId: "char_cora", roleDescription: "Senior lighthouse watchkeeper" },
            { characterId: "char_maren", roleDescription: "Acoustic specialist" },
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
                  heading: "Act I, Scene 1 - North Spire Gallery",
                  locationId: null,
                  time: "Midnight",
                  mood: "Tense",
                  settingDescription: "Raised brass platform with rotating lamp stand.",
                  propsUsed: ["Wax cylinder recorder"],
                  charactersPresent: ["char_cora", "char_maren"],
                  continuityNotes: ["Tower Four pulse active."],
                  elements: [
                    {
                      id: "sd_1",
                      type: "stage_direction",
                      directionType: "blocking",
                      characterIds: ["char_cora", "char_maren"],
                      text: buildWords(
                        half,
                        "CORA crosses downstage left to the chart table as amber light pulses across the gallery floor.",
                      ),
                    },
                    {
                      id: "dl_1",
                      type: "dialogue",
                      speakerCharacterId: "char_cora",
                      stageNote: "pointing seaward",
                      text: buildWords(
                        rest,
                        "Keep the prism shutter steady Maren the chime belongs to submerged Tower Four.",
                      ),
                    },
                  ],
                },
              ],
            },
          ],
        };
      }

      if (detectedFormat === "interactive_fiction") {
        return {
          schemaVersion: 1,
          outputFormat: "interactive_fiction",
          episodeTitle: "Echoes Across the Narrows",
          synopsis: "Cora and Maren capture coordinates of the counterfeit beacon.",
          startNodeId: "node_watch",
          initialState: { cylinderRecorded: false },
          canonAnchors: ["False pulse traces to submerged Tower Four."],
          nodes: [
            {
              id: "node_watch",
              sequence: 1,
              title: "Lantern Gallery",
              locationId: null,
              time: "Midnight",
              mood: "Tense",
              charactersPresent: ["char_cora", "char_maren"],
              continuityNotes: ["Tower Four pulse active."],
              narrativeText: buildWords(
                half,
                "Cold gale air whistles past brass shutters as an unexpected signal blinks across dark water.",
              ),
              stateChanges: {},
              isEnding: false,
              choices: [
                {
                  id: "ch_record",
                  label: "Record bearing on wax cylinder",
                  targetNodeId: "node_canon",
                  consequenceSummary: "Preserves acoustic proof of Tower Four.",
                  stateEffects: { cylinderRecorded: true },
                  isCanonPath: true,
                },
                {
                  id: "ch_darken",
                  label: "Drop storm shutters immediately",
                  targetNodeId: "node_alt",
                  consequenceSummary: "Conceals station light without logging proof.",
                  stateEffects: { cylinderRecorded: false },
                  isCanonPath: false,
                },
              ],
            },
            {
              id: "node_canon",
              sequence: 2,
              title: "Proof Secured",
              locationId: null,
              time: "Midnight",
              mood: "Resolute",
              charactersPresent: ["char_cora", "char_maren"],
              continuityNotes: [],
              narrativeText: buildWords(
                rest,
                "The sapphire needle carves every harmonic interval from submerged Tower Four into warm wax.",
              ),
              stateChanges: { cylinderRecorded: true },
              isEnding: true,
              endingType: "canon_continuation",
              choices: [],
            },
            {
              id: "node_alt",
              sequence: 3,
              title: "Shuttered Watch",
              locationId: null,
              time: "Midnight",
              mood: "Wary",
              charactersPresent: ["char_cora"],
              continuityNotes: [],
              narrativeText:
                "Iron shutters clap down across the lens while an unseen smuggling cutter slips past the narrows.",
              stateChanges: {},
              isEnding: true,
              endingType: "alternate_outcome",
              choices: [],
            },
          ],
        };
      }

      // audio_drama, prose, narration_script legacy compatible structured episode
      return {
        schemaVersion: 1,
        episodeTitle: "Echoes Across the Narrows",
        synopsis: "Cora and Maren capture coordinates of the counterfeit beacon.",
        format: detectedFormat,
        outputFormat: detectedFormat,
        scenes: [
          {
            id: "sc_1",
            sequence: 1,
            heading: "INT. NORTH SPIRE LANTERN GALLERY - NIGHT",
            locationId: null,
            environment: "Salt-crusted brass gallery",
            time: "Midnight",
            mood: "Tense",
            visualDescription: "Rotating lens sweeps over dark reefs.",
            continuityNotes: ["Tower Four pulse active."],
            charactersPresent: ["char_cora", "char_maren"],
            soundDesign: ["Harbor foghorn"],
            transition: "Cut",
            beats: [
              {
                id: "b_1",
                type: "sound",
                category: "ambience",
                soundCue: "Deep foghorn echoing over water",
                intensity: "moderate",
              },
              {
                id: "b_2",
                type: "narration",
                text: buildWords(
                  half,
                  "Lantern glass hums beneath freezing rain while brass calipers tremble across wet charts.",
                ),
              },
              {
                id: "b_3",
                type: "dialogue",
                speakerCharacterId: "char_cora",
                text: buildWords(
                  rest,
                  "Watch that tuning fork bearing Maren it locked toward submerged Tower Four.",
                ),
                delivery: "urgent whisper",
              },
            ],
          },
        ],
      };
    }

    if (promptId === "episode.story-evaluator.v1") {
      return {
        schemaVersion: 1,
        overallScore: 8.8,
        dimensionScores: {
          hookStrength: 9,
          narrativeCoherence: 9,
          emotionalImpact: 8.5,
          dialogueQuality: 8.5,
          characterConsistency: 9,
          pacing: 8.5,
          visualizability: 8.5,
          audioSuitability: 9,
          payoff: 9,
          continuity: 9,
          originality: 8.5,
          roadmapFulfillment: 9,
        },
        findings: [],
        recommendedRevisions: [],
        passed: true,
        passReason: "Strong format fidelity and story pacing.",
        wordCountAssessment: {
          targetWordCount: 290,
          actualWords: 290,
          minimumWords: 245,
          maximumWords: 335,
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

    if (promptId === "memory.memory-extractor.v1" || promptId === "memory.proposal-validator.v1") {
      return { proposals: [] };
    }

    throw new Error(`Unexpected promptId in test chat provider: ${promptId}`);
  };

  const provider: ChatModelProvider = {
    providerName: "test-deterministic",
    modelName: "test-scripted",
    generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
      return Promise.resolve({
        text: "",
        metadata: {
          provider: "test-deterministic",
          model: "test-scripted",
          promptVersion: request.promptVersion,
          durationMs: 1,
          repairAttempts: 0,
          usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 },
        },
      });
    },
    async generateStructured<TSchema extends z.ZodTypeAny>(
      request: StructuredGenerationRequest<TSchema>,
    ): Promise<StructuredGenerationResult<z.infer<TSchema>>> {
      recordedRequests.push({
        promptId: request.promptId,
        promptVersion: request.promptVersion,
        schemaName: request.schemaName,
      });
      const raw = buildResponseByPrompt(request);
      const { data, repairAttempts } = await validateOrRepairStructuredOutput({
        initialRaw: raw,
        schema: request.schema,
        maxRepairAttempts: 0,
        repairFn: () => Promise.resolve(raw),
      });
      return {
        data,
        metadata: {
          provider: "test-deterministic",
          model: "test-scripted",
          promptVersion: request.promptVersion,
          durationMs: 1,
          repairAttempts,
          usage: { promptTokens: 50, completionTokens: 100, totalTokens: 150 },
        },
      };
    },
  };

  return { provider, recordedRequests };
}

function createInMemoryEpisodeHarness(options?: {
  initialFormat?: OutputFormat;
  runInput?: Record<string, unknown>;
}) {
  const userId = randomUUID();
  const universeId = randomUUID();
  const episodeId = randomUUID();
  const arcId = randomUUID();
  const runId = randomUUID();
  const now = new Date();

  const universe: UniverseEntity = {
    id: universeId,
    ownerId: userId,
    name: "Tideglass Archipelago",
    slug: "tideglass-archipelago",
    description: "Harmonic lighthouses link stormy sea stacks.",
    premise: "Watchkeepers guard maritime routes with tuned glass lenses.",
    genre: "Mystery",
    subgenres: ["Maritime Noir"],
    tone: "Suspenseful",
    targetAudience: "Adult",
    contentBoundaries: { ageRating: "TV-14", exclusions: [] },
    worldOverview: "Seven basalt spires",
    geographySummary: "Narrow treacherous sea lanes",
    historyAndTimeline: { summary: "Built during the Beacon Compact", eras: [] },
    societyAndCulture: "Guild watchkeepers",
    factions: [],
    powerOrTechSystems: { overview: "Harmonic glass optics", limitations: [], costs: [] },
    centralConflicts: ["Sabotage from sunken Tower Four"],
    centralMysteries: ["Who operates Tower Four?"],
    status: "approved",
    currentVersion: 1,
    isSample: false,
    createdAt: now,
    updatedAt: now,
  };

  const format: OutputFormat = options?.initialFormat ?? "audio_drama";
  const episodes = new Map<string, EpisodeEntity>([
    [
      episodeId,
      {
        id: episodeId,
        universeId,
        storyArcId: null,
        roadmapItemId: null,
        type: "standalone",
        title: "Echoes Across the Narrows",
        synopsis: "Cora and Maren investigate the counterfeit chime.",
        durationMinutes: 2,
        narrationWordsPerMinute: 145,
        format,
        outputFormat: format,
        status: "draft",
        currentDraftVersion: 1,
        publishedVersionId: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
  ]);

  const versions = new Map<string, EpisodeVersionEntity>();
  const proposals: ProposedMemoryChangeEntity[] = [];
  const runs = new Map<string, GenerationRunEntity>([
    [
      runId,
      {
        id: runId,
        userId,
        universeId,
        storyArcId: null,
        episodeId,
        workflowType: "episode",
        status: "queued",
        idempotencyKey: `run-${runId}`,
        currentNode: null,
        input: options?.runInput ?? {
          episodeId,
          durationMinutes: 2,
          narrationWordsPerMinute: 145,
          format,
          outputFormat: format,
          prompt: "Record the phantom beacon coordinates before dead tide.",
          focusCharacterIds: [],
          contentConstraints: [],
        },
        result: null,
        error: null,
        threadId: `episode-${episodeId}-${runId}`,
        checkpointRef: null,
        promptVersion: "episode.scene-writer.v1",
        modelMetadata: {},
        usage: null,
        startedAt: null,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
  ]);

  const characters: CharacterEntity[] = [
    {
      id: "char_cora",
      universeId,
      name: "Cora Vance",
      aliases: [],
      role: "Chief Keeper",
      profile: {
        backstory: "Twenty years at North Spire",
        personalityTraits: ["vigilant"],
        motivations: ["protect the fleet"],
        goals: ["guard channel beacons"],
        fears: ["losing the shipping lane"],
        weaknessesAndLimitations: ["stubborn"],
        skillsAndAbilities: ["optic calibration"],
        secrets: [],
        valuesAndBeliefs: ["duty above comfort"],
      },
      voiceProfile: {
        voiceDescription: "Crisp nautical cadence with calm authority",
        pitch: "medium",
        pacing: "steady",
        accentOrCadence: "coastal",
      },
      currentState: {
        locationId: null,
        physicalCondition: "healthy",
        emotionalState: "alert",
        possessions: ["brass calipers"],
        injuries: [],
        activeGoals: ["log tower four"],
        notes: "On midnight watch",
      },
      status: "active",
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "char_maren",
      universeId,
      name: "Maren Pike",
      aliases: [],
      role: "Acoustic Specialist",
      profile: {
        backstory: "Trained in harbor acoustics",
        personalityTraits: ["precise"],
        motivations: ["verify anomalies"],
        goals: ["map rogue harmonics"],
        fears: ["missed distortion"],
        weaknessesAndLimitations: ["overcautious"],
        skillsAndAbilities: ["tuning-fork triangulation"],
        secrets: [],
        valuesAndBeliefs: ["measure twice"],
      },
      voiceProfile: {
        voiceDescription: "Warm measured tone with brisk technical precision",
        pitch: "low",
        pacing: "measured",
        accentOrCadence: "even",
      },
      currentState: {
        locationId: null,
        physicalCondition: "healthy",
        emotionalState: "focused",
        possessions: ["wax cylinder recorder"],
        injuries: [],
        activeGoals: ["record beacon chime"],
        notes: "Operating cylinder recorder",
      },
      status: "active",
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
  ];
  const locations: LocationEntity[] = [];
  const worldRules: WorldRuleEntity[] = [];
  const arcs = new Map<string, StoryArcEntity>();

  const repos = {
    universes: {
      findById: (id: string) => Promise.resolve(id === universeId ? universe : null),
    },
    worldRules: {
      listByUniverse: () => Promise.resolve(worldRules),
    },
    locations: {
      listByUniverse: () => Promise.resolve(locations),
    },
    characters: {
      listAllByUniverse: () => Promise.resolve(characters),
    },
    relationships: {
      listAllByUniverse: () => Promise.resolve([]),
    },
    storyArcs: {
      findById: (id: string) => Promise.resolve(arcs.get(id) ?? null),
      listByUniverse: () => Promise.resolve({ items: [], nextCursor: null, hasMore: false }),
      listPhases: () => Promise.resolve([]),
      listRoadmapItems: () => Promise.resolve([]),
      findRoadmapItemById: () => Promise.resolve(null),
      updateRoadmapItem: () => Promise.resolve(null),
    },
    episodes: {
      findById: (id: string) => Promise.resolve(episodes.get(id) ?? null),
      listByUniverse: () =>
        Promise.resolve({ items: [...episodes.values()], nextCursor: null, hasMore: false }),
      update: (id: string, data: Partial<EpisodeEntity>) => {
        const cur = episodes.get(id);
        if (!cur) throw new Error("Missing episode");
        const updated = { ...cur, ...data, updatedAt: new Date() };
        episodes.set(id, updated);
        return Promise.resolve(updated);
      },
      createVersion: (input: Omit<EpisodeVersionEntity, "id" | "createdAt">) => {
        const ver: EpisodeVersionEntity = {
          id: randomUUID(),
          createdAt: new Date(),
          ...input,
        };
        versions.set(ver.id, ver);
        return Promise.resolve(ver);
      },
      updateDraftWithConcurrency: (
        id: string,
        expectedDraftVersion: number,
        data: Partial<EpisodeEntity>,
      ) => {
        const cur = episodes.get(id);
        if (!cur || cur.currentDraftVersion !== expectedDraftVersion) {
          throw new Error("Concurrency conflict");
        }
        const updated = { ...cur, ...data, updatedAt: new Date() };
        episodes.set(id, updated);
        return Promise.resolve(updated);
      },
      findVersionById: (verId: string) => Promise.resolve(versions.get(verId) ?? null),
      findVersionByNumber: (epId: string, versionNum: number) =>
        Promise.resolve(
          [...versions.values()].find(
            (v) => v.episodeId === epId && v.version === versionNum,
          ) ?? null,
        ),
      listVersions: (epId: string) =>
        Promise.resolve([...versions.values()].filter((v) => v.episodeId === epId)),
      markVersionPublished: (versionId: string) => {
        const cur = versions.get(versionId);
        if (!cur) throw new Error("Missing version");
        const pub = { ...cur, isPublished: true };
        versions.set(versionId, pub);
        return Promise.resolve(pub);
      },
    },
    canonAndMemory: {
      getNextEffectiveSequence: () => Promise.resolve(1),
      listCanonicalEvents: () => Promise.resolve([]),
      listCharacterKnowledge: () => Promise.resolve([]),
      listPlotThreads: () => Promise.resolve([]),
      listMemoryByUniverse: () => Promise.resolve([]),
      listMemoryBySource: () => Promise.resolve([]),
      searchMemoryBySimilarity: () => Promise.resolve([]),
      replaceSourceMemoryChunks: () => Promise.resolve([]),
      deleteMemoryBySource: () => Promise.resolve(),
      findCanonicalEventByProposalId: () => Promise.resolve(null),
      createCanonicalEvent: () => Promise.resolve(null),
      createCharacterKnowledge: () => Promise.resolve(null),
      findPlotThreadById: () => Promise.resolve(null),
      createPlotThread: () => Promise.resolve(null),
      updatePlotThread: () => Promise.resolve(null),
    },
    proposedChanges: {
      createMany: (inputs: Array<Omit<ProposedMemoryChangeEntity, "id" | "createdAt" | "updatedAt">>) => {
        const created = inputs.map((item) => ({
          id: randomUUID(),
          createdAt: new Date(),
          updatedAt: new Date(),
          ...item,
        }));
        proposals.push(...created);
        return Promise.resolve(created);
      },
      findById: (id: string) => Promise.resolve(proposals.find((p) => p.id === id) ?? null),
      listByEpisodeVersion: (_epId: string, verId: string) =>
        Promise.resolve(proposals.filter((p) => p.episodeVersionId === verId)),
      supersedePendingForEpisode: () => Promise.resolve(),
    },
    generationRuns: {
      findById: (id: string) => Promise.resolve(runs.get(id) ?? null),
      update: (id: string, data: Partial<GenerationRunEntity>) => {
        const cur = runs.get(id);
        if (!cur) throw new Error("Missing run");
        const updated = { ...cur, ...data, updatedAt: new Date() };
        runs.set(id, updated);
        return Promise.resolve(updated);
      },
    },
    auditLogs: {
      create: () =>
        Promise.resolve({
          id: randomUUID(),
          userId,
          universeId,
          action: "TEST",
          entityType: "episode",
          entityId: episodeId,
          before: null,
          after: null,
          metadata: {},
          createdAt: new Date(),
        }),
    },
    outbox: {
      create: () => Promise.resolve(null),
    },
  } as unknown as RepositoryRegistry;

  const uow: UnitOfWork = {
    runInTransaction: (fn) => fn(repos),
  };

  return { userId, universeId, episodeId, arcId, runId, repos, uow, episodes, versions, runs };
}

describe("BullMQ processor & LangGraph EpisodeWorkflow multi-format execution", () => {
  it("propagates outputFormat & narrativeConfig via BullMQ processor, preserves across retry, and fails on invalid format", async () => {
    const harness = createInMemoryEpisodeHarness({
      initialFormat: "screenplay",
      runInput: {
        episodeId: "ep-1",
        outputFormat: "screenplay",
        prompt: "Write scene",
      },
    });
    const run = harness.runs.get(harness.runId);
    if (!run) throw new Error("Expected run");
    const executeSpy = vi
      .fn<GenerationWorkflowExecutor["execute"]>()
      .mockRejectedValueOnce(new Error("Transient worker timeout"))
      .mockResolvedValueOnce({ status: "awaiting_review", checkpointRef: "chk-1" });

    const processor = createGenerationJobProcessor({
      repos: harness.repos,
      executors: { episode: { execute: executeSpy } },
      logger: createLogger({ service: "worker-unit", level: "silent" }),
    });

    const jobData: GenerationJobPayload = {
      runId: run.id,
      userId: harness.userId,
      workflowType: "episode",
      idempotencyKey: run.idempotencyKey,
      outputFormat: "screenplay",
      narrativeConfig: { narrativePerspective: "third_person_limited", tense: "present" },
    };

    // First attempt fails transiently; BullMQ retry still receives identical outputFormat
    await expect(
      processor({
        id: "job-1",
        name: "start",
        data: jobData,
        attemptsMade: 0,
        opts: { attempts: 3 },
      } as unknown as Job<GenerationJobPayload>),
    ).rejects.toThrow("Transient worker timeout");

    // Second attempt succeeds with same outputFormat preserved
    await expect(
      processor({
        id: "job-1",
        name: "start",
        data: jobData,
        attemptsMade: 1,
        opts: { attempts: 3 },
      } as unknown as Job<GenerationJobPayload>),
    ).resolves.toMatchObject({ status: "awaiting_review" });

    expect(executeSpy).toHaveBeenCalledTimes(2);
    expect(executeSpy.mock.calls[1]?.[0].jobOutputFormat).toBe("screenplay");
    expect(executeSpy.mock.calls[1]?.[0].jobNarrativeConfig?.tense).toBe("present");

    // Invalid outputFormat in BullMQ payload must throw UnrecoverableError (no silent fallback)
    await expect(
      processor({
        id: "job-bad",
        name: "start",
        data: { ...jobData, outputFormat: "bad_format" },
        attemptsMade: 0,
        opts: { attempts: 3 },
      } as unknown as Job<GenerationJobPayload>),
    ).rejects.toBeInstanceOf(UnrecoverableError);
  });

  it("executes full LangGraph episode workflow across all 7 canonical formats without separate workflows", async () => {
    for (const fmt of CANONICAL_EPISODE_FORMAT_IDS) {
      const harness = createInMemoryEpisodeHarness({ initialFormat: fmt });
      const { provider, recordedRequests } = createScriptedChatProvider();
      const executor = new EpisodeWorkflowExecutor({
        chatModel: provider,
        repos: harness.repos,
        uow: harness.uow,
        checkpointer: new MemorySaver() as unknown as PostgresSaver,
        logger: createLogger({ service: "worker-unit", level: "silent" }),
      });

      const run = harness.runs.get(harness.runId);
      if (!run) throw new Error("Expected run");
      const startOut = await executor.execute({
        run,
        action: "start",
        jobOutputFormat: fmt,
        logger: createLogger({ service: "worker-unit", level: "silent" }),
      });

      expect(startOut.status).toBe("awaiting_review");
      expect(startOut.result?.outputFormat).toBe(fmt);

      const writerCalls = recordedRequests.filter((r) => r.promptId === "episode.scene-writer.v1");
      expect(writerCalls.length).toBeGreaterThanOrEqual(1);
      expect(writerCalls[0]?.promptVersion).toBe(`episode.scene-writer.v1:${fmt}`);

      const ep = harness.episodes.get(harness.episodeId);
      expect(ep?.format).toBe(fmt);
      expect(ep?.status).toBe("review");

      const draftVersion = [...harness.versions.values()][0];
      expect(draftVersion?.structuredContent.outputFormat).toBe(fmt);
      expect(draftVersion?.structuredContent.format).toBe(fmt);
      expect(draftVersion?.qualityEvaluation?.formatValidation?.format).toBe(fmt);
      expect(draftVersion?.qualityEvaluation?.formatValidation?.passed).toBe(true);

      if (fmt !== "audio_drama") {
        expect(draftVersion?.structuredContent.formatPayload?.outputFormat).toBe(fmt);
      }
      if (fmt === "novel_prose" || fmt === "short_story" || fmt === "audiobook_narration") {
        expect(draftVersion?.renderedContent).not.toContain("[SFX");
        expect(draftVersion?.renderedContent).not.toContain("[MUSIC");
      }
      if (fmt === "screenplay") {
        expect(draftVersion?.renderedContent).toContain("INT.");
        expect(draftVersion?.renderedContent).not.toContain("[SFX");
      }
      if (fmt === "stage_play") {
        expect(draftVersion?.renderedContent).toContain("CAST");
        expect(draftVersion?.renderedContent).toContain("SET & PROPS");
      }
      if (fmt === "interactive_fiction") {
        expect(draftVersion?.renderedContent).toContain("Start Node: node_watch");
        expect(draftVersion?.renderedContent).toContain(
          "Record bearing on wax cylinder -> node_canon",
        );
      }

      // Resume with approval
      const resumeRun = harness.runs.get(harness.runId);
      if (!resumeRun) throw new Error("Expected run");
      const approveOut = await executor.execute({
        run: resumeRun,
        action: "resume",
        resumeData: {
          decision: "approve",
          userId: harness.userId,
          expectedVersion: 1,
          approvedProposalIds: [],
          rejectedProposalIds: [],
          intentionalWarningNotes: {},
        },
        logger: createLogger({ service: "worker-unit", level: "silent" }),
      });

      expect(approveOut.status).toBe("approved");
      expect(harness.episodes.get(harness.episodeId)?.status).toBe("published");
    }
  });

  it("supports regenerating an existing draft into a different outputFormat cleanly", async () => {
    const harness = createInMemoryEpisodeHarness({ initialFormat: "novel_prose" });
    const { provider } = createScriptedChatProvider();
    const executor = new EpisodeWorkflowExecutor({
      chatModel: provider,
      repos: harness.repos,
      uow: harness.uow,
      checkpointer: new MemorySaver() as unknown as PostgresSaver,
      logger: createLogger({ service: "worker-unit", level: "silent" }),
    });

    const run = harness.runs.get(harness.runId);
    if (!run) throw new Error("Expected run");
    await executor.execute({
      run,
      action: "start",
      jobOutputFormat: "novel_prose",
      logger: createLogger({ service: "worker-unit", level: "silent" }),
    });

    const regenOut = await executor.execute({
      run,
      action: "resume",
      resumeData: {
        decision: "regenerate",
        userId: harness.userId,
        expectedVersion: 1,
        regenerateOutputFormat: "screenplay",
        regeneratePrompt: "Convert into a screenplay with crisp sluglines.",
      },
      logger: createLogger({ service: "worker-unit", level: "silent" }),
    });

    expect(regenOut.status).toBe("awaiting_review");
    expect(regenOut.result?.outputFormat).toBe("screenplay");
    expect(harness.episodes.get(harness.episodeId)?.format).toBe("screenplay");

    const v2 = await harness.repos.episodes.findVersionByNumber(harness.episodeId, 2);
    expect(v2?.structuredContent.outputFormat).toBe("screenplay");
    expect(v2?.structuredContent.formatPayload?.outputFormat).toBe("screenplay");
    expect(v2?.renderedContent).toContain("INT. NORTH SPIRE LANTERN GALLERY - NIGHT");
  });

  it("auto-revises when validateFormat detects disallowed SFX markers in novel_prose", async () => {
    const harness = createInMemoryEpisodeHarness({ initialFormat: "novel_prose" });
    const { provider } = createScriptedChatProvider({ leakSfxOnceForFormat: "novel_prose" });
    const executor = new EpisodeWorkflowExecutor({
      chatModel: provider,
      repos: harness.repos,
      uow: harness.uow,
      checkpointer: new MemorySaver() as unknown as PostgresSaver,
      logger: createLogger({ service: "worker-unit", level: "silent" }),
    });

    const run = harness.runs.get(harness.runId);
    if (!run) throw new Error("Expected run");
    const out = await executor.execute({
      run,
      action: "start",
      jobOutputFormat: "novel_prose",
      logger: createLogger({ service: "worker-unit", level: "silent" }),
    });

    expect(out.status).toBe("awaiting_review");
    const v1 = await harness.repos.episodes.findVersionByNumber(harness.episodeId, 1);
    expect(v1?.renderedContent).not.toContain("[SFX:");
    expect(v1?.qualityEvaluation?.formatValidation?.passed).toBe(true);
  });

  it("preserves backward compatibility for legacy omitted/legacy formats and fails loudly on invalid formats", async () => {
    // 1. Legacy omitted outputFormat -> defaults cleanly to audio_drama
    const legacyHarness = createInMemoryEpisodeHarness({
      initialFormat: "audio_drama",
      runInput: {
        episodeId: "ep-legacy",
        durationMinutes: 2,
        narrationWordsPerMinute: 145,
        prompt: "Legacy episode without outputFormat field",
      },
    });
    const { provider } = createScriptedChatProvider();
    const executor = new EpisodeWorkflowExecutor({
      chatModel: provider,
      repos: legacyHarness.repos,
      uow: legacyHarness.uow,
      checkpointer: new MemorySaver() as unknown as PostgresSaver,
      logger: createLogger({ service: "worker-unit", level: "silent" }),
    });

    const legacyRun = legacyHarness.runs.get(legacyHarness.runId);
    if (!legacyRun) throw new Error("Expected legacy run");
    const legacyOut = await executor.execute({
      run: legacyRun,
      action: "start",
      logger: createLogger({ service: "worker-unit", level: "silent" }),
    });
    expect(legacyOut.status).toBe("awaiting_review");
    expect(legacyOut.result?.outputFormat).toBe("audio_drama");

    // 1b. Legacy aliases 'prose' and 'narration_script' continue to work cleanly
    for (const legacyFmt of ["prose", "narration_script"] as const) {
      const aliasHarness = createInMemoryEpisodeHarness({ initialFormat: legacyFmt });
      const aliasExec = new EpisodeWorkflowExecutor({
        chatModel: provider,
        repos: aliasHarness.repos,
        uow: aliasHarness.uow,
        checkpointer: new MemorySaver() as unknown as PostgresSaver,
        logger: createLogger({ service: "worker-unit", level: "silent" }),
      });
      const aliasRun = aliasHarness.runs.get(aliasHarness.runId);
      if (!aliasRun) throw new Error("Expected alias run");
      const aliasOut = await aliasExec.execute({
        run: aliasRun,
        action: "start",
        jobOutputFormat: legacyFmt,
        logger: createLogger({ service: "worker-unit", level: "silent" }),
      });
      expect(aliasOut.status).toBe("awaiting_review");
      expect(aliasOut.result?.outputFormat).toBe(legacyFmt);
    }

    // 2. Invalid outputFormat -> throws ValidationError (NO silent fallback)
    const invalidHarness = createInMemoryEpisodeHarness({
      initialFormat: "audio_drama",
      runInput: {
        episodeId: "ep-bad",
        outputFormat: "comic_panel_unsupported",
        prompt: "Test invalid format",
      },
    });
    const invalidExecutor = new EpisodeWorkflowExecutor({
      chatModel: provider,
      repos: invalidHarness.repos,
      uow: invalidHarness.uow,
      checkpointer: new MemorySaver() as unknown as PostgresSaver,
      logger: createLogger({ service: "worker-unit", level: "silent" }),
    });
    const invalidRun = invalidHarness.runs.get(invalidHarness.runId);
    if (!invalidRun) throw new Error("Expected invalid run");
    await expect(
      invalidExecutor.execute({
        run: invalidRun,
        action: "start",
        logger: createLogger({ service: "worker-unit", level: "silent" }),
      }),
    ).rejects.toThrow(ValidationError);

    // 3. Conflicting run.input format vs jobOutputFormat -> throws ValidationError
    await expect(
      invalidExecutor.execute({
        run: {
          ...legacyRun,
          input: { outputFormat: "novel_prose", prompt: "Conflict" },
        },
        action: "start",
        jobOutputFormat: "screenplay",
        logger: createLogger({ service: "worker-unit", level: "silent" }),
      }),
    ).rejects.toThrow(ValidationError);
  });
});

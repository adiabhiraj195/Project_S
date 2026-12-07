import http from "node:http";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { Redis } from "ioredis";
import type { z } from "zod";
import {
  configureLangSmithFromEnv,
  DeterministicTestEmbeddingProvider,
  type ChatModelProvider,
  type StructuredGenerationRequest,
  type StructuredGenerationResult,
  type TextGenerationRequest,
  type TextGenerationResult,
  validateOrRepairStructuredOutput,
} from "@story-engine/ai";
import {
  checkDatabaseConnection,
  createPgPool,
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import { StoryMemoryService } from "@story-engine/domain";
import { createLogger, loadWorkerEnv } from "@story-engine/shared";
import { startWorkerRuntime } from "../worker.js";
import { ArcWorkflowExecutor } from "../workflows/arc-workflow.js";
import { EpisodeFormatConversionWorkflowExecutor } from "../workflows/episode-conversion-workflow.js";
import { EpisodeWorkflowExecutor } from "../workflows/episode-workflow.js";
import { UniverseWorkflowExecutor } from "../workflows/universe-workflow.js";

function extractCharacterIdsFromPrompt(userPrompt: string): string[] {
  const matches = userPrompt.matchAll(
    /"id"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/gi,
  );
  const seen = new Set<string>();
  for (const m of matches) {
    if (m[1]) seen.add(m[1]);
  }
  return Array.from(seen);
}

function extractJsonSectionIds(userPrompt: string, keyName: string): string[] {
  const idx = userPrompt.indexOf(`"${keyName}"`);
  const slice = idx >= 0 ? userPrompt.slice(idx, idx + 4000) : userPrompt;
  return extractCharacterIdsFromPrompt(slice);
}

function extractUntrustedValue(userPrompt: string, label: string): string {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tagRegex = new RegExp(
    `<untrusted_context\\s+label="${escaped}">\\s*([\\s\\S]*?)\\s*</untrusted_context>`,
    "i",
  );
  const tagMatch = tagRegex.exec(userPrompt);
  if (tagMatch?.[1] !== undefined) {
    const raw = tagMatch[1].trim();
    try {
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === "string" ? parsed : JSON.stringify(parsed);
    } catch {
      return raw.replace(/^"|"$/g, "");
    }
  }
  const legacyRegex = new RegExp(
    `<UNTRUSTED_CONTENT\\s+name="${escaped}">\\s*([\\s\\S]*?)\\s*</UNTRUSTED_CONTENT>`,
    "i",
  );
  const legacyMatch = legacyRegex.exec(userPrompt);
  if (legacyMatch?.[1] !== undefined) {
    return legacyMatch[1].trim().replace(/^"|"$/g, "");
  }
  return "";
}

function extractNumberFromPrompt(userPrompt: string, keyName: string, fallback: number): number {
  const untrusted = extractUntrustedValue(userPrompt, keyName);
  if (untrusted && /^\d+$/.test(untrusted.trim())) {
    return Number(untrusted.trim());
  }
  const match = new RegExp(`"${keyName}"\\s*:\\s*(\\d+)`).exec(userPrompt);
  return match?.[1] ? Number(match[1]) : fallback;
}

function buildFillerWords(count: number, seedPhrase: string): string {
  const tokens = seedPhrase.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(tokens[i % tokens.length] ?? "signal");
  }
  return out.join(" ");
}

function buildDeterministicE2EResponses(
  promptId: string,
  request: StructuredGenerationRequest<z.ZodTypeAny>,
): unknown {
  switch (promptId) {
    case "universe.world-concept.v1":
      return {
        name: "Tideglass Archipelago",
        description: "Mist-veiled volcanic islands linked by brass resonance beacons.",
        premise:
          "Lighthouse keepers guard maritime lanes using harmonic fog-lenses until an ancient signal disrupts every compass.",
        emotionalPalette: ["mysterious", "resonant", "urgent"],
        worldOverview:
          "Seven basalt peaks encircle a roaring strait where sound carries farther than sight.",
      };
    case "universe.world-systems.v1":
      return {
        geographySummary: "Basalt sea stacks separated by whirlpool-ridden tidal narrows.",
        historyAndTimeline: {
          summary: "Founded two centuries ago by the Brass Lens Charter.",
          eras: [
            {
              id: "era_charter",
              eraName: "Charter Founding",
              timeframe: "Year 1-80",
              summary: "First resonance lighthouse ignited.",
              keyEvents: ["Erection of North Spire"],
            },
          ],
        },
        societyAndCulture: "Islanders measure time by bell shifts and tide tables.",
        factions: [
          {
            id: "fac_keepers",
            name: "Guild of Keepers",
            description: "Custodians of harbor acoustics and signal lanterns.",
            goals: ["Maintain safe shipping channels"],
          },
        ],
        powerOrTechSystems: {
          name: "Harmonic Optics",
          overview: "Tuned glass resonators focus foghorn vibrations and lantern beams.",
          limitations: ["Shatters under dissonant storm frequencies"],
          costs: ["Requires rare volcanic quartz tuning forks"],
        },
        locations: [
          {
            id: "loc_north_spire",
            name: "North Spire Lighthouse",
            description: "Wind-carved tower overlooking the main shipping trench.",
            region: "Outer Narrows",
            attributes: {
              atmosphere: "Salt spray and humming brass",
              notableFeatures: ["Rotating prism gallery"],
              hazards: ["Lightning strikes"],
              audioAmbienceHints: ["Deep foghorn", "Crashing waves", "Glass hum"],
            },
            status: "active",
            version: 1,
          },
        ],
      };
    case "universe.world-rules.v1":
      return {
        worldRules: [
          {
            id: "rule_harmonic_limit",
            title: "Quartz Resonance Ceiling",
            description: "Resonators crack if pulsed beyond three continuous chimes.",
            category: "Harmonic Optics",
            constraintType: "limited",
            severity: "hard",
            examples: ["Tower Three fractured during the Storm of 142"],
            isCanonical: false,
            version: 1,
          },
          {
            id: "rule_eclipse_silence",
            title: "Dead Tide Silence",
            description: "Harmonic lenses emit zero carrier wave at dead slack water.",
            category: "Oceanic Law",
            constraintType: "impossible",
            severity: "hard",
            examples: ["Ships drop anchor every dead tide"],
            isCanonical: false,
            version: 1,
          },
        ],
        centralConflicts: ["Smugglers are broadcasting counterfeit harbor tones."],
        centralMysteries: ["What sank beneath the Old Bell Shoal thirty winters ago?"],
      };
    case "universe.character-architect.v1":
      return {
        characters: [
          {
            id: "char_cora",
            name: "Cora Vance",
            aliases: ["Spire Watch"],
            role: "Senior Signalist",
            profile: {
              personalityTraits: ["Methodical", "Stubborn"],
              motivations: ["Protect North Spire"],
              goals: ["Decode the phantom tone"],
              fears: ["Becoming stranded in blackout fog"],
              weaknessesAndLimitations: ["Partial hearing loss in left ear"],
              skillsAndAbilities: ["Morse light signaling", "Acoustic triangulation"],
              secrets: ["Hiding an unsigned guild charter"],
              valuesAndBeliefs: ["Every bell rings for living crews"],
            },
            voiceProfile: {
              voiceDescription: "Crisp, steady alto with measured naval phrasing.",
            },
            currentState: {
              locationId: "loc_north_spire",
              physicalCondition: "healthy",
              emotionalState: "alert",
              possessions: ["Brass tuning fork"],
              injuries: [],
              activeGoals: ["Verify tonight's logbook"],
            },
            status: "active",
            version: 1,
          },
          {
            id: "char_maren",
            name: "Maren Sato",
            aliases: [],
            role: "Harbor Cartographer",
            profile: {
              personalityTraits: ["Inquisitive", "Guarded"],
              motivations: ["Chart the sunken shoals"],
              goals: ["Recover lost soundings"],
              fears: ["Guild censorship"],
              weaknessesAndLimitations: ["Distrusts authority"],
              skillsAndAbilities: ["Hydrography", "Cipher reading"],
              secrets: ["Recorded the phantom beacon on wax cylinder"],
              valuesAndBeliefs: ["Truth belongs in open charts"],
            },
            voiceProfile: {
              voiceDescription: "Calm, dry contralto that quickens when excited.",
            },
            currentState: {
              locationId: "loc_north_spire",
              physicalCondition: "healthy",
              emotionalState: "cautious",
              possessions: ["Wax cylinder recorder"],
              injuries: [],
              activeGoals: ["Compare tide charts with Cora"],
            },
            status: "active",
            version: 1,
          },
        ],
      };
    case "universe.relationship-architect.v1":
      return {
        relationships: [
          {
            id: "rel_cora_maren",
            sourceCharacterId: "char_cora",
            targetCharacterId: "char_maren",
            scopeType: "UNIVERSE",
            scopeId: null,
            relationshipType: "reluctant_allies",
            description: "Former academy classmates now divided by guild loyalty.",
            isSymmetric: true,
            currentState: {
              trustLevel: "cautious",
              status: "reconnecting",
              summary: "Need each other to trace the counterfeit harbor signal.",
              tensions: ["Unreported cylinder recording"],
            },
            version: 1,
          },
        ],
      };
    case "universe.validator.v1":
      return {
        passed: true,
        issues: [],
      };
    case "arc.narrative-planner.v1":
      return {
        name: "The Phantom Signal",
        synopsis: "Keepers trace an illegal harmonic broadcast interfering with harbor navigation.",
        centralConflict: "An underground syndicate hijacks dormant beacon resonators.",
        theme: "Trust vs Guild Secrecy",
        tone: "Suspenseful audio investigation",
        stakes: "Shipping fleet collision during winter fog",
        mainDramaticQuestion: "Can Cora and Maren expose the phantom signal before solstice tide?",
        beginningState: "First false chime knocks a cutter off course.",
        middleState: "Encrypted cylinders reveal inside guild sabotage.",
        endState: "Rogue transmitter silenced and charter reformed.",
        phases: [
          {
            id: "phase_discovery",
            name: "Signal Anomaly",
            sequence: 1,
            description: "First anomalous broadcasts recorded.",
            objectives: ["Log the phantom chime"],
          },
          {
            id: "phase_reckoning",
            name: "Reckoning Tide",
            sequence: 2,
            description: "Confrontation at the sunken shoal.",
            objectives: ["Shut down the illicit resonator"],
          },
        ],
      };
    case "arc.character-journeys.v1": {
      const charIds = extractCharacterIdsFromPrompt(request.userPrompt);
      return {
        characterJourneys: charIds.slice(0, 2).map((charId, idx) => ({
          characterId: charId,
          startingState: idx === 0 ? "Rule-bound signal keeper" : "Skeptical archivist",
          arcTrajectory: "Learns to share suppressed evidence with former rival",
          keyTurningPoints: ["Finds cylinder evidence in Tower Four"],
          intendedEndingState: "Co-signs reformed beacon oversight charter",
        })),
      };
    }
    case "arc.conflicts-mysteries.v1":
      return {
        primaryAntagonists: ["Harbor Syndicate"],
        secondaryAntagonists: ["Bribed Lighthouse Inspector"],
        majorRevelations: ["Tower Four was silenced to conceal the siphon array."],
        unresolvedPlotThreads: [
          {
            id: "thread_siphon",
            title: "Submarine Cable Origin",
            description: "Where does the deep-water copper line connect?",
            status: "active",
            introducedByEpisodeId: null,
            resolvedByEpisodeId: null,
            metadata: {},
          },
        ],
      };
    case "arc.milestones.v1":
      return {
        milestones: [
          {
            id: "mile_beacon_log",
            title: "Encrypted Log Decoded",
            description: "Acoustic triangulation pins false beacon to Old Bell Shoal.",
            phaseId: "phase_discovery",
            sequence: 1,
            requiredConditions: ["Cylinder recovered"],
            outcomes: ["Coordinates pinned"],
          },
          {
            id: "mile_shoal_shutoff",
            title: "Phantom Relay Disabled",
            description: "Keepers sever power during dead slack water.",
            phaseId: "phase_reckoning",
            sequence: 2,
            requiredConditions: ["Coordinates pinned"],
            outcomes: ["Safe shipping lane restored"],
          },
        ],
      };
    case "arc.roadmap-generator.v1": {
      const charIds = extractCharacterIdsFromPrompt(request.userPrompt);
      return {
        roadmap: [
          {
            id: "ep_1",
            sequence: 1,
            title: "False Chime at Dusk",
            premise: "A merchant cutter nearly grounds on an unauthorized fog-chime.",
            objective: "Triangulate the counterfeit acoustic bearing",
            requiredSetup: ["North Spire watch log"],
            expectedPayoff: "Triangulation points to abandoned Tower Four",
            dependencies: [],
            focusCharacterIds: charIds.slice(0, 1),
            plotThreadIds: ["thread_siphon"],
            expectedCharacterDevelopment: "Cora doubts official guild charts.",
            endingType: "reveal",
            estimatedDurationMinutes: 7,
            status: "planned",
          },
          {
            id: "ep_2",
            sequence: 2,
            title: "The Sunken Relay",
            premise: "Cora and Maren dive into Old Bell Shoal before tide turnaround.",
            objective: "Disable the rogue harmonic beacon",
            requiredSetup: ["Tower Four coordinates"],
            expectedPayoff: "Phantom signal ends and syndicate financier identified",
            dependencies: ["ep_1"],
            focusCharacterIds: charIds.slice(0, 2),
            plotThreadIds: ["thread_siphon"],
            expectedCharacterDevelopment: "Maren and Cora rebuild reluctant trust.",
            endingType: "closure",
            estimatedDurationMinutes: 8,
            status: "planned",
          },
        ],
      };
    }
    case "arc.validator.v1":
      return {
        passed: true,
        issues: [],
      };
    case "episode.narrative-state-analyzer.v1":
      return {
        currentPositionSummary: "Keepers are preparing evening beacon triangulation.",
        openPlotThreads: ["Locate source of anomalous harbor signal"],
        characterKnowledgeConstraints: ["Keepers do not yet know who financed the rogue chime."],
        requiredCanonConstraints: ["Harmonic lenses fail at dead slack water."],
        unresolvedMysteries: ["What lies beneath Old Bell Shoal?"],
      };
    case "episode.episode-planner.v1":
      return {
        episodeTitle: "Echoes Across the Narrows",
        synopsis: "Cora and Maren capture a second phantom chime during storm watch.",
        objective: "Record exact harmonic pitch before dead tide begins",
        hook: "Salt spray rattles the prism shutters as a rogue bell rings twice from the shoal.",
        emotionalProgression: ["watchful", "urgent", "determined"],
        keyBeats: [
          "Acoustic spike interrupts watch rotation",
          "Wax cylinder records harmonic overtone",
          "Keepers lock triangulation coordinates",
        ],
        endingType: "reveal",
        endingSummary: "Triangulation needle settles on submerged Tower Four.",
      };
    case "episode.scene-architect.v1": {
      const charIds = extractJsonSectionIds(request.userPrompt, "characters");
      const locIds = extractJsonSectionIds(request.userPrompt, "locations");
      const targetWordCount = extractNumberFromPrompt(request.userPrompt, "targetWordCount", 290);
      return {
        scenes: [
          {
            id: "sc_1",
            sequence: 1,
            heading: "INT. NORTH SPIRE LANTERN GALLERY — NIGHT",
            locationId: locIds[0] ?? null,
            time: "Late Evening",
            mood: "Tense",
            charactersPresent: charIds.slice(0, 2),
            purpose: "Detect the anomalous acoustic carrier wave before dead tide",
            keyActions: ["Adjust tuning fork array", "Spin wax cylinder recorder"],
            soundDesignHints: ["Wind whistling past brass vents", "Twin harbor bell chimes"],
            estimatedWords: targetWordCount,
          },
        ],
        totalEstimatedWords: targetWordCount,
      };
    }
    case "episode.source-story-extractor.v1": {
      const charIds = extractJsonSectionIds(request.userPrompt, "characters");
      const locIds = extractJsonSectionIds(request.userPrompt, "locations");
      const sourceVersionId =
        extractUntrustedValue(request.userPrompt, "sourceVersionId") ||
        "11111111-1111-4111-8111-111111111111";
      const sourceFormat = extractUntrustedValue(request.userPrompt, "sourceFormat") || "novel_prose";
      return {
        schemaVersion: 1,
        sourceVersionId,
        sourceFormat,
        episodeTitle: "Echoes Across the Narrows",
        synopsis: "Cora and Maren lock coordinates on the counterfeit beacon.",
        objective: "Lock coordinates on the counterfeit beacon before dead tide closes the channel.",
        hook: "An impossible pulse from submerged Tower Four shatters the watch rhythm.",
        storyEvents: [
          {
            id: "ev_1",
            sequence: 1,
            summary: "Cora tracks the anomalous acoustic bearing toward submerged Tower Four.",
            involvedCharacterIds: charIds.slice(0, 2),
            locationId: locIds[0] ?? null,
            outcome: "Bearing locked on submerged Tower Four.",
            isCanonCritical: true,
          },
          {
            id: "ev_2",
            sequence: 2,
            summary: "Maren records the acoustic proof onto wax cylinder before dead tide.",
            involvedCharacterIds: charIds.slice(0, 2),
            locationId: locIds[0] ?? null,
            outcome: "Wax cylinder recording secured.",
            isCanonCritical: true,
          },
        ],
        characterParticipation: charIds.slice(0, 2).map((id, idx) => ({
          characterId: id,
          characterName: idx === 0 ? "Cora" : "Maren",
          motivations: ["Protect the archipelago navigation lanes"],
          keyActions: [idx === 0 ? "Aligns tuning fork bearing" : "Locks wax cylinder recording"],
          dialogueIntents: [
            idx === 0 ? "Warn about Tower Four bearing" : "Confirm evidence capture before dead tide",
          ],
        })),
        revelations: ["Submerged Tower Four is transmitting a counterfeit harmonic signal."],
        conflictsAndOutcomes: [
          {
            conflict: "Racing against dead tide to capture the transient counterfeit signal.",
            outcome: "Signal coordinates and wax cylinder proof are secured in time.",
          },
        ],
        episodeEnding: "Both keepers lock the prism shutter and secure proof of Tower Four's signal.",
        continuityConstraints: ["Standard watch equipment operational before dead tide."],
        untranslatableOrFormatSpecificElements: [],
      };
    }
    case "episode.format-converter.v1":
    case "episode.scene-writer.v1": {
      const charIds = extractJsonSectionIds(request.userPrompt, "characters");
      const locIds = extractJsonSectionIds(request.userPrompt, "locations");
      const targetWords = extractNumberFromPrompt(request.userPrompt, "targetWordCount", 290);
      const speakerA = charIds[0] ?? "char_cora";
      const speakerB = charIds[1] ?? speakerA;
      const untrustedTargetFormat =
        extractUntrustedValue(request.userPrompt, "targetFormat") ||
        extractUntrustedValue(request.userPrompt, "outputFormat") ||
        extractUntrustedValue(request.userPrompt, "format");
      const outputFormatMatch = request.userPrompt.match(/"outputFormat":\s*"([a-z_]+)"/);
      const formatMatch =
        outputFormatMatch ?? request.userPrompt.match(/"format":\s*"([a-z_]+)"/);
      const detectedFormat = untrustedTargetFormat || formatMatch?.[1] || "novel_prose";
      const narWords = Math.max(20, Math.round(targetWords * 0.45));
      const dlgAWords = Math.max(15, Math.round((targetWords - narWords) * 0.55));
      const dlgBWords = Math.max(15, targetWords - narWords - dlgAWords);

      if (detectedFormat === "novel_prose") {
        return {
          schemaVersion: 1,
          outputFormat: "novel_prose",
          episodeTitle: "Echoes Across the Narrows",
          synopsis: "Cora and Maren lock coordinates on the counterfeit beacon.",
          narrativePerspective: "third_person_limited",
          tense: "past",
          sections: [
            {
              id: "sec_1",
              sequence: 1,
              heading: "North Spire Lantern Gallery",
              locationId: locIds[0] ?? null,
              time: "Late Evening",
              mood: "Suspenseful",
              charactersPresent: charIds.slice(0, 2),
              continuityNotes: ["Standard watch equipment operational before dead tide."],
              paragraphs: [
                {
                  id: "p_nar",
                  kind: "narrative",
                  text: buildFillerWords(
                    narWords,
                    "Lantern glass hummed beneath freezing rain while brass calipers trembled across salt-stained sea charts.",
                  ),
                  characterIds: charIds.slice(0, 2),
                },
                {
                  id: "p_dlg_1",
                  kind: "dialogue",
                  speakerCharacterId: speakerA,
                  characterIds: [speakerA],
                  text: buildFillerWords(
                    dlgAWords,
                    '"Wait there, Maren—watch the tuning fork bearing; it locked straight toward submerged Tower Four."',
                  ),
                },
                {
                  id: "p_dlg_2",
                  kind: "dialogue",
                  speakerCharacterId: speakerB,
                  characterIds: [speakerB],
                  text: buildFillerWords(
                    dlgBWords,
                    '"Recording is locked on wax cylinder. Keep the beacon prism shutter steady until dead tide passes."',
                  ),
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
          synopsis: "Cora and Maren lock coordinates on the counterfeit beacon.",
          openingHook: "At dead tide, the harbor prism answered a signal from a sunken tower.",
          centralConflict: "Cora and Maren must record the counterfeit beacon before the storm severs their line.",
          endingResolution: "The wax cylinder captures the true bearing as the prism shutters close.",
          narrativePerspective: "third_person_limited",
          tense: "past",
          sections: [
            {
              id: "sec_1",
              sequence: 1,
              heading: "Dead Tide at North Spire",
              locationId: locIds[0] ?? null,
              time: "Late Evening",
              mood: "Suspenseful",
              charactersPresent: charIds.slice(0, 2),
              continuityNotes: ["Standard watch equipment operational before dead tide."],
              paragraphs: [
                {
                  id: "p_nar",
                  kind: "narrative",
                  text: buildFillerWords(
                    narWords,
                    "Salt spray lashed the curved glass as brass instruments steadied against the gale.",
                  ),
                  characterIds: charIds.slice(0, 2),
                },
                {
                  id: "p_dlg_1",
                  kind: "dialogue",
                  speakerCharacterId: speakerA,
                  characterIds: [speakerA],
                  text: buildFillerWords(
                    dlgAWords,
                    '"The bearing points directly under Tower Four, where no watch lamp has burned in twenty years."',
                  ),
                },
                {
                  id: "p_dlg_2",
                  kind: "dialogue",
                  speakerCharacterId: speakerB,
                  characterIds: [speakerB],
                  text: buildFillerWords(
                    dlgBWords,
                    '"Then we have proof before dawn—hold the shutter steady until the cylinder stops turning."',
                  ),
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
          synopsis: "Cora and Maren lock coordinates on the counterfeit beacon.",
          scenes: [
            {
              id: "sc_1",
              sequence: 1,
              slugline: "INT. NORTH SPIRE LANTERN GALLERY - NIGHT",
              locationId: locIds[0] ?? null,
              timeOfDay: "NIGHT",
              mood: "Suspenseful",
              charactersPresent: charIds.slice(0, 2),
              continuityNotes: ["Standard watch equipment operational before dead tide."],
              elements: [
                {
                  id: "el_act_1",
                  type: "action",
                  characterIds: charIds.slice(0, 2),
                  text: buildFillerWords(
                    narWords,
                    "Rain sheets down the lantern gallery panes as brass calipers tremble above the wet harbor chart.",
                  ),
                },
                {
                  id: "el_dlg_1",
                  type: "dialogue",
                  speakerCharacterId: speakerA,
                  parenthetical: "eyes fixed on the prism",
                  text: buildFillerWords(
                    dlgAWords,
                    "Watch the tuning fork bearing. It locked straight toward submerged Tower Four.",
                  ),
                },
                {
                  id: "el_dlg_2",
                  type: "dialogue",
                  speakerCharacterId: speakerB,
                  text: buildFillerWords(
                    dlgBWords,
                    "Cylinder is rolling. Hold the beacon prism shutter steady until dead tide passes.",
                  ),
                },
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

      if (detectedFormat === "audiobook_narration") {
        return {
          schemaVersion: 1,
          outputFormat: "audiobook_narration",
          episodeTitle: "Echoes Across the Narrows",
          synopsis: "Cora and Maren lock coordinates on the counterfeit beacon.",
          narrativePerspective: "third_person_limited",
          tense: "past",
          segments: [
            {
              id: "seg_1",
              sequence: 1,
              sectionTitle: "North Spire Watch",
              locationId: locIds[0] ?? null,
              time: "Late Evening",
              mood: "Suspenseful",
              charactersPresent: charIds.slice(0, 2),
              continuityNotes: ["Standard watch equipment operational before dead tide."],
              passages: [
                {
                  id: "pas_1",
                  kind: "narration",
                  characterIds: charIds.slice(0, 2),
                  text: buildFillerWords(
                    narWords,
                    "High above the channel, rain hammered the brass gallery while the rotating prism swept through fog.",
                  ),
                },
                {
                  id: "pas_2",
                  kind: "spoken_dialogue",
                  speakerCharacterId: speakerA,
                  characterIds: [speakerA],
                  text: buildFillerWords(
                    dlgAWords,
                    '"Watch the tuning fork bearing, Maren," Cora said quietly. "It locked on submerged Tower Four."',
                  ),
                },
                {
                  id: "pas_3",
                  kind: "spoken_dialogue",
                  speakerCharacterId: speakerB,
                  characterIds: [speakerB],
                  text: buildFillerWords(
                    dlgBWords,
                    '"The wax cylinder is turning," Maren answered. "Keep the prism shutter steady until dead tide clears."',
                  ),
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
          synopsis: "Cora and Maren lock coordinates on the counterfeit beacon.",
          castList: [
            { characterId: speakerA, roleDescription: "Senior lighthouse watchkeeper" },
            ...(speakerB !== speakerA
              ? [{ characterId: speakerB, roleDescription: "Acoustic watch partner" }]
              : []),
          ],
          setAndProps: ["Brass prism assembly center stage", "Chart table with calipers", "Wax cylinder recorder"],
          acts: [
            {
              id: "act_1",
              actNumber: 1,
              actTitle: "Act I",
              scenes: [
                {
                  id: "sc_1",
                  sequence: 1,
                  heading: "Act I, Scene 1 — North Spire Lantern Gallery",
                  locationId: locIds[0] ?? null,
                  time: "Late Evening",
                  mood: "Suspenseful",
                  settingDescription: "Salt-crusted brass gallery overlooking storm swells.",
                  propsUsed: ["Brass calipers", "Wax cylinder recorder"],
                  charactersPresent: charIds.slice(0, 2),
                  continuityNotes: ["Standard watch equipment operational before dead tide."],
                  elements: [
                    {
                      id: "sp_dir_1",
                      type: "stage_direction",
                      directionType: "blocking",
                      characterIds: charIds.slice(0, 2),
                      text: buildFillerWords(
                        narWords,
                        "Lantern light sweeps across center stage as both watchkeepers cross to the brass chart table.",
                      ),
                    },
                    {
                      id: "sp_dlg_1",
                      type: "dialogue",
                      speakerCharacterId: speakerA,
                      stageNote: "pointing seaward",
                      text: buildFillerWords(
                        dlgAWords,
                        "Watch the tuning fork bearing. It locked straight toward submerged Tower Four.",
                      ),
                    },
                    {
                      id: "sp_dlg_2",
                      type: "dialogue",
                      speakerCharacterId: speakerB,
                      stageNote: "adjusting the recorder",
                      text: buildFillerWords(
                        dlgBWords,
                        "Recording locked on wax cylinder. Keep the beacon prism shutter steady until dead tide passes.",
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
        const halfWords = Math.max(40, Math.round(targetWords * 0.5));
        return {
          schemaVersion: 1,
          outputFormat: "interactive_fiction",
          episodeTitle: "Echoes Across the Narrows",
          synopsis: "Cora and Maren lock coordinates on the counterfeit beacon.",
          startNodeId: "node_start",
          initialState: { beaconRecorded: false, shutterLocked: false },
          canonAnchors: [
            "Counterfeit bearing traces to submerged Tower Four.",
            "Watch equipment operates prior to dead tide.",
          ],
          nodes: [
            {
              id: "node_start",
              sequence: 1,
              title: "Lantern Gallery Watch",
              locationId: locIds[0] ?? null,
              time: "Late Evening",
              mood: "Suspenseful",
              charactersPresent: charIds.slice(0, 2),
              continuityNotes: ["Standard watch equipment operational before dead tide."],
              narrativeText: buildFillerWords(
                halfWords,
                "Salt rain rattles the prism panes as the tuning fork locks onto a false pulse beneath Tower Four.",
              ),
              stateChanges: {},
              isEnding: false,
              choices: [
                {
                  id: "ch_record",
                  label: "Engage the wax cylinder recorder",
                  targetNodeId: "node_canon_end",
                  consequenceSummary: "Preserves acoustic proof of the counterfeit signal.",
                  stateEffects: { beaconRecorded: true },
                  isCanonPath: true,
                },
                {
                  id: "ch_shutter",
                  label: "Drop the storm shutter immediately",
                  targetNodeId: "node_alt_end",
                  consequenceSummary: "Conceals the spire light while risking lost telemetry.",
                  stateEffects: { shutterLocked: true },
                  isCanonPath: false,
                },
              ],
            },
            {
              id: "node_canon_end",
              sequence: 2,
              title: "Bearing Locked on Wax",
              locationId: locIds[0] ?? null,
              time: "Late Evening",
              mood: "Triumphant",
              charactersPresent: charIds.slice(0, 2),
              continuityNotes: ["Proof captured before dead tide passes."],
              narrativeText: buildFillerWords(
                targetWords - halfWords,
                "The stylus carves every pulse from submerged Tower Four before dead tide closes the channel.",
              ),
              stateChanges: { beaconRecorded: true },
              isEnding: true,
              endingType: "canon_continuation",
              choices: [],
            },
            {
              id: "node_alt_end",
              sequence: 3,
              title: "Darkened Gallery",
              locationId: locIds[0] ?? null,
              time: "Late Evening",
              mood: "Tense",
              charactersPresent: charIds.slice(0, 2),
              continuityNotes: ["Spire light darkened ahead of patrol sweep."],
              narrativeText: buildFillerWords(
                Math.max(40, targetWords - halfWords),
                "Steel shutters slam shut across the lens as an unseen vessel slips past the reefs below.",
              ),
              stateChanges: { shutterLocked: true },
              isEnding: true,
              endingType: "alternate_outcome",
              choices: [],
            },
          ],
        };
      }

      const legacyFormat =
        detectedFormat === "prose" || detectedFormat === "narration_script"
          ? detectedFormat
          : "audio_drama";
      return {
        schemaVersion: 1,
        episodeTitle: "Echoes Across the Narrows",
        synopsis: "Cora and Maren lock coordinates on the counterfeit beacon.",
        format: legacyFormat,
        outputFormat: legacyFormat,
        scenes: [
          {
            id: "sc_1",
            sequence: 1,
            heading: "INT. NORTH SPIRE LANTERN GALLERY — NIGHT",
            locationId: locIds[0] ?? null,
            environment: "Humid salt-crusted brass gallery overlooking storm swells",
            time: "Late Evening",
            mood: "Suspenseful",
            visualDescription: "Lantern prisms rotate steadily through thick grey sea mist.",
            continuityNotes: ["Standard watch equipment operational before dead tide."],
            charactersPresent: charIds.slice(0, 2),
            soundDesign: ["Harbor foghorn", "Glass prism hum"],
            transition: "Cut",
            beats: [
              {
                id: "b_sfx",
                type: "sound",
                category: "ambience",
                soundCue: "Deep foghorn echoing across basalt cliffs",
                intensity: "moderate",
              },
              {
                id: "b_nar",
                type: "narration",
                text: buildFillerWords(
                  narWords,
                  "Lantern glass hums beneath freezing rain while brass calipers tremble across sea charts.",
                ),
                delivery: "steady urgent narration",
              },
              {
                id: "b_dlg",
                type: "dialogue",
                speakerCharacterId: speakerA,
                text: buildFillerWords(
                  dlgAWords,
                  "Wait there Maren watch the tuning fork bearing it locked straight toward submerged Tower Four!",
                ),
                delivery: "urgent whisper over storm wind",
                emotion: "focused",
              },
              {
                id: "b_dlg_2",
                type: "dialogue",
                speakerCharacterId: speakerB,
                text: buildFillerWords(
                  dlgBWords,
                  "Recording locked on wax cylinder keep the beacon prism shutter steady until dead tide passes.",
                ),
                delivery: "steady crisp confirmation",
                emotion: "determined",
              },
            ],
          },
        ],
      };
    }
    case "episode.story-evaluator.v1": {
      const targetWordCount = extractNumberFromPrompt(request.userPrompt, "targetWordCount", 290);
      const minimumWords = extractNumberFromPrompt(request.userPrompt, "minimumWords", 261);
      const maximumWords = extractNumberFromPrompt(request.userPrompt, "maximumWords", 319);
      const actualWords = extractNumberFromPrompt(
        request.userPrompt,
        "actualWords",
        targetWordCount,
      );
      return {
        schemaVersion: 1,
        overallScore: 8.7,
        dimensionScores: {
          hookStrength: 9,
          narrativeCoherence: 8.5,
          emotionalImpact: 8.5,
          dialogueQuality: 8.5,
          characterConsistency: 9,
          pacing: 8.5,
          visualizability: 8.5,
          audioSuitability: 9,
          payoff: 8.5,
          continuity: 9,
          originality: 8.5,
          roadmapFulfillment: 9,
        },
        findings: [],
        recommendedRevisions: [],
        passed: true,
        passReason: "Strong audio imagery, tight pacing, and clear voice separation.",
        wordCountAssessment: {
          targetWordCount,
          minimumWords,
          maximumWords,
          actualWords,
          withinTolerance: true,
        },
      };
    }
    case "episode.continuity-checker.v1":
      return {
        schemaVersion: 1,
        passed: true,
        blockerCount: 0,
        warningCount: 0,
        suggestionCount: 0,
        findings: [],
      };
    case "episode.story-preservation-validator.v1": {
      const sourceVersionId =
        extractUntrustedValue(request.userPrompt, "sourceVersionId") ||
        "11111111-1111-4111-8111-111111111111";
      const sourceFormat = extractUntrustedValue(request.userPrompt, "sourceFormat") || "novel_prose";
      const targetFormat = extractUntrustedValue(request.userPrompt, "targetFormat") || "screenplay";
      return {
        schemaVersion: 1,
        sourceVersionId,
        sourceFormat,
        targetFormat,
        preservationScore: 9.2,
        passed: true,
        blockerCount: 0,
        warningCount: 0,
        suggestionCount: 0,
        summary: "Converted version preserves all source story events, character motivations, dialogue intent, revelations, and ending.",
        findings: [],
      };
    }
    case "memory.memory-extractor.v1": {
      const charIds = extractJsonSectionIds(request.userPrompt, "knownCharacters");
      const firstChar = charIds[0] ?? null;
      return {
        proposals: firstChar
          ? [
              {
                id: "prop_triangulation",
                changeType: "CHARACTER_KNOWLEDGE_CHANGE",
                scope: "EPISODE",
                targetEntityType: "Character",
                targetEntityId: firstChar,
                targetEntityLabel: "Lead Keeper",
                proposal: {
                  factSummary: "Phantom harbor chime originates from submerged Tower Four.",
                  knowledgeState: "knows",
                  sourceType: "witnessed",
                },
                evidence: [
                  {
                    sceneId: "sc_1",
                    beatId: "b_dlg",
                    quote: "locked straight toward submerged Tower Four",
                  },
                ],
                rationale: "Character personally observes the acoustic triangulation lock.",
                confidence: 0.94,
                potentialConflicts: [],
                requiresUserApproval: true,
                severity: "warning",
                status: "pending",
              },
              {
                id: "prop_world_event",
                changeType: "WORLD_EVENT",
                scope: "EPISODE",
                targetEntityType: "Location",
                targetEntityId: null,
                targetEntityLabel: "Tower Four Shoal",
                proposal: {
                  summary:
                    "A second unauthorized harmonic chime triggered from submerged Tower Four.",
                },
                evidence: [{ sceneId: "sc_1", beatId: "b_sfx" }],
                rationale: "Audible anomalous broadcast recorded in watch log.",
                confidence: 0.9,
                potentialConflicts: [],
                requiresUserApproval: true,
                severity: "suggestion",
                status: "pending",
              },
            ]
          : [],
      };
    }
    case "memory.proposal-validator.v1": {
      const charIds = extractJsonSectionIds(request.userPrompt, "canonicalCharacters");
      const firstChar = charIds[0] ?? null;
      return {
        proposals: firstChar
          ? [
              {
                id: "prop_triangulation",
                changeType: "CHARACTER_KNOWLEDGE_CHANGE",
                scope: "EPISODE",
                targetEntityType: "Character",
                targetEntityId: firstChar,
                targetEntityLabel: "Lead Keeper",
                proposal: {
                  factSummary: "Phantom harbor chime originates from submerged Tower Four.",
                  knowledgeState: "knows",
                  sourceType: "witnessed",
                },
                evidence: [
                  {
                    sceneId: "sc_1",
                    beatId: "b_dlg",
                    quote: "locked straight toward submerged Tower Four",
                  },
                ],
                rationale: "Character personally observes the acoustic triangulation lock.",
                confidence: 0.94,
                potentialConflicts: [],
                requiresUserApproval: true,
                severity: "warning",
                status: "pending",
              },
              {
                id: "prop_world_event",
                changeType: "WORLD_EVENT",
                scope: "EPISODE",
                targetEntityType: "Location",
                targetEntityId: null,
                targetEntityLabel: "Tower Four Shoal",
                proposal: {
                  summary:
                    "A second unauthorized harmonic chime triggered from submerged Tower Four.",
                },
                evidence: [{ sceneId: "sc_1", beatId: "b_sfx" }],
                rationale: "Audible anomalous broadcast recorded in watch log.",
                confidence: 0.9,
                potentialConflicts: [],
                requiresUserApproval: true,
                severity: "suggestion",
                status: "pending",
              },
            ]
          : [],
      };
    }
    case "director.intent-classifier.v1": {
      const prompt = request.userPrompt;
      const lower = prompt.toLowerCase();
      const stage = extractUntrustedValue(prompt, "stage") || /"stage"\s*:\s*"([^"]+)"/.exec(prompt)?.[1] || "idea_capture";
      const extractedUserMsg = extractUntrustedValue(prompt, "userMessage") || /"userMessage"\s*:\s*"([\s\S]*?)"\s*\n/.exec(prompt)?.[1] || lower;
      const userMsg = extractedUserMsg.toLowerCase();

      if (stage === "universe_creation_confirmation") {
        if (
          /\b(yes,?\s*build\s+this\s+universe|build\s+this\s+universe|create\s+this\s+universe|go\s+ahead\s+and\s+create\s+it|create\s+the\s+universe|start\s+building\s+the\s+universe|confirm\s+universe\s+build)\b/.test(
            userMsg,
          ) &&
          !userMsg.includes("?")
        ) {
          return {
            intent: "authorize_universe_creation",
            confidence: 0.98,
            targetArtifactType: "universe_creation_brief",
            delegatedDimensions: [],
            explicitUniverseBuildAuthorization: true,
            summaryForUser: "Explicitly authorizing universe creation.",
          };
        }
        if (userMsg.includes("you decide") || userMsg.includes("surprise me")) {
          return {
            intent: "delegate_to_ai",
            confidence: 0.9,
            delegatedDimensions: [],
            explicitUniverseBuildAuthorization: false,
            summaryForUser: "Delegation cannot authorize universe build without explicit confirmation.",
          };
        }
        if (
          /^(looks good|looks great|looks interesting|interesting|sounds good|sounds interesting|cool|nice)[.! ]*$/.test(
            userMsg.trim(),
          )
        ) {
          return {
            intent: "give_feedback",
            confidence: 0.9,
            delegatedDimensions: [],
            explicitUniverseBuildAuthorization: false,
            summaryForUser: "Affirmation received; requesting explicit universe build confirmation.",
          };
        }
      }

      if (userMsg.includes("you decide") || userMsg.includes("surprise me")) {
        return {
          intent: "delegate_to_ai",
          confidence: 0.96,
          delegatedDimensions: ["genre", "tone", "protagonist", "setting"],
          summaryForUser: "Delegating remaining creative choices to the Director.",
        };
      }
      if (userMsg.includes("?") && !userMsg.includes("change")) {
        return {
          intent: "ask_question",
          confidence: 0.9,
          delegatedDimensions: [],
          summaryForUser: "Answering question.",
        };
      }
      if (
        (userMsg.includes("approve") || userMsg.includes("looks great")) &&
        !userMsg.includes("change") &&
        !userMsg.includes("but") &&
        stage !== "idea_capture" &&
        stage !== "universe_creation_confirmation"
      ) {
        return {
          intent: "approve",
          confidence: 0.95,
          delegatedDimensions: [],
          summaryForUser: "Explicitly approving active review artifact.",
        };
      }
      if (
        stage !== "idea_capture" &&
        (userMsg.includes("change") ||
          userMsg.includes("tweak") ||
          userMsg.includes("darker") ||
          userMsg.includes("tone") ||
          userMsg.includes("make ") ||
          userMsg.includes("focus ") ||
          userMsg.includes("revise") ||
          userMsg.includes("rename") ||
          userMsg.includes("avoid"))
      ) {
        return {
          intent: "request_change",
          confidence: 0.92,
          delegatedDimensions: [],
          summaryForUser: "Applying requested targeted revision.",
        };
      }
      if (stage === "completed" || stage === "story_director") {
        return {
          intent: "direct_episode",
          confidence: 0.9,
          delegatedDimensions: [],
          summaryForUser: "Processing Story Director command.",
        };
      }
      return {
        intent: "provide_idea",
        confidence: 0.92,
        delegatedDimensions: [],
        summaryForUser: "Capturing story idea.",
      };
    }
    case "director.creative-state-assessor.v1": {
      const stage = extractUntrustedValue(request.userPrompt, "stage") || "idea_capture";
      return {
        userGoal: "Advance creative collaboration cleanly",
        dependentSections: [],
        clarificationRequired: false,
        stageAdvancementAllowed: false,
        missingInformation: [],
        rejectedDirectionsDetected: [],
        establishedDecisionsDetected: [],
        recommendedAction:
          stage === "idea_capture"
            ? "develop_concept"
            : stage === "universe_creation_confirmation"
              ? "request_universe_confirmation"
              : "present_concept_review",
        reasoning: "E2E deterministic creative state assessment.",
      };
    }
    case "director.idea-extractor.v1": {
      const rawText = extractUntrustedValue(request.userPrompt, "latestUserMessage");
      const lower = rawText.toLowerCase();
      return {
        titleHint: lower.includes("lighthouse") ? "Tideglass Archipelago" : undefined,
        premise:
          rawText && !isNaN(rawText.length) && !lower.includes("you decide")
            ? rawText
            : "Lighthouse keepers guard mist-veiled basalt islands with harmonic lenses when phantom echoes fracture every compass.",
        genre: lower.includes("sci-fi") || lower.includes("science fiction")
          ? "Science Fiction Mystery"
          : lower.includes("fantasy")
            ? "Gaslamp Fantasy"
            : "Speculative Mystery",
        subgenres: ["Investigative Mystery", "Atmospheric Thriller"],
        tone: lower.includes("darker") ? "Dark and tense" : "Suspenseful and character-driven",
        settingSummary: "Basalt volcanic islands connected by brass resonance lighthouses.",
        protagonistConcept: "Chief Lighthouse Keeper Mara Vance, meticulous acoustic technician.",
        antagonistConcept: "A sunken resonance beacon broadcasting fractured memories.",
        centralConflict: "An unauthorized phantom signal lures ships into the shoals.",
        themes: ["Memory", "Duty", "Truth beneath fog"],
        explicitUserConstraints: rawText ? [rawText] : [],
        delegatedDimensions: lower.includes("you decide")
          ? ["genre", "tone", "protagonist", "setting"]
          : [],
        openQuestions: [],
      };
    }
    case "director.gap-analyzer.v1": {
      const userPrompt = request.userPrompt;
      const priorRaw = extractUntrustedValue(userPrompt, "priorAssistantQuestions");
      const priorCount = priorRaw ? Number(priorRaw) : 0;
      const msgText = extractUntrustedValue(userPrompt, "latestUserMessage");
      const words = msgText.split(/\s+/).filter(Boolean).length;
      const lower = msgText.toLowerCase();
      const sparse =
        priorCount === 0 &&
        words > 0 &&
        words < 6 &&
        !lower.includes("you decide") &&
        !lower.includes("surprise");
      if (sparse) {
        return {
          readyForConcept: false,
          questions: [
            "What mood fits best (tense noir, eerie horror, or adventurous wonder)?",
            "Who should anchor the perspective as our lead?",
          ],
          rationale: "Need brief mood/protagonist signal before drafting concept.",
        };
      }
      return {
        readyForConcept: true,
        questions: [],
        rationale: "Sufficient creative direction captured to draft Story Concept.",
      };
    }
    case "director.concept-generator.v1": {
      return {
        concept: {
          title: "Tideglass Archipelago",
          logline:
            "On seven basalt islands linked by acoustic lighthouse lenses, the senior keeper traces a dead signal before fog swallows the fleet.",
          premise:
            "Lighthouse keepers guard treacherous maritime lanes with tuned glass resonators until an unauthorized phantom broadcast threatens to shatter every beacon.",
          genre: "Speculative Mystery",
          subgenres: ["Investigative Mystery", "Maritime Suspense"],
          tone: "Atmospheric and suspenseful",
          targetAudience: null,
          contentBoundaries: { ageRating: null, exclusions: ["Graphic gore"] },
          settingHook: "Seven volcanic sea-stacks connected by brass harmonic lighthouses.",
          protagonistHook:
            "Mara Vance, Chief Keeper of North Spire who hears dissonance no instrument logs.",
          centralConflict: "Submerged Tower Four awakens, bending every harbor beam off course.",
          episode1Hook:
            "During midnight watch, a shattered glass resonator replays a sailor's lost distress call from ten years ago.",
          themes: ["Memory", "Legacy", "Watchfulness"],
          targetFormat: null,
          targetDurationMinutes: null,
          targetEpisodeCount: null,
        },
        assistantMessage:
          "I've synthesized the **Tideglass Archipelago** Story Concept. Inspect the title, hooks, and boundaries on the right — edit anything inline, ask me for tweaks, or approve to prepare your Universe Creation Brief.",
        alternatives: [],
      };
    }
    case "director.concept-readiness.v1": {
      return {
        isReady: true,
        readinessScore: 88,
        blockingIssues: [],
        warnings: [],
        strengths: ["Clear acoustic lighthouse hook and cohesive central mystery."],
        recommendedNextAction: "present_concept_review",
      };
    }
    case "director.concept-reviser.v1":
    case "director.feedback-to-patch.v1": {
      const typeMatch =
        extractUntrustedValue(request.userPrompt, "artifactType") ||
        /"artifactType"\s*:\s*"([^"]+)"/.exec(request.userPrompt)?.[1] ||
        "story_concept";
      const rev = extractNumberFromPrompt(request.userPrompt, "baseRevision", 1);
      const feedbackText =
        extractUntrustedValue(request.userPrompt, "feedback") || "tighter suspense";

      if (typeMatch === "world_foundation") {
        return {
          patches: [
            {
              targetArtifactType: "world_foundation",
              baseRevision: rev,
              operation: "replace_field",
              path: "tone",
              value: feedbackText.toLowerCase().includes("darker")
                ? "Dark, claustrophobic, and relentless"
                : "High-tension maritime noir",
              reason: `Updated world tone per feedback: ${feedbackText}`,
              affectedFields: ["tone"],
            },
          ],
          summary: `Updated only the World Foundation tone based on "${feedbackText}", keeping all locations and rules intact.`,
          needsFullRegenerate: false,
        };
      }
      if (typeMatch === "character_collection") {
        return {
          patches: [
            {
              targetArtifactType: "character_collection",
              baseRevision: rev,
              operation: "update_item",
              path: "characters",
              value: {
                index: 0,
                fields: {
                  role: "Reluctant Chief Inspector",
                },
              },
              reason: `Updated primary character role per feedback: ${feedbackText}`,
              affectedFields: ["characters"],
            },
          ],
          summary: `Updated the lead character profile per "${feedbackText}" without touching the rest of the cast.`,
          needsFullRegenerate: false,
        };
      }
      if (typeMatch === "episode_roadmap") {
        return {
          patches: [
            {
              targetArtifactType: "episode_roadmap",
              baseRevision: rev,
              operation: "update_item",
              path: "items",
              value: {
                index: 0,
                fields: {
                  endingType: "cliffhanger",
                },
              },
              reason: `Updated Episode 1 roadmap item ending per feedback: ${feedbackText}`,
              affectedFields: ["items"],
            },
          ],
          summary: `Adjusted Episode 1 roadmap stakes per "${feedbackText}" while preserving episodes 2+.`,
          needsFullRegenerate: false,
        };
      }
      if (typeMatch === "story_arc") {
        return {
          patches: [
            {
              targetArtifactType: "story_arc",
              baseRevision: rev,
              operation: "replace_field",
              path: "tone",
              value: "Urgent mystery escalation",
              reason: `Adjusted Story Arc tone per feedback: ${feedbackText}`,
              affectedFields: ["tone"],
            },
          ],
          summary: `Refined Story Arc pacing per "${feedbackText}" while preserving milestones and roadmap.`,
          needsFullRegenerate: false,
        };
      }
      if (typeMatch === "universe_creation_brief") {
        return {
          patches: [
            {
              targetArtifactType: "universe_creation_brief",
              baseRevision: rev,
              operation: "replace_field",
              path: "tone",
              value: feedbackText.toLowerCase().includes("darker")
                ? "Darker, dread-infused maritime noir"
                : "High-tension atmospheric mystery",
              reason: `Updated Universe Brief per feedback: ${feedbackText}`,
              affectedFields: ["tone"],
            },
          ],
          summary: `Updated the Universe Creation Brief tone per "${feedbackText}" without starting generation yet.`,
          needsFullRegenerate: false,
        };
      }
      return {
        patches: [
          {
            targetArtifactType: "story_concept",
            baseRevision: rev,
            operation: "replace_field",
            path: "tone",
            value: feedbackText.toLowerCase().includes("darker")
              ? "Dark maritime suspense"
              : "High-stakes atmospheric noir",
            reason: `Applied user concept feedback: ${feedbackText}`,
            affectedFields: ["tone"],
          },
        ],
        summary: `Updated the Story Concept tone per "${feedbackText}" while preserving your approved premise and hooks.`,
        needsFullRegenerate: false,
      };
    }
    case "director.universe-brief-generator.v1":
      return {
        workingUniverseTitle: "Tideglass Archipelago",
        universeType: "Audio-First Serialized Speculative Mystery",
        genre: "Speculative Mystery",
        tone: "Dark maritime suspense",
        settingDirection: "Seven volcanic sea-stacks connected by brass harmonic lighthouses.",
        narrativeFoundation:
          "Lighthouse keepers guard treacherous lanes with acoustic lenses until submerged Tower Four awakens.",
        willEstablish: [
          "Full World Foundation with harmonic lighthouses & laws",
          "Key maritime island locations",
          "Lead & supporting cast anchored around Mara Vance",
          "Relationship dynamics & overarching tensions",
        ],
        nextStepsSummary:
          "Confirm to launch full Universe generation, followed by review before Story Arc planning.",
      };
    case "director.universe-request-prep.v1":
      return {
        name: "Tideglass Archipelago",
        concept:
          "Lighthouse keepers guard maritime lanes using harmonic fog-lenses until an ancient signal disrupts every compass.",
        genre: "Speculative Mystery",
        subgenres: ["Investigative Mystery"],
        tone: "Atmospheric and suspenseful",
        targetAudience: null,
        contentBoundaries: { ageRating: null, exclusions: ["Graphic gore"] },
      };
    case "director.universe-review-summarizer.v1":
    case "director.character-review-summarizer.v1":
    case "director.arc-review-summarizer.v1":
    case "director.episode-review-assistant.v1":
      return {
        message:
          promptId === "director.episode-review-assistant.v1"
            ? "Episode 1 draft is ready! Listen with audio playback or read the script in the panel. Pending memory proposals stay uncommitted until you explicitly review and check the ones you want to approve."
            : promptId === "director.arc-review-summarizer.v1"
              ? "Your Story Arc and Episode Roadmap are ready. Inspect Episode 1 and milestones on the right, request tweaks, or approve to launch Episode 1 automatically."
              : "Your Universe draft is ready for review! Check the rules, locations, and characters on the right, make any edits, or click Approve to advance.",
      };
    case "director.arc-request-prep.v1": {
      const universeId = extractUntrustedValue(request.userPrompt, "universeId");
      return {
        universeId: universeId || "11111111-1111-4111-8111-111111111111",
        name: "Tideglass Season One: The Silent Reef",
        concept:
          "Trace the unauthorized signal from submerged Tower Four before the fleet is trapped in the fog.",
        theme: "Truth beneath silence",
        tone: "Atmospheric suspense",
        targetEpisodeCount: 3,
        focusCharacterIds: [],
        constraints: [],
      };
    }
    case "director.story-director.v1": {
      const lower = request.userPrompt.toLowerCase();
      const nextEp =
        lower.includes("next episode") ||
        lower.includes("episode 2") ||
        lower.includes("create episode");
      return {
        reply: nextEp
          ? "Launching Episode 2 right now following your approved arc roadmap and active plot threads."
          : "I'm tracking your Universe canon and Story Arc. Ask to spin up the next episode, spotlight a character, or adjust tone anytime.",
        actionType: nextEp ? "create_next_episode" : "answer",
        focusCharacterNamesOrIds: [],
      };
    }
    case "director.conversation-summarizer.v1":
      return {
        summaryText: "Creator and Story Director collaborated on core premise, tone, and canon direction.",
        keyTopicsDiscussed: ["premise", "tone", "protagonist", "arc_structure"],
        unresolvedQuestions: [],
        activeExplorationTopic: "premise",
      };
    case "director.creative-strategist.v1":
      return {
        focusArea: "core_conflict",
        critiqueNotes: [
          {
            dimension: "dramatic_stakes",
            strengthOrGap: "opportunity",
            observation: "Premise has strong atmospheric potential and clear central conflict.",
            recommendation: "Give the protagonist a personal flaw directly tested by the mystery.",
            reasoning: "Personal jeopardy elevates episodic tension beyond pure procedural investigation.",
            tradeoffs: ["Raises emotional stakes early."],
          },
        ],
        primaryRecommendation: "Anchor the antagonist's motive in a moral dilemma mirroring the protagonist.",
        recommendationReasoning: "Makes the final confrontation emotionally resonant.",
        tradeoffs: ["Requires subtle foreshadowing in Episodes 1 and 2."],
        purposefulQuestion: "What personal loss or regret keeps your protagonist committed when the trail turns dangerous?",
        alternatives: [
          {
            id: "alt_1",
            title: "Personal Complicity",
            description: "The protagonist unknowingly helped build the system behind the mystery.",
            narrativeEffect: "Turns every clue into self-reckoning.",
            tradeoffs: ["Darker guilt-driven tone."],
          },
          {
            id: "alt_2",
            title: "Shared Secret",
            description: "Antagonist and protagonist share a forgotten survivor bond.",
            narrativeEffect: "Balances suspense with tragic empathy.",
            tradeoffs: ["Delays pure antagonist reveal."],
          },
        ],
        shouldAdvanceToArtifacts: false,
      };
    case "director.impact-analyzer.v1":
      return {
        requestedChangeSummary: "Analyze requested story adjustment.",
        scope: "moderate_revision",
        impacts: [],
        canonConflicts: [],
        rejectedDirectionConflicts: [],
        approvedEpisodeWarnings: [],
        requiresConfirmation: true,
      };
    case "director.change-planner.v1":
      return {
        title: "Coordinated Story Revision Plan",
        summary: "Applies the requested change sequentially while preserving approved canon.",
        creativeRationale: "Maintains continuity across character motivations and episode roadmap.",
        tradeoffs: ["Updates downstream draft items for alignment."],
        operations: [
          {
            stepIndex: 0,
            operationType: "patch_artifact",
            targetArtifactType: "story_arc",
            description: "Update story arc structure.",
            patches: [],
            executionOrder: 1,
            executed: false,
          },
        ],
      };
    case "director.story-explainer.v1":
      return {
        topic: "general",
        headline: "Story Overview",
        explanation: "Your story centers on the established premise, protagonist stakes, and unfolding arc.",
        establishedFacts: ["Established premise and character roles from active artifacts."],
        proposedOrUnconfirmedIdeas: [],
        interpretiveNotes: ["Grounded strictly in approved artifacts."],
        groundedArtifactReferences: ["story_concept"],
      };
    case "arc.restructure.v1":
      return {
        name: "Tide of Brass (Restructured)",
        synopsis: "Restructured arc with heightened midpoint reversal and focused payoff.",
        centralConflict: "Uncover who triggered the submerged signal before the harbor seals permanently.",
        theme: "Truth beneath silence",
        tone: "Atmospheric suspense",
        stakes: "The enclave loses breathable air and clean memory records.",
        mainDramaticQuestion: "Can Mara expose the tribunal before the tide locks Tower Four forever?",
        primaryAntagonists: ["Harbor Tribunal"],
        secondaryAntagonists: ["Silt Syndicate"],
        beginningState: "Signal emerges from forbidden sector.",
        middleState: "Ally betrayal forces Mara underground.",
        endState: "Signal source exposed and tribunal fractured.",
        phases: [
          { id: "phase_1", name: "Opening Investigation", sequence: 1, description: "First breach", objectives: ["Locate source"] },
          { id: "phase_2", name: "Climax & Fallout", sequence: 2, description: "Reckoning", objectives: ["Confront tribunal"] },
        ],
        characterJourneys: [],
        milestones: [
          { id: "m_1", title: "First Signal", sequence: 1, phaseId: "phase_1", description: "Discovery", requiredConditions: [], outcomes: ["Commitment"] },
          { id: "m_2", title: "Final Reckoning", sequence: 2, phaseId: "phase_2", description: "Expose truth", requiredConditions: ["Signal source localized"], outcomes: ["Climax"] },
        ],
        majorRevelations: ["The signal was recorded by Mara's mentor."],
        unresolvedPlotThreads: [],
        roadmap: [
          {
            id: "ep_1",
            sequence: 1,
            title: "The Copper Echo",
            premise: "Mara intercepts the forbidden pulse inside the sunken bell tower.",
            objective: "Confirm the pulse origin.",
            requiredSetup: ["Tide lock curfew"],
            expectedPayoff: "Voiceprint matches Mara's missing mentor.",
            dependencies: [],
            focusCharacterIds: [],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Doubt turns into resolve.",
            endingType: "reveal",
            estimatedDurationMinutes: 7,
            status: "planned",
          },
          {
            id: "ep_2",
            sequence: 2,
            title: "Glass Archives",
            premise: "Mara infiltrates flooded archive vaults while pursued by harbor enforcers.",
            objective: "Recover the censored log.",
            requiredSetup: ["Mentor voiceprint"],
            expectedPayoff: "Tribunal seal discovered on sabotage order.",
            dependencies: ["ep_1"],
            focusCharacterIds: [],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Trusts unlikely smuggler ally.",
            endingType: "cliffhanger",
            estimatedDurationMinutes: 7,
            status: "planned",
          },
          {
            id: "ep_3",
            sequence: 3,
            title: "Open Floodgates",
            premise: "Mara broadcasts the true log across the harbor horn network.",
            objective: "Force tribunal accountability.",
            requiredSetup: ["Censored log"],
            expectedPayoff: "Harbor wakes to the truth as floodgates open.",
            dependencies: ["ep_2"],
            focusCharacterIds: [],
            plotThreadIds: [],
            expectedCharacterDevelopment: "Accepts public exile for truth.",
            endingType: "emotional_resolution",
            estimatedDurationMinutes: 8,
            status: "planned",
          },
        ],
      };
    default:
      throw new Error(`Unsupported E2E promptId '${promptId}' for schema '${request.schemaName}'`);
  }
}

class E2EDeterministicChatProvider implements ChatModelProvider {
  public readonly providerName = "e2e-deterministic";
  public readonly modelName = "e2e-test-model-v1";

  async generateStructured<TSchema extends z.ZodTypeAny>(
    request: StructuredGenerationRequest<TSchema>,
  ): Promise<StructuredGenerationResult<z.infer<TSchema>>> {
    const raw = buildDeterministicE2EResponses(request.promptId, request);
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
        usage: {
          promptTokens: 100,
          completionTokens: 80,
          totalTokens: 180,
        },
      },
    };
  }

  generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    return Promise.resolve({
      text: `Deterministic response for ${request.promptId}`,
      metadata: {
        provider: this.providerName,
        model: this.modelName,
        promptVersion: request.promptVersion,
        durationMs: 1,
        repairAttempts: 0,
        usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 },
      },
    });
  }
}

async function main(): Promise<void> {
  const env = loadWorkerEnv();
  configureLangSmithFromEnv(env);
  const logger = createLogger({ service: "e2e-worker", level: env.LOG_LEVEL });
  const pgPool = createPgPool(env.DATABASE_URL);
  const prisma = createPrismaClient(env.DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const redis = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  });

  const checkpointer = PostgresSaver.fromConnString(env.DATABASE_URL);
  await checkpointer.setup();

  const chatModel = new E2EDeterministicChatProvider();
  const embeddingProvider = new DeterministicTestEmbeddingProvider();
  const memoryService = new StoryMemoryService(repos, embeddingProvider);
  let triggerOutbox: () => Promise<void> = async () => Promise.resolve();
  const universeExecutor = new UniverseWorkflowExecutor({
    chatModel,
    repos,
    uow,
    checkpointer,
    logger,
    onOutboxTriggered: () => triggerOutbox(),
  });
  const arcExecutor = new ArcWorkflowExecutor({
    chatModel,
    repos,
    uow,
    checkpointer,
    logger,
    retrieveArcMemory: async ({ universeId, query, tokenBudget }) => {
      const retrieved = await memoryService.retrieveRelevantContext({
        universeId,
        query,
        ...(tokenBudget !== undefined ? { maxTokens: tokenBudget } : {}),
      });
      return retrieved.records.map((rec) => ({
        sourceId: rec.sourceId,
        sourceVersion: rec.sourceVersion,
        memoryLayer: rec.memoryLayer,
        content: rec.content,
      }));
    },
    onOutboxTriggered: () => triggerOutbox(),
  });

  const episodeExecutor = new EpisodeWorkflowExecutor({
    chatModel,
    repos,
    uow,
    checkpointer,
    logger,
    memoryService,
    onMemoryIndexRequested: async (params) => {
      await memoryService.indexSource(params);
    },
  });

  const episodeConversionExecutor = new EpisodeFormatConversionWorkflowExecutor({
    chatModel,
    repos,
    uow,
    checkpointer,
    logger,
  });

  const runtime = await startWorkerRuntime({
    env,
    logger,
    repos,
    uow,
    redis,
    chatModel,
    checkpointer,
    executors: {
      universe: universeExecutor,
      arc: arcExecutor,
      episode: episodeExecutor,
      episode_format_conversion: episodeConversionExecutor,
    },
    memoryIndexer: {
      indexSource: async (params) => {
        await memoryService.indexSource(params);
      },
    },
    checkDatabase: () => checkDatabaseConnection(pgPool),
    checkRedis: async () => {
      try {
        await redis.ping();
        return true;
      } catch {
        return false;
      }
    },
    closeConnections: async () => {
      await Promise.allSettled([redis.quit(), prisma.$disconnect(), pgPool.end()]);
    },
  });

  triggerOutbox = async () => {
    await repos.outbox.claimPending(0);
  };

  const port = Number(process.env["E2E_WORKER_PORT"] ?? "4102");
  const healthServer = http.createServer((req, res) => {
    if (req.url === "/ready" || req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => {
    healthServer.listen(port, "127.0.0.1", () => {
      resolve();
    });
  });
  logger.info({ port }, "e2e_worker_ready");

  const stop = async () => {
    healthServer.close();
    await runtime.shutdown("SIGTERM");
    process.exit(0);
  };
  process.on("SIGTERM", () => void stop());
  process.on("SIGINT", () => void stop());
}

void main();

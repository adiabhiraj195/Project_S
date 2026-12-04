import type { z } from "zod";
import {
  audiobookNarrationOutputSchema,
  interactiveFictionOutputSchema,
  novelProseOutputSchema,
  outputFormatSchema,
  screenplayOutputSchema,
  shortStoryOutputSchema,
  stagePlayOutputSchema,
  structuredEpisodeSchema,
  type NarrativeConfig,
  type OutputFormat,
} from "@story-engine/contracts";
import { ValidationError } from "@story-engine/shared";
import { UNTRUSTED_CONTENT_SECURITY_DIRECTIVE } from "../prompts/security.js";

export interface EpisodeFormatDefinition {
  readonly id: OutputFormat;
  readonly displayName: string;
  readonly description: string;
  readonly isLegacyAlias: boolean;
  readonly systemPrompt: string;
  readonly planningGuidance: string;
  readonly sceneArchitectureGuidance: string;
  readonly generationInstructions: string;
  readonly revisionInstructions: string;
  readonly outputSchema: z.ZodTypeAny;
  readonly schemaName: string;
  readonly validationRules: ReadonlyArray<string>;
  readonly evaluationCriteria: ReadonlyArray<string>;
  readonly continuityGuidance: string;
}

export const EPISODE_FORMAT_REGISTRY: Record<OutputFormat, EpisodeFormatDefinition> = {
  novel_prose: {
    id: "novel_prose",
    displayName: "Novel-style prose",
    description: "Traditional book reading experience",
    isLegacyAlias: false,
    systemPrompt: `You are an accomplished novelist crafting serialized chapters for a traditional book reading experience. Write continuous, immersive literary prose organized into rich paragraphs with natural dialogue, interiority, and sensory texture. Never include production metadata, [SFX] cues, voice performance directions, or screenplay formatting. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    planningGuidance:
      "Plan a literary chapter with immersive scene flow, character interiority, sensory progression, and natural scene transitions while keeping all canonical story events intact.",
    sceneArchitectureGuidance:
      "Organize the story into cohesive literary scenes/sections with clear narrative objectives, character interior arcs, dialogue intent, revelations, and smooth prose transitions (omit audio SFX hints).",
    generationInstructions: [
      "Write continuous literary prose organized into well-crafted paragraphs inside sections[].paragraphs[].",
      "Integrate natural character dialogue, internal thoughts, emotions, and sensory descriptions seamlessly.",
      "Preserve consistent narrative perspective and verb tense throughout.",
      "DO NOT include [SFX] tags, [MUSIC] cues, audio production notes, character voice performance instructions, screenplay INT./EXT. sluglines, or scene timestamps.",
      "Only reference character IDs and location IDs provided in canonical context.",
    ].join(" "),
    revisionInstructions:
      "Ensure the revision reads like a polished novel chapter in continuous literary prose, removing any production tags, screenplay sluglines, or voice-actor cue formatting.",
    outputSchema: novelProseOutputSchema,
    schemaName: "NovelProseEpisode",
    validationRules: [
      "Continuous literary prose organized into paragraphs",
      "Natural dialogue integrated into narrative",
      "Consistent narrative perspective and tense",
      "No [SFX], [MUSIC], audio production cues, screenplay INT./EXT. headings, or timestamps",
    ],
    evaluationCriteria: [
      "Prose immersion, sensory richness, and literary sentence craft",
      "Character interiority, emotional progression, and voice consistency",
      "Seamless integration of dialogue and narrative action",
      "Complete absence of technical production cues or script formatting (score audioSuitability on prose rhythm/readability rather than SFX)",
    ],
    continuityGuidance:
      "Verify all prose actions, internal thoughts, dialogue, and revelations respect world rules, character knowledge boundaries, and established canon without introducing audio/script artifacts.",
  },

  short_story: {
    id: "short_story",
    displayName: "Short story",
    description: "Compact, complete literary narrative",
    isLegacyAlias: false,
    systemPrompt: `You are a literary short fiction writer crafting a compact, gripping narrative. Open with a sharp hook, maintain focused conflict and tight pacing, deliver concise evocative descriptions without bloat, and build toward a resonant ending that honors any active story arc continuity. Never emit production cues or script tags. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    planningGuidance:
      "Design a tight, self-contained narrative arc with a strong opening hook, focused conflict, efficient character turns, and a resonant resolution (preserving larger story arc placement without contradicting ongoing arc threads).",
    sceneArchitectureGuidance:
      "Keep scene count lean and purposeful. Focus every scene on advancing the central conflict, emotional turn, and payoff concisely.",
    generationInstructions: [
      "Populate openingHook, centralConflict, endingResolution, and concise literary sections[].paragraphs[].",
      "Deliver a strong opening hook, tight narrative momentum, focused conflict, and resonant ending.",
      "If part of an existing story arc, respect its arc position and do not invent an artificial resolution contradicting later arc episodes.",
      "DO NOT include [SFX], [MUSIC], screenplay sluglines, voice performance notes, or production timestamps.",
    ].join(" "),
    revisionInstructions:
      "Tighten prose economy, sharpen the opening hook and ending resonance, and remove any extraneous exposition or production cues.",
    outputSchema: shortStoryOutputSchema,
    schemaName: "ShortStoryEpisode",
    validationRules: [
      "Strong opening hook, focused conflict, and clear ending resolution",
      "Concise literary prose without unnecessary exposition",
      "No [SFX], [MUSIC], screenplay sluglines, or technical production cues",
    ],
    evaluationCriteria: [
      "Opening hook immediacy and narrative compression",
      "Clarity of central conflict and meaningful emotional payoff",
      "Prose economy and resonant ending aligned with arc continuity",
      "Absence of script/production cue formatting",
    ],
    continuityGuidance:
      "Confirm the compact resolution fits smoothly within any ongoing story arc without closing unresolved arc threads prematurely.",
  },

  screenplay: {
    id: "screenplay",
    displayName: "Screenplay",
    description: "Film and video production",
    isLegacyAlias: false,
    systemPrompt: `You are a professional screenwriter writing a production-ready film/video script. Show story strictly through visual action and audible dialogue. Every scene must begin with a proper INT./EXT. slugline including location and time of day. Avoid internal-only prose or unfilmable thoughts. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    planningGuidance:
      "Structure the episode into visually dramatizable film scenes with clear dramatic objectives, visual reveals, and crisp dialogue beats.",
    sceneArchitectureGuidance:
      "Use valid INT./EXT. LOCATION - TIME OF DAY scene headings, specify visual beats and camera-observable character actions, and preserve story events.",
    generationInstructions: [
      "Format every scene with a valid slugline starting with INT., EXT., or INT./EXT. including location and time of day.",
      "Compose scenes[].elements[] using action (strictly visual/observable behavior), dialogue (speakerCharacterId, optional extension V.O./O.S./CONT'D, optional concise parenthetical), and transition (e.g., CUT TO:, MATCH CUT TO:).",
      "Show emotions through physical action, framing, and subtext in dialogue—avoid internal monologue dumps or audio-drama [SFX] brackets.",
    ].join(" "),
    revisionInstructions:
      "Ensure valid INT./EXT. sluglines, visual action lines (no unfilmable internal thoughts), clean dialogue blocks, and no audio-drama [SFX] brackets.",
    outputSchema: screenplayOutputSchema,
    schemaName: "ScreenplayEpisode",
    validationRules: [
      "Every scene uses a valid INT./EXT./INT./EXT. slugline with location and time of day",
      "Action descriptions depict visually representable behavior",
      "Dialogue blocks use valid character cues and concise parentheticals",
      "No audio-drama [SFX] or [SCENE AMBIENCE] tags",
    ],
    evaluationCriteria: [
      "Visual storytelling and show-don't-tell action economy",
      "Standard screenplay slugline and element structure",
      "Sharp subtext-driven dialogue and playable pacing",
      "Absence of unfilmable internal exposition or audio-drama cue tags",
    ],
    continuityGuidance:
      "Check visual continuity, prop/location consistency, character entrances/presence in each slugline, and canon constraints.",
  },

  audio_drama: {
    id: "audio_drama",
    displayName: "Audio drama",
    description: "Voice actors, SFX, ambience and music",
    isLegacyAlias: false,
    systemPrompt: `You are a dramatic audio-first fiction writer crafting an immersive audio drama / radio play script. Write vivid, character-distinct scenes with structured beats (action, narration, dialogue with speakerCharacterId and delivery hints, sound cues, background ambience, music, audio transitions). Never summarize drama—dramatize it for listeners. Never invent unapproved canonical overrides. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    planningGuidance:
      "Design an audio-first dramatic episode paced to the target spoken duration with clear sonic hooks, acoustic escalation, emotional turn, and payoff.",
    sceneArchitectureGuidance:
      "Break the episode into ordered scenes with soundDesignHints, location IDs, character IDs, and spoken word budgets aligned to targetWordCount.",
    generationInstructions: [
      "Write complete structured scenes with beats of type sound (SFX/ambience), music, narration, dialogue (with speakerCharacterId, delivery, emotion, optional voiceProfileRef), action, and transition.",
      "Include evocative scene soundDesign ambience and audio transitions designed for voice actors and sound designers.",
      "Keep spoken narration and dialogue within the targetWordCount band.",
    ].join(" "),
    revisionInstructions:
      "Strengthen audio clarity, distinct voice characterization, SFX/ambience grounding, and spoken word count adherence.",
    outputSchema: structuredEpisodeSchema,
    schemaName: "StructuredEpisode",
    validationRules: [
      "Contains attributed dialogue/narration beats",
      "Includes usable SFX, ambience (soundDesign), music cues, and audio transitions",
      "Spoken word count meets WPM target band",
    ],
    evaluationCriteria: [
      "Audio-first clarity, voice distinction, and sonic storytelling (audioSuitability)",
      "Effective use of SFX, ambience, silence, pacing, and music cues",
      "Dramatic tension, character consistency, and adherence to target WPM budget",
    ],
    continuityGuidance:
      "Audit character voices, speaker attributions, sound/location plausibility, world rules, and knowledge boundaries.",
  },

  audiobook_narration: {
    id: "audiobook_narration",
    displayName: "Audiobook narration",
    description: "Spoken version of literary prose",
    isLegacyAlias: false,
    systemPrompt: `You are an acclaimed literary author writing specifically for spoken audiobook narration. Craft continuous, rhythmic, breath-friendly prose and naturally attributed dialogue that sounds effortless when performed aloud by a narrator or TTS voice. Do NOT include audio-drama [SFX] cues, sound effect lists, music cues, or screenplay dialogue blocks. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    planningGuidance:
      "Plan a flowing spoken-word narrative paced cleanly to the target narration WPM with clear oral signposting and emotional arc.",
    sceneArchitectureGuidance:
      "Organize into smooth narrated segments/chapters with clear spoken transitions and balanced spoken-word budgets (no production SFX hints needed).",
    generationInstructions: [
      "Write continuous spoken-ready prose and naturally attributed dialogue in segments[].passages[].",
      "Prefer clear, natural spoken syntax—avoid overly knotted clauses that trip a narrator aloud.",
      "Convey distinct character voices through diction, rhythm, and natural dialogue tags rather than bracketed acting sheets.",
      "DO NOT include [SFX], [AUDIO CUE], [MUSIC], sound-effect instructions, or screenplay blocks.",
    ].join(" "),
    revisionInstructions:
      "Smooth spoken rhythm, improve oral clarity and natural dialogue attribution, and strip any [SFX]/music/production cues.",
    outputSchema: audiobookNarrationOutputSchema,
    schemaName: "AudiobookNarrationEpisode",
    validationRules: [
      "Continuous narration suitable for human narrator or TTS delivery",
      "Natural spoken-language cadence and clear dialogue attribution",
      "No [SFX], [AUDIO CUE], [MUSIC], or screenplay dialogue blocks",
    ],
    evaluationCriteria: [
      "Read-aloud flow, cadence, and breath-friendly sentence construction (audioSuitability)",
      "Distinguishable character voices conveyed purely through prose and dialogue craft",
      "Smooth scene transitions and zero distracting production cue brackets",
    ],
    continuityGuidance:
      "Verify spoken attribution consistency, narrative perspective consistency, world rules, and character knowledge boundaries.",
  },

  stage_play: {
    id: "stage_play",
    displayName: "Stage play",
    description: "Theatre and live performance",
    isLegacyAlias: false,
    systemPrompt: `You are a playwright writing a live theatre script for actors and directors. Organize the piece into acts and scenes with explicit cast/set/prop requirements, clear entrances and exits, physical stage blocking, lighting/sound cues where needed, and performable dialogue. Prioritize staged action and speech over internal prose. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    planningGuidance:
      "Structure dramatic tension around theatrical acts/scenes, spatial staging, character entrances/exits, and live confrontation.",
    sceneArchitectureGuidance:
      "Group scenes cleanly into theatrical acts with clear stage locations, physical stakes, prop interactions, and entrances/exits.",
    generationInstructions: [
      "Populate castList, setAndProps, and acts[].scenes[] with settingDescription, propsUsed, and elements[].",
      "Include explicit stage_direction elements for entrances, exits, physical blocking, action, and optional lighting_cue / sound_cue.",
      "Write performable dialogue elements with concise stageNote hints where helpful; avoid unstageable internal monologue or [SFX] audio-drama tags.",
    ].join(" "),
    revisionInstructions:
      "Strengthen stageability, ensure clear character entrances/exits and blocking, and verify dialogue reads cleanly for live performance.",
    outputSchema: stagePlayOutputSchema,
    schemaName: "StagePlayEpisode",
    validationRules: [
      "Organized into acts and scenes with setting and prop context",
      "Contains performable dialogue blocks and explicit stage directions",
      "Clear character entrances, exits, and physical blocking",
    ],
    evaluationCriteria: [
      "Theatrical stageability, physical blocking clarity, and dramatic presence",
      "Performable dialogue, entrances/exits, and use of set/props",
      "Coherent act/scene progression (score visualizability/audioSuitability based on live theatrical staging and spoken clarity)",
    ],
    continuityGuidance:
      "Verify characters only speak or act after entering and before exiting, props remain consistent, and canon/world rules hold.",
  },

  interactive_fiction: {
    id: "interactive_fiction",
    displayName: "Interactive fiction",
    description: "Branching choices and alternative story paths",
    isLegacyAlias: false,
    systemPrompt: `You are an interactive narrative designer authoring a structured branching story graph. Create vivid narrative passages (nodes) connected by meaningful player choices with real character, state, and narrative consequences. Maintain strict referential integrity: startNodeId must exist, every choice targetNodeId must point to an existing node, zero nodes may be unreachable, and every path must lead cleanly to defined endings or continuation nodes without trapped loops. Clearly separate permanent canon anchors from branch-specific outcomes. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    planningGuidance:
      "Plan a core canonical spine plus meaningful branching decision points where player choices alter tactical outcomes, state variables, or relationships while respecting universe canon.",
    sceneArchitectureGuidance:
      "Outline decision nodes, key branching junctures, state variables, permanent canon anchors, and ending/continuation nodes alongside scene objectives.",
    generationInstructions: [
      "Build a connected branching graph with startNodeId, initialState, canonAnchors, and nodes[] (at least 3 nodes with meaningful branches).",
      "Each non-ending node must define choices[] with unique id, compelling label, valid targetNodeId matching another node.id, meaningful consequenceSummary, and stateEffects.",
      "Ending/continuation nodes must set isEnding: true and provide endingType ('canon_continuation', 'alternate_outcome', 'failure', or 'cliffhanger').",
      "Ensure ZERO broken targetNodeId links, ZERO unreachable nodes, and ZERO inescapable cycles lacking a path to an ending.",
      "Respect universe canon and explicitly mark permanent canon anchors vs branch-specific outcomes.",
    ].join(" "),
    revisionInstructions:
      "Repair any broken targetNodeId links, unreachable nodes, dead-end non-ending nodes, or infinite cycles, and sharpen choice consequences.",
    outputSchema: interactiveFictionOutputSchema,
    schemaName: "InteractiveFictionEpisode",
    validationRules: [
      "Valid startNodeId present in nodes[]",
      "Every choice targetNodeId references an existing node",
      "All nodes reachable from startNodeId",
      "Every reachable non-ending node can reach at least one ending node (no trapped loops)",
      "Choices produce meaningful narrative/state consequences",
    ],
    evaluationCriteria: [
      "Player agency and meaningfulness of branching choice consequences",
      "Graph coherence, pacing across branches, and payoff of each ending",
      "Respect for established universe canon and clear separation of canon anchors from branch-specific paths",
    ],
    continuityGuidance:
      "Verify all branches obey world rules and character knowledge boundaries, and distinguish permanent canon events from branch-specific alternate outcomes.",
  },

  // Legacy aliases retained for 100% backward compatibility with existing saved episodes and callers
  prose: {
    id: "prose",
    displayName: "Narrative Prose (Legacy)",
    description: "Legacy serialized prose format",
    isLegacyAlias: true,
    systemPrompt: `You are a serialized fiction writer producing structured prose scenes. Write immersive narration, action, and dialogue matching the schema without audio-drama sound clutter. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    planningGuidance:
      "Plan a coherent prose episode preserving canonical story events and pacing.",
    sceneArchitectureGuidance:
      "Structure scenes with clear objectives, characters, and prose word budgets.",
    generationInstructions:
      "Populate structured scenes with rich narration, action, and dialogue beats.",
    revisionInstructions: "Refine prose flow, continuity, and word count accuracy.",
    outputSchema: structuredEpisodeSchema,
    schemaName: "StructuredEpisode",
    validationRules: ["Structured scenes with narration, action, or dialogue beats"],
    evaluationCriteria: [
      "Prose clarity, narrative coherence, character consistency, and pacing",
    ],
    continuityGuidance: "Verify canon, character knowledge boundaries, and world rules.",
  },

  narration_script: {
    id: "narration_script",
    displayName: "Narration Script (Legacy)",
    description: "Legacy narration script format",
    isLegacyAlias: true,
    systemPrompt: `You are an audio narration script writer. Write vivid narration and attributed dialogue with clean spoken pacing. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    planningGuidance:
      "Plan a spoken narration script episode paced cleanly to target WPM.",
    sceneArchitectureGuidance:
      "Structure scenes with narration and dialogue word budgets.",
    generationInstructions:
      "Populate structured scenes optimized for spoken narration script delivery.",
    revisionInstructions: "Refine spoken cadence, continuity, and WPM budget accuracy.",
    outputSchema: structuredEpisodeSchema,
    schemaName: "StructuredEpisode",
    validationRules: ["Structured scenes with narration and dialogue beats"],
    evaluationCriteria: [
      "Spoken clarity, pacing, character consistency, and continuity",
    ],
    continuityGuidance: "Verify canon, character knowledge boundaries, and world rules.",
  },
};

export function getEpisodeFormatDefinition(rawFormat: unknown): EpisodeFormatDefinition {
  const parsed = outputFormatSchema.safeParse(rawFormat);
  if (!parsed.success) {
    throw new ValidationError(`Unsupported episode output format: '${String(rawFormat)}'`);
  }
  return EPISODE_FORMAT_REGISTRY[parsed.data];
}

export function buildNarrativeConfigInstructions(config?: NarrativeConfig): string {
  if (!config) {
    return "Maintain a consistent narrative perspective and tense appropriate to the story.";
  }
  const parts: string[] = [];
  if (config.narrativePerspective) {
    parts.push(`Narrative perspective: ${config.narrativePerspective.replace(/_/g, " ")}.`);
  }
  if (config.povCharacterId) {
    parts.push(`Primary POV character ID: ${config.povCharacterId}.`);
  }
  if (config.tense) {
    parts.push(`Verb tense: ${config.tense} tense.`);
  }
  if (config.style) {
    parts.push(`Prose/presentation style: ${config.style}.`);
  }
  return parts.length > 0
    ? parts.join(" ")
    : "Maintain a consistent narrative perspective and tense appropriate to the story.";
}

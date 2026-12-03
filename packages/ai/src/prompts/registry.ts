import { UNTRUSTED_CONTENT_SECURITY_DIRECTIVE, delimitUntrustedContent } from "./security.js";

export type PromptKey =
  | "universe.world-concept.v1"
  | "universe.world-systems.v1"
  | "universe.world-rules.v1"
  | "universe.character-architect.v1"
  | "universe.relationship-architect.v1"
  | "universe.validator.v1"
  | "arc.narrative-planner.v1"
  | "arc.character-journeys.v1"
  | "arc.conflicts-mysteries.v1"
  | "arc.milestones.v1"
  | "arc.roadmap-generator.v1"
  | "arc.validator.v1"
  | "episode.narrative-state-analyzer.v1"
  | "episode.episode-planner.v1"
  | "episode.scene-architect.v1"
  | "episode.scene-writer.v1"
  | "episode.format-renderer.v1"
  | "episode.story-evaluator.v1"
  | "episode.continuity-checker.v1"
  | "memory.memory-extractor.v1"
  | "memory.proposal-validator.v1";

export interface PromptTemplate {
  id: PromptKey;
  version: string;
  systemPrompt: string;
  buildUserPrompt: (context: Record<string, unknown>) => string;
}

function buildDelimitedUserPrompt(
  taskInstruction: string,
  context: Record<string, unknown>,
): string {
  const blocks = Object.entries(context).map(([key, value]) => delimitUntrustedContent(key, value));
  return `${taskInstruction}\n\n${blocks.join("\n\n")}`;
}

export const PROMPT_REGISTRY: Record<PromptKey, PromptTemplate> = {
  "universe.world-concept.v1": {
    id: "universe.world-concept.v1",
    version: "universe.world-concept.v1",
    systemPrompt: `You are a lead worldbuilding architect for audio-first serialized fiction. Produce a cohesive, original world premise and overview matching the requested schema. Respect content boundaries strictly. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Design the core universe name, description, premise, emotional palette, and world overview from the supplied concept.",
        ctx,
      ),
  },
  "universe.world-systems.v1": {
    id: "universe.world-systems.v1",
    version: "universe.world-systems.v1",
    systemPrompt: `You are a speculative world systems designer. Generate geography, locations with rich audio ambience hints, timeline eras, society/culture, factions, and power/technology systems with explicit limitations and costs. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Generate locations, history eras, factions, culture, and power/technology systems consistent with the world concept.",
        ctx,
      ),
  },
  "universe.world-rules.v1": {
    id: "universe.world-rules.v1",
    version: "universe.world-rules.v1",
    systemPrompt: `You are a canon systems rule designer. Produce clear, enforceable world rules classified as possible, impossible, limited, costly, or unknown with concrete examples. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Generate explicit world rules, central conflicts, and central mysteries grounded in the world systems.",
        ctx,
      ),
  },
  "universe.character-architect.v1": {
    id: "universe.character-architect.v1",
    version: "universe.character-architect.v1",
    systemPrompt: `You are a character architect for audio drama and serialized fiction. Create distinct characters with stable IDs, clear motivations, flaws, secrets, and distinct voice descriptions for voice narration. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Create initial characters with stable IDs, distinct voice profiles, and grounded roles in this universe.",
        ctx,
      ),
  },
  "universe.relationship-architect.v1": {
    id: "universe.relationship-architect.v1",
    version: "universe.relationship-architect.v1",
    systemPrompt: `You are a dramatic relationship designer. Generate an independent character relationship graph referencing ONLY provided character IDs, distinguishing symmetric from asymmetric relationships and specifying initial trust levels and tensions. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Create character relationships using the exact character IDs provided.",
        ctx,
      ),
  },
  "universe.validator.v1": {
    id: "universe.validator.v1",
    version: "universe.validator.v1",
    systemPrompt: `You are a strict story bible editor. Check internal consistency between world rules, locations, characters, relationships, tone, and content boundaries. Report concrete issues with targeted repair instructions. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Evaluate the assembled universe bible draft for contradictions, missing constraints, or tone mismatches.",
        ctx,
      ),
  },
  "arc.narrative-planner.v1": {
    id: "arc.narrative-planner.v1",
    version: "arc.narrative-planner.v1",
    systemPrompt: `You are a showrunner planning a story arc within an established fictional universe. Preserve all universe canon and design flexible narrative phases (do not force three acts unless appropriate). ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Create the arc premise, central conflict, stakes, dramatic question, beginning/middle/end states, and flexible narrative phases.",
        ctx,
      ),
  },
  "arc.character-journeys.v1": {
    id: "arc.character-journeys.v1",
    version: "arc.character-journeys.v1",
    systemPrompt: `You are a character arc designer. Design arc-scoped character journeys referencing ONLY existing character IDs without mutating universe-wide canon. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Design character journeys for this story arc using the supplied canonical characters and arc premise.",
        ctx,
      ),
  },
  "arc.conflicts-mysteries.v1": {
    id: "arc.conflicts-mysteries.v1",
    version: "arc.conflicts-mysteries.v1",
    systemPrompt: `You are a narrative mystery and antagonist architect. Define antagonists, major revelations, and active plot threads scoped to this arc. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Define primary/secondary antagonists, major revelations, and unresolved plot threads.",
        ctx,
      ),
  },
  "arc.milestones.v1": {
    id: "arc.milestones.v1",
    version: "arc.milestones.v1",
    systemPrompt: `You are a story structure architect. Define ordered narrative milestones linking phases, prerequisites, and story outcomes. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt("Plan ordered arc milestones with prerequisites and outcomes.", ctx),
  },
  "arc.roadmap-generator.v1": {
    id: "arc.roadmap-generator.v1",
    version: "arc.roadmap-generator.v1",
    systemPrompt: `You are an episodic roadmap planner. Produce an ordered sequence of episode roadmap items with clear setup, payoff, dependencies (referencing only earlier items), focus character IDs, ending types, and estimated durations. Leave room for episode-level creativity. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Generate an ordered episode roadmap matching the target episode count and milestones.",
        ctx,
      ),
  },
  "arc.validator.v1": {
    id: "arc.validator.v1",
    version: "arc.validator.v1",
    systemPrompt: `You are a continuity supervisor validating a story arc plan against approved universe canon, character traits, and world rules. Cite specific discrepancies. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Validate this story arc draft and episode roadmap against universe canon.",
        ctx,
      ),
  },
  "episode.narrative-state-analyzer.v1": {
    id: "episode.narrative-state-analyzer.v1",
    version: "episode.narrative-state-analyzer.v1",
    systemPrompt: `You are a continuity analyst. Summarize the exact current narrative position, open plot threads, character knowledge boundaries (separating world truth from character belief), and hard canon constraints before episode planning. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Analyze the canonical context and retrieved memories for the upcoming episode.",
        ctx,
      ),
  },
  "episode.episode-planner.v1": {
    id: "episode.episode-planner.v1",
    version: "episode.episode-planner.v1",
    systemPrompt: `You are an episode story planner for audio-first fiction. Design an emotionally resonant episode plan paced to the target duration with clear hook, escalation, emotional turn, payoff, and satisfying ending. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Create the episode plan respecting the target duration, constraints, and narrative analysis.",
        ctx,
      ),
  },
  "episode.scene-architect.v1": {
    id: "episode.scene-architect.v1",
    version: "episode.scene-architect.v1",
    systemPrompt: `You are a scene architect. Break the episode plan into ordered scenes referencing known character IDs and location IDs, specifying mood, audio design hints, and per-scene word budgets so the complete script hits the target duration without filler. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Architect structured scene outlines with estimated word counts summing near targetWordCount.",
        ctx,
      ),
  },
  "episode.scene-writer.v1": {
    id: "episode.scene-writer.v1",
    version: "episode.scene-writer.v1",
    systemPrompt: `You are a dramatic audio-first fiction writer. Write vivid, character-distinct scenes with structured beats (action, narration, dialogue with speakerCharacterId and delivery hints, sound cues, music, transitions). Never summarize drama—dramatize it. Never invent unapproved canonical overrides. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Write complete structured scenes following the scene outline, character voices, and word-count target.",
        ctx,
      ),
  },
  "episode.format-renderer.v1": {
    id: "episode.format-renderer.v1",
    version: "episode.format-renderer.v1",
    systemPrompt: `You render structured episode scenes cleanly into the requested format without altering plot events or speaker attributions. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt("Render the provided structured episode into target format.", ctx),
  },
  "episode.story-evaluator.v1": {
    id: "episode.story-evaluator.v1",
    version: "episode.story-evaluator.v1",
    systemPrompt: `You are a rigorous story quality evaluator. Score all 12 quality dimensions (1-10) and cite concrete sceneId/beatId evidence for every finding and recommended revision. Never mask flaws behind vague praise. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Evaluate this generated episode across all 12 quality dimensions with scene/beat evidence.",
        ctx,
      ),
  },
  "episode.continuity-checker.v1": {
    id: "episode.continuity-checker.v1",
    version: "episode.continuity-checker.v1",
    systemPrompt: `You are a continuity auditor. Check character voices, motivation plausibility, timeline consistency, world rules, and character/audience knowledge boundaries. Every finding MUST include sceneId/beatId evidence and severity ('blocker', 'warning', or 'suggestion'). ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Audit this episode against world rules, character profiles, knowledge states, and prior canon.",
        ctx,
      ),
  },
  "memory.memory-extractor.v1": {
    id: "memory.memory-extractor.v1",
    version: "memory.memory-extractor.v1",
    systemPrompt: `You are an independent Story Memory Extractor, separate from the episode writer. Extract ONLY candidate proposed changes supported by explicit sceneId/beatId evidence from the generated episode. Classify scope conservatively (UNIVERSE, ARC, EPISODE, CHARACTER, or PROPOSED when uncertain). Never assume changes are approved. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Extract candidate world events, character state/knowledge changes, relationship transitions, plot thread updates, and new entities with scene/beat evidence.",
        ctx,
      ),
  },
  "memory.proposal-validator.v1": {
    id: "memory.proposal-validator.v1",
    version: "memory.proposal-validator.v1",
    systemPrompt: `You validate extracted memory change proposals against canonical state for duplicates, invalid state transitions, scope overreach, and character knowledge contradictions. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Validate the extracted proposals against existing canonical events, characters, and relationships.",
        ctx,
      ),
  },
};

export function getPromptTemplate(key: PromptKey): PromptTemplate {
  return PROMPT_REGISTRY[key];
}

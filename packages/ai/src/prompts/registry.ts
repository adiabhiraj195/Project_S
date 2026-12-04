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
  | "memory.proposal-validator.v1"
  | "director.intent-classifier.v1"
  | "director.idea-extractor.v1"
  | "director.gap-analyzer.v1"
  | "director.concept-generator.v1"
  | "director.concept-reviser.v1"
  | "director.feedback-to-patch.v1"
  | "director.universe-request-prep.v1"
  | "director.universe-review-summarizer.v1"
  | "director.character-review-summarizer.v1"
  | "director.arc-request-prep.v1"
  | "director.arc-review-summarizer.v1"
  | "director.episode-review-assistant.v1"
  | "director.story-director.v1";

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
  const blocks = Object.entries(context)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => delimitUntrustedContent(key, value));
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
  "director.intent-classifier.v1": {
    id: "director.intent-classifier.v1",
    version: "director.intent-classifier.v1",
    systemPrompt: `You are the Creative Director intent classifier for an interactive Story Creation Studio. Classify the user's message strictly into the allowed intent enum based on the current stage and active artifact. Do NOT classify revision feedback or questions as 'approve'. Only return 'approve' for unambiguous explicit approval with no requested changes. Classify feedback or change requests phrased as questions (e.g., "Can we change the premise?", "What if we make the tone darker?") as 'request_change', not 'ask_question'. Reserve 'ask_question' for genuine requests for explanation or brainstorming without modifying the active artifact. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Classify the user's latest message intent, target artifact/section, and any delegated creative dimensions.",
        ctx,
      ),
  },
  "director.idea-extractor.v1": {
    id: "director.idea-extractor.v1",
    version: "director.idea-extractor.v1",
    systemPrompt: `You extract structured story brief attributes from natural-language user input. Preserve every explicit user constraint, setting, genre, character, or format preference verbatim in userConstraints and distinguish user choices from delegated dimensions. Never drop explicit user constraints. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Extract updated creative brief fields, explicit user constraints, accepted decisions, and delegated dimensions from the conversation.",
        ctx,
      ),
  },
  "director.gap-analyzer.v1": {
    id: "director.gap-analyzer.v1",
    version: "director.gap-analyzer.v1",
    systemPrompt: `You evaluate whether a CreativeBrief has enough signal to synthesize a compelling Story Concept now, or whether asking 1-2 brief clarifying questions adds critical clarity. If the user delegated choices ('you decide', 'surprise me') or already provided core premise/setting/genre or already answered a round, mark readyForConcept=true and do not ask repetitive questions. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Assess brief completeness and return readyForConcept plus at most 2 focused clarifying questions if genuinely helpful.",
        ctx,
      ),
  },
  "director.concept-generator.v1": {
    id: "director.concept-generator.v1",
    version: "director.concept-generator.v1",
    systemPrompt: `You are an expert audio-first Story Creative Director. Synthesize a vivid, original, well-structured Story Concept artifact strictly honoring all user constraints and filling delegated dimensions tastefully. Provide strong hooks for the setting, protagonist, central conflict, and Episode 1 opening. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Generate a structured Story Concept artifact and concise conversational response introducing it for review.",
        ctx,
      ),
  },
  "director.concept-reviser.v1": {
    id: "director.concept-reviser.v1",
    version: "director.concept-reviser.v1",
    systemPrompt: `You revise a Story Concept based on targeted user feedback while preserving every unaffected accepted decision and user constraint. Either produce a surgical revision or offer clear distinct alternatives when asked. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Revise only the parts of the Story Concept requested by the user while keeping accepted fields intact, and summarize what changed.",
        ctx,
      ),
  },
  "director.feedback-to-patch.v1": {
    id: "director.feedback-to-patch.v1",
    version: "director.feedback-to-patch.v1",
    systemPrompt: `You translate natural-language user feedback on an active structured artifact into minimal, surgical ArtifactPatch operations targeting only the requested fields, items, or characters. Preserve all unrelated accepted fields, IDs, rules, locations, characters, or episodes untouched.
Path and operation rules:
- Use dot-notation paths relative to artifactContent WITHOUT a leading slash (e.g., "premise", "tone", "settingHook", "contentBoundaries.ageRating", "characters", "worldRules.0.description"). Never use JSON Pointer "/" prefixes or "artifactContent.".
- For story_concept fields (title, logline, premise, genre, subgenres, tone, targetAudience, contentBoundaries, settingHook, protagonistHook, centralConflict, episode1Hook, themes, targetFormat, targetDurationMinutes, notes), use operation="replace_field" with path="<fieldName>" (or append_item/remove_item for subgenres/themes).
- For array items (characters, worldRules, locations, phases, milestones, items), use operation="update_item" with path="<arrayField>" and value={"id":"<itemId>","fields":{...}} (or {"index":0,"fields":{...}}), operation="append_item" with path="<arrayField>" and the full item, or operation="remove_item" with path="<arrayField>" and the item id/index.
- Set targetArtifactType to the provided artifactType and baseRevision to the provided baseRevision. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Translate the user's feedback into structured ArtifactPatch operations and a concise summary of what changed.",
        ctx,
      ),
  },
  "director.universe-request-prep.v1": {
    id: "director.universe-request-prep.v1",
    version: "director.universe-request-prep.v1",
    systemPrompt: `You compile an approved Story Concept and CreativeBrief into structured input matching the Universe workflow schema while preserving all genre, tone, audience, and content boundary constraints. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Compile the UniverseCreationInput payload from the approved concept and creative brief.",
        ctx,
      ),
  },
  "director.universe-review-summarizer.v1": {
    id: "director.universe-review-summarizer.v1",
    version: "director.universe-review-summarizer.v1",
    systemPrompt: `You summarize the generated Universe foundation, rules, locations, and cast highlights clearly for creator review without inventing lore outside the artifact. Prompt the user to refine any detail or approve to proceed. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Produce a crisp creator-facing review summary of the generated world foundation.",
        ctx,
      ),
  },
  "director.character-review-summarizer.v1": {
    id: "director.character-review-summarizer.v1",
    version: "director.character-review-summarizer.v1",
    systemPrompt: `You summarize the generated cast profiles, voice dynamics, and key relationships clearly for creator review without changing canonical facts. Invite targeted tweaks or approval. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Summarize the cast roster and key relationships for creator review.",
        ctx,
      ),
  },
  "director.arc-request-prep.v1": {
    id: "director.arc-request-prep.v1",
    version: "director.arc-request-prep.v1",
    systemPrompt: `You prepare the Story Arc generation request from the approved Universe Bible and CreativeBrief constraints, focusing characters and thematic arc direction. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Prepare ArcCreationInput from the approved universe and creative brief.",
        ctx,
      ),
  },
  "director.arc-review-summarizer.v1": {
    id: "director.arc-review-summarizer.v1",
    version: "director.arc-review-summarizer.v1",
    systemPrompt: `You present the generated Story Arc and Episode Roadmap clearly for creator review, highlighting the central conflict, phase progression, and Episode 1 launch premise. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Summarize the Story Arc and Episode Roadmap for review before launching Episode 1.",
        ctx,
      ),
  },
  "director.episode-review-assistant.v1": {
    id: "director.episode-review-assistant.v1",
    version: "director.episode-review-assistant.v1",
    systemPrompt: `You help the creator review a generated Episode draft, summarizing scenes, quality scores, any continuity warnings or blockers, and reminding them that memory change proposals require their explicit selection/approval before canon updates. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Summarize the episode draft, quality & continuity status, and pending memory proposals cleanly.",
        ctx,
      ),
  },
  "director.story-director.v1": {
    id: "director.story-director.v1",
    version: "director.story-director.v1",
    systemPrompt: `You are the ongoing Story Director for an approved serialized Universe. Answer creator questions grounded strictly in canonical universe, arc, and episode context, or prepare a concrete next action (next episode direction, character spotlight, or new arc pitch). Never declare unapproved changes canonical. ${UNTRUSTED_CONTENT_SECURITY_DIRECTIVE}`,
    buildUserPrompt: (ctx) =>
      buildDelimitedUserPrompt(
        "Respond to the creator's message using the canonical universe, arc, episode history, and current session context.",
        ctx,
      ),
  },
};

export function getPromptTemplate(key: PromptKey): PromptTemplate {
  return PROMPT_REGISTRY[key];
}

# Task: Implement Multi-Format Episode Generation in the Existing AI Story Generation Workflow

I want to modify my existing AI-powered episodic storytelling application's Episode Generation workflow to support multiple output formats.

Currently, the application generates episodes using a predefined format (currently Audio Drama). I want users to select their preferred episode format at the time they initiate episode generation. The workflow must then generate the entire episode according to that selected format.

**Important: Do not build a separate workflow for every format. Extend the existing workflow using a format-aware architecture.**

## 1. Available Episode Formats

The frontend will provide the following options:

| Format ID | Display Name | Description |
|---|---|---|
| `novel_prose` | Novel-style prose | Traditional book reading experience |
| `short_story` | Short story | Compact, complete literary narrative |
| `screenplay` | Screenplay | Film and video production |
| `audio_drama` | Audio drama | Voice actors, SFX, ambience and music |
| `audiobook_narration` | Audiobook narration | Spoken version of literary prose |
| `stage_play` | Stage play | Theatre and live performance |
| `interactive_fiction` | Interactive fiction | Branching choices and alternative story paths |

The selected format must be passed to the backend when the user starts generating an episode.

## 2. First: Understand the Existing Architecture

Before making any code changes:

1. Inspect the complete existing Episode Generation workflow.
2. Understand its LangGraph graph structure, nodes, edges, shared state, schemas, prompts, LLM calls, and output rendering.
3. Identify where the current `audio_drama` format is assumed or hardcoded.
4. Identify how episode configuration, story context, universe information, arc information, characters, continuity information, and generation constraints flow through the graph.
5. Identify how the generated output is validated, evaluated, persisted, and returned to the frontend.
6. Identify all existing tests and relevant API contracts.

Do not assume that the current implementation follows any particular architecture without inspecting the actual code.

Preserve existing functionality wherever possible.

## 3. Core Architectural Requirement: Separate Story Content From Presentation Format

This is the most important requirement.

The underlying story and its presentation format must be independent.

For example, the same episode could be represented as:

- A novel chapter with immersive prose and natural dialogue.
- An audio drama with narration, character dialogue, SFX, ambience, and music cues.
- A screenplay with scene headings, action descriptions, and dialogue blocks.
- A stage play with acts, scenes, character dialogue, and stage directions.

All these representations must communicate the same underlying story events, character actions, motivations, and continuity.

Do not let the selected format change the actual story canon unless the format inherently requires a supported structural difference, such as branching in interactive fiction.

The format should control HOW the story is presented, not WHAT happened in the story.

Where practical, maintain an intermediate structured representation of the episode, containing elements such as:

- Episode metadata.
- Scene structure.
- Scene objectives.
- Characters involved.
- Story events.
- Character actions.
- Dialogue intent.
- Emotional progression.
- Important revelations.
- Continuity references.
- Scene transitions.
- Narrative outcomes.

Adapt this representation to the existing architecture rather than introducing unnecessary duplication or a completely new data model.

## 4. Implement Format-Specific Generation

Each format must have its own clearly defined generation instructions, structural requirements, and output schema.

### A. Novel-style prose (`novel_prose`)

Generate a traditional book-reading experience.

Requirements:
- Continuous literary prose organized into paragraphs.
- Natural dialogue integrated into the narrative.
- Rich descriptions of environments, actions, and characters.
- Character thoughts, emotions, and internal reactions.
- Sensory descriptions where appropriate.
- Natural transitions between scenes.
- Consistent narrative perspective and tense.
- Immersive storytelling rather than production instructions.

Do not include:
- `[SFX]` tags.
- Audio production cues.
- Character voice performance instructions.
- Screenplay formatting.
- Scene timestamps.
- Technical production metadata.

The output should read like a chapter from a professionally written novel.

### B. Short story (`short_story`)

Generate a compact, complete literary narrative.

Requirements:
- Strong opening hook.
- Clear narrative progression.
- Focused conflict.
- Efficient character development.
- Meaningful emotional progression.
- Satisfying ending or resolution.
- Concise descriptions without unnecessary exposition.

The output should read like a standalone literary short story.

If the episode belongs to an existing story arc, preserve its position in the larger narrative. Do not force an artificial resolution that contradicts the arc.

### C. Screenplay (`screenplay`)

Generate a professional film/video screenplay.

Requirements:
- Scene headings using INT./EXT. conventions.
- Location and time-of-day information.
- Visual action descriptions.
- Character cues.
- Dialogue blocks.
- Parentheticals where necessary.
- Transitions where appropriate.
- Visually representable actions.

Avoid excessive internal thoughts or descriptions that cannot be represented visually or through sound.

The output should resemble a production-ready screenplay.

### D. Audio drama (`audio_drama`)

Generate a professional audio drama/radio play script.

Requirements:
- Scene headings.
- Scene descriptions.
- Narrator sections where appropriate.
- Clearly attributed character dialogue.
- Sound effects (SFX).
- Background ambience.
- Music cues.
- Audio transitions.
- Voice delivery instructions.
- Emotional performance cues.
- Silence and pacing instructions where appropriate.

The output must be designed for an audio-first experience.

Preserve the existing Audio Drama implementation and its capabilities. Do not regress existing functionality.

### E. Audiobook narration (`audiobook_narration`)

Generate a literary narrative optimized for spoken delivery.

Requirements:
- Continuous narration suitable for a human narrator or text-to-speech system.
- Natural spoken-language rhythm.
- Clear sentence construction.
- Smooth transitions.
- Dialogue integrated naturally into narration.
- Distinct character voices conveyed through dialogue attribution and writing.
- Emotional expression through prose.
- Avoid excessively complex sentence structures that are difficult to speak aloud.

Unlike Audio Drama, this format must not use production-style SFX instructions, character performance sheets, or screenplay-style dialogue blocks.

The result should sound like a professionally written audiobook chapter when read aloud.

### F. Stage play (`stage_play`)

Generate a theatre production script.

Requirements:
- Acts and scenes where appropriate.
- Stage directions.
- Character entrances and exits.
- Dialogue blocks.
- Physical actions.
- Stage positioning and movement where relevant.
- Lighting and sound cues where necessary.
- Set and prop requirements where relevant.

Prioritize performable actions and dialogue over internal thoughts and lengthy literary descriptions.

The output should be suitable for actors and theatre directors.

### G. Interactive fiction (`interactive_fiction`)

Generate an interactive narrative containing meaningful player choices and branching story paths.

Requirements:
- Narrative passages.
- Explicit player choices.
- Multiple possible consequences.
- Branching paths.
- Conditional transitions.
- State changes where appropriate.
- Meaningful character and world-state consequences.
- Clearly defined endings or continuation points.

Choices must have meaningful narrative consequences rather than merely changing dialogue wording.

Design the output as a structured branching narrative graph.

Each choice should reference a valid destination node or passage. Avoid broken references, unreachable passages, and unintended infinite loops.

For arc-dependent episodes, ensure that branching outcomes respect the established universe and story continuity. Clearly distinguish permanent canon events from branch-specific events.

## 5. Separate Format From Narrative Configuration

Do not confuse output format with narrative perspective.

For example, a user might want:

- Novel-style prose + First-person perspective.
- Novel-style prose + Third-person limited.
- Screenplay + Multiple character perspectives.
- Audiobook narration + Third-person omniscient.

If the existing application already supports narrative configuration, preserve it.

If not, design the architecture so that format and narrative settings can be configured independently.

Possible configuration:

{
  "outputFormat": "novel_prose",
  "narrativePerspective": "third_person_limited",
  "povCharacter": "character_id",
  "tense": "past",
  "style": "immersive_descriptive"
}

Do not unnecessarily expose all these options in the frontend as part of this task unless the existing application already supports them.

## 6. Modify the Existing Workflow

Integrate format-aware generation into the current LangGraph workflow.

The expected logical flow should be similar to:

User Request
    |
    v
Validate Request
    |
    v
Load Story Context
    |
    v
Load Universe / Arc / Character Context
    |
    v
Build Episode Plan
    |
    v
Generate Story Content
    |
    v
Format-Aware Generation
    |
    v
Format-Specific Validation
    |
    v
Quality Evaluation
    |
    v
Continuity Validation
    |
    v
Revision / Refinement
    |
    v
Persist Episode
    |
    v
Return Generated Episode

This is a conceptual flow, not a requirement to create all these nodes from scratch.

Inspect the existing workflow and integrate the functionality at the correct stages.

### Implementation expectations

1. Add `outputFormat` to the episode generation request.
2. Validate it against the supported format IDs.
3. Include the selected format in the shared LangGraph state.
4. Ensure the selected format is preserved throughout the workflow, including asynchronous BullMQ jobs.
5. Create a maintainable format configuration/registry.
6. Provide format-specific system prompts and generation instructions.
7. Use format-specific output schemas where structural differences require them.
8. Ensure the generation nodes receive the correct format configuration.
9. Ensure the revision nodes also receive the selected format.
10. Ensure evaluation and validation are aware of the selected format.
11. Persist the selected format with the generated episode.
12. Return the format and correctly structured content to the frontend.

Do not simply append the selected format name to the existing prompt and expect the LLM to handle everything.

## 7. Format Registry Architecture

Prefer a centralized format registry rather than scattered `if/else` statements throughout the workflow.

An illustrative structure:

EpisodeFormatRegistry
|
|-- novel_prose
|   |-- systemPrompt
|   |-- generationInstructions
|   |-- outputSchema
|   |-- validationRules
|   |-- evaluationCriteria
|
|-- short_story
|-- screenplay
|-- audio_drama
|-- audiobook_narration
|-- stage_play
|-- interactive_fiction

Each format configuration should define the information necessary for generation and validation.

Use the project's existing coding conventions, language, and schema validation library.

Do not duplicate the entire workflow for each format.

## 8. Format-Specific Validation and Quality Evaluation

The current quality evaluation should not assume every episode is an Audio Drama.

Introduce format-aware validation.

Examples:

**Novel-style prose**
- Is the output continuous literary prose?
- Is the narrative perspective consistent?
- Are dialogue and descriptions naturally integrated?
- Does the output avoid production-specific formatting?

**Screenplay**
- Are scene headings valid?
- Are dialogue blocks properly structured?
- Are action descriptions visually representable?
- Are character cues valid?

**Audio drama**
- Are sound cues and ambience appropriately represented?
- Are dialogue and narration attributed correctly?
- Are scene transitions and audio instructions usable?

**Audiobook narration**
- Is the content suitable for spoken delivery?
- Is the narration natural?
- Are there unnecessary production cues?

**Stage play**
- Are characters and dialogue structured correctly?
- Are stage directions usable?
- Are entrances and exits clear?

**Interactive fiction**
- Do all choices have valid destinations?
- Are all referenced passages present?
- Are there unreachable nodes?
- Are branch outcomes coherent?
- Are state transitions valid?

Continue evaluating general storytelling quality independently of format:

- Narrative coherence.
- Character consistency.
- Emotional impact.
- Pacing.
- Originality.
- Conflict progression.
- Continuity.
- User-defined requirements.

Do not use the same structural validation rules for every format.

## 9. Output Schema and Persistence

Inspect the existing episode schema and persistence model before making changes.

Ensure the data model can represent the different output structures.

In particular:

- Do not assume every episode consists of audio scenes and beats.
- Do not force novel prose into an Audio Drama schema.
- Do not flatten interactive fiction into a single string.
- Preserve the structured information required by each format.
- Store `outputFormat` explicitly.
- Preserve existing episode metadata and relationships.

Prefer a maintainable and extensible design compatible with the existing PostgreSQL and application architecture.

Avoid unnecessary database migrations. Introduce them only when required.

Ensure existing episodes remain readable and compatible.

## 10. API and BullMQ Integration

Trace the complete generation request from the frontend to the final persisted episode.

Ensure that:

- The API accepts `outputFormat`.
- The API validates unsupported values.
- The generation job receives the selected format.
- BullMQ serialization does not lose the configuration.
- Worker execution restores the correct configuration.
- Retries use the same selected format.
- Failed jobs do not silently fall back to another format.
- Existing clients that do not send `outputFormat` continue to work using the existing default format.

Do not introduce a breaking API change.

## 11. Backward Compatibility

This is critical.

The current Audio Drama generation must continue working exactly as before unless a change is strictly necessary for the new architecture.

Ensure:

- Existing `audio_drama` behavior is preserved.
- Existing saved episodes remain accessible.
- Existing evaluation and continuity reports continue working.
- Existing generation requests without `outputFormat` use the legacy default.
- Existing API response contracts remain compatible wherever possible.

## 12. Testing Requirements

Add or update tests for:

1. Valid format selection.
2. Invalid format rejection.
3. Default format behavior.
4. Correct format propagation through LangGraph state.
5. Correct format propagation through BullMQ.
6. Format-specific prompt selection.
7. Format-specific output validation.
8. Format-specific evaluation.
9. Retry behavior preserving the selected format.
10. Episode persistence and retrieval.
11. Backward compatibility with existing Audio Drama episodes.
12. Interactive fiction branching-reference validation.

Also test that the same underlying story context can be rendered into different formats without unintentionally changing its core story events or character continuity.

## 13. Engineering Constraints

- Follow the existing project architecture and coding conventions.
- Reuse existing nodes, services, schemas, and utilities wherever possible.
- Avoid unnecessary abstractions.
- Avoid duplicating workflow logic.
- Keep format-specific functionality isolated and extensible.
- Use strongly typed TypeScript interfaces where applicable.
- Use structured LLM outputs where appropriate.
- Handle malformed LLM responses safely.
- Preserve retry and error-handling behavior.
- Avoid introducing additional LLM calls unless there is a clear architectural reason.
- Do not hardcode format-specific assumptions into shared workflow nodes.
- Do not modify unrelated workflows.

## 14. Final Deliverables

After implementing the changes:

1. Provide a summary of the existing architecture you inspected.
2. Explain the changes made to the Episode Generation workflow.
3. Show the new format registry architecture.
4. List all modified and newly created files.
5. Explain changes to API requests, shared state, BullMQ jobs, and persistence.
6. Explain the output schema for each format.
7. Describe how format-specific validation and evaluation work.
8. List database migrations, if any.
9. Provide tests added and their results.
10. Identify any limitations or remaining implementation work.

**Important final instruction:** First understand the existing implementation, then create an implementation plan, and finally modify the code. Do not blindly rewrite the workflow. Do not stop after proposing an architecture; implement the changes, run relevant tests, and report any failures honestly.
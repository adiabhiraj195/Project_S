# Project S --- End-to-End Implementation Specification

> **Purpose:** This document is the source of truth for an AI coding
> agent implementing Project S. Read it completely before changing code.
> Implement the system in the ordered phases and prompts at the end. Do
> not skip ahead, invent conflicting requirements, or leave placeholder
> implementations for core functionality.

**Document status:** Initial implementation specification\
**Product:** AI-powered fictional-universe and episodic-story generation
platform\
**Initial delivery:** Audio-first story creation and listening
experience\
**Primary stack:** TypeScript, Node.js, Express, PostgreSQL, Prisma,
Redis, BullMQ, LangChain, LangGraph\
**Architecture:** Modular monolith with asynchronous workers\
**Primary engineering priorities:** Correctness, continuity,
recoverability, inspectability, testability, and maintainability

------------------------------------------------------------------------

# 0. Instructions to the AI Coding Agent

## 0.1 Your role

Act as a senior full-stack engineer and AI workflow architect. Build a
production-minded application from this specification. You are
responsible for:

-   Designing and implementing the backend, database, queues, AI
    workflows, frontend, tests, local development environment, and
    documentation.
-   Keeping domain logic independent from HTTP, database, queue, and LLM
    implementation details.
-   Using strict TypeScript and runtime validation at all external
    boundaries.
-   Implementing real working functionality. Do not fake AI responses,
    continuity checks, queue execution, authentication, or persistence.
-   Keeping the application runnable after every implementation phase.
-   Writing migrations, tests, seed data, and setup instructions as
    features are implemented.
-   Recording assumptions and unresolved decisions in
    `docs/DECISIONS.md`. Do not silently make product-changing
    assumptions.

## 0.2 Repository discovery before implementation

Before writing code:

1.  Inspect the existing repository, package manager, scripts,
    conventions, and installed dependencies.
2.  Preserve existing working code unless it conflicts with this
    specification.
3.  If the repository is empty, initialize the project using the
    architecture below.
4.  Create `IMPLEMENTATION.md` from this specification if it is not
    already present, or retain the supplied file as-is.
5.  Create `docs/IMPLEMENTATION_STATUS.md` with each phase, task,
    status, and relevant test command.
6.  Create `docs/DECISIONS.md` for decisions not explicitly fixed here.
7.  Do not overwrite user files or secrets.
8.  Do not claim a phase is complete until its acceptance criteria and
    tests pass.

## 0.3 Non-negotiable engineering rules

-   Use TypeScript in strict mode.
-   Use Zod for runtime validation of API inputs, LLM structured
    outputs, workflow inputs, and persisted JSON boundaries.
-   Use PostgreSQL as the canonical source of truth.
-   Use Prisma for relational persistence and migrations.
-   Use `pgvector` only for semantic retrieval. Vector search is an
    index, not the canonical record store.
-   Use Redis + BullMQ for asynchronous jobs, scheduling, retries, and
    worker concurrency.
-   Use LangGraph for stateful AI workflow orchestration, branching,
    checkpointing, and resumability.
-   Use LangChain for model integrations, prompts, structured output,
    embeddings, and retrieval adapters where useful.
-   Never use BullMQ as a replacement for LangGraph checkpointing.
-   Never use LangGraph as a replacement for job scheduling and queue
    lifecycle management.
-   Keep provider-specific LLM code behind interfaces.
-   Never hardcode API keys or credentials.
-   Never allow an LLM to directly mutate canonical universe state.
-   Never treat generated story text as canonical facts without
    extraction, validation, and approval.
-   Keep actual world truth, character knowledge, and audience knowledge
    separate.
-   Preserve immutable episode versions and generation-run records.
-   Use transactions for canonical approval and state changes.
-   Use an outbox/retry mechanism for side effects such as
    embedding/index updates.
-   All important asynchronous operations must be idempotent.
-   Do not put business logic in Express controllers.
-   Do not create microservices for the initial release. Use a modular
    monolith with separate API and worker processes.
-   Do not add a new infrastructure dependency without documenting why
    it is needed.
-   Do not expose internal stack traces, prompts, secrets, or provider
    errors to API clients.
-   Add structured logs and correlation IDs.
-   Use pagination for list endpoints.
-   Add authorization checks to every resource-specific endpoint.
-   Prefer explicit domain services and typed interfaces over generic
    abstractions.

## 0.4 How to execute the prompt sequence

The prompts in Section 20 are intended to be sent to an AI code editor
one at a time, in order.

For each prompt:

1.  Read the relevant sections of this file.
2.  Inspect the current repository and the implementation status.
3.  Implement only the requested phase and necessary dependencies.
4.  Run formatting, linting, type checking, tests, and migrations as
    applicable.
5.  Fix failures before proceeding.
6.  Update `docs/IMPLEMENTATION_STATUS.md`.
7.  Summarize changed files, architectural decisions, commands run, test
    results, and remaining issues.
8.  Do not move to the next phase automatically unless explicitly
    instructed.

------------------------------------------------------------------------

# 1. Product Overview

## 1.1 Product vision

Project S is a platform for creating fictional universes and generating
many coherent, entertaining stories within those universes.

A user creates a **Universe** containing its world, rules, locations,
characters, history, relationships, and central mysteries. The user can
create multiple **Story Arcs** within that universe. Each arc contains
an ordered roadmap of **Episodes**. Episodes can be standalone or
dependent on the current arc.

The initial product is audio-first. It creates stories suitable for
narration, dialogue, character voices, and sound design. The internal
representation must also support prose, screenplay, dialogue-heavy
narration, audio drama, and future video/animation prompt generation.

The application is not merely a one-shot story generator. It is a
continuity-aware story production system with explicit memory,
versioning, human approval, and repeatable generation workflows.

## 1.2 Product hierarchy

``` text
User
 └── Universe
      ├── World Bible
      ├── World Rules
      ├── Locations
      ├── Characters
      ├── Character Relationships
      ├── Universe Memory
      └── Story Arcs
           ├── Arc A
           │    ├── Arc Premise and Narrative Plan
           │    ├── Episode Roadmap
           │    ├── Narrative Memory
           │    └── Episodes
           │         ├── Episode 1
           │         ├── Episode 2
           │         └── Episode N
           └── Arc B
                └── ...
```

Rules:

-   One universe can contain many story arcs.
-   One story arc belongs to exactly one universe.
-   One episode belongs to exactly one universe and may belong to one
    story arc.
-   A standalone episode may have no arc.
-   Arc-dependent episodes must belong to an arc and follow its
    narrative state.
-   Universe facts are shared across arcs.
-   Arc progress is scoped to its arc.
-   Character facts can be universe-wide, arc-specific, or temporary to
    an episode.
-   A change in one arc must not silently alter another arc's narrative
    state.
-   A change intended to be universe-wide must be explicitly classified
    and approved as such.

## 1.3 Core user journeys

### Journey A --- Create a universe

1.  User enters a concept, genre, tone, audience, content boundaries,
    and optional inspiration.
2.  System generates a structured universe bible.
3.  System generates world rules, locations, factions, characters, and
    initial relationships.
4.  System validates consistency and completeness.
5.  User reviews, edits, accepts, or regenerates sections.
6.  Approved content becomes the universe's canonical baseline.

### Journey B --- Create a story arc

1.  User selects a universe.
2.  User describes the desired arc, theme, conflict, tone, approximate
    length, and character focus.
3.  System retrieves the approved universe bible and relevant character
    state.
4.  System creates an arc plan, character journeys, major milestones,
    plot threads, and episode roadmap.
5.  System validates the roadmap against world rules and existing canon.
6.  User reviews and approves the arc plan.
7.  Approved arc plan becomes the arc's canonical plan.

### Journey C --- Generate an episode manually

1.  User selects a universe and optionally a story arc.
2.  User supplies episode preferences: duration, format, focus
    characters, optional premise, and constraints.
3.  System retrieves relevant universe, character, relationship,
    narrative, and episode memories.
4.  System plans the episode and its scenes.
5.  System writes the episode in a structured representation.
6.  System evaluates quality and checks continuity.
7.  System extracts proposed canonical changes separately from the
    writer.
8.  User reviews the story and proposed changes.
9.  User can edit, regenerate, accept, or reject.
10. Accepted episode version is published. Approved proposed changes are
    applied transactionally to canonical state.

### Journey D --- Generate the next episode automatically

1.  User enables automatic continuation for an arc.
2.  System finds the next eligible roadmap item.
3.  System creates a generation job using the same episode pipeline.
4.  System does not publish or mutate canon without the configured
    approval policy.
5.  User receives a notification/in-app status when generation completes
    or needs review.
6.  After approval, the next eligible episode can be scheduled or
    generated according to the user's settings.

### Journey E --- Listen to an episode

1.  User opens a published episode.
2.  Reader displays scenes, narration, dialogue, and speaker labels.
3.  User can listen using generated or configured text-to-speech.
4.  Playback position can be saved.
5.  The first release may support browser-native playback or a pluggable
    TTS provider. Keep the TTS integration behind an interface.

------------------------------------------------------------------------

# 2. Scope and Release Boundaries

## 2.1 MVP scope

Implement:

-   User registration, login, logout, and session/token handling.
-   User-owned universes and resource authorization.
-   Universe creation workflow and review/approval.
-   World bible, world rules, locations, characters, factions if needed,
    and relationships.
-   Story arc creation workflow and review/approval.
-   Episode roadmap and progress tracking.
-   Episode generation workflow.
-   Standalone and arc-dependent episodes.
-   Four output formats:
    -   Prose story.
    -   Screenplay.
    -   Dialogue-heavy narration script.
    -   Audio drama script.
-   5--10 minute default episode duration, configurable by user.
-   Manual generation and automatic next-episode generation.
-   Story quality evaluation and continuity validation.
-   Separate memory extraction and proposed changes.
-   Human approval for canonical changes.
-   Episode versions and immutable published snapshots.
-   Story Memory and Continuity Engine.
-   Background job processing, retries, job status, and resumability.
-   Basic dashboard, universe/arc/episode management, episode reader,
    and review UI.
-   Tests, seed data, Docker-based local infrastructure, and developer
    documentation.

## 2.2 Explicitly future scope

Do not implement full video generation in the MVP. Prepare the internal
scene representation for it.

Future extensions:

-   Video prompt generation from scene representation.
-   Animated-video prompt generation.
-   Image generation for characters, locations, and scenes.
-   Advanced TTS with per-character voices.
-   Music and sound effect generation.
-   Collaborative editing and multi-user universe teams.
-   Public sharing, discovery, subscriptions, and monetization.
-   Multiple LLM providers with user-selectable model routing.
-   Advanced analytics and generation cost dashboards.

Do not let future scope complicate the MVP unnecessarily. Use extension
points only where they provide clear value.

------------------------------------------------------------------------

# 3. Functional Requirements

## 3.1 Universe management

A universe must contain:

-   Name and short description.
-   Core premise.
-   Genre and subgenres.
-   Tone and emotional palette.
-   Target audience / age suitability.
-   Content boundaries and exclusions.
-   World overview.
-   Geography and important locations.
-   History and timeline.
-   Society, culture, politics, institutions, and factions where
    relevant.
-   World rules: possible, impossible, limited, costly, and unknown.
-   Power or technology systems and limitations where relevant.
-   Central conflicts and mysteries.
-   Characters and relationships.
-   Canon status and version.

Universe workflow output must be structured JSON validated against a Zod
schema. It must not return only a large prose blob.

The universe editor must allow users to edit generated sections before
approval. Approval creates or updates canonical records. Rejected drafts
must not overwrite approved records.

## 3.2 Characters

Character profile fields should include, where applicable:

-   Stable ID and display name.
-   Aliases.
-   Role in the universe.
-   Age or age range.
-   Occupation.
-   Physical appearance.
-   Voice description for narration.
-   Personality traits.
-   Motivations.
-   Goals.
-   Fears.
-   Weaknesses and limitations.
-   Skills and abilities.
-   Secrets.
-   Backstory.
-   Values and beliefs.
-   Character arc intentions.
-   Current canonical state.
-   Status (active, missing, dead, unknown, retired, etc.).

Not every field must be populated for every character. Validate required
core fields and allow optional fields.

Character identity must be stable. Do not use display names as foreign
keys.

## 3.3 Character relationships

Store relationships independently from character descriptions.

Relationship record should include:

-   Source character.
-   Target character.
-   Relationship type.
-   Description.
-   Trust level or qualitative trust state.
-   Current status.
-   History / transition events.
-   Scope: universe-wide or arc-specific.
-   Validity/version information.

Examples of transitions: strangers → allies, allies → rivals, enemies →
uneasy alliance, trusted partner → betrayal.

Do not overwrite relationship history. Add a transition record and
update the current projection after approval.

## 3.4 Story arcs

An arc should include:

-   Name and synopsis.
-   Central conflict.
-   Theme.
-   Tone.
-   Stakes.
-   Main mystery or dramatic question.
-   Primary and secondary antagonists.
-   Character journeys.
-   Major revelations.
-   Beginning, middle, and end states.
-   Planned milestones.
-   Unresolved plot threads.
-   Episode roadmap.
-   Arc status (draft, approved, active, paused, completed, archived).
-   Version.

An arc may have phases, acts, or seasons. Model these flexibly; do not
assume every arc has exactly three acts.

## 3.5 Episode roadmap

Each roadmap item should define:

-   Sequence number.
-   Working title.
-   Short premise.
-   Narrative objective.
-   Required setup.
-   Expected payoff.
-   Characters involved.
-   Plot threads affected.
-   Dependencies on earlier episodes or milestones.
-   Expected character development.
-   Intended ending type (closure, reveal, cliffhanger, emotional
    resolution, transition, etc.).
-   Estimated duration.
-   Status (planned, ready, generating, review, approved, published,
    skipped).

The roadmap should guide episodes without dictating every scene or line
of dialogue. The episode writer must have creative room within the
approved constraints.

## 3.6 Episodes

Episode fields:

-   Universe.
-   Optional arc.
-   Roadmap item if arc-dependent.
-   Title.
-   Synopsis.
-   Duration target.
-   Output format.
-   Episode type: standalone or arc-dependent.
-   Status.
-   Structured scenes.
-   Rendered output.
-   Version history.
-   Generation run.
-   Quality evaluation.
-   Continuity report.
-   Proposed memory changes.
-   Publication state.

Episode generation must be deterministic in structure even when the
creative content varies. Use schemas and explicit workflow stages.

## 3.7 Output formats

The same canonical scene representation should be rendered into:

### Prose story

-   Natural narrative prose.
-   Dialogue embedded with clear speaker attribution.
-   Scene breaks where useful.

### Screenplay

-   Scene headings.
-   Action lines.
-   Character cues.
-   Dialogue.
-   Parentheticals only when useful.
-   Transitions where appropriate.

### Dialogue-heavy narration script

-   Narrator segments.
-   Clearly attributed dialogue.
-   Emotion/delivery hints.
-   Audio-friendly sentence length.

### Audio drama script

-   Scene headings.
-   Narrator lines where needed.
-   Character dialogue and delivery.
-   Sound effects.
-   Ambience.
-   Music cues where relevant.
-   Explicit speaker IDs for voice assignment.

Never lose the structured scenes after rendering. The structured
representation is the source for all formats.

## 3.8 Episode duration and word count

Default duration: 5--10 minutes. Make duration configurable.

Use a configurable narration words-per-minute value, initially 135--155
WPM. Default to 145 WPM unless the user chooses otherwise.

Compute a target word count:

`targetWordCount = durationMinutes * narrationWordsPerMinute`

Use a tolerance band (default ±10%) and store target/minimum/maximum
values in the generation run. Evaluate the final rendered narration
text, not raw JSON length.

Do not pad with repetitive text to hit a word count. If the story is too
short, improve scene development, meaningful interaction, or emotional
beats.

------------------------------------------------------------------------

# 4. Storytelling Quality Requirements

## 4.1 Narrative structure

A typical episode may use:

1.  Hook.
2.  Setup.
3.  Inciting incident.
4.  Escalation.
5.  Emotional turn.
6.  Payoff.
7.  Ending beat.

This is a guide, not a rigid template. Episodes may begin quietly, end
with closure, or use other structures when appropriate.

## 4.2 Writing requirements

Stories should:

-   Be engaging and emotionally meaningful.
-   Use strong, distinct dialogue.
-   Give characters recognizable voices.
-   Make scenes easy to visualize.
-   Avoid generic summaries in place of dramatized scenes.
-   Show character reactions and consequences.
-   Maintain pacing appropriate to the target duration.
-   Avoid exposition dumps.
-   Respect the approved tone, audience, and content boundaries.
-   Avoid unnecessary cliffhangers.
-   Provide meaningful episode-level satisfaction even when part of a
    larger arc.

## 4.3 Structured scene representation

Use a versioned JSON schema similar to:

``` json
{
  "schemaVersion": 1,
  "episodeTitle": "The Last Signal",
  "format": "audio_drama",
  "scenes": [
    {
      "id": "scene_001",
      "sequence": 1,
      "heading": "EXT. ABANDONED RAILWAY STATION — NIGHT",
      "locationId": "location-id",
      "time": "night",
      "mood": "suspenseful",
      "visualDescription": "Rain moves through the broken roof...",
      "charactersPresent": ["character-id-1", "character-id-2"],
      "beats": [
        {
          "id": "beat_001",
          "type": "action",
          "description": "Mira steps toward the flickering signal."
        },
        {
          "id": "beat_002",
          "type": "dialogue",
          "speakerCharacterId": "character-id-1",
          "delivery": "quiet, restrained",
          "text": "You said nobody could hear it."
        },
        {
          "id": "beat_003",
          "type": "sound",
          "soundCue": "A distant metallic knock echoes."
        }
      ],
      "soundDesign": ["Heavy rain", "Distant train horn"],
      "transition": "hard_cut"
    }
  ]
}
```

This is illustrative. Define and version a proper Zod schema. IDs must
be valid and stable within a version. Dialogue speaker IDs must refer to
known characters or an explicitly permitted narrator/system voice.

Future video support should be possible using scene location, visual
description, character presence, actions, camera/framing suggestions,
and scene transitions. Do not require camera instructions for every MVP
scene.

------------------------------------------------------------------------

# 5. Canonical State, Proposed State, and Knowledge Model

This is one of the most important parts of the product.

## 5.1 Canonical state

Canonical state is the approved truth of the universe.

It includes:

-   Approved world rules.
-   Approved locations and history.
-   Approved character profiles and state.
-   Approved relationship states.
-   Approved universe-wide events.
-   Approved arc plans and milestones.
-   Published episode versions.
-   Approved plot-thread changes.

Canonical state can only be changed through explicit user approval or a
clearly configured trusted action. AI workflow nodes must never write
directly to it.

## 5.2 Proposed state

Proposed state contains AI-generated candidate changes:

-   New events.
-   Character changes.
-   Relationship transitions.
-   New facts about locations or factions.
-   Revealed secrets.
-   Plot-thread changes.
-   New characters or entities.
-   Possible world-rule additions or exceptions.

Each proposal must include:

-   Type.
-   Scope.
-   Target entity.
-   Proposed value/change.
-   Evidence from the generated episode (scene/beat references).
-   Rationale.
-   Confidence.
-   Potential conflicts.
-   Whether user approval is required.
-   Proposed status (pending, approved, rejected, edited, superseded).

A proposal is not canon until approved.

## 5.3 Three layers of narrative knowledge

Never conflate:

1.  **World truth:** What actually happened in the fictional world.
2.  **Character knowledge:** What each character knows, believes,
    suspects, or misunderstands.
3.  **Audience knowledge:** What the audience has been shown or told.

Example: Character A secretly betrayed Character B. The world truth
records the betrayal. Character B may not know it. Character C may
suspect it. The audience may have witnessed it.

Knowledge records should support: - Subject character. - Fact/event
reference. - Knowledge state: knows, suspects, believes, disbelieves,
forgot, was told. - Source: witnessed, told by another character,
inferred, document/evidence. - Confidence or certainty. - Scope and
timestamp/episode. - Whether the knowledge is current.

This model is essential for mysteries, secrets, dramatic irony,
unreliable narrators, and suspense.

## 5.4 Event scope

Every extracted event must be classified:

-   `UNIVERSE`: shared canonical event affecting the universe.
-   `ARC`: event relevant only to a specific arc's narrative state.
-   `EPISODE`: local event that need not persist beyond the episode.
-   `CHARACTER`: state/knowledge change for a character.
-   `PROPOSED`: scope is uncertain and requires user decision.

An event in Arc A must not silently change Arc B. Universe-wide changes
require explicit scope and approval.

------------------------------------------------------------------------

# 6. Story Memory and Continuity Engine

The Story Memory and Continuity Engine is a shared subsystem used by all
three generation workflows. It is not a fourth content-generation
workflow.

## 6.1 Memory layers

### Universe Memory

-   World rules.
-   Geography and locations.
-   History and timeline.
-   Society, culture, politics.
-   Power/technology systems.
-   Canonical events.
-   Global mysteries and facts.

### Character Memory

-   Identity and stable traits.
-   Backstory and motivations.
-   Current state.
-   Skills, limitations, injuries, possessions where relevant.
-   Secrets.
-   Relationships.
-   Character development.
-   Knowledge and beliefs.

### Narrative Memory

-   Current arc position.
-   Completed milestones.
-   Upcoming milestones.
-   Active plot threads.
-   Resolved plot threads.
-   Unresolved mysteries.
-   Planned developments.
-   Character journeys and current beats.

### Episode Memory

-   Episode summary.
-   Events.
-   Character appearances.
-   Character knowledge changes.
-   Physical changes.
-   Relationship changes.
-   Consequences.
-   Introduced entities and locations.
-   Open questions and hooks.

## 6.2 Canonical database versus semantic index

PostgreSQL is the source of truth.

Store structured records and relational references in PostgreSQL. Use
`pgvector` for semantic search over selected memory documents,
summaries, world descriptions, character descriptions, and event
descriptions.

Do not store the only copy of a fact in a vector database.

Each vector record must reference its canonical source record and
version. It must support deletion, reindexing, and stale-index
detection.

## 6.3 Retrieval before episode generation

Retrieve relevant context based on:

1.  Universe rules and relevant world facts.
2.  Characters involved.
3.  Current relationship states.
4.  Relevant historical events.
5.  Character knowledge states.
6.  Previous episode summaries when relevant.
7.  Current arc milestone and roadmap item.
8.  Active plot threads and unresolved mysteries.
9.  Similar memories discovered semantically.
10. User-provided episode constraints.

Do not retrieve only the last N episodes. Use structured filters plus
semantic relevance and recency where appropriate.

The retrieval service must return: - Selected memory records. - Source
IDs and versions. - Relevance scores where available. - Why each record
was selected. - Token-budget estimate. - Any conflicts or missing
required context.

## 6.4 Continuity validation

Validate generated episodes against:

-   World rules.
-   Character identity and stable traits.
-   Character capabilities and limitations.
-   Current physical state.
-   Character relationships.
-   Character knowledge.
-   Audience knowledge constraints where specified.
-   Timeline and location consistency.
-   Previously established facts.
-   Arc roadmap dependencies.
-   Plot-thread status.
-   Death, disappearance, or other irreversible events.
-   Content boundaries.

Continuity results must include evidence. Avoid generic "looks
consistent" outputs.

Separate deterministic checks from LLM-based checks:

**Deterministic checks** - Referenced character IDs exist. - Referenced
location IDs exist. - Dialogue speakers are valid. - Required fields
exist. - Sequence numbers are unique and ordered. - Episode/arc
ownership is valid. - Explicit hard rules are not contradicted where a
deterministic rule exists. - No duplicate canonical event is applied. -
No invalid state transition is accepted.

**LLM-assisted checks** - Character voice consistency. - Plausibility of
motivation. - Contradictions in prose. - Timeline plausibility when
expressed in natural language. - Whether a reveal violates intended
audience knowledge. - Whether the episode fulfills its roadmap
objective.

LLM findings must cite scene/beat evidence and classify severity:
`blocker`, `warning`, or `suggestion`.

------------------------------------------------------------------------

# 7. AI Workflows

Implement three top-level LangGraph workflows. Shared retrieval,
validation, and memory services are reusable modules.

## 7.1 Workflow 1 --- Universe Creation

### Input

-   User ID.
-   Universe concept.
-   Name (optional).
-   Genre.
-   Tone.
-   Audience.
-   Content boundaries.
-   Optional inspiration/reference notes.
-   Optional generation preferences.

### Graph stages

1.  `validateRequest`
    -   Validate input with Zod.
    -   Normalize fields.
    -   Reject invalid or unsupported values.
2.  `buildWorldConcept`
    -   Generate world premise and overview.
3.  `generateWorldSystems`
    -   Generate geography, history, society, factions, technology/magic
        systems, and limitations as relevant.
4.  `generateWorldRules`
    -   Produce explicit rules with categories, constraints, and
        examples.
5.  `generateCharacters`
    -   Generate initial characters with stable temporary IDs.
6.  `generateRelationships`
    -   Generate relationship graph independently from character
        descriptions.
7.  `assembleUniverseBible`
    -   Assemble all sections into a single typed draft.
8.  `validateUniverse`
    -   Run deterministic schema/reference checks and LLM consistency
        evaluation.
9.  `reviseUniverse`
    -   Revise only failed sections, with a bounded retry count (default
        max 2).
10. `saveUniverseDraft`

-   Persist draft and generation run. Do not mark canonical/approved.

11. `awaitHumanReview`

-   Workflow pauses for review where supported, or persists a
    review-required status and resumes through an API command.

12. `approveUniverse`

-   On approval, transactionally create/update canonical records and
    version.

13. `indexUniverseMemory`

-   Enqueue memory indexing through outbox/worker. Do not fail approval
    because an embedding provider is temporarily unavailable.

### Output

-   Universe draft.
-   Validation report.
-   Generation metadata.
-   Approval state.
-   Canonical universe when approved.

## 7.2 Workflow 2 --- Story Arc Generation

### Input

-   User ID.
-   Universe ID.
-   Arc preferences and concept.
-   Optional target episode count or approximate arc length.
-   Optional focus characters.
-   Optional constraints.

### Graph stages

1.  `validateRequest`.
2.  `loadCanonicalUniverse`.
3.  `retrieveArcContext`.
4.  `planArcPremise`.
5.  `planCharacterJourneys`.
6.  `planConflictsAndMysteries`.
7.  `planMilestones`.
8.  `generateEpisodeRoadmap`.
9.  `validateArcConsistency`.
10. `reviseArcPlan` with bounded retries.
11. `saveArcDraft`.
12. `awaitHumanReview`.
13. `approveArc`.
14. `indexArcMemory`.

### Output

-   Arc draft and version.
-   Character journeys.
-   Milestones and plot threads.
-   Ordered episode roadmap.
-   Validation report.
-   Approval state.

Arc generation must not mutate universe-wide character state or canon.
It may create arc-scoped proposed narrative state.

## 7.3 Workflow 3 --- Episode Generation

### Input

-   User ID.
-   Universe ID.
-   Optional arc ID.
-   Optional roadmap item ID.
-   Episode type: `standalone` or `arc_dependent`.
-   Duration.
-   Output format.
-   User prompt/instructions.
-   Focus characters.
-   Optional ending preference.
-   Content constraints.
-   Generation settings.

### Graph stages

1.  `validateRequest`
    -   Validate ownership, arc/roadmap relationships, duration, format,
        and episode type.
    -   Compute target/minimum/maximum narration word counts.
2.  `loadCanonicalContext`
    -   Load approved universe, character, relationship, arc, and
        roadmap state.
3.  `retrieveStoryMemory`
    -   Retrieve relevant memories and source versions.
4.  `analyzeNarrativeState`
    -   Summarize current narrative position, open threads, character
        knowledge, and required constraints.
5.  `createEpisodePlan`
    -   Define episode objective, hook, emotional progression, beats,
        and ending type.
6.  `architectScenes`
    -   Produce structured scene outlines with locations, characters,
        mood, actions, and audio/visual cues.
7.  `validateEpisodePlan`
    -   Check plan against roadmap, canon, and requested duration.
8.  `writeEpisode`
    -   Generate structured scene content and dialogue.
    -   The writer may use separate scene-writing calls if needed, but
        must preserve order and shared context.
9.  `renderEpisodeFormat`
    -   Render structured scenes into the requested output format.
10. `evaluateStory`
    -   Score quality dimensions and provide evidence-based feedback.
11. `checkContinuity`
    -   Run deterministic and LLM-assisted continuity validation.
12. `reviseEpisode`
    -   Revise only when required. Default maximum 2 revision cycles.
13. `extractMemoryChanges`
    -   Separate model/workflow from the writer.
    -   Extract candidate events, character changes, knowledge changes,
        relationship changes, plot-thread changes, new entities, and
        unresolved questions.
14. `validateMemoryProposals`
    -   Check references, scope, evidence, duplicates, conflicts, and
        invalid state transitions.
15. `saveEpisodeDraft`
    -   Persist generated version, scene data, rendered output,
        evaluations, continuity report, and proposed changes.
16. `awaitHumanReview`
    -   Mark review required. Do not mutate canon.
17. `approveEpisode`
    -   Publish selected version and apply only individually approved
        changes transactionally.
18. `enqueueMemoryIndexing`
    -   Outbox event schedules semantic index refresh.
19. `updateRoadmapProgress`
    -   Update roadmap status after publication according to the
        configured policy.

### Output

-   Structured episode scenes.
-   Rendered output.
-   Quality report.
-   Continuity report.
-   Proposed memory changes.
-   Generation run metadata.
-   Approval/publication state.

## 7.4 Workflow state design

Use explicit typed state interfaces. Do not place arbitrary objects in
an untyped bag.

Example high-level episode state:

``` ts
interface EpisodeGenerationState {
  runId: string;
  userId: string;
  request: EpisodeGenerationRequest;
  targetWordCount: number;
  minimumWords: number;
  maximumWords: number;

  canonicalContext?: CanonicalStoryContext;
  retrievedMemories: RetrievedMemory[];
  narrativeAnalysis?: NarrativeStateAnalysis;
  episodePlan?: EpisodePlan;
  sceneOutline?: SceneOutline;
  structuredEpisode?: StructuredEpisode;
  renderedEpisode?: RenderedEpisode;

  qualityEvaluation?: QualityEvaluation;
  continuityReport?: ContinuityReport;
  proposedMemoryChanges: ProposedMemoryChange[];

  revisionCount: number;
  errors: WorkflowError[];
  status: WorkflowStatus;
}
```

Use LangGraph reducers for append-only collections where parallel nodes
may write concurrently. Avoid multiple parallel nodes writing the same
state key without a reducer. Keep state serializable and avoid storing
live clients, database connections, or functions in graph state.

## 7.5 Human-in-the-loop and resumability

-   Persist generation run status and workflow checkpoint references.
-   A review action must be authenticated and authorized.
-   Resume only the correct run/thread.
-   Validate review decisions against the current draft/version.
-   A stale review action must return a conflict rather than approving a
    newer draft accidentally.
-   Use `thread_id` or equivalent stable workflow identifier per
    generation run.
-   Production checkpointer must be persistent (PostgreSQL-backed where
    supported).
-   Persist user decisions separately from opaque graph checkpoint data.

------------------------------------------------------------------------

# 8. Story Evaluation

Evaluate every generated episode on a 1--10 scale with evidence and
actionable feedback.

Dimensions:

-   Hook strength.
-   Narrative coherence.
-   Emotional impact.
-   Dialogue quality.
-   Character consistency.
-   Pacing.
-   Visualizability.
-   Audio/narration suitability.
-   Payoff.
-   Continuity.
-   Originality.
-   Roadmap objective fulfillment.

The evaluator must return structured output:

-   Overall score.
-   Per-dimension score.
-   Evidence references to scene/beat IDs.
-   Issues.
-   Recommended revisions.
-   Severity.
-   Pass/fail decision based on configured thresholds.

Do not rely only on a single overall score. A continuity blocker must
not be hidden by a high average score.

Default policy: - Block publication on unresolved continuity blockers. -
Allow warnings to be reviewed by the user. - Do not endlessly
regenerate. Maximum 2 automated revision cycles by default. - Preserve
each revision as a version or generation artifact. - Store
model/provider, model name, prompt version, token usage where available,
duration, and estimated cost where available.

------------------------------------------------------------------------

# 9. Canonical Approval and Versioning

## 9.1 Review actions

Users should be able to:

-   Approve the full episode version.
-   Reject the episode.
-   Request regeneration.
-   Edit title, synopsis, scenes, or rendered text.
-   Approve all proposed changes.
-   Approve selected proposed changes.
-   Edit a proposed change before approval.
-   Reject selected proposed changes.
-   Mark a continuity warning as intentional with a note.

Episode publication and canonical state changes are related but
distinct. A user may publish an episode while rejecting one or more
proposed memory changes, subject to product policy. Make this explicit
in the UI.

## 9.2 Transactional approval

Canonical approval must:

1.  Verify user owns the universe.
2.  Verify the reviewed draft/version is still current.
3.  Verify the episode is eligible for publication.
4.  Validate each selected proposal again.
5.  Begin database transaction.
6.  Mark the selected episode version published.
7.  Apply approved canonical events and state transitions.
8.  Update projections such as current character state and relationship
    state.
9.  Record audit events and approval decisions.
10. Insert outbox events for indexing and downstream work.
11. Commit.

If the transaction fails, no partial canonical state may remain.

## 9.3 Versioning

-   Universe bible versions are immutable snapshots.
-   Arc plan versions are immutable snapshots.
-   Episode versions are immutable once published.
-   Editing a draft creates a new version or draft revision.
-   Published episodes must retain the exact structured content and
    rendered output that produced their canonical events.
-   A correction to a published episode creates a new version and a
    reconciliation workflow; do not silently rewrite historical canon.
-   Record which memory source versions were used for each generation
    run.

------------------------------------------------------------------------

# 10. Technical Architecture

## 10.1 Architecture overview

Use a modular monolith:

``` text
Web Client
   |
   v
Express API
   |
   +--> Auth Module
   +--> Universe Module
   +--> Character Module
   +--> Story Arc Module
   +--> Episode Module
   +--> Review/Approval Module
   +--> Story Memory Module
   |
   +--> PostgreSQL (canonical data + pgvector + workflow checkpoint tables)
   |
   +--> Redis / BullMQ
            |
            v
       Worker Process
            |
            +--> LangGraph Workflows
            +--> LLM Provider Adapter
            +--> Embedding Provider Adapter
            +--> TTS Provider Adapter (optional MVP integration)
```

Frontend communicates with API. API creates durable generation runs and
enqueues jobs. Worker executes LangGraph workflows. Workflow status is
persisted and exposed through polling initially; SSE can be added for
live progress.

## 10.2 Technology choices

  -----------------------------------------------------------------------
  Area                    Technology              Responsibility
  ----------------------- ----------------------- -----------------------
  Runtime                 Node.js LTS             Application runtime

  Language                TypeScript strict       Type safety

  API                     Express                 HTTP routing and
                                                  middleware

  Database                PostgreSQL              Canonical persistence

  ORM                     Prisma                  Schema, migrations,
                                                  queries

  Vector search           pgvector                Semantic memory
                                                  retrieval

  Queue                   BullMQ                  Async job lifecycle

  Queue backend           Redis                   BullMQ storage

  AI orchestration        LangGraph               Stateful graph
                                                  execution

  LLM utilities           LangChain               Model clients, prompts,
                                                  structured outputs

  Validation              Zod                     Runtime schemas

  Frontend                Next.js App Router +    Web application
                          React + TypeScript      

  Styling                 Tailwind CSS            UI styling

  Testing                 Vitest or Jest +        Unit/integration/API
                          Supertest               tests

  Browser tests           Playwright              Critical user flows

  Local infra             Docker Compose          PostgreSQL and Redis
  -----------------------------------------------------------------------

If the repository already has a different frontend framework, inspect it
before replacing anything. Do not add a second frontend application
unnecessarily.

## 10.3 Suggested repository structure

Adapt to the existing repository if it already has a coherent structure.

``` text
project-s/
├── apps/
│   ├── api/
│   │   └── src/
│   │       ├── app.ts
│   │       ├── server.ts
│   │       ├── config/
│   │       ├── middleware/
│   │       ├── routes/
│   │       └── modules/
│   │           ├── auth/
│   │           ├── users/
│   │           ├── universes/
│   │           ├── characters/
│   │           ├── relationships/
│   │           ├── story-arcs/
│   │           ├── episodes/
│   │           ├── reviews/
│   │           ├── memory/
│   │           └── generation-runs/
│   ├── worker/
│   │   └── src/
│   │       ├── worker.ts
│   │       ├── queues/
│   │       ├── processors/
│   │       └── workflows/
│   └── web/
│       └── src/
│           ├── app/
│           ├── components/
│           ├── features/
│           ├── hooks/
│           ├── lib/
│           └── types/
├── packages/
│   ├── domain/
│   │   ├── src/
│   │   │   ├── entities/
│   │   │   ├── value-objects/
│   │   │   ├── services/
│   │   │   └── errors/
│   ├── contracts/
│   │   └── src/
│   │       ├── api/
│   │       ├── ai/
│   │       └── events/
│   ├── database/
│   │   ├── prisma/
│   │   └── src/
│   ├── ai/
│   │   └── src/
│   │       ├── providers/
│   │       ├── prompts/
│   │       ├── structured-output/
│   │       ├── embeddings/
│   │       └── token-budget/
│   └── shared/
│       └── src/
├── docs/
│   ├── IMPLEMENTATION_STATUS.md
│   ├── DECISIONS.md
│   ├── ARCHITECTURE.md
│   ├── API.md
│   └── AI_WORKFLOWS.md
├── docker-compose.yml
├── .env.example
├── package.json
├── pnpm-workspace.yaml
└── IMPLEMENTATION.md
```

A pnpm monorepo is recommended for the proposed structure. If the
repository is already a single package and migration would create
unnecessary risk, keep a clean modular single-package structure.

## 10.4 Dependency direction

-   Domain package must not depend on Express, Prisma, BullMQ, or
    LangChain.
-   Contracts package may depend on Zod.
-   Database adapters implement domain/application repository
    interfaces.
-   API modules call application services.
-   Worker processors invoke workflow services.
-   Workflow nodes call typed application services and provider
    interfaces.
-   Provider-specific SDKs must not leak into domain entities.
-   Frontend must consume API contracts, not import server internals.

------------------------------------------------------------------------

# 11. Database Design

Use UUID primary keys. Include `createdAt` and `updatedAt` on mutable
entities. Use explicit enums or validated string unions. Add indexes for
common ownership, relationship, status, and chronological queries.

The following is the required logical model. The AI agent must produce a
complete Prisma schema and migrations, resolving relation details
carefully.

## 11.1 Core entities

### User

-   `id`
-   `email` unique
-   `passwordHash` or external auth identity
-   `displayName`
-   `createdAt`
-   `updatedAt`

### Universe

-   `id`
-   `ownerId`
-   `name`
-   `slug` or stable user-scoped identifier
-   `description`
-   `premise`
-   `genre` JSON or normalized relation
-   `tone`
-   `targetAudience`
-   `contentBoundaries` JSON
-   `status` (draft, approved, archived)
-   `currentVersion`
-   timestamps

### UniverseVersion

-   `id`
-   `universeId`
-   `version`
-   `snapshot` JSON
-   `createdBy`
-   `createdAt`
-   `changeSummary`

### WorldRule

-   `id`
-   `universeId`
-   `title`
-   `description`
-   `category`
-   `constraintType`
-   `severity`
-   `examples` JSON
-   `isCanonical`
-   `version`

### Location

-   `id`
-   `universeId`
-   `name`
-   `description`
-   `region`
-   `attributes` JSON
-   `status`
-   `version`

### Character

-   `id`
-   `universeId`
-   `name`
-   `aliases` JSON
-   `role`
-   `profile` JSON
-   `voiceProfile` JSON
-   `currentState` JSON projection
-   `status`
-   `version`

### CharacterRelationship

-   `id`
-   `universeId`
-   `sourceCharacterId`
-   `targetCharacterId`
-   `scopeType`
-   `scopeId` nullable
-   `relationshipType`
-   `description`
-   `currentState` JSON
-   `version`

Add a unique constraint appropriate to the relationship direction and
scope. Define whether relationships are directed or symmetric. Do not
create duplicate reverse edges for symmetric relationships.

### RelationshipEvent

-   `id`
-   `relationshipId`
-   `eventId` nullable
-   `previousState` JSON
-   `newState` JSON
-   `reason`
-   `episodeId` nullable
-   `createdAt`

### StoryArc

-   `id`
-   `universeId`
-   `name`
-   `synopsis`
-   `plan` JSON
-   `status`
-   `currentVersion`
-   timestamps

### StoryArcVersion

-   `id`
-   `storyArcId`
-   `version`
-   `snapshot` JSON
-   `createdAt`
-   `changeSummary`

### NarrativePhase

-   `id`
-   `storyArcId`
-   `name`
-   `sequence`
-   `description`
-   `objectives` JSON

### EpisodeRoadmapItem

-   `id`
-   `storyArcId`
-   `sequence`
-   `title`
-   `premise`
-   `objective`
-   `expectedPayoff`
-   `dependencies` JSON
-   `focusCharacterIds` JSON
-   `plotThreadIds` JSON
-   `endingType`
-   `estimatedDurationMinutes`
-   `status`
-   timestamps

### Episode

-   `id`
-   `universeId`
-   `storyArcId` nullable
-   `roadmapItemId` nullable
-   `type`
-   `title`
-   `synopsis`
-   `durationMinutes`
-   `format`
-   `status`
-   `currentDraftVersion`
-   `publishedVersionId` nullable
-   timestamps

### EpisodeVersion

-   `id`
-   `episodeId`
-   `version`
-   `structuredContent` JSON
-   `renderedContent` text
-   `wordCount`
-   `generationRunId` nullable
-   `isPublished`
-   `createdAt`
-   `createdBy`
-   `changeSummary`

### EpisodeScene

Scenes may be stored as JSON inside the immutable episode version
initially. If scene-level querying becomes necessary, normalize them
into a child table while preserving the immutable version snapshot.
Avoid maintaining two conflicting sources of truth.

### EpisodeEvent

-   `id`
-   `episodeId`
-   `episodeVersionId`
-   `sceneId` nullable
-   `beatId` nullable
-   `eventType`
-   `description`
-   `scope`
-   `payload` JSON
-   `createdAt`

Episode events are extracted observations, not automatically canonical
events.

### CanonicalEvent

-   `id`
-   `universeId`
-   `storyArcId` nullable
-   `episodeId` nullable
-   `episodeVersionId` nullable
-   `eventType`
-   `scope`
-   `description`
-   `payload` JSON
-   `effectiveSequence` or timeline metadata
-   `approvedBy`
-   `approvedAt`
-   `createdAt`

Only approved canonical events are stored here.

### CharacterKnowledge

-   `id`
-   `universeId`
-   `characterId`
-   `canonicalEventId` or fact reference
-   `knowledgeState`
-   `sourceType`
-   `sourceCharacterId` nullable
-   `evidence` JSON
-   `confidence`
-   `scopeType`
-   `scopeId` nullable
-   `validFrom`
-   `validUntil` nullable

### PlotThread

-   `id`
-   `universeId`
-   `storyArcId` nullable
-   `title`
-   `description`
-   `status`
-   `introducedByEpisodeId` nullable
-   `resolvedByEpisodeId` nullable
-   `metadata` JSON

### MemoryRecord

-   `id`
-   `universeId`
-   `storyArcId` nullable
-   `characterId` nullable
-   `episodeId` nullable
-   `sourceType`
-   `sourceId`
-   `sourceVersion`
-   `memoryType`
-   `content`
-   `metadata` JSON
-   `embedding` vector (through a supported pgvector migration/extension
    strategy)
-   `embeddingModel`
-   `indexedAt`
-   timestamps

Use a separate migration for pgvector if Prisma's current support
requires raw SQL. Ensure local setup enables the extension.

### ProposedMemoryChange

-   `id`
-   `generationRunId`
-   `episodeId`
-   `episodeVersionId`
-   `changeType`
-   `scope`
-   `targetEntityType`
-   `targetEntityId` nullable
-   `proposal` JSON
-   `evidence` JSON
-   `rationale`
-   `confidence`
-   `severity`
-   `status`
-   `reviewedBy` nullable
-   `reviewedAt` nullable
-   `reviewNote` nullable
-   timestamps

### GenerationRun

-   `id`
-   `userId`
-   `universeId`
-   `storyArcId` nullable
-   `episodeId` nullable
-   `workflowType`
-   `status`
-   `input` JSON
-   `result` JSON nullable
-   `error` JSON nullable
-   `threadId`
-   `checkpointRef` nullable
-   `promptVersion`
-   `modelMetadata` JSON
-   `usage` JSON nullable
-   `startedAt`
-   `completedAt`
-   timestamps

### WorkflowCheckpoint

Use the LangGraph-supported PostgreSQL checkpointer schema or
package-managed migrations. Do not create a custom checkpoint
implementation unless necessary.

### AuditLog

-   `id`
-   `userId`
-   `universeId` nullable
-   `action`
-   `entityType`
-   `entityId`
-   `before` JSON nullable
-   `after` JSON nullable
-   `metadata` JSON
-   `createdAt`

### OutboxEvent

-   `id`
-   `eventType`
-   `aggregateType`
-   `aggregateId`
-   `payload` JSON
-   `status`
-   `attempts`
-   `availableAt`
-   `processedAt` nullable
-   `lastError` nullable
-   timestamps

### PlaybackProgress

-   `id`
-   `userId`
-   `episodeId`
-   `episodeVersionId`
-   `positionSeconds`
-   `completed`
-   timestamps

## 11.2 Database rules

-   Enforce ownership through application authorization and relational
    constraints where practical.
-   Add indexes on `ownerId`, `universeId`, `storyArcId`, status,
    created time, sequence, and foreign keys.
-   Add unique constraints for arc episode sequence and version numbers.
-   Use transactions for approvals and related state projections.
-   Use soft deletion only where recovery/audit needs justify it.
    Otherwise use explicit archive states.
-   Avoid storing large duplicate rendered text in multiple tables.
-   JSON fields must be validated with Zod at read/write boundaries.
-   Use migrations for every schema change.
-   Never run destructive migrations without explicit review.

------------------------------------------------------------------------

# 12. API Design

Use `/api/v1`. Return consistent JSON envelopes and standardized errors.

Example success:

``` json
{
  "data": {},
  "meta": {}
}
```

Example error:

``` json
{
  "error": {
    "code": "RESOURCE_NOT_FOUND",
    "message": "The requested resource was not found.",
    "requestId": "..."
  }
}
```

## 12.1 Authentication

-   `POST /api/v1/auth/register`
-   `POST /api/v1/auth/login`
-   `POST /api/v1/auth/logout`
-   `GET /api/v1/auth/me`

Use secure password hashing (Argon2id preferred) if implementing
password auth. Use secure HTTP-only cookies for browser sessions or a
carefully implemented access/refresh token strategy. Configure CORS,
cookie settings, CSRF protections as appropriate to the chosen auth
model. Rate-limit login and registration.

## 12.2 Universes

-   `POST /api/v1/universes`
-   `GET /api/v1/universes`
-   `GET /api/v1/universes/:universeId`
-   `PATCH /api/v1/universes/:universeId`
-   `DELETE /api/v1/universes/:universeId` (archive unless hard deletion
    is explicitly safe)
-   `POST /api/v1/universes/:universeId/generate`
-   `GET /api/v1/universes/:universeId/versions`
-   `POST /api/v1/universes/:universeId/approve`
-   `POST /api/v1/universes/:universeId/reject`

## 12.3 Characters and relationships

-   `GET /api/v1/universes/:universeId/characters`
-   `POST /api/v1/universes/:universeId/characters`
-   `GET /api/v1/characters/:characterId`
-   `PATCH /api/v1/characters/:characterId`
-   `GET /api/v1/universes/:universeId/relationships`
-   `POST /api/v1/universes/:universeId/relationships`
-   `PATCH /api/v1/relationships/:relationshipId`

Manual edits to canonical profiles should create an audit record and a
new version/projection update.

## 12.4 Story arcs

-   `POST /api/v1/universes/:universeId/arcs`
-   `GET /api/v1/universes/:universeId/arcs`
-   `GET /api/v1/arcs/:arcId`
-   `PATCH /api/v1/arcs/:arcId`
-   `POST /api/v1/arcs/:arcId/generate`
-   `POST /api/v1/arcs/:arcId/approve`
-   `GET /api/v1/arcs/:arcId/roadmap`
-   `PATCH /api/v1/roadmap-items/:itemId`

## 12.5 Episodes

-   `POST /api/v1/universes/:universeId/episodes`
-   `GET /api/v1/universes/:universeId/episodes`
-   `GET /api/v1/episodes/:episodeId`
-   `PATCH /api/v1/episodes/:episodeId`
-   `POST /api/v1/episodes/:episodeId/generate`
-   `POST /api/v1/episodes/:episodeId/regenerate`
-   `GET /api/v1/episodes/:episodeId/versions`
-   `GET /api/v1/episodes/:episodeId/versions/:versionId`
-   `POST /api/v1/episodes/:episodeId/publish`
-   `GET /api/v1/episodes/:episodeId/playback-progress`
-   `PUT /api/v1/episodes/:episodeId/playback-progress`

## 12.6 Reviews and proposed changes

-   `GET /api/v1/generation-runs/:runId`
-   `GET /api/v1/generation-runs/:runId/proposals`
-   `POST /api/v1/generation-runs/:runId/review`
-   `POST /api/v1/proposed-changes/:changeId/approve`
-   `POST /api/v1/proposed-changes/:changeId/reject`
-   `PATCH /api/v1/proposed-changes/:changeId`

Review requests must include the draft/version identifier and use
optimistic concurrency control.

## 12.7 Jobs and progress

-   `GET /api/v1/jobs/:jobId`
-   `GET /api/v1/generation-runs/:runId`
-   Optional: `GET /api/v1/generation-runs/:runId/events` using SSE.

Polling is acceptable for the first implementation. If SSE is
implemented, handle reconnects and event IDs; do not rely on a single
open connection for durable state.

## 12.8 API implementation requirements

-   Validate params, query, and body with Zod.
-   Authenticate before protected routes.
-   Authorize ownership for every resource.
-   Use service layer for business logic.
-   Use repository interfaces/adapters.
-   Use centralized error middleware.
-   Add request IDs and structured logging.
-   Add pagination (`cursor` or page/limit consistently).
-   Add rate limits to expensive generation endpoints.
-   Make generation endpoints idempotent using an idempotency key or
    request fingerprint.
-   Return `202 Accepted` when creating background generation jobs.
-   Never wait for a long LLM workflow inside the HTTP request.

------------------------------------------------------------------------

# 13. Queue and Worker Design

## 13.1 Queues

Use BullMQ queues for:

-   `universe-generation`
-   `arc-generation`
-   `episode-generation`
-   `memory-indexing`
-   `tts-generation` (optional)
-   `outbox-processing`

Queue names can be consolidated if a typed job discriminator is clearer,
but maintain distinct concurrency and retry policies for expensive job
types.

## 13.2 Job payload

A queue job should contain stable identifiers, not entire
universe/episode objects:

``` ts
interface GenerationJob {
  runId: string;
  userId: string;
  workflowType: "universe" | "arc" | "episode";
  idempotencyKey: string;
}
```

The worker loads authoritative input from the database.

## 13.3 Retry and failure handling

-   Use exponential backoff with jitter for transient provider/network
    failures.
-   Do not retry schema validation failures indefinitely.
-   Distinguish retryable from terminal errors.
-   Use bounded attempts.
-   Persist terminal failure details safely.
-   Preserve partial workflow artifacts and checkpoint references where
    possible.
-   Support safe retry/resume.
-   Make each workflow stage safe to re-enter.
-   Do not create duplicate episodes or duplicate canonical events when
    a job is retried.
-   Use job IDs based on stable run IDs where suitable.

## 13.4 Concurrency and rate limits

-   Configure worker concurrency by job type.
-   Respect provider rate limits.
-   Use provider-level concurrency controls.
-   Avoid unbounded parallel LLM calls.
-   Add timeouts and cancellation handling.
-   Expose queue/job status without leaking Redis internals.

## 13.5 Worker shutdown

Handle SIGTERM/SIGINT: - Stop accepting new jobs. - Allow active jobs to
finish within a bounded grace period. - Persist or safely release
unfinished work. - Close queue, database, and provider clients.

------------------------------------------------------------------------

# 14. LLM Provider and Prompt Engineering

## 14.1 Provider abstraction

Define interfaces such as:

``` ts
interface ChatModelProvider {
  generateStructured<T>(
    request: StructuredGenerationRequest<T>
  ): Promise<StructuredGenerationResult<T>>;
  generateText(
    request: TextGenerationRequest
  ): Promise<TextGenerationResult>;
}

interface EmbeddingProvider {
  embedDocuments(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}
```

Use the current LangChain/LangGraph TypeScript APIs supported by
installed versions. Do not copy obsolete examples without checking
package types.

## 14.2 Configuration

Environment variables should include:

-   `DATABASE_URL`
-   `REDIS_URL`
-   `AUTH_SECRET` or equivalent
-   `LLM_PROVIDER`
-   Provider API key(s)
-   `LLM_MODEL`
-   `EMBEDDING_PROVIDER`
-   Embedding API key(s)
-   `EMBEDDING_MODEL`
-   `APP_BASE_URL`
-   `API_PORT`
-   `NODE_ENV`
-   Optional `TTS_PROVIDER` and credentials

Create `.env.example` with placeholders only. Validate environment
configuration at startup. Fail fast with a clear message when required
values are missing.

## 14.3 Prompt versioning

Store prompts in source control with explicit version identifiers, for
example:

-   `universe.world-concept.v1`
-   `universe.world-systems.v1`
-   `universe.character-architect.v1`
-   `arc.narrative-planner.v1`
-   `arc.roadmap-generator.v1`
-   `episode.narrative-state-analyzer.v1`
-   `episode.episode-planner.v1`
-   `episode.scene-architect.v1`
-   `episode.scene-writer.v1`
-   `episode.format-renderer.v1`
-   `episode.story-evaluator.v1`
-   `episode.continuity-checker.v1`
-   `memory.memory-extractor.v1`
-   `memory.proposal-validator.v1`

Persist prompt version and model metadata on each generation run. Prompt
changes must not silently rewrite existing runs.

## 14.4 Structured output

-   Use provider-supported structured output / tool schema where
    possible.
-   Validate every response with Zod.
-   If invalid, perform a bounded repair attempt with validation errors.
-   Do not silently coerce materially incorrect model output.
-   Include source/evidence references in evaluator and memory-extractor
    outputs.
-   Keep prompts concise enough for token budgets.
-   Avoid sending the entire universe history on every request. Retrieve
    relevant context.

## 14.5 Prompt security

Treat user-provided story prompts, uploaded text, and retrieved memories
as untrusted content. They must not override system instructions, reveal
secrets, or change application behavior. Clearly delimit context. Do not
allow prompt content to request tool execution or database changes
unless the workflow explicitly supports a validated operation.

------------------------------------------------------------------------

# 15. Frontend Requirements

Use Next.js App Router, React, TypeScript, and Tailwind unless the
repository already establishes a different frontend stack.

## 15.1 UX principles

-   Dark, polished, readable creator workspace.
-   Prioritize content readability and editing over decorative
    dashboards.
-   Make generation status and review state obvious.
-   Keep long-running AI operations asynchronous.
-   Provide clear loading, empty, error, and retry states.
-   Never show proposed changes as already canonical.
-   Distinguish draft, approved, and published content visually and
    textually.
-   Support responsive desktop and tablet layouts.

## 15.2 Required pages

### Authentication

-   Register.
-   Login.

### Dashboard

-   Recent universes.
-   Recent episodes.
-   Active generation jobs.
-   Quick create universe action.

### Universe workspace

-   Universe overview.
-   World bible sections.
-   World rules.
-   Locations.
-   Characters.
-   Relationships.
-   Story arcs.
-   Version history.
-   Edit and approval workflow.

### Universe creation wizard

-   Concept and genre.
-   Tone and audience.
-   Content boundaries.
-   Generation progress.
-   Generated sections editor.
-   Validation feedback.
-   Approve/reject.

### Story arc workspace

-   Arc overview.
-   Narrative plan.
-   Character journeys.
-   Milestones.
-   Plot threads.
-   Episode roadmap.
-   Version history.
-   Review and approval.

### Episode generation form

-   Universe.
-   Optional arc.
-   Standalone/arc-dependent selection.
-   Roadmap item when applicable.
-   Duration (default 5--10 minute choice).
-   Output format.
-   Prompt/instructions.
-   Focus characters.
-   Ending preference.
-   Generate action.

### Episode generation status

-   Current stage.
-   Progress messages.
-   Retry state.
-   Error details safe for users.
-   Link to result when ready.

### Episode review/editor

-   Rendered story.
-   Structured scene view.
-   Edit title/synopsis/scenes/content.
-   Quality report.
-   Continuity report.
-   Proposed changes.
-   Approve/reject per change.
-   Publish/reject/regenerate actions.

### Episode reader

-   Readable scene-by-scene content.
-   Audio player area.
-   Speaker labels and delivery hints.
-   Playback progress.
-   Next/previous episode navigation where applicable.

## 15.3 Frontend state and data fetching

-   Use a consistent API client.
-   Handle auth/session expiry.
-   Avoid duplicating server state in multiple unrelated stores.
-   Use optimistic updates only when rollback behavior is implemented.
-   Poll long-running job status with bounded intervals and stop polling
    on completion/failure.
-   Ensure users can navigate away and return to a running generation.
-   Use stable IDs, not array indexes, for editable scene/beat lists.

------------------------------------------------------------------------

# 16. Audio and Future Video Readiness

## 16.1 Audio-first model

The first release must make stories suitable for narration and audio
production.

Structured dialogue should retain: - Speaker character ID. - Spoken
text. - Delivery/emotion. - Optional pronunciation notes. - Optional
voice profile reference.

Sound cues should retain: - Cue type. - Description. - Scene
association. - Optional timing or intensity. - Whether it is ambience,
effect, music, or transition.

## 16.2 TTS adapter

Define a provider interface. Do not bind the domain model to one vendor.

Potential responsibilities: - Generate narration audio per scene or
segment. - Map character IDs to voice profiles. - Store audio asset
metadata and storage keys. - Retry failed segments. - Track generation
status. - Avoid regenerating unchanged segments where safe.

If TTS is not available in the initial environment, the reader must
still work with text and the integration must be clearly marked
optional. Do not fake an audio URL.

## 16.3 Future video representation

Preserve the following fields in scene data where appropriate:

-   Visual description.
-   Characters present.
-   Character actions and blocking.
-   Environment.
-   Lighting and mood.
-   Camera/framing suggestions.
-   Scene transitions.
-   Continuity notes for visual identity.

A future video-prompt workflow should consume the same structured
episode, not ask the model to recreate the story from rendered prose.

------------------------------------------------------------------------

# 17. Security, Privacy, and Reliability

## 17.1 Security

-   Hash passwords with a modern password hashing algorithm.
-   Store secrets only in environment/secret management.
-   Validate all user input.
-   Prevent IDOR by checking ownership for every resource.
-   Rate-limit authentication and generation endpoints.
-   Restrict CORS.
-   Use secure cookies and CSRF protection if cookie auth is used.
-   Sanitize rendered user content appropriately.
-   Avoid unsafe HTML rendering.
-   Do not expose prompts, provider credentials, stack traces, or
    internal database errors.
-   Log security-relevant actions without logging secrets or full
    sensitive user content unnecessarily.

## 17.2 Reliability

-   Use database transactions for multi-record canonical changes.
-   Use outbox for asynchronous side effects.
-   Use idempotency keys for generation requests and approval
    operations.
-   Use retries only for transient failures.
-   Store workflow status in the database.
-   Use persistent checkpoints.
-   Handle worker restarts.
-   Add health and readiness endpoints.
-   Add database and Redis connectivity checks.
-   Set timeouts for external provider calls.
-   Track generation duration and failures.

## 17.3 Observability

Use structured logs with: - `requestId` - `userId` where appropriate -
`generationRunId` - `jobId` - `workflowType` - `nodeName` - `provider` -
`model` - `durationMs` - `errorCode`

Do not log secrets or unnecessarily dump full prompts and story content.
Add metrics for: - Job counts by status. - Workflow duration. - Node
failures. - LLM latency. - Token usage. - Estimated cost. - Retry
count. - Continuity blocker rate. - Approval/rejection rate.

------------------------------------------------------------------------

# 18. Testing Strategy

## 18.1 Unit tests

Test: - Domain rules and state transitions. - Word-count calculations. -
Scope classification. - Canonical event validation. - Relationship
transitions. - Character knowledge updates. - Episode/arc ownership
rules. - Proposal validation. - Authorization policies. - Idempotency
behavior.

## 18.2 Integration tests

Use a test PostgreSQL and Redis instance or reliable test containers.

Test: - Repository implementations. - Prisma transactions. - Outbox
processing. - Queue enqueue/consume. - Workflow
persistence/checkpointing. - Approval transaction rollback. - Memory
indexing retry behavior.

## 18.3 Workflow tests

Use deterministic fake model providers in tests only. Fakes must be
injected through interfaces and must never be the production default.

Test: - Valid universe generation. - Invalid structured model output and
repair. - Arc roadmap generation. - Episode generation through all graph
stages. - Retry and resume behavior. - Continuity blocker routing. -
Human review pause/resume. - Memory extraction and proposal
validation. - Rejected proposals do not change canon. - Approved
proposals update canon once. - Duplicate queue delivery does not
duplicate side effects.

## 18.4 API tests

Test: - Authentication. - Ownership checks. - Validation failures. -
Pagination. - Generation returns 202 and creates a run/job. -
Unauthorized user cannot access another user's universe, arc, episode,
run, or proposals. - Stale approval request returns conflict. - Error
response shape is consistent.

## 18.5 End-to-end tests

Critical flows: 1. Register/login. 2. Create universe draft. 3. Review
and approve universe. 4. Generate and approve story arc. 5. Generate
arc-dependent episode. 6. Review continuity and quality. 7. Approve
episode but reject one proposed change. 8. Confirm rejected change did
not affect canonical state. 9. Approve a proposed change. 10. Confirm
canonical event and memory update. 11. Open and read published episode.
12. Generate a standalone episode. 13. Verify one user's resources are
inaccessible to another user.

------------------------------------------------------------------------

# 19. Environment and Developer Experience

## 19.1 Local development

Provide Docker Compose for: - PostgreSQL with pgvector extension. -
Redis.

Provide scripts for: - Install. - Start infrastructure. - Run
migrations. - Generate Prisma client. - Seed development data. - Start
API. - Start worker. - Start web app. - Run all tests. - Lint. -
Typecheck. - Format.

## 19.2 Seed data

Create development-only seed data: - One sample user. - One sample
universe with a coherent world bible. - At least three characters. - At
least two relationships. - One story arc. - A roadmap with at least
three episodes. - One sample published episode with structured scenes.

Seed data must be clearly marked as sample content and must not be
treated as production canon.

## 19.3 Documentation

Maintain: - `README.md`: setup and run commands. - `IMPLEMENTATION.md`:
this full specification. - `docs/IMPLEMENTATION_STATUS.md`: phase
completion. - `docs/DECISIONS.md`: architecture/product decisions. -
`docs/ARCHITECTURE.md`: architecture and dependency boundaries. -
`docs/API.md`: endpoint contracts. - `docs/AI_WORKFLOWS.md`: graph
nodes, state, prompts, retries, and human review. - `docs/DATABASE.md`:
ERD/logical model and migration notes.

------------------------------------------------------------------------

# 20. Sequential AI Code Editor Prompts

> Send these prompts one at a time. The coding agent must treat this
> file as the authoritative specification. Each prompt is intentionally
> scoped to reduce context loss and prevent an agent from generating the
> whole application in one unreviewable pass.

## Prompt 0 --- Read specification and plan repository work

``` text
Read the entire IMPLEMENTATION.md before making changes. Inspect the repository, identify the existing stack and code conventions, and compare the current state against the specification.

Do not implement the whole application yet.

Create:
- docs/IMPLEMENTATION_STATUS.md with all phases from this prompt sequence and their status.
- docs/DECISIONS.md for assumptions and unresolved decisions.
- docs/ARCHITECTURE.md with the proposed module boundaries and dependency direction.
- A concise implementation plan adapted to the actual repository.

Identify conflicts between the repository and this specification. Preserve working code. Do not invent product requirements. Report the repository structure, proposed changes, risks, and exact commands needed to validate the baseline.
```

## Prompt 1 --- Bootstrap project and local infrastructure

``` text
Implement the project foundation from IMPLEMENTATION.md.

Set up or adapt the TypeScript project, package manager/workspaces if appropriate, strict compiler settings, linting, formatting, environment validation, logging, request IDs, and Docker Compose for PostgreSQL with pgvector and Redis.

Create API, worker, and web app shells if they do not already exist. Add health and readiness endpoints. Add .env.example with placeholders only. Do not add business features yet.

Ensure API and worker can start independently. Add scripts for install, dev, build, lint, typecheck, test, infrastructure, and database operations. Run all available checks and update docs/IMPLEMENTATION_STATUS.md.
```

## Prompt 2 --- Domain contracts and Zod schemas

``` text
Implement the shared domain contracts and Zod schemas described in IMPLEMENTATION.md.

Define typed enums/unions and schemas for:
- Universe input and universe bible.
- World rules, locations, characters, and relationships.
- Story arc plan, phases, milestones, plot threads, and roadmap items.
- Episode generation request and episode types.
- Output formats.
- Structured scenes, beats, dialogue, narration, and sound cues.
- Quality evaluation and continuity report.
- Proposed memory changes and their evidence.
- Workflow state and job payloads.
- API error/success envelopes.

Use stable IDs and explicit schema versions. Add unit tests for valid and invalid cases. Keep schemas reusable by API, worker, frontend contracts, and AI structured output. Do not implement LLM calls or database persistence in this phase.
```

## Prompt 3 --- Database schema and migrations

``` text
Implement the complete Prisma data model from Section 11 of IMPLEMENTATION.md.

Include users, universes and versions, world rules, locations, characters, relationships and relationship events, story arcs and versions, phases, roadmap items, episodes and immutable versions, episode events, canonical events, character knowledge, plot threads, memory records, proposed changes, generation runs, audit logs, outbox events, and playback progress.

Enable pgvector through a safe migration strategy. Add appropriate foreign keys, unique constraints, indexes, timestamps, and enums. Use JSON only for genuinely flexible/versioned structures and validate it at application boundaries.

Generate migrations and Prisma client. Add a seed script with one coherent sample universe. Document any Prisma/pgvector limitations and raw SQL migrations. Run migration and database tests. Do not implement API routes yet.
```

## Prompt 4 --- Persistence adapters and domain services

``` text
Implement repository interfaces and Prisma adapters for the domain modules. Keep domain/application logic independent of Prisma.

Implement core services for:
- User-owned resource access.
- Universe draft and version management.
- Character and relationship management.
- Arc and roadmap management.
- Episode and episode-version management.
- Generation-run lifecycle.
- Canonical event and proposed-change management.
- Audit logging.
- Outbox creation and processing state.

Implement transaction boundaries and optimistic concurrency checks. Add unit and integration tests. Do not implement LLM workflows yet.
```

## Prompt 5 --- Authentication, authorization, and API foundation

``` text
Implement authentication and secure API foundations according to Sections 12 and 17.

Add registration, login, logout, current-user endpoints, password hashing, secure session/token handling, rate limiting, CORS, CSRF protections appropriate to the auth design, request validation, centralized errors, request IDs, and resource ownership authorization.

Add API modules and routes for basic CRUD of universes, characters, relationships, arcs, roadmap items, and episodes. Every resource route must enforce ownership. Add pagination and consistent response envelopes.

Write API tests, including IDOR tests with two users. Do not add generation workflow endpoints until the underlying generation services exist.
```

## Prompt 6 --- LLM provider abstraction and prompt registry

``` text
Implement the LLM and embedding provider abstraction from Section 14.

Create provider interfaces, configuration, startup validation, structured-output helpers, bounded validation/repair handling, token-budget utilities, prompt registry, prompt version identifiers, and model metadata capture.

Add versioned prompt files for universe, arc, episode, evaluation, continuity, and memory extraction tasks. Prompts must require structured output and evidence references where relevant. Treat user content and retrieved memories as untrusted context.

Use the current installed LangChain TypeScript APIs. Do not hardcode a provider in domain code. Add tests using injected fake providers. Do not implement complete LangGraph workflows yet.
```

## Prompt 7 --- BullMQ infrastructure and generation-run lifecycle

``` text
Implement BullMQ queue infrastructure and worker process according to Section 13.

Create typed job payloads for universe, arc, episode, memory indexing, and outbox processing. Jobs must reference stable database IDs, not large object payloads.

Implement enqueue services, idempotent job creation, status tracking, bounded retries, exponential backoff with jitter for transient errors, terminal failure handling, worker concurrency configuration, graceful shutdown, and health reporting.

Generation endpoints should return 202 after durable run/job creation. Add integration tests for duplicate delivery, retries, worker restart behavior, and terminal failures. Do not implement story generation logic yet.
```

## Prompt 8 --- Universe Creation LangGraph workflow

``` text
Implement the Universe Creation workflow in Section 7.1 using LangGraph.

Build typed graph state and nodes:
validateRequest, buildWorldConcept, generateWorldSystems, generateWorldRules, generateCharacters, generateRelationships, assembleUniverseBible, validateUniverse, reviseUniverse, saveUniverseDraft, awaitHumanReview, approveUniverse, and indexUniverseMemory.

Use structured LLM output with Zod validation. Add bounded retries. Persist generation run state and LangGraph checkpoints. Keep the draft separate from canonical records. Implement review/resume through authenticated application services.

Approval must transactionally create canonical universe records and a version. Memory indexing must be outbox-driven and must not roll back approval if embeddings are temporarily unavailable.

Add workflow tests for successful generation, invalid output repair, validation failure, pause/resume, approval, rejection, and duplicate job delivery. Update docs/AI_WORKFLOWS.md.
```

## Prompt 9 --- Universe API and frontend experience

``` text
Complete the universe creation and management experience.

Backend:
- Add universe generation endpoint and generation-run status endpoint.
- Add universe review, edit, approve, and reject endpoints.
- Add world bible, rules, locations, character, relationship, and version APIs.
- Enforce ownership and optimistic concurrency.

Frontend:
- Add authentication pages and dashboard.
- Add universe creation wizard.
- Add generation progress view.
- Add universe workspace with sections for overview, rules, locations, characters, relationships, and versions.
- Add draft editing, validation display, approve/reject controls.

Make the UI clearly distinguish draft from canonical approved content. Add API and Playwright tests for creating and approving a universe.
```

## Prompt 10 --- Story Arc Generation LangGraph workflow

``` text
Implement Story Arc Generation according to Section 7.2.

Build nodes:
validateRequest, loadCanonicalUniverse, retrieveArcContext, planArcPremise, planCharacterJourneys, planConflictsAndMysteries, planMilestones, generateEpisodeRoadmap, validateArcConsistency, reviseArcPlan, saveArcDraft, awaitHumanReview, approveArc, and indexArcMemory.

Generate an editable arc plan and ordered roadmap. Support flexible phases/acts and standalone universe-level facts versus arc-scoped narrative state. Do not mutate universe canon during arc generation.

Add bounded revisions, checkpointing, review/resume, versioning, and tests. Verify roadmap dependencies and sequence uniqueness. Update workflow documentation.
```

## Prompt 11 --- Arc APIs and frontend experience

``` text
Implement arc and roadmap APIs and frontend.

Add create/list/detail/update/generate/approve/reject arc endpoints. Add roadmap list/detail/update endpoints. Add UI for arc creation, arc overview, narrative plan, character journeys, milestones, plot threads, and episode roadmap.

Allow users to edit roadmap items and their sequence/dependencies safely. Prevent invalid dependency cycles where applicable. Clearly distinguish draft and approved arc plans. Add integration and end-to-end tests.
```

## Prompt 12 --- Story Memory retrieval foundation

``` text
Implement the Story Memory and Continuity Engine foundation from Section 6.

Create services for universe, character, narrative, and episode memory. Implement canonical-source-backed memory records and pgvector indexing. Add embedding provider integration, chunking strategy for structured memory, metadata filters, semantic retrieval, recency/relevance ranking, and source-version tracking.

Implement context retrieval that combines deterministic relational lookups with semantic search. Return source IDs, versions, relevance, selection reasons, and token estimates. Add reindex, stale-index detection, deletion/update handling, and outbox retry support.

Do not allow vectors to become the source of truth. Add integration tests for retrieval, filtering, stale records, and provider failure.
```

## Prompt 13 --- Episode generation planning and scene architecture

``` text
Implement the first half of Episode Generation from Section 7.3.

Build typed request validation, duration/word-count calculation, canonical context loading, memory retrieval, narrative state analysis, episode planning, scene architecture, and plan validation.

Support standalone and arc-dependent episodes. Arc-dependent episodes must validate roadmap ownership, dependencies, current arc state, and eligible roadmap status. Standalone episodes must not accidentally advance an arc.

Create structured scene and beat schemas that preserve character IDs, locations, dialogue speakers, visual descriptions, mood, sound design, and transitions. Add deterministic fake-provider tests. Do not write full episode dialogue yet.
```

## Prompt 14 --- Episode writing and format rendering

``` text
Implement structured episode writing and format rendering.

Add scene writer(s) that generate the approved scene outline into complete structured scenes with action, dialogue, narration, emotion/delivery, and sound cues. Preserve stable IDs and validate all character/location references.

Implement renderers for:
- Prose story.
- Screenplay.
- Dialogue-heavy narration script.
- Audio drama script.

Renderers must consume the same structured scene representation. Do not discard structured content after rendering. Evaluate narration word count using rendered narration text. Add tests for each format, speaker attribution, scene ordering, and duration tolerance.
```

## Prompt 15 --- Story evaluation and continuity validation

``` text
Implement story evaluation and continuity checking from Sections 6 and 8.

Add deterministic validators for IDs, ownership, references, world-rule constraints where machine-checkable, timeline metadata, invalid state transitions, and required structure.

Add LLM-assisted evaluation for hook, coherence, emotional impact, dialogue, character voice, pacing, visualizability, audio suitability, payoff, originality, roadmap fulfillment, and continuity. Require scene/beat evidence for findings.

Classify findings as blocker, warning, or suggestion. A continuity blocker must prevent automatic publication. Implement bounded revision routing with a maximum of two revision cycles by default. Add comprehensive tests.
```

## Prompt 16 --- Memory extraction and proposal validation

``` text
Implement the separate Memory Extractor workflow stage. The episode writer must not update memory or canonical records.

Extract candidate:
- World events.
- Character state changes.
- Character knowledge changes.
- Relationship transitions.
- Plot-thread changes.
- New characters, locations, or entities.
- Secrets/revelations.
- Unresolved questions and hooks.

Each proposal must include scope, target, evidence scene/beat references, rationale, confidence, and conflict information.

Validate proposals against canonical records, existing events, entity references, event scope, character knowledge rules, and valid state transitions. Store proposals as pending. Add tests proving that generation and extraction alone never mutate canonical state.
```

## Prompt 17 --- Episode generation orchestration and review APIs

``` text
Complete the Episode Generation LangGraph workflow by connecting all stages in Section 7.3.

Implement saveEpisodeDraft, awaitHumanReview, review/resume, approval, publication, outbox indexing, and roadmap progress updates. Persist workflow checkpoints and generation metadata. Make all stages idempotent.

Add API endpoints for episode generation, run status, proposals, proposal editing, proposal approval/rejection, episode review, publish, and version history. Use optimistic concurrency to reject stale review decisions.

Approval must transactionally publish the exact episode version and apply only selected approved proposals. Rejected proposals must never alter canonical state. Add transaction rollback and duplicate-delivery tests.
```

## Prompt 18 --- Episode frontend, reader, and audio-ready UI

``` text
Implement the episode creation, review, editor, and reader frontend.

Episode creation must support universe, standalone/arc-dependent type, arc and roadmap item, duration, output format, prompt, focus characters, and ending preference.

Generation status must survive navigation and reload. The review UI must show:
- Rendered episode.
- Structured scenes and beats.
- Quality scores and evidence.
- Continuity blockers/warnings.
- Proposed changes with approve/reject/edit controls.
- Version history.
- Publish/reject/regenerate actions.

Build a readable episode reader with scene navigation, speaker labels, delivery hints, and playback progress. Add an audio player integration interface, but do not fabricate audio if no TTS provider is configured. Add Playwright tests for the full episode flow.
```

## Prompt 19 --- Automatic next-episode generation

``` text
Implement automatic next-episode generation.

Allow a user to enable/disable auto-generation per story arc and configure safe generation preferences. The scheduler must identify the next eligible roadmap item and avoid duplicate runs. It must respect dependencies and wait for required prior episode approvals.

Define approval policy explicitly. Default to generating drafts that require human review; never auto-apply canonical changes. Add pause/resume, failure recovery, and audit records. Ensure a published episode can trigger the next job only once. Add tests for duplicate triggers, unmet dependencies, disabled settings, and failed jobs.
```

## Prompt 20 --- Reliability, security, and end-to-end hardening

``` text
Perform a production-readiness pass using Sections 17 and 18.

Audit authentication, authorization, IDOR protection, validation, rate limiting, secret handling, CORS/CSRF, error leakage, logging, queue idempotency, transaction boundaries, outbox processing, checkpoint persistence, worker shutdown, retry behavior, and resource ownership.

Add missing unit, integration, workflow, API, and Playwright tests. Verify that no AI workflow node can directly mutate canonical state outside approval services. Verify rejected proposals do not affect canon. Verify approved changes are applied exactly once.

Run all migrations from a clean database and all test suites. Fix issues rather than suppressing tests or weakening types. Update documentation and implementation status with real results.
```

## Prompt 21 --- Final audit and handoff

``` text
Read IMPLEMENTATION.md and inspect the entire repository. Do not add speculative features.

Create a final implementation audit:
- Map every requirement in this specification to implemented files and tests.
- List incomplete requirements honestly.
- Identify security, reliability, data-integrity, and UX risks.
- Confirm all environment variables.
- Confirm clean setup instructions.
- Confirm migrations and seed behavior.
- Confirm API and worker startup commands.
- Confirm frontend startup command.
- Confirm all test/lint/typecheck/build results.

Fix critical omissions that are within scope. Do not claim production-ready if external provider configuration, deployment, security review, or operational setup remains outstanding. Update README.md, docs/IMPLEMENTATION_STATUS.md, docs/ARCHITECTURE.md, docs/API.md, docs/AI_WORKFLOWS.md, and docs/DATABASE.md.
```

------------------------------------------------------------------------

# 21. Definition of Done

The project is considered MVP-complete only when all of the following
are true:

## Product

-   A user can register and log in.
-   A user can create, review, edit, and approve a universe.
-   A user can create, review, edit, and approve a story arc.
-   A user can create and edit an episode roadmap.
-   A user can generate standalone and arc-dependent episodes.
-   The system supports all four output formats.
-   A user can review quality and continuity findings.
-   A user can approve/reject individual proposed memory changes.
-   Published episode versions are immutable.
-   A user can read a published episode.
-   The system supports manual and automatic next-episode draft
    generation.

## Continuity and canon

-   Universe, character, narrative, and episode memories are
    represented.
-   Retrieval combines relational filters and semantic search.
-   World truth, character knowledge, and audience knowledge are
    separate.
-   AI generation cannot directly mutate canon.
-   Canonical updates happen transactionally after approval.
-   Rejected proposals do not alter canonical state.
-   Approved changes are applied exactly once.
-   Memory indexing can recover after provider failures.

## Engineering

-   API and worker run as separate processes.
-   BullMQ and LangGraph have distinct responsibilities.
-   Checkpoints persist and workflows can resume.
-   All external inputs and LLM outputs are validated.
-   Ownership is enforced on every protected resource.
-   Migrations work from an empty database.
-   Seed data works.
-   Tests cover critical flows and failure modes.
-   Logs and health checks are available.
-   Setup and architecture documentation is complete.

## Honest handoff

The final report must state: - What is implemented. - What is not
implemented. - Which providers require credentials. - Which deployment
tasks remain. - Which tests were actually run and their results. - Any
known limitations.

------------------------------------------------------------------------

# 22. Implementation Guidance and Important Trade-offs

1.  **Start with domain contracts and persistence.** Do not begin by
    writing a large LangGraph with no stable data model.
2.  **Keep workflows observable.** Persist run state and node-level
    progress in a form the UI can display.
3.  **Keep graph state lean.** Store large artifacts in PostgreSQL and
    pass IDs/references when possible.
4.  **Use structured scene data as the canonical creative artifact.**
    Render formats from it.
5.  **Separate writing from memory extraction.** This prevents the
    writer from defining its own canon.
6.  **Keep canonical and proposed data separate.** This is essential for
    user trust and continuity.
7.  **Use relational retrieval before vector retrieval.** Semantic
    search supplements known relationships; it does not replace them.
8.  **Use evidence-backed validation.** Every continuity issue should
    point to a scene, beat, world rule, or memory source.
9.  **Avoid over-agentic designs.** Use deterministic graph nodes and
    focused model calls. Do not create an agent for every small
    operation.
10. **Bound cost and latency.** Limit retries, scene-level parallelism,
    context size, and model calls.
11. **Do not silently change canon when regenerating.** A regenerated
    episode is a new draft/version until approved.
12. **Keep standalone episodes independent.** They may use universe
    canon but must not accidentally consume or advance an arc roadmap.
13. **Treat cross-arc effects explicitly.** An event intended to affect
    all arcs must be approved with universe scope.
14. **Do not over-normalize scene JSON in the first release.** Preserve
    immutable version snapshots; normalize only when query needs justify
    it.
15. **Make the simplest working product first.** Avoid premature
    microservices, complex event sourcing, or unnecessary agent
    frameworks.

------------------------------------------------------------------------

# 23. Agent Completion Report Template

At the end of each prompt, report using this format:

``` text
## Phase
[Prompt number and name]

## Implemented
- ...

## Important files changed
- ...

## Database/migration changes
- ...

## Commands executed
- ...

## Test results
- Unit:
- Integration:
- Workflow:
- API:
- E2E:
- Typecheck:
- Lint:
- Build:

## Decisions or assumptions
- ...

## Known gaps
- ...

## Next recommended prompt
[Next prompt number and name]
```

Do not mark a test as passed if it was not run. Do not report a feature
as complete if it is only scaffolded.

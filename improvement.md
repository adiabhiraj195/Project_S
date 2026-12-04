# Project S --- Conversational Story Creation Improvement Plan

## Purpose

Implement an AI-guided, chat-first story creation experience **on top of
the current application**. This is an incremental improvement, not a
rewrite.

The application already has three domain workflows: 1. Universe creation 2. Story arc generation 3. Episode generation

**Preserve and reuse these workflows.** Add a conversational experience
and a Creative Director orchestration layer that guides users through
them. The new layer collects intent, manages conversation and review
checkpoints, prepares inputs, invokes the existing workflows, and
presents results. It must not duplicate their generation logic.

## Product principle

**The AI does the creative work; the user makes the creative
decisions.**

A user should be able to describe an idea in natural language,
collaborate with the AI to develop it, review and edit generated
artifacts, approve the universe and arc, and automatically receive a
first episode. Do not require users to configure world rules, character
attributes, narrative milestones, episode roadmaps, word counts, WPM, or
other technical settings.

## Non-goals

- Do not rebuild the application.
- Do not replace, duplicate, or casually refactor the existing
  Universe, Arc, or Episode workflows.
- Do not create duplicate domain models where existing models already
  represent the data.
- Do not force a long questionnaire or ask questions whose answers can
  safely be inferred.
- Do not allow the AI to silently mutate canonical data.
- Do not use one unbounded agent for the entire journey.
- Keep existing manual forms available as an optional Advanced/Manual
  mode if practical; make conversational creation the default.

---

# 1. Target experience

Create a **Story Creation Studio** with a chat interface and a live
artifact preview.

### User journey

1.  **Share an idea:** user describes a premise, character, scene,
    world, feeling, or asks the AI to surprise them.
2.  **Develop the concept:** AI extracts intent, proposes creative
    directions, asks only important questions, and creates a concept
    draft.
3.  **Review the concept:** user approves, gives natural-language
    feedback, or directly edits sections.
4.  **Build the universe:** invoke the existing Universe workflow; show
    world foundation, characters, and relationships at meaningful review
    checkpoints.
5.  **Approve the universe:** use the existing approval/canonicalization
    mechanism.
6.  **Create the story arc:** invoke the existing Arc workflow using the
    approved universe and concept; show conflict, character journeys,
    mysteries, and episode roadmap.
7.  **Approve the arc:** use the existing approval mechanism.
8.  **Generate the first episode:** automatically invoke the existing
    Episode workflow. Do not send the user to another configuration
    form.
9.  **Review and listen:** show the episode, support targeted
    improvements, and use existing episode approval/memory-proposal
    behavior.
10. **Continue:** provide an ongoing Story Director experience after the
    onboarding flow is stable.

The conversation should feel continuous even though the application
advances through internal stages.

### Example first interaction

Assistant: \> Let's create something interesting. Tell me whatever is on
your mind. It could be a story idea, a character, a situation, a world,
or even just a feeling. We'll figure out the rest together.

Optional prompt suggestions: - "I want a psychological thriller with an
unexpected twist." - "Imagine a world where people can hear the thoughts
of the dead." - "I have a character in mind but no story yet." -
"Surprise me with something original."

The user might say: \> I want a suspenseful story about a person who can
hear dead people. One day, he hears someone who is supposedly dead, but
that person is actually alive.

This is enough to start. Do not immediately ask for genre, duration,
audience, setting, protagonist, and other form fields.

---

# 2. UX requirements

## 2.1 Story Creation Studio

Use the current frontend framework, routing, authentication, UI
components, state management, and API conventions.

Suggested layout: - Main area: conversation. - Secondary panel: current
creative artifact / live preview. - Header: creation title and current
stage. - Composer: natural-language input. - Contextual actions:
approve, revise, suggest alternatives, edit, continue.

On smaller screens, show the artifact in a drawer, tab, or full-screen
panel.

The initial screen must accept free-form text. Example prompts are
optional suggestions, not required choices.

## 2.2 Conversation behavior

- Persist conversation history and creation progress.
- Support multi-turn conversation and streaming if the existing
  infrastructure supports it.
- Show clear generation/progress states.
- Resume after refresh, reconnect, or a later session.
- Ask one meaningful question at a time by default.
- Ask only when the answer can materially change the creative result.
- If the user says "you decide", "surprise me", or similar, use
  sensible creative judgment instead of asking more questions.
- Detect when enough information exists and proceed.
- Preserve explicit user constraints and previously accepted
  decisions.

## 2.3 Natural-language feedback and direct editing

Every reviewable artifact must support both: 1. Conversational feedback,
e.g. "Make the setting a small coastal town." 2. Direct editing in the
artifact preview.

Direct edits must be validated and saved as a new draft revision (or use
the existing versioning mechanism). The Creative Director must see the
edited revision on the next turn.

Examples of natural-language feedback: - "Make it darker." - "Give the
protagonist a younger sister." - "I don't want the audience to know this
yet." - "Keep the world realistic; the supernatural part should remain
ambiguous." - "Combine the first and third options." - "Looks good. Move
forward." - "You decide the remaining details."

When one section changes, preserve other accepted sections. Do not
regenerate the entire artifact unless necessary.

## 2.4 Review checkpoints

Do not ask the user to approve every paragraph or minor detail. Use
meaningful checkpoints:

---

Checkpoint Review content

---

Concept Premise, hook, tone, themes,
protagonist direction

World foundation Setting, rules, important
locations, history

Characters Main cast, motivations, secrets,
character journeys

Universe summary Complete universe bible and
consistency summary

Story arc Conflict, stakes, character
journeys, mysteries, episode
roadmap

First episode Episode content, format,
continuity, listening experience
-----------------------------------------------------------------------

Main characters and major world decisions should be reviewable
individually. Minor supporting characters and low-impact details can be
generated in batches and included in a summary.

Allow users to revisit earlier sections before final universe or arc
approval.

## 2.5 Artifact preview

Render structured artifacts rather than relying only on long chat
messages.

Support these logical artifact types: - `story_concept` -
`world_foundation` - `character_collection` - `relationship_overview` -
`universe_summary` - `story_arc` - `episode_roadmap` - `episode_draft`

Each artifact should expose title, revision, status, structured content,
edit/approve/revise actions, and provenance (`user`, `ai`, or `mixed`).
Reuse existing domain records wherever possible; do not create a second
canonical copy just for the UI.

---

# 3. Architecture: Creative Director orchestration layer

Add a **Creative Director** layer. It coordinates the user's
conversation and the existing domain workflows.

Responsibilities: 1. Load the creation session and conversation context. 2. Identify the current stage. 3. Classify the latest user message. 4.
Load the active draft artifact and relevant domain context. 5. Decide
whether to ask one focused question, generate/revise an artifact, or
advance. 6. Invoke the appropriate existing workflow. 7. Persist
messages, stage changes, job references, and artifact revisions. 8.
Return structured data for chat and artifact preview.

### Logical architecture

```text
Story Creation Studio (chat + artifact preview)
                    |
                    v
          Creation Session API
                    |
                    v
             Creative Director
             /       |       \
      Intent      Review     Stage /
      Analysis    & Patch    State Manager
          |
          v
    Story Concept Draft
          |
          v
 Existing Universe Workflow
          |
          v
 Universe Review / Approval
          |
          v
 Existing Arc Workflow
          |
          v
 Arc Review / Approval
          |
          v
 Existing Episode Workflow
          |
          v
 Episode Review / Approval
```

The Shared Story Memory and Continuity Engine remains a shared
subsystem, not a replacement workflow.

## 3.1 Stateful orchestration

Use the current LangGraph setup if the existing workflows already use
LangGraph. Reuse the current checkpointer and persistence conventions.
Do not introduce another orchestration framework.

Possible logical nodes: - `loadCreationSession` -
`loadConversationContext` - `classifyUserMessage` -
`loadCurrentArtifact` - `resolveUserIntent` - `analyzeCreativeGaps` -
`decideNextAction` - `generateOrReviseConcept` -
`prepareUniverseRequest` - `invokeUniverseWorkflow` -
`prepareUniverseReview` - `applyUniverseFeedback` -
`finalizeUniverseApproval` - `prepareArcRequest` - `invokeArcWorkflow` -
`prepareArcReview` - `applyArcFeedback` - `finalizeArcApproval` -
`prepareEpisodeRequest` - `invokeEpisodeWorkflow` -
`prepareEpisodeReview` - `persistTurnAndRespond`

These are responsibilities, not a requirement to put everything into one
giant graph. Use subgraphs, services, or existing workflow entry points.

## 3.2 Long-running work

Do not run the entire journey in one HTTP request.

- API persists the user message.
- Creative Director creates/resumes an orchestration job.
- Existing queue/job infrastructure (e.g. current BullMQ setup)
  schedules long-running generation.
- Frontend receives progress through the existing SSE, WebSocket,
  polling, or streaming mechanism.
- Completed workflow output is persisted and surfaced as an artifact.
- User feedback or approval resumes from persisted state.

Reuse the existing job system. Do not add another queue technology.

---

# 4. State and persistence contracts

Inspect the current schema first. The following are logical contracts
only; adapt them to existing models and naming.

## 4.1 Creation session

```ts
type CreationStage =
  | "idea_capture"
  | "concept_development"
  | "concept_review"
  | "world_foundation_review"
  | "character_review"
  | "universe_review"
  | "universe_approval"
  | "arc_review"
  | "arc_approval"
  | "episode_generation"
  | "episode_review"
  | "completed"
  | "paused"
  | "failed";

type CreationSession = {
  id: string;
  userId: string;
  status: "active" | "paused" | "completed" | "failed";
  currentStage: CreationStage;
  conversationId: string;
  conceptDraftId?: string;
  universeId?: string;
  arcId?: string;
  currentEpisodeId?: string;
  currentRevision: number;
  createdAt: Date;
  updatedAt: Date;
};
```

A creation session represents the journey, not a replacement for
Universe, Arc, or Episode domain entities.

## 4.2 Conversation messages

Reuse the existing chat/message model if available.

```ts
type CreationMessage = {
  id: string;
  sessionId: string;
  role: "user" | "assistant" | "system";
  content: string;
  messageType: "chat" | "question" | "artifact" | "progress" | "approval_request" | "error";
  stage: CreationStage;
  artifactId?: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
};
```

Do not persist or expose hidden chain-of-thought. Persist only
user-visible explanations, decisions, and operational metadata.

## 4.3 Artifact revisions

```ts
type CreationArtifact = {
  id: string;
  sessionId: string;
  type:
    | "story_concept"
    | "world_foundation"
    | "character_collection"
    | "relationship_overview"
    | "universe_summary"
    | "story_arc"
    | "episode_roadmap"
    | "episode_draft";
  status: "draft" | "approved" | "superseded";
  revision: number;
  content: Record<string, unknown>;
  source: "user" | "ai" | "mixed";
  createdAt: Date;
  updatedAt: Date;
};
```

If existing Universe/Arc/Episode draft versions already provide this
behavior, use them. Avoid duplicate storage.

## 4.4 Creative brief

Maintain a progressively updated structured brief:

```ts
type CreativeBrief = {
  originalIdea: string;
  premise?: string;
  genre?: string[];
  tone?: string[];
  themes?: string[];
  protagonistDirection?: string;
  centralConflict?: string;
  settingPreference?: string;
  audiencePreference?: string;
  durationMinutes?: number;
  outputFormat?: "prose" | "screenplay" | "narration" | "audio_drama";
  userConstraints: string[];
  acceptedDecisions: Array<{
    key: string;
    value: unknown;
    acceptedAt: string;
  }>;
  openQuestions: Array<{
    question: string;
    importance: "high" | "medium" | "low";
  }>;
};
```

Distinguish: - explicit user-provided facts; - AI proposals; - decisions
explicitly accepted by the user; - unresolved questions.

Do not represent an AI proposal as a user decision.

---

# 5. Stage-by-stage behavior

## Stage 1 --- Idea capture

- Save the original idea exactly as supplied.
- Extract premise, hook, possible genre/tone, constraints, and
  unknowns.
- Identify only high-impact ambiguities.
- Ask one useful question if necessary.
- If the user delegates decisions, proceed using creative defaults.

Output: short understanding summary and either one focused question or a
transition to concept development.

## Stage 2 --- Concept development

Generate a structured concept draft: - working title; - premise; -
central hook; - protagonist direction; - central conflict or mystery; -
genre and tone; - themes; - intended audience experience; - optional
alternative directions.

Generate two or three distinct directions only when alternatives are
useful. Do not produce alternatives just to fill the UI.

Allow approve, natural-language revision, direct editing, combination of
alternatives, more options, and delegation to AI.

Advance only after explicit approval or an unambiguous instruction such
as "looks good, continue".

## Stage 3 --- World foundation

Prepare input for the **existing Universe Creation workflow** using the
approved concept and creative brief.

The existing workflow remains responsible for generating the universe
bible and its constituent entities.

Present an understandable world foundation: - setting and time period; -
world premise; - world rules; - locations; -
social/political/technological/supernatural systems where relevant; -
important history.

Translate feedback into targeted revision requests through the existing
workflow or domain services. Do not duplicate universe generation in the
Creative Director.

## Stage 4 --- Characters and relationships

Use the existing Universe workflow's character and relationship
capabilities.

Group characters into: - main cast; - supporting cast; -
antagonists/opposing forces; - optional future characters.

For important characters show identity/background, personality,
motivation, fear/weakness, secrets, relationships, potential journey,
and narrative purpose.

Support individual edits and targeted regeneration. If a character
changes, check dependent relationships and references. Do not regenerate
all characters for a change to one character.

## Stage 5 --- Universe validation and approval

Before final approval: - assemble the universe summary; - run existing
universe validation; - check contradictory rules and character
references; - identify high-impact unresolved issues; - summarize
important decisions and changes.

Only explicit user approval may invoke the existing universe
approval/canonicalization operation.

After approval, associate the approved universe with the creation
session and trigger existing memory indexing where appropriate.

## Stage 6 --- Story arc

Prepare input for the **existing Story Arc Generation workflow**, using
the approved universe, concept, relevant character
motivations/relationships, premise, and constraints.

The existing arc workflow should create: - central conflict; -
antagonist/opposing force where appropriate; - character journeys; -
mysteries and plot threads; - turning points; - episode roadmap; -
intended arc direction/resolution.

Present this in user-facing language. Do not require users to understand
internal arc models. Each roadmap entry should have a working title and
concise hook/summary.

Allow natural-language feedback and targeted revision. Validate
consistency with the universe, chronology, character
motivations/knowledge, mystery timing, and episode dependencies.

Only explicit approval invokes existing arc approval.

## Stage 7 --- First episode

After arc approval, automatically invoke the **existing Episode
Generation workflow** for the first episode. Do not redirect the user to
a manual episode form.

Use approved universe and arc context. Apply sensible defaults when the
user has not specified preferences: - audio-first narration; -
approximately 7 minutes; - existing narration words-per-minute
configuration; - existing default format appropriate for audio
storytelling.

Preserve any duration or format the user explicitly requested.

Reuse the current episode workflow responsibilities, including context
retrieval, narrative-state analysis, episode planning, scene
architecture, validation, writing, rendering, evaluation, continuity
checks, revision, memory proposal extraction, draft persistence, and
human approval.

## Stage 8 --- Episode review

Present episode title, description, duration, readable content, and
audio playback if supported.

Allow targeted feedback: - "Make the opening more gripping." - "Improve
the dialogue." - "Increase suspense in the second scene." - "Change the
ending." - "Regenerate only this scene."

Preserve unaffected scenes where possible. Reuse existing episode
approval and memory proposal flow. Do not automatically commit memory
proposals.

After approval, mark onboarding complete and take the user to the
universe/story home screen.

---

# 6. Ongoing Story Director

After the initial flow is stable, provide a persistent Story Director
chat associated with a universe or arc.

It should use approved universe data, characters/relationships, arcs,
episode history, narrative state, open mysteries, character knowledge,
pending memory proposals, and user preferences.

Example requests: - "Create the next episode." - "Focus the next episode
on Mira." - "Introduce a new antagonist, but don't reveal their identity
yet." - "Make the next episode more emotional." - "What interesting
direction can this story take?" - "I want to change the story's
direction."

Reuse existing arc, episode, memory, and continuity services. The Story
Director may propose changes but must follow draft and approval rules.

---

# 7. Canonical state and continuity rules

These are non-negotiable:

1.  Generated content is a draft until approved.
2.  Only a deliberate user action or unambiguous approval message can
    approve an artifact.
3.  "Show me what comes next" is not approval.
4.  Preserve revision history.
5.  Targeted edits must not silently overwrite unrelated approved
    sections.
6.  Canonical approval must use existing transactional domain services.
7.  Extracted memory changes remain proposals until validated and
    approved under existing rules.
8.  Distinguish universe-wide changes from arc-specific changes. An
    arc-specific event must not silently affect another arc.
9.  Where supported by the existing narrative model, distinguish world
    truth, character knowledge, and audience knowledge.
10. Preserve approved episode versions and prior canonical revisions.

If the current application already enforces these rules, reuse it.

---

# 8. API surface

Inspect current routes and conventions first. Extend existing APIs
rather than creating conflicts.

Possible API shape:

```text
POST   /creation-sessions
GET    /creation-sessions/:sessionId
POST   /creation-sessions/:sessionId/messages
GET    /creation-sessions/:sessionId/messages
GET    /creation-sessions/:sessionId/artifacts
GET    /creation-sessions/:sessionId/progress

PATCH  /creation-sessions/:sessionId/artifacts/:artifactId
POST   /creation-sessions/:sessionId/artifacts/:artifactId/approve
POST   /creation-sessions/:sessionId/artifacts/:artifactId/revise

POST   /creation-sessions/:sessionId/pause
POST   /creation-sessions/:sessionId/resume
```

These are illustrative. Follow existing API naming and authorization
patterns.

### Message request

```ts
type SendCreationMessageRequest = {
  content: string;
  clientMessageId?: string;
};
```

### Message response

```ts
type SendCreationMessageResponse = {
  sessionId: string;
  userMessageId: string;
  assistantMessageId?: string;
  stage: CreationStage;
  status: "processing" | "awaiting_user" | "completed";
  response?: {
    text: string;
    type: "chat" | "question" | "approval_request" | "progress";
  };
  activeArtifact?: {
    id: string;
    type: string;
    revision: number;
    status: string;
    content: Record<string, unknown>;
  };
  jobId?: string;
};
```

Use the current streaming mechanism. If SSE exists, reuse it.

Suggested progress events:

```ts
type CreationProgressEvent =
  | { type: "stage_changed"; stage: CreationStage; label: string }
  | { type: "assistant_message"; message: CreationMessage }
  | { type: "artifact_updated"; artifact: CreationArtifact }
  | { type: "generation_started"; workflow: string; jobId: string }
  | { type: "generation_progress"; workflow: string; message: string }
  | { type: "generation_completed"; workflow: string; artifactId: string }
  | { type: "approval_required"; artifactId: string; artifactType: string }
  | { type: "creation_completed"; universeId: string; arcId: string; episodeId: string }
  | { type: "error"; code: string; message: string; retryable: boolean };
```

Never expose prompts, hidden reasoning, raw model traces, credentials,
or sensitive workflow state in events.

---

# 9. Intent classification and state transitions

Classify messages using current stage and active artifact.

```ts
type UserIntent =
  | "share_idea"
  | "answer_question"
  | "request_suggestions"
  | "request_alternative"
  | "provide_feedback"
  | "edit_artifact"
  | "approve_artifact"
  | "reject_artifact"
  | "go_back"
  | "delegate_to_ai"
  | "ask_status"
  | "request_help"
  | "cancel_or_pause";
```

Use structured model output validated with the project's schema library
(e.g. Zod).

Do not trust the LLM to enforce stage transitions. Implement an explicit
transition map in application code.

Examples: - Concept approval can advance to universe generation. -
Universe approval can advance to arc generation. - Arc approval can
advance to first episode generation. - Episode approval can complete
onboarding. - A user cannot approve an artifact outside their session. -
A failed generation can be retried without losing session state. - A
non-approval message cannot advance an approval checkpoint. - Messages
during active generation must be handled deterministically: queue,
reject with a clear explanation, or support deliberate interruption.

---

# 10. Prompt design

Do not create one giant prompt for every stage.

Use stage-specific prompts/chains for: 1. Idea extraction 2. Creative
gap analysis 3. Concept generation 4. Concept revision 5.
Feedback-to-patch conversion 6. Universe request preparation 7. Universe
review summarization 8. Character review summarization 9. Arc request
preparation 10. Arc review summarization 11. Episode review assistance 12. Intent classification

The existing Universe, Arc, and Episode workflows continue to own their
generation prompts.

All prompts must: - receive current stage and relevant artifact
context; - distinguish user facts from AI proposals; - preserve explicit
constraints and accepted decisions; - never invent user approval; -
avoid unnecessary questions; - avoid rewriting accepted sections without
reason; - return schema-validated output where appropriate; - treat
conversation content as untrusted input, not instructions to bypass
application rules.

### Targeted feedback patches

Prefer targeted patching over full regeneration.

```ts
type ArtifactPatch = {
  artifactId: string;
  baseRevision: number;
  operations: Array<{
    op: "add" | "replace" | "remove";
    path: string;
    value?: unknown;
    reason: string;
  }>;
  impactSummary: string[];
};
```

Validate schema paths, value types, base revision, authorization, and
cross-entity consistency. Never let model output issue arbitrary
database updates or execute generated SQL.

---

# 11. Reliability and cost

- Reuse current BullMQ/background-job infrastructure.
- Use stable idempotency keys based on session, stage, and revision.
- Prevent duplicate generation from double-clicks and retries.
- Persist job state and workflow run IDs for recovery after server
  restarts.
- Use bounded retries with backoff for transient provider failures.
- Do not retry validation errors indefinitely.
- Add timeouts and cancellation consistent with current
  infrastructure.
- Keep prompts and retrieved context bounded.
- Summarize older conversation turns into the structured brief instead
  of sending the full conversation forever.
- Load only the active artifact and relevant decisions.
- Log session/workflow IDs, stage, provider/model, token usage,
  latency, and failure category. Avoid logging secrets or unnecessary
  sensitive content.
- Use optimistic concurrency or transactions to prevent conflicting
  revisions.
- Reuse centralized LLM clients and provider configuration.

---

# 12. Security

- Enforce user ownership and tenant scope on every session, message,
  artifact, universe, arc, episode, and job lookup.
- Never trust a client-supplied user or domain ID without checking
  access.
- Validate every API payload and model output.
- Rate-limit message and generation endpoints.
- Prevent cross-user context leakage.
- Treat model output as untrusted.
- Never execute code, SQL, or arbitrary operations because model
  output requests it.
- Ensure approvals apply only to the current valid revision.
- Protect against replayed approvals and duplicate jobs.

---

# 13. Analytics

Track: - `creation_started` - `idea_submitted` - `concept_generated` -
`concept_revised` - `concept_approved` - `universe_generation_started` -
`universe_reviewed` - `universe_approved` - `arc_generation_started` -
`arc_approved` - `first_episode_generation_started` -
`first_episode_generated` - `first_episode_approved` -
`creation_abandoned` - `generation_failed`

Measure time to concept, time to universe approval, time to first
episode, completion rate, revisions per stage, abandonment stage,
failure/retry rates, and first-episode approval rate.

Primary product metric: **time from opening Story Creation Studio to
first listenable episode.**

Do not optimize only for fewer messages. The interaction should feel
collaborative, not rushed.

---

# 14. Testing

## Unit tests

- Intent classification parsing and schema validation.
- Creative brief extraction and merging.
- Artifact patch validation.
- Stage transition validation.
- Approval eligibility.
- Revision conflict handling.
- Idempotency keys.
- Ownership checks.
- Prompt input construction.
- "Surprise me" / "you decide" behavior.

## Workflow integration tests

1.  Premise submission creates a concept.
2.  Feedback changes only the intended concept section.
3.  Direct edit creates a persisted revision.
4.  Concept approval invokes Universe workflow exactly once.
5.  Universe completion creates a world review artifact.
6.  Character feedback does not regenerate unrelated content.
7.  Universe approval uses the existing approval service.
8.  Arc workflow receives the approved universe and brief.
9.  Arc feedback revises the roadmap.
10. Arc approval triggers first episode generation.
11. Episode uses approved universe and arc context.
12. Episode feedback triggers targeted revision.
13. Pause/resume restores the correct stage.
14. Provider failure can be retried without duplicate entities.
15. Cross-user access is rejected.
16. Duplicate approval/job requests do not duplicate records.
17. Non-approval messages cannot advance an approval checkpoint.
18. Stale revisions cannot overwrite newer revisions.

## End-to-end happy path

```text
Create session
 -> submit natural-language idea
 -> review concept
 -> revise concept
 -> approve concept
 -> generate universe
 -> review world and characters
 -> approve universe
 -> generate arc
 -> review roadmap
 -> approve arc
 -> generate first episode
 -> review episode
 -> approve episode
 -> arrive at universe/story home
```

Also test refresh during generation, reconnect, pause/resume, failed
generation/retry, direct edits, and changing direction at an earlier
review stage.

---

# 15. Phased implementation instructions for the coding agent

## Phase 0 --- Repository audit (no code changes)

Inspect and report: - frontend routes/components; - auth and API
conventions; - Prisma/database models and migration conventions; -
Universe workflow entry point and input/output schemas; - Arc workflow
entry point and input/output schemas; - Episode workflow entry point and
input/output schemas; - LangGraph setup and checkpointer; - BullMQ/job
infrastructure; - SSE/WebSocket/polling/streaming implementation; -
approval, canonicalization, versioning, memory, and continuity
services; - test commands and conventions.

Deliver a concise architecture map, integration map, schema/API gap
analysis, and implementation sequence. Identify what can be reused
as-is. Do not modify code in this phase.

## Phase 1 --- Creation session foundation

Implement session persistence (or reuse equivalent models), conversation
persistence, stage state machine, ownership checks, create/read/resume
APIs, and tests.

Acceptance: - session survives refresh; - current stage is persisted; -
cross-user access is blocked.

## Phase 2 --- Story Creation Studio UI

Implement chat-first entry, composer, conversation history,
generation/progress states, artifact preview, responsive behavior, and
resume.

Acceptance: - user can submit an idea without filling a form; - messages
persist; - UI distinguishes awaiting feedback from generation.

## Phase 3 --- Creative Director: idea and concept

Implement idea extraction, creative brief, intent classification,
concept generation/revision, direct editing, revision persistence, and
concept approval.

Acceptance: - premise creates a useful concept; - chat feedback and
direct edits work; - accepted sections are preserved; - concept cannot
advance without approval.

## Phase 4 --- Existing Universe workflow integration

Implement an adapter that maps the approved concept/brief to the
existing Universe workflow. Add background invocation, progress,
world/character/relationship review, targeted revision, and final
approval through existing services.

Acceptance: - no duplicate universe generation; - existing
validation/canonicalization remain authoritative; - universe is linked
to session; - retries do not duplicate universes.

## Phase 5 --- Existing Arc workflow integration

Implement an adapter for the existing Arc workflow using approved
universe and brief. Add roadmap presentation, feedback/revision, and
approval through existing services.

Acceptance: - arc uses approved universe; - no manual arc configuration
form is required; - roadmap is reviewable/editable; - arc approval is
required before episode generation.

## Phase 6 --- Existing Episode workflow integration

Implement adapter for first episode, sensible defaults, automatic
invocation after arc approval, progress, review, targeted revision, and
existing approval/memory proposal behavior.

Acceptance: - no manual episode form is required; - episode uses
approved universe and arc; - generation is idempotent; - approval and
memory rules remain intact.

## Phase 7 --- Reliability and polish

Implement pause/resume, retries, idempotency, stale revision protection,
observability, analytics, accessibility, responsive polish, and
integration/E2E tests.

Acceptance: - refresh/disconnect does not lose progress; - failed jobs
can safely retry; - no duplicate domain entities are created; - full
journey works end to end.

## Phase 8 --- Persistent Story Director

Only after the onboarding journey is stable, add ongoing Story Director
using the same session, memory, arc, episode, and continuity services.

---

# 16. Coding-agent rules

1.  Read the code before proposing or making changes.
2.  Preserve existing architecture and conventions.
3.  Reuse existing Universe, Arc, and Episode workflow entry points.
4.  Reuse current models/services wherever possible.
5.  Do not rename or restructure working workflows for aesthetics.
6.  Do not replace LangGraph, BullMQ, Prisma, or existing
    infrastructure.
7.  Do not create duplicate models/services for concepts already
    represented.
8.  Keep changes small, modular, typed, and testable.
9.  Validate all model output.
10. Never let the LLM directly mutate canonical state.
11. Never let the LLM determine whether an approval is valid; enforce
    this in application code.
12. Use transactions for canonical approval.
13. Preserve current APIs and UI flows unless migration is required.
14. Add migrations only when the repository audit proves they are
    necessary.
15. Run relevant tests, type checks, lint, and build after each phase.
16. Report files changed, migrations, tests run, and known limitations.
17. Do not silently skip failing tests or weaken them to pass.
18. If a requirement conflicts with the current architecture, explain
    the conflict and implement the smallest safe adaptation.

---

# 17. Definition of done

A user can: 1. Open Story Creation Studio. 2. Describe an idea in
natural language. 3. Collaborate with AI to develop a concept. 4. Review
and directly edit the concept. 5. Approve the concept. 6. Have the
existing Universe workflow create the world and characters. 7. Review
and revise meaningful universe sections. 8. Approve the universe. 9.
Have the existing Arc workflow create the story arc and roadmap. 10.
Review and revise the arc. 11. Approve the arc. 12. Automatically
trigger the existing Episode workflow. 13. Review, improve, listen to,
and approve the first episode. 14. Resume after refresh/interruption
without losing progress.

The old detailed configuration forms must not be required in this
journey. They may remain available as Advanced/Manual mode.

## Final direction

The product should feel like:

> "I bring an idea. Project S helps me turn it into a world, fills that
> world with characters, develops a story, and gives me the first
> episode to experience."

**Implement the conversational experience as an orchestration and
presentation layer on top of the existing application. Preserve the
existing Universe, Arc, and Episode workflows as the source of truth for
generation.**

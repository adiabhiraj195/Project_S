# Task: Upgrade the Creative Director into an Intelligent Conversational Story Development Agent

You are working on an existing AI-powered story creation application. Your task is to improve the existing Creative Director orchestration system so that it behaves like an intelligent creative collaborator rather than a basic intent classifier.

**Important: Do not rebuild the application. Do not replace the existing workflows. Extend and improve the existing architecture while preserving its established contracts and behavior.**

## 1. First: Understand the Existing Codebase

Before modifying anything, inspect the repository thoroughly.

Focus on these existing components:

### Frontend
- `apps/web/src/app/studio/page.tsx`
- `apps/web/src/app/studio/[sessionId]/page.tsx`
- `apps/web/src/components/studio/StoryCreationStudio.tsx`
- `apps/web/src/components/studio/ChatTimeline.tsx`
- `apps/web/src/components/studio/ComposerBar.tsx`
- `apps/web/src/components/studio/ArtifactPreviewPanel.tsx`

### Backend
- `apps/api/src/modules/creation-sessions/routes.ts`
- `packages/domain/src/services/creation-session-service.ts`

### Worker and orchestration
- `apps/worker/src/workflows/creative-director.ts`
- `apps/worker/src/worker.ts`
- Existing creation state machine and approval validation logic.
- Existing intent classification, concept generation, concept revision, and artifact persistence services.

### Existing architecture

The application already has three domain workflows:

1. Universe Creation
2. Story Arc Generation
3. Episode Generation

The Creative Director orchestrates these workflows.

The current conversation pipeline is approximately:

`loadBoundedContext → classifyIntent → executeDirectorTurn`

During `idea_capture`, it uses:
- `director.idea-extractor.v1`
- `director.gap-analyzer.v1`
- `director.concept-generator.v1`

During concept revision, it uses:
- `director.concept-reviser.v1`
- `buildConceptDiffPatches()`
- `applyRevisionPatchesWithRecovery()`

Approval is handled through:
- `handleConversationalApproval()`
- `validateApprovalGate()`
- The existing creation state machine.

Understand all relevant types, database models, migrations, workflow contracts, and existing tests before making changes.

Do not assume the architecture described here is perfectly aligned with the current repository. Verify it.

After inspection, write a short implementation plan and then proceed with implementation. Do not stop after writing the plan.

---

# 2. Product Objective

Transform the Creative Director into an AI creative partner that takes a user's initial story idea and progressively develops it into a complete, coherent story concept.

The user experience should work like this:

1. User describes an initial story idea in natural language.
2. AI understands the idea and identifies its creative potential.
3. AI discusses the idea with the user, asking relevant questions only when necessary.
4. AI proposes creative directions and makes recommendations.
5. AI progressively develops a complete story concept.
6. The user can provide natural-language feedback or directly edit the concept artifact.
7. AI incorporates feedback while preserving previously accepted decisions.
8. AI evaluates whether the concept is ready.
9. AI presents the complete concept for review.
10. After concept approval, AI presents a separate Universe Creation Brief.
11. AI explicitly asks permission to build the universe.
12. Only after explicit authorization does the existing Universe Creation workflow execute.
13. Existing Story Arc and Episode workflows continue as they currently do.

The experience must feel like a creative conversation, not a multi-step form.

The AI should not simply agree with every user idea. It should provide creative judgment, identify weaknesses, highlight contradictions, suggest alternatives, and explain its recommendations.

---

# 3. Introduce Persistent Creative State

The biggest architectural improvement should be the introduction of persistent creative state.

Do not rely only on the conversation history and current artifact to understand the creative direction.

Introduce or extend the existing session state with two logical concepts.

## A. Creative Brief

The Creative Brief represents the evolving understanding of the story.

It should contain relevant fields such as:

- Working title
- Core premise
- Genre
- Tone
- Narrative hook
- Protagonist direction
- Central conflict
- Central mystery, if applicable
- Setting direction
- Themes
- Stakes
- Intended audience, if relevant
- User constraints
- Open creative questions

Use appropriate optional fields. Do not force every field to be populated.

## B. Creative Decision State

This tracks the history and status of important creative decisions.

Each decision should capture:

- Decision identifier
- Topic or field
- Current value
- Status
- Origin
- User feedback or rationale
- Related sections
- Revision/version information

Suggested statuses:

- `user_established`
- `ai_proposed`
- `user_approved`
- `user_rejected`
- `needs_clarification`

Suggested origins:

- `user`
- `ai`
- `system`

Examples:

- User explicitly says the protagonist is a doctor → `user_established`.
- AI proposes a supernatural explanation → `ai_proposed`.
- User accepts the supernatural explanation → `user_approved`.
- User rejects a detective protagonist → `user_rejected`.

Preserve rejected decisions so the AI does not repeatedly suggest ideas the user has already rejected.

### Persistence requirements

Inspect the current database architecture and reuse existing persistence mechanisms wherever possible.

If new tables or fields are necessary, add proper Prisma schema changes and migrations.

Creative state must survive:
- Page refreshes.
- Worker restarts.
- Conversation continuation.
- LangGraph checkpoint restoration.
- Artifact revisions.

Do not store the only copy of creative state inside transient LangGraph state.

Maintain a clear distinction between canonical domain data, creative drafts, and approved decisions.

---

# 4. Improve the Creative Director Decision Pipeline

Keep the existing orchestration architecture where possible.

You may introduce additional internal nodes or services, but do not create unnecessary graph complexity.

The logical pipeline should become:

`loadBoundedContext`
→ `understandUserIntent`
→ `assessCreativeState`
→ `decideCreativeAction`
→ `executeDirectorAction`
→ `persistAndRespond`

These can be implemented as LangGraph nodes or well-defined internal services, depending on the existing architecture.

## A. Understand User Intent

Identify what the user is trying to accomplish.

Possible intents include:

- Provide a new story idea.
- Answer a creative question.
- Request an explanation.
- Give feedback.
- Revise a concept.
- Explore alternatives.
- Delegate creative decisions.
- Approve the current artifact.
- Authorize universe creation.
- Navigate backward.
- Retry a failed operation.
- Pause the session.

Use structured LLM output with runtime schema validation.

Do not allow the LLM to directly decide whether an approval or workflow execution is legally permitted.

Preserve existing deterministic fast paths where useful.

## B. Assess Creative State

This is a new important capability.

Before deciding what to do, evaluate:

- What does the user currently want?
- What has already been established?
- Which decisions are approved?
- Which decisions are only AI proposals?
- What has the user rejected?
- What important information is missing?
- Does the latest feedback affect other concept sections?
- Is the concept sufficiently developed?
- What is the most useful next conversational action?

Example:

Current concept:
- Protagonist is a detective.
- Genre is supernatural thriller.
- The protagonist hears voices of dead people.

User says:

"I don't think the protagonist should be a detective. Maybe someone who works in a hospital would make more sense."

Expected assessment:

- Intent: provide creative feedback.
- Target: protagonist.
- Recommended action: revise protagonist.
- Dependent sections: narrative hook and central conflict.
- Clarification required: no.
- Stage advancement: no.

The AI should revise the concept directly and explain the creative implications.

## C. Decide Creative Action

Introduce a typed action contract.

Possible actions:

- `ask_question`
- `develop_concept`
- `revise_concept`
- `present_concept_review`
- `prepare_universe_brief`
- `revise_universe_brief`
- `request_universe_confirmation`
- `start_universe_generation`
- `handle_question`
- `explore_alternatives`

Validate every proposed action against the current stage and application rules.

The LLM may recommend an action, but application code must validate and execute it.

---

# 5. Improve the Idea Discovery and Concept Development Loop

Improve the existing `handleIdeaCaptureTurn()` instead of creating an entirely separate story-generation pipeline.

The current implementation uses an idea extractor, gap analyzer, and concept generator.

Retain these capabilities but improve their behavior.

## A. Extract Creative Intent

Extract:

- Core story premise.
- What makes the idea interesting.
- Genre direction.
- Tone.
- Potential protagonist.
- Central conflict.
- Narrative hook.
- User constraints.
- Uncertainties.

Do not assume the user's initial description contains all necessary information.

## B. Dynamic Questioning

Replace the fixed strategy of asking up to two clarification questions with dynamic questioning.

Rules:

1. Ask one question at a time by default.
2. Ask only when an unresolved decision materially affects the story.
3. Do not ask questions whose answers can safely be developed by the AI.
4. Include a recommendation with important questions.
5. Explain briefly why the question matters.
6. If the user delegates, make a creative decision and record it as AI-proposed.
7. If enough information exists, develop the concept instead of asking more questions.

Example:

User:

"A person can hear dead people, but one of the voices belongs to someone who is supposedly dead but is actually alive."

Weak response:

"What genre do you want? Who is the protagonist? Where does the story happen?"

Better response:

"There's an interesting contradiction here: the protagonist trusts voices from the dead, but one of those voices may belong to someone manipulating them while still alive.

I think this could work particularly well as a psychological mystery with supernatural ambiguity.

One important creative decision: should the story eventually establish that these voices are genuinely supernatural, or should the audience remain uncertain about what's happening?"

The AI should make creative suggestions, not merely collect requirements.

## C. Progressive Concept Development

The concept should evolve over multiple turns.

Use the existing `story_concept` artifact as the primary evolving creative document.

A concept can contain:

- Working title
- Core premise
- Genre and tone
- Narrative hook
- Protagonist direction
- Central conflict
- Central mystery
- Setting direction
- Themes
- Stakes
- Narrative potential

Generate only what is appropriate for the current stage.

When new feedback arrives:

- Preserve approved decisions.
- Revise the relevant sections.
- Identify dependent sections.
- Update affected sections when logically necessary.
- Do not unnecessarily rewrite the entire artifact.
- Preserve the artifact revision history.

The user must be able to revise through both chat and direct artifact editing.

Both interaction methods must update the same underlying draft consistently.

---

# 6. Add Concept Readiness Evaluation

Before presenting the concept for final review, evaluate its quality.

Create an `evaluateConceptReadiness()` capability.

Evaluate:

1. Is the premise understandable?
2. Does the story have a compelling narrative hook?
3. Is there a reasonably clear protagonist direction?
4. Is there a central conflict or mystery?
5. Are genre and tone sufficiently clear?
6. Does the idea have enough narrative potential for a larger story?
7. Are there high-impact contradictions?
8. Have user constraints been respected?
9. Are any critical creative decisions unresolved?

Return structured output:

- `isReady`
- `readinessScore` (optional, only if meaningful)
- `blockingIssues`
- `warnings`
- `strengths`
- `recommendedNextAction`

Do not make the readiness score the sole approval condition.

Do not require arbitrary information such as character names, exact locations, or detailed world rules if these can be generated during Universe Creation.

If the concept is not ready:
- Identify the most important unresolved issue.
- Explain why it matters.
- Ask one focused question or provide a recommendation.

If ready:
- Present the complete concept.
- Invite feedback or approval.

---

# 7. Separate Concept Approval from Universe Creation Authorization

This is a critical requirement.

The user approving a concept does NOT automatically authorize Universe Creation.

Introduce a new stage:

`universe_creation_confirmation`

Follow the existing state machine patterns and add the required transition validations.

The journey should be:

`idea_capture`
→ `concept_review`
→ `universe_creation_confirmation`
→ `universe_building`
→ Existing subsequent stages.

Adapt this to the actual existing state machine rather than blindly replacing its current stage definitions.

## A. Concept Approval

When the user approves the concept:

- Validate the active concept revision.
- Record the approval.
- Preserve its revision/version reference.
- Prepare the Universe Creation Brief.
- Do not trigger Universe Creation yet.

## B. Generate Universe Creation Brief

Create a new capability:

`generateUniverseCreationBrief()`

This brief is not the generated universe itself.

It should summarize what the existing Universe Creation workflow is going to build.

Include:

- Working universe title.
- Universe type.
- Genre and tone.
- Setting direction.
- World characteristics.
- Important world rules or assumptions.
- Planned characters and their roles, where known.
- Relationships and conflicts.
- Narrative foundation.
- Creative direction.
- What the Universe Creation workflow will establish.
- What happens after universe creation.

Make the brief clear enough that the user understands what will be created.

Example:

"Here's what I'm going to build:

A dark supernatural mystery universe centered around a hospital where certain patients communicate with people who have supposedly died.

The world will maintain ambiguity between supernatural phenomena and human manipulation. The central character will be a hospital employee whose unusual ability gradually reveals a larger conspiracy.

I'll establish:
- The universe's foundational rules.
- The hospital and important locations.
- Main characters and their relationships.
- The central mystery and narrative conflicts.

After this, we'll create the first story arc and develop its opening episode."

## C. Explicit Universe Creation Confirmation

The application must explicitly ask:

"Are you ready for me to build this universe?"

The UI should support a clear primary action:

`Build this universe`

The user may also authorize it through natural language.

However, approval must be explicit and contextual.

Examples of explicit authorization:
- "Yes, build this universe."
- "Go ahead and create it."
- Clicking the `Build this universe` button.

Examples that must NOT trigger generation:
- "Looks interesting."
- "I like the direction."
- "Surprise me."
- "You decide."
- "Let's explore this further."
- "What if we change the setting?"

Delegating creative decisions is not execution authorization.

## D. Server-Side Authorization Validation

Implement:

`validateUniverseCreationAuthorization()`

Before triggering the existing Universe Creation workflow, verify:

1. The current session belongs to the authenticated user.
2. The current stage is `universe_creation_confirmation`.
3. The active concept is approved.
4. The Universe Creation Brief exists and is valid.
5. The authorization refers to the current concept and brief revisions.
6. Explicit user authorization exists.
7. No equivalent universe-generation operation has already been triggered.

Only then:

- Persist the authorization record.
- Transition to `universe_building`.
- Dispatch the existing Universe Creation workflow.
- Persist the workflow/job reference.
- Ensure the operation is idempotent.

Never rely solely on an LLM response or prompt instruction to authorize execution.

Never trigger Universe Creation merely because the user says "surprise me."

---

# 8. Preserve Existing Workflow Integrations

Do not rewrite these existing workflows:

1. Universe Creation.
2. Story Arc Generation.
3. Episode Generation.

The Creative Director should orchestrate them using their existing services and contracts.

The only intended change is that Universe Creation should now be triggered after explicit authorization through the new confirmation stage.

Story Arc and Episode generation should continue using their current execution paths.

Preserve:

- BullMQ scheduling and retry behavior.
- LangGraph checkpointing.
- PostgreSQL persistence.
- Existing artifact versioning.
- Existing approval validation.
- Existing canonicalization transactions.
- Existing workflow observability.
- Existing error recovery.

AI-generated content must remain a draft until the user approves it.

The AI must never directly mutate canonical universe, character, arc, or episode state without the existing approval/canonicalization mechanisms.

---

# 9. Improve Conversational UX

The conversation should feel natural and context-aware.

Implement or improve the following behaviors:

### User feedback

When the user provides feedback, update the relevant artifact sections and explain what changed.

### Direct artifact editing

When the user edits an artifact directly, update the same creative state and preserve the artifact's revision history.

### Questions

If the user asks why a recommendation was made, answer the question without advancing the stage.

### Alternatives

If the user requests alternatives, generate meaningful alternatives and explain their differences.

### Rejected directions

Do not suggest rejected ideas again unless the user explicitly revisits them.

### Navigation

Allow the user to return to previous creative decisions where existing state-machine rules permit it.

### Loading and progress

Reuse the current SSE and polling architecture.

Do not introduce unnecessary new transport mechanisms.

The UI should clearly distinguish:

- Concept being developed.
- Concept ready for review.
- Concept approved.
- Universe brief awaiting confirmation.
- Universe generation in progress.
- Universe generation completed.

Provide appropriate artifact actions at each stage.

---

# 10. Prompt Engineering Requirements

Review and improve the existing prompt templates:

- `director.intent-classifier.v1`
- `director.idea-extractor.v1`
- `director.gap-analyzer.v1`
- `director.concept-generator.v1`
- `director.concept-reviser.v1`
- `director.feedback-to-patch.v1`

Add new prompt templates only when needed.

Every prompt should have:

- Clear role.
- Relevant bounded context.
- Explicit task.
- Structured output schema.
- Decision constraints.
- User preference preservation.
- Rejection history awareness.
- Instructions to avoid unnecessary questions.
- Instructions to provide creative judgment.

The Creative Director should not behave like an overly agreeable chatbot.

It should be willing to say:
- A plot direction is weak.
- A proposed twist is predictable.
- A character motivation is inconsistent.
- Two story elements contradict each other.
- A different direction would create stronger narrative tension.

However, recommendations must be constructive and explain their reasoning.

Validate all LLM outputs using runtime schemas.

Treat model output as untrusted data.

---

# 11. Reliability, Concurrency and Security

Maintain production-grade behavior.

Pay particular attention to:

- Idempotency of messages and workflow dispatch.
- Concurrent user messages.
- Duplicate authorization requests.
- Stale artifact revisions.
- Stale approval requests.
- Worker retries.
- Checkpoint restoration.
- Database transaction boundaries.
- Session ownership.
- Authorization validation.
- Invalid stage transitions.
- Partial failures between database persistence and queue dispatch.

Use existing transactional outbox or dispatch reliability mechanisms if the repository already has them.

Do not introduce a new queue or redundant state-management mechanism.

Ensure that a retried worker cannot accidentally generate duplicate universes.

---

# 12. Testing Requirements

Add tests for the new and modified behavior.

## Creative discovery tests

- Initial idea with sufficient information.
- Initial idea with insufficient information.
- Ambiguous premise.
- User delegates creative decisions.
- User provides new constraints.
- User rejects a proposed direction.

## Concept revision tests

- Protagonist change updates dependent sections.
- Approved decisions are preserved.
- Rejected decisions are not suggested again.
- Direct artifact edits update creative state.
- Natural-language feedback produces targeted patches.
- Revision conflicts are handled safely.

## Readiness tests

- Complete concept passes.
- Missing protagonist direction produces a useful question.
- Missing character names do not block readiness.
- Contradictions are identified.
- User constraints are validated.

## Approval and authorization tests

- Concept approval does not trigger Universe Creation.
- Universe brief is generated after concept approval.
- "Looks good" does not trigger Universe Creation.
- "Surprise me" does not trigger Universe Creation.
- "Yes, build this universe" authorizes generation when the confirmation stage is active.
- Authorization against a stale concept revision is rejected.
- Duplicate authorization does not enqueue duplicate generation.
- Invalid stage transitions are rejected.
- Existing approval behavior for Arc and Episode workflows remains intact.

## Integration tests

- Full journey from initial idea to universe confirmation.
- Full journey from confirmation into existing Universe Creation.
- Existing Arc Generation continues working.
- Existing Episode Generation continues working.
- Session recovery after worker restart.

Use the repository's existing test framework and conventions.

---

# 13. Implementation Strategy

Implement incrementally.

### Phase 1: Inspect and document
- Understand current domain contracts.
- Identify reusable functionality.
- Identify required schema/state changes.
- Document the implementation plan.

### Phase 2: Creative state
- Add persistent Creative Brief.
- Add Creative Decision State.
- Integrate them into bounded context loading and persistence.

### Phase 3: Creative reasoning
- Improve intent understanding.
- Add creative-state assessment.
- Add action selection and validation.
- Improve idea extraction and dynamic questioning.
- Improve concept development and targeted revision.

### Phase 4: Concept readiness
- Implement concept readiness evaluation.
- Integrate it into concept review.
- Preserve current approval behavior where possible.

### Phase 5: Universe confirmation
- Add the `universe_creation_confirmation` stage.
- Generate Universe Creation Brief.
- Add explicit authorization validation.
- Integrate with existing Universe Creation dispatch.
- Ensure idempotency.

### Phase 6: Frontend
- Render the Universe Creation Brief.
- Add the explicit Build this universe action.
- Support natural-language authorization.
- Improve artifact and conversation state presentation.

### Phase 7: Testing and verification
- Add unit and integration tests.
- Run type checking.
- Run linting.
- Run relevant test suites.
- Run database migration validation.
- Fix regressions.

---

# 14. Non-Negotiable Engineering Rules

1. Inspect before modifying.
2. Reuse existing services, types, workflows, and abstractions.
3. Do not create parallel implementations of existing functionality.
4. Do not rewrite the three domain workflows.
5. Do not let the LLM bypass state-machine validation.
6. Do not conflate concept approval with Universe Creation authorization.
7. Do not allow "surprise me" to trigger expensive workflow execution.
8. Preserve approved creative decisions and rejected ideas.
9. Keep canonical state separate from unapproved drafts.
10. Maintain idempotency across worker retries.
11. Preserve existing APIs and frontend contracts unless changes are genuinely required.
12. Add migrations safely and follow repository conventions.
13. Avoid unnecessary dependencies.
14. Do not delete existing tests to make new tests pass.
15. Do not silently swallow errors.
16. Do not leave TODOs or placeholder implementations for critical functionality.

## 15. Final Deliverables

When implementation is complete, provide:

1. Summary of architectural changes.
2. New and modified files.
3. Database schema and migration changes.
4. Updated LangGraph orchestration flow.
5. New state-machine transitions.
6. How explicit Universe Creation authorization works.
7. Tests added and their results.
8. Type-checking, linting, and build results.
9. Any incomplete work or remaining risks.

If you discover that a requested change conflicts with an existing domain invariant, do not silently break that invariant. Explain the conflict and implement the safest compatible solution.

**Final objective:** The user should be able to describe a rough story idea, collaboratively develop it with an intelligent Creative Director, review and refine the resulting concept, explicitly authorize universe creation, and then proceed through the existing Universe → Story Arc → Episode generation pipeline without feeling like they are filling out a form.
# Project S — Creative Director: Reliability, Creative Intelligence & Quality Improvements

You are working on **Project S**, an AI-powered storytelling platform. Your task is to improve the existing Creative Director workflow across three milestones:

1. **Milestone 1 — Workflow Reliability and State Integrity**
2. **Milestone 2 — Creative Intelligence and Discovery**
3. **Milestone 3 — Creative Quality, Originality, and Evaluation**

You must inspect the existing codebase, understand the current implementation, and implement these improvements without unnecessarily rewriting the architecture.

This is an implementation task, not merely a code review or implementation proposal. Make the actual code changes, add tests, run relevant test suites, and report what was completed.

---

# 1. Existing Architecture — Preserve and Improve

The existing Creative Director is built around:

- LangGraph-based conversational orchestration.
- `CreativeDirectorOrchestrator` with its adaptive 10-node graph.
- `CreativeStrategist` for creative discovery, critique, alternatives, and recommendations.
- `ChangeImpactAnalyzer` for downstream narrative dependency analysis.
- `StoryExplanationEngine` for contextual explanations.
- `CreativeContextBuilder` for conversation history, creator preferences, and memory.
- `ArcIntelligenceDirector` for structural arc changes.
- `CreationSessionService` for artifact revisions and decision persistence.
- `StoryChangePlan` for human-approved structural changes.
- PostgreSQL-backed persistence and BullMQ workers.

Important existing implementation areas include:

- `apps/worker/src/workflows/creative-director.ts`
- `apps/worker/src/workflows/director/creative-strategist.ts`
- `apps/worker/src/workflows/director/story-explanation-engine.ts`
- `apps/worker/src/workflows/director/change-impact-analyzer.ts`
- `apps/worker/src/workflows/director/creative-context-builder.ts`
- `packages/domain/src/services/creation-session-service.ts`
- `packages/domain/src/rules/creation-state-machine.ts`
- `packages/contracts/src/creation.ts`
- `packages/ai/src/prompts/registry.ts`
- `apps/web/src/components/studio/ChatTimeline.tsx`

These are starting points, not an exhaustive file list. Inspect the repository to identify the actual current files and dependencies before editing.

## Important architectural rules

1. Do not replace the existing LangGraph architecture.
2. Do not introduce unnecessary new agents.
3. Reuse existing services and domain logic wherever possible.
4. Keep deterministic business rules outside LLM prompts.
5. Do not allow an LLM to bypass authorization, approval, or mutation rules.
6. Preserve existing API contracts unless a change is necessary.
7. If a schema change is required, create the appropriate database migration.
8. Maintain compatibility with existing sessions and persisted artifacts.
9. Do not silently discard existing user decisions, rejected directions, or creator preferences.
10. Do not report a feature as implemented unless its backend behavior, persistence, and UI integration have been verified.

Before implementation, inspect the relevant code paths and write a short implementation checklist identifying existing code to reuse, code to modify, and any missing infrastructure.

---

# MILESTONE 1 — WORKFLOW RELIABILITY AND STATE INTEGRITY

This milestone has the highest priority.

The objective is to make the Creative Director reliably understand requests, route them to the correct capability, preserve canonical story state, and execute mutations safely.

## 1.1 Fix Creative Director routing

Inspect:

- `CreativeDirectorOrchestrator.processTurn`
- `assessTurnCreativeState`
- `decideNextDirectorAction`
- Conditional graph edges
- `executeDirectorAction`
- `executeActionForTurn`

Currently, some intents are recognized but routed to the wrong execution path.

In particular:

- `explore_alternatives` is missing from the strategy branch in the graph.
- Alternative exploration in `concept_review` can fall through to artifact revision.
- This causes unwanted artifact mutations and missing alternative payloads.

Implement correct routing for:

| User intent | Expected operation |
|---|---|
| Request critique | CreativeStrategist critique |
| Explore alternatives | CreativeStrategist alternatives |
| Explore hypothetical | Non-mutating hypothetical analysis |
| Apply selected alternative | Explicitly apply selected alternative |
| Explain a creative decision | StoryExplanationEngine |
| Revise concept | Concept revision pipeline |
| Undo last change | Deterministic revision restoration |
| Discover story direction | Discovery workflow |
| Approve concept | Existing approval gate |

Ensure the graph routes these operations correctly at every relevant creation stage.

Do not use artifact revision handlers for operations that should not modify artifacts.

## 1.2 Separate creative exploration from artifact mutation

This is a critical requirement.

Currently, alternative exploration and concept revision are too tightly coupled.

Implement two separate operations:

**Operation A: Explore alternatives**

- Call `CreativeStrategist`.
- Generate 2–3 meaningful alternative directions.
- Persist the exploration result independently of the story concept.
- Do not create a new story concept revision.
- Do not modify `creationDecisions`.
- Return a structured response that the frontend can render.

**Operation B: Apply a selected alternative**

When the creator selects an option:

- Resolve the exact alternative from the previously presented alternative set.
- Verify it belongs to the current session and active concept revision.
- Verify it has not expired or already been applied.
- Generate a revision plan for the selected alternative.
- Analyze narrative dependencies.
- Apply the necessary changes.
- Reconcile creative decisions.
- Validate the resulting concept.
- Persist a new artifact revision.

An alternative should not be applied simply because the user says "Apply option two" if the system cannot reliably resolve which option was previously presented.

Introduce an appropriate typed structure, adapting it to the existing contracts:

```typescript
interface AlternativeSet {
  id: string;
  sessionId: string;
  baseArtifactId: string;
  baseRevision: number;
  targetSection?: string;
  status: "presented" | "selected" | "dismissed" | "expired";
  alternatives: CreativeAlternative[];
}

interface CreativeAlternative {
  id: string;
  title: string;
  premise: string;
  narrativeDifference: string;
  strengths: string[];
  tradeoffs: string[];
  storyPossibilities: string[];
}
```

Do not create a duplicate persistence model if an existing model can support this safely.

### Frontend integration

Inspect `ChatTimeline.tsx` and the existing structured message payload.

Ensure the backend returns the exact structure expected by the frontend, or update both sides consistently.

Alternative cards/chips must:

- Display the generated alternatives.
- Have stable identifiers.
- Allow selection.
- Send the selected alternative ID to the backend.
- Avoid relying exclusively on array position.
- Show an appropriate loading and completion state.

Never tell the creator that alternatives were generated when the backend returned an empty or invalid alternative set.

## 1.3 Implement deterministic Undo

Currently, undo is not a deterministic operation and can be routed to the LLM patch generator.

Implement a dedicated undo intent/action.

Requirements:

1. Identify the latest reversible artifact mutation.
2. Retrieve its previous valid revision.
3. Restore its content and associated `briefSummary`.
4. Reconcile the relevant `creationDecisions`.
5. Recompute story dependencies.
6. Revalidate concept consistency.
7. Persist the restoration as a new revision.

Important:

- Do not delete historical revisions.
- Do not decrement revision numbers.
- Do not ask an LLM to reconstruct previous content.
- Do not undo an unrelated later change.
- Do not undo a user-approved decision without following the appropriate confirmation rules.
- If there is nothing reversible, explain this clearly.

The operation must be transactional and safe under retries.

Support undo for concept revisions first. Design the service so that it can later support other artifact types.

Add tests for repeated undo requests, concurrent revisions, and undo after a subsequent unrelated edit.

## 1.4 Fix canonical creative decision synchronization

The test report identified stale and duplicated decisions.

Examples:

- `central_conflict` and `centralMystery` treated as separate topics.
- Changing protagonist from detective to journalist updates only the protagonist field.
- Logline, premise, genre, and decisions retain the old detective direction.
- AI revisions leave older AI-proposed decisions active.

Implement a canonical decision-key normalization strategy.

Use a consistent internal naming convention, for example:

```typescript
type CreativeDecisionKey =
  | "central_conflict"
  | "central_mystery"
  | "protagonist"
  | "antagonist"
  | "setting"
  | "genre"
  | "tone"
  | "themes"
  | "narrative_perspective";
```

Adapt this to the existing decision schema and preserve backward compatibility.

Requirements:

- Normalize incoming decision keys before persistence.
- Avoid duplicate decisions for equivalent concepts.
- Supersede outdated decisions when a new authoritative value replaces them.
- Handle `direct_user` and `ai_revision` consistently.
- Preserve provenance: user-established, AI-proposed, user-approved, user-rejected, or superseded.
- An AI proposal must not automatically become user-approved.
- Do not allow rejected directions to silently reappear.
- Keep `story_concept.content`, `creationDecisions`, and relevant content boundaries synchronized.

Create a centralized reconciliation service if the existing service boundaries require it.

Every successful concept mutation must use the same reconciliation process.

## 1.5 Add concept-level consistency validation

Currently, downstream dependency validation exists, but concept-level cross-field consistency needs stronger coverage.

Implement a dedicated concept consistency validator.

It should validate:

- Protagonist consistency across premise, logline, and character description.
- Genre and subgenre compatibility.
- Tone versus narrative direction.
- Central mystery versus central conflict.
- Character motivation versus stakes.
- Explicit exclusions versus all concept fields.
- Rejected directions versus current concept.
- Contradictory story rules.
- Unintended remnants of superseded decisions.

Return structured validation results:

```typescript
interface ConceptConsistencyResult {
  valid: boolean;
  issues: Array<{
    severity: "error" | "warning";
    fields: string[];
    explanation: string;
    suggestedResolution?: string;
  }>;
}
```

Run this validation after every concept revision and before the concept is presented as ready for approval.

Do not use this validator as a substitute for `ChangeImpactAnalyzer`.

Keep the distinction:

- Concept validator: internal consistency within a concept.
- ChangeImpactAnalyzer: ripple effects across downstream artifacts.

## 1.6 Fix concept-stage cascade impact analysis

Currently, `revise_concept` can skip `planStoryChanges` when downstream artifacts do not yet exist.

Ensure foundational changes are evaluated for their potential downstream impact.

When a concept change affects established story foundations, characters, arcs, or episodes:

- Identify affected dependencies.
- Determine which downstream artifacts need revision.
- Detect conflicts with user-approved or published content.
- Use the existing `StoryChangePlan` approval mechanism for major structural changes.

Do not force a change plan for every small edit.

Use the existing impact scope classification and confirmation rules.

## 1.7 Fix contextual explanation memory

Inspect `StoryExplanationEngine.explainStory`.

Currently, the explanation call does not receive the full relevant conversation context.

Pass:

- Recent conversation messages.
- Rolling conversation summary.
- Current concept.
- Active creative decisions.
- Rejected directions.
- Creator preferences.
- Relevant previous recommendations or alternatives.

Use the existing `CreativeContextBuilder` context package wherever appropriate.

Support contextual follow-ups such as:

- "Why is that more interesting?"
- "What was wrong with the previous version?"
- "Why did you suggest this protagonist?"
- "What if we keep the original ending?"
- "Compare this with option two."

The explanation engine must resolve references to prior messages rather than treating each question independently.

Explanations must not mutate artifacts.

## 1.8 Improve user-facing response integrity

Inspect prompts in `packages/ai/src/prompts/registry.ts` and the response construction pipeline.

Prevent internal implementation details from leaking into user-facing responses.

Do not expose:

- Internal JSON field names.
- Database or schema terminology.
- Internal policy terminology.
- Raw decision keys.
- Internal workflow action names.
- Third-person references such as "the user requested".
- False claims that a workflow is proceeding when it is waiting for approval.

The assistant must accurately distinguish:

- Proposed changes.
- Applied changes.
- Pending confirmation.
- Approved changes.
- Completed generation.

Preserve the existing explicit universe creation authorization gate.

Casual praise such as "Looks good" must never start universe generation.

---

# MILESTONE 2 — CREATIVE INTELLIGENCE AND DISCOVERY

The objective is to make the Creative Director behave like a genuine creative collaborator rather than a form-filling concept generator.

It should understand how much creative direction the creator has provided and choose the appropriate interaction.

## 2.1 Fix premise richness evaluation

Inspect:

`evaluatePremiseCreativeRichness` in `creative-strategist.ts`.

The current distinctive-marker logic incorrectly treats genre and tone labels as unique story hooks.

Examples:

- "A detective story."
- "A cyberpunk thriller."
- "A noir mystery."
- "A haunted house story."

These are genre or premise categories, not necessarily distinctive narrative hooks.

Refactor the evaluation so it distinguishes:

- Genre.
- Tone.
- Setting.
- Character.
- Narrative hook.
- Central tension.
- Dramatic question.
- Story engine.

A genre label alone must never be enough to classify a premise as creatively developed.

Do not simply add more keyword exclusions. Use structured signals and contextual assessment.

## 2.2 Introduce three discovery modes

Implement three distinct creative interaction modes.

### Mode A: Guided Discovery

Use when the creator has an incomplete idea.

Example:

"I want to create a detective story."

Expected behavior:

- Acknowledge the idea.
- Identify what is still open.
- Ask one high-value creative question.
- Preserve the original idea.
- Avoid generating a complete 12-field concept prematurely.

Possible questions:

- What makes this detective different?
- What kind of mystery interests you?
- What should make this story emotionally compelling?

Do not ask a long questionnaire.

### Mode B: Open Exploration

Use when the creator has no clear direction.

Example:

"I don't know what kind of story I want. Help me discover one."

Expected behavior:

- Do not generate a fully developed concept immediately.
- Explore multiple creative directions.
- Offer a small number of genuinely different story possibilities.
- Explain what makes each direction interesting.
- Ask which direction attracts the creator, or what they want to change.

This should use `CreativeStrategist`.

### Mode C: Concept Development

Use when the creator provides a sufficiently distinctive premise.

Example:

A detective investigates crimes where victims' memories have been stolen and transferred to other people.

Expected behavior:

- Preserve the core hook.
- Identify the strongest dramatic possibilities.
- Explore character motivation, central conflict, mystery, and thematic depth.
- Develop the concept without replacing the original idea.
- Avoid unnecessary questions when enough information is available.

Do not make discovery a mandatory step for every user.

## 2.3 Replace binary readiness with structured discovery assessment

Introduce a structured assessment instead of relying on a simple `readyForConcept` boolean.

Use a contract similar to:

```typescript
interface DiscoveryAssessment {
  status:
    | "sufficient"
    | "underspecified"
    | "contradictory"
    | "uncertain";

  confidence: number;

  signals: {
    coreIdea: "explicit" | "implied" | "unknown";
    narrativeHook: "explicit" | "implied" | "unknown";
    protagonistDirection: "explicit" | "implied" | "unknown";
    centralTension: "explicit" | "implied" | "unknown";
    stakes: "explicit" | "implied" | "unknown";
  };

  missingCriticalSignals: string[];
  recommendedQuestion?: string;
}
```

Behavior:

- `sufficient`: proceed to concept development.
- `underspecified`: ask a focused discovery question.
- `contradictory`: clarify the conflicting instructions.
- `uncertain`: ask a question or present exploratory directions.

Important:

- An LLM assessment must not override deterministic discovery guardrails.
- LLM failure must not automatically mark the premise as ready.
- Never use a fail-open fallback that generates a complete concept when assessment fails.
- Do not require all signals to be explicitly defined.

## 2.4 Implement contradiction and preference conflict handling

Before applying patches, inspect the proposed changes against active creative constraints.

Distinguish:

**Hard contradiction**

Example:

"Do not include supernatural elements."

Later:

"Give the protagonist actual magical powers."

Ask for clarification before changing the concept.

**Soft tension**

Example:

"Keep the tone realistic, but introduce supernatural powers."

This may mean realistic character behavior and grounded consequences within a supernatural premise.

Do not automatically reject it.

**Preference change**

Example:

"I previously wanted a detective, but now I prefer a journalist."

Treat the latest explicit instruction as an intentional preference change and supersede the old decision.

**Explicit override**

If the creator explicitly changes a previous exclusion, allow the override while recording its provenance.

Use structured conflict detection, relevant context, and clarification when necessary.

Do not build a simplistic keyword-based contradiction system.

## 2.5 Improve divergent ideation

Improve `CreativeStrategist` so that alternatives are genuinely different.

Do not merely change names, locations, or surface details.

Generate alternatives that explore different narrative dimensions, such as:

- Different sources of mystery.
- Different protagonist motivations.
- Different central conflicts.
- Different moral dilemmas.
- Different antagonistic forces.
- Different revelation structures.
- Different emotional stakes.
- Different thematic directions.

For example, three alternative versions of a memory-theft detective premise might explore:

1. A personal investigation involving the protagonist's own stolen memories.
2. An institutional conspiracy involving ownership and legal identity.
3. A morally ambiguous investigation in which stolen memories protect people from traumatic truths.

These are illustrative directions, not fixed templates.

Each alternative should include:

- A distinct narrative hook.
- The protagonist's motivation.
- The central dramatic question.
- The primary conflict.
- Why this direction is interesting.
- Its weaknesses or trade-offs.
- Potential for sustained storytelling.

Validate diversity before returning alternatives.

Do not return three superficial variations of the same plot.

## 2.6 Make CreativeStrategist proactive, not merely reactive

The CreativeStrategist currently performs well when explicitly asked for critique.

Extend its behavior so that it can identify important creative weaknesses during concept development.

It should be capable of:

- Detecting weak or generic premises.
- Identifying a missing story engine.
- Challenging unmotivated plot escalation.
- Detecting weak protagonist motivation.
- Identifying generic antagonists.
- Highlighting stakes that are disconnected from the protagonist.
- Suggesting stronger thematic possibilities.
- Identifying opportunities the creator may not have considered.

However:

- Do not criticize every idea automatically.
- Do not force the creator to accept recommendations.
- Do not turn every response into a lengthy editorial report.
- Preserve the creator's original intent.

Use the existing `CreativeStrategist` module and add distinct internal operations where necessary:

- Discover.
- Diverge.
- Critique.
- Develop.
- Evaluate.

Avoid introducing separate agents for each operation.

---

# MILESTONE 3 — CREATIVE QUALITY, ORIGINALITY AND EVALUATION

The objective is to improve the actual quality of generated concepts and the Creative Director's ability to recognize weak, repetitive, or derivative storytelling.

## 3.1 Introduce a Concept Novelty Evaluator

Implement a dedicated evaluation capability that examines whether a concept feels distinctive.

It should evaluate:

- Familiar genre combinations.
- Overused character archetypes.
- Predictable mystery structures.
- Generic antagonists.
- Common plot devices.
- Repeated narrative patterns across the current project.
- Reuse of ideas from the creator's previous projects, where relevant context is available.

Do not implement a rigid blacklist of words or names.

Names such as "Mara", "Echoes", or "Harbor" are not inherently bad. The issue is repetitive combinations and predictable storytelling patterns.

Use similarity and contextual reasoning to identify derivative combinations.

The evaluator should return structured findings:

```typescript
interface ConceptNoveltyEvaluation {
  distinctivenessScore: number;

  familiarPatterns: Array<{
    pattern: string;
    explanation: string;
    severity: "low" | "medium" | "high";
  }>;

  distinctiveElements: string[];

  opportunities: string[];

  recommendations: string[];
}
```

The score must not be presented as an objective measure of originality.

Use it as an editorial signal, supported by explanations and evidence.

Do not allow the novelty evaluator to rewrite a concept automatically.

It should provide recommendations to the CreativeStrategist, which can decide whether and how to use them.

## 3.2 Reduce generic LLM storytelling patterns

Inspect the existing concept generation and revision prompts.

Improve generation so that it:

- Preserves the user's unique premise.
- Avoids unnecessary secret organizations and shadowy conspiracies.
- Avoids unnecessary global or apocalyptic stakes.
- Avoids introducing too many twists and mechanisms.
- Avoids adding multiple unrelated mysteries.
- Avoids predictable names, settings, and character archetypes.
- Avoids overcomplicating a strong, simple premise.

Do not merely increase temperature.

Use controlled creative divergence, structured generation, and editorial evaluation.

A strong concept should develop the original hook rather than bury it under additional plot devices.

## 3.3 Separate structural readiness from creative quality

Currently, concept readiness can make a concept appear complete without necessarily being interesting.

Introduce separate evaluations:

### A. Structural Readiness

Evaluates whether the concept has enough information to move forward.

Examples:

- Premise.
- Protagonist.
- Central conflict.
- Narrative direction.
- Genre.
- Required story information.

### B. Creative Quality

Evaluates the strength of the concept.

Use a rubric covering:

- Distinctiveness.
- Dramatic tension.
- Character motivation.
- Emotional stakes.
- Narrative sustainability.
- Thematic depth.
- Genre coherence.
- Originality of execution.

### C. Constraint Compliance

Evaluates whether the concept respects:

- Explicit user instructions.
- Established decisions.
- Rejected directions.
- Content exclusions.
- World rules.
- Approved story canon.

Return evidence-backed findings for each category.

Do not use one overall numerical score as the sole approval gate.

A concept may be structurally ready but creatively weak.

A concept may also be creatively promising while some details remain intentionally undecided.

Do not block creators simply because every optional field is not filled.

## 3.4 Add a critique-and-refinement loop

Allow the Creative Director to use its evaluation results to improve concepts.

A possible flow:

1. Generate or revise concept.
2. Run structural readiness evaluation.
3. Run concept consistency validation.
4. Run constraint compliance validation.
5. Run creative quality evaluation.
6. Run novelty evaluation.
7. Pass important weaknesses to CreativeStrategist.
8. Generate focused recommendations.
9. Present the recommendations to the creator.
10. Apply changes only according to the existing mutation and approval rules.

Do not allow this loop to run indefinitely.

Use a bounded number of refinement attempts.

Do not silently modify user-approved decisions.

The creator must remain in control of important creative decisions.

## 3.5 Improve narrative sustainability

Evaluate whether a concept can support a continuing story or series.

Consider:

- Whether the central mystery can sustain meaningful development.
- Whether the protagonist has a compelling reason to remain involved.
- Whether the story engine can produce new conflicts.
- Whether character relationships can evolve.
- Whether revelations can change the story rather than simply add information.
- Whether the premise can support meaningful escalation without artificial stakes.

Identify when a concept is better suited to a standalone story rather than an ongoing series.

Do not force every idea into a series structure.

---

# 4. TESTING AND ACCEPTANCE CRITERIA

Do not consider the milestones complete until the implementation is tested.

Use the existing 15-case Creative Director evaluation report as the initial regression baseline.

Create or update automated tests for the following scenarios.

## Milestone 1 tests

1. `explore_alternatives` routes to CreativeStrategist.
2. Exploring alternatives does not mutate the concept revision.
3. Alternatives are persisted and rendered in the frontend.
4. Selecting an alternative applies the correct option.
5. Stale alternatives cannot be applied to a newer concept revision.
6. Undo restores the previous revision deterministically.
7. Undo does not delete revision history.
8. Undo does not revert unrelated later edits.
9. Changing detective to journalist reconciles premise, logline, genre, and decisions.
10. AI revisions supersede outdated decisions correctly.
11. Decision keys do not create duplicates.
12. Explicit exclusions remain synchronized across all concept fields.
13. Concept consistency validation catches contradictions.
14. Major concept changes trigger downstream impact analysis when appropriate.
15. Explanation follow-ups retain conversation context.
16. Casual praise does not authorize universe creation.
17. Internal schema names do not leak into user-facing responses.

## Milestone 2 tests

1. "A detective story." triggers guided discovery.
2. "A cyberpunk thriller." does not automatically trigger complete concept generation.
3. A distinctive premise can proceed to concept development without unnecessary questioning.
4. "I don't know what kind of story I want" triggers open exploration.
5. "You decide everything" is handled as delegation without creating a meaningless revision.
6. Contradictory hard constraints trigger clarification.
7. Soft creative tensions are interpreted contextually.
8. Explicit preference changes supersede earlier preferences.
9. Alternative directions are meaningfully distinct.
10. Creator preferences and rejected ideas remain respected.

## Milestone 3 tests

1. Repetitive genre clichés are identified.
2. A distinctive premise is preserved during refinement.
3. Generic plot escalation is identified.
4. Novelty evaluation returns actionable evidence.
5. Structural readiness and creative quality are evaluated separately.
6. A structurally complete but creatively weak concept is not automatically treated as excellent.
7. A promising concept with intentionally undecided details is not unnecessarily blocked.
8. Refinement does not silently modify approved decisions.
9. Narrative sustainability is evaluated without forcing a series structure.

---

# 5. EVALUATION IMPLEMENTATION REQUIREMENTS

Add tests at multiple levels.

### A. Unit tests

Test:

- Intent routing.
- Discovery assessment.
- Decision-key normalization.
- Decision reconciliation.
- Concept consistency validation.
- Contradiction detection.
- Alternative diversity validation.
- Undo revision selection.
- Novelty evaluation output validation.

### B. Integration tests

Test actual workflow execution and persistence.

For example:

```typescript
describe("Creative Director: Alternative Exploration", () => {
  it("does not mutate the concept when alternatives are requested", async () => {
    const before = await getLatestConcept(sessionId);

    await processMessage(
      sessionId,
      "Give me three different versions of this mystery"
    );

    const after = await getLatestConcept(sessionId);
    const alternatives = await getLatestAlternativeSet(sessionId);

    expect(after.revision).toBe(before.revision);
    expect(alternatives.alternatives).toHaveLength(3);
  });
});
```

Adapt the test to existing test utilities and repository conventions.

### C. LLM-based creative evaluation

For creative quality, use structured LLM evaluation where appropriate.

Provide the evaluator with:

- Original user premise.
- Relevant conversation history.
- Active creative decisions.
- Existing concept.
- Generated concept or alternatives.
- Creator constraints.
- Evaluation rubric.

Evaluate:

- Understanding of the original idea.
- Creative usefulness.
- Distinctiveness.
- Alternative diversity.
- Character motivation.
- Narrative tension.
- Emotional stakes.
- Cliché avoidance.
- Constraint compliance.
- Unnecessary assumptions.

Do not require exact expected creative outputs.

Use rubric-based judgments and pairwise comparisons where possible.

LLM evaluation must not replace deterministic tests for routing, persistence, authorization, or mutation correctness.

Record model version, prompt version, and relevant execution context to make results reproducible.

---

# 6. IMPLEMENTATION ORDER

Implement in this order:

## Phase 1 — Reliability

Complete Milestone 1.

Prioritize:

1. Correct graph routing.
2. Separate exploration from mutation.
3. Fix alternative persistence and frontend rendering.
4. Deterministic undo.
5. Canonical decision reconciliation.
6. Concept consistency validation.
7. Concept-stage cascade impact analysis.
8. Explanation context.
9. User-facing response integrity.

Do not begin broad creative-quality prompt tuning before these core issues are fixed.

## Phase 2 — Creative Intelligence

Complete Milestone 2.

Prioritize:

1. Premise richness detection.
2. Structured discovery assessment.
3. Three discovery modes.
4. Contradiction and preference handling.
5. Divergent ideation.
6. Proactive critique and creative challenge.

## Phase 3 — Creative Quality

Complete Milestone 3.

Prioritize:

1. Novelty evaluation.
2. Generic storytelling pattern reduction.
3. Separate structural readiness and creative quality.
4. Critique-and-refinement loop.
5. Narrative sustainability evaluation.

## Phase 4 — Regression and Verification

Run the existing 15-case test suite again.

Compare the results against the original baseline:

- 2 full passes.
- 2 partial/mixed.
- 11 failures.

Report:

- Original result.
- New result.
- Fixed behavior.
- Remaining failures.
- Any regressions.
- Tests added.
- Tests executed.

Do not claim a test passed unless it was actually executed.

---

# 7. IMPLEMENTATION RULES

These rules are mandatory.

1. Inspect existing implementations before writing replacements.
2. Do not create duplicate services that perform the same responsibility.
3. Prefer extending existing modules over creating new agents.
4. Keep LLM-generated output validated against Zod schemas or the repository's existing validation layer.
5. Use deterministic logic for state transitions, approvals, authorization, undo, and persistence.
6. Make persistence operations transactional where multiple related records must remain synchronized.
7. Respect optimistic concurrency and BullMQ retry/idempotency behavior.
8. Do not mutate canonical artifacts during critique, explanation, hypothetical exploration, or alternative exploration.
9. Do not mark AI-proposed decisions as user-approved.
10. Preserve creator preferences and rejected directions across sessions.
11. Do not break existing Universe, Story Arc, or Episode workflows.
12. Keep frontend payload contracts and backend schemas synchronized.
13. Do not use hardcoded example stories as production logic.
14. Do not introduce arbitrary numeric quality thresholds without documenting their purpose.
15. Avoid unnecessary migrations and dependency additions.
16. Do not silently swallow errors or return success-shaped fallback responses when a critical operation fails.
17. If a requested change cannot be completed safely, explain the blocker instead of implementing a misleading partial solution.

---

# 8. FINAL DELIVERABLE

After implementation, provide a concise but technically detailed report with:

### A. Architecture changes
What changed in the existing workflow and why.

### B. Files modified
List important files and the purpose of each modification.

### C. Database changes
List migrations, schema changes, and backward-compatibility considerations.

### D. Workflow changes
Explain the updated routing, discovery, mutation, validation, and evaluation behavior.

### E. Frontend changes
Explain how alternatives, selections, loading states, and error states are handled.

### F. Test results
Show actual executed results, including the 15-case regression comparison.

### G. Remaining issues
Clearly identify anything not implemented or not verified.

### H. Future recommendations
List only improvements that genuinely remain necessary.

**Definition of success:**

The Creative Director should no longer behave like a form-filling concept generator.

It should behave like a creative collaborator that:

- Understands what the creator is trying to develop.
- Knows when to ask questions and when to develop an idea.
- Offers genuinely different creative possibilities.
- Challenges weak creative decisions intelligently.
- Preserves the creator's intent and ownership.
- Maintains consistent story state.
- Never silently applies major creative changes.
- Produces concepts with stronger narrative identity, originality, and sustainability.

Start by inspecting the current repository and mapping the existing implementation to these requirements. Then implement the milestones in the specified order. Do not stop after producing a plan.
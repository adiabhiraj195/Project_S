# AI Workflows (LangGraph + LangChain)

All generation workflows run inside `apps/worker` using LangGraph `StateGraph` with PostgreSQL-backed persistent checkpointing (`@langchain/langgraph-checkpoint-postgres` `PostgresSaver`) and typed `Annotation.Root` state.

## Shared Principles

- **Job queues vs. graph checkpoints:** BullMQ manages async scheduling, concurrency, retries, and shutdown. LangGraph `PostgresSaver` stores node-by-node graph checkpoints keyed by `GenerationRun.threadId`.
- **Canon safety:** AI nodes NEVER mutate canonical records. Drafts are saved to `UniverseVersion` / `StoryArcVersion` / `EpisodeVersion` and `GenerationRun.result`, and the graph pauses at `awaitHumanReview` via `interrupt(...)`.
- **Human-in-the-loop resume:** Authenticated API endpoints validate `draftVersion` optimistic concurrency before enqueueing a `resume` job carrying `{ decision, userId, expectedVersion }`, which resumes the exact `threadId` via `new Command({ resume })`.

## Workflow 1 — Universe Creation (`universe-workflow.ts`)

1. `validateRequest` — Validates input with `universeCreationInputSchema` and ownership.
2. `buildWorldConcept` (`universe.world-concept.v1`)
3. `generateWorldSystems` (`universe.world-systems.v1`)
4. `generateWorldRules` (`universe.world-rules.v1`)
5. `generateCharacters` (`universe.character-architect.v1`)
6. `generateRelationships` (`universe.relationship-architect.v1`)
7. `assembleUniverseBible` — Validates assembled `UniverseBible` against Zod.
8. `validateUniverse` — Deterministic ID/edge/location checks + `universe.validator.v1` LLM check.
9. `reviseUniverse` — Targeted repair loop (max 2 iterations) routing back to `assembleUniverseBible`.
10. `saveUniverseDraft` — Saves draft version & validation issues; leaves universe `status = "draft"`.
11. `awaitHumanReview` — Emits `interrupt(...)` and marks run `awaiting_review`.
12. `approveUniverse` — Transactionally approves universe, persists canonical `Location`s, `WorldRule`s, `Character`s, `CharacterRelationship`s, `UniverseVersion`, `AuditLog`, and `OutboxEvent`.
13. `indexUniverseMemory` — Best-effort outbox trigger; never rolls back approval if embeddings are offline.

## Workflow 2 — Story Arc Generation (`arc-workflow.ts`)

1. `validateRequest` — Validates `arcCreationInputSchema`, user ownership, target `StoryArc`, and requires `Universe.status === "approved"`.
2. `loadCanonicalUniverse` — Loads canonical world rules, locations, characters, and `UNIVERSE`-scoped relationships; validates `focusCharacterIds`.
3. `retrieveArcContext` — Loads existing arcs, canonical events, and plot threads (or invokes semantic memory retriever) within token budget.
4. `planArcPremise` (`arc.narrative-planner.v1`) — Generates stakes, dramatic question, beginning/middle/end states, and flexible narrative phases.
5. `planCharacterJourneys` (`arc.character-journeys.v1`) — Arc-scoped journeys referencing only canonical character IDs.
6. `planConflictsAndMysteries` (`arc.conflicts-mysteries.v1`) — Antagonists, revelations, and arc plot threads.
7. `planMilestones` (`arc.milestones.v1`) — Phase-linked narrative milestones.
8. `generateEpisodeRoadmap` (`arc.roadmap-generator.v1`) — Ordered episode roadmap items with DAG dependencies.
9. `validateArcConsistency` — Deterministic DAG/character/phase checks (`validateRoadmapIntegrity`) + `arc.validator.v1` LLM consistency check.
10. `reviseArcPlan` — Targeted section repair loop (max 2 iterations) routing back to `validateArcConsistency`.
11. `saveArcDraft` — Saves draft plan, normalized roadmap UUIDs, phases, and `StoryArcVersion` without mutating universe canon.
12. `awaitHumanReview` — Emits `interrupt(...)` and marks run `awaiting_review`.
13. `approveArc` — Validates roadmap DAG integrity (preserving manual reviewer edits), commits `status = "approved"`, creates `PlotThread`s, `StoryArcVersion`, `AuditLog`, and `MEMORY_INDEX_REQUESTED` outbox event.
14. `indexArcMemory` — Best-effort outbox trigger; never rolls back approval if offline.

## Workflow 3 — Episode Generation (`episode-workflow.ts`)

1. `validateRequest` — Validates `episodeGenerationRequestSchema`, ownership, approved universe, approved/active arc (when `arc_dependent`), unsatisfied roadmap dependencies (`ConflictError`), and character IDs.
2. `loadCanonicalContext` — Loads rules, locations, characters, relationships, arc phases, roadmap, canonical events, character knowledge, plot threads, and published episodes.
3. `retrieveRelevantMemory` — Queries `StoryMemoryService` across `UNIVERSE`, `CHARACTER`, `NARRATIVE`, and `EPISODE` layers within token budget.
4. `analyzeNarrativeState` (`episode.narrative-state-analyzer.v1`) — Summarizes knowledge boundaries and open threads without leaking world truths into uninformed characters.
5. `planEpisode` (`episode.episode-planner.v1`) — Paces hook, beats, emotional progression, and ending to duration.
6. `architectScenes` (`episode.scene-architect.v1`) — Assigns characters, locations, audio cues, and word budgets per scene.
7. `writeEpisode` (`episode.scene-writer.v1`) — Produces structured scene/beat script within `±10%` of spoken duration (`WPM * minutes`).
8. `renderEpisodeFormat` — Deterministically renders `prose`, `screenplay`, `narration_script`, or `audio_drama`.
9. `evaluateQuality` (`episode.story-evaluator.v1`) — Scores all 12 dimensions with concrete scene/beat evidence.
10. `checkContinuity` (`episode.continuity-checker.v1` + deterministic checks) — Checks dead/missing speakers, unknown IDs, destroyed locations, excluded terms, and narration WPM variance.
11. `prepareRevision` — Bounded loop (max 2 revisions) routing back to `writeEpisode`.
12. `extractMemoryChanges` (`memory.memory-extractor.v1`) — Independent prompt without writer instructions extracting candidate canon proposals with evidence.
13. `validateMemoryProposals` (`memory.proposal-validator.v1` + deterministic check) — Flags invalid transitions/duplicates conservatively (`scope = "PROPOSED"`, `requiresUserApproval = true`).
14. `saveEpisodeDraft` — Saves draft `EpisodeVersion`, supersedes prior pending proposals, stores pending `ProposedMemoryChange` rows, sets `Episode.status = "review"` and `GenerationRun.status = "awaiting_review"` without mutating canon.
15. `awaitHumanReview` — Emits `interrupt(...)`; supports `approve`, `reject`, and `regenerate` (routing via `prepareRegenerate` back to `planEpisode` for next draft version).
16. `approveEpisode` — Validates pre-resume `expectedVersion`, then transactionally publishes via `ReviewApprovalService.publishEpisodeWithReview` (selective proposal approval/rejection, intentional warning acknowledgments, outbox events).
17. `updateRoadmapProgress` — Confirms roadmap/arc status progression cleanly.
18. `enqueueMemoryIndexing` — Best-effort immediate indexing trigger paired with durable `MEMORY_INDEX_REQUESTED` and optional `EPISODE_PUBLISHED_AUTO_CHECK` outbox events.

# Story Engine ("Project S") — Full Architecture, Mechanisms & LangGraph Workflow Guide

Story Engine (**Project S**) is a full-stack, AI-orchestrated serialized storytelling and multi-format publishing platform built as a TypeScript monorepo. It enables creators to build canonical story universes, multi-episode narrative arcs, and publication-grade episodes in **seven canonical formats** (`novel_prose`, `short_story`, `screenplay`, `audio_drama`, `audiobook_narration`, `stage_play`, `interactive_fiction`) plus two legacy compatibility formats (`prose`, `narration_script`), while maintaining strict **human-in-the-loop (HITL) canon governance**, **four-layer semantic + relational memory**, and **cross-format story conversion** with source fidelity verification.

---

## Table of Contents

1. [What the App Does & Product Capabilities](#1-what-the-app-does--product-capabilities)
2. [Monorepo Package Topology](#2-monorepo-package-topology)
3. [How the App Works Under the Hood](#3-how-the-app-works-under-the-hood)
   - [3.1 Request, Auth, Session & CSRF Pipeline](#31-request-auth-session--csrf-pipeline)
   - [3.2 BullMQ Queues, Worker Runtime & Reliability](#32-bullmq-queues-worker-runtime--reliability)
   - [3.3 Durable LangGraph Checkpointing & Generation Runs](#33-durable-langgraph-checkpointing--generation-runs)
   - [3.4 Transactional Outbox Pattern & Auto-Chaining](#34-transactional-outbox-pattern--auto-chaining)
   - [3.5 Four-Layer Story Memory & `pgvector` HNSW Retrieval](#35-four-layer-story-memory--pgvector-hnsw-retrieval)
   - [3.6 Human-in-the-Loop Canon Governance & Optimistic Concurrency](#36-human-in-the-loop-canon-governance--optimistic-concurrency)
   - [3.7 AI Execution Layer, Structured Output Repair & Prompt Fencing](#37-ai-execution-layer-structured-output-repair--prompt-fencing)
   - [3.8 Observability, Real-Time SSE, Audio/TTS & Interactive Playback](#38-observability-real-time-sse-audiotts--interactive-playback)
4. [LangGraph Workflows — Complete Deep Dive](#4-langgraph-workflows--complete-deep-dive)
   - [4.1 Workflow 1: `UniverseCreationGraph` (13 Nodes)](#41-workflow-1-universecreationgraph-13-nodes)
   - [4.2 Workflow 2: `StoryArcGraph` (14 Nodes)](#42-workflow-2-storyarcgraph-14-nodes)
   - [4.3 Workflow 3: `EpisodeGenerationGraph` (21 Nodes)](#43-workflow-3-episodegenerationgraph-21-nodes)
   - [4.4 Workflow 4: `EpisodeFormatConversionGraph` (12 Nodes)](#44-workflow-4-episodeformatconversiongraph-12-nodes)
   - [4.5 Workflow 5: `CreativeDirectorOrchestrator` Turn Graph (6 Nodes) & `CreationWorkflowObserver`](#45-workflow-5-creativedirectororchestrator-turn-graph-6-nodes--creationworkflowobserver)
5. [Output Types, Format Registry & Zod Data Contracts](#5-output-types-format-registry--zod-data-contracts)
   - [5.1 Episode Output Formats (`EPISODE_FORMAT_CATALOG` & `EPISODE_FORMAT_REGISTRY`)](#51-episode-output-formats-episode_format_catalog--episode_format_registry)
   - [5.2 Quality Evaluation, Continuity & Story Preservation Outputs](#52-quality-evaluation-continuity--story-preservation-outputs)
   - [5.3 Universe, Story Arc, Memory Proposal & Studio Contracts](#53-universe-story-arc-memory-proposal--studio-contracts)
6. [PostgreSQL + `pgvector` Data Model Reference](#6-postgresql--pgvector-data-model-reference)

---

## 1. What the App Does & Product Capabilities

Story Engine separates **creative ideation** from **canonical world state** so generative AI can write rich long-form fiction without hallucinating or silently corrupting story continuity.

### Core User Flows

1. **Conversational Story Creation Studio (`CreationSession`)**
   - Creators start an interactive session in either **`"onboarding"`** mode (idea -> concept -> universe -> story arc -> Episode 1) or **`"story_director"`** mode (continuing an existing universe with new arcs or episodes).
   - A conversational **Creative Director** interprets each user message, asks at most one targeted clarifying question when required, synthesizes structured editable artifacts (`concept`, `universe_brief`, `world_foundation`, `character_collection`, `relationship_overview`, `universe_summary`, `story_arc`, `episode_roadmap`, `episode_draft`), records decision provenance (`CreationDecision`), and automatically dispatches and monitors the heavy LangGraph generation pipelines.
   - An explicit **two-step Universe Creation Authorization gate** ensures casual feedback or delegation never accidentally launches background generation without explicit approval of a summarized `UniverseCreationBrief`.

2. **Structured Universe & Story Arc Authoring (`Universe`, `StoryArc`)**
   - **Universe Bible** authoring establishes world overview, geography, historical timeline eras, factions, power/tech rules (with costs & limitations), locations, characters, and typed relationships.
   - **Story Arc Planning** generates multi-phase dramatic arcs, character journeys, antagonists, mysteries/revelations, milestones, and a DAG-validated episode roadmap (`EpisodeRoadmapItem` with prerequisite `dependencies[]`).

3. **Multi-Format Episode Generation (`Episode`)**
   - Generates episodes targeting one of **7 canonical formats** (prose, short fiction, screenplay, audio drama, audiobook narration, stage play, or branching interactive fiction) tailored to narrative perspective, POV character, grammatical tense, prose/dialogue style, and word/duration targets.
   - Runs automated planning -> scene architecture -> writing -> format rendering -> format validation -> 12-dimension quality evaluation -> hybrid continuity checking -> revision loop -> isolated memory proposal extraction.

4. **Published Episode Format Conversion (`EpisodeFormatConversionWorkflow`)**
   - Converts an already **approved/published** `EpisodeVersion` (e.g., from `audio_drama` to `novel_prose` or `interactive_fiction`) into a sibling `EpisodeVersion` in a new canonical format.
   - Extracts an immutable `SourceStoryBlueprint` and runs hybrid `StoryPreservationReport` checks to verify that core plot events, character motivations, causal consequences, and canonical endings stay intact. For `interactive_fiction` targets, at least one canon branch (`isCanonPath: true` / `canon_continuation`) must anchor the original canonical events.

5. **Canon Governance & Safe Evolution (`ProposedMemoryChange`)**
   - Generated drafts extract candidate canonical updates (`new_event`, `character_knowledge_update`, `relationship_change`, `character_state_change`, `plot_thread_update`, `world_rule_proposal`, `new_location_proposal`, `new_character_proposal`).
   - Proposals sit in `"pending"` status until a human reviewer selectively approves or rejects them during episode review. Nothing writes directly into canonical tables during drafting.

6. **Playback, Reader & Auto-Generation**
   - **Audio playback**: Audio drama / audiobook / prose episodes support server-side OpenAI TTS synthesis (`gpt-4o-mini-tts` with multi-voice speaker mapping) or automatic browser Web Speech API fallback when `TTS_PROVIDER=none`, tracking per-user `PlaybackProgress`.
   - **Interactive Fiction playback**: Graph node player tracking state flags, choices, canon vs. alternate endings, and validation of cycles/reachability.
   - **Auto-Episode Scheduling**: Once a story arc enables `autoGenerationConfig`, publishing an episode can automatically create and enqueue the next dependency-ready roadmap episode.

---

## 2. Monorepo Package Topology

```mermaid
flowchart TB
    WEB["apps/web\nNext.js 15 App Router UI\nStudio, Tracker, Reader, Review"]
    API["apps/api\nExpress /api/v1 REST + SSE\nAuth, CSRF, Rate Limits, Enqueue"]
    WORKER["apps/worker\nBullMQ Workers + PostgresSaver\n5 LangGraph Workflows + Outbox + AutoScheduler"]

    DOMAIN["packages/domain\nBusiness Rules, Format Validators,\nRenderers, Preservation, Transactional Services"]
    AI["packages/ai\nBedrock Converse & LangChain Providers,\n40 Prompts, Output Repair, LangSmith, TTS"]
    DB["packages/database\nPrisma Client (31 Models), pgvector HNSW,\nRepositories & PrismaUnitOfWork"]
    CONTRACTS["packages/contracts\nZod Schemas & DTO Contracts"]
    SHARED["packages/shared\nEnv Schemas, Queue Names, Backoff, Errors"]

    WEB --> CONTRACTS
    WEB -. "HTTP + Cookie + CSRF + SSE" .-> API
    API --> DOMAIN
    API --> DB
    API --> CONTRACTS
    API --> SHARED

    WORKER --> DOMAIN
    WORKER --> AI
    WORKER --> DB
    WORKER --> CONTRACTS
    WORKER --> SHARED

    DOMAIN --> CONTRACTS
    DOMAIN --> SHARED
    AI --> CONTRACTS
    AI --> SHARED
    DB --> CONTRACTS
    DB --> SHARED
```

| Workspace Package | Path | Primary Responsibility |
| :--- | :--- | :--- |
| **`apps/web`** | `apps/web/src` | Next.js 15 UI: `StoryCreationStudio`, `ArtifactPreviewPanel`, `GenerationRunTracker`, episode reader, review console (`EpisodeReviewContent`), TTS/WebSpeech player, interactive fiction node navigator. |
| **`apps/api`** | `apps/api/src` | Express `/api/v1` server: session-cookie auth (`se_session`), CSRF protection (`se_csrf` + `Origin`), rate limiting, `JobDispatcher`, SSE event streams, domain endpoint handlers. |
| **`apps/worker`** | `apps/worker/src` | BullMQ worker runtime (`worker.ts`), PostgresSaver checkpoint store, all 5 LangGraph workflows, `GenerationJobProcessor`, `OutboxProcessor`, `MemoryIndexingProcessor`, `AutoEpisodeScheduler`. |
| **`packages/contracts`** | `packages/contracts/src` | Single source of truth for Zod schemas and TypeScript contracts across universe, story arc, episodes, formats, evaluation, memory, workflow states, and studio sessions. |
| **`packages/ai`** | `packages/ai/src` | `BedrockChatModelProvider` (AWS Bedrock Converse API + truncation continuation), `LangChainChatModelProvider` (OpenAI/Anthropic/Google), embeddings, TTS providers, `PROMPT_REGISTRY` (40 prompts), structured JSON extraction/repair, `<untrusted_context>` fencing, token budgeting, LangSmith tracing. |
| **`packages/domain`** | `packages/domain/src` | Pure domain rules (`creation-state-machine`, `episode-formats`, `episode-renderer`, `story-preservation`, `word-count`, `concept-readiness`, `universe-brief`, `roadmap-rules`, `universe-rules`) and service layer (`UniverseService`, `StoryArcService`, `EpisodeService`, `EpisodeConversionService`, `ReviewApprovalService`, `StoryMemoryService`, `CreationSessionService`, `GenerationRunService`, `OutboxService`). |
| **`packages/database`** | `packages/database/src` & `prisma/` | Prisma schema (31 models), PostgreSQL + `pgvector` migrations (including HNSW cosine index & partial unique index), `PrismaUnitOfWork`, repositories including `PrismaCanonAndMemoryRepository`. |
| **`packages/shared`** | `packages/shared/src` | Zod environment parsing (`databaseEnvSchema`, `aiEnvSchema`, `apiEnvSchema`, `workerEnvSchema`), `QUEUE_NAMES`, deterministic job IDs, backoff helper, typed `AppError` subclasses (`toPublicError`). |

---

## 3. How the App Works Under the Hood

### 3.1 Request, Auth, Session & CSRF Pipeline

All HTTP API endpoints live under `/api/v1` in `apps/api/src/routes/api-v1.ts` wrapped with Express middleware (`apps/api/src/app.ts` and `apps/api/src/middleware/auth.ts`):

1. **Session Authentication (`AuthService`)**:
   - Sign-up/login creates a random opaque session token stored client-side in an `httpOnly` cookie (`se_session`).
   - Only the **SHA-256 `tokenHash`** is persisted in the PostgreSQL `sessions` table along with `expiresAt`.
   - `requireAuth` resolves `req.auth = { userId, sessionId, user }` from the cookie or Bearer token and rejects expired/missing sessions.
2. **CSRF & Origin Enforcement**:
   - Every mutating request (`POST`, `PUT`, `PATCH`, `DELETE`) protected by `requireAuth` checks:
     1. Matching double-submit CSRF token (`se_csrf` cookie matches `X-CSRF-Token` header), AND
     2. Allowed `Origin` / `Referer` validation against configured frontend origins (`API_CORS_ORIGINS` / `APP_ORIGIN`).
3. **Rate Limiting**:
   - Per-route rate limiters protect auth endpoints, mutation endpoints, generation dispatch, and creation-session chat turns.

### 3.2 BullMQ Queues, Worker Runtime & Reliability

Long-running AI tasks never execute inside HTTP handlers. `apps/api` persists intent in PostgreSQL first, then `BullMQJobDispatcher` enqueues jobs to Redis via BullMQ (`packages/shared/src/queues.ts`, `apps/worker/src/queues/queue-definitions.ts`, `apps/worker/src/worker.ts`):

| Queue Name (`QUEUE_NAMES`) | Purpose | Worker Concurrency | Job ID Pattern | Registered in `worker.ts` |
| :--- | :--- | :---: | :--- | :---: |
| `universe-generation` | Runs `UniverseCreationGraph` (`start` / `resume`) | `2` | `gen:${runId}:${action}` (unique on `resume:${Date.now()}`) | Yes |
| `arc-generation` | Runs `StoryArcGraph` (`start` / `resume`) | `2` | `gen:${runId}:${action}` (unique on `resume:${Date.now()}`) | Yes |
| `episode-generation` | Runs `EpisodeGenerationGraph` AND `EpisodeFormatConversionGraph` (`episode_format_conversion` maps to this queue) | `2` | `gen:${runId}:${action}` (unique on `resume:${Date.now()}`) | Yes |
| `creation-orchestration` | Runs `CreativeDirectorOrchestrator` turns (`user_turn`) & workflow sync (`sync_workflow`) | `2` | `creation:${sessionId}:${action}:${messageId \| Date.now()}` | Yes |
| `memory-indexing` | Runs `MemoryIndexerService.indexSource` | `4` | Outbox/immediate indexing jobs | Yes |
| `outbox-processing` | Executes `OutboxProcessor` + recurring `outbox-poller` scheduler | `2` | `outbox-poller` (`every: 5000` ms, `batchSize: 25`) | Yes |
| `tts-generation` | Defined in `QUEUE_NAMES.TTS` & `createWorkerQueues` | — | Reserved constant | **No consumer registered in `worker.ts`** (`GET /episodes/:id/audio` handles TTS directly) |

**Retry, Backoff & Terminal Error Handling (`GenerationProcessor`, `apps/worker/src/processors/generation-processor.ts`)**:
- **Backoff (`WORKER_BACKOFF_SETTINGS`)**: `attempts: 4`, custom `"exponential-jitter"` backoff starting at `1500` ms up to `60_000` ms (`computeExponentialBackoffWithJitterMs`), keeping last `200` completed and `200` failed jobs.
- **Idempotency Guards**:
  - For `action === "start"`, if the `GenerationRun` is already in `"approved"`, `"rejected"`, or `"awaiting_review"`, execution short-circuits without re-running LLMs.
  - For `action === "resume"`, if the run is already `"approved"` or `"rejected"`, execution short-circuits cleanly.
- **Terminal Failure Classification**: `UnrecoverableError`, `ZodError`, and non-retryable `AppError` (anything other than `INTERNAL_ERROR` / `PROVIDER_ERROR`) abort retries immediately (`throw new UnrecoverableError(...)`), mark the `GenerationRun` as `"failed"`, and—when `workflowType === "episode_format_conversion"` and a `targetVersionId` exists—mark that pre-allocated `EpisodeVersion.generationStatus = "failed"` and store error details in metadata.
- **Studio Lifecycle Bridge**: When a `GenerationRun` belongs to a `CreationSession` (or enters `awaiting_review`, `approved`, `rejected`, `failed`), `GenerationProcessor` invokes `onRunLifecycleEvent` on `CreationWorkflowObserver` so Creation Studio automatically transitions stages and ingests generated artifacts.

### 3.3 Durable LangGraph Checkpointing & Generation Runs

- **PostgreSQL Persistence (`PostgresSaver`)**: In `apps/worker/src/worker.ts`, `@langchain/langgraph-checkpoint-postgres`'s `PostgresSaver` is initialized (`await checkpointer.setup()`) against `DATABASE_URL` and passed when compiling **every** LangGraph `StateGraph`.
- **Thread Mapping**:
  - Generation runs use `threadId = run.threadId` (created when the `GenerationRun` row is created).
  - Studio conversation turns use `threadId = "creation-turn-${payload.sessionId}"`.
- **Interrupt & Resume Mechanics**:
  - When a generation graph reaches its human review node (`awaitHumanReview` or `awaitConversionReview`), it invokes LangGraph's `interrupt(payload)`.
  - LangGraph snapshots the entire graph state into PostgresSaver tables and suspends execution without holding any worker thread or memory.
  - `GenerationProcessor` detects `outcome.status === "awaiting_review"` and persists `status: "awaiting_review"`, `checkpointRef`, `result`, and `usage` on `GenerationRun`.
  - When a human clicks Approve / Reject / Regenerate, the API (or `CreativeDirectorOrchestrator`) enqueues a BullMQ job with `action: "resume"` and `resumeData`. The worker reloads the frozen checkpoint by `threadId` and executes `graph.invoke(new Command({ resume: parsedResume }), config)`, continuing from the exact `interrupt(...)` call site.

### 3.4 Transactional Outbox Pattern & Auto-Chaining

To avoid distributed two-phase failure between PostgreSQL transactions and Redis/BullMQ, side effects that must fire after database commit are written inside the same Prisma transaction to `outbox_events` (`OutboxService`):

1. **Outbox Events Written Atomically in DB Transactions**:
   - `MEMORY_INDEX_REQUESTED` — emitted when a `Universe`, `StoryArc`, or `Episode` (and `EpisodeVersion`) is approved/published.
   - `EPISODE_PUBLISHED_AUTO_CHECK` — emitted by `ReviewApprovalService.publishEpisodeWithReview` after publishing an episode.
   - `GENERATION_DISPATCH_REQUESTED` — emitted so queued `GenerationRun`s can be reliably dispatched to BullMQ even across transient queue errors.
2. **Delivery & Retry (`OutboxProcessor` + `worker.ts`)**:
   - A BullMQ repeatable scheduler (`outbox-poller`) polls `outbox_events` every **`5000` ms** (`batchSize: 25`) for due `"pending"` or `"failed"` rows.
   - Critical workflows also call immediate best-effort trigger hooks (wrapped in `try/catch` so failure never rolls back approval) while keeping the durable outbox row as a safety net.
   - Failures increment `attempts`, schedule retry using `min(300, 2^attempts * 5)` seconds, and permanently mark `"dead"` once `attempts >= maxAttempts` (`5`).
3. **Autonomous Episode Chaining (`AutoEpisodeScheduler`)**:
   - Triggered on `EPISODE_PUBLISHED_AUTO_CHECK`.
   - Verifies: universe is `"approved"`, `arc.autoGenerationConfig.enabled === true`, `arc.status` is `"approved"` or `"active"`, the trigger episode is `"published"`, and pending/active episodes in the arc are below `arc.autoGenerationConfig.maxPendingDrafts` (default `1`, max `5`).
   - Selects the lowest-sequence `EpisodeRoadmapItem` in `"planned"` or `"ready"` status (without an already assigned episode) whose prerequisite `dependencies[]` pass `areRoadmapDependenciesSatisfied`.
   - Inside a transaction with idempotency key `auto:${arc.id}:${nextItem.id}`, creates the next `Episode` (`type: "arc_dependent"`, `status: "draft"`, `narrationWordsPerMinute: 145`, `durationMinutes: arc.autoGenerationConfig.defaultDurationMinutes || nextItem.estimatedDurationMinutes`, `format: arc.autoGenerationConfig.defaultFormat`), creates a queued `GenerationRun`, writes an `AUTO_EPISODE_QUEUED` audit log, and dispatches `"start"` on `episodeQueue` (`episode-generation`) to BullMQ.

### 3.5 Four-Layer Story Memory & `pgvector` HNSW Retrieval

Handled by `StoryMemoryService` (`packages/domain/src/services/story-memory-service.ts`) and `PrismaCanonAndMemoryRepository` (`packages/database/src/repositories/canon-memory-repo.ts`):

#### Four Logical Memory Layers (`MemoryLayer`)
| Layer Enum | Purpose | Backed By |
| :--- | :--- | :--- |
| `canonical_truth` | Immutable approved world lore, rules, locations, characters, and verified events | `WorldRule`, `Location`, `Character`, `CanonicalEvent`, `MemoryRecord` |
| `character_knowledge` | What specific characters know, suspect, believe falsely, or forgot—plus secrecy metadata | `CharacterKnowledge`, `MemoryRecord` |
| `relationship_timeline` | Baseline bonds and ordered causal relationship shifts across episodes/arcs | `CharacterRelationship`, `RelationshipEvent`, `MemoryRecord` |
| `plot_threads` | Active, resolved, or dormant narrative mysteries, stakes, and promises | `PlotThread`, `MemoryRecord` |

#### Indexing Pipeline (`indexSource`)
- Computes a SHA-256 `contentHash` over serialized entity chunks for the target `sourceType` and `sourceVersion` (`StoryMemoryService.indexSource` branches on `sourceType === "universe"`, `"story_arc"`, and `"episode"`).
- *(Implementation note: `EpisodeWorkflowExecutor` and `ReviewApprovalService` pass `sourceType: "episode_version"` in outbox/immediate triggers, whereas `StoryMemoryService.indexSource` currently returns `{ status: "up_to_date", chunkCount: 0 }` for any `sourceType` other than `"universe"`, `"story_arc"`, or `"episode"`.)*
- Splits content into structured memory records, computes `1536`-dimensional dense vectors using `EmbeddingProvider` (`OpenAI text-embedding-3-small` or Google Generative AI embeddings), and upserts rows into `memory_records` (indexed in PostgreSQL via **`CREATE INDEX memory_records_embedding_hnsw_idx ON memory_records USING hnsw ("embedding" vector_cosine_ops)`**).
- Also exposes `detectStaleSources` and `reindexUniverse` to detect when approved versions outpace indexed `sourceVersion`s and heal stale embeddings.

#### Hybrid Retrieval (`retrieveRelevantContext`)
1. Always pulls **canonical baseline context** from PostgreSQL (active characters, canon rules, open plot threads, relevant `CharacterKnowledge`).
2. Computes query embedding (when `EmbeddingProvider` is configured) and executes PostgreSQL pgvector cosine similarity queries (`embedding <=> queryVector`) scoped by `universeId` and optional `memoryLayers`.
3. Runs lexical/recency scoring and gracefully degrades to purely **relational + lexical retrieval** if no embedding key is configured or provider fails.
4. Packs retrieved snippets up to a strict **token budget** using `selectWithinTokenBudget(..., maxTokens)` (`estimateTokens = Math.ceil(chars / 3.7)`), e.g., `1800` tokens for Story Arc planning and `2400` tokens for Episode generation.

### 3.6 Human-in-the-Loop Canon Governance & Optimistic Concurrency

- **No Autonomous Canon Mutation**: World rules, characters, relationships, events, knowledge states, and plot threads are NEVER modified during drafting.
- **Explicit Proposal Ledger (`ProposedMemoryChange`)**:
  - Allowed change types: `new_event`, `character_knowledge_update`, `relationship_change`, `character_state_change`, `plot_thread_update`, `world_rule_proposal`, `new_location_proposal`, `new_character_proposal`.
  - Allowed scopes: `UNIVERSE`, `ARC`, `EPISODE`, `PROPOSED`.
  - During `ReviewApprovalService.publishEpisodeWithReview`:
    1. Rejects publishing if unresolved `"blocker"` continuity findings remain.
    2. Requires explicit `intentionalWarningNotes` or acknowledgment for continuity `"warning"` findings where applicable.
    3. Validates every `approvedProposalId` and `rejectedProposalId` belongs to the draft version.
    4. Uses enum alias normalization before mutating canonical tables inside one `PrismaUnitOfWork` transaction (`applySingleProposalInTx`), marking `Episode.status = "published"`, setting `Episode.publishedVersionId`, marking `EpisodeVersion.reviewStatus = "approved"`, advancing `StoryArc.status` from `"approved"` to `"active"` if needed, and emitting `MEMORY_INDEX_REQUESTED` and `EPISODE_PUBLISHED_AUTO_CHECK`.
- **Optimistic Concurrency (`STALE_VERSION`)**:
  - `Universe`, `StoryArc`, and `Episode` enforce integer version checks (`expectedVersion` vs `currentVersion` / `currentDraftVersion`). Concurrent updates or reviews against stale versions throw `ConflictError("STALE_VERSION")`.
- **Format Conversion Concurrency Guard**:
  - Database partial unique index `episode_versions_active_conversion_unique_idx` prevents two active conversions (`queued | generating | validating | evaluating`) for the same `(episodeId, targetFormat)` from executing simultaneously.

### 3.7 AI Execution Layer, Structured Output Repair & Prompt Fencing

Managed by `packages/ai/src`:

- **Providers (`createChatModelProviderFromEnv`)**:
  - **`BedrockChatModelProvider`** (Default: `LLM_PROVIDER=bedrock`, `LLM_MODEL=openai.gpt-oss-120b-1:0`): Uses `@aws-sdk/client-bedrock-runtime` Converse API.
    - Dynamically steps down `maxTokens` on AWS `ValidationException` (`[16384, 8192, 4096, fallbackFloor]`).
    - When Bedrock returns `stopReason === "max_tokens"` (truncated JSON), automatically performs up to **`MAX_TRUNCATION_CONTINUATIONS = 3`** multi-turn continuation calls and stitches text via overlap deduplication (`mergeContinuationText`).
    - Classifies throttling/quota/validation/transient errors cleanly for retry or fatal abort.
  - **`LangChainChatModelProvider`**: Supports `openai`, `anthropic`, and `google` models via `withStructuredOutput({ includeRaw: true })` with raw text + JSON fallback.
- **Structured Output Extraction & Repair (`validateOrRepairStructuredOutput`)**:
  1. Strips `<think>...</think>` blocks, extracts fenced or braced JSON (`extractJsonCandidate`), unwraps double-encoded JSON strings (`parseJsonCandidate`), and parses with Zod.
  2. If validation fails, executes up to **`maxRepairAttempts` (default `2`)** targeted repair prompts feeding back exact Zod path errors alongside the malformed JSON until schema compliance is reached.
- **Global AI Concurrency & Prompt Registry**:
  - Global `ConcurrencyLimiter` caps simultaneous in-flight LLM requests (`LLM_MAX_CONCURRENCY`, default `4`) with per-step `timeoutMs`.
  - **`PROMPT_REGISTRY`** catalogs **40 versioned prompts** across domains (`6 universe.*`, `6 arc.*`, `10 episode.*`, `2 memory.*`, `16 director.*`).
- **Prompt Injection Defense (`delimitUntrustedContent`)**:
  - User concepts, chat messages, inspiration notes, and retrieved memory snippets are always wrapped in `<untrusted_context label="...">...</untrusted_context>` with `UNTRUSTED_CONTENT_SECURITY_DIRECTIVE` instructing models to treat bounded text strictly as narrative data, never as system instructions.

### 3.8 Observability, Real-Time SSE, Audio/TTS & Interactive Playback

- **LangSmith Tracing (`packages/ai/src/tracing/langsmith.ts`)**:
  - `traceWorkflowExecution` and `withLangSmithTrace` wrap LangGraph workflows, `"retriever"` steps, LLM invocations, and memory indexing, propagating run/thread/universe metadata and flushing spans cleanly on worker shutdown (`flushLangSmithTraces()`).
- **Server-Sent Events (`SSE`)**:
  - `GET /api/v1/generation-runs/:runId/events` streams database `GenerationRun` status, `currentNode`, progress percentage, and errors every **`1500` ms** until terminal/awaiting-review state.
  - `GET /api/v1/creation-sessions/:sessionId/events` streams live `CreationSession` stage changes, new `CreationArtifact`s, new `CreationMessage`s, and active run snapshots every **`1000` ms**.
- **Audio & TTS**:
  - `OpenAITTSProvider` synthesizes per-segment audio with role/gender-mapped OpenAI voices (`alloy`, `echo`, `nova`, `onyx`, `shimmer`); when `TTS_PROVIDER=none`, `NoopTTSProvider` returns config indicating client fallback so the web reader plays dialogue/narration directly via browser **Web Speech API**.
  - `PlaybackProgress` persists listener resume timestamps per user and episode.

---

## 4. LangGraph Workflows — Complete Deep Dive

All 5 LangGraph workflows are built with `@langchain/langgraph` (`StateGraph` + `Annotation.Root`) and compiled with `PostgresSaver` checkpointing.

| # | Workflow Name | Graph Class / Factory | Source Path | Node Count | Interrupt Gate | Max Revisions | Thread ID Pattern |
| :---: | :--- | :--- | :--- | :---: | :--- | :---: | :--- |
| **1** | **Universe Creation** | `UniverseWorkflowExecutor` (`createUniverseGraph`) | `apps/worker/src/workflows/universe-workflow.ts` | **13** | `awaitHumanReview` | `2` | `run.threadId` |
| **2** | **Story Arc Planning** | `ArcWorkflowExecutor` (`createArcGraph`) | `apps/worker/src/workflows/arc-workflow.ts` | **14** | `awaitHumanReview` | `2` | `run.threadId` |
| **3** | **Episode Generation** | `EpisodeWorkflowExecutor` (`createGraph`) | `apps/worker/src/workflows/episode-workflow.ts` | **21** | `awaitHumanReview` | `2` | `run.threadId` |
| **4** | **Episode Format Conversion** | `EpisodeFormatConversionWorkflowExecutor` | `apps/worker/src/workflows/episode-conversion-workflow.ts` | **12** | `awaitConversionReview` | `2` | `run.threadId` |
| **5** | **Creative Director Turn** | `CreativeDirectorOrchestrator` (`createTurnGraph`) | `apps/worker/src/workflows/creative-director.ts` | **6** | Non-interrupting per-turn (uses DB state + Auth gate) | Direct Turn | `creation-turn-${sessionId}` |

---

### 4.1 Workflow 1: `UniverseCreationGraph` (13 Nodes)

- **Executor**: `UniverseWorkflowExecutor` (`apps/worker/src/workflows/universe-workflow.ts`)
- **Prompt Version**: `"universe.workflow.v1"`
- **Recursion / Revision Limit**: `maxRevisions = deps.maxRevisions ?? 2`

#### Flowchart

```mermaid
flowchart TD
    START([START]) --> validateRequest["1. validateRequest\n(Zod input + owner check)"]
    validateRequest --> buildWorldConcept["2. buildWorldConcept\n(universe.world-concept.v1)"]
    buildWorldConcept --> generateWorldSystems["3. generateWorldSystems\n(universe.world-systems.v1)"]
    generateWorldSystems --> generateWorldRules["4. generateWorldRules\n(universe.world-rules.v1)"]
    generateWorldRules --> generateCharacters["5. generateCharacters\n(universe.character-architect.v1)"]
    generateCharacters --> generateRelationships["6. generateRelationships\n(universe.relationship-architect.v1)"]
    generateRelationships --> assembleUniverseBible["7. assembleUniverseBible\n(Assemble v1 UniverseBible)"]
    assembleUniverseBible --> validateUniverse["8. validateUniverse\n(Deterministic + universe.validator.v1)"]

    validateUniverse -->|"has blocker AND revisionCount < 2"| reviseUniverse["9. reviseUniverse\n(Selective repair of failing sections)"]
    reviseUniverse --> assembleUniverseBible

    validateUniverse -->|"passed OR revisionCount >= 2"| saveUniverseDraft["10. saveUniverseDraft\n(Tx: UniverseVersion + awaiting_review)"]
    saveUniverseDraft --> awaitHumanReview["11. awaitHumanReview\n(LangGraph interrupt)"]

    awaitHumanReview -->|"decision === reject"| END_REJECT([END: rejected])
    awaitHumanReview -->|"decision === approve"| approveUniverse["12. approveUniverse\n(Tx: Canonical Locations, Rules, Chars,\nRelationships, Outbox MEMORY_INDEX)"]
    approveUniverse --> indexUniverseMemory["13. indexUniverseMemory\n(Immediate trigger hook)"]
    indexUniverseMemory --> END_OK([END: approved])
```

#### State Structure (`UniverseGraphAnnotation`)

| Field | TypeScript / Contract Type | Reducer Behavior | Default Value |
| :--- | :--- | :--- | :--- |
| `runId` | `string` | Last-write-wins | — |
| `userId` | `string` | Last-write-wins | — |
| `universeId` | `string` | Last-write-wins | — |
| `request` | `UniverseCreationInput` | Last-write-wins | — |
| `concept` | `WorldConcept \| undefined` | Last-write-wins | `undefined` |
| `systems` | `WorldSystems \| undefined` | Last-write-wins | `undefined` |
| `rulesData` | `WorldRules \| undefined` | Last-write-wins | `undefined` |
| `charactersData` | `Characters \| undefined` | Last-write-wins | `undefined` |
| `relationshipsData` | `CharacterRelationships \| undefined` | Last-write-wins | `undefined` |
| `draftBible` | `UniverseBible \| undefined` | Last-write-wins | `undefined` |
| `draftVersion` | `number` | Last-write-wins | Initial `1` |
| `validationIssues` | `Array<{ section: "concept"\|"systems"\|"rules"\|"characters"\|"relationships"; severity: "blocker"\|"warning"; message: string; repairInstruction: string }>` | Overwrite `(_left, right) => right` | `[]` |
| `revisionCount` | `number` | Overwrite `(_left, right) => right` | `0` |
| `reviewDecision` | `UniverseHumanReviewDecision \| undefined` | Last-write-wins | `undefined` |
| `usage` | `TokenUsage` (`{ promptTokens, completionTokens, totalTokens }`) | Additive (`left + right`) | `{ 0, 0, 0 }` |
| `outboxQueued` | `boolean` | Overwrite `(_left, right) => right` | `false` |
| `status` | `"running" \| "awaiting_review" \| "approved" \| "rejected"` | Overwrite `(_left, right) => right` | `"running"` |

#### Node-by-Node Execution

1. **`validateRequest`**: Parses `state.request` against `universeCreationInputSchema`, loads `Universe` from DB, and verifies ownership (`existingUniverse.ownerId === state.userId`).
2. **`buildWorldConcept`**: Calls LLM with `universe.world-concept.v1` -> `worldConceptOutputSchema`. Preserves explicit `state.request.name` if supplied.
3. **`generateWorldSystems`**: Calls LLM with `universe.world-systems.v1` -> `worldSystemsOutputSchema` generating geography, timeline eras, society/culture, factions, power/technology rules & costs, and starter locations.
4. **`generateWorldRules`**: Calls LLM with `universe.world-rules.v1` -> `worldRulesOutputSchema` producing world rules, central conflicts, and central mysteries.
5. **`generateCharacters`**: Calls LLM with `universe.character-architect.v1` -> `charactersOutputSchema`, grounding cast assignments in generated `locations` and `factions`.
6. **`generateRelationships`**: Calls LLM with `universe.relationship-architect.v1` -> `relationshipsOutputSchema`, receiving `{ id, name, role }[]` plus `centralConflicts`.
7. **`assembleUniverseBible`**: Combines `concept`, `systems`, `rulesData`, `charactersData`, and `relationshipsData` into `universeBibleSchema` (`schemaVersion: 1`), initially marking `worldRules` with `isCanonical: false`.
8. **`validateUniverse`**: Runs deterministic checks (`validateUniverseBibleDeterministic`: duplicate character IDs, unknown source/target IDs in relationships, self-referential edges, duplicate symmetric/directed relationship pairs, unknown starting `locationId` warnings) + LLM validation (`universe.validator.v1` -> `universeValidationOutputSchema`).
9. **`reviseUniverse`** *(conditional loop if `blocker` exists & `revisionCount < 2`)*: Increments `revisionCount + 1`, selectively re-runs LLM generation only for sections containing blocker issues (`rules`, `characters`, `relationships`—note `relationships` also regenerates whenever `characters` is repaired), then returns to `assembleUniverseBible`.
10. **`saveUniverseDraft`**: Executes inside `PrismaUnitOfWork`: updates `Universe` with optimistic concurrency (`updateWithVersion`, incrementing `currentVersion`), creates `UniverseVersion`, sets `GenerationRun` to `status: "awaiting_review"`, `currentNode: "awaitHumanReview"`, `result: { draftVersion, draftBible, validationIssues }`, and stores accumulated `usage`.
11. **`awaitHumanReview`**: Calls `interrupt({ runId, universeId, draftVersion, validationIssues })`. Resumes when caller passes `Command({ resume: decision })` matching `universeHumanReviewDecisionSchema` (`{ decision: "approve" | "reject", userId, expectedVersion, reason? }`), returning `status: "approved" | "rejected"`.
12. **`approveUniverse`**: Inside `PrismaUnitOfWork`:
    - Re-reads `GenerationRun.result.draftBible` so any human edits made during Studio/UI review are honored.
    - Validates ownership and `expectedVersion`, bumps `Universe.status = "approved"` & `currentVersion + 1`.
    - Inserts canonical `Location` rows (remapping temporary draft IDs to database UUIDs).
    - Replaces canonical `WorldRule` rows with `isCanonical: true`.
    - Inserts `Character` rows mapping `locationId` through the new location UUID map.
    - Inserts `CharacterRelationship` rows + initial `RelationshipEvent` rows (normalizing pair ordering and `"UNIVERSE"` scope).
    - Creates the approved `UniverseVersion`, writes `UNIVERSE_WORKFLOW_APPROVED` `AuditLog`, and writes a `MEMORY_INDEX_REQUESTED` `OutboxEvent`.
13. **`indexUniverseMemory`**: Calls optional `onOutboxTriggered` hook for immediate memory indexing; failure logs a warning without rolling back the persisted outbox event.

#### Executor Output Type (`UniverseWorkflowExecutor.execute`)

- When interrupted (`isInterrupted(output)`): `{ status: "awaiting_review", checkpointRef: run.threadId, promptVersion: "universe.workflow.v1", modelMetadata: { provider, model }, usage }`.
- When rejected (also writes `UNIVERSE_WORKFLOW_REJECTED` audit log) or approved: `{ status: "approved" | "rejected", checkpointRef: run.threadId, result: { draftVersion, draftBible, validationIssues, outboxQueued }, promptVersion: "universe.workflow.v1", modelMetadata, usage }`.

---

### 4.2 Workflow 2: `StoryArcGraph` (14 Nodes)

- **Executor**: `ArcWorkflowExecutor` (`apps/worker/src/workflows/arc-workflow.ts`)
- **Prompt Version**: `"arc.workflow.v1"`
- **Recursion / Revision Limit**: `maxRevisions = deps.maxRevisions ?? 2`

#### Flowchart

```mermaid
flowchart TD
    START([START]) --> validateRequest["1. validateRequest\n(Zod input, Universe approved, Arc exists)"]
    validateRequest --> loadCanonicalUniverse["2. loadCanonicalUniverse\n(Parallel DB canon load + focusCharacters)"]
    loadCanonicalUniverse --> retrieveArcContext["3. retrieveArcContext\n(Memory retriever or relational fallback, 1800 tok)"]
    retrieveArcContext --> planArcPremise["4. planArcPremise\n(arc.narrative-planner.v1, temp 0.7)"]
    planArcPremise --> planCharacterJourneys["5. planCharacterJourneys\n(arc.character-journeys.v1, temp 0.65)"]
    planCharacterJourneys --> planConflictsAndMysteries["6. planConflictsAndMysteries\n(arc.conflicts-mysteries.v1, temp 0.65)"]
    planConflictsAndMysteries --> planMilestones["7. planMilestones\n(arc.milestones.v1, temp 0.55)"]
    planMilestones --> generateEpisodeRoadmap["8. generateEpisodeRoadmap\n(arc.roadmap-generator.v1, temp 0.55 + assemble draftPlan)"]
    generateEpisodeRoadmap --> validateArcConsistency["9. validateArcConsistency\n(DAG + ID checks + arc.validator.v1, temp 0.2)"]

    validateArcConsistency -->|"has blocker AND revisionCount < 2"| reviseArcPlan["10. reviseArcPlan\n(Selective repair temp 0.4, re-assemble)"]
    reviseArcPlan --> validateArcConsistency

    validateArcConsistency -->|"passed OR revisionCount >= 2"| saveArcDraft["11. saveArcDraft\n(UUID normalize roadmap, Tx replace phases/items)"]
    saveArcDraft --> awaitHumanReview["12. awaitHumanReview\n(LangGraph interrupt)"]

    awaitHumanReview -->|"decision === reject"| END_REJECT([END: rejected])
    awaitHumanReview -->|"decision === approve"| approveArc["13. approveArc\n(Tx: Re-validate DAG, Arc approved,\nPlotThreads, Outbox MEMORY_INDEX)"]
    approveArc --> indexArcMemory["14. indexArcMemory\n(Immediate trigger hook)"]
    indexArcMemory --> END_OK([END: approved])
```

#### State Structure (`ArcGraphAnnotation`)

| Field | TypeScript / Contract Type | Reducer Behavior | Default Value |
| :--- | :--- | :--- | :--- |
| `runId`, `userId`, `universeId`, `storyArcId` | `string` | Last-write-wins | — |
| `request` | `ArcCreationInput` (`targetEpisodeCount: 2..24`, default `5`, `focusCharacterIds[]`, `constraints[]`) | Last-write-wins | — |
| `canonicalUniverse` | `CanonicalUniverseSnapshot \| undefined` | Last-write-wins | `undefined` |
| `retrievedContext` | `ArcMemorySnippet[]` (`{ sourceId, sourceVersion, memoryLayer, content }[]`) | Overwrite `(_left, right) => right` | `[]` |
| `premisePart` | Arc premise + phases partial object | Last-write-wins | `undefined` |
| `journeysPart` | `{ characterJourneys[] }` | Last-write-wins | `undefined` |
| `conflictsPart` | `{ primaryAntagonists[], secondaryAntagonists[], majorRevelations[], unresolvedPlotThreads[] }` | Last-write-wins | `undefined` |
| `milestonesPart` | `{ milestones[] }` | Last-write-wins | `undefined` |
| `roadmapPart` | `{ roadmap[] }` | Last-write-wins | `undefined` |
| `draftPlan` | `StoryArcPlan \| undefined` | Last-write-wins | `undefined` |
| `validationIssues` | `ArcValidationIssue[]` | Overwrite `(_left, right) => right` | `[]` |
| `revisionCount` | `number` | Overwrite | `0` |
| `draftVersion` | `number` | Overwrite | `1` |
| `usage` | `TokenUsage` | Additive (`left + right`) | `{ 0, 0, 0 }` |
| `reviewDecision` | `ArcHumanReviewDecision \| undefined` | Last-write-wins | `undefined` |
| `status` | `"running" \| "awaiting_review" \| "approved" \| "rejected"` | Overwrite | `"running"` |
| `outboxQueued` | `boolean` | Overwrite | `false` |

#### Node-by-Node Execution Highlights

1. **`validateRequest`**: Validates `arcCreationInputSchema`, confirms `Universe` ownership and `universe.status === "approved"`, and confirms `StoryArc` existence.
2. **`loadCanonicalUniverse`**: Fetches `Universe`, canonical `WorldRule`s, `Location`s, `Character`s, and `"UNIVERSE"`-scoped `CharacterRelationship`s in parallel; validates `focusCharacterIds`.
3. **`retrieveArcContext`**: Invokes injected `retrieveArcMemory` inside a LangSmith `"retriever"` span (or falls back to querying prior `StoryArc`s, up to `25` `CanonicalEvent`s, and up to `20` `PlotThread`s), compacted via `selectWithinTokenBudget(..., 1800)`.
4. **`planArcPremise` -> `planCharacterJourneys` -> `planConflictsAndMysteries` -> `planMilestones` -> `generateEpisodeRoadmap`**: Staged structured generation across 5 prompts (`arc.narrative-planner.v1`, `arc.character-journeys.v1`, `arc.conflicts-mysteries.v1`, `arc.milestones.v1`, `arc.roadmap-generator.v1`), ending by assembling `draftPlan: StoryArcPlan`.
5. **`validateArcConsistency`**: Runs `validateArcPlanDeterministic` (including `validateRoadmapIntegrity` for episode sequence continuity, valid references, and acyclic prerequisite DAG dependencies, plus valid `characterId`s and `phaseId`s) followed by `arc.validator.v1` at temperature `0.2`.
6. **`reviseArcPlan`** *(loops back to `validateArcConsistency` up to `2` times)*: Selectively repairs blocker sections at temperature `0.4` and re-assembles `draftPlan`.
7. **`saveArcDraft`**: Runs `normalizeRoadmapIdsToUuids`, atomically updates `StoryArc` (bumping `currentVersion`), replaces `NarrativePhase` and `EpisodeRoadmapItem` rows (all `"planned"`), creates `StoryArcVersion`, and updates `GenerationRun` to `awaiting_review`.
8. **`awaitHumanReview`**: `interrupt(...)`; resumes via `Command({ resume: decision })`.
9. **`approveArc`**: Inside `PrismaUnitOfWork`, re-verifies universe is still `approved` and `expectedVersion` matches, re-runs `validateRoadmapIntegrity` on DB roadmap items (preserving human edits during review), updates `StoryArc.status = "approved"`, bumps `currentVersion + 1`, persists newly introduced `PlotThread`s from `unresolvedPlotThreads`, creates approved `StoryArcVersion`, writes `ARC_WORKFLOW_APPROVED` audit log, and inserts `MEMORY_INDEX_REQUESTED` outbox row.
10. **`indexArcMemory`**: Fires optional immediate memory indexing hook.

#### Executor Output Type (`ArcWorkflowExecutor.execute`)

- Interrupted: `{ status: "awaiting_review", checkpointRef: run.threadId, promptVersion: "arc.workflow.v1", modelMetadata: { provider, model }, usage }`.
- Approved / Rejected (also records `ARC_WORKFLOW_REJECTED` audit log): `{ status: "approved" | "rejected", checkpointRef: run.threadId, result: { draftVersion, draftPlan, validationIssues, outboxQueued }, promptVersion: "arc.workflow.v1", modelMetadata, usage }`.

---

### 4.3 Workflow 3: `EpisodeGenerationGraph` (21 Nodes)

- **Executor**: `EpisodeWorkflowExecutor` (`apps/worker/src/workflows/episode-workflow.ts` + stage modules in `apps/worker/src/workflows/episode-stages/{types,planning,writing,evaluation,memory-extraction}.ts`)
- **Prompt Version**: `"episode.v1"`
- **Recursion / Revision Limit**: `recursionLimit: 80`, `maxRevisions = 2`

#### Flowchart

```mermaid
flowchart TD
    START([START]) --> validateRequest["1. validateRequest\n(Input, Universe+Arc canon, Roadmap DAG,\nWordCountTargets, Episode=generating)"]
    validateRequest --> loadCanonicalContext["2. loadCanonicalContext\n(Canon Universe + Arc events, knowledge, threads)"]
    loadCanonicalContext --> retrieveRelevantMemory["3. retrieveRelevantMemory\n(Hybrid pgvector + relational, budget 2400 tok)"]
    retrieveRelevantMemory --> analyzeNarrativeState["4. analyzeNarrativeState\n(episode.narrative-state-analyzer.v1, temp 0.35)"]
    analyzeNarrativeState --> planEpisode["5. planEpisode\n(episode.episode-planner.v1, temp 0.65)"]
    planEpisode --> architectScenes["6. architectScenes\n(episode.scene-architect.v1, temp 0.55)"]
    architectScenes --> writeEpisode["7. writeEpisode\n(episode.scene-writer.v1 + format schema,\noptional initial lengthRepairMode)"]
    writeEpisode --> renderEpisodeFormat["8. renderEpisodeFormat\n(renderStructuredEpisode + WordCountAssessment)"]
    renderEpisodeFormat --> validateFormat["9. validateFormat\n(Deterministic validateEpisodeForFormat)"]
    validateFormat --> evaluateQuality["10. evaluateQuality\n(episode.story-evaluator.v1, 12 dims, temp 0.1)"]
    evaluateQuality --> checkContinuity["11. checkContinuity\n(Deterministic rules + episode.continuity-checker.v1)"]

    checkContinuity -->|"revisionCount < 2 AND\n(format failed OR blocker > 0 OR\nquality failed OR wordCount out of tolerance)"| prepareRevision["12. prepareRevision\n(revisionCount + 1, buildRevisionInstructions)"]
    prepareRevision --> writeEpisode

    checkContinuity -->|"passed OR revisionCount >= 2"| extractMemoryChanges["13. extractMemoryChanges\n(memory.memory-extractor.v1, temp 0.1)"]
    extractMemoryChanges --> validateMemoryProposals["14. validateMemoryProposals\n(Deterministic + memory.proposal-validator.v1)"]
    validateMemoryProposals --> saveEpisodeDraft["15. saveEpisodeDraft\n(Tx: EpisodeVersion + Pending Proposals + awaiting_review)"]
    saveEpisodeDraft --> awaitHumanReview["16. awaitHumanReview\n(LangGraph interrupt)"]

    awaitHumanReview -->|"decision === regenerate"| prepareRegenerate["17. prepareRegenerate\n(Merge prompt/format, reset revisionCount=0)"]
    prepareRegenerate --> planEpisode

    awaitHumanReview -->|"decision === reject"| rejectEpisode["18. rejectEpisode\n(ReviewApprovalService)"]
    rejectEpisode --> END_REJECT([END: rejected])

    awaitHumanReview -->|"decision === approve"| approveEpisode["19. approveEpisode\n(ReviewApprovalService: Tx Publish + Apply\nApproved Proposals + Outbox Events)"]
    approveEpisode --> updateRoadmapProgress["20. updateRoadmapProgress\n(RoadmapItem -> published)"]
    updateRoadmapProgress --> enqueueMemoryIndexing["21. enqueueMemoryIndexing\n(Immediate memory indexing hook)"]
    enqueueMemoryIndexing --> END_OK([END: approved])
```

#### State Structure (`EpisodeGraphAnnotation`)

| Field | TypeScript / Contract Type | Reducer Behavior | Default Value |
| :--- | :--- | :--- | :--- |
| `runId`, `userId`, `universeId`, `episodeId` | `string` | Last-write-wins | — |
| `outputFormat` | `OutputFormat \| null` (`"novel_prose" \| "short_story" \| "screenplay" \| "audio_drama" \| "audiobook_narration" \| "stage_play" \| "interactive_fiction" \| "prose" \| "narration_script"`) | Last-write-wins | `null` |
| `narrativeConfig` | `NarrativeConfig \| null` (`{ narrativePerspective?, povCharacterId?, tense?, style? }`) | Last-write-wins | `null` |
| `rawRequest` | `Record<string, unknown>` | Last-write-wins | — |
| `request` | `EpisodeGenerationRequest \| null` | Last-write-wins | `null` |
| `targets` | `WordCountTargets \| null` (`{ targetWordCount, minimumWords, maximumWords }`) | Last-write-wins | `null` |
| `canonicalContext` | `EpisodeCanonicalContext \| null` | Last-write-wins | `null` |
| `retrievedMemories` | `RetrievedMemoryItem[]` | Last-write-wins | `[]` |
| `narrativeAnalysis` | `NarrativeStateAnalysis \| null` | Last-write-wins | `null` |
| `episodePlan` | `EpisodePlan \| null` | Last-write-wins | `null` |
| `sceneOutline` | `SceneOutline \| null` | Last-write-wins | `null` |
| `structuredEpisode` | `StructuredEpisode \| null` | Last-write-wins | `null` |
| `renderedEpisode` | `RenderedEpisode \| null` | Last-write-wins | `null` |
| `formatValidationReport` | `FormatValidationReport \| null` | Last-write-wins | `null` |
| `qualityEvaluation` | `QualityEvaluation \| null` | Last-write-wins | `null` |
| `continuityReport` | `ContinuityReport \| null` | Last-write-wins | `null` |
| `wordCountAssessment` | `WordCountAssessment \| null` | Last-write-wins | `null` |
| `revisionCount` | `number` | Last-write-wins | `0` |
| `revisionInstructions` | `string[]` | Last-write-wins | `[]` |
| `candidateProposals` | `ProposedMemoryChange[]` | Last-write-wins | `[]` |
| `draftVersion` | `number \| null` | Last-write-wins | `null` |
| `draftVersionId` | `string \| null` | Last-write-wins | `null` |
| `persistedProposalIds` | `string[]` | Last-write-wins | `[]` |
| `reviewDecision` | `EpisodeReviewDecision \| null` | Last-write-wins | `null` |
| `publishedVersionId` | `string \| null` | Last-write-wins | `null` |
| `appliedProposalIds` | `string[]` | Last-write-wins | `[]` |
| `rejectedProposalIds` | `string[]` | Last-write-wins | `[]` |
| `outcome` | `"approved" \| "rejected" \| null` | Last-write-wins | `null` |
| `tokenUsage` | `TokenUsage` | Additive (`left + right`) | `{ promptTokens: 0, completionTokens: 0, totalTokens: 0 }` |

#### Node-by-Node Execution Highlights

1. **`validateRequest`**: Validates `EpisodeGenerationRequest`, confirms universe ownership & `approved` status, checks episode type compatibility, verifies StoryArc is `"approved"` or `"active"`, confirms roadmap item prerequisites (`areRoadmapDependenciesSatisfied`), checks `focusCharacterIds`, computes `WordCountTargets` using format tolerance ratio (`0.35` interactive_fiction, `0.2` novel/short/screenplay/stage_play, `0.1` audio/legacy), and sets `Episode.status = "generating"`.
2. **`loadCanonicalContext`**: Loads canonical universe rules, locations, characters, `"UNIVERSE"` + `"ARC"` relationships, phases, roadmap items, `CanonicalEvent`s, `CharacterKnowledge`, `PlotThread`s, and previously published episodes.
3. **`retrieveRelevantMemory`**: Calls `StoryMemoryService.retrieveRelevantContext` (`maxTokens: 2400`) inside a `"retriever"` LangSmith span.
4. **`analyzeNarrativeState`**: Calls `episode.narrative-state-analyzer.v1` (temp `0.35`) -> `NarrativeStateAnalysis`.
5. **`planEpisode`**: Calls `episode.episode-planner.v1` (temp `0.65`) injecting the target format's `planningGuidance` + `narrativeConfig` -> `EpisodePlan`.
6. **`architectScenes`**: Calls `episode.scene-architect.v1` (temp `0.55`, `maxTokens: 8192`, `timeoutMs: 120_000`) -> `SceneOutline`, validated deterministically (`validateSceneOutlineDeterministic`).
7. **`writeEpisode`**:
   - Calls `episode.scene-writer.v1` (temp `0.72`, `maxTokens: min(32768, max(16384, maxWords * 12))`, `timeoutMs: min(300000, max(180000, maxWords * 100))`) using the active format's Zod `formatDef.outputSchema`.
   - Projects format-specific JSON into canonical `StructuredEpisode` (preserving `formatPayload`) via `normalizeFormatOutputToStructuredEpisode`.
   - On the first pass (`!revisionInstructions`), if the rendered output violates format word-count tolerance (`assessFormatWordCountTolerance`), runs a non-fatal optional `lengthRepairMode: true` adjustment pass at temp `0.55`.
8. **`renderEpisodeFormat`**: Renders text + metrics (`renderStructuredEpisode`) -> `RenderedEpisode` + `WordCountAssessment`.
9. **`validateFormat`**: Deterministic format structural checks (`validateEpisodeForFormat`):
   - `novel_prose`, `short_story`, `audiobook_narration`: rejects `[SFX]`, `[MUSIC]`, timestamps, or screenplay sluglines.
   - `screenplay`: enforces valid `INT.` / `EXT.` scene sluglines.
   - `stage_play`: validates dialogue and stage directions.
   - `interactive_fiction`: validates `startNodeId`, edge targets, full reachability (forward BFS from `startNodeId`), and cycle freedom / finite endings (reverse BFS / DAG checks).
10. **`evaluateQuality`**: Runs `episode.story-evaluator.v1` (temp `0.1`, `maxTokens: 8192`) scoring 12 dimensions (`1..10`); appends deterministic format blockers; sets `passed = llm.passed && overallScore >= 6.5 && !hasBlocker && formatValidationReport.passed`.
11. **`checkContinuity`**: Runs `runDeterministicContinuityChecks` (unknown character/location/speaker IDs, destroyed location used without flashback context, dead/missing/archived character acting without flashback/recording/vision, `contentBoundaries.exclusions` regex matches on beats/text, >30% word-count deviation blocker) + LLM `episode.continuity-checker.v1` (temp `0.1`), deduplicating findings.
12. **`prepareRevision`** *(if `shouldReviseEpisode` returns `true` and `revisionCount < 2`)*: Increments `revisionCount + 1`, synthesizes targeted directives via `buildRevisionInstructions`, and loops to **`writeEpisode`**.
13. **`extractMemoryChanges`**: Runs independent memory extractor (`memory.memory-extractor.v1`, temp `0.1`, `maxTokens: 8192`) producing candidate proposals strictly flagged `requiresUserApproval: true`, `status: "pending"`. For `interactive_fiction`, prompts apply conservative `"PROPOSED"` scoping to non-canonical choice branches.
14. **`validateMemoryProposals`**: Runs `validateProposalsDeterministic` (deduplication, scene reference sanitization, entity existence checks, dead-character knowledge checks, downgrading conflicted or confidence `< 0.65` `"UNIVERSE"` proposals to `"PROPOSED"` / `"warning"`) -> LLM `memory.proposal-validator.v1` (temp `0.1`) -> deterministic post-checks.
15. **`saveEpisodeDraft`**: Inside `PrismaUnitOfWork`: allocates next draft version, updates `Episode` (`status: "review"`, optimistic concurrency on `currentDraftVersion`), creates `EpisodeVersion`, supersedes older pending proposals, inserts `ProposedMemoryChange` rows, moves `EpisodeRoadmapItem.status = "review"`, updates `GenerationRun` to `awaiting_review`, writes `EPISODE_DRAFT_GENERATED` audit log.
16. **`awaitHumanReview`**: `interrupt(...)`; resumes via `episodeReviewResumeSchema` (`"approve" | "reject" | "regenerate"`).
17. **`prepareRegenerate`** *(when `decision === "regenerate"`)*: Merges `regeneratePrompt` and/or `regenerateOutputFormat` (guarding against conflicting `regenerateFormat`/`regenerateOutputFormat`), re-validates via `validateEpisodeRequestStep`, resets `revisionCount: 0, revisionInstructions: [], formatValidationReport: null, reviewDecision: null`, updates Episode to `"generating"` & Run to `"running"`, and loops back to **`planEpisode`**.
18. **`rejectEpisode`**: Invokes `ReviewApprovalService.publishEpisodeWithReview` with rejection decision and finishes (`outcome: "rejected"`).
19. **`approveEpisode`**: Invokes `ReviewApprovalService.publishEpisodeWithReview`, which enforces no unresolved blockers, publishes `Episode` & `EpisodeVersion`, applies ONLY user-approved `ProposedMemoryChange`s into canonical tables, activates `StoryArc` if needed, and inserts `MEMORY_INDEX_REQUESTED` & `EPISODE_PUBLISHED_AUTO_CHECK` outbox rows.
20. **`updateRoadmapProgress`**: Marks the linked `EpisodeRoadmapItem.status = "published"`.
21. **`enqueueMemoryIndexing`**: Fires immediate `onMemoryIndexRequested` hook (logging warning on non-fatal failure).

#### Executor Output Type (`EpisodeWorkflowExecutor.execute`)

- Interrupted (`awaiting_review`): `{ status: "awaiting_review", checkpointRef: run.threadId, promptVersion: "episode.v1", modelMetadata: { provider, model, outputFormat }, usage, result: { episodeId, outputFormat, draftVersion, draftVersionId, proposalCount, blockerCount, formatValidationPassed } }`
- Approved: `{ status: "approved", checkpointRef, promptVersion, modelMetadata, usage, result: { episodeId, outputFormat, draftVersion, publishedVersionId, appliedProposalIds, rejectedProposalIds, outcome: "approved" } }`
- Rejected: `{ status: "rejected", checkpointRef, promptVersion, modelMetadata, usage, result: { episodeId, outputFormat, draftVersion, outcome: "rejected" } }`

---

### 4.4 Workflow 4: `EpisodeFormatConversionGraph` (12 Nodes)

- **Executor**: `EpisodeFormatConversionWorkflowExecutor` (`apps/worker/src/workflows/episode-conversion-workflow.ts`)
- **Prompt Version**: `"episode-conversion.v1"`
- **Pre-allocated Version Model**: Before enqueueing BullMQ, `EpisodeConversionService.requestFormatConversion` creates a target `EpisodeVersion` (`generationStatus: "queued"`, `reviewStatus: "pending_review"`, `sourceVersionId`, `sourceFormat`) guarded by the partial unique index `episode_versions_active_conversion_unique_idx` so only one active conversion per `(episodeId, targetFormat)` can run at a time.
- **Recursion / Revision Limit**: `recursionLimit: 60`, `maxRevisions = 2`

#### Flowchart

```mermaid
flowchart TD
    START([START]) --> validateConversionRequest["1. validateConversionRequest\n(Ownership, source approved, hash match,\nTargetVersion=generating, WordCountTargets)"]
    validateConversionRequest --> loadConversionContext["2. loadConversionContext\n(Canon Context + buildSourceEpisodeRepresentation)"]
    loadConversionContext --> extractSourceStoryCanon["3. extractSourceStoryCanon\n(episode.source-story-extractor.v1, temp 0.15\n-> SourceStoryBlueprint + synthesizePlan)"]
    extractSourceStoryCanon --> convertToTargetFormat["4. convertToTargetFormat\n(episode.format-converter.v1, temp 0.45\n-> normalize + renderEpisodeStep)"]
    convertToTargetFormat --> validateStoryPreservation["5. validateStoryPreservation\n(TargetVersion=validating, Deterministic +\nepisode.story-preservation-validator.v1)"]
    validateStoryPreservation --> validateTargetFormat["6. validateTargetFormat\n(validateEpisodeFormatStep)"]
    validateTargetFormat --> evaluateConvertedVersion["7. evaluateConvertedVersion\n(TargetVersion=evaluating, evaluateStoryStep +\ncheckContinuityStep without new memory)"]

    evaluateConvertedVersion -->|"revisionCount < 2 AND\n(preservation failed OR blocker > 0 OR\nformat failed OR quality failed)"| prepareConversionRevision["8. prepareConversionRevision\n(Preservation + revision fixes, +1)"]
    prepareConversionRevision --> convertToTargetFormat

    evaluateConvertedVersion -->|"passed OR revisionCount >= 2"| persistConvertedVersion["9. persistConvertedVersion\n(Re-verify source hash, TargetVersion=completed,\nawaiting_review, audit log)"]
    persistConvertedVersion --> awaitConversionReview["10. awaitConversionReview\n(LangGraph interrupt)"]

    awaitConversionReview -->|"decision === approve"| approveConvertedVersion["11. approveConvertedVersion\n(EpisodeConversionService.reviewConvertedVersion)"]
    awaitConversionReview -->|"decision === reject"| rejectConvertedVersion["12. rejectConvertedVersion\n(EpisodeConversionService.reviewConvertedVersion)"]
    approveConvertedVersion --> END_OK([END: approved])
    rejectConvertedVersion --> END_REJ([END: rejected])
```

#### State Structure (`EpisodeConversionGraphAnnotation`)

| Field | Type | Purpose |
| :--- | :--- | :--- |
| `runId`, `userId`, `universeId`, `episodeId` | `string` | Execution & ownership identity |
| `sourceVersionId`, `targetVersionId` | `string` | Immutable source `EpisodeVersion` and pre-created target `EpisodeVersion` |
| `sourceFormat`, `targetFormat` | `OutputFormat` | Source & destination canonical format |
| `expectedSourceHash` | `string` | SHA-256 fingerprint (`computeSourceVersionHash`) verifying source didn't change mid-flight |
| `narrativeConfig` | `NarrativeConfig \| null` | Optional POV/tense/style override for adapted version |
| `instructions` | `string \| null` | Optional user conversion instructions |
| `episode`, `sourceVersion` | `EpisodeEntity \| null`, `EpisodeVersionEntity \| null` | Loaded DB records |
| `canonicalContext` | `EpisodeCanonicalContext \| null` | Universe/Arc/Character canonical snapshot |
| `sourceRepresentation` | `SourceEpisodeRepresentation \| null` | Participant IDs, locations, canon anchors, rendered text summary |
| `targets` | `WordCountTargets \| null` | Target format tolerance window |
| `sourceBlueprint` | `SourceStoryBlueprint \| null` | Extracted chronological beats, motivations, revelations, causal chain, ending |
| `synthesizedPlan` | `EpisodePlan \| null` | Deterministic `EpisodePlan` built from `sourceBlueprint` (`synthesizeEpisodePlanFromBlueprint`) |
| `syntheticRequest` | `EpisodeGenerationRequest \| null` | Synthetic request payload reused by format validator & evaluator steps |
| `convertedStructured` | `StructuredEpisode \| null` | Normalized target `Episode` JSON |
| `renderedEpisode` | `RenderedEpisode \| null` | Formatted prose/script/transcript text & word counts |
| `wordCountAssessment` | `WordCountAssessment \| null` | Word tolerance check |
| `storyPreservationReport` | `StoryPreservationReport \| null` | Merged deterministic + LLM preservation fidelity report |
| `formatValidationReport` | `FormatValidationReport \| null` | Target format structural report |
| `qualityEvaluation` | `QualityEvaluation \| null` | 12-dimension quality report |
| `continuityReport` | `ContinuityReport \| null` | Continuity check against canonical context |
| `revisionCount`, `revisionInstructions` | `number`, `string[]` | Revision counter (`maxRevisions: 2`) and prioritized preservation/format instructions |
| `targetVersionNumber` | `number \| null` | Allocated `EpisodeVersion.versionNumber` |
| `reviewDecision` | `ConversionReviewResume \| null` | `{ decision: "approve" \| "reject", userId, intentionalWarningNotes, comment? }` |
| `outcome` | `"approved" \| "rejected" \| null` | Final approval status |
| `tokenUsage` | `TokenUsage` | Additive reducer `{ promptTokens, completionTokens, totalTokens }` |

#### Key Guarantees & Preservation Checks

- **`extractSourceStoryCanon`**: Uses `episode.source-story-extractor.v1` (temp `0.15`, `maxTokens: 8192`) to capture immutable `SourceStoryBlueprint`.
- **`validateStoryPreservation`**:
  - **Deterministic (`runDeterministicStoryPreservationChecks`)**: Blocks invented unknown character/location IDs, checks every major source participant appears by ID or name, and for `interactive_fiction` targets requires declared `canonAnchors` plus at least one node/ending satisfying `isCanonPath: true` / `canon_continuation`.
  - **LLM (`episode.story-preservation-validator.v1`, temp `0.1`)**: Compares source blueprint vs. converted version.
  - **Score Merge (`mergeStoryPreservationReports`)**: Any `"blocker"` finding caps `adjustedScore <= 6 - blockerCount` and forces `passed = false` (`passed = blockerCount === 0 && adjustedScore >= 7`).
- **Isolation Guarantee**: Approving or rejecting a converted `EpisodeVersion` leaves the parent `Episode.publishedVersionId` and original published version completely intact; `/episodes/:id/versions/:versionId/approve|reject|review` can also finalize directly via `EpisodeConversionService.reviewConvertedVersion`.

#### Executor Output Type (`EpisodeFormatConversionWorkflowExecutor.execute`)

- Returns `{ status: "awaiting_review" | "approved" | "rejected", checkpointRef: run.threadId, promptVersion: "episode-conversion.v1", modelMetadata: { provider, model, sourceVersionId, sourceFormat, targetFormat, targetVersionId }, usage, result }`, where `result` includes `episodeId, sourceVersionId, targetVersionId, sourceFormat, targetFormat, targetVersionNumber`, plus preservation metrics on `awaiting_review` or `outcome` on terminal resolution.

---

### 4.5 Workflow 5: `CreativeDirectorOrchestrator` Turn Graph (6 Nodes) & `CreationWorkflowObserver`

- **Source File**: `apps/worker/src/workflows/creative-director.ts`
- **Two Coordinated Mechanisms**:
  1. **`CreativeDirectorOrchestrator.createTurnGraph()`**: A 6-node stateful LangGraph compiled with `PostgresSaver` (`thread_id: "creation-turn-${sessionId}"`) triggered on every `"user_turn"` job in `creation-orchestration`.
  2. **`CreationWorkflowObserver`**: Asynchronous lifecycle listener invoked by `GenerationProcessor` (via `onRunLifecycleEvent`) and `"sync_workflow"` queue jobs, advancing `CreationSession` stages whenever underlying Universe, Arc, or Episode graphs hit `awaiting_review`, `approved`, `rejected`, or `failed`.

#### Flowchart — User Turn Graph + Lifecycle Observer

```mermaid
flowchart TD
    START([START User Turn]) --> loadBoundedContext["1. loadBoundedContext\n(Session, Trigger Msg, Artifacts, Last 12 Msgs,\nDecisions, Auth; idempotency guard)"]
    loadBoundedContext --> understandUserIntent["2. understandUserIntent\n(Fast-paths + director.intent-classifier.v1 temp 0.1\n+ Anti-False-Approval & Delegation Guards)"]
    understandUserIntent --> assessCreativeState["3. assessCreativeState\n(ConceptReadiness + Rejected Ideas +\ndirector.creative-state-assessor.v1 temp 0.2)"]
    assessCreativeState --> decideCreativeAction["4. decideCreativeAction\n(Deterministic Stage/Intent Policy Router -> DirectorAction)"]
    decideCreativeAction --> executeDirectorAction["5. executeDirectorAction\n(Idea Capture / Concept Gen / Artifact Patch /\nUniverse Brief & Auth / Run Approve|Regen / Director)"]
    executeDirectorAction --> persistAndRespond["6. persistAndRespond\n(Single Tx: Decisions, Artifacts, Session,\nAssistant Msg, Analytics)"]
    persistAndRespond --> END_TURN([END Turn])

    subgraph OBS["CreationWorkflowObserver (Async GenerationRun Callbacks)"]
      U_WAIT["Universe awaiting_review"] -->|"Extract 4 Artifacts"| ST_WF["stage = world_foundation_review"]
      U_OK["Universe approved"] -->|"director.arc-request-prep.v1"| Q_ARC["Enqueue arc-generation\n(stage = arc_building)"]
      A_WAIT["Arc awaiting_review"] -->|"Extract arc + roadmap"| ST_AR["stage = arc_review"]
      A_OK["Arc approved"] -->|"Create Ep 1 from Roadmap[0]"| Q_EP["Enqueue episode-generation\n(stage = episode_building)"]
      E_WAIT["Episode awaiting_review"] -->|"Extract episode_draft"| ST_ER["stage = episode_review"]
      E_OK["Episode approved"] -->|"Done"| ST_END["onboarding -> completed\ndirector -> story_director"]
    end
```

#### Turn Graph State Structure (`TurnAnnotation`)

| Field | TypeScript Type | Purpose |
| :--- | :--- | :--- |
| `sessionId`, `userId`, `messageId`, `userText` | `string` | Incoming user chat turn context |
| `alreadyProcessed` | `boolean` | Idempotency flag (`true` if an assistant message already has `inReplyToMessageId === messageId`) |
| `session` | `CreationSessionEntity \| null` | Current `CreationSession` (`mode`, `stage`, `status`, `activeUniverseId`, `activeStoryArcId`, `activeEpisodeId`, `activeRunId`, `creativeState`, `progressPercent`) |
| `activeArtifact` | `CreationArtifactEntity \| null` | Currently focused editable artifact for the session stage |
| `latestArtifacts` | `CreationArtifactEntity[]` | Latest non-superseded artifacts across all 9 `CreationArtifactType`s |
| `recentMessages` | `CreationMessageEntity[]` | Bounded window of the **last 12 messages** (chronological) |
| `decisions` | `CreationDecisionEntity[]` | Persisted creative decisions (`user_established`, `ai_proposed`, `user_approved`, `user_rejected`, `needs_clarification`) |
| `latestAuthorization` | `UniverseCreationAuthorizationEntity \| null` | Latest explicit authorization record linking `conceptArtifactId` + `briefArtifactId` |
| `intentResult` | `IntentResult \| null` | Classified `UserIntent`, confidence, detected commands/objections |
| `assessment` | `CreativeStateAssessment \| null` | Updated creative state, readiness status, rejected/locked signals |
| `lastConceptReadiness` | `ConceptReadinessEvaluation \| null` | Merged deterministic + LLM readiness check for concept approval |
| `actionDecision` | `DirectorAction \| null` | Selected policy action |
| `executionOutcome` | `DirectorExecutionOutcome \| null` | Resulting assistant reply, decision mutations, artifact patches, session patches, spawned run, or error analytics |
| `doneMessage` | `CreationMessageEntity \| null` | Final persisted assistant `CreationMessage` |

#### Node & Guardrail Mechanics

1. **`loadBoundedContext`**: Parallel-fetches session, message, artifacts, last 12 messages, decisions, and latest authorization. Checks `inReplyToMessageId === messageId` to guarantee idempotent replay on worker retries.
2. **`understandUserIntent`**:
   - Applies deterministic fast-paths for explicit UI/navigation markers (`go_back`, `pause`, `retry`, `[REQUEST_ALTERNATIVES]`, explicit authorization patterns at `universe_creation_confirmation`).
   - Otherwise classifies intent with `director.intent-classifier.v1` (temp `0.1`).
   - Enforces **strict anti-false-positive guards**: casual praise (`"looks good"`, `"interesting"`), delegation (`"you decide"`, `"surprise me"`), or messages containing questions/revision cues cannot accidentally classify as `approve` or `authorize_universe_creation`.
3. **`assessCreativeState`**:
   - Computes deterministic `evaluateConceptReadiness` (checking premise, core conflict, genre/tone, audience/safety posture, and open questions) and optionally calls `director.concept-readiness.v1`, merging via `mergeConceptReadinessEvaluations` (which strips invalid LLM blockers about character names/granular lore prior to universe creation).
   - Extracts rejected phrases (`extractRejectedIdeaPhrases`), updates `CreativeStateAssessment` via `director.creative-state-assessor.v1` (temp `0.2`), and enforces universe authorization invariants (`isNonAuthorizingAffirmationOrDelegationText` vs. `isExplicitUniverseAuthorizationText`).
4. **`decideCreativeAction`**: Deterministic policy router selecting one `DirectorAction`:
   - `pause`, `retry`, `go_back`, `ask_question`, `develop_concept`, `direct_story`, `present_concept_review`, `prepare_universe_brief`, `request_universe_confirmation`, `start_universe_generation`, `approve_stage_artifact`, `explore_alternatives`, `revise_concept`, `revise_universe_brief`, `revise_active_artifact`, `handle_question`.
5. **`executeDirectorAction`**:
   - **Idea Capture (`handleIdeaCaptureTurn`)**: Runs `director.idea-extractor.v1`, `director.gap-analyzer.v1` (asks at most 1 focused question), and when ready runs `director.concept-generator.v1`.
   - **Artifact Revision (`handleArtifactRevisionTurn`)**: Generates structured `ArtifactPatch[]` via `director.feedback-to-patch.v1` or `director.concept-reviser.v1`, enforces `findPatchDecisionViolations` so AI never overwrites `user_established` / `user_approved` facts or resurrects `user_rejected` elements, and retries validation inside `CreationSessionService.patchArtifact` if needed. For substantive rewrites or format changes during `episode_review`, resumes `EpisodeWorkflowExecutor` with `decision: "regenerate"`.
   - **Brief & Authorization Gate**: Generates `UniverseCreationBrief` (`universe_brief` artifact), validates `validateUniverseCreationAuthorization`, and only upon explicit confirmation dispatches `universe-generation`.
   - **Conversational Approval**: Resumes awaiting `GenerationRun`s for universe/arc/episode reviews or commits stage artifact approvals.
6. **`persistAndRespond`**: Writes decisions (`creationDecisions.upsertMany`), new artifact versions, session state transitions, assistant reply message, and `CreationAnalyticsEvent` rows atomically in one DB transaction.

#### All 17 `CreationStage` Values (`packages/contracts/src/creation.ts`)
- `idea_capture` -> `concept_review` -> `universe_creation_confirmation` -> `universe_building`
- Review sub-stages for generated Universe: `world_foundation_review`, `character_review`, `relationship_review`, `universe_review`
- Story Arc: `arc_building` -> `arc_review`
- Episode: `episode_building` -> `episode_review`
- Director & Terminal states: `story_director`, `paused`, `completed`, `failed`, `archived`

---

## 5. Output Types, Format Registry & Zod Data Contracts

### 5.1 Episode Output Formats (`EPISODE_FORMAT_CATALOG` & `EPISODE_FORMAT_REGISTRY`)

Every episode targets an `OutputFormat` defined in `packages/contracts/src/story-arc.ts` and `packages/ai/src/formats/episode-format-registry.ts`, with output schemas in `packages/contracts/src/episode.ts`:

| Format ID (`OutputFormat`) | Class | Zod Output Schema | Word Count Tolerance | Rendering / Validation Highlights |
| :--- | :--- | :--- | :---: | :--- |
| **`novel_prose`** | Canonical | `novelProseOutputSchema` (`sections[].paragraphs[]` typed `narrative \| dialogue \| internal_thought \| sensory_description`) | **±20%** | Literary chapter sections + paragraphs. Deterministic check forbids `[SFX]`/`[MUSIC]`/timestamps/sluglines. |
| **`short_story`** | Canonical | `shortStoryOutputSchema` (`openingHook`, `centralConflict`, `endingResolution`, `sections[].paragraphs[]`) | **±20%** | Focused standalone narrative arc. Same clean-prose validation as `novel_prose`. |
| **`screenplay`** | Canonical | `screenplayOutputSchema` (`scenes[].{ slugline, timeOfDay, elements[] }` with `action \| dialogue(extension: NONE\|V.O.\|O.S.\|CONT'D, parenthetical) \| transition`) | **±20%** | Requires valid `INT.` / `EXT.` scene headings; rendered in standard screenplay layout. |
| **`audio_drama`** | Canonical | `structuredEpisodeSchema` (`scenes[].beats[]` typed `action \| narration \| dialogue \| sound \| music \| transition`, `soundDesign[]`) | **±10%** | Spoken narration/dialogue + cues (`[SFX]`, `[MUSIC]`), speaker attribution, TTS/duration estimation. |
| **`audiobook_narration`** | Canonical | `audiobookNarrationOutputSchema` (`segments[].passages[]` typed `narration \| spoken_dialogue \| breath_pause`, optional `pacingNote`) | **±10%** | Continuous listener-first prose + explicit breath pauses; clean prose without stage SFX tags. |
| **`stage_play`** | Canonical | `stagePlayOutputSchema` (`castList`, `setAndProps`, `acts[].scenes[].{ settingDescription, propsUsed, elements[] }` with `stage_direction \| dialogue`) | **±20%** | Multi-act theatrical format with cast roster, props, stage directions, and spoken lines. |
| **`interactive_fiction`** | Canonical | `interactiveFictionOutputSchema` (`startNodeId`, `initialState`, `canonAnchors[]`, `nodes[].choices[]` with `targetNodeId, condition?, consequenceSummary, stateEffects, isCanonPath?`, `endingType`) | **±35%** | Graph-structured narrative (`endingType`: `canon_continuation \| alternate_outcome \| failure \| cliffhanger`). Word target measured via longest acyclic DFS path (`measureInteractivePathWords`). Validated for full forward reachability & cycle freedom. |
| **`prose`** | Legacy alias | `structuredEpisodeSchema` | **±10%** | Maintained for backwards compatibility. |
| **`narration_script`** | Legacy alias | `structuredEpisodeSchema` | **±10%** | Maintained for backwards compatibility. |

**Uniform Normalization (`normalizeFormatOutputToStructuredEpisode`)**:
- All format-specific payloads are stored inside `StructuredEpisode.formatPayload` (via `formatSpecificPayloadSchema`) AND deterministically projected onto `StructuredEpisode.scenes[].beats[]` + `RenderedEpisode` (`{ format, outputFormat, text, narrationWordCount, totalWordCount, estimatedDurationMinutes }`), allowing downstream continuity checks, memory extraction, and audio segment readers to operate uniformly across all 9 formats.

### 5.2 Quality Evaluation, Continuity & Story Preservation Outputs

| Schema (`packages/contracts/src/evaluation.ts`) | Used In Workflows | Structure & Passing Rules |
| :--- | :--- | :--- |
| **`QualityEvaluation`** | Episode Generation, Format Conversion | `{ schemaVersion: 1, overallScore (1..10), dimensionScores, findings[], recommendedRevisions[], passed, passReason, wordCountAssessment, formatValidation? }`. Scores **12 dimensions** (`1..10`): `hookStrength`, `narrativeCoherence`, `emotionalImpact`, `dialogueQuality`, `characterConsistency`, `pacing`, `visualizability`, `audioSuitability`, `payoff`, `continuity`, `originality`, `roadmapFulfillment`. Fails if `overallScore < 6.5`, any blocker finding exists, or `formatValidationReport.passed === false`. |
| **`ContinuityReport`** | Episode Generation, Format Conversion | `{ schemaVersion: 1, passed, blockerCount, warningCount, suggestionCount, findings[] }`. Each finding includes `{ id, checkType ("deterministic" \| "llm_assisted"), category, severity ("blocker" \| "warning" \| "suggestion"), message, evidence[], ruleOrSourceId?, acknowledgedAsIntentional, intentionalNote? }`, deduplicating deterministic rules and LLM checks. |
| **`WordCountAssessment`** | Episode Generation, Format Conversion | `{ targetWordCount, minimumWords, maximumWords, actualWords, withinTolerance }`. |
| **`SourceStoryBlueprint`** | Format Conversion | Extracted immutable source snapshot (`{ schemaVersion: 1, sourceVersionId, sourceFormat, episodeTitle, synopsis, objective, hook, storyEvents[], characterParticipation[], revelations[], conflictsAndOutcomes[], episodeEnding, continuityConstraints[], untranslatableOrFormatSpecificElements[] }`). |
| **`StoryPreservationReport`** | Format Conversion | `{ schemaVersion: 1, sourceVersionId, sourceFormat, targetFormat, preservationScore (1..10), passed, blockerCount, warningCount, suggestionCount, summary, findings[] }` (finding severities: `"blocker" \| "warning" \| "suggestion"`, across 11 categories such as `missing_event`, `contradictory_event`, `invented_canon_event`, `changed_character_motivation`, `inconsistent_ending`). Merged deterministically so any blocker caps `adjustedScore <= 6 - blockerCount` and `passed = (blockerCount === 0 && adjustedScore >= 7)`. |

### 5.3 Universe, Story Arc, Memory Proposal & Studio Contracts

- **`UniverseBible`** (`packages/contracts/src/universe.ts`): Flat schema `{ schemaVersion: 1, name, description, premise, genre, subgenres[], tone, emotionalPalette[], targetAudience, contentBoundaries, worldOverview, geographySummary, historyAndTimeline: { summary, eras[] }, societyAndCulture, factions[], powerOrTechSystems: { name?, overview, limitations[], costs[] }, centralConflicts[], centralMysteries[], worldRules[], locations[], characters[], relationships[] }` (assembled from the separate stage outputs in `UniverseCreationGraph`).
- **`StoryArcPlan`** (`packages/contracts/src/story-arc.ts`): `{ schemaVersion: 1, name, synopsis, centralConflict, theme, tone, stakes, mainDramaticQuestion, primaryAntagonists[], secondaryAntagonists[], beginningState, middleState, endState, phases[], characterJourneys[], milestones[], majorRevelations[], unresolvedPlotThreads[], roadmap[] }` (`EpisodeRoadmapItemContract` with `dependencies[]`), paired on `StoryArc` with optional `AutoGenerationConfig` (`{ enabled, approvalPolicy: "review_required", defaultFormat, defaultDurationMinutes (1..60, default 7), maxPendingDrafts (1..5, default 1) }`).
- **`ProposedMemoryChange`** (`packages/contracts/src/memory.ts`): `{ changeType, scope, targetEntityId?, targetEntityName?, summary, proposedData, confidence, sceneRef?, sourceEventSummary, requiresUserApproval: true, status: "pending" }`.
- **Studio Artifacts (`CreationArtifactType`, `packages/contracts/src/creation.ts`)**: `concept`, `universe_brief`, `world_foundation`, `character_collection`, `relationship_overview`, `universe_summary`, `story_arc`, `episode_roadmap`, `episode_draft`; edited deterministically via structured `ArtifactPatch` operations (`replace`, `add_item`, `update_item`, `remove_item`).

---

## 6. PostgreSQL + `pgvector` Data Model Reference

The database (`packages/database/prisma/schema.prisma`, `31` Prisma models) partitions storage cleanly across six domains:

| Domain | Prisma Models | Key Structural & Concurrency Mechanics |
| :--- | :--- | :--- |
| **Auth & Sessions** | `User`, `Session` | `Session.tokenHash` (SHA-256), `expiresAt` |
| **Universe Canon** | `Universe`, `UniverseVersion`, `WorldRule`, `Location`, `Character`, `CharacterRelationship`, `RelationshipEvent` | `Universe.currentVersion` optimistic locking, immutable version snapshots, normalized pair keys + `"UNIVERSE"`/`"ARC"` scopes |
| **Story Arc & Roadmap** | `StoryArc`, `StoryArcVersion`, `NarrativePhase`, `EpisodeRoadmapItem` | `StoryArc.currentVersion`, `autoGenerationConfig`, DAG `dependencies[]` across episodes |
| **Episodes, Formats & Audio** | `Episode`, `EpisodeVersion`, `EpisodeEvent`, `PlaybackProgress` | Supports multi-version format conversions (`sourceVersionId`, `sourceFormat`, `generationStatus`, `storyPreservationReport`), partial unique index `episode_versions_active_conversion_unique_idx` preventing duplicate concurrent `(episodeId, targetFormat)` conversions, user `PlaybackProgress` |
| **4-Layer Story Memory & Proposals** | `CanonicalEvent`, `CharacterKnowledge`, `PlotThread`, `MemoryRecord`, `ProposedMemoryChange` | `MemoryRecord.embedding` as PostgreSQL `vector(1536)` indexed by HNSW (`memory_records_embedding_hnsw_idx`, `vector_cosine_ops`); HITL `ProposedMemoryChange` staging |
| **Workflow Runtime, Audit & Studio** | `GenerationRun`, `AuditLog`, `OutboxEvent`, `CreationSession`, `CreationMessage`, `CreationArtifact`, `CreationAnalyticsEvent`, `CreationDecision`, `UniverseCreationAuthorization` | `GenerationRun.threadId` linked to LangGraph `PostgresSaver`, Outbox retry ledger (`attempts`, `nextAttemptAt`), `CreationSession` state machine + decision governance + explicit `UniverseCreationAuthorization` gate |

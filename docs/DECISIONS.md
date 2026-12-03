# Architectural & Product Decisions

This document records assumptions, clarifying design choices, and trade-offs made where `implementation.md` allows flexibility.

## DEC-001: Repository & Workspace Layout

- **Decision:** Use a `pnpm` monorepo (`pnpm-workspace.yaml`) matching Section 10.3 (`apps/api`, `apps/worker`, `apps/web`, `packages/domain`, `packages/contracts`, `packages/database`, `packages/ai`, `packages/shared`).
- **Rationale:** Strictly enforces dependency direction between domain logic, Zod contracts, Prisma persistence, LangChain/LangGraph adapters, Express API, BullMQ worker, and Next.js frontend.

## DEC-002: Specification File Case on macOS

- **Decision:** Keep the supplied `implementation.md` untouched (do not duplicate into a separate file). On case-insensitive APFS it resolves as both `implementation.md` and `IMPLEMENTATION.md`.
- **Rationale:** Satisfies Section 0.2 rule 4 ("retain the supplied file as-is").

## DEC-003: Authentication & Session Security

- **Decision:** Use Argon2id password hashing and signed HTTP-only session cookies (`SameSite=Lax`, `HttpOnly`, `Secure` in production) backed by a database/session token or stateless signed HMAC/JWT session token with server-side session lookup/revocation capability, plus CSRF protection (Origin/Referer verification + double-submit CSRF token header on state-changing cookie requests). Also support `Authorization: Bearer <token>` on programmatic/test API requests if explicitly issued via login or test header only when cookie is absent — wait: to keep auth clean and uniform, `/api/v1/auth/login` and `/api/v1/auth/register` set HTTP-only auth cookies AND return user info (plus a CSRF token endpoint/cookie), and tests/clients using cookies work naturally while Bearer session tokens can be disabled or bound to explicit API session tokens if needed.
- **Clarification:** Let's store server-side `Session` rows in PostgreSQL (referenced by a high-entropy opaque token stored in an HTTP-only cookie) so logout immediately invalidates sessions cleanly and token expiry/rotation is verifiable. Include CSRF double-submit token (`X-CSRF-Token` matching a readable non-HttpOnly CSRF cookie) for browser state-changing requests.

## DEC-004: Symmetric vs. Directed Character Relationships

- **Decision:** Model `CharacterRelationship` with `sourceCharacterId`, `targetCharacterId`, `scopeType` (`UNIVERSE` | `ARC`), `scopeId`, and `isSymmetric` boolean. For symmetric relationships, enforce canonical ordering (`sourceCharacterId < targetCharacterId`) in domain validation and database uniqueness (`(universeId, sourceCharacterId, targetCharacterId, scopeType, scopeKey)` where `scopeKey` handles nullable `scopeId` cleanly in PostgreSQL) so duplicate reverse edges cannot exist.
- **Rationale:** Directly satisfies Section 11.1 requirement to prevent duplicate reverse edges for symmetric relationships while still supporting directed relationships (e.g., mentor -> apprentice, unrequited suspicion).

## DEC-005: pgvector Embedding Dimensions

- **Decision:** Standardize the `MemoryRecord.embedding` column on `vector(1536)` with an HNSW cosine distance index (`vector_cosine_ops`). Embedding providers returning a different dimension are explicitly rejected unless configured or normalized/padded deterministically to 1536, and `embeddingModel` + `sourceVersion` are stored on every record for stale-index detection and reindexing.
- **Rationale:** PostgreSQL `pgvector` HNSW indexes require a fixed vector dimension on the column. 1536 is standard for modern OpenAI (`text-embedding-3-small`) and compatible embedding models.

## DEC-006: LangGraph Checkpointing

- **Decision:** Use `@langchain/langgraph-checkpoint-postgres` (`PostgresSaver`) sharing the PostgreSQL instance so workflow graph state checkpoints persist across worker restarts and human-in-the-loop pause/resume cycles (`threadId` mapped 1:1 to `GenerationRun.threadId`).
- **Rationale:** Satisfies Section 7.5 and Section 11.1 (`WorkflowCheckpoint`).

## DEC-007: Outbox Polling vs. Immediate Enqueue

- **Decision:** On canonical approval (within the database transaction), write `OutboxEvent` rows atomically alongside canonical state mutations. A BullMQ repeatable/triggered `outbox-processing` worker polls pending outbox rows (using `SKIP LOCKED` or atomic claim updates) and dispatches downstream jobs (`memory-indexing`, `auto-episode-check`). The API/approval service may also wake the outbox processor immediately after commit for low latency while preserving full reliability if the wake-up fails.
- **Rationale:** Guarantees transactional consistency and automatic recovery if Redis or the embedding provider is temporarily unavailable.

## DEC-008: TTS Audio Playback Strategy

- **Decision:** Define a `TTSProvider` adapter interface in `packages/ai` (`generateSegmentAudio`, `listVoices`, `isConfigured`). By default, when no external TTS provider (`TTS_PROVIDER`) is configured, the API reports TTS as unconfigured (never returning fabricated audio URLs), and the Episode Reader UI provides a clean browser-native Web Speech API (`window.speechSynthesis`) narration player with scene/beat highlighting, playback speed, and persisted `PlaybackProgress`, plus an optional server-generated audio playback path when a TTS provider is configured.
- **Rationale:** Satisfies Sections 1.3 (Journey E), 16.2 ("Do not fake an audio URL"), and Prompt 18.

## DEC-009: Auto-Generation Policy Defaults

- **Decision:** Automatic next-episode generation on a Story Arc defaults to `enabled: false` and `approvalPolicy: "review_required"`. When enabled, publishing an episode emits an `EPISODE_PUBLISHED_AUTO_CHECK` outbox event processed by `AutoEpisodeScheduler`, which enforces dependency satisfaction and `maxPendingDrafts` before creating a draft episode + generation run using deterministic idempotency key `auto:${arcId}:${roadmapItemId}`. Canonical changes are never auto-applied.
- **Rationale:** Satisfies Prompt 19 and Section 0.3 rules on human approval of canon.

## DEC-010: AWS Bedrock Converse API for LLM Generation

- **Decision:** Add `LLM_PROVIDER=bedrock` backed by `BedrockChatModelProvider` using `@aws-sdk/client-bedrock-runtime` (`BedrockRuntimeClient` and `ConverseCommand`), defaulting to `modelId=openai.gpt-oss-120b-1:0`, explicit `inferenceConfig.maxTokens` (`LLM_MAX_TOKENS`), and AWS default credential provider chain (or explicit `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN`). Existing `openai`, `anthropic`, and `google` providers remain supported.
- **Rationale:** Uses Bedrock's unified Converse API across foundation models while setting explicit `maxTokens` on every request to avoid over-reserving quota and triggering avoidable throttling.

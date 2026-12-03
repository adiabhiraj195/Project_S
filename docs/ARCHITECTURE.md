# Architecture

Project S is implemented as a modular monolith with separate **API**, **Worker**, and **Web** processes backed by **PostgreSQL** (`pgvector` + LangGraph checkpoints) and **Redis** (BullMQ).

## Workspace Structure

```text
.
├── apps/
│   ├── api/        # Express HTTP API (auth, REST endpoints, SSE/polling status, middleware)
│   ├── worker/     # BullMQ workers, outbox processor, LangGraph workflow orchestration
│   └── web/        # Next.js App Router + React + TypeScript + Tailwind UI
├── packages/
│   ├── contracts/  # Zod schemas, API envelopes, AI structured output contracts, job payloads
│   ├── domain/     # Pure domain entities, value objects, services, errors, repository interfaces
│   ├── database/   # Prisma schema, raw SQL pgvector migrations, repository adapters, seeds
│   ├── ai/         # ChatModelProvider, EmbeddingProvider, TTSProvider, prompts, token budget
│   └── shared/     # Structured logger, env validation, correlation IDs, idempotency helpers
└── docs/           # Architecture, API, Database, AI Workflows, Decisions, Status
```

## Dependency Direction

```text
apps/web ──────────► packages/contracts
  │
  ▼ (HTTP /api/v1)
apps/api ──────────► packages/domain ◄────── packages/database
  │                    ▲     ▲                    ▲
  │                    │     │                    │
  └──────► packages/contracts ◄───────────────────┘
                       ▲     ▲
                       │     │
apps/worker ───────► packages/ai
  │
  └────────────────► packages/domain, packages/database, packages/shared
```

### Strict Rules

1. `packages/domain` **never** imports Express, Prisma, BullMQ, Redis, LangChain, or LangGraph.
2. `packages/contracts` depends **only** on `zod`.
3. `packages/database` implements `packages/domain` repository interfaces using Prisma and raw SQL (`pgvector`).
4. `packages/ai` implements `ChatModelProvider`, `EmbeddingProvider`, and `TTSProvider` behind domain/application interfaces; provider SDKs (`@aws-sdk/client-bedrock-runtime`, `@langchain/openai`, `@langchain/anthropic`, `@langchain/google-genai`) never leak into `packages/domain` or HTTP routes.
5. `apps/api` routes validate input via Zod (`packages/contracts`), delegate to domain/application services, and enqueue background generation via durable `GenerationRun` records + BullMQ.
6. `apps/worker` loads authoritative inputs from PostgreSQL by `runId`, executes LangGraph workflows with `PostgresSaver` checkpointing, and saves drafts/proposals without ever mutating canonical state directly.
7. Canonical state changes occur exclusively inside transactional approval services in `packages/domain` / `packages/database`.

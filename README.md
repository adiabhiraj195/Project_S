# Project S — Story Engine

AI-powered fictional-universe and episodic-story generation platform with explicit memory, continuity validation, immutable versioning, human-in-the-loop canon approval, and audio-ready script delivery.

## Stack

- **API:** TypeScript, Node.js, Express (`/api/v1`)
- **Worker:** BullMQ queues, LangGraph (`PostgresSaver` checkpoints), AWS Bedrock Converse + LangChain providers
- **Database:** PostgreSQL (`pgvector` HNSW index) + Prisma
- **Queue Backend:** Redis
- **Frontend:** Next.js 15 App Router, React 19, TypeScript, Tailwind CSS
- **Testing:** Vitest (`unit` + `integration`), Supertest, Playwright E2E

## Local Setup

1. Copy environment variables and configure provider keys as needed:

   ```sh
   cp .env.example .env
   ```

   **External Credentials Needed for Live Generation:**
   - **LLM Generation (required for live worker runs):** Configure `LLM_PROVIDER` (`bedrock` | `openai` | `anthropic` | `google`), `LLM_MODEL` (default `openai.gpt-oss-120b-1:0`), `LLM_MAX_TOKENS`, and either AWS credentials (`AWS_REGION` plus AWS default credential chain / `AWS_ACCESS_KEY_ID` + `AWS_SECRET_ACCESS_KEY`) or the matching `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GOOGLE_API_KEY` in `.env`.
   - **Embeddings (optional for semantic vector retrieval):** Configure `EMBEDDING_PROVIDER` (`openai` | `google`) and `EMBEDDING_API_KEY` / `OPENAI_API_KEY` / `GOOGLE_API_KEY`; without an embedding key, retrieval falls back cleanly to relational canon lookup.
   - **Server-Side TTS Audio (optional):** Leave `TTS_PROVIDER=none` to use the built-in browser Web Speech narration player without fake URLs, or set `TTS_PROVIDER=openai` and `TTS_API_KEY` (or `OPENAI_API_KEY`).

2. Install dependencies:

   ```sh
   pnpm install
   ```

3. Start PostgreSQL (`pgvector`) and Redis:

   ```sh
   pnpm infra:up
   ```

4. Generate Prisma client, apply migrations, and seed sample data (`demo@storyengine.local` / `DemoPassword123!`):

   ```sh
   pnpm db:generate
   pnpm db:migrate:deploy
   pnpm db:seed
   ```

5. Run API, worker, and web apps in development:
   ```sh
   pnpm dev
   ```
   Or individually:
   ```sh
   pnpm dev:api
   pnpm dev:worker
   pnpm dev:web
   ```

## Verification Commands

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test:unit
pnpm test:integration
pnpm test:e2e
pnpm build
```

## Documentation Index

- [Implementation Status](./docs/IMPLEMENTATION_STATUS.md) — Phase-by-phase build and verification log (Prompts 0–21)
- [Architecture](./docs/ARCHITECTURE.md) — Workspace dependency graph & clean architecture boundaries
- [API Reference](./docs/API.md) — Auth, CSRF, Universe, Arc, Episode, Proposal, and Generation Run routes
- [AI Workflows](./docs/AI_WORKFLOWS.md) — Universe, Story Arc, and 18-node Episode LangGraph workflows
- [Database Design](./docs/DATABASE.md) — Prisma schema, `pgvector` HNSW index, and transactional invariants
- [Decisions](./docs/DECISIONS.md) — Architectural decision records (`DEC-001` through `DEC-009`)

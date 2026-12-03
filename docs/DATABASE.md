# Database Design & Migrations

PostgreSQL (`pgvector/pgvector:pg17`) is the canonical source of truth for all Project S entities, versions, memory records, outbox events, and LangGraph workflow checkpoints.

## pgvector & Prisma Strategy

- `packages/database/prisma/schema.prisma` uses `previewFeatures = ["postgresqlExtensions"]` with `extensions = [pgvector(map: "vector")]`.
- `MemoryRecord.embedding` is typed as `Unsupported("vector(1536)")?`.
- Prisma manages all relational tables and enums; raw SQL is used inside migrations for the `pgvector` HNSW cosine similarity index (`CREATE INDEX IF NOT EXISTS memory_records_embedding_hnsw_idx ON "memory_records" USING hnsw ("embedding" vector_cosine_ops)`) and inside the memory retrieval adapter for cosine distance (`<=>`) vector queries.
- Vector records never act as the sole source of truth: every `MemoryRecord` stores `sourceType`, `sourceId`, and `sourceVersion` referencing canonical PostgreSQL entities.

## Key Integrity Invariants

1. **Relationship Uniqueness:** `CharacterRelationship` uses `scopeKey` (`scopeId` UUID or `"UNIVERSE"`) in a unique constraint `(universeId, sourceCharacterId, targetCharacterId, scopeType, scopeKey)`. Symmetric relationships enforce `sourceCharacterId < targetCharacterId` in domain validation before insert/update.
2. **Idempotent Proposal Application:** `CanonicalEvent.sourceProposalId` is unique, guaranteeing an approved `ProposedMemoryChange` can never be applied more than once.
3. **Immutable Snapshots:** `UniverseVersion`, `StoryArcVersion`, and published `EpisodeVersion` rows are append-only versioned snapshots.
4. **LangGraph Checkpoints:** `@langchain/langgraph-checkpoint-postgres` (`PostgresSaver.setup()`) manages checkpoint tables (`checkpoints`, `checkpoint_blobs`, `checkpoint_writes`, `checkpoint_migrations`) in the same PostgreSQL database.

## Common Commands

```sh
pnpm db:generate        # Generate Prisma Client
pnpm db:migrate         # Create/apply migration in development
pnpm db:migrate:deploy  # Apply migrations from clean DB
pnpm db:seed            # Seed sample user, universe, arc, roadmap, and published episode
pnpm db:studio          # Open Prisma Studio with root .env loaded
```

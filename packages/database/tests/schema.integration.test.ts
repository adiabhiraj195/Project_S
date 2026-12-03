import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrismaClient, Prisma } from "../src/client.js";
import { runSeed } from "../prisma/seed.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";

describe("Database schema, pgvector, and seed integration", () => {
  const prisma = createPrismaClient(DATABASE_URL);

  beforeAll(async () => {
    await runSeed(DATABASE_URL);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("verifies pgvector extension and HNSW index exist", async () => {
    const ext = await prisma.$queryRaw<Array<{ extname: string }>>(
      Prisma.sql`SELECT extname FROM pg_extension WHERE extname = 'vector'`,
    );
    expect(ext).toHaveLength(1);

    const idx = await prisma.$queryRaw<Array<{ indexname: string }>>(
      Prisma.sql`SELECT indexname FROM pg_indexes WHERE tablename = 'memory_records' AND indexname = 'memory_records_embedding_hnsw_idx'`,
    );
    expect(idx).toHaveLength(1);
  });

  it("verifies idempotent seed data populated sample user, universe, characters, arc, roadmap, and published episode", async () => {
    await runSeed(DATABASE_URL);

    const user = await prisma.user.findUnique({
      where: { email: "demo@storyengine.local" },
    });
    expect(user).not.toBeNull();
    if (!user) throw new Error("Expected seeded user");

    const universe = await prisma.universe.findFirst({
      where: { ownerId: user.id, isSample: true },
      include: {
        characters: true,
        relationships: true,
        worldRules: true,
        locations: true,
        storyArcs: {
          include: {
            roadmapItems: { orderBy: { sequence: "asc" } },
          },
        },
        episodes: {
          include: { publishedVersion: true },
        },
      },
    });

    expect(universe).not.toBeNull();
    if (!universe) throw new Error("Expected seeded universe");
    expect(universe.characters.length).toBeGreaterThanOrEqual(3);
    expect(universe.relationships.length).toBeGreaterThanOrEqual(2);
    expect(universe.storyArcs.length).toBe(1);
    expect(universe.storyArcs[0]?.roadmapItems.length).toBeGreaterThanOrEqual(3);
    expect(universe.episodes[0]?.publishedVersion?.isPublished).toBe(true);
  });

  it("supports vector insertion and cosine distance similarity query on memory_records", async () => {
    const recordId = "52000000-0000-4000-8000-000000000001";
    const unitVector = Array.from({ length: 1536 }, (_, idx) => (idx === 0 ? 1 : 0));
    const vectorLiteral = `[${unitVector.join(",")}]`;

    await prisma.$executeRaw(
      Prisma.sql`UPDATE memory_records SET embedding = ${vectorLiteral}::vector, "embeddingModel" = 'test-vector', "indexedAt" = NOW() WHERE id = ${recordId}::uuid`,
    );

    const results = await prisma.$queryRaw<Array<{ id: string; distance: number }>>(
      Prisma.sql`SELECT id::text, (embedding <=> ${vectorLiteral}::vector) AS distance FROM memory_records WHERE embedding IS NOT NULL ORDER BY embedding <=> ${vectorLiteral}::vector LIMIT 1`,
    );

    expect(results).toHaveLength(1);
    expect(results[0]?.id).toBe(recordId);
    expect(results[0]?.distance).toBeCloseTo(0, 5);
  });
});

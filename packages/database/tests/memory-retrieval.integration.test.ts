import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  StoryArcService,
  StoryMemoryService,
  UniverseService,
  type MemoryEmbeddingProvider,
} from "@story-engine/domain";
import { hashPassword } from "@story-engine/shared";
import { createPrismaClient, createRepositoryRegistry, PrismaUnitOfWork } from "../src/index.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";

class FakePgVectorEmbeddingProvider implements MemoryEmbeddingProvider {
  public readonly providerName = "test-db-embed";
  public readonly modelName = "test-1536";
  public readonly dimensions = 1536;
  public shouldFail = false;

  embedDocuments(texts: string[]): Promise<number[][]> {
    if (this.shouldFail) {
      return Promise.reject(new Error("Embedding endpoint unreachable"));
    }
    return Promise.resolve(texts.map((text) => this.embed(text)));
  }

  embedQuery(text: string): Promise<number[]> {
    if (this.shouldFail) {
      return Promise.reject(new Error("Embedding endpoint unreachable"));
    }
    return Promise.resolve(this.embed(text));
  }

  private embed(text: string): number[] {
    const vec = Array.from({ length: this.dimensions }, () => 0);
    const words = text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    for (const word of words) {
      let hash = 0;
      for (let i = 0; i < word.length; i += 1) {
        hash = (hash * 31 + word.charCodeAt(i)) % this.dimensions;
      }
      vec[hash] = (vec[hash] ?? 0) + 1;
    }
    const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0)) || 1;
    return vec.map((v) => v / norm);
  }
}

describe("Story Memory indexing, hybrid pgvector retrieval, stale detection, and budget selection", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const universeService = new UniverseService(repos, uow);
  const storyArcService = new StoryArcService(repos, uow);
  const embedder = new FakePgVectorEmbeddingProvider();
  const memoryService = new StoryMemoryService(repos, embedder);

  let userIdA = "";
  let userIdB = "";

  beforeAll(async () => {
    await prisma.$connect();
    const userA = await repos.users.create({
      email: `mem-a-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: "Memory Tester A",
    });
    const userB = await repos.users.create({
      email: `mem-b-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: "Memory Tester B",
    });
    userIdA = userA.id;
    userIdB = userB.id;
  });

  afterAll(async () => {
    for (const uid of [userIdA, userIdB]) {
      if (uid) {
        await prisma.user.deleteMany({ where: { id: uid } });
      }
    }
    await prisma.$disconnect();
  });

  it("indexes universe/arc layers, enforces cross-universe & arc isolation, detects stale updates, respects token budgets, and deletes archived sources", async () => {
    const uniA = await universeService.createDraftUniverse(userIdA, {
      name: "Vesper Bell Sanctuary",
      description: "Glacial monastery housing silver resonance bells.",
      premise: "Chimes stave off frost spirits along the ridge.",
      genre: "Nordic Audio Fantasy",
      subgenres: [],
      tone: "Solemn",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    });
    await universeService.createWorldRule(userIdA, uniA.id, {
      title: "Silver Chime Law",
      description: "Silver bells shatter if rung twice during blood eclipse.",
      category: "Acoustics",
      constraintType: "limited",
      severity: "hard",
      examples: ["Eclipse crack of year 90"],
    });
    const charA = await universeService.createCharacter(userIdA, uniA.id, {
      name: "Sister Solvi",
      aliases: [],
      role: "Bell Keeper",
      profile: {
        personalityTraits: ["Devout"],
        motivations: ["Guard the silver resonance tower"],
        goals: [],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: [],
        secrets: ["Holds the cracked clapper"],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Measured crystalline alto" },
      currentState: {
        locationId: null,
        physicalCondition: "healthy",
        emotionalState: "vigilant",
        possessions: [],
        injuries: [],
        activeGoals: [],
      },
      status: "active",
    });
    const approvedUniA = await universeService.approveUniverse(
      userIdA,
      uniA.id,
      uniA.currentVersion,
    );

    // Second completely separate user & universe with distracting secret keyword
    const uniB = await universeService.createDraftUniverse(userIdB, {
      name: "Obsidian Metro",
      description: "Subway ghosts beneath silver bells of a ruined station.",
      premise: "Completely unrelated universe",
      genre: "Urban Horror",
      subgenres: [],
      tone: "Dark",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    });
    const approvedUniB = await universeService.approveUniverse(
      userIdB,
      uniB.id,
      uniB.currentVersion,
    );

    // Index both universes
    const resA = await memoryService.indexSource({
      universeId: approvedUniA.id,
      sourceType: "universe",
      sourceId: approvedUniA.id,
      sourceVersion: approvedUniA.currentVersion,
    });
    expect(resA.status).toBe("indexed");
    expect(resA.chunkCount).toBeGreaterThanOrEqual(3);

    await memoryService.indexSource({
      universeId: approvedUniB.id,
      sourceType: "universe",
      sourceId: approvedUniB.id,
      sourceVersion: approvedUniB.currentVersion,
    });

    // Two arcs in Universe A to test arc-level isolation
    const arc1 = await storyArcService.createStoryArc(userIdA, approvedUniA.id, {
      name: "Frost Eclipse Arc",
      synopsis: "Protecting the silver tower during red eclipse.",
    });
    const approvedArc1 = await storyArcService.approveStoryArc(
      userIdA,
      arc1.id,
      arc1.currentVersion,
    );

    const arc2 = await storyArcService.createStoryArc(userIdA, approvedUniA.id, {
      name: "Sunken Harbour Arc",
      synopsis: "Secret subterranean tide caves below eastern glacier.",
    });
    const approvedArc2 = await storyArcService.approveStoryArc(
      userIdA,
      arc2.id,
      arc2.currentVersion,
    );

    await memoryService.indexSource({
      universeId: approvedUniA.id,
      sourceType: "story_arc",
      sourceId: approvedArc1.id,
      sourceVersion: approvedArc1.currentVersion,
    });
    await memoryService.indexSource({
      universeId: approvedUniA.id,
      sourceType: "story_arc",
      sourceId: approvedArc2.id,
      sourceVersion: approvedArc2.currentVersion,
    });

    // Retrieve for Universe A scoped to Arc 1
    const retrieved = await memoryService.retrieveRelevantContext({
      universeId: approvedUniA.id,
      storyArcId: approvedArc1.id,
      characterIds: [charA.id],
      query: "silver resonance bells eclipse cracked clapper tide caves",
      maxTokens: 1200,
    });

    expect(retrieved.records.length).toBeGreaterThan(0);
    expect(retrieved.totalTokenEstimate).toBeLessThanOrEqual(1200);
    expect(retrieved.records.every((r) => r.sourceId !== approvedUniB.id)).toBe(true);
    expect(retrieved.records.every((r) => r.sourceId !== approvedArc2.id)).toBe(true);
    expect(retrieved.records.every((r) => Boolean(r.selectionReason) && r.sourceVersion >= 1)).toBe(
      true,
    );

    // Enforce tiny token budget strictly
    const tightBudget = await memoryService.retrieveRelevantContext({
      universeId: approvedUniA.id,
      query: "silver resonance bells",
      maxTokens: 50,
    });
    expect(tightBudget.totalTokenEstimate).toBeLessThanOrEqual(50);

    // Stale detection after updating Universe A
    const updatedUniA = await universeService.updateUniverse(userIdA, approvedUniA.id, {
      worldOverview: "Updated highland bell citadel overview.",
      expectedVersion: approvedUniA.currentVersion,
    });
    const staleList = await memoryService.detectStaleSources(approvedUniA.id);
    expect(
      staleList.some(
        (s) =>
          s.sourceType === "universe" &&
          s.sourceId === updatedUniA.id &&
          s.reason === "stale_version" &&
          s.currentVersion === updatedUniA.currentVersion,
      ),
    ).toBe(true);

    // Reindex updates version cleanly and clears stale warning
    await memoryService.reindexUniverse(approvedUniA.id, { onlyStale: true });
    expect(await memoryService.detectStaleSources(approvedUniA.id)).toHaveLength(0);

    // Archive Universe B -> reindex deletes stored memory chunks cleanly
    await universeService.archiveUniverse(userIdB, approvedUniB.id);
    const archivedResult = await memoryService.indexSource({
      universeId: approvedUniB.id,
      sourceType: "universe",
      sourceId: approvedUniB.id,
      sourceVersion: 99,
    });
    expect(archivedResult.status).toBe("deleted");
    expect(
      await repos.canonAndMemory.listMemoryBySource({
        universeId: approvedUniB.id,
        sourceType: "universe",
        sourceId: approvedUniB.id,
      }),
    ).toHaveLength(0);
  });
});

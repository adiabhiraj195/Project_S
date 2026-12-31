import { randomUUID } from "node:crypto";
import { MemorySaver } from "@langchain/langgraph";
import type { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { describe, expect, it } from "vitest";
import { DeterministicTestChatProvider, getPromptTemplate } from "@story-engine/ai";
import {
  arcCreationInputSchema,
  autoGenerationConfigSchema,
  creativeBriefSchema,
  storyConceptArtifactSchema,
  universeCreationInputSchema,
} from "@story-engine/contracts";
import {
  compileUniverseCreationInput,
  evaluateConceptReadiness,
  generateUniverseCreationBrief,
  type CreationAnalyticsEventEntity,
  type CreationArtifactEntity,
  type CreationDecisionEntity,
  type CreationMessageEntity,
  type CreationSessionEntity,
  type EpisodeEntity,
  type GenerationRunEntity,
  type RepositoryRegistry,
  type StoryArcEntity,
  type UnitOfWork,
  type UniverseEntity,
} from "@story-engine/domain";
import { createLogger } from "@story-engine/shared";
import {
  CreationWorkflowObserver,
  CreativeDirectorOrchestrator,
} from "../src/workflows/creative-director.js";

function createNeutralityTestHarness() {
  const sessions = new Map<string, CreationSessionEntity>();
  const messages: CreationMessageEntity[] = [];
  const artifacts: CreationArtifactEntity[] = [];
  const decisions = new Map<string, CreationDecisionEntity>();
  const analytics: CreationAnalyticsEventEntity[] = [];
  const arcs = new Map<string, StoryArcEntity>();
  const episodes: EpisodeEntity[] = [];
  const generationRuns = new Map<string, GenerationRunEntity>();
  const universes = new Map<string, UniverseEntity>();

  const repos = {
    creationSessions: {
      create: (input: Parameters<RepositoryRegistry["creationSessions"]["create"]>[0]) => {
        const now = new Date();
        const entity: CreationSessionEntity = {
          id: randomUUID(),
          userId: input.userId,
          universeId: input.universeId ?? null,
          storyArcId: input.storyArcId ?? null,
          episodeId: input.episodeId ?? null,
          mode: input.mode ?? "onboarding",
          status: input.status ?? "active",
          stage: input.stage ?? "idea_capture",
          title: input.title,
          briefSummary: input.briefSummary,
          creativeState: input.creativeState,
          activeArtifactId: input.activeArtifactId ?? null,
          activeGenerationRunId: input.activeGenerationRunId ?? null,
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        sessions.set(entity.id, entity);
        return Promise.resolve(entity);
      },
      findById: (sessionId: string) => Promise.resolve(sessions.get(sessionId) ?? null),
      listByUser: () => Promise.resolve([]),
      listByGenerationRunId: (runId: string) =>
        Promise.resolve(
          Array.from(sessions.values()).filter((s) => s.activeGenerationRunId === runId),
        ),
      update: (sessionId: string, data: Partial<CreationSessionEntity>) => {
        const current = sessions.get(sessionId);
        if (!current) throw new Error(`Session ${sessionId} not found`);
        const updated: CreationSessionEntity = {
          ...current,
          ...data,
          version: current.version + 1,
          updatedAt: new Date(),
        };
        sessions.set(sessionId, updated);
        return Promise.resolve(updated);
      },
    },
    creationMessages: {
      create: (input: Parameters<RepositoryRegistry["creationMessages"]["create"]>[0]) => {
        const entity: CreationMessageEntity = {
          id: randomUUID(),
          sessionId: input.sessionId,
          role: input.role,
          messageType: input.messageType,
          content: input.content,
          structuredPayload: input.structuredPayload ?? null,
          clientMessageId: input.clientMessageId ?? null,
          createdAt: new Date(),
        };
        messages.push(entity);
        return Promise.resolve({ message: entity, created: true });
      },
      findById: (messageId: string) =>
        Promise.resolve(messages.find((m) => m.id === messageId) ?? null),
      findByClientMessageId: (sessionId: string, clientMessageId: string) =>
        Promise.resolve(
          messages.find(
            (m) => m.sessionId === sessionId && m.clientMessageId === clientMessageId,
          ) ?? null,
        ),
      listBySession: (sessionId: string, options?: { limit?: number; order?: "asc" | "desc" }) => {
        const list = messages.filter((m) => m.sessionId === sessionId);
        const ordered = options?.order === "desc" ? [...list].reverse() : list;
        return Promise.resolve(options?.limit ? ordered.slice(0, options.limit) : ordered);
      },
    },
    creationArtifacts: {
      createRevision: (
        input: Parameters<RepositoryRegistry["creationArtifacts"]["createRevision"]>[0],
      ) => {
        const existingRevs = artifacts.filter(
          (a) => a.sessionId === input.sessionId && a.artifactType === input.artifactType,
        );
        const nextRev = existingRevs.reduce((max, item) => Math.max(max, item.revision), 0) + 1;
        const now = new Date();
        const entity: CreationArtifactEntity = {
          id: randomUUID(),
          sessionId: input.sessionId,
          artifactType: input.artifactType,
          status: input.status,
          revision: nextRev,
          source: input.source,
          title: input.title,
          content: input.content,
          changeSummary: input.changeSummary ?? null,
          linkedEntityType: input.linkedEntityType ?? null,
          linkedEntityId: input.linkedEntityId ?? null,
          createdAt: now,
          updatedAt: now,
        };
        artifacts.push(entity);
        return Promise.resolve(entity);
      },
      findById: (artifactId: string) =>
        Promise.resolve(artifacts.find((a) => a.id === artifactId) ?? null),
      findLatestByType: (sessionId: string, artifactType: string) => {
        const matches = artifacts
          .filter((a) => a.sessionId === sessionId && a.artifactType === artifactType)
          .sort((a, b) => b.revision - a.revision);
        return Promise.resolve(matches[0] ?? null);
      },
      listBySession: (sessionId: string) =>
        Promise.resolve(artifacts.filter((a) => a.sessionId === sessionId)),
      listLatestBySession: (sessionId: string) => {
        const byType = new Map<string, CreationArtifactEntity>();
        for (const item of artifacts) {
          if (item.sessionId !== sessionId) continue;
          const prev = byType.get(item.artifactType);
          if (!prev || item.revision > prev.revision) {
            byType.set(item.artifactType, item);
          }
        }
        return Promise.resolve(Array.from(byType.values()));
      },
      updateStatus: (
        artifactId: string,
        status: CreationArtifactEntity["status"],
        changeSummary?: string | null,
      ) => {
        const found = artifacts.find((a) => a.id === artifactId);
        if (!found) throw new Error(`Artifact ${artifactId} not found`);
        found.status = status;
        if (changeSummary !== undefined) found.changeSummary = changeSummary;
        found.updatedAt = new Date();
        return Promise.resolve(found);
      },
      markPreviousSuperseded: (
        sessionId: string,
        artifactType: string,
        exceptArtifactId: string,
      ) => {
        for (const item of artifacts) {
          if (
            item.sessionId === sessionId &&
            item.artifactType === artifactType &&
            item.id !== exceptArtifactId
          ) {
            item.status = "superseded";
          }
        }
        return Promise.resolve();
      },
    },
    creationDecisions: {
      listBySession: (sessionId: string) =>
        Promise.resolve(Array.from(decisions.values()).filter((d) => d.sessionId === sessionId)),
      upsertMany: (
        sessionId: string,
        updates: Parameters<NonNullable<RepositoryRegistry["creationDecisions"]>["upsertMany"]>[1],
      ) => {
        const saved: CreationDecisionEntity[] = [];
        for (const u of updates) {
          const decisionKey =
            u.decisionKey ??
            (u.topic
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "_")
              .replace(/^_+|_+$/g, "") ||
              "decision");
          const mapKey = `${sessionId}:${decisionKey}`;
          const existing = decisions.get(mapKey);
          if (
            existing?.status === "user_rejected" &&
            !u.allowOverrideRejected &&
            u.status !== "user_rejected"
          ) {
            saved.push(existing);
            continue;
          }
          if (
            (existing?.status === "user_approved" || existing?.status === "user_established") &&
            u.origin === "ai" &&
            u.status === "ai_proposed"
          ) {
            saved.push(existing);
            continue;
          }
          const entity: CreationDecisionEntity = {
            id: existing?.id ?? randomUUID(),
            sessionId,
            decisionKey,
            topic: u.topic,
            value: u.value,
            status: u.status,
            origin: u.origin,
            rationale: u.rationale ?? existing?.rationale ?? null,
            relatedSections: u.relatedSections,
            revision: existing ? existing.revision + 1 : 1,
            artifactType: u.artifactType ?? existing?.artifactType ?? null,
            artifactRevision: u.artifactRevision ?? existing?.artifactRevision ?? null,
            createdAt: existing?.createdAt ?? new Date(),
            updatedAt: new Date(),
          };
          decisions.set(mapKey, entity);
          saved.push(entity);
        }
        return Promise.resolve(saved);
      },
    },
    creationAnalytics: {
      record: (input: Parameters<RepositoryRegistry["creationAnalytics"]["record"]>[0]) => {
        const entity: CreationAnalyticsEventEntity = {
          id: randomUUID(),
          sessionId: input.sessionId,
          userId: input.userId,
          eventName: input.eventName,
          stage: input.stage,
          artifactType: input.artifactType ?? null,
          metadata: input.metadata ?? null,
          createdAt: new Date(),
        };
        analytics.push(entity);
        return Promise.resolve(entity);
      },
      listBySession: (sessionId: string) =>
        Promise.resolve(analytics.filter((e) => e.sessionId === sessionId)),
    },
    storyArcs: {
      findById: (id: string) => Promise.resolve(arcs.get(id) ?? null),
      listRoadmapItems: () => Promise.resolve([]),
      updateRoadmapItem: () => Promise.resolve(null),
      updateWithVersion: (id: string, _expected: number, data: Partial<StoryArcEntity>) => {
        const curr = arcs.get(id);
        if (!curr) return Promise.resolve(null);
        const updated = { ...curr, ...data, currentVersion: curr.currentVersion + 1 };
        arcs.set(id, updated);
        return Promise.resolve(updated);
      },
    },
    episodes: {
      create: (input: Parameters<RepositoryRegistry["episodes"]["create"]>[0]) => {
        const now = new Date();
        const ep: EpisodeEntity = {
          id: randomUUID(),
          universeId: input.universeId,
          storyArcId: input.storyArcId ?? null,
          roadmapItemId: input.roadmapItemId ?? null,
          type: input.type,
          title: input.title,
          synopsis: input.synopsis,
          durationMinutes: input.durationMinutes,
          narrationWordsPerMinute: input.narrationWordsPerMinute,
          format: input.format,
          status: input.status,
          currentDraftVersion: input.currentDraftVersion,
          publishedVersionId: input.publishedVersionId ?? null,
          createdAt: now,
          updatedAt: now,
        };
        episodes.push(ep);
        return Promise.resolve(ep);
      },
    },
    generationRuns: {
      create: (input: Parameters<RepositoryRegistry["generationRuns"]["create"]>[0]) => {
        const now = new Date();
        const run: GenerationRunEntity = {
          id: randomUUID(),
          userId: input.userId,
          universeId: input.universeId,
          storyArcId: input.storyArcId ?? null,
          episodeId: input.episodeId ?? null,
          workflowType: input.workflowType,
          status: input.status,
          idempotencyKey: input.idempotencyKey,
          currentNode: input.currentNode ?? null,
          input: input.input,
          result: input.result ?? null,
          error: input.error ?? null,
          threadId: input.threadId,
          checkpointRef: input.checkpointRef ?? null,
          promptVersion: input.promptVersion,
          modelMetadata: input.modelMetadata,
          usage: input.usage ?? null,
          startedAt: input.startedAt ?? null,
          completedAt: input.completedAt ?? null,
          createdAt: now,
          updatedAt: now,
        };
        generationRuns.set(run.id, run);
        return Promise.resolve(run);
      },
      findById: (id: string) => Promise.resolve(generationRuns.get(id) ?? null),
      findByIdempotencyKey: (key: string) =>
        Promise.resolve(
          Array.from(generationRuns.values()).find((r) => r.idempotencyKey === key) ?? null,
        ),
    },
    universes: {
      findById: (id: string) => Promise.resolve(universes.get(id) ?? null),
    },
  } as unknown as RepositoryRegistry;

  const uow: UnitOfWork = {
    runInTransaction: (fn) => fn(repos),
  };

  return {
    repos,
    uow,
    sessions,
    messages,
    artifacts,
    decisions,
    arcs,
    episodes,
    generationRuns,
    universes,
  };
}

function makeOrchestrator(harness: ReturnType<typeof createNeutralityTestHarness>) {
  const chat = new DeterministicTestChatProvider();
  const orchestrator = new CreativeDirectorOrchestrator({
    chatModel: chat,
    repos: harness.repos,
    uow: harness.uow,
    checkpointer: new MemorySaver() as unknown as PostgresSaver,
    queues: {},
    logger: createLogger({ service: "production-neutrality-test", level: "silent" }),
  });
  return { chat, orchestrator };
}

function queueConceptDraftMocks(
  chat: DeterministicTestChatProvider,
  overrides?: {
    extracted?: Record<string, unknown>;
    concept?: Record<string, unknown>;
    aiDecisionsProposed?: Array<Record<string, unknown>>;
  },
) {
  chat.queueStructuredResponse("director.intent-classifier.v1", {
    intent: "provide_idea",
    confidence: 0.96,
    delegatedDimensions: [],
    summaryForUser: "Rich story premise provided.",
  });
  chat.queueStructuredResponse("director.idea-extractor.v1", {
    titleHint: "Echo Ledger",
    premise:
      "In a future where human memories can be extracted, stored, and transferred between people, a detective investigates crimes involving stolen memories.",
    genre: "Science Fiction Mystery",
    subgenres: ["Investigative Thriller"],
    tone: "Tense and philosophical",
    settingSummary: "A near-future society regulated by neural memory ledgers.",
    protagonistConcept: "A detective auditing tampered memory transfers.",
    centralConflict: "Stolen memories are rewriting witnesses' identities in active murder trials.",
    centralMystery: "Someone is erasing murder motives directly inside state-licensed clinics.",
    themes: ["Identity", "Truth", "Memory ownership"],
    explicitUserConstraints: [],
    delegatedDimensions: [],
    openQuestions: [],
    ...(overrides?.extracted ?? {}),
  });
  chat.queueStructuredResponse("director.concept-generator.v1", {
    concept: {
      title: "Echo Ledger",
      logline:
        "A memory-crimes detective hunts an architect who steals victims' final recollections before their bodies fall.",
      premise:
        "In a future where human memories can be extracted, stored, and transferred between people, a detective investigates crimes involving stolen memories.",
      genre: "Science Fiction Mystery",
      subgenres: ["Investigative Thriller"],
      tone: "Tense and philosophical",
      targetAudience: null,
      contentBoundaries: { ageRating: null, exclusions: [] },
      settingHook: "State-licensed neural clinics and gray-market memory vaults.",
      protagonistHook: "Detective Linna Sorel, recovering from a redacted memory transfer.",
      centralConflict: "Each murder suspect holds an alibi harvested from the victim.",
      centralMystery: "Who holds the master key that overwrote Linna's own case history?",
      stakes: "If the vault leaks, every convicted prisoner's guilt becomes unverifiable.",
      episode1Hook:
        "Linna extracts a dying courier's last five minutes—only to find her own voice speaking to him.",
      themes: ["Identity", "Memory Ownership", "Justice"],
      targetFormat: null,
      targetDurationMinutes: null,
      targetEpisodeCount: null,
      ...(overrides?.concept ?? {}),
    },
    assistantMessage:
      "Your sci-fi memory-theft mystery has strong thematic tension. Here is an initial concept focused strictly on character, mystery, and stakes—medium, runtime, episode count, and rating remain undecided.",
    alternatives: [],
    aiDecisionsProposed: overrides?.aiDecisionsProposed ?? [],
  });
}

describe("Production Neutrality & Explicit Format/Constraint Rules", () => {
  it("enforces format-neutral concept-generator system prompt and null contract defaults", () => {
    const prompt = getPromptTemplate("director.concept-generator.v1");
    expect(prompt.systemPrompt).toContain(
      "You are an opinionated, collaborative, format-neutral Story Creative Director developing original stories across different storytelling mediums.",
    );
    expect(prompt.systemPrompt).not.toContain("audio-first serialized story concept");

    const defaultBrief = creativeBriefSchema.parse({});
    expect(defaultBrief.requestedFormat).toBeNull();
    expect(defaultBrief.requestedDurationMinutes).toBeNull();
    expect(defaultBrief.targetEpisodeCount).toBeNull();
    expect(defaultBrief.targetAudience).toBeNull();
    expect(defaultBrief.contentBoundaries.ageRating).toBeNull();

    const defaultConcept = storyConceptArtifactSchema.parse({
      title: "Echo Ledger",
      logline: "Detective investigates stolen memories.",
      premise: "Memories can be extracted and transferred.",
      genre: "Science Fiction Mystery",
      tone: "Suspenseful",
      settingHook: "Neural clinic districts.",
      protagonistHook: "Detective Linna Sorel.",
      centralConflict: "Stolen alibis corrupt the courts.",
      episode1Hook: "Her own voice appears inside a victim's extract.",
    });
    expect(defaultConcept.targetFormat).toBeNull();
    expect(defaultConcept.targetDurationMinutes).toBeNull();
    expect(defaultConcept.targetEpisodeCount).toBeNull();
    expect(defaultConcept.targetAudience).toBeNull();
    expect(defaultConcept.contentBoundaries.ageRating).toBeNull();

    const defaultAutoConfig = autoGenerationConfigSchema.parse({});
    expect(defaultAutoConfig.defaultFormat).toBeNull();
    expect(defaultAutoConfig.defaultDurationMinutes).toBeNull();

    const defaultArcInput = arcCreationInputSchema.parse({
      universeId: randomUUID(),
      name: "Season One",
      concept: "Solve the ledger thefts.",
      theme: "Memory",
      tone: "Suspenseful",
    });
    expect(defaultArcInput.targetEpisodeCount).toBeUndefined();
  });

  it("Cases 1-4: never assumes format, duration, episode count, rating, or targetAudience when unrequested even if LLM outputs defaults", async () => {
    const harness = createNeutralityTestHarness();
    const { chat, orchestrator } = makeOrchestrator(harness);
    const userId = randomUUID();
    const session = await harness.repos.creationSessions.create({
      userId,
      title: "Untitled Story",
      briefSummary: creativeBriefSchema.parse({}),
    });

    const userPrompt =
      "I want to create a science fiction mystery series. The story takes place in a future where human memories can be extracted, stored, and transferred between people. The protagonist is a detective who investigates crimes involving stolen memories. Help me develop this idea.";
    const msg = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: userPrompt,
    });

    // Simulate an LLM attempting to hallucinate legacy defaults across extraction and concept generation
    queueConceptDraftMocks(chat, {
      extracted: {
        requestedFormat: "audio_drama",
        requestedDurationMinutes: 7,
        targetEpisodeCount: 5,
        targetAudience: "Adult",
      },
      concept: {
        targetFormat: "audio_drama",
        targetDurationMinutes: 7,
        targetEpisodeCount: 5,
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "PG-13", exclusions: [] },
      },
    });

    const result = await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: msg.message.id,
    });

    expect(result.stage).toBe("concept_review");
    const updatedSession = await harness.repos.creationSessions.findById(session.id);
    expect(updatedSession?.briefSummary.requestedFormat).toBeNull();
    expect(updatedSession?.briefSummary.requestedDurationMinutes).toBeNull();
    expect(updatedSession?.briefSummary.targetEpisodeCount).toBeNull();
    expect(updatedSession?.briefSummary.targetAudience).toBeNull();
    expect(updatedSession?.briefSummary.contentBoundaries.ageRating).toBeNull();

    const conceptArt = await harness.repos.creationArtifacts.findLatestByType(
      session.id,
      "story_concept",
    );
    const parsedConcept = storyConceptArtifactSchema.parse(conceptArt?.content);
    expect(parsedConcept.targetFormat).toBeNull();
    expect(parsedConcept.targetDurationMinutes).toBeNull();
    expect(parsedConcept.targetEpisodeCount).toBeNull();
    expect(parsedConcept.targetAudience).toBeNull();
    expect(parsedConcept.contentBoundaries.ageRating).toBeNull();

    const savedDecisions = (await harness.repos.creationDecisions?.listBySession(session.id)) ?? [];
    expect(savedDecisions.some((d) => d.topic === "target_format")).toBe(false);
    expect(savedDecisions.some((d) => d.topic === "target_duration")).toBe(false);
    expect(savedDecisions.some((d) => d.topic === "target_episode_count")).toBe(false);
    expect(savedDecisions.some((d) => d.topic === "age_rating")).toBe(false);

    // Readiness does not block on undecided production configuration
    const readiness = evaluateConceptReadiness({
      concept: parsedConcept,
      brief: updatedSession?.briefSummary ?? creativeBriefSchema.parse({}),
      decisions: savedDecisions,
      conceptRevision: 1,
    });
    expect(readiness.isReady).toBe(true);
    expect(readiness.blockingIssues).toEqual([]);

    // Downstream Universe Brief & UniverseCreationInput preserve null/undecided production state
    const universeBrief = generateUniverseCreationBrief({
      conceptArtifactId: conceptArt?.id ?? randomUUID(),
      conceptRevision: 1,
      concept: parsedConcept,
      brief: updatedSession?.briefSummary ?? creativeBriefSchema.parse({}),
    });
    expect(universeBrief.universeType).toBe("Science Fiction Mystery Narrative Universe");
    expect(universeBrief.creativeDirection).not.toContain("PG-13");
    expect(universeBrief.creativeDirection).not.toContain("Audio Drama");

    const universeInput = universeCreationInputSchema.parse(
      compileUniverseCreationInput({
        concept: parsedConcept,
        brief: updatedSession?.briefSummary ?? creativeBriefSchema.parse({}),
        universeBrief,
        idempotencyKey: "neutral-test-key",
      }),
    );
    expect(universeInput.targetAudience).toBeNull();
    expect(universeInput.contentBoundaries.ageRating).toBeNull();
  });

  it("Cases 5-7: preserves explicit creator format requests (audio_drama, novel_prose, screenplay)", async () => {
    for (const testCase of [
      {
        format: "audio_drama" as const,
        prompt:
          "Develop a serialized audio drama mystery about a memory detective uncovering tampered clinic archives and forged alibis.",
      },
      {
        format: "novel_prose" as const,
        prompt:
          "Help me write a science fiction mystery novel about a detective investigating stolen human memories inside black-market clinics.",
      },
      {
        format: "screenplay" as const,
        prompt:
          "I want to write this science fiction mystery as a screenplay about a detective investigating stolen memories.",
      },
    ]) {
      const harness = createNeutralityTestHarness();
      const { chat, orchestrator } = makeOrchestrator(harness);
      const userId = randomUUID();
      const session = await harness.repos.creationSessions.create({
        userId,
        title: "Untitled Story",
        briefSummary: creativeBriefSchema.parse({}),
      });
      const msg = await harness.repos.creationMessages.create({
        sessionId: session.id,
        role: "user",
        messageType: "text",
        content: testCase.prompt,
      });

      // Even if LLM omits format or suggests the wrong one, explicit user format wins
      queueConceptDraftMocks(chat, {
        concept: { targetFormat: null },
      });

      await orchestrator.processTurn({
        sessionId: session.id,
        userId,
        messageId: msg.message.id,
      });

      const updatedSession = await harness.repos.creationSessions.findById(session.id);
      const conceptArt = await harness.repos.creationArtifacts.findLatestByType(
        session.id,
        "story_concept",
      );
      const parsedConcept = storyConceptArtifactSchema.parse(conceptArt?.content);

      expect(updatedSession?.briefSummary.requestedFormat).toBe(testCase.format);
      expect(parsedConcept.targetFormat).toBe(testCase.format);
      // Duration, count, rating remain null when user didn't specify them
      expect(parsedConcept.targetDurationMinutes).toBeNull();
      expect(parsedConcept.targetEpisodeCount).toBeNull();
      expect(parsedConcept.contentBoundaries.ageRating).toBeNull();

      const decisions = (await harness.repos.creationDecisions?.listBySession(session.id)) ?? [];
      const formatDecision = decisions.find((d) => d.topic === "target_format");
      expect(formatDecision?.value).toBe(testCase.format);
      expect(formatDecision?.status).toBe("user_established");
    }
  });

  it("Case 8: records explicit duration without guessing a format", async () => {
    const harness = createNeutralityTestHarness();
    const { chat, orchestrator } = makeOrchestrator(harness);
    const userId = randomUUID();
    const session = await harness.repos.creationSessions.create({
      userId,
      title: "Untitled Story",
      briefSummary: creativeBriefSchema.parse({}),
    });
    const msg = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content:
        "Create a science fiction mystery series with 12-minute episodes where a detective investigates crimes involving stolen memories.",
    });

    queueConceptDraftMocks(chat, {
      extracted: { requestedFormat: "audio_drama", requestedDurationMinutes: 12 },
      concept: { targetFormat: "audio_drama", targetDurationMinutes: 12 },
    });

    await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: msg.message.id,
    });

    const updatedSession = await harness.repos.creationSessions.findById(session.id);
    const conceptArt = await harness.repos.creationArtifacts.findLatestByType(
      session.id,
      "story_concept",
    );
    const parsedConcept = storyConceptArtifactSchema.parse(conceptArt?.content);

    expect(updatedSession?.briefSummary.requestedDurationMinutes).toBe(12);
    expect(parsedConcept.targetDurationMinutes).toBe(12);
    expect(updatedSession?.briefSummary.requestedFormat).toBeNull();
    expect(parsedConcept.targetFormat).toBeNull();
  });

  it("Case 9: records explicit format without guessing a duration", async () => {
    const harness = createNeutralityTestHarness();
    const { chat, orchestrator } = makeOrchestrator(harness);
    const userId = randomUUID();
    const session = await harness.repos.creationSessions.create({
      userId,
      title: "Untitled Story",
      briefSummary: creativeBriefSchema.parse({}),
    });
    const msg = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content:
        "Develop a screenplay mystery about a detective investigating stolen human memories across orbital clinics.",
    });

    queueConceptDraftMocks(chat, {
      extracted: { requestedFormat: "screenplay", requestedDurationMinutes: 7 },
      concept: { targetFormat: "screenplay", targetDurationMinutes: 7 },
    });

    await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: msg.message.id,
    });

    const updatedSession = await harness.repos.creationSessions.findById(session.id);
    const conceptArt = await harness.repos.creationArtifacts.findLatestByType(
      session.id,
      "story_concept",
    );
    const parsedConcept = storyConceptArtifactSchema.parse(conceptArt?.content);

    expect(updatedSession?.briefSummary.requestedFormat).toBe("screenplay");
    expect(parsedConcept.targetFormat).toBe("screenplay");
    expect(updatedSession?.briefSummary.requestedDurationMinutes).toBeNull();
    expect(parsedConcept.targetDurationMinutes).toBeNull();
  });

  it("Case 10: rejects AI-proposed production format cleanly and preserves approved production choices across subsequent concept revisions", async () => {
    const harness = createNeutralityTestHarness();
    const { chat, orchestrator } = makeOrchestrator(harness);
    const userId = randomUUID();
    const session = await harness.repos.creationSessions.create({
      userId,
      title: "Echo Ledger",
      stage: "concept_review",
      briefSummary: creativeBriefSchema.parse({
        premise: "A detective investigates crimes involving stolen memories.",
        genre: "Science Fiction Mystery",
        tone: "Tense",
      }),
    });

    await harness.repos.creationArtifacts.createRevision({
      sessionId: session.id,
      artifactType: "story_concept",
      status: "in_review",
      source: "ai",
      title: "Echo Ledger",
      content: storyConceptArtifactSchema.parse({
        title: "Echo Ledger",
        logline: "Detective investigates stolen memories.",
        premise: "A detective investigates crimes involving stolen memories.",
        genre: "Science Fiction Mystery",
        tone: "Tense",
        settingHook: "Neural clinic districts.",
        protagonistHook: "Detective Linna Sorel.",
        centralConflict: "Stolen alibis corrupt the courts.",
        episode1Hook: "Her own voice appears inside a victim's extract.",
      }),
      changeSummary: "Initial draft",
    });

    await harness.repos.creationDecisions?.upsertMany(session.id, [
      {
        topic: "target_format",
        value: "audio_drama",
        status: "ai_proposed",
        origin: "ai",
        relatedSections: ["targetFormat"],
        rationale: "Optional medium idea for intimate voice acting",
      },
    ]);

    // Step A: Creator explicitly rejects AI-proposed audio_drama format
    const rejectMsg = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Reject audio drama — don't make it an audio drama.",
    });
    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "request_change",
      confidence: 0.94,
      targetArtifactType: "story_concept",
      targetSection: "targetFormat",
      rejectedSignals: ["audio drama"],
      summaryForUser: "Creator rejected audio drama format.",
    });
    chat.queueStructuredResponse("director.feedback-to-patch.v1", {
      patches: [],
      summary: "Understood—keeping production format undecided and avoiding audio drama.",
      needsFullRegenerate: false,
      rejectedIdeasToAvoid: ["audio drama"],
      decisionUpdates: [],
      dependentSections: [],
    });

    await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: rejectMsg.message.id,
    });

    const decisionsAfterReject =
      (await harness.repos.creationDecisions?.listBySession(session.id)) ?? [];
    expect(
      decisionsAfterReject.some(
        (d) => d.status === "user_rejected" && d.value.includes("audio"),
      ),
    ).toBe(true);

    // Step B: Creator explicitly sets production choices: screenplay, 45-minute episodes, 8 episodes, rated TV-14
    const selectProdMsg = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Make it a screenplay with 45-minute episodes, 8 episodes total, rated TV-14.",
    });
    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "request_change",
      confidence: 0.96,
      targetArtifactType: "story_concept",
      summaryForUser: "Creator specified screenplay format, 45 min, 8 episodes, TV-14.",
    });
    chat.queueStructuredResponse("director.feedback-to-patch.v1", {
      patches: [
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "targetFormat",
          value: "screenplay",
          reason: "Creator chose screenplay",
          affectedFields: ["targetFormat"],
        },
      ],
      summary: "Locked in Screenplay format, 45-minute runtime, 8 episodes, and TV-14 rating.",
      needsFullRegenerate: false,
      rejectedIdeasToAvoid: [],
      decisionUpdates: [],
      dependentSections: [],
    });

    await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: selectProdMsg.message.id,
    });

    const midSession = await harness.repos.creationSessions.findById(session.id);
    expect(midSession?.briefSummary.requestedFormat).toBe("screenplay");
    expect(midSession?.briefSummary.requestedDurationMinutes).toBe(45);
    expect(midSession?.briefSummary.targetEpisodeCount).toBe(8);
    expect(midSession?.briefSummary.contentBoundaries.ageRating).toBe("TV-14");

    const rev2Art = await harness.repos.creationArtifacts.findLatestByType(
      session.id,
      "story_concept",
    );
    const rev2Concept = storyConceptArtifactSchema.parse(rev2Art?.content);
    expect(rev2Concept.targetFormat).toBe("screenplay");
    expect(rev2Concept.targetDurationMinutes).toBe(45);
    expect(rev2Concept.targetEpisodeCount).toBe(8);
    expect(rev2Concept.contentBoundaries.ageRating).toBe("TV-14");

    // Step C1: Requesting alternatives explores directions WITHOUT mutating concept revision 2
    const exploreAltMsg = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Explore another angle for the protagonist's guilt so the stakes feel deeper.",
    });
    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "request_alternatives",
      confidence: 0.95,
      targetArtifactType: "story_concept",
      targetSection: "protagonistHook",
      summaryForUser: "Exploring protagonist guilt alternatives.",
    });
    chat.queueStructuredResponse("director.creative-strategist.v1", {
      focusArea: "protagonistHook",
      critiqueNotes: [],
      primaryRecommendation: "Anchor the guilt in a suppressed memory acquittal.",
      recommendationReasoning: "Creates direct moral complicity.",
      tradeoffs: ["Darkens personal arc."],
      purposefulQuestion: null,
      alternatives: [
        {
          id: "alt_scrubbed_acquittal",
          title: "Suppressed Acquittal",
          description:
            "Detective Linna Sorel uncovers that her own consented memory scrub hid a corrupt acquittal.",
          narrativeEffect: "Deepens personal complicity and stakes.",
          tradeoffs: ["Shifts guilt from passive grief to active complicity."],
        },
        {
          id: "alt_witness_sister",
          title: "Lost Sister Evidence",
          description: "Her sister's archived memory is missing the key testimony.",
          narrativeEffect: "Focuses tension on family betrayal.",
          tradeoffs: ["Pulls focus away from courtroom corruption."],
        },
      ],
      shouldAdvanceToArtifacts: false,
    });

    await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: exploreAltMsg.message.id,
    });

    const stillRev2Art = await harness.repos.creationArtifacts.findLatestByType(
      session.id,
      "story_concept",
    );
    expect(stillRev2Art?.revision).toBe(2);

    const sessionAfterExplore = await harness.repos.creationSessions.findById(session.id);
    const presentedAltSetId = sessionAfterExplore?.creativeState?.activeAlternativeSetId;
    expect(presentedAltSetId).toBeTruthy();
    if (!presentedAltSetId) {
      throw new Error("Expected presentedAltSetId after alternative exploration");
    }

    // Step C2: Selecting the alternative applies it AND adversarial LLM production overrides are stripped;
    // verified production decisions MUST survive intact into rev 3!
    const applyAltMsg = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Apply Option 1 (Suppressed Acquittal)",
      structuredPayload: {
        selectedAlternative: {
          alternativeSetId: presentedAltSetId,
          alternativeId: "alt_scrubbed_acquittal",
          expectedRevision: 2,
        },
      },
    });
    chat.queueStructuredResponse("director.concept-reviser.v1", {
      concept: {
        ...rev2Concept,
        protagonistHook:
          "Detective Linna Sorel, haunted because her own consented memory scrub hid a corrupt acquittal.",
        stakes: "Recovering the truth may invalidate every conviction she ever secured.",
        // Adversarial overwrite attempt by LLM:
        targetFormat: "audio_drama",
        targetDurationMinutes: 7,
        targetEpisodeCount: 5,
        contentBoundaries: { ageRating: "PG-13", exclusions: [] },
      },
      assistantMessage: "Deepened Linna's personal stakes while preserving your production specs.",
      alternatives: [],
      aiDecisionsProposed: [],
    });

    await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: applyAltMsg.message.id,
    });

    const rev3Art = await harness.repos.creationArtifacts.findLatestByType(
      session.id,
      "story_concept",
    );
    const rev3Concept = storyConceptArtifactSchema.parse(rev3Art?.content);
    expect(rev3Concept.protagonistHook).toContain("consented memory scrub");
    expect(rev3Concept.targetFormat).toBe("screenplay");
    expect(rev3Concept.targetDurationMinutes).toBe(45);
    expect(rev3Concept.targetEpisodeCount).toBe(8);
    expect(rev3Concept.contentBoundaries.ageRating).toBe("TV-14");

    const finalSession = await harness.repos.creationSessions.findById(session.id);
    expect(finalSession?.briefSummary.requestedFormat).toBe("screenplay");
    expect(finalSession?.briefSummary.requestedDurationMinutes).toBe(45);
    expect(finalSession?.briefSummary.targetEpisodeCount).toBe(8);
    expect(finalSession?.briefSummary.contentBoundaries.ageRating).toBe("TV-14");
  });

  it("handles undecided format and duration in downstream Arc approval Episode launch via explicit provisional fallback without mutating creator brief", async () => {
    const harness = createNeutralityTestHarness();
    const userId = randomUUID();
    const universeId = randomUUID();
    const arcId = randomUUID();

    harness.universes.set(universeId, {
      id: universeId,
      ownerId: userId,
      name: "Echo Ledger",
      slug: "echo-ledger",
      description: "Memory ledger futures",
      premise: "Memories can be extracted.",
      genre: "Science Fiction Mystery",
      subgenres: [],
      tone: "Tense",
      targetAudience: "",
      contentBoundaries: { ageRating: null, exclusions: [] },
      worldOverview: "Clinic cities",
      geographySummary: "Orbital districts",
      historyAndTimeline: { summary: "Era", eras: [] },
      societyAndCulture: "Ledger courts",
      factions: [],
      powerOrTechSystems: { overview: "Extracts", limitations: [], costs: [] },
      centralConflicts: ["Stolen memory"],
      centralMysteries: ["Master key"],
      status: "approved",
      currentVersion: 1,
      isSample: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    harness.arcs.set(arcId, {
      id: arcId,
      universeId,
      name: "Echo Ledger: Season One",
      synopsis: "Uncover the master key.",
      plan: {},
      autoGenerationConfig: {
        enabled: false,
        approvalPolicy: "review_required",
        defaultFormat: null,
        defaultDurationMinutes: null,
        maxPendingDrafts: 1,
      },
      status: "draft",
      currentVersion: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const arcRun = await harness.repos.generationRuns.create({
      userId,
      universeId,
      storyArcId: arcId,
      episodeId: null,
      workflowType: "arc",
      status: "awaiting_review",
      idempotencyKey: `arc:${arcId}`,
      currentNode: null,
      input: {},
      result: null,
      error: null,
      threadId: "arc-thread-1",
      checkpointRef: null,
      promptVersion: "arc.v1",
      modelMetadata: {},
      usage: null,
      startedAt: null,
      completedAt: null,
    });

    const session = await harness.repos.creationSessions.create({
      userId,
      universeId,
      storyArcId: arcId,
      stage: "arc_review",
      title: "Echo Ledger",
      briefSummary: creativeBriefSchema.parse({
        premise: "Memories can be extracted.",
        genre: "Science Fiction Mystery",
        requestedFormat: null,
        requestedDurationMinutes: null,
        targetEpisodeCount: null,
      }),
      activeGenerationRunId: arcRun.id,
    });

    await harness.repos.creationArtifacts.createRevision({
      sessionId: session.id,
      artifactType: "story_arc",
      status: "in_review",
      source: "ai",
      title: "Echo Ledger: Season One",
      content: {
        name: "Echo Ledger: Season One",
        synopsis: "Uncover the master key.",
        centralConflict: "Stolen memories",
        mainDramaticQuestion: "Who erased Linna?",
        theme: "Identity",
        tone: "Tense",
        stakes: "Judicial collapse",
        beginningState: "Murder clinic breach",
        middleState: "Vault conspiracy exposed",
        endState: "Master key neutralized",
        phases: [],
        milestones: [],
        unresolvedPlotThreads: [],
        characterJourneys: [],
      },
      changeSummary: "Initial arc",
    });

    const approvedArc = harness.arcs.get(arcId);
    if (approvedArc) {
      harness.arcs.set(arcId, { ...approvedArc, status: "approved" });
    }
    const storedArcRun = harness.generationRuns.get(arcRun.id);
    if (storedArcRun) {
      harness.generationRuns.set(arcRun.id, { ...storedArcRun, status: "approved" });
    }

    const observer = new CreationWorkflowObserver({
      chatModel: new DeterministicTestChatProvider(),
      repos: harness.repos,
      uow: harness.uow,
      queues: {},
      logger: createLogger({ service: "production-neutrality-observer", level: "silent" }),
    });
    await observer.syncWorkflowRun(arcRun.id);

    // Episode generation must start with explicit provisional flags, while briefSummary stays null
    expect(harness.episodes).toHaveLength(1);
    const createdEp = harness.episodes[0];
    expect(createdEp?.format).toBe("novel_prose");
    expect(createdEp?.durationMinutes).toBe(7);

    const epRun = Array.from(harness.generationRuns.values()).find(
      (r) => r.workflowType === "episode",
    );
    expect(epRun?.input["provisionalSystemFormatUsed"]).toBe(true);
    expect(epRun?.input["provisionalSystemDurationUsed"]).toBe(true);

    const finalSession = await harness.repos.creationSessions.findById(session.id);
    expect(finalSession?.briefSummary.requestedFormat).toBeNull();
    expect(finalSession?.briefSummary.requestedDurationMinutes).toBeNull();
    expect(finalSession?.briefSummary.targetEpisodeCount).toBeNull();
  });
});

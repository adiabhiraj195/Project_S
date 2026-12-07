import { randomUUID } from "node:crypto";
import { MemorySaver } from "@langchain/langgraph";
import type { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { describe, expect, it } from "vitest";
import { DeterministicTestChatProvider } from "@story-engine/ai";
import { creativeBriefSchema, type StoryArcPlan } from "@story-engine/contracts";
import type {
  CharacterEntity,
  CreationAnalyticsEventEntity,
  CreationArtifactEntity,
  CreationDecisionEntity,
  CreationMessageEntity,
  CreationSessionEntity,
  EpisodeEntity,
  EpisodeRoadmapItemEntity,
  RepositoryRegistry,
  StoryArcEntity,
  StoryChangePlanEntity,
  StoryDependencyEntity,
  UnitOfWork,
} from "@story-engine/domain";
import { createLogger } from "@story-engine/shared";
import { CreativeDirectorOrchestrator } from "../src/workflows/creative-director.js";
import { CreativeContextBuilder } from "../src/workflows/director/index.js";

function createFullInMemoryHarness() {
  const sessions = new Map<string, CreationSessionEntity>();
  const messages: CreationMessageEntity[] = [];
  const artifacts: CreationArtifactEntity[] = [];
  const analytics: CreationAnalyticsEventEntity[] = [];
  const decisions: CreationDecisionEntity[] = [];
  const dependencies: StoryDependencyEntity[] = [];
  const changePlans: StoryChangePlanEntity[] = [];
  const universes = new Map<string, { id: string; name: string; tone: string; status: string }>();
  const storyArcs = new Map<string, StoryArcEntity>();
  const roadmapItems: EpisodeRoadmapItemEntity[] = [];
  const episodes: EpisodeEntity[] = [];
  const characters: CharacterEntity[] = [];

  const repos = {
    universes: {
      findById: (id: string) => Promise.resolve(universes.get(id) ?? null),
    },
    worldRules: {
      listByUniverse: () => Promise.resolve([]),
    },
    locations: {
      listByUniverse: () => Promise.resolve([]),
    },
    characters: {
      listAllByUniverse: () => Promise.resolve(characters),
    },
    relationships: {
      listByUniverse: () =>
        Promise.resolve({ items: [], nextCursor: null, hasMore: false }),
    },
    storyArcs: {
      findById: (id: string) => Promise.resolve(storyArcs.get(id) ?? null),
      updateWithVersion: (id: string, expectedVersion: number, data: Partial<StoryArcEntity>) => {
        const cur = storyArcs.get(id);
        if (!cur || cur.currentVersion !== expectedVersion) return Promise.resolve(null);
        const updated = { ...cur, ...data, updatedAt: new Date() };
        storyArcs.set(id, updated);
        return Promise.resolve(updated);
      },
      replacePhases: () => Promise.resolve([]),
      listRoadmapItems: (arcId: string) =>
        Promise.resolve(
          roadmapItems
            .filter((r) => r.storyArcId === arcId)
            .sort((a, b) => a.sequence - b.sequence),
        ),
      updateRoadmapItem: (id: string, data: Partial<EpisodeRoadmapItemEntity>) => {
        const idx = roadmapItems.findIndex((r) => r.id === id);
        const cur = roadmapItems[idx];
        if (idx === -1 || !cur) throw new Error(`Roadmap item ${id} not found`);
        const updated = { ...cur, ...data, updatedAt: new Date() };
        roadmapItems[idx] = updated;
        return Promise.resolve(updated);
      },
      createRoadmapItem: (
        input: Omit<EpisodeRoadmapItemEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
      ) => {
        const now = new Date();
        const item: EpisodeRoadmapItemEntity = {
          ...input,
          id: input.id ?? randomUUID(),
          createdAt: now,
          updatedAt: now,
        };
        roadmapItems.push(item);
        return Promise.resolve(item);
      },
      deleteRoadmapItem: (id: string) => {
        const idx = roadmapItems.findIndex((r) => r.id === id);
        if (idx !== -1) roadmapItems.splice(idx, 1);
        return Promise.resolve();
      },
      replaceRoadmapItems: (arcId: string, items: Array<Record<string, unknown>>) => {
        const now = new Date();
        const str = (v: unknown, fb = ""): string => (typeof v === "string" ? v : fb);
        const created: EpisodeRoadmapItemEntity[] = items.map((it) => ({
          id: randomUUID(),
          storyArcId: arcId,
          sequence: Number(it["sequence"]),
          title: str(it["title"]),
          premise: str(it["premise"]),
          objective: str(it["objective"]),
          requiredSetup: Array.isArray(it["requiredSetup"]) ? (it["requiredSetup"] as string[]) : [],
          expectedPayoff: str(it["expectedPayoff"]),
          dependencies: Array.isArray(it["dependencies"]) ? (it["dependencies"] as string[]) : [],
          focusCharacterIds: Array.isArray(it["focusCharacterIds"])
            ? (it["focusCharacterIds"] as string[])
            : [],
          plotThreadIds: Array.isArray(it["plotThreadIds"]) ? (it["plotThreadIds"] as string[]) : [],
          expectedCharacterDevelopment: str(it["expectedCharacterDevelopment"]),
          endingType:
            (it["endingType"] as EpisodeRoadmapItemEntity["endingType"] | undefined) ?? "cliffhanger",
          estimatedDurationMinutes: Number(it["estimatedDurationMinutes"] ?? 7),
          status: (it["status"] as EpisodeRoadmapItemEntity["status"] | undefined) ?? "planned",
          createdAt: now,
          updatedAt: now,
        }));
        roadmapItems.push(...created);
        return Promise.resolve(created);
      },
      createVersion: () => Promise.resolve({} as never),
    },
    episodes: {
      listByUniverse: (_universeId: string, opts?: { storyArcId?: string }) => {
        const items = opts?.storyArcId
          ? episodes.filter((e) => e.storyArcId === opts.storyArcId)
          : episodes;
        return Promise.resolve({ items, nextCursor: null, hasMore: false });
      },
    },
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
          ...(input.creativeState ? { creativeState: input.creativeState } : {}),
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
      listByGenerationRunId: () => Promise.resolve([]),
      update: (sessionId: string, data: Partial<CreationSessionEntity>) => {
        const cur = sessions.get(sessionId);
        if (!cur) throw new Error(`Missing session ${sessionId}`);
        const updated = { ...cur, ...data, version: cur.version + 1, updatedAt: new Date() };
        sessions.set(sessionId, updated);
        return Promise.resolve(updated);
      },
    },
    creationMessages: {
      create: (input: Parameters<RepositoryRegistry["creationMessages"]["create"]>[0]) => {
        const msg: CreationMessageEntity = {
          id: randomUUID(),
          sessionId: input.sessionId,
          role: input.role,
          messageType: input.messageType,
          content: input.content,
          structuredPayload: input.structuredPayload ?? null,
          clientMessageId: input.clientMessageId ?? null,
          createdAt: new Date(),
        };
        messages.push(msg);
        return Promise.resolve({ message: msg, created: true });
      },
      findById: (id: string) => Promise.resolve(messages.find((m) => m.id === id) ?? null),
      findByClientMessageId: () => Promise.resolve(null),
      listBySession: (sessionId: string, opts?: { limit?: number; order?: "asc" | "desc" }) => {
        const filtered = messages.filter((m) => m.sessionId === sessionId);
        const ordered = opts?.order === "desc" ? [...filtered].reverse() : filtered;
        return Promise.resolve(opts?.limit ? ordered.slice(0, opts.limit) : ordered);
      },
    },
    creationArtifacts: {
      createRevision: (
        input: Parameters<RepositoryRegistry["creationArtifacts"]["createRevision"]>[0],
      ) => {
        const rev =
          artifacts
            .filter((a) => a.sessionId === input.sessionId && a.artifactType === input.artifactType)
            .reduce((m, a) => Math.max(m, a.revision), 0) + 1;
        const now = new Date();
        const art: CreationArtifactEntity = {
          id: randomUUID(),
          sessionId: input.sessionId,
          artifactType: input.artifactType,
          status: input.status,
          revision: rev,
          source: input.source,
          title: input.title,
          content: input.content,
          changeSummary: input.changeSummary ?? null,
          linkedEntityType: input.linkedEntityType ?? null,
          linkedEntityId: input.linkedEntityId ?? null,
          createdAt: now,
          updatedAt: now,
        };
        artifacts.push(art);
        return Promise.resolve(art);
      },
      findById: (id: string) => Promise.resolve(artifacts.find((a) => a.id === id) ?? null),
      findLatestByType: (sessionId: string, artifactType: string) => {
        const sorted = artifacts
          .filter((a) => a.sessionId === sessionId && a.artifactType === artifactType)
          .sort((a, b) => b.revision - a.revision);
        return Promise.resolve(sorted[0] ?? null);
      },
      listBySession: (sessionId: string) =>
        Promise.resolve(artifacts.filter((a) => a.sessionId === sessionId)),
      listLatestBySession: (sessionId: string) => {
        const map = new Map<string, CreationArtifactEntity>();
        for (const a of artifacts) {
          if (a.sessionId !== sessionId) continue;
          const prev = map.get(a.artifactType);
          if (!prev || a.revision > prev.revision) map.set(a.artifactType, a);
        }
        return Promise.resolve(Array.from(map.values()));
      },
      updateStatus: (id: string, status: CreationArtifactEntity["status"], changeSummary?: string | null) => {
        const a = artifacts.find((it) => it.id === id);
        if (!a) throw new Error(`Missing artifact ${id}`);
        a.status = status;
        if (changeSummary !== undefined) a.changeSummary = changeSummary;
        return Promise.resolve(a);
      },
      markPreviousSuperseded: (sessionId: string, artifactType: string, exceptId: string) => {
        for (const a of artifacts) {
          if (a.sessionId === sessionId && a.artifactType === artifactType && a.id !== exceptId) {
            a.status = "superseded";
          }
        }
        return Promise.resolve();
      },
    },
    creationAnalytics: {
      record: (input: Parameters<RepositoryRegistry["creationAnalytics"]["record"]>[0]) => {
        const evt: CreationAnalyticsEventEntity = {
          id: randomUUID(),
          sessionId: input.sessionId,
          userId: input.userId,
          eventName: input.eventName,
          stage: input.stage,
          artifactType: input.artifactType ?? null,
          metadata: input.metadata ?? null,
          createdAt: new Date(),
        };
        analytics.push(evt);
        return Promise.resolve(evt);
      },
      listBySession: (sessionId: string) =>
        Promise.resolve(analytics.filter((e) => e.sessionId === sessionId)),
    },
    creationDecisions: {
      listBySession: (sessionId: string) =>
        Promise.resolve(decisions.filter((d) => d.sessionId === sessionId)),
      upsertDecision: (sessionId: string, update: Parameters<NonNullable<RepositoryRegistry["creationDecisions"]>["upsertDecision"]>[1]) => {
        const now = new Date();
        const key = update.decisionKey ?? `${update.topic.toLowerCase()}:active`;
        const idx = decisions.findIndex((d) => d.sessionId === sessionId && d.decisionKey === key);
        const cur = decisions[idx];
        if (idx !== -1 && cur) {
          const updated: CreationDecisionEntity = {
            ...cur,
            ...update,
            revision: cur.revision + 1,
            updatedAt: now,
          };
          decisions[idx] = updated;
          return Promise.resolve(updated);
        }
        const created: CreationDecisionEntity = {
          id: randomUUID(),
          sessionId,
          decisionKey: key,
          topic: update.topic,
          value: update.value,
          status: update.status,
          origin: update.origin,
          rationale: update.rationale ?? null,
          relatedSections: update.relatedSections,
          revision: 1,
          artifactType: update.artifactType ?? null,
          artifactRevision: update.artifactRevision ?? null,
          sourceMessageId: update.sourceMessageId ?? null,
          confidence: update.confidence ?? null,
          relatedDecisionIds: update.relatedDecisionIds ?? [],
          supersededByDecisionId: update.supersededByDecisionId ?? null,
          createdAt: now,
          updatedAt: now,
        };
        decisions.push(created);
        return Promise.resolve(created);
      },
      upsertMany: async function (sessionId: string, updates: Parameters<NonNullable<RepositoryRegistry["creationDecisions"]>["upsertMany"]>[1]) {
        const res: CreationDecisionEntity[] = [];
        for (const u of updates) res.push(await this.upsertDecision(sessionId, u));
        return res;
      },
      supersedeDecision: (sessionId: string, decisionId: string, byId: string | null) => {
        const d = decisions.find((it) => it.sessionId === sessionId && it.id === decisionId);
        if (!d) return Promise.resolve(null);
        d.status = "superseded";
        d.decisionKey = `${d.topic}:superseded:${d.revision}`;
        d.supersededByDecisionId = byId;
        return Promise.resolve(d);
      },
    },
    storyDependencies: {
      listBySession: (sessionId: string) =>
        Promise.resolve(dependencies.filter((d) => d.sessionId === sessionId && d.status === "active")),
      upsertMany: (sessionId: string, inputs: Parameters<NonNullable<RepositoryRegistry["storyDependencies"]>["upsertMany"]>[1]) => {
        const now = new Date();
        for (const dep of inputs) {
          const idx = dependencies.findIndex(
            (d) => d.sessionId === sessionId && d.dependencyKey === dep.dependencyKey,
          );
          const existing = dependencies[idx];
          const entity: StoryDependencyEntity = {
            id: existing ? existing.id : randomUUID(),
            sessionId,
            dependencyKey: dep.dependencyKey,
            sourceType: dep.sourceType,
            sourceId: dep.sourceId,
            sourceField: dep.sourceField ?? "",
            targetType: dep.targetType,
            targetId: dep.targetId,
            targetField: dep.targetField ?? "",
            dependencyType: dep.dependencyType,
            description: dep.description,
            provenance: dep.provenance ?? "deterministic",
            confidence: dep.confidence ?? 1,
            status: dep.status ?? "active",
            createdAt: existing ? existing.createdAt : now,
            updatedAt: now,
          };
          if (idx !== -1) dependencies[idx] = entity;
          else dependencies.push(entity);
        }
        return Promise.resolve(dependencies.filter((d) => d.sessionId === sessionId));
      },
      markStaleForSource: () => Promise.resolve(),
    },
    storyChangePlans: {
      create: (input: Parameters<NonNullable<RepositoryRegistry["storyChangePlans"]>["create"]>[0]) => {
        const now = new Date();
        const plan: StoryChangePlanEntity = {
          id: randomUUID(),
          sessionId: input.sessionId,
          title: input.title,
          summary: input.summary,
          creativeRationale: input.creativeRationale,
          tradeoffs: input.tradeoffs ?? [],
          scope: input.scope,
          status: input.status ?? "proposed",
          impactReport: input.impactReport,
          operations: input.operations,
          sourceMessageId: input.sourceMessageId ?? null,
          approvedMessageId: null,
          executionSummary: null,
          createdAt: now,
          updatedAt: now,
        };
        changePlans.push(plan);
        return Promise.resolve(plan);
      },
      findById: (id: string) => Promise.resolve(changePlans.find((p) => p.id === id) ?? null),
      findPendingBySession: (sessionId: string) => {
        const found = [...changePlans]
          .reverse()
          .find(
            (p) =>
              p.sessionId === sessionId &&
              (p.status === "proposed" || p.status === "approved" || p.status === "executing"),
          );
        return Promise.resolve(found ?? null);
      },
      listBySession: (sessionId: string) =>
        Promise.resolve(changePlans.filter((p) => p.sessionId === sessionId)),
      updateStatus: (id: string, data: Partial<StoryChangePlanEntity>) => {
        const idx = changePlans.findIndex((p) => p.id === id);
        const cur = changePlans[idx];
        if (idx === -1 || !cur) throw new Error(`Missing plan ${id}`);
        const updated = { ...cur, ...data, updatedAt: new Date() };
        changePlans[idx] = updated;
        return Promise.resolve(updated);
      },
      markPendingSuperseded: (sessionId: string, exceptId?: string) => {
        for (const p of changePlans) {
          if (p.sessionId === sessionId && p.status === "proposed" && p.id !== exceptId) {
            p.status = "superseded";
          }
        }
        return Promise.resolve();
      },
    },
    generationRuns: { findById: () => Promise.resolve(null), update: () => Promise.resolve(null) },
    universeAuthorizations: { findLatestBySession: () => Promise.resolve(null) },
  } as unknown as RepositoryRegistry;

  const uow: UnitOfWork = {
    runInTransaction: (fn) => fn(repos),
  };

  return {
    repos,
    uow,
    messages,
    artifacts,
    decisions,
    dependencies,
    changePlans,
    universes,
    storyArcs,
    roadmapItems,
    episodes,
    characters,
  };
}

describe("Upgraded Creative Director Intelligence", () => {
  it("explores vague detective-in-a-city premises collaboratively instead of rushing into concept synthesis", async () => {
    const harness = createFullInMemoryHarness();
    const userId = randomUUID();
    const session = await harness.repos.creationSessions.create({
      userId,
      title: "New Story",
      stage: "idea_capture",
      briefSummary: creativeBriefSchema.parse({}),
    });

    const userMsg = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "I want to create a story about a detective investigating murders in a city.",
    });

    const chat = new DeterministicTestChatProvider();
    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "provide_idea",
      confidence: 0.95,
      delegatedDimensions: [],
      rejectedSignals: [],
      summaryForUser: "Initial detective murder premise shared.",
    });
    chat.queueStructuredResponse("director.creative-state-assessor.v1", {
      userGoal: "Develop detective murder mystery story",
      clarificationRequired: true,
      stageAdvancementAllowed: false,
      missingInformation: ["What makes these murders unique", "Personal stakes"],
      rejectedDirectionsDetected: [],
      establishedDecisionsDetected: [],
      recommendedAction: "ask_question",
      reasoning: "Setup is generic; need one pivotal distinction before building concept.",
    });
    chat.queueStructuredResponse("director.idea-extractor.v1", {
      premise: "A detective investigates a series of murders in a city.",
      genre: "Mystery",
      subgenres: [],
      themes: [],
      explicitUserConstraints: [],
      delegatedDimensions: [],
      openQuestions: [],
      rejectedIdeas: [],
      decisionUpdates: [],
    });
    chat.queueStructuredResponse("director.gap-analyzer.v1", {
      readyForConcept: false,
      questions: ["What makes these murders different from ordinary street crime?"],
      focusedQuestion: "What makes these murders different, and what personal stake draws the detective in?",
      creativeObservation: "Right now a detective-in-a-city setup reads familiar without a personal hook.",
      recommendation: "Tie each victim to an unsolved mistake from the detective's own past.",
      whyItMatters: "Personal complicity turns clues into moral jeopardy rather than routine legwork.",
      rationale: "Generic premise needs personal stakes before drafting concept.",
    });

    const orchestrator = new CreativeDirectorOrchestrator({
      chatModel: chat,
      repos: harness.repos,
      uow: harness.uow,
      checkpointer: new MemorySaver() as unknown as PostgresSaver,
      queues: {},
      logger: createLogger({ service: "director-test", level: "silent" }),
    });

    const result = await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: userMsg.message.id,
    });

    expect(result.stage).toBe("idea_capture");
    expect(harness.artifacts.filter((a) => a.artifactType === "story_concept")).toHaveLength(0);
    const assistant = harness.messages.find((m) => m.role === "assistant");
    expect(assistant?.messageType).toBe("question");
    expect(assistant?.content).toContain("My recommendation:");
  });

  it("treats hypothetical 'what if' questions as non-destructive explorations without mutating canon", async () => {
    const harness = createFullInMemoryHarness();
    const userId = randomUUID();
    const session = await harness.repos.creationSessions.create({
      userId,
      title: "Sunken Bells",
      stage: "story_director",
      mode: "story_director",
      briefSummary: creativeBriefSchema.parse({ premise: "Harbor mystery" }),
    });

    await harness.repos.creationArtifacts.createRevision({
      sessionId: session.id,
      artifactType: "story_concept",
      status: "approved",
      source: "ai",
      title: "Sunken Bells",
      content: {
        title: "Sunken Bells",
        logline: "Mara traces submerged bell signals.",
        premise: "A flooded harbor conceals whistleblower recordings.",
        genre: "Mystery",
        subgenres: [],
        tone: "Noir",
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "PG-13", exclusions: [] },
        settingHook: "Flooded harbor ward",
        protagonistHook: "Mara Vance survives every episode to expose the tribunal.",
        centralConflict: "Tribunal sabotage vs public truth",
        episode1Hook: "Tower Four chimes underwater.",
        themes: ["Truth"],
        targetFormat: "audio_drama",
        targetDurationMinutes: 7,
      },
    });

    const whatIfMsg = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "What if Mara dies in Episode 4?",
    });

    const chat = new DeterministicTestChatProvider();
    chat.queueStructuredResponse("director.creative-state-assessor.v1", {
      userGoal: "Explore hypothetical protagonist death",
      clarificationRequired: false,
      stageAdvancementAllowed: false,
      missingInformation: [],
      rejectedDirectionsDetected: [],
      establishedDecisionsDetected: [],
      recommendedAction: "explore_hypothetical",
      reasoning: "Hypothetical exploration should not edit canon.",
    });

    const orchestrator = new CreativeDirectorOrchestrator({
      chatModel: chat,
      repos: harness.repos,
      uow: harness.uow,
      checkpointer: new MemorySaver() as unknown as PostgresSaver,
      queues: {},
      logger: createLogger({ service: "director-test", level: "silent" }),
    });

    await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: whatIfMsg.message.id,
    });

    expect(harness.artifacts).toHaveLength(1);
    expect(harness.changePlans).toHaveLength(0);
    const assistant = harness.messages.find((m) => m.role === "assistant");
    expect(assistant?.structuredPayload?.["hypotheticalOnly"]).toBe(true);
    expect(assistant?.content).toContain("Exploring Hypothetically");
  });

  it("retrieves relevant older messages and rolling summaries across 20+ conversation turns", async () => {
    const harness = createFullInMemoryHarness();
    const userId = randomUUID();
    const session = await harness.repos.creationSessions.create({
      userId,
      title: "Long Discussion",
      stage: "concept_review",
      briefSummary: creativeBriefSchema.parse({}),
    });

    await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Earlier I loved the cursed lighthouse keeper motif for harbor signals.",
    });
    for (let i = 0; i < 20; i += 1) {
      await harness.repos.creationMessages.create({
        sessionId: session.id,
        role: i % 2 === 0 ? "user" : "assistant",
        messageType: "text",
        content: `Middle turn tuning pacing and minor scene dialogue beat #${i}.`,
      });
    }

    const contextBuilder = new CreativeContextBuilder(new DeterministicTestChatProvider());
    const built = await contextBuilder.buildContextPackage(harness.repos, {
      session,
      latestUserMessageText: "Can we bring back what we discussed earlier about the lighthouse keeper?",
      profile: "intent_understanding",
      refreshSummaryIfNeeded: true,
    });

    expect(built.context.totalMessageCount).toBe(21);
    expect(
      built.context.relevantOlderMessages.some((m) => m.content.includes("lighthouse keeper")),
    ).toBe(true);
    expect(built.updatedSummary).not.toBeNull();
    expect(built.updatedSummary?.summarizedMessageCount).toBeGreaterThan(0);
    expect(built.context.referenceResolutionNotes.length).toBeGreaterThan(0);
  });

  it("creates a Phase A StoryChangePlan for Arc restructuring protecting approved episodes, then executes Phase B upon approval", async () => {
    const harness = createFullInMemoryHarness();
    const userId = randomUUID();
    const universeId = randomUUID();
    const storyArcId = randomUUID();
    const ep1RoadmapId = randomUUID();
    const ep2RoadmapId = randomUUID();
    const ep3RoadmapId = randomUUID();

    harness.universes.set(universeId, {
      id: universeId,
      name: "Brass Harbor",
      tone: "Atmospheric suspense",
      status: "approved",
    });
    const baseArcPlan: StoryArcPlan = {
      schemaVersion: 1,
      name: "Tide of Brass",
      synopsis: "Uncover submerged signals",
      centralConflict: "Expose tribunal sabotage",
      theme: "Truth beneath silence",
      tone: "Atmospheric suspense",
      stakes: "Harbor suffocates",
      mainDramaticQuestion: "Can Mara expose the tribunal?",
      primaryAntagonists: ["Director Vane"],
      secondaryAntagonists: [],
      beginningState: "Signal heard",
      middleState: "Ally betrays Mara",
      endState: "Tribunal exposed",
      phases: [
        { id: "p_1", name: "Act 1", sequence: 1, description: "Discovery", objectives: ["Locate pulse"] },
        { id: "p_2", name: "Act 2", sequence: 2, description: "Confrontation", objectives: ["Broadcast truth"] },
      ],
      characterJourneys: [],
      milestones: [
        {
          id: "m_1",
          title: "Signal Confirmed",
          description: "Hear Tower Four",
          phaseId: "p_1",
          sequence: 1,
          requiredConditions: [],
          outcomes: ["Commitment"],
        },
      ],
      majorRevelations: ["Mentor recorded the pulse"],
      unresolvedPlotThreads: [],
      roadmap: [
        {
          id: ep1RoadmapId,
          sequence: 1,
          title: "The Bell",
          premise: "Mara intercepts the pulse.",
          objective: "Locate pulse",
          requiredSetup: [],
          expectedPayoff: "Voiceprint found",
          dependencies: [],
          focusCharacterIds: [],
          plotThreadIds: [],
          expectedCharacterDevelopment: "Doubt to focus",
          endingType: "reveal",
          estimatedDurationMinutes: 7,
          status: "planned",
        },
        {
          id: ep2RoadmapId,
          sequence: 2,
          title: "The Flood",
          premise: "Archive dive",
          objective: "Steal log",
          requiredSetup: ["Voiceprint"],
          expectedPayoff: "Seal discovered",
          dependencies: [ep1RoadmapId],
          focusCharacterIds: [],
          plotThreadIds: [],
          expectedCharacterDevelopment: "Accepts ally",
          endingType: "cliffhanger",
          estimatedDurationMinutes: 7,
          status: "planned",
        },
        {
          id: ep3RoadmapId,
          sequence: 3,
          title: "The Spire",
          premise: "Final broadcast",
          objective: "Expose tribunal",
          requiredSetup: ["Seal discovered"],
          expectedPayoff: "Tribunal falls",
          dependencies: [ep2RoadmapId],
          focusCharacterIds: [],
          plotThreadIds: [],
          expectedCharacterDevelopment: "Public reckoning",
          endingType: "emotional_resolution",
          estimatedDurationMinutes: 8,
          status: "planned",
        },
      ],
    };

    await harness.repos.storyArcs.replaceRoadmapItems(storyArcId, baseArcPlan.roadmap);
    harness.storyArcs.set(storyArcId, {
      id: storyArcId,
      universeId,
      name: baseArcPlan.name,
      synopsis: baseArcPlan.synopsis,
      plan: baseArcPlan,
      autoGenerationConfig: {
        enabled: false,
        approvalPolicy: "review_required",
        defaultFormat: "audio_drama",
        defaultDurationMinutes: 7,
        maxPendingDrafts: 1,
      },
      status: "approved",
      currentVersion: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const firstRoadmapRow = harness.roadmapItems[0];
    if (firstRoadmapRow) {
      harness.episodes.push({
        id: randomUUID(),
        universeId,
        storyArcId,
        roadmapItemId: firstRoadmapRow.id,
        type: "arc_dependent",
        title: "The Bell",
        synopsis: "Approved Episode 1",
        durationMinutes: 7,
        narrationWordsPerMinute: 145,
        format: "audio_drama",
        status: "approved",
        currentDraftVersion: 1,
        publishedVersionId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    const session = await harness.repos.creationSessions.create({
      userId,
      universeId,
      storyArcId,
      title: "Tide of Brass",
      stage: "story_director",
      mode: "story_director",
      briefSummary: creativeBriefSchema.parse({ premise: "Submerged harbor mystery" }),
    });

    await harness.repos.creationArtifacts.createRevision({
      sessionId: session.id,
      artifactType: "story_arc",
      status: "approved",
      source: "ai",
      title: "Story Arc: Tide of Brass",
      content: {
        ...baseArcPlan,
        storyArcId,
      },
    });
    await harness.repos.creationArtifacts.createRevision({
      sessionId: session.id,
      artifactType: "episode_roadmap",
      status: "approved",
      source: "ai",
      title: "Episode Roadmap: Tide of Brass",
      content: {
        storyArcId,
        arcName: baseArcPlan.name,
        items: baseArcPlan.roadmap,
      },
    });

    const expandMsg = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Expand the arc to 5 episodes to build more suspense before the finale.",
    });

    const chat = new DeterministicTestChatProvider();
    chat.queueStructuredResponse("director.creative-state-assessor.v1", {
      userGoal: "Expand story arc from 3 to 5 episodes",
      clarificationRequired: false,
      stageAdvancementAllowed: false,
      missingInformation: [],
      rejectedDirectionsDetected: [],
      establishedDecisionsDetected: [],
      recommendedAction: "restructure_arc",
      reasoning: "Expanding roadmap affects pacing and dependencies; propose plan first.",
    });

    const orchestrator = new CreativeDirectorOrchestrator({
      chatModel: chat,
      repos: harness.repos,
      uow: harness.uow,
      checkpointer: new MemorySaver() as unknown as PostgresSaver,
      queues: {},
      logger: createLogger({ service: "director-test", level: "silent" }),
    });

    // Phase A: Propose plan without mutating approved artifacts yet
    await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: expandMsg.message.id,
    });

    expect(harness.changePlans).toHaveLength(1);
    expect(harness.changePlans[0]?.status).toBe("proposed");
    const preApprovalRoadmap = await harness.repos.creationArtifacts.findLatestByType(
      session.id,
      "episode_roadmap",
    );
    expect((preApprovalRoadmap?.content["items"] as unknown[]).length).toBe(3);

    // Phase B: Creator approves the change plan -> executes structural expansion safely
    const approveMsg = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Approve the plan",
    });
    chat.queueStructuredResponse("director.creative-state-assessor.v1", {
      userGoal: "Approve pending arc restructure plan",
      clarificationRequired: false,
      stageAdvancementAllowed: false,
      missingInformation: [],
      rejectedDirectionsDetected: [],
      establishedDecisionsDetected: [],
      recommendedAction: "propose_change_plan",
      reasoning: "Executing creator-approved restructure plan.",
    });

    await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: approveMsg.message.id,
    });

    expect(harness.changePlans[0]?.status).toBe("executed");
    const postApprovalRoadmap = await harness.repos.creationArtifacts.findLatestByType(
      session.id,
      "episode_roadmap",
    );
    expect((postApprovalRoadmap?.content["items"] as unknown[]).length).toBe(5);
    expect(harness.dependencies.length).toBeGreaterThan(0);
  });

  it("explains story state and distinguishes established canon from unconfirmed proposals", async () => {
    const harness = createFullInMemoryHarness();
    const userId = randomUUID();
    const session = await harness.repos.creationSessions.create({
      userId,
      title: "Sunken Bells",
      stage: "arc_review",
      briefSummary: creativeBriefSchema.parse({ premise: "Flooded harbor mystery" }),
    });
    await harness.repos.creationArtifacts.createRevision({
      sessionId: session.id,
      artifactType: "story_arc",
      status: "in_review",
      source: "ai",
      title: "Story Arc: Sunken Bells",
      content: {
        name: "Sunken Bells",
        synopsis: "Expose tribunal sabotage",
        centralConflict: "Sabotage vs public truth",
        theme: "Truth beneath silence",
        tone: "Noir suspense",
        stakes: "Air supply failing",
        mainDramaticQuestion: "Can Mara expose the tribunal?",
        beginningState: "First bell rings",
        middleState: "Mentor betrayal revealed",
        endState: "Floodgates opened and tribunal indicted",
        phases: [
          { id: "p_1", name: "Act 1", sequence: 1, description: "Setup", objectives: ["Investigate"] },
        ],
        milestones: [
          {
            id: "m_1",
            title: "Midpoint",
            phaseId: "p_1",
            sequence: 1,
            description: "Secret exposed",
            requiredConditions: [],
            outcomes: ["Turn"],
          },
        ],
      },
    });
    await harness.repos.creationDecisions?.upsertDecision(session.id, {
      topic: "ending_direction",
      value: "Floodgates opened publicly",
      status: "user_approved",
      origin: "user",
      relatedSections: ["endState"],
    });
    await harness.repos.creationDecisions?.upsertDecision(session.id, {
      topic: "potential_subplot",
      value: "Smuggler syndicate alliance",
      status: "ai_proposed",
      origin: "ai",
      relatedSections: ["unresolvedPlotThreads"],
    });

    const explainMsg = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Explain the ending and what is canon right now.",
    });

    const chat = new DeterministicTestChatProvider();
    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "ask_explanation",
      confidence: 0.96,
      delegatedDimensions: [],
      rejectedSignals: [],
      summaryForUser: "Requesting grounded story explanation.",
    });
    chat.queueStructuredResponse("director.creative-state-assessor.v1", {
      userGoal: "Understand story ending and canon state",
      clarificationRequired: false,
      stageAdvancementAllowed: false,
      missingInformation: [],
      rejectedDirectionsDetected: [],
      establishedDecisionsDetected: [],
      recommendedAction: "explain_story",
      reasoning: "Explain canonical vs proposed story facts clearly.",
    });

    const orchestrator = new CreativeDirectorOrchestrator({
      chatModel: chat,
      repos: harness.repos,
      uow: harness.uow,
      checkpointer: new MemorySaver() as unknown as PostgresSaver,
      queues: {},
      logger: createLogger({ service: "director-test", level: "silent" }),
    });

    await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: explainMsg.message.id,
    });

    const assistant = harness.messages.find((m) => m.role === "assistant");
    expect(assistant?.content).toContain("Established Canon Facts");
    expect(assistant?.content).toContain("Floodgates opened publicly");
    expect(assistant?.content).toContain("Proposed / Unconfirmed Ideas");
    expect(assistant?.content).toContain("Smuggler syndicate alliance");
  });
});

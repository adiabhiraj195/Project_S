import { randomUUID } from "node:crypto";
import { MemorySaver } from "@langchain/langgraph";
import type { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import type { Queue } from "bullmq";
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
  GenerationRunEntity,
  RepositoryRegistry,
  StoryArcEntity,
  StoryChangePlanEntity,
  StoryDependencyEntity,
  UnitOfWork,
} from "@story-engine/domain";
import { createLogger } from "@story-engine/shared";
import { CreativeDirectorOrchestrator } from "../src/workflows/creative-director.js";

function createOrchestratorFormatHarness() {
  const sessions = new Map<string, CreationSessionEntity>();
  const messages: CreationMessageEntity[] = [];
  const artifacts: CreationArtifactEntity[] = [];
  const analytics: CreationAnalyticsEventEntity[] = [];
  const decisions: CreationDecisionEntity[] = [];
  const dependencies: StoryDependencyEntity[] = [];
  const changePlans: StoryChangePlanEntity[] = [];
  const universes = new Map<
    string,
    {
      id: string;
      ownerId: string;
      name: string;
      premise: string;
      tone: string;
      centralConflicts: string[];
      status: string;
    }
  >();
  const storyArcs = new Map<string, StoryArcEntity>();
  const roadmapItems: EpisodeRoadmapItemEntity[] = [];
  const episodes: EpisodeEntity[] = [];
  const characters: CharacterEntity[] = [];
  const generationRuns = new Map<string, GenerationRunEntity>();
  const queuedArcJobs: Array<{ name: string; data: unknown }> = [];
  const queuedEpisodeJobs: Array<{ name: string; data: unknown }> = [];

  const repos = {
    universes: {
      findById: (id: string) => Promise.resolve(universes.get(id) ?? null),
    },
    worldRules: { listByUniverse: () => Promise.resolve([]) },
    locations: { listByUniverse: () => Promise.resolve([]) },
    characters: { listAllByUniverse: () => Promise.resolve(characters) },
    relationships: {
      listByUniverse: () => Promise.resolve({ items: [], nextCursor: null, hasMore: false }),
    },
    storyArcs: {
      create: (input: Omit<StoryArcEntity, "id" | "createdAt" | "updatedAt"> & { id?: string }) => {
        const now = new Date();
        const arc: StoryArcEntity = {
          ...input,
          id: input.id ?? randomUUID(),
          createdAt: now,
          updatedAt: now,
        };
        storyArcs.set(arc.id, arc);
        return Promise.resolve(arc);
      },
      findById: (id: string) => Promise.resolve(storyArcs.get(id) ?? null),
      listByUniverse: (universeId: string) =>
        Promise.resolve({
          items: Array.from(storyArcs.values()).filter((a) => a.universeId === universeId),
          nextCursor: null,
          hasMore: false,
        }),
      updateWithVersion: (id: string, expectedVersion: number, data: Partial<StoryArcEntity>) => {
        const cur = storyArcs.get(id);
        if (!cur || cur.currentVersion !== expectedVersion) return Promise.resolve(null);
        const updated = { ...cur, ...data, updatedAt: new Date() };
        storyArcs.set(id, updated);
        return Promise.resolve(updated);
      },
      listRoadmapItems: (arcId: string) =>
        Promise.resolve(
          roadmapItems
            .filter((r) => r.storyArcId === arcId)
            .sort((a, b) => a.sequence - b.sequence),
        ),
      createVersion: () => Promise.resolve({} as never),
    },
    episodes: {
      create: (input: Omit<EpisodeEntity, "id" | "createdAt" | "updatedAt"> & { id?: string }) => {
        const now = new Date();
        const ep: EpisodeEntity = {
          ...input,
          id: input.id ?? randomUUID(),
          outputFormat: input.outputFormat ?? input.format,
          createdAt: now,
          updatedAt: now,
        };
        episodes.push(ep);
        return Promise.resolve(ep);
      },
      findById: (id: string) => Promise.resolve(episodes.find((e) => e.id === id) ?? null),
      listByUniverse: (universeId: string, opts?: { storyArcId?: string }) => {
        const items = episodes.filter(
          (e) =>
            e.universeId === universeId && (!opts?.storyArcId || e.storyArcId === opts.storyArcId),
        );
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
      markPreviousSuperseded: () => Promise.resolve(),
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
      listBySession: () => Promise.resolve([]),
    },
    creationDecisions: {
      listBySession: (sessionId: string) =>
        Promise.resolve(decisions.filter((d) => d.sessionId === sessionId)),
      upsertMany: () => Promise.resolve([]),
    },
    storyDependencies: {
      listBySession: (sessionId: string) =>
        Promise.resolve(dependencies.filter((d) => d.sessionId === sessionId)),
      upsertMany: () => Promise.resolve([]),
      markStaleForSource: () => Promise.resolve(),
    },
    storyChangePlans: {
      findPendingBySession: () => Promise.resolve(null),
      listBySession: () => Promise.resolve(changePlans),
      markPendingSuperseded: () => Promise.resolve(),
    },
    generationRuns: {
      create: (
        input: Omit<GenerationRunEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
      ) => {
        const now = new Date();
        const run: GenerationRunEntity = {
          ...input,
          id: input.id ?? randomUUID(),
          createdAt: now,
          updatedAt: now,
        };
        generationRuns.set(run.id, run);
        return Promise.resolve(run);
      },
      findById: (id: string) => Promise.resolve(generationRuns.get(id) ?? null),
      update: (id: string, data: Partial<GenerationRunEntity>) => {
        const cur = generationRuns.get(id);
        if (!cur) return Promise.resolve(null);
        const updated = { ...cur, ...data, updatedAt: new Date() };
        generationRuns.set(id, updated);
        return Promise.resolve(updated);
      },
    },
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
    universes,
    storyArcs,
    roadmapItems,
    episodes,
    queuedArcJobs,
    queuedEpisodeJobs,
    arcQueue: {
      add: (name: string, data: unknown) => {
        queuedArcJobs.push({ name, data });
        return Promise.resolve({ id: randomUUID() });
      },
    } as unknown as Queue,
    episodeQueue: {
      add: (name: string, data: unknown) => {
        queuedEpisodeJobs.push({ name, data });
        return Promise.resolve({ id: randomUUID() });
      },
    } as unknown as Queue,
  };
}

describe("Creative Director arc episode format prompting and per-arc persistence", () => {
  it("asks before approving Story Arc in chat when format is undecided, defaults reply 'default' to novel_prose, and persists it on the arc", async () => {
    const h = createOrchestratorFormatHarness();
    const userId = randomUUID();
    const universeId = randomUUID();
    const arcId = randomUUID();
    const arcRunId = randomUUID();
    const now = new Date();

    h.universes.set(universeId, {
      id: universeId,
      ownerId: userId,
      name: "Lantern Harbor",
      premise: "A flooded harbor city.",
      tone: "Moody mystery",
      centralConflicts: ["Sabotage"],
      status: "approved",
    });

    const plan: StoryArcPlan = {
      schemaVersion: 1,
      name: "Arc 1: High Tide",
      synopsis: "Floodgate conspiracy",
      theme: "Truth vs survival",
      tone: "Atmospheric noir",
      centralConflict: "Sabotaged floodgates threaten the harbor city.",
      stakes: "City inundation",
      mainDramaticQuestion: "Who cut the sea wall cables?",
      primaryAntagonists: ["GuildMaster"],
      secondaryAntagonists: [],
      beginningState: "First fracture",
      middleState: "Sluice betrayal",
      endState: "Floodgate held",
      phases: [
        { id: "phase_1", sequence: 1, name: "Setup", description: "Alarm", objectives: ["Investigate"] },
      ],
      characterJourneys: [],
      milestones: [],
      majorRevelations: [],
      unresolvedPlotThreads: [],
      roadmap: [
        {
          id: "rm_1",
          sequence: 1,
          title: "The Sluice Watch",
          premise: "First patrol",
          objective: "Inspect gate",
          requiredSetup: [],
          expectedPayoff: "Logbook found",
          dependencies: [],
          focusCharacterIds: [],
          plotThreadIds: [],
          expectedCharacterDevelopment: "Suspicion",
          endingType: "reveal",
          estimatedDurationMinutes: 7,
          status: "planned",
        },
      ],
    };

    h.storyArcs.set(arcId, {
      id: arcId,
      universeId,
      name: plan.name,
      synopsis: plan.synopsis,
      plan,
      autoGenerationConfig: {
        enabled: false,
        approvalPolicy: "review_required",
        defaultFormat: null,
        defaultDurationMinutes: 7,
        maxPendingDrafts: 1,
      },
      status: "draft",
      currentVersion: 1,
      createdAt: now,
      updatedAt: now,
    });

    await h.repos.generationRuns.create({
      id: arcRunId,
      userId,
      universeId,
      storyArcId: arcId,
      episodeId: null,
      workflowType: "arc",
      status: "awaiting_review",
      idempotencyKey: "arc-run-1",
      currentNode: "awaitReview",
      input: {},
      result: null,
      error: null,
      threadId: "t1",
      checkpointRef: null,
      promptVersion: "arc.v1",
      modelMetadata: {},
      usage: null,
      startedAt: now,
      completedAt: null,
    });

    const session = await h.repos.creationSessions.create({
      userId,
      universeId,
      storyArcId: arcId,
      activeGenerationRunId: arcRunId,
      stage: "arc_review",
      mode: "onboarding",
      title: "Lantern Harbor",
      briefSummary: creativeBriefSchema.parse({ premise: "Flooded harbor" }),
    });

    await h.repos.creationArtifacts.createRevision({
      sessionId: session.id,
      artifactType: "story_arc",
      status: "in_review",
      source: "ai",
      title: plan.name,
      content: { ...plan },
    });

    const chat = new DeterministicTestChatProvider();
    const orchestrator = new CreativeDirectorOrchestrator({
      chatModel: chat,
      repos: h.repos,
      uow: h.uow,
      checkpointer: new MemorySaver() as unknown as PostgresSaver,
      queues: { arc: h.arcQueue, episode: h.episodeQueue },
      logger: createLogger({ service: "worker-unit", level: "silent" }),
    });

    // Turn 1: User says "Approve" -> Creative Director asks which format to use before approving
    const approveMsg = await h.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Approve this story arc",
    });
    const askRes = await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: approveMsg.message.id,
    });

    expect(askRes.stage).toBe("arc_review");
    expect(h.queuedArcJobs).toHaveLength(0);
    const questionMsg = [...h.messages].reverse().find((m) => m.role === "assistant");
    expect(questionMsg?.messageType).toBe("question");
    expect(questionMsg?.content).toContain("Novel-style prose");
    const formatPrompt = questionMsg?.structuredPayload?.["formatPrompt"] as
      | {
          defaultFormat?: string;
        }
      | undefined;
    expect(formatPrompt?.defaultFormat).toBe("novel_prose");

    // Turn 2: User confirms default -> saves novel_prose on arc and dispatches arc resume
    const replyMsg = await h.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "default",
    });
    const finalRes = await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: replyMsg.message.id,
    });

    expect(finalRes.stage).toBe("arc_approval");
    expect(h.storyArcs.get(arcId)?.autoGenerationConfig.defaultFormat).toBe("novel_prose");
    expect(h.queuedArcJobs).toHaveLength(1);
  });

  it("asks once per arc in Story Director before generating episodes, remembers chosen format per arc, and asks fresh on a new arc", async () => {
    const h = createOrchestratorFormatHarness();
    const userId = randomUUID();
    const universeId = randomUUID();
    const arc1Id = randomUUID();
    const now = new Date();

    h.universes.set(universeId, {
      id: universeId,
      ownerId: userId,
      name: "Cinder Spire",
      premise: "Skyship intrigue.",
      tone: "Swashbuckling mystery",
      centralConflicts: ["Airship blockade"],
      status: "approved",
    });

    h.storyArcs.set(arc1Id, {
      id: arc1Id,
      universeId,
      name: "Arc 1: Cloudgate",
      synopsis: "Blockade run",
      plan: {},
      autoGenerationConfig: {
        enabled: false,
        approvalPolicy: "review_required",
        defaultFormat: null,
        defaultDurationMinutes: 7,
        maxPendingDrafts: 1,
      },
      status: "approved",
      currentVersion: 1,
      createdAt: now,
      updatedAt: now,
    });

    const session = await h.repos.creationSessions.create({
      userId,
      universeId,
      storyArcId: arc1Id,
      stage: "story_director",
      mode: "story_director",
      title: "Cinder Spire",
      briefSummary: creativeBriefSchema.parse({ premise: "Skyship intrigue" }),
    });

    const chat = new DeterministicTestChatProvider();
    const orchestrator = new CreativeDirectorOrchestrator({
      chatModel: chat,
      repos: h.repos,
      uow: h.uow,
      checkpointer: new MemorySaver() as unknown as PostgresSaver,
      queues: { arc: h.arcQueue, episode: h.episodeQueue },
      logger: createLogger({ service: "worker-unit", level: "silent" }),
    });

    // 1. Arc 1 Ep 1 request without format -> asks first (no episode created yet)
    chat.queueStructuredResponse("director.story-director.v1", {
      reply: "Preparing Episode 1.",
      actionType: "create_next_episode",
      focusCharacterNamesOrIds: [],
      episodePrompt: "Launch through the blockade.",
    });
    const m1 = await h.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Create the next episode",
    });
    const r1 = await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: m1.message.id,
    });
    expect(r1.stage).toBe("story_director");
    expect(h.episodes).toHaveLength(0);
    expect(h.queuedEpisodeJobs).toHaveLength(0);

    // 2. Reply "Screenplay" -> creates Ep 1 as screenplay & saves defaultFormat on Arc 1
    const m2 = await h.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Screenplay",
    });
    const r2 = await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: m2.message.id,
    });
    expect(r2.stage).toBe("episode_building");
    expect(h.episodes).toHaveLength(1);
    expect(h.episodes[0]?.format).toBe("screenplay");
    expect(h.storyArcs.get(arc1Id)?.autoGenerationConfig.defaultFormat).toBe("screenplay");
    expect(h.queuedEpisodeJobs).toHaveLength(1);

    // Return session to story_director after Ep 1 completion
    const curSess1 = await h.repos.creationSessions.findById(session.id);
    if (!curSess1) throw new Error("Missing session");
    await h.repos.creationSessions.update(
      session.id,
      { stage: "story_director", episodeId: null, activeGenerationRunId: null },
      curSess1.version,
    );

    // 3. Arc 1 Ep 2 request without format -> remembers "screenplay" without re-asking!
    chat.queueStructuredResponse("director.story-director.v1", {
      reply: "Starting Episode 2.",
      actionType: "create_next_episode",
      focusCharacterNamesOrIds: [],
      episodePrompt: "Board the flagship.",
    });
    const m3 = await h.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Create the next episode",
    });
    const r3 = await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: m3.message.id,
    });
    expect(r3.stage).toBe("episode_building");
    expect(h.episodes).toHaveLength(2);
    expect(h.episodes[1]?.format).toBe("screenplay");
    expect(h.queuedEpisodeJobs).toHaveLength(2);

    // Return to story_director and start Arc 2
    const curSess2 = await h.repos.creationSessions.findById(session.id);
    if (!curSess2) throw new Error("Missing session");
    await h.repos.creationSessions.update(
      session.id,
      { stage: "story_director", episodeId: null, activeGenerationRunId: null },
      curSess2.version,
    );

    // 4. Start Arc 2 -> new arc starts with defaultFormat: null
    chat.queueStructuredResponse("director.story-director.v1", {
      reply: "Planning Arc 2.",
      actionType: "start_new_arc",
      focusCharacterNamesOrIds: [],
      arcConcept: "Expedition to the sunken spire.",
    });
    const m4 = await h.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Start a new arc about the sunken spire",
    });
    await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: m4.message.id,
    });

    const updatedSession = await h.repos.creationSessions.findById(session.id);
    const arc2Id = updatedSession?.storyArcId;
    if (!updatedSession || !arc2Id) throw new Error("Missing Arc 2 session state");
    expect(arc2Id).not.toBe(arc1Id);
    const arc2 = h.storyArcs.get(arc2Id);
    if (!arc2) throw new Error("Missing Arc 2 entity");
    expect(arc2.autoGenerationConfig.defaultFormat).toBeNull();

    // Simulate Arc 2 becoming approved and entering story_director
    await h.repos.storyArcs.updateWithVersion(arc2Id, arc2.currentVersion, { status: "approved" });
    await h.repos.creationSessions.update(
      session.id,
      { stage: "story_director", activeGenerationRunId: null },
      updatedSession.version,
    );

    // 5. Request Episode in Arc 2 -> asks again instead of reusing Arc 1's screenplay!
    chat.queueStructuredResponse("director.story-director.v1", {
      reply: "Preparing Arc 2 Ep 1.",
      actionType: "create_next_episode",
      focusCharacterNamesOrIds: [],
      episodePrompt: "Descend to the spire.",
    });
    const m5 = await h.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Create the next episode",
    });
    const r5 = await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: m5.message.id,
    });
    expect(r5.stage).toBe("story_director");
    expect(h.episodes).toHaveLength(2);

    // 6. Reply "yes" -> defaults Arc 2 to "novel_prose" and remembers it on Arc 2
    const m6 = await h.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "yes",
    });
    const r6 = await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: m6.message.id,
    });
    expect(r6.stage).toBe("episode_building");
    expect(h.episodes).toHaveLength(3);
    expect(h.episodes[2]?.format).toBe("novel_prose");
    expect(h.episodes[2]?.storyArcId).toBe(arc2Id);
    expect(h.storyArcs.get(arc2Id)?.autoGenerationConfig.defaultFormat).toBe("novel_prose");
  });
});

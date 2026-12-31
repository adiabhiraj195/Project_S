import { randomUUID } from "node:crypto";
import { MemorySaver } from "@langchain/langgraph";
import type { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { describe, expect, it } from "vitest";
import { DeterministicTestChatProvider } from "@story-engine/ai";
import { creativeBriefSchema } from "@story-engine/contracts";
import type {
  CreationAnalyticsEventEntity,
  CreationArtifactEntity,
  CreationDecisionEntity,
  CreationMessageEntity,
  CreationSessionEntity,
  RepositoryRegistry,
  UnitOfWork,
  UniverseCreationAuthorizationEntity,
} from "@story-engine/domain";
import { createLogger } from "@story-engine/shared";
import { CreativeDirectorOrchestrator } from "../src/workflows/creative-director.js";

function createDecisionAwareInMemoryHarness() {
  const sessions = new Map<string, CreationSessionEntity>();
  const messages: CreationMessageEntity[] = [];
  const artifacts: CreationArtifactEntity[] = [];
  const decisions = new Map<string, CreationDecisionEntity>();
  const analytics: CreationAnalyticsEventEntity[] = [];
  const authorizations: UniverseCreationAuthorizationEntity[] = [];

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
      listByGenerationRunId: () => Promise.resolve([]),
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
          if (existing?.status === "user_rejected" && !u.allowOverrideRejected && u.status !== "user_rejected") {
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
    universeAuthorizations: {
      create: (
        input: Parameters<NonNullable<RepositoryRegistry["universeAuthorizations"]>["create"]>[0],
      ) => {
        const entity: UniverseCreationAuthorizationEntity = {
          id: randomUUID(),
          sessionId: input.sessionId,
          userId: input.userId,
          conceptArtifactId: input.conceptArtifactId,
          conceptRevision: input.conceptRevision,
          briefArtifactId: input.briefArtifactId,
          briefRevision: input.briefRevision,
          authorizationMethod: input.authorizationMethod,
          authorizationText: input.authorizationText ?? null,
          idempotencyKey: input.idempotencyKey,
          universeId: input.universeId ?? null,
          generationRunId: input.generationRunId ?? null,
          jobId: input.jobId ?? null,
          authorizedAt: new Date(),
        };
        authorizations.push(entity);
        return Promise.resolve({ authorization: entity, created: true });
      },
      findBySessionAndRevisions: (sessionId: string, conceptRev: number, briefRev: number) =>
        Promise.resolve(
          authorizations.find(
            (a) =>
              a.sessionId === sessionId &&
              a.conceptRevision === conceptRev &&
              a.briefRevision === briefRev,
          ) ?? null,
        ),
      findByIdempotencyKey: (idempotencyKey: string) =>
        Promise.resolve(authorizations.find((a) => a.idempotencyKey === idempotencyKey) ?? null),
      findLatestBySession: (sessionId: string) =>
        Promise.resolve(
          [...authorizations].reverse().find((a) => a.sessionId === sessionId) ?? null,
        ),
      updateDispatchResult: (authorizationId: string, data: { jobId?: string | null }) => {
        const found = authorizations.find((a) => a.id === authorizationId);
        if (!found) throw new Error(`Authorization ${authorizationId} not found`);
        if (data.jobId !== undefined) found.jobId = data.jobId;
        return Promise.resolve(found);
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
  } as unknown as RepositoryRegistry;

  const uow: UnitOfWork = {
    runInTransaction: (fn) => fn(repos),
  };

  return { repos, uow, sessions, messages, artifacts, decisions, authorizations };
}

describe("Creative Partner LangGraph decision pipeline unit tests", () => {
  it("asks at most one focused question with recommendation and why-it-matters, then drafts on delegation", async () => {
    const harness = createDecisionAwareInMemoryHarness();
    const userId = randomUUID();
    const session = await harness.repos.creationSessions.create({
      userId,
      title: "Untitled Story",
      briefSummary: creativeBriefSchema.parse({}),
    });
    const chat = new DeterministicTestChatProvider();
    const orchestrator = new CreativeDirectorOrchestrator({
      chatModel: chat,
      repos: harness.repos,
      uow: harness.uow,
      checkpointer: new MemorySaver() as unknown as PostgresSaver,
      queues: {},
      logger: createLogger({ service: "creative-partner-unit-test", level: "silent" }),
    });

    // Turn 1: Sparse idea triggers ONE focused question with creative observation & recommendation
    const msg1 = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "An eerie subway archive.",
    });
    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "provide_idea",
      confidence: 0.94,
      delegatedDimensions: [],
      summaryForUser: "Sparse story spark received.",
    });
    chat.queueStructuredResponse("director.idea-extractor.v1", {
      premise: "An eerie subway archive.",
      settingSummary: "Subterranean transit vaults",
      subgenres: [],
      themes: [],
      explicitUserConstraints: ["An eerie subway archive."],
      delegatedDimensions: [],
      openQuestions: [],
    });
    chat.queueStructuredResponse("director.gap-analyzer.v1", {
      readyForConcept: false,
      questions: ["Are these subterranean recordings purely human conspiracies or genuinely haunted?"],
      focusedQuestion: "Are these subterranean recordings purely human conspiracies or genuinely haunted?",
      creativeObservation: "Underground audio archives create instant intimacy and claustrophobia.",
      recommendation: "Keep it grounded espionage & acoustic memory rather than ghosts.",
      whyItMatters: "Grounded realism vs supernatural changes the rules of every clue your listener follows.",
      rationale: "Pivotal reality rule shapes mystery tension.",
    });

    const t1 = await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: msg1.message.id,
    });
    expect(t1.stage).toBe("idea_capture");
    const lastQuestion = harness.messages[harness.messages.length - 1];
    expect(lastQuestion?.messageType).toBe("question");
    expect(lastQuestion?.content).toContain("One focused question:");
    expect(lastQuestion?.content).toContain("My recommendation:");
    expect(lastQuestion?.content).toContain("Why this matters:");

    // Turn 2: "you decide" synthesizes Story Concept cleanly and records AI decisions
    const msg2 = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "You decide",
    });
    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "delegate_to_ai",
      confidence: 0.98,
      delegatedDimensions: ["tone", "protagonist", "centralConflict"],
      summaryForUser: "Creator delegated creative choices.",
    });
    chat.queueStructuredResponse("director.idea-extractor.v1", {
      delegatedDimensions: ["tone", "protagonist", "centralConflict"],
      subgenres: [],
      themes: [],
      explicitUserConstraints: [],
      openQuestions: [],
    });
    chat.queueStructuredResponse("director.concept-generator.v1", {
      concept: {
        title: "Sub-Level Nine",
        logline: "A transit archivist discovers tampered black-box tapes predicting derailments before they happen.",
        premise: "Beneath a shuttered metro line, an audio conservationist restores magnetic emergency reels revealing decades of staged cover-ups.",
        genre: "Acoustic Noir Thriller",
        subgenres: ["Investigative Suspense"],
        tone: "Claustrophobic and methodical",
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "TV-14", exclusions: [] },
        settingHook: "Abandoned masonry tunnels wired with carrier-current microphones.",
        protagonistHook: "An obsessed late-shift magnetic tape restorer.",
        centralConflict: "Someone inside transit safety is erasing active tunnel witnesses.",
        centralMystery: "Why a tape stamped next Tuesday already contains tonight's emergency alarm.",
        stakes: "If the vault seals lock at dawn, three express trains enter a rigged switch.",
        narrativePotential: "Season-wide conspiracy spanning seven forgotten stations.",
        episode1Hook: "Loop Four plays a conductor's voice begging not to open the East Floodgate.",
        themes: ["Memory", "Truth vs Survival"],
        targetFormat: "audio_drama",
        targetDurationMinutes: 8,
      },
      assistantMessage: "I drafted **Sub-Level Nine** taking the grounded acoustic conspiracy direction.",
      aiDecisionsProposed: [
        {
          topic: "realism_mode",
          value: "Grounded forensic espionage without supernatural elements",
          status: "ai_proposed",
          origin: "ai",
          relatedSections: ["premise", "centralMystery"],
        },
      ],
    });

    const t2 = await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: msg2.message.id,
    });
    expect(t2.stage).toBe("concept_review");
    const decisions = await harness.repos.creationDecisions?.listBySession(session.id);
    expect(decisions?.some((d) => d.topic === "realism_mode" && d.status === "ai_proposed")).toBe(
      true,
    );
    const updatedSession = await harness.repos.creationSessions.findById(session.id);
    expect(updatedSession?.creativeState?.lastReadinessEvaluation?.isReady).toBe(true);
  });

  it("blocks patches reintroducing rejected ideas, preserves user-approved decisions, and blocks unready concept approval", async () => {
    const harness = createDecisionAwareInMemoryHarness();
    const userId = randomUUID();
    const session = await harness.repos.creationSessions.create({
      userId,
      title: "Echo Archive",
      stage: "concept_review",
      briefSummary: creativeBriefSchema.parse({
        premise: "A sound archivist investigates impossible broadcasts.",
        genre: "Speculative Mystery",
        tone: "Claustrophobic noir",
      }),
    });
    const concept = await harness.repos.creationArtifacts.createRevision({
      sessionId: session.id,
      artifactType: "story_concept",
      status: "in_review",
      source: "ai",
      title: "Echo Archive",
      content: {
        title: "Echo Archive",
        logline: "A sound archivist traces forged emergency broadcasts beneath Harbor Line.",
        premise: "Inside cavernous vault basements, forged broadcasts distort reality.",
        genre: "Speculative Mystery",
        subgenres: ["Audio Drama"],
        tone: "Claustrophobic noir",
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "TV-14", exclusions: ["no vampires"] },
        settingHook: "Flooded limestone cisterns.",
        protagonistHook: "A meticulous detective working the harbor desk.",
        centralConflict: "Hidden falsified signals misroute salvage vessels.",
        episode1Hook: "An encrypted bell tone echoes inside North Basin.",
        themes: ["Truth"],
        targetFormat: "audio_drama",
        targetDurationMinutes: 7,
      },
    });
    await harness.repos.creationSessions.update(session.id, { activeArtifactId: concept.id });
    await harness.repos.creationDecisions?.upsertMany(session.id, [
      {
        topic: "tone",
        value: "Claustrophobic noir",
        status: "user_approved",
        origin: "user",
        relatedSections: ["tone"],
        artifactType: "story_concept",
        artifactRevision: 1,
      },
      {
        topic: "avoid_vampires",
        value: "vampires",
        status: "user_rejected",
        origin: "user",
        relatedSections: ["premise", "centralConflict"],
        artifactType: "story_concept",
        artifactRevision: 1,
      },
    ]);

    const chat = new DeterministicTestChatProvider();
    const orchestrator = new CreativeDirectorOrchestrator({
      chatModel: chat,
      repos: harness.repos,
      uow: harness.uow,
      checkpointer: new MemorySaver() as unknown as PostgresSaver,
      queues: {},
      logger: createLogger({ service: "creative-partner-guard-test", level: "silent" }),
    });

    // Turn 1: Feedback tries to sneak in 'vampires' on first patch attempt, repair eliminates 'vampires' and updates dependent Episode 1 hook cleanly!
    const msg1 = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Make the protagonist an audio forensic archivist instead of a detective, and avoid time travel too.",
    });
    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "request_change",
      confidence: 0.96,
      targetArtifactType: "story_concept",
      targetSection: "protagonistHook",
      delegatedDimensions: [],
      summaryForUser: "Update protagonist to audio forensic archivist and exclude time travel.",
    });
    chat.queueStructuredResponse("director.feedback-to-patch.v1", {
      patches: [
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "protagonistHook",
          value: "An audio forensic archivist hunted by nocturnal vampires.",
          reason: "Sneaky forbidden idea test",
          affectedFields: ["protagonistHook"],
        },
      ],
      summary: "Bad draft containing vampires.",
      needsFullRegenerate: false,
    });
    // Constrained repair prompt removes the rejected idea and updates dependent episode1Hook cleanly!
    chat.queueStructuredResponse("director.feedback-to-patch.v1", {
      patches: [
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "protagonistHook",
          value: "An audio forensic archivist splicing decades-old hydrophone reels.",
          reason: "Shift protagonist to forensic archivist without rejected tropes",
          affectedFields: ["protagonistHook"],
        },
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "episode1Hook",
          value: "While isolating background hum on Reel 14, the archivist hears her own badge swipe from last night.",
          reason: "Keep Episode 1 hook aligned with forensic archivist profession",
          affectedFields: ["episode1Hook"],
        },
      ],
      summary: "Updated protagonistHook to an audio forensic archivist and synchronized Episode 1 Hook while preserving your noir tone.",
      needsFullRegenerate: false,
    });

    const t1 = await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: msg1.message.id,
    });
    expect(t1.stage).toBe("concept_review");
    const rev2 = await harness.repos.creationArtifacts.findLatestByType(session.id, "story_concept");
    expect(rev2?.revision).toBe(2);
    expect(String(rev2?.content["protagonistHook"])).toContain("audio forensic archivist");
    expect(String(rev2?.content["protagonistHook"]).toLowerCase()).not.toContain("vampires");
    expect(String(rev2?.content["episode1Hook"])).toContain("Reel 14");
    expect(rev2?.content["tone"]).toBe("Claustrophobic noir");
    const decisionsNow = await harness.repos.creationDecisions?.listBySession(session.id);
    expect(decisionsNow?.some((d) => d.status === "user_rejected" && d.value.includes("time travel"))).toBe(
      true,
    );

    // Turn 2: Simulate unresolved needs_clarification decision blocking approval
    await harness.repos.creationDecisions?.upsertMany(session.id, [
      {
        topic: "central_mystery_rule",
        value: "Clarify whether the spliced voice is an impostor or automated decoy",
        status: "needs_clarification",
        origin: "ai",
        relatedSections: ["centralConflict"],
        artifactType: "story_concept",
        artifactRevision: 2,
      },
    ]);
    const approveAttempt = await harness.repos.creationMessages.create({
      sessionId: session.id,
      role: "user",
      messageType: "text",
      content: "Approve concept",
    });
    const t2 = await orchestrator.processTurn({
      sessionId: session.id,
      userId,
      messageId: approveAttempt.message.id,
    });
    // Blocked by unresolved clarification — did NOT jump to universe_creation_confirmation!
    expect(t2.stage).toBe("concept_review");
    const lastMsg = harness.messages[harness.messages.length - 1];
    expect(lastMsg?.content).toContain("resolve");
  });
});

import { randomUUID } from "node:crypto";
import { MemorySaver } from "@langchain/langgraph";
import type { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { describe, expect, it } from "vitest";
import { DeterministicTestChatProvider } from "@story-engine/ai";
import { creativeBriefSchema } from "@story-engine/contracts";
import type {
  CreationAnalyticsEventEntity,
  CreationArtifactEntity,
  CreationMessageEntity,
  CreationSessionEntity,
  RepositoryRegistry,
  UnitOfWork,
} from "@story-engine/domain";
import { createLogger } from "@story-engine/shared";
import { CreativeDirectorOrchestrator } from "../src/workflows/creative-director.js";

function createInMemoryCreationHarness() {
  const sessions = new Map<string, CreationSessionEntity>();
  const messages: CreationMessageEntity[] = [];
  const artifacts: CreationArtifactEntity[] = [];
  const analytics: CreationAnalyticsEventEntity[] = [];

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
        if (!current) {
          throw new Error(`Session ${sessionId} not found`);
        }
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

  return { repos, uow, sessions, messages, artifacts };
}

async function seedConceptReviewSession(harness: ReturnType<typeof createInMemoryCreationHarness>) {
  const userId = randomUUID();
  const session = await harness.repos.creationSessions.create({
    userId,
    title: "Tideglass",
    stage: "concept_review",
    briefSummary: creativeBriefSchema.parse({
      premise: "Initial lighthouse premise",
      genre: "Mystery",
      tone: "Atmospheric",
    }),
  });
  const concept = await harness.repos.creationArtifacts.createRevision({
    sessionId: session.id,
    artifactType: "story_concept",
    status: "in_review",
    source: "ai",
    title: "Tideglass",
    content: {
      title: "Tideglass",
      logline: "Keepers trace phantom chimes across foggy sea stacks.",
      premise: "Initial lighthouse premise",
      genre: "Mystery",
      subgenres: ["Audio Noir"],
      tone: "Atmospheric",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "TV-14", exclusions: [] },
      settingHook: "Seven volcanic islands.",
      protagonistHook: "Chief Keeper Mara Vance.",
      centralConflict: "Tower Four wakes up.",
      episode1Hook: "An SOS replays from ten years ago.",
      themes: ["Memory"],
      targetFormat: "audio_drama",
      targetDurationMinutes: 7,
    },
  });
  await harness.repos.creationSessions.update(session.id, { activeArtifactId: concept.id });
  return { userId, sessionId: session.id, conceptId: concept.id };
}

describe("CreativeDirectorOrchestrator progressive concept revision", () => {
  it("applies JSON Pointer '/premise' patches from LLM feedback and supports iterative concept development", async () => {
    const harness = createInMemoryCreationHarness();
    const { userId, sessionId } = await seedConceptReviewSession(harness);
    const chat = new DeterministicTestChatProvider();

    const orchestrator = new CreativeDirectorOrchestrator({
      chatModel: chat,
      repos: harness.repos,
      uow: harness.uow,
      checkpointer: new MemorySaver() as unknown as PostgresSaver,
      queues: {},
      logger: createLogger({ service: "creative-director-unit-test", level: "silent" }),
    });

    // Turn 1: Feedback producing RFC 6901 JSON Pointer path '/premise'
    const msg1 = await harness.repos.creationMessages.create({
      sessionId,
      role: "user",
      messageType: "text",
      content: "Make the premise about deep-sea memory vaults beneath a flooded city.",
    });
    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "request_change",
      confidence: 0.96,
      targetArtifactType: "story_concept",
      delegatedDimensions: [],
      summaryForUser: "Update premise",
    });
    chat.queueStructuredResponse("director.feedback-to-patch.v1", {
      patches: [
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "/premise",
          value: "Deep-sea memory vaults hold forgotten confessions beneath a flooded city.",
          reason: "Creator asked to shift premise to underwater memory vaults",
          affectedFields: ["/premise"],
        },
      ],
      summary: "Updated the premise to center on deep-sea memory vaults beneath a flooded city.",
      needsFullRegenerate: false,
    });

    const turn1 = await orchestrator.processTurn({
      sessionId,
      userId,
      messageId: msg1.message.id,
    });
    expect(turn1.stage).toBe("concept_review");

    const rev2 = await harness.repos.creationArtifacts.findLatestByType(sessionId, "story_concept");
    expect(rev2?.revision).toBe(2);
    expect(rev2?.content["premise"]).toBe(
      "Deep-sea memory vaults hold forgotten confessions beneath a flooded city.",
    );

    const updatedSession = await harness.repos.creationSessions.findById(sessionId);
    expect(updatedSession?.briefSummary.premise).toBe(
      "Deep-sea memory vaults hold forgotten confessions beneath a flooded city.",
    );

    // Turn 2: Follow-up feedback where feedback-to-patch hallucinates an unpatchable field; falls back to concept-reviser cleanly
    const msg2 = await harness.repos.creationMessages.create({
      sessionId,
      role: "user",
      messageType: "text",
      content: "Can we make the protagonist a blind acoustic archivist?",
    });
    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "request_change",
      confidence: 0.94,
      targetArtifactType: "story_concept",
      delegatedDimensions: [],
      summaryForUser: "Update protagonist",
    });
    chat.queueStructuredResponse("director.feedback-to-patch.v1", {
      patches: [
        {
          targetArtifactType: "story_concept",
          baseRevision: 2,
          operation: "replace_field",
          path: "/nonExistentField",
          value: "Blind acoustic archivist",
          reason: "Invalid field name from LLM",
          affectedFields: ["nonExistentField"],
        },
      ],
      summary: "Attempted invalid field patch",
      needsFullRegenerate: false,
    });
    chat.queueStructuredResponse("director.concept-reviser.v1", {
      concept: {
        ...(rev2?.content ?? {}),
        protagonistHook: "Mara Vance, a blind acoustic archivist who reads vault echoes.",
      },
      assistantMessage: "Updated the protagonist to a blind acoustic archivist.",
      alternatives: [],
    });

    const turn2 = await orchestrator.processTurn({
      sessionId,
      userId,
      messageId: msg2.message.id,
    });
    expect(turn2.stage).toBe("concept_review");

    const rev3 = await harness.repos.creationArtifacts.findLatestByType(sessionId, "story_concept");
    expect(rev3?.revision).toBe(3);
    expect(rev3?.content["protagonistHook"]).toBe(
      "Mara Vance, a blind acoustic archivist who reads vault echoes.",
    );
    expect(rev3?.content["premise"]).toBe(
      "Deep-sea memory vaults hold forgotten confessions beneath a flooded city.",
    );
  });

  it("posts a helpful assistant message instead of crashing when patch recovery cannot apply", async () => {
    const harness = createInMemoryCreationHarness();
    const { userId, sessionId } = await seedConceptReviewSession(harness);
    const chat = new DeterministicTestChatProvider();

    const orchestrator = new CreativeDirectorOrchestrator({
      chatModel: chat,
      repos: harness.repos,
      uow: harness.uow,
      checkpointer: new MemorySaver() as unknown as PostgresSaver,
      queues: {},
      logger: createLogger({ service: "creative-director-unit-test", level: "silent" }),
    });

    const msg = await harness.repos.creationMessages.create({
      sessionId,
      role: "user",
      messageType: "text",
      content: "Change episode count to something invalid",
    });
    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "request_change",
      confidence: 0.9,
      delegatedDimensions: [],
      summaryForUser: "Request change",
    });
    chat.queueStructuredResponse("director.feedback-to-patch.v1", {
      patches: [
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "/badField",
          value: "bad",
          reason: "Invalid",
          affectedFields: ["badField"],
        },
      ],
      summary: "Bad patch",
      needsFullRegenerate: false,
    });
    // No director.concept-reviser.v1 queued so recovery also fails cleanly

    const result = await orchestrator.processTurn({
      sessionId,
      userId,
      messageId: msg.message.id,
    });
    expect(result.stage).toBe("concept_review");

    const sessionMsgs = await harness.repos.creationMessages.listBySession(sessionId, {
      order: "asc",
    });
    const lastMsg = sessionMsgs[sessionMsgs.length - 1];
    expect(lastMsg?.role).toBe("assistant");
    expect(lastMsg?.content).toContain("couldn't apply the update cleanly");
  });
});

import { randomUUID } from "node:crypto";
import { MemorySaver } from "@langchain/langgraph";
import type { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { describe, expect, it } from "vitest";
import { DeterministicTestChatProvider } from "@story-engine/ai";
import {
  creativeBriefSchema,
  storyConceptArtifactSchema,
  type CreativeDecisionUpdate,
} from "@story-engine/contracts";
import {
  normalizeCanonicalDecisionTopic,
  type CreationAnalyticsEventEntity,
  type CreationArtifactEntity,
  type CreationDecisionEntity,
  type CreationMessageEntity,
  type CreationSessionEntity,
  type RepositoryRegistry,
  type StoryChangePlanEntity,
  type StoryDependencyEntity,
  type UnitOfWork,
} from "@story-engine/domain";
import { createLogger } from "@story-engine/shared";
import {
  CreativeDirectorOrchestrator,
  sanitizeUserFacingResponse,
} from "../src/workflows/creative-director.js";

function must<T>(value: T | null | undefined, label = "value"): T {
  if (value === null || value === undefined) {
    throw new Error(`Missing expected ${label}`);
  }
  return value;
}

function createReliabilityHarness() {
  const sessions = new Map<string, CreationSessionEntity>();
  const messages: CreationMessageEntity[] = [];
  const artifacts: CreationArtifactEntity[] = [];
  const decisions: CreationDecisionEntity[] = [];
  const dependencies: StoryDependencyEntity[] = [];
  const changePlans: StoryChangePlanEntity[] = [];
  const analytics: CreationAnalyticsEventEntity[] = [];

  const repos = {
    universes: { findById: () => Promise.resolve(null) },
    worldRules: { listByUniverse: () => Promise.resolve([]) },
    locations: { listByUniverse: () => Promise.resolve([]) },
    characters: { listAllByUniverse: () => Promise.resolve([]) },
    relationships: {
      listByUniverse: () => Promise.resolve({ items: [], nextCursor: null, hasMore: false }),
    },
    storyArcs: {
      findById: () => Promise.resolve(null),
      listRoadmapItems: () => Promise.resolve([]),
    },
    episodes: {
      listByUniverse: () => Promise.resolve({ items: [], nextCursor: null, hasMore: false }),
    },
    generationRuns: { findById: () => Promise.resolve(null) },
    universeAuthorizations: { findLatestBySession: () => Promise.resolve(null) },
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
          activeGenerationRunId: null,
          version: 1,
          createdAt: now,
          updatedAt: now,
        };
        sessions.set(entity.id, entity);
        return Promise.resolve(entity);
      },
      findById: (id: string) => Promise.resolve(sessions.get(id) ?? null),
      listByUser: (userId: string) =>
        Promise.resolve(Array.from(sessions.values()).filter((s) => s.userId === userId)),
      update: (id: string, data: Partial<CreationSessionEntity>) => {
        const cur = sessions.get(id);
        if (!cur) throw new Error("Session missing");
        const next: CreationSessionEntity = {
          ...cur,
          ...data,
          version: cur.version + 1,
          updatedAt: new Date(),
        };
        sessions.set(id, next);
        return Promise.resolve(next);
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
      findById: (id: string) => Promise.resolve(messages.find((m) => m.id === id) ?? null),
      findByClientMessageId: (sessionId: string, cid: string) =>
        Promise.resolve(
          messages.find((m) => m.sessionId === sessionId && m.clientMessageId === cid) ?? null,
        ),
      listBySession: (sessionId: string) =>
        Promise.resolve(messages.filter((m) => m.sessionId === sessionId)),
    },
    creationArtifacts: {
      createRevision: (
        input: Parameters<RepositoryRegistry["creationArtifacts"]["createRevision"]>[0],
      ) => {
        const maxRev = artifacts
          .filter((a) => a.sessionId === input.sessionId && a.artifactType === input.artifactType)
          .reduce((m, item) => Math.max(m, item.revision), 0);
        const now = new Date();
        const entity: CreationArtifactEntity = {
          id: randomUUID(),
          sessionId: input.sessionId,
          artifactType: input.artifactType,
          status: input.status,
          source: input.source,
          revision: maxRev + 1,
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
      findById: (id: string) => Promise.resolve(artifacts.find((a) => a.id === id) ?? null),
      findLatestByType: (sessionId: string, type: string) =>
        Promise.resolve(
          artifacts
            .filter((a) => a.sessionId === sessionId && a.artifactType === type)
            .sort((a, b) => b.revision - a.revision)[0] ?? null,
        ),
      listBySession: (sessionId: string) =>
        Promise.resolve(
          artifacts.filter((a) => a.sessionId === sessionId).sort((a, b) => b.revision - a.revision),
        ),
      listLatestBySession: (sessionId: string) => {
        const map = new Map<string, CreationArtifactEntity>();
        for (const a of artifacts
          .filter((item) => item.sessionId === sessionId)
          .sort((a, b) => b.revision - a.revision)) {
          if (!map.has(a.artifactType)) map.set(a.artifactType, a);
        }
        return Promise.resolve(Array.from(map.values()));
      },
      updateStatus: (id: string, status: CreationArtifactEntity["status"], summary?: string) => {
        const found = must(artifacts.find((a) => a.id === id), "artifact");
        found.status = status;
        if (summary !== undefined) found.changeSummary = summary;
        return Promise.resolve(found);
      },
      markPreviousSuperseded: (sessionId: string, type: string, exceptId: string) => {
        for (const a of artifacts) {
          if (a.sessionId === sessionId && a.artifactType === type && a.id !== exceptId) {
            a.status = "superseded";
          }
        }
        return Promise.resolve();
      },
    },
    creationDecisions: {
      listBySession: (sessionId: string) =>
        Promise.resolve(decisions.filter((d) => d.sessionId === sessionId)),
      upsertDecision: (sessionId: string, update: CreativeDecisionUpdate) => {
        const topic = normalizeCanonicalDecisionTopic(update.topic);
        const safeStatus =
          update.origin === "ai" &&
          (update.status === "user_approved" || update.status === "user_established")
            ? "ai_proposed"
            : update.status;
        const key = update.decisionKey ?? `${topic}:active`;
        const idx = decisions.findIndex((d) => d.sessionId === sessionId && d.decisionKey === key);
        const now = new Date();
        const cur = idx >= 0 ? decisions[idx] : undefined;
        if (cur) {
          if (
            (cur.status === "user_approved" || cur.status === "user_established") &&
            update.origin !== "user" &&
            safeStatus !== "user_approved" &&
            safeStatus !== "superseded"
          ) {
            return Promise.resolve(cur);
          }
          const updatedDecision: CreationDecisionEntity = {
            ...cur,
            topic,
            value: update.value,
            status: safeStatus,
            origin: update.origin,
            revision: cur.revision + 1,
            updatedAt: now,
          };
          decisions[idx] = updatedDecision;
          return Promise.resolve(updatedDecision);
        }
        const entity: CreationDecisionEntity = {
          id: randomUUID(),
          sessionId,
          decisionKey: key,
          topic,
          value: update.value,
          status: safeStatus,
          origin: update.origin,
          rationale: update.rationale ?? null,
          relatedSections: update.relatedSections,
          revision: 1,
          artifactType: update.artifactType ?? null,
          artifactRevision: update.artifactRevision ?? null,
          sourceMessageId: update.sourceMessageId ?? null,
          confidence: update.confidence ?? null,
          relatedDecisionIds: [],
          supersededByDecisionId: null,
          createdAt: now,
          updatedAt: now,
        };
        decisions.push(entity);
        return Promise.resolve(entity);
      },
      upsertMany: async (sessionId: string, updates: CreativeDecisionUpdate[]) => {
        const out: CreationDecisionEntity[] = [];
        for (const u of updates) out.push(await repos.creationDecisions.upsertDecision(sessionId, u));
        return out;
      },
      supersedeDecision: (sessionId: string, decisionId: string) => {
        const found = decisions.find((d) => d.id === decisionId && d.sessionId === sessionId);
        if (!found) return Promise.resolve(null);
        found.status = "superseded";
        found.decisionKey = `${found.topic}:superseded:${found.id.slice(0, 6)}`;
        return Promise.resolve(found);
      },
    },
    storyDependencies: {
      listBySession: (sessionId: string) =>
        Promise.resolve(dependencies.filter((d) => d.sessionId === sessionId)),
      upsertMany: (
        sessionId: string,
        items: Array<Omit<StoryDependencyEntity, "id" | "sessionId" | "createdAt" | "updatedAt">>,
      ) => {
        const now = new Date();
        for (const item of items) {
          dependencies.push({
            ...item,
            id: randomUUID(),
            sessionId,
            sourceField: item.sourceField,
            targetField: item.targetField,
            provenance: item.provenance,
            confidence: item.confidence,
            status: item.status,
            createdAt: now,
            updatedAt: now,
          });
        }
        return Promise.resolve(dependencies);
      },
    },
    storyChangePlans: {
      findById: (id: string) => Promise.resolve(changePlans.find((p) => p.id === id) ?? null),
      findPendingBySession: (sessionId: string) =>
        Promise.resolve(
          changePlans.find((p) => p.sessionId === sessionId && p.status === "proposed") ?? null,
        ),
      listBySession: (sessionId: string) =>
        Promise.resolve(changePlans.filter((p) => p.sessionId === sessionId)),
      create: (input: Omit<StoryChangePlanEntity, "id" | "createdAt" | "updatedAt">) => {
        const now = new Date();
        const plan: StoryChangePlanEntity = { ...input, id: randomUUID(), createdAt: now, updatedAt: now };
        changePlans.push(plan);
        return Promise.resolve(plan);
      },
      updateStatus: (id: string, data: Partial<StoryChangePlanEntity>) => {
        const found = must(changePlans.find((p) => p.id === id), "changePlan");
        Object.assign(found, data, { updatedAt: new Date() });
        return Promise.resolve(found);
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
    creationAnalytics: {
      record: (input: Parameters<RepositoryRegistry["creationAnalytics"]["record"]>[0]) => {
        const ev: CreationAnalyticsEventEntity = {
          id: randomUUID(),
          sessionId: input.sessionId,
          userId: input.userId,
          eventName: input.eventName,
          stage: input.stage,
          artifactType: input.artifactType ?? null,
          metadata: input.metadata ?? null,
          createdAt: new Date(),
        };
        analytics.push(ev);
        return Promise.resolve(ev);
      },
      listBySession: () => Promise.resolve(analytics),
    },
  };

  const uow: UnitOfWork = {
    runInTransaction: (fn) => fn(repos as unknown as RepositoryRegistry),
  };

  const chat = new DeterministicTestChatProvider();
  const orchestrator = new CreativeDirectorOrchestrator({
    chatModel: chat,
    repos: repos as unknown as RepositoryRegistry,
    uow,
    checkpointer: new MemorySaver() as unknown as PostgresSaver,
    queues: {},
    logger: createLogger({ service: "reliability-unit-test", level: "silent" }),
  });

  return { repos, uow, chat, orchestrator, sessions, messages, artifacts, decisions, changePlans };
}

async function seedConceptSession(h: ReturnType<typeof createReliabilityHarness>) {
  const userId = randomUUID();
  const session = await h.repos.creationSessions.create({
    userId,
    title: "Glass Precinct",
    stage: "concept_review",
    briefSummary: creativeBriefSchema.parse({
      workingTitle: "Glass Precinct",
      premise: "A disgraced homicide detective audits sealed evidence vaults.",
      genre: "Crime Thriller",
      tone: "Gritty and claustrophobic",
      protagonistConcept: "Detective Sam Vega, demoted after refusing to bury a forensic audit.",
      centralConflict: "Recovering altered evidence before corrupt captains burn the vault.",
    }),
  });
  const conceptContent = {
    title: "Glass Precinct",
    logline: "A disgraced detective races corrupt superiors inside a flooded evidence basement.",
    premise: "Detective Sam Vega must expose forged forensic seals across twelve locked cold cases.",
    genre: "Crime Thriller",
    subgenres: ["Procedural Mystery"],
    tone: "Gritty and claustrophobic",
    targetAudience: null,
    contentBoundaries: { ageRating: null, exclusions: ["time travel"] },
    settingHook: "Submerged lower vaults of an aging metropolitan archive.",
    protagonistHook: "Detective Sam Vega, sidelined after a whistleblower leak.",
    centralConflict: "Corrupt precinct leadership wants the sealed boxes incinerated.",
    centralMystery: "Why every victim signed the same waiver three hours before death.",
    stakes: "Sam's younger sister sits falsely convicted on tampered vault DNA.",
    episode1Hook: "Detective Vega unlocks Locker 4B and finds her sister's coat inside.",
    themes: ["Truth", "Institutional complicity"],
    targetFormat: null,
    targetDurationMinutes: null,
    targetEpisodeCount: null,
  };
  const conceptArt = await h.repos.creationArtifacts.createRevision({
    sessionId: session.id,
    artifactType: "story_concept",
    status: "in_review",
    source: "ai",
    title: "Glass Precinct",
    content: conceptContent,
    changeSummary: "Initial draft",
  });
  await h.repos.creationSessions.update(session.id, { activeArtifactId: conceptArt.id });
  await h.repos.creationDecisions.upsertDecision(session.id, {
    topic: "protagonist",
    value: conceptContent.protagonistHook,
    status: "ai_proposed",
    origin: "ai",
    relatedSections: ["protagonistHook"],
  });
  await h.repos.creationDecisions.upsertDecision(session.id, {
    topic: "genre",
    value: "Crime Thriller",
    status: "user_approved",
    origin: "user",
    relatedSections: ["genre"],
  });

  return { userId, sessionId: session.id, conceptArt, conceptContent };
}

describe("Milestone 1 Workflow Reliability & State Integrity (Section 4.1 scenarios)", () => {
  it("routes casual praise and pure delegation in concept_review without meaningless mutations or premature advancement", async () => {
    const h = createReliabilityHarness();
    const { userId, sessionId } = await seedConceptSession(h);

    // 1. Casual praise: "Looks good" must NOT revise artifact or advance stage
    const praiseMsg = await h.repos.creationMessages.create({
      sessionId,
      role: "user",
      messageType: "text",
      content: "Looks good",
    });
    const res1 = await h.orchestrator.processTurn({
      sessionId,
      userId,
      messageId: praiseMsg.message.id,
    });
    expect(res1.stage).toBe("concept_review");
    expect(h.artifacts).toHaveLength(1);
    const reply1 = must(h.messages[h.messages.length - 1], "reply1");
    expect(reply1.content.toLowerCase()).not.toContain("proceeding to build");

    // 2. Delegation in concept_review: "You decide everything" routes to CreativeStrategist without mutating concept
    const delMsg = await h.repos.creationMessages.create({
      sessionId,
      role: "user",
      messageType: "text",
      content: "You decide everything",
    });
    h.chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "delegate_to_ai",
      confidence: 0.96,
      delegatedDimensions: ["stakes"],
      summaryForUser: "Creator delegated creative critique.",
    });
    h.chat.queueStructuredResponse("director.creative-strategist.v1", {
      focusArea: "stakes",
      critiqueNotes: [
        {
          dimension: "stakes",
          strengthOrGap: "opportunity",
          observation: "Tighten the physical clock inside the vault.",
          recommendation: "Add a storm surge pump failure threatening the evidence basement.",
        },
      ],
      primaryRecommendation: "Add a literal flood clock so clues risk disappearing permanently.",
      recommendationReasoning: "Combines procedural clues with physical urgency.",
      tradeoffs: ["Raises continuous thriller tempo."],
      purposefulQuestion: "Would you like me to weave that rising water clock into the concept?",
      alternatives: [],
      shouldAdvanceToArtifacts: false,
    });
    const res2 = await h.orchestrator.processTurn({
      sessionId,
      userId,
      messageId: delMsg.message.id,
    });
    expect(res2.stage).toBe("concept_review");
    expect(h.artifacts).toHaveLength(1); // NO meaningless rev 2 created!
    expect(h.chat.recordedRequests.some((r) => r.promptId === "director.creative-strategist.v1")).toBe(true);
    expect(h.chat.recordedRequests.some((r) => r.promptId === "director.concept-reviser.v1")).toBe(false);
  });

  it("separates explore_alternatives (Op A), resolves contextual follow-ups, applies exact alternative ID (Op B), rejects stale/duplicate applies, and handles empty alt failure honestly", async () => {
    const h = createReliabilityHarness();
    const { userId, sessionId, conceptContent } = await seedConceptSession(h);

    // Scenario A: Request alternatives -> persists AlternativeSet cleanly, rev stays 1, decisions unchanged
    const exploreMsg = await h.repos.creationMessages.create({
      sessionId,
      role: "user",
      messageType: "text",
      content: "Give me 2 alternative angles for the central conflict.",
    });
    h.chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "explore_alternatives",
      confidence: 0.97,
      targetArtifactType: "story_concept",
      targetSection: "centralConflict",
      summaryForUser: "Exploring conflict options.",
    });
    h.chat.queueStructuredResponse("director.creative-strategist.v1", {
      focusArea: "centralConflict",
      critiqueNotes: [],
      primaryRecommendation: "Make Sam complicit in sealing the original waiver.",
      recommendationReasoning: "Turns external chase into moral self-exposure.",
      tradeoffs: ["Darkens sympathy early."],
      purposefulQuestion: null,
      alternatives: [
        {
          id: "alt_self_coverup",
          title: "Compromised Whistleblower",
          description: "Sam signed the original vault transfer unknowingly during her rookie year.",
          narrativeEffect: "Exposes Sam alongside the corrupt captains.",
          tradeoffs: ["Risks alienating trusting allies."],
        },
        {
          id: "alt_rival_sibling",
          title: "Dual-Jurisdiction Trap",
          description: "Federal marshals arrive to seize the locker Sam is racing to open.",
          narrativeEffect: "Introduces a three-way standoff inside the precinct.",
          tradeoffs: ["Adds secondary faction complexity."],
        },
      ],
      shouldAdvanceToArtifacts: false,
    });

    await h.orchestrator.processTurn({ sessionId, userId, messageId: exploreMsg.message.id });
    expect(h.artifacts).toHaveLength(1);
    const afterExploreSession = await h.repos.creationSessions.findById(sessionId);
    const setId = afterExploreSession?.creativeState?.activeAlternativeSetId;
    expect(setId).toBeTruthy();
    expect(afterExploreSession?.creativeState?.alternativeSets?.[0]?.status).toBe("presented");
    expect(afterExploreSession?.creativeState?.alternativeSets?.[0]?.baseRevision).toBe(1);

    // Scenario B: request_explanation follow-up "Compare this with option two" -> routes to StoryExplanationEngine & resolves option 2 without mutation!
    const compareMsg = await h.repos.creationMessages.create({
      sessionId,
      role: "user",
      messageType: "text",
      content: "Compare this with option two.",
    });
    h.chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "request_explanation",
      confidence: 0.95,
      summaryForUser: "Comparing current direction with option two.",
    });
    // Intentionally leave story-explainer.v1 unqueued to verify grounded contextual fallback resolves "option two" + history cleanly!
    await h.orchestrator.processTurn({ sessionId, userId, messageId: compareMsg.message.id });
    expect(h.artifacts).toHaveLength(1);
    const compareReply = must(h.messages[h.messages.length - 1], "compareReply");
    expect(compareReply.structuredPayload?.["storyExplanation"]).toBeTruthy();
    expect(compareReply.content).toContain("Dual-Jurisdiction Trap");

    // Scenario C: Apply exact selected alternative ID (Option 2) -> creates Rev 2, marks set selected
    const applyMsg = await h.repos.creationMessages.create({
      sessionId,
      role: "user",
      messageType: "text",
      content: "Apply Option 2",
      structuredPayload: {
        selectedAlternative: {
          alternativeSetId: must(setId, "setId"),
          alternativeId: "alt_rival_sibling",
          expectedRevision: 1,
        },
      },
    });
    h.chat.queueStructuredResponse("director.concept-reviser.v1", {
      concept: {
        ...conceptContent,
        centralConflict:
          "Federal marshals descend to seize the evidence locker before Sam can prove her sister's innocence.",
      },
      assistantMessage: "Applied Dual-Jurisdiction Trap to central conflict.",
      alternatives: [],
      aiDecisionsProposed: [],
    });
    await h.orchestrator.processTurn({ sessionId, userId, messageId: applyMsg.message.id });
    expect(h.artifacts.filter((a) => a.status !== "superseded")[0]?.revision).toBe(2);
    const afterApplySession = await h.repos.creationSessions.findById(sessionId);
    expect(afterApplySession?.creativeState?.alternativeSets?.[0]?.status).toBe("selected");
    expect(afterApplySession?.creativeState?.alternativeSets?.[0]?.appliedRevision).toBe(2);

    // Scenario D: Re-applying already selected alternative is rejected cleanly without mutating Rev 2!
    const duplicateApplyMsg = await h.repos.creationMessages.create({
      sessionId,
      role: "user",
      messageType: "text",
      content: "Apply Option 1 too",
      structuredPayload: {
        selectedAlternative: {
          alternativeSetId: must(setId, "setId"),
          alternativeId: "alt_self_coverup",
          expectedRevision: 2,
        },
      },
    });
    await h.orchestrator.processTurn({ sessionId, userId, messageId: duplicateApplyMsg.message.id });
    expect(h.artifacts.filter((a) => a.status !== "superseded")[0]?.revision).toBe(2);
    expect(must(h.messages[h.messages.length - 1], "duplicateApplyReply").content).toMatch(/already been applied/i);

    // Scenario E: Empty / failed alternative generation NEVER claims alternatives were generated
    const failExploreMsg = await h.repos.creationMessages.create({
      sessionId,
      role: "user",
      messageType: "text",
      content: "Give me 3 other possibilities for the antagonist.",
    });
    h.chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "explore_alternatives",
      confidence: 0.94,
      summaryForUser: "Exploring antagonist options.",
    });
    // Do NOT queue director.creative-strategist.v1 -> provider throws -> strategist returns empty
    await h.orchestrator.processTurn({ sessionId, userId, messageId: failExploreMsg.message.id });
    const failReply = must(h.messages[h.messages.length - 1], "failReply");
    expect(failReply.content.toLowerCase()).toContain("couldn't generate");
    expect(failReply.structuredPayload?.["alternativeSet"]).toBeUndefined();
  });

  it("handles detective -> journalist protagonist pivot across dependent fields, evaluates concept-stage cascade impact, runs undo through chat, and sanitizes internal names", async () => {
    const h = createReliabilityHarness();
    const { userId, sessionId, conceptContent } = await seedConceptSession(h);

    // 1. Protagonist pivot: detective -> journalist (LLM first omits logline remnant; consistency check catches & repairs before commit!)
    const pivotMsg = await h.repos.creationMessages.create({
      sessionId,
      role: "user",
      messageType: "text",
      content: "Make the protagonist an investigative journalist instead of a detective.",
    });
    h.chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "request_change",
      confidence: 0.97,
      targetArtifactType: "story_concept",
      targetSection: "protagonistHook",
      summaryForUser: "Switch protagonist to journalist.",
    });
    h.chat.queueStructuredResponse("director.feedback-to-patch.v1", {
      patches: [
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "protagonistHook",
          value: "Investigative journalist Sam Vega covering police cover-ups.",
          reason: "User switched protagonist to journalist.",
          affectedFields: ["protagonistHook"],
        },
      ],
      summary: "Updated protagonistHook inside story_concept.",
      needsFullRegenerate: false,
      decisionUpdates: [
        {
          topic: "protagonistHook",
          value: "Investigative journalist Sam Vega covering police cover-ups.",
          status: "ai_proposed",
          origin: "ai",
          relatedSections: ["protagonistHook"],
        },
      ],
    });
    // Consistency repair pass triggered automatically before committing Rev 2!
    h.chat.queueStructuredResponse("director.feedback-to-patch.v1", {
      patches: [
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "protagonistHook",
          value: "Investigative journalist Sam Vega covering police cover-ups.",
          reason: "Protagonist switched to journalist.",
          affectedFields: ["protagonistHook"],
        },
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "logline",
          value: "A sidelined investigative journalist races corrupt captains inside a flooded evidence basement.",
          reason: "Aligned logline with journalist role.",
          affectedFields: ["logline"],
        },
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "premise",
          value: "Journalist Sam Vega must expose forged forensic seals across twelve locked cold cases.",
          reason: "Aligned premise with journalist role.",
          affectedFields: ["premise"],
        },
        {
          targetArtifactType: "story_concept",
          baseRevision: 1,
          operation: "replace_field",
          path: "episode1Hook",
          value: "Reporter Sam Vega slips into Locker 4B and finds her sister's coat inside.",
          reason: "Aligned opening hook with journalist role.",
          affectedFields: ["episode1Hook"],
        },
      ],
      summary:
        "The user requested changing protagonistHook in story_concept so Sam is an investigative journalist across logline and opening hook.",
      needsFullRegenerate: false,
      decisionUpdates: [],
    });

    await h.orchestrator.processTurn({ sessionId, userId, messageId: pivotMsg.message.id });
    const rev2 = await h.repos.creationArtifacts.findLatestByType(sessionId, "story_concept");
    expect(rev2?.revision).toBe(2);
    const parsedRev2 = storyConceptArtifactSchema.parse(rev2?.content);
    expect(parsedRev2.logline.toLowerCase()).not.toContain("detective");
    expect(parsedRev2.premise.toLowerCase()).not.toContain("detective");
    expect(parsedRev2.episode1Hook.toLowerCase()).not.toContain("detective");

    // Verify canonical decision sync consolidated protagonistHook -> protagonist without duplicates!
    const activeProtDecisions = (await h.repos.creationDecisions.listBySession(sessionId)).filter(
      (d) => d.status !== "superseded" && normalizeCanonicalDecisionTopic(d.topic) === "protagonist",
    );
    expect(activeProtDecisions).toHaveLength(1);
    expect(activeProtDecisions[0]?.value).toContain("journalist");

    // Verify Milestone 1.8 response sanitization removed internal names and third-person leaks!
    const rev2Reply = must(h.messages[h.messages.length - 1], "rev2Reply").content;
    expect(rev2Reply).not.toContain("protagonistHook");
    expect(rev2Reply).not.toContain("story_concept");
    expect(rev2Reply.toLowerCase()).not.toContain("the user requested");

    // 2. Undo via chat restores Rev 1 cleanly as Rev 3
    const undoChatMsg = await h.repos.creationMessages.create({
      sessionId,
      role: "user",
      messageType: "text",
      content: "Undo that change",
    });
    await h.orchestrator.processTurn({ sessionId, userId, messageId: undoChatMsg.message.id });
    const rev3 = await h.repos.creationArtifacts.findLatestByType(sessionId, "story_concept");
    expect(rev3?.revision).toBe(3);
    const parsedRev3 = storyConceptArtifactSchema.parse(rev3?.content);
    expect(parsedRev3.protagonistHook).toBe(conceptContent.protagonistHook);
    expect(parsedRev3.logline).toBe(conceptContent.logline);
    expect(must(h.messages[h.messages.length - 1], "undoReply").content).toContain("revision 1");

    // 3. Sanitizer explicit unit check on internal schema terms
    const sanitized = sanitizeUserFacingResponse(
      "The user requested updating targetArtifactType story_concept protagonistHook and centralConflict (user_approved -> ai_proposed) in briefSummary.",
    );
    expect(sanitized).not.toContain("targetArtifactType");
    expect(sanitized).not.toContain("protagonistHook");
    expect(sanitized).not.toContain("briefSummary");
    expect(sanitized).not.toContain("user_approved");
    expect(sanitized).toContain("You requested");
  });

  it("uses StoryChangePlan gating when modifying an already-approved concept or major structural overhaul", async () => {
    const h = createReliabilityHarness();
    const { userId, sessionId, conceptArt } = await seedConceptSession(h);

    // Mark concept as approved (concept_approval stage) so a sweeping multi-pillar overhaul triggers StoryChangePlan gate
    await h.repos.creationArtifacts.updateStatus(conceptArt.id, "approved", "Approved by creator");
    const msg = await h.repos.creationMessages.create({
      sessionId,
      role: "user",
      messageType: "text",
      content: "Completely overhaul the premise and swap the antagonist for a city-wide blackout cult.",
    });
    h.chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "request_change",
      confidence: 0.96,
      targetArtifactType: "story_concept",
      summaryForUser: "Major concept overhaul.",
    });
    h.chat.queueStructuredResponse("director.impact-analyzer.v1", {
      requestedChangeSummary: "Overhaul premise and antagonist",
      scope: "major_structural",
      impacts: [
        {
          targetArtifactType: "story_concept",
          targetPath: "premise",
          targetTitle: "Story Concept premise",
          classification: "must_revise",
          reason: "Replaces entire approved investigative foundation.",
          preservesApprovedCanon: false,
        },
      ],
      canonConflicts: ["Approved genre/conflict direction will be structurally reworked."],
      rejectedDirectionConflicts: [],
      approvedEpisodeWarnings: [],
      requiresConfirmation: true,
    });

    await h.orchestrator.processTurn({ sessionId, userId, messageId: msg.message.id });
    const latestConcept = await h.repos.creationArtifacts.findLatestByType(sessionId, "story_concept");
    // Must remain at rev 1 while Change Plan waits for user confirmation!
    expect(latestConcept?.revision).toBe(1);
    const pendingPlans = await h.repos.storyChangePlans.listBySession(sessionId);
    expect(pendingPlans.some((p) => p.status === "proposed")).toBe(true);
  });
});

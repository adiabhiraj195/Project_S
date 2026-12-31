import { randomUUID } from "node:crypto";
import { MemorySaver } from "@langchain/langgraph";
import type { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { describe, expect, it } from "vitest";
import { DeterministicTestChatProvider, PROMPT_REGISTRY } from "@story-engine/ai";
import { creativeBriefSchema, storyConceptArtifactSchema } from "@story-engine/contracts";
import {
  evaluateConceptNovelty,
  evaluateConceptReadiness,
  evaluateConstraintCompliance,
  evaluateCreativeQuality,
  evaluateNarrativeSustainability,
  normalizeCanonicalDecisionTopic,
  type CreationAnalyticsEventEntity,
  type CreationArtifactEntity,
  type CreationDecisionEntity,
  type CreationMessageEntity,
  type CreationSessionEntity,
  type RepositoryRegistry,
  type StoryDependencyEntity,
  type UnitOfWork,
} from "@story-engine/domain";
import { createLogger } from "@story-engine/shared";
import { CreativeDirectorOrchestrator } from "../src/workflows/creative-director.js";
import {
  evaluateDiscoveryAssessment,
  evaluatePremiseCreativeRichness,
  validateAlternativeDiversity,
} from "../src/workflows/director/creative-strategist.js";

function must<T>(value: T | null | undefined, label = "value"): T {
  if (value === null || value === undefined) {
    throw new Error(`Missing expected ${label}`);
  }
  return value;
}

function createIntelligenceHarness() {
  const sessions = new Map<string, CreationSessionEntity>();
  const messages: CreationMessageEntity[] = [];
  const artifacts: CreationArtifactEntity[] = [];
  const decisions: CreationDecisionEntity[] = [];
  const dependencies: StoryDependencyEntity[] = [];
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
    storyChangePlans: {
      findPendingBySession: () => Promise.resolve(null),
      listBySession: () => Promise.resolve([]),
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
        const cur = must(sessions.get(id), "session");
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
      upsertDecision: (
        sessionId: string,
        update: Parameters<NonNullable<RepositoryRegistry["creationDecisions"]>["upsertDecision"]>[1],
      ) => {
        const topic = normalizeCanonicalDecisionTopic(update.topic);
        const key = update.decisionKey ?? `${topic}:active`;
        const idx = decisions.findIndex((d) => d.sessionId === sessionId && d.decisionKey === key);
        const now = new Date();
        const cur = idx >= 0 ? decisions[idx] : undefined;
        if (cur) {
          const updatedDecision: CreationDecisionEntity = {
            ...cur,
            topic,
            value: update.value,
            status: update.status,
            origin: update.origin,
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
          status: update.status,
          origin: update.origin,
          rationale: update.rationale ?? null,
          relatedSections: update.relatedSections,
          revision: 1,
          artifactType: update.artifactType ?? null,
          artifactRevision: update.artifactRevision ?? null,
          sourceMessageId: null,
          confidence: null,
          relatedDecisionIds: [],
          supersededByDecisionId: null,
          createdAt: now,
          updatedAt: now,
        };
        decisions.push(entity);
        return Promise.resolve(entity);
      },
      upsertMany: async (
        sessionId: string,
        updates: Parameters<NonNullable<RepositoryRegistry["creationDecisions"]>["upsertMany"]>[1],
      ) => {
        const res: CreationDecisionEntity[] = [];
        for (const u of updates) res.push(await repos.creationDecisions.upsertDecision(sessionId, u));
        return res;
      },
      supersedeDecision: (sessionId: string, decisionId: string) => {
        const found = decisions.find((d) => d.id === decisionId && d.sessionId === sessionId);
        if (!found) return Promise.resolve(null);
        found.status = "superseded";
        return Promise.resolve(found);
      },
    },
    storyDependencies: {
      listBySession: () => Promise.resolve(dependencies),
      upsertMany: (_sessionId: string, items: unknown[]) =>
        Promise.resolve(items as StoryDependencyEntity[]),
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
    logger: createLogger({ service: "m2-m3-unit-test", level: "silent" }),
  });
  return { repos, chat, orchestrator, sessions, messages, artifacts, decisions };
}

interface RubricScoreRecord {
  scenarioName: string;
  promptVersion: string;
  modelName: string;
  scores: {
    discoveryFit: number;
    routingAccuracy: number;
    canonIntegrity: number;
    creativeDistinctiveness: number;
    constraintCompliance: number;
    responseNaturalness: number;
  };
  passed: boolean;
}

describe("Milestone 2 & 3: Creative Discovery, Divergence, Novelty, Bounded Refinement & Rubric Evaluation", () => {
  it("never mistakes bare genre/tone labels for rich narrative hooks and never fails open when gap analysis fails", async () => {
    const bareInputs = [
      "A detective story.",
      "A cyberpunk thriller.",
      "A noir mystery.",
      "A haunted house story.",
    ];
    for (const label of bareInputs) {
      const evalRes = evaluatePremiseCreativeRichness({
        messageText: label,
        brief: creativeBriefSchema.parse({}),
        decisions: [],
        activeConcept: null,
        delegatedToAi: false,
        priorAssistantTurnCount: 0,
      });
      expect(evalRes.isSparseOrGeneric).toBe(true);
      expect(evalRes.discoveryAssessment.status).toBe("underspecified");
      expect(evalRes.discoveryAssessment.mode).toBe("guided_discovery");
      expect(evalRes.discoveryAssessment.signals.hasNarrativeHook).toBe(false);
    }

    // Orchestrator E2E check: "A cyberpunk thriller." when gap-analyzer throws MUST NOT fail-open into premature 12-field concept!
    const h = createIntelligenceHarness();
    const userId = randomUUID();
    const sess = await h.repos.creationSessions.create({
      userId,
      title: "New Spark",
      briefSummary: creativeBriefSchema.parse({}),
    });
    const m1 = await h.repos.creationMessages.create({
      sessionId: sess.id,
      role: "user",
      messageType: "text",
      content: "A cyberpunk thriller.",
    });
    h.chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "provide_idea",
      confidence: 0.94,
      delegatedDimensions: [],
      summaryForUser: "Genre spark received.",
    });
    h.chat.queueStructuredResponse("director.idea-extractor.v1", {
      premise: "A cyberpunk thriller.",
      genre: "Cyberpunk Thriller",
      subgenres: [],
      themes: [],
      explicitUserConstraints: ["A cyberpunk thriller."],
      delegatedDimensions: [],
      openQuestions: [],
    });
    // Leave director.gap-analyzer.v1 unqueued -> simulates LLM failure -> MUST NOT fail open!
    const t1 = await h.orchestrator.processTurn({
      sessionId: sess.id,
      userId,
      messageId: m1.message.id,
    });
    expect(t1.stage).toBe("idea_capture");
    expect(h.artifacts).toHaveLength(0); // NO premature 12-field concept!
    const qReply = must(h.messages[h.messages.length - 1], "qReply");
    expect(qReply.messageType).toBe("question");

    // Turn 2: Creator answers discovery gap -> Mode transitions cleanly to Concept Development!
    const m2 = await h.repos.creationMessages.create({
      sessionId: sess.id,
      role: "user",
      messageType: "text",
      content:
        "A corporate memory auditor discovers her own erased childhood inside a suspect's black-market neural rig before syndicate cleaners wipe the vault.",
    });
    h.chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "provide_idea",
      confidence: 0.96,
      delegatedDimensions: [],
      summaryForUser: "Detailed premise answer provided.",
    });
    h.chat.queueStructuredResponse("director.idea-extractor.v1", {
      titleHint: "Memory Rig Zero",
      premise:
        "A corporate memory auditor discovers her own erased childhood inside a black-market neural rig before cleaners wipe the vault.",
      genre: "Cyberpunk Thriller",
      tone: "Tense and atmospheric",
      protagonistConcept: "Sera Lin, corporate memory auditor hiding her gaps.",
      centralConflict: "Recovering her stolen origin before syndicate cleaners burn the vault.",
      subgenres: [],
      themes: ["Identity"],
      explicitUserConstraints: [],
      delegatedDimensions: [],
      openQuestions: [],
    });
    h.chat.queueStructuredResponse("director.concept-generator.v1", {
      concept: {
        title: "Memory Rig Zero",
        logline:
          "A corporate memory auditor uncovers her own erased childhood inside a stolen neural vault.",
        premise:
          "At an orbital data brokerage, corporate memory auditor Sera Lin finds childhood footage bearing her biometric signature while syndicate cleaners close in.",
        genre: "Cyberpunk Thriller",
        subgenres: ["Investigative Noir"],
        tone: "Tense and intimate",
        targetAudience: null,
        contentBoundaries: { ageRating: null, exclusions: [] },
        settingHook: "Tiered corporate memory vaults suspended over flooded reclamation docks.",
        protagonistHook: "Sera Lin, an auditor who trusts ledgers more than people.",
        centralConflict: "She must leak the rig before corporate cleaners erase both witness and proof.",
        centralMystery: "Why her own biometrics unlock a dead courier's private partition.",
        stakes: "Exposure ruins her witness protection and leaves her sister defenseless.",
        episode1Hook: "Sera plays back Vault 19 and hears her childhood lullaby inside a dead broker's log.",
        themes: ["Identity", "Memory"],
        targetFormat: null,
        targetDurationMinutes: null,
        targetEpisodeCount: null,
      },
      assistantMessage: "Here is your Story Concept for **Memory Rig Zero**.",
      alternatives: [],
      aiDecisionsProposed: [],
    });

    const t2 = await h.orchestrator.processTurn({
      sessionId: sess.id,
      userId,
      messageId: m2.message.id,
    });
    expect(t2.stage).toBe("concept_review");
    expect(h.artifacts).toHaveLength(1);
    const updatedSess = await h.repos.creationSessions.findById(sess.id);
    expect(updatedSess?.creativeState?.lastDiscoveryAssessment?.mode).toBe("concept_development");
  });

  it("handles open exploration without premature full concepts and validates divergent alternative diversity", async () => {
    const h = createIntelligenceHarness();
    const userId = randomUUID();
    const sess = await h.repos.creationSessions.create({
      userId,
      title: "Open Start",
      briefSummary: creativeBriefSchema.parse({}),
    });

    const openAssessment = evaluateDiscoveryAssessment({
      messageText: "I'm not sure what kind of story to make — pitch me 3 different possibilities.",
      brief: creativeBriefSchema.parse({}),
      decisions: [],
      activeConcept: null,
      delegatedToAi: false,
      priorAssistantTurnCount: 0,
    });
    expect(openAssessment.mode).toBe("open_exploration");

    const openMsg = await h.repos.creationMessages.create({
      sessionId: sess.id,
      role: "user",
      messageType: "text",
      content: "I'm not sure what kind of story to make — pitch me 3 different possibilities.",
    });
    h.chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "explore_alternatives",
      confidence: 0.96,
      delegatedDimensions: [],
      summaryForUser: "Open exploration requested.",
    });
    h.chat.queueStructuredResponse("director.creative-strategist.v1", {
      focusArea: "open_exploration",
      critiqueNotes: [],
      primaryRecommendation: "Start with a high-contrast premise anchored in human jeopardy.",
      recommendationReasoning: "Distinct structural hooks create immediate identity.",
      tradeoffs: [],
      purposefulQuestion: "Which world pressure excites you most?",
      alternatives: [
        {
          id: "opt_climate_court",
          title: "Saltwater Arbitration",
          description: "An island mediator adjudicates drowned coastal borders as rising tides erase deeds daily.",
          narrativeEffect: "Political urgency blended with intimate betrayal.",
          tradeoffs: ["Chamber-style dialogue emphasis."],
          protagonistMotivation: "Protect her grandfather's vanished survey map.",
          coreConflict: "Forged sea-wall treaties vs displaced harbor families.",
        },
        {
          id: "opt_culinary_ghost",
          title: "Midnight Pantry",
          description: "A grieving pastry chef inherits a train dining car where estranged passengers taste unmade apologies.",
          narrativeEffect: "Magical realism centered on reconciliation.",
          tradeoffs: ["Soft external antagonist pressure."],
          protagonistMotivation: "Repay unpaid debts before closing the kitchen.",
          coreConflict: "Confronting why she walked out on her culinary mentor.",
        },
      ],
      shouldAdvanceToArtifacts: false,
    });

    const res = await h.orchestrator.processTurn({
      sessionId: sess.id,
      userId,
      messageId: openMsg.message.id,
    });
    expect(res.stage).toBe("idea_capture"); // Mode B does NOT jump to premature full concept!
    expect(h.artifacts).toHaveLength(0);
    expect(must(h.messages[h.messages.length - 1], "openReply").content).toContain("Saltwater Arbitration");
    expect(must(h.messages[h.messages.length - 1], "openReply").content).toContain("Midnight Pantry");

    // Diversity validator catches duplicate/superficial alternatives cleanly
    const dupCheck = validateAlternativeDiversity({
      alternatives: [
        {
          id: "a1",
          title: "Dark Harbor Clue",
          description: "A coastal detective hunts smugglers hiding rare relics inside harbor crates.",
          narrativeEffect: "Mystery chase.",
          tradeoffs: [],
        },
        {
          id: "a2",
          title: "Dim Harbor Clue",
          description: "A coastal detective hunts smugglers hiding rare relics inside dock crates.",
          narrativeEffect: "Mystery chase.",
          tradeoffs: [],
        },
      ],
    });
    expect(dupCheck.valid).toBe(false);
    expect(dupCheck.uniqueAlternatives).toHaveLength(1);
  });

  it("runs bounded 1-pass critique-and-refinement on cliché drafts while preserving user decisions, and logs Section 5C LLM evaluation rubric", async () => {
    const h = createIntelligenceHarness();
    const userId = randomUUID();
    const sess = await h.repos.creationSessions.create({
      userId,
      title: "Cliché Guard Test",
      briefSummary: creativeBriefSchema.parse({}),
    });

    const msg = await h.repos.creationMessages.create({
      sessionId: sess.id,
      role: "user",
      messageType: "text",
      content:
        "A botanical archivist in a mountain conservatory discovers stolen rare seeds tied to her estranged father, slow burn tone, avoid time travel.",
    });
    h.chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "provide_idea",
      confidence: 0.97,
      delegatedDimensions: [],
      summaryForUser: "Strong premise provided.",
    });
    h.chat.queueStructuredResponse("director.idea-extractor.v1", {
      titleHint: "Seed Vault Nine",
      premise: "A botanical archivist uncovers stolen seeds in an alpine conservatory tied to her father.",
      genre: "Drama Mystery",
      tone: "Slow burn atmospheric",
      protagonistConcept: "Nadia, a mountain seed archivist alienated from her father.",
      centralConflict: "Exposing who falsified blight quarantine tags before spring thaw.",
      rejectedIdeas: ["time travel"],
      explicitUserConstraints: ["Slow burn tone", "Avoid time travel"],
      subgenres: [],
      themes: ["Inheritance", "Ecological trust"],
      delegatedDimensions: [],
      openQuestions: [],
    });
    // Pass 1 concept-generator produces cliché-stacked draft -> triggers bounded 1-pass refinement!
    h.chat.queueStructuredResponse("director.concept-generator.v1", {
      concept: {
        title: "Shadow Cabal Earth",
        logline: "The chosen one archivist fights a shadowy secret organization to save the entire world.",
        premise:
          "A shadowy secret organization schemes to save the entire world or trigger a doomsday countdown against a chosen one prophet.",
        genre: "Drama Mystery",
        subgenres: [],
        tone: "Slow burn atmospheric",
        targetAudience: null,
        contentBoundaries: { ageRating: null, exclusions: ["time travel"] },
        settingHook: "Alpine conservatory seed vault.",
        protagonistHook: "Nadia, a mountain seed archivist.",
        centralConflict: "Shadowy secret organization cabal plots extinction.",
        stakes: "End of the world.",
        episode1Hook: "Nadia discovers an ancient prophecy note.",
        themes: ["Inheritance"],
        targetFormat: null,
        targetDurationMinutes: null,
        targetEpisodeCount: null,
      },
      assistantMessage: "Initial draft.",
      alternatives: [],
      aiDecisionsProposed: [],
    });
    // Bounded refinement turn upgrades draft away from clichés while honoring user premise & exclusions!
    h.chat.queueStructuredResponse("director.concept-reviser.v1", {
      concept: {
        title: "Frostline Archive",
        logline: "An alpine seed archivist uncovers forged blight quarantines signed in her estranged father's hand.",
        premise:
          "Inside an isolated mountain seed bank, Nadia audits ruined heirloom harvests only to find forged blight orders shielding predatory grain speculators.",
        genre: "Drama Mystery",
        subgenres: ["Domestic Mystery"],
        tone: "Slow burn atmospheric",
        targetAudience: null,
        contentBoundaries: { ageRating: null, exclusions: ["time travel"] },
        settingHook: "Glacier-side seed conservatory run by three wintering botanists.",
        protagonistHook: "Nadia, a meticulous seed archivist afraid of becoming ruthless like her father.",
        centralConflict:
          "Exposing who falsified blight quarantine tags before spring thaw without turning in her gravely ill father.",
        centralMystery: "Which co-worker erased twenty years of blight assays to bankrupt tenant growers.",
        stakes: "Releasing her father's quarantine keys saves the crop but ruins her mother's medical trust.",
        episode1Hook: "Nadia unseals Cold Locker 3 and finds living heirloom wheat labeled destroyed.",
        themes: ["Inheritance", "Ecological integrity"],
        targetFormat: null,
        targetDurationMinutes: null,
        targetEpisodeCount: null,
      },
      assistantMessage: "Drafted **Frostline Archive** focusing tightly on personal stakes.",
      alternatives: [],
      aiDecisionsProposed: [],
    });

    const outcome = await h.orchestrator.processTurn({
      sessionId: sess.id,
      userId,
      messageId: msg.message.id,
    });
    expect(outcome.stage).toBe("concept_review");

    const finalArt = await h.repos.creationArtifacts.findLatestByType(sess.id, "story_concept");
    const finalConcept = storyConceptArtifactSchema.parse(finalArt?.content);
    expect(finalConcept.title).toBe("Frostline Archive");
    expect(finalConcept.premise.toLowerCase()).not.toContain("shadowy secret organization");

    const updatedSess = await h.repos.creationSessions.findById(sess.id);
    expect(updatedSess?.creativeState?.refinementAttempts).toBe(1);
    expect(updatedSess?.creativeState?.lastNoveltyEvaluation?.familiarPatterns).toHaveLength(0);
    expect(updatedSess?.creativeState?.lastConstraintCompliance?.compliant).toBe(true);

    // Section 5C Structured Rubric Evaluation Benchmark (records prompt version & rubric checks)
    const activeSess = must(updatedSess, "updatedSess");
    const readiness = evaluateConceptReadiness({
      concept: finalConcept,
      brief: activeSess.briefSummary,
      decisions: h.decisions,
      conceptRevision: 1,
    });
    const novelty = evaluateConceptNovelty({ concept: finalConcept });
    const quality = evaluateCreativeQuality({ concept: finalConcept, novelty });
    const compliance = evaluateConstraintCompliance({
      concept: finalConcept,
      brief: activeSess.briefSummary,
      decisions: h.decisions,
    });
    const sustainability = evaluateNarrativeSustainability({
      concept: finalConcept,
      brief: activeSess.briefSummary,
    });

    const rubricReport: RubricScoreRecord = {
      scenarioName: "Alpine Seed Vault Guided -> Refined Concept",
      promptVersion: PROMPT_REGISTRY["director.concept-generator.v1"].version,
      modelName: h.chat.modelName,
      scores: {
        discoveryFit: activeSess.creativeState?.lastDiscoveryAssessment?.status === "sufficient" ? 5 : 2,
        routingAccuracy: outcome.stage === "concept_review" ? 5 : 1,
        canonIntegrity: compliance.compliant ? 5 : 1,
        creativeDistinctiveness: novelty.distinctivenessScore >= 75 && quality.overallScore >= 65 ? 5 : 2,
        constraintCompliance: finalConcept.targetFormat === null && !finalConcept.premise.includes("time travel") ? 5 : 1,
        responseNaturalness: !must(h.messages[h.messages.length - 1], "finalReply").content.includes("protagonistHook") ? 5 : 1,
      },
      passed: readiness.isReady && compliance.compliant && sustainability.storyEngineStrength !== "thin",
    };
    expect(rubricReport.passed).toBe(true);
    expect(rubricReport.scores.discoveryFit).toBe(5);
    expect(rubricReport.scores.canonIntegrity).toBe(5);
    expect(rubricReport.scores.creativeDistinctiveness).toBe(5);
    expect(rubricReport.scores.constraintCompliance).toBe(5);
    expect(rubricReport.scores.responseNaturalness).toBe(5);
  });
});

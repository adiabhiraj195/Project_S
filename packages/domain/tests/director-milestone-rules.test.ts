import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  creativeBriefSchema,
  type CreativeDecisionUpdate,
  type StoryConceptArtifact,
} from "@story-engine/contracts";
import {
  buildDecisionUpdatesFromConcept,
  classifyCreativeConflicts,
  CreationSessionService,
  evaluateConceptNovelty,
  evaluateConceptReadiness,
  evaluateConstraintCompliance,
  evaluateCreativeQuality,
  evaluateNarrativeSustainability,
  normalizeCanonicalDecisionTopic,
  reconcileCreativeDecisions,
  validateConceptConsistency,
  type CreationAnalyticsEventEntity,
  type CreationArtifactEntity,
  type CreationDecisionEntity,
  type CreationMessageEntity,
  type CreationSessionEntity,
  type RepositoryRegistry,
  type StoryDependencyEntity,
  type UnitOfWork,
} from "../src/index.js";

function must<T>(value: T | null | undefined, label = "value"): T {
  if (value === null || value === undefined) {
    throw new Error(`Missing expected ${label}`);
  }
  return value;
}

function makeBaseConcept(overrides: Partial<StoryConceptArtifact> = {}): StoryConceptArtifact {
  return {
    title: "The Harbor Forgery",
    logline: "A disgraced maritime archivist uncovers forged dockside manifests before a hurricane hits.",
    premise:
      "At a mist-bound northern shipyard, an archivist audits sinking cargo records only to learn the missing freighters were scuttled by the port commissioner to hide stolen timber loans.",
    genre: "Investigative Mystery",
    subgenres: ["Maritime Noir"],
    tone: "Tense and atmospheric",
    targetAudience: null,
    contentBoundaries: { ageRating: null, exclusions: ["time travel", "zombies"] },
    settingHook: "Fog-bound 1930s timber port ringed by shoals and timber yards.",
    protagonistHook: "Clara Mercer, a demoted harbour archivist whose father built the docks.",
    centralConflict: "Unmasking the commissioner's insurance fraud before witness ledgers flood.",
    centralMystery: "Why three insured freighters vanished in calm water on the exact same night.",
    stakes: "If the ledgers flood, her brother takes the prison fall for the dock collapse.",
    episode1Hook: "Clara pulls a waterlogged crate log bearing her brother's forged signature.",
    themes: ["Family loyalty", "Civic corruption"],
    targetFormat: null,
    targetDurationMinutes: null,
    targetEpisodeCount: null,
    ...overrides,
  };
}

function makeDecision(
  overrides: Partial<CreationDecisionEntity> & { id?: string; topic: string; value: string },
): CreationDecisionEntity {
  const now = new Date();
  return {
    id: overrides.id ?? randomUUID(),
    sessionId: overrides.sessionId ?? "session-1",
    decisionKey: overrides.decisionKey ?? `${overrides.topic}:active`,
    topic: overrides.topic,
    value: overrides.value,
    status: overrides.status ?? "ai_proposed",
    origin: overrides.origin ?? "ai",
    rationale: overrides.rationale ?? null,
    relatedSections: overrides.relatedSections ?? [],
    revision: overrides.revision ?? 1,
    artifactType: overrides.artifactType ?? "story_concept",
    artifactRevision: overrides.artifactRevision ?? 1,
    sourceMessageId: overrides.sourceMessageId ?? null,
    confidence: overrides.confidence ?? null,
    relatedDecisionIds: overrides.relatedDecisionIds ?? [],
    supersededByDecisionId: overrides.supersededByDecisionId ?? null,
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  };
}

function createServiceTestHarness() {
  const sessions = new Map<string, CreationSessionEntity>();
  const messages: CreationMessageEntity[] = [];
  const artifacts: CreationArtifactEntity[] = [];
  const decisions: CreationDecisionEntity[] = [];
  const dependencies: StoryDependencyEntity[] = [];
  const analytics: CreationAnalyticsEventEntity[] = [];

  const creationDecisionsRepo = {
    listBySession: (sessionId: string) =>
      Promise.resolve(decisions.filter((d) => d.sessionId === sessionId)),
    upsertDecision: (sessionId: string, update: CreativeDecisionUpdate) => {
      const topic = normalizeCanonicalDecisionTopic(update.topic);
      const key = update.decisionKey ?? `${topic}:active`;
      const idx = decisions.findIndex((d) => d.sessionId === sessionId && d.decisionKey === key);
      const now = new Date();
      const existing = idx >= 0 ? decisions[idx] : undefined;
      if (existing) {
        const updatedDecision: CreationDecisionEntity = {
          ...existing,
          topic,
          value: update.value,
          status: update.status,
          origin: update.origin,
          revision: existing.revision + 1,
          updatedAt: now,
        };
        decisions[idx] = updatedDecision;
        return Promise.resolve(updatedDecision);
      }
      const created = makeDecision({
        sessionId,
        decisionKey: key,
        topic,
        value: update.value,
        status: update.status,
        origin: update.origin,
        artifactRevision: update.artifactRevision ?? 1,
      });
      decisions.push(created);
      return Promise.resolve(created);
    },
    upsertMany: async (sessionId: string, updates: CreativeDecisionUpdate[]) => {
      const res: CreationDecisionEntity[] = [];
      for (const u of updates) {
        res.push(await creationDecisionsRepo.upsertDecision(sessionId, u));
      }
      return res;
    },
    supersedeDecision: (sessionId: string, decisionId: string) => {
      const found = decisions.find((d) => d.id === decisionId && d.sessionId === sessionId);
      if (!found) return Promise.resolve(null);
      found.status = "superseded";
      found.decisionKey = `${found.topic}:superseded:${found.id.slice(0, 6)}`;
      return Promise.resolve(found);
    },
  };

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
          stage: input.stage ?? "concept_review",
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
      update: (id: string, data: Partial<CreationSessionEntity>, expectedVersion?: number) => {
        const current = sessions.get(id);
        if (!current) throw new Error("Session missing");
        if (expectedVersion !== undefined && current.version !== expectedVersion) {
          throw new Error("Stale session version");
        }
        const updated: CreationSessionEntity = {
          ...current,
          ...data,
          version: current.version + 1,
          updatedAt: new Date(),
        };
        sessions.set(id, updated);
        return Promise.resolve(updated);
      },
    },
    creationArtifacts: {
      createRevision: (
        input: Parameters<RepositoryRegistry["creationArtifacts"]["createRevision"]>[0],
      ) => {
        const prevRevs = artifacts.filter(
          (a) => a.sessionId === input.sessionId && a.artifactType === input.artifactType,
        );
        const maxRev = prevRevs.reduce((max, item) => Math.max(max, item.revision), 0);
        const now = new Date();
        const created: CreationArtifactEntity = {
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
        artifacts.push(created);
        return Promise.resolve(created);
      },
      findById: (id: string) => Promise.resolve(artifacts.find((a) => a.id === id) ?? null),
      findLatestByType: (sessionId: string, artifactType: string) =>
        Promise.resolve(
          artifacts
            .filter((a) => a.sessionId === sessionId && a.artifactType === artifactType)
            .sort((a, b) => b.revision - a.revision)[0] ?? null,
        ),
      listBySession: (sessionId: string) =>
        Promise.resolve(
          artifacts.filter((a) => a.sessionId === sessionId).sort((a, b) => b.revision - a.revision),
        ),
      listLatestBySession: (sessionId: string) => {
        const byType = new Map<string, CreationArtifactEntity>();
        for (const a of artifacts
          .filter((item) => item.sessionId === sessionId)
          .sort((a, b) => b.revision - a.revision)) {
          if (!byType.has(a.artifactType)) byType.set(a.artifactType, a);
        }
        return Promise.resolve(Array.from(byType.values()));
      },
      updateStatus: (id: string, status: CreationArtifactEntity["status"], changeSummary?: string) => {
        const found = must(artifacts.find((a) => a.id === id), "artifact");
        found.status = status;
        if (changeSummary !== undefined) found.changeSummary = changeSummary;
        return Promise.resolve(found);
      },
      markPreviousSuperseded: (sessionId: string, artifactType: string, exceptId: string) => {
        for (const item of artifacts) {
          if (item.sessionId === sessionId && item.artifactType === artifactType && item.id !== exceptId) {
            item.status = "superseded";
          }
        }
        return Promise.resolve();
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
      listBySession: (sessionId: string) =>
        Promise.resolve(messages.filter((m) => m.sessionId === sessionId)),
    },
    creationDecisions: creationDecisionsRepo,
    storyDependencies: {
      listBySession: (sessionId: string) =>
        Promise.resolve(dependencies.filter((d) => d.sessionId === sessionId)),
      upsertMany: (sessionId: string, items: Array<Omit<StoryDependencyEntity, "id" | "sessionId" | "createdAt" | "updatedAt">>) => {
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
    storyChangePlans: {
      findPendingBySession: () => Promise.resolve(null),
      listBySession: () => Promise.resolve([]),
    },
    universeAuthorizations: {
      findLatestBySession: () => Promise.resolve(null),
    },
    generationRuns: {
      findById: () => Promise.resolve(null),
    },
  } as unknown as RepositoryRegistry;

  const uow: UnitOfWork = {
    runInTransaction: (fn) => fn(repos),
  };

  return { repos, uow, service: new CreationSessionService(uow), sessions, artifacts, decisions };
}

describe("Milestone 1.4-1.5: Canonical decision sync and concept consistency validator", () => {
  it("normalizes canonical decision keys and supersedes stale AI/legacy duplicates without auto-approving AI proposals", () => {
    expect(normalizeCanonicalDecisionTopic("centralConflict")).toBe("central_conflict");
    expect(normalizeCanonicalDecisionTopic("centralMystery")).toBe("central_mystery");
    expect(normalizeCanonicalDecisionTopic("protagonistHook")).toBe("protagonist");
    expect(normalizeCanonicalDecisionTopic("settingSummary")).toBe("setting");
    expect(normalizeCanonicalDecisionTopic("narrativePerspective")).toBe("narrative_perspective");

    const legacyMystery = makeDecision({
      id: "dec-mystery-1",
      topic: "centralMystery",
      value: "Why the cargo ship burned.",
      status: "ai_proposed",
      origin: "ai",
    });
    const protectedGenre = makeDecision({
      id: "dec-genre-locked",
      topic: "genre",
      value: "Investigative Mystery",
      status: "user_approved",
      origin: "user",
    });

    const reconciled = reconcileCreativeDecisions({
      existingDecisions: [legacyMystery, protectedGenre],
      incomingUpdates: [
        {
          topic: "central_mystery",
          value: "Who forged the dry-dock telemetry before the gale.",
          status: "user_approved", // Malformed AI attempt to self-approve!
          origin: "ai",
          relatedSections: ["centralMystery"],
        },
        {
          topic: "genre",
          value: "Space Comedy",
          status: "ai_proposed",
          origin: "ai",
          relatedSections: ["genre"],
        },
      ],
    });

    // Legacy centralMystery gets superseded cleanly when central_mystery replaces it
    expect(reconciled.supersededDecisionIds).toContain("dec-mystery-1");
    // Unrequested AI proposal cannot overwrite protected user_approved genre
    expect(reconciled.supersededDecisionIds).not.toContain("dec-genre-locked");
    expect(reconciled.updatesToApply).toHaveLength(1);
    expect(reconciled.updatesToApply[0]?.topic).toBe("central_mystery");
    // AI-origin proposals are never auto-marked user_approved!
    expect(reconciled.updatesToApply[0]?.status).toBe("ai_proposed");

    const conceptUpdates = buildDecisionUpdatesFromConcept({
      concept: makeBaseConcept(),
      origin: "ai",
      status: "user_approved",
      artifactRevision: 1,
    });
    expect(conceptUpdates.every((u) => u.status === "ai_proposed")).toBe(true);
  });

  it("detects cross-field protagonist remnants, incompatible genres/tones, rules, exclusions, and rejected reintroductions", () => {
    const cleanConcept = makeBaseConcept();
    const cleanResult = validateConceptConsistency({
      concept: cleanConcept,
      decisions: [
        makeDecision({
          topic: "content_boundaries",
          value: "time travel, zombies",
          status: "user_established",
          origin: "user",
        }),
      ],
    });
    expect(cleanResult.valid).toBe(true);
    expect(cleanResult.issues.filter((i) => i.severity === "error")).toHaveLength(0);

    // 1. Protagonist changed to journalist while logline/episode1Hook still say detective
    const remnantResult = validateConceptConsistency({
      concept: makeBaseConcept({
        protagonistHook: "Clara Mercer, a tenacious investigative journalist covering shipping corruption.",
        logline: "A disgraced detective uncovers forged manifests before a hurricane hits.",
        episode1Hook: "Detective Mercer walks into the harbor vault.",
      }),
      previousConcept: makeBaseConcept({
        protagonistHook: "Clara Mercer, a disgraced harbour detective.",
      }),
    });
    expect(remnantResult.valid).toBe(false);
    expect(remnantResult.issues.some((i) => i.code === "PROTAGONIST_ROLE_REMNANT")).toBe(true);

    // 2. Exclusions & rejected directions across all fields (ignoring negated phrases!)
    const negatedSafe = validateConceptConsistency({
      concept: makeBaseConcept({
        premise: "A strictly grounded dockyard mystery without zombies or time travel anywhere.",
      }),
    });
    expect(negatedSafe.issues.some((i) => i.code === "EXCLUSION_VIOLATION")).toBe(false);

    const violatedExclusion = validateConceptConsistency({
      concept: makeBaseConcept({
        episode1Hook: "Clara discovers a secret time travel portal under Pier 4.",
      }),
      decisions: [
        makeDecision({
          topic: "avoid_secret_syndicate",
          value: "secret syndicate",
          status: "user_rejected",
          origin: "user",
        }),
      ],
    });
    expect(violatedExclusion.valid).toBe(false);
    expect(violatedExclusion.issues.some((i) => i.code === "EXCLUSION_VIOLATION")).toBe(true);

    // 3. Contradictory world rules + cozy tone vs brutal gore
    const ruleConflict = validateConceptConsistency({
      concept: makeBaseConcept({
        genre: "Hard Science Fiction",
        tone: "Whimsical cozy comedy",
        premise:
          "Magic does not exist anywhere in this universe, yet her apprentice casts spells and executes graphic torture.",
      }),
    });
    expect(ruleConflict.valid).toBe(false);
    expect(ruleConflict.issues.some((i) => i.code === "WORLD_RULE_CONTRADICTION_MAGIC")).toBe(true);
    expect(ruleConflict.issues.some((i) => i.code === "TONE_DIRECTION_CONFLICT")).toBe(true);
  });
});

describe("Milestone 1.3: Transactional deterministic undo preserving history and unrelated edits", () => {
  it("restores prior revision as a new revision, syncs brief & decisions, handles repeated undo, unrelated later edits, and approval locks", async () => {
    const harness = createServiceTestHarness();
    const userId = randomUUID();
    const session = await harness.repos.creationSessions.create({
      userId,
      title: "Harbor Forgery",
      stage: "concept_review",
      briefSummary: creativeBriefSchema.parse({
        workingTitle: "Harbor Forgery",
        genre: "Investigative Mystery",
        tone: "Tense and atmospheric",
      }),
    });

    const rev1Concept = makeBaseConcept({ title: "Harbor Forgery", tone: "Tense and atmospheric" });
    const rev1 = await harness.repos.creationArtifacts.createRevision({
      sessionId: session.id,
      artifactType: "story_concept",
      status: "in_review",
      source: "ai",
      title: rev1Concept.title,
      content: rev1Concept,
      changeSummary: "Initial draft",
    });
    await harness.repos.creationSessions.update(session.id, { activeArtifactId: rev1.id }, session.version);

    // Rev 2: Direct user edit changes tone
    const edit1 = await harness.service.patchArtifact(userId, session.id, rev1.id, {
      expectedRevision: 1,
      content: { tone: "Bleak claustrophobic noir" },
      changeSummary: "Updated tone",
    });
    expect(edit1.artifact.revision).toBe(2);

    // Rev 3: Direct user edit changes title (unrelated edit after tone change)
    const edit2 = await harness.service.patchArtifact(userId, session.id, edit1.artifact.id, {
      expectedRevision: 2,
      content: { title: "Drowned Ledgers" },
      changeSummary: "Renamed title",
    });
    expect(edit2.artifact.revision).toBe(3);

    // Stale expectedRevision throws STALE_VERSION conflict
    await expect(
      harness.service.undoLastArtifactMutation({
        userId,
        sessionId: session.id,
        request: { expectedRevision: 2 },
      }),
    ).rejects.toThrow(/stale/i);

    // Undo #1 (idempotent key undo-1): reverts ONLY title (Rev 3 -> Rev 4 restoring Rev 2), KEEPS Rev 2's noir tone!
    const undo1 = await harness.service.undoLastArtifactMutation({
      userId,
      sessionId: session.id,
      request: { expectedRevision: 3, clientMessageId: "undo-1" },
    });
    expect(undo1.undone).toBe(true);
    expect(undo1.restoredArtifact?.revision).toBe(4);
    expect(undo1.targetRevision).toBe(2);
    expect(undo1.restoredArtifact?.content["title"]).toBe("Harbor Forgery");
    expect(undo1.restoredArtifact?.content["tone"]).toBe("Bleak claustrophobic noir");
    expect(undo1.session.briefSummary.tone).toBe("Bleak claustrophobic noir");
    expect(undo1.session.title).toBe("Harbor Forgery");

    // Retrying same clientMessageId replays idempotently without creating rev 5!
    const retryUndo = await harness.service.undoLastArtifactMutation({
      userId,
      sessionId: session.id,
      request: { clientMessageId: "undo-1" },
    });
    expect(retryUndo.idempotentReplay).toBe(true);
    expect(retryUndo.restoredArtifact?.revision).toBe(4);

    // Undo #2: walks backward past Rev 2 to Rev 1 (saved as Rev 5)
    const undo2 = await harness.service.undoLastArtifactMutation({
      userId,
      sessionId: session.id,
      request: { clientMessageId: "undo-2" },
    });
    expect(undo2.undone).toBe(true);
    expect(undo2.restoredArtifact?.revision).toBe(5);
    expect(undo2.targetRevision).toBe(1);
    expect(undo2.restoredArtifact?.content["tone"]).toBe("Tense and atmospheric");

    // Undo #3: at baseline rev 1 -> nothing earlier to undo cleanly without ping-ponging!
    const undo3 = await harness.service.undoLastArtifactMutation({
      userId,
      sessionId: session.id,
      request: { clientMessageId: "undo-3" },
    });
    expect(undo3.undone).toBe(false);
    expect(undo3.reason).toBe("nothing_to_undo");

    // History never deleted: all 5 revisions remain recorded!
    const history = await harness.repos.creationArtifacts.listBySession(session.id);
    expect(history.map((h) => h.revision)).toEqual([5, 4, 3, 2, 1]);

    // Protecting approved artifacts without confirmation override
    await harness.repos.creationArtifacts.updateStatus(
      must(undo2.restoredArtifact, "restoredArtifact").id,
      "approved",
      "Approved",
    );
    const lockedUndo = await harness.service.undoLastArtifactMutation({
      userId,
      sessionId: session.id,
      request: { clientMessageId: "undo-4" },
    });
    expect(lockedUndo.undone).toBe(false);
    expect(lockedUndo.reason).toBe("requires_confirmation");
  });
});

describe("Milestone 2.4 & Milestone 3: Conflict classification, novelty, quality separation, and sustainability", () => {
  it("classifies hard contradictions, soft realistic+supernatural tension, preference changes, and explicit overrides", () => {
    const hard = classifyCreativeConflicts({
      incomingText: "Keep it strictly non-magical historical London where wizards cast spells.",
    });
    expect(hard.hasHardContradiction).toBe(true);
    expect(hard.clarifyingQuestion).toBeTruthy();

    const soft = classifyCreativeConflicts({
      incomingText: "Give me a grounded realistic emotional tone inside a subtle supernatural mystery.",
    });
    expect(soft.hasHardContradiction).toBe(false);
    expect(soft.findings.some((f) => f.kind === "soft_tension")).toBe(true);

    const prefChange = classifyCreativeConflicts({
      incomingText: "Actually switch the genre to dark comedy instead of historical drama.",
      decisions: [makeDecision({ topic: "genre", value: "Historical Drama", status: "user_established", origin: "user" })],
    });
    expect(prefChange.findings.some((f) => f.kind === "preference_change" && f.topic === "genre")).toBe(true);

    const override = classifyCreativeConflicts({
      incomingText: "Override the exclusion and revisit time travel in this arc.",
      decisions: [makeDecision({ topic: "avoid_time_travel", value: "time travel", status: "user_rejected", origin: "user" })],
    });
    expect(override.hasHardContradiction).toBe(false);
    expect(override.findings.some((f) => f.kind === "explicit_override")).toBe(true);
  });

  it("evaluates novelty without word/name blacklists, detects cross-session clichés, separates readiness/quality/compliance, and checks sustainability", () => {
    const fresh = makeBaseConcept({
      protagonistHook: "Elena Vance, a marine acoustics engineer auditing quieted buoys.",
      tone: "Noir and tactile",
    });
    // Zero false penalties on ordinary names/words like Elena, Noir, etc.
    const freshNovelty = evaluateConceptNovelty({ concept: fresh });
    expect(freshNovelty.familiarPatterns).toHaveLength(0);
    expect(freshNovelty.distinctivenessScore).toBeGreaterThanOrEqual(75);

    const cliche = makeBaseConcept({
      premise:
        "A chosen one amnesiac assassin fights a shadowy secret organization to save the entire world before a doomsday countdown.",
      centralConflict: "Stopping an evil shadowy secret organization.",
      stakes: "High stakes.",
    });
    const clicheNovelty = evaluateConceptNovelty({ concept: cliche });
    expect(clicheNovelty.familiarPatterns.length).toBeGreaterThanOrEqual(2);
    expect(clicheNovelty.recommendations.length).toBeGreaterThanOrEqual(2);
    expect(clicheNovelty.distinctivenessScore).toBeLessThan(freshNovelty.distinctivenessScore);

    // Cross-session repetition detection
    const repeatedNovelty = evaluateConceptNovelty({
      concept: makeBaseConcept(),
      priorSessionConcepts: [
        {
          title: "Previous Harbour Case",
          premise: makeBaseConcept().premise,
          protagonistHook: makeBaseConcept().protagonistHook,
          centralConflict: makeBaseConcept().centralConflict,
        },
      ],
    });
    expect(repeatedNovelty.repeatedUserSessionPatterns?.length).toBeGreaterThan(0);

    // Readiness vs Quality vs Compliance separated cleanly with undecided format
    const readiness = evaluateConceptReadiness({
      concept: fresh,
      brief: creativeBriefSchema.parse({}),
      decisions: [],
    });
    expect(readiness.isReady).toBe(true);
    expect(readiness.creativeQuality?.overallScore).toBeGreaterThan(60);
    expect(readiness.constraintCompliance?.compliant).toBe(true);

    // Standalone premise isn't forced into endless continuing series
    const chamber = makeBaseConcept({
      premise: "Two estranged air-traffic controllers trapped for one single night in an iced tower confront who falsified a runway report.",
      centralMystery: undefined,
      narrativePotential: "Tight single-night chamber thriller.",
      targetEpisodeCount: 1,
    });
    const chamberFit = evaluateNarrativeSustainability({
      concept: chamber,
      brief: creativeBriefSchema.parse({}),
    });
    expect(chamberFit.fit).toBe("standalone");

    const qualityCliche = evaluateCreativeQuality({ concept: cliche, novelty: clicheNovelty });
    expect(qualityCliche.overallScore).toBeLessThan(
      evaluateCreativeQuality({ concept: fresh, novelty: freshNovelty }).overallScore,
    );

    const complianceViolation = evaluateConstraintCompliance({
      concept: makeBaseConcept({ episode1Hook: "Clara enters a time travel machine." }),
      brief: creativeBriefSchema.parse({ contentBoundaries: { ageRating: null, exclusions: ["time travel"] } }),
    });
    expect(complianceViolation.compliant).toBe(false);
  });
});

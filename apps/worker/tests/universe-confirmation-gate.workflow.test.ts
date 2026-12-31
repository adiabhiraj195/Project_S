import { randomUUID } from "node:crypto";
import type { Queue } from "bullmq";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DeterministicTestChatProvider } from "@story-engine/ai";
import type { QueueName } from "@story-engine/contracts";
import {
  createPrismaClient,
  createRepositoryRegistry,
  PrismaUnitOfWork,
} from "@story-engine/database";
import { CreationSessionService, OutboxService } from "@story-engine/domain";
import { createLogger, hashPassword, QUEUE_NAMES } from "@story-engine/shared";
import { createOutboxProcessor } from "../src/processors/outbox-processor.js";
import { CreativeDirectorOrchestrator } from "../src/workflows/creative-director.js";

const DATABASE_URL =
  process.env["DATABASE_URL"] ??
  "postgresql://story_engine:story_engine_dev@127.0.0.1:5433/story_engine?schema=public";

function must<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${label} to be defined.`);
  }
  return value;
}

describe("Creative Director Universe Creation Confirmation Gate, Recovery & Persistence (PG)", () => {
  const prisma = createPrismaClient(DATABASE_URL);
  const repos = createRepositoryRegistry(prisma);
  const uow = new PrismaUnitOfWork(prisma);
  const sessionService = new CreationSessionService(uow);
  const outboxService = new OutboxService(repos.outbox);
  const logger = createLogger({ service: "universe-gate-workflow-test", level: "silent" });
  let checkpointer: PostgresSaver;
  let userId = "";

  beforeAll(async () => {
    await prisma.$connect();
    checkpointer = PostgresSaver.fromConnString(DATABASE_URL);
    await checkpointer.setup();

    const user = await repos.users.create({
      email: `gate-wf-${randomUUID()}@test.local`,
      passwordHash: await hashPassword("Password123!"),
      displayName: "Gate Workflow Tester",
    });
    userId = user.id;
  });

  const createdSessionIds: string[] = [];

  afterAll(async () => {
    for (const sId of createdSessionIds) {
      await prisma.creationSession.deleteMany({ where: { id: sId } });
    }
    if (userId) {
      const universes = await prisma.universe.findMany({
        where: { ownerId: userId },
        select: { id: true },
      });
      const universeIds = universes.map((u) => u.id);
      if (universeIds.length > 0) {
        await prisma.outboxEvent.deleteMany({
          where: { aggregateId: { in: universeIds } },
        });
      }
      await prisma.universe.deleteMany({ where: { ownerId: userId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  it("requires explicit authorization after concept approval, ignores vague phrases/delegations, syncs direct edits, and is idempotent on replay", async () => {
    const queuedUniverseJobs: Array<{ name: string; data: unknown; opts: unknown }> = [];
    const universeQueue = {
      add: (name: string, data: unknown, opts?: unknown) => {
        queuedUniverseJobs.push({ name, data, opts });
        return Promise.resolve({ id: "job-mock-1" });
      },
    } as unknown as Queue;

    const chat = new DeterministicTestChatProvider();
    const orchestrator = new CreativeDirectorOrchestrator({
      chatModel: chat,
      repos,
      uow,
      checkpointer,
      queues: { universe: universeQueue },
      logger,
    });

    // 1. Start session with rich idea -> drafts Story Concept with decisions & readiness
    const created = await sessionService.createSession(userId, {
      initialIdea:
        "A forensic sound archivist discovers spliced emergency broadcasts in a flooded subway bunker. Avoid any supernatural ghosts.",
    });
    createdSessionIds.push(created.session.id);

    chat.queueStructuredResponse("director.idea-extractor.v1", {
      workingTitle: "Line Zero Archive",
      premise: "Forensic sound archivist uncovers spliced magnetic emergency reels beneath a flooded bunker.",
      genre: "Acoustic Noir Thriller",
      subgenres: ["Audio Mystery"],
      tone: "Atmospheric and suspenseful",
      settingSummary: "Flooded pre-war subway relay stations",
      protagonistConcept: "Sera Lin, forensic tape conservationist",
      centralConflict: "Someone inside city transit is erasing living witnesses from historical reels.",
      centralMystery: "Why a tape stamped next year carries her own voice.",
      stakes: "The drainage pumps lock automatically at dawn.",
      themes: ["Truth", "Obsession"],
      explicitUserConstraints: ["Avoid any supernatural ghosts"],
      rejectedIdeas: ["supernatural ghosts"],
      delegatedDimensions: [],
      openQuestions: [],
    });
    chat.queueStructuredResponse("director.concept-generator.v1", {
      concept: {
        title: "Line Zero Archive",
        logline:
          "A forensic tape archivist inside a flooded metro vault finds her own voice spliced into a decades-old distress reel.",
        premise:
          "Sera Lin restores magnetic reels beneath shuttered subway lines where carrier-current recordings expose an ongoing institutional cover-up.",
        genre: "Acoustic Noir Thriller",
        subgenres: ["Audio Mystery"],
        tone: "Atmospheric and suspenseful",
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "TV-14", exclusions: ["supernatural ghosts"] },
        settingHook: "Flooded concrete subway cisterns beneath Lower Harbor.",
        protagonistHook: "Sera Lin, methodical forensic magnetic-tape restorer.",
        centralConflict: "Transit security wants Reel 19 burned before public hearings begin.",
        centralMystery: "How a dated maintenance reel captured tonight's sabotage.",
        stakes: "If dawn sluice gates shut first, evidence and witnesses drown together.",
        narrativePotential: "Seven interlocking relay stations form a citywide conspiracy map.",
        episode1Hook:
          "While cleaning corrosion on Reel 19, Sera hears a timestamp announcing today's flood alarm.",
        themes: ["Memory", "Truth"],
        targetFormat: "audio_drama",
        targetDurationMinutes: 8,
      },
      assistantMessage:
        "Here is your **Line Zero Archive** concept. Let me know what to refine or approve it to prepare your Universe Creation Brief.",
      alternatives: [],
    });

    const t1 = await orchestrator.processTurn({
      sessionId: created.session.id,
      userId,
      messageId: created.initialMessage.id,
    });
    expect(t1.stage).toBe("concept_review");

    // Verify rejected direction persisted in creation_decisions
    const afterT1 = await sessionService.getSessionDetail(userId, created.session.id);
    expect(afterT1.readinessEvaluation?.isReady).toBe(true);
    expect(
      afterT1.creativeDecisions.some(
        (d) => d.status === "user_rejected" && d.value.toLowerCase().includes("ghost"),
      ),
    ).toBe(true);

    // 2. Direct user edit updates artifact revision 2 and marks user_approved decisions
    const conceptArt = must(afterT1.activeArtifact, "conceptArt");
    const patchedDirect = await sessionService.patchArtifact(
      userId,
      created.session.id,
      conceptArt.id,
      {
        expectedRevision: conceptArt.revision,
        content: {
          ...conceptArt.content,
          title: "Sub-Harbor Zero",
          tone: "Taut forensic paranoia",
        },
        changeSummary: "User refined title and tone directly",
      },
      { sourceMode: "direct_user" },
    );
    expect(patchedDirect.artifact.revision).toBe(2);

    // 3. Approve concept in chat -> transitions ONLY to universe_creation_confirmation with UniverseCreationBrief
    const approveMsg = await sessionService.addUserMessage(userId, created.session.id, {
      content: "Approve concept",
      clientMessageId: "approve-concept-chat",
    });
    chat.queueStructuredResponse("director.concept-readiness.v1", {
      isReady: true,
      readinessScore: 91,
      blockingIssues: [],
      warnings: [],
      strengths: ["Strong tactile acoustic mystery"],
      recommendedNextAction: "prepare_universe_brief",
    });

    const tApprove = await orchestrator.processTurn({
      sessionId: created.session.id,
      userId,
      messageId: approveMsg.messageEntity.id,
    });
    expect(tApprove.stage).toBe("universe_creation_confirmation");
    expect(queuedUniverseJobs).toHaveLength(0);

    const detailConfirm = await sessionService.getSessionDetail(userId, created.session.id);
    expect(detailConfirm.session.universeId).toBeNull();
    expect(detailConfirm.activeArtifact?.artifactType).toBe("universe_creation_brief");
    expect(detailConfirm.activeArtifact?.content["workingUniverseTitle"]).toBe("Sub-Harbor Zero");
    expect(detailConfirm.activeArtifact?.content["confirmationPrompt"]).toBe(
      "Are you ready for me to build this universe?",
    );
    expect(detailConfirm.universeAuthorization).toBeNull();
    expect(detailConfirm.analytics.countsByEvent["concept_approved"]).toBe(1);
    expect(detailConfirm.analytics.countsByEvent["universe_brief_generated"]).toBe(1);

    // 4. Vague affirmations & delegations MUST NOT start Universe Creation!
    for (const phrase of [
      "Looks good",
      "Looks interesting",
      "Surprise me",
      "You decide",
    ]) {
      const m = await sessionService.addUserMessage(userId, created.session.id, {
        content: phrase,
        clientMessageId: `non-auth-${phrase}`,
      });
      const turn = await orchestrator.processTurn({
        sessionId: created.session.id,
        userId,
        messageId: m.messageEntity.id,
      });
      expect(turn.stage).toBe("universe_creation_confirmation");
    }
    expect(queuedUniverseJobs).toHaveLength(0);

    // 5. Refine universe_creation_brief via chat before building (remains in confirmation stage!)
    const refineBriefMsg = await sessionService.addUserMessage(userId, created.session.id, {
      content: "Make the brief tone slightly bleak and claustrophobic",
      clientMessageId: "refine-brief-1",
    });
    chat.queueStructuredResponse("director.intent-classifier.v1", {
      intent: "request_change",
      confidence: 0.94,
      targetArtifactType: "universe_creation_brief",
      targetSection: "tone",
      delegatedDimensions: [],
      summaryForUser: "Refine Universe Creation Brief tone.",
    });
    chat.queueStructuredResponse("director.feedback-to-patch.v1", {
      patches: [
        {
          targetArtifactType: "universe_creation_brief",
          baseRevision: 1,
          operation: "replace_field",
          path: "tone",
          value: "Bleak, claustrophobic forensic paranoia",
          reason: "Creator requested darker brief tone prior to confirmation",
          affectedFields: ["tone"],
        },
      ],
      summary: "Updated the Universe Creation Brief tone before build.",
      needsFullRegenerate: false,
    });
    const tRefine = await orchestrator.processTurn({
      sessionId: created.session.id,
      userId,
      messageId: refineBriefMsg.messageEntity.id,
    });
    expect(tRefine.stage).toBe("universe_creation_confirmation");
    expect(queuedUniverseJobs).toHaveLength(0);

    const detailBriefRev2 = await sessionService.getSessionDetail(userId, created.session.id);
    expect(detailBriefRev2.activeArtifact?.revision).toBe(2);
    expect(detailBriefRev2.activeArtifact?.content["tone"]).toBe(
      "Bleak, claustrophobic forensic paranoia",
    );

    // 6. Explicit natural-language authorization starts Universe workflow cleanly ONCE!
    const authMsg = await sessionService.addUserMessage(userId, created.session.id, {
      content: "Yes, build this universe.",
      clientMessageId: "explicit-auth-nl",
    });
    chat.queueStructuredResponse("director.universe-request-prep.v1", {
      name: "Sub-Harbor Zero",
      concept: "Flooded subway acoustic espionage mystery.",
      genre: "Acoustic Noir Thriller",
      subgenres: ["Audio Mystery"],
      tone: "Bleak, claustrophobic forensic paranoia",
      targetAudience: "Adult",
      contentBoundaries: { ageRating: "TV-14", exclusions: ["supernatural ghosts"] },
    });

    const tAuth = await orchestrator.processTurn({
      sessionId: created.session.id,
      userId,
      messageId: authMsg.messageEntity.id,
    });
    expect(tAuth.stage).toBe("universe_building");
    expect(queuedUniverseJobs).toHaveLength(1);

    const detailAuthorized = await sessionService.getSessionDetail(userId, created.session.id);
    expect(detailAuthorized.universeAuthorization?.authorizationMethod).toBe("natural_language");
    expect(detailAuthorized.universeAuthorization?.briefRevision).toBe(2);
    expect(detailAuthorized.universeAuthorization?.conceptRevision).toBe(2);
    expect(detailAuthorized.universeAuthorization?.jobId).toBeTruthy();
    expect(detailAuthorized.analytics.countsByEvent["universe_creation_authorized"]).toBe(1);
    const messagesCountBeforeReplay = detailAuthorized.recentMessages.length;

    // 7. Replaying exact same messageId (simulating BullMQ redelivery/crash recovery) is 100% idempotent
    const tReplay = await orchestrator.processTurn({
      sessionId: created.session.id,
      userId,
      messageId: authMsg.messageEntity.id,
    });
    expect(tReplay.stage).toBe("universe_building");
    expect(queuedUniverseJobs).toHaveLength(1);

    const afterReplay = await sessionService.getSessionDetail(userId, created.session.id);
    expect(afterReplay.recentMessages.length).toBe(messagesCountBeforeReplay);

    // Verify OutboxProcessor processes pending GENERATION_DISPATCH_REQUESTED cleanly with jobId deduplication
    const outboxQueues = new Map<QueueName, Queue>([[QUEUE_NAMES.UNIVERSE, universeQueue]]);
    const outboxProcessor = createOutboxProcessor({
      outboxService,
      queues: outboxQueues,
      logger,
    });
    const outboxResult = await outboxProcessor({
      id: "outbox-job-1",
      data: { triggeredAt: new Date().toISOString(), batchSize: 25 },
    } as never);
    expect(outboxResult.processed).toBeGreaterThanOrEqual(1);
    // Outbox job carries exact deterministic jobId so Redis/BullMQ ignores duplicates
    const matchingJob = queuedUniverseJobs.find((job) => {
      const data = job.data as { runId?: string } | undefined;
      return data?.runId === detailAuthorized.universeAuthorization?.generationRunId;
    });
    expect(matchingJob).toBeDefined();
    const matchingOpts = (matchingJob?.opts ?? {}) as { jobId?: string };
    expect(matchingOpts.jobId).toBe(detailAuthorized.universeAuthorization?.jobId);
  });
});

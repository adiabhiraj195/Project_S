import { createHash, randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import type { Express } from "express";
import { describe, expect, it } from "vitest";
import {
  creativeBriefSchema,
  type GenerationJobPayload,
  type OutputFormat,
} from "@story-engine/contracts";
import {
  EpisodeService,
  StoryArcService,
  UniverseService,
  type AuditLogEntity,
  type AuditLogRepository,
  type CreationAnalyticsEventEntity,
  type CreationArtifactEntity,
  type CreationMessageEntity,
  type CreationSessionEntity,
  type EpisodeEntity,
  type GenerationRunEntity,
  type GenerationRunRepository,
  type RepositoryRegistry,
  type SessionEntity,
  type SessionRepository,
  type StoryArcEntity,
  type UnitOfWork,
  type UniverseEntity,
  type UniverseRepository,
  type UserEntity,
  type UserRepository,
} from "@story-engine/domain";
import { createApp } from "../src/app.js";
import type { JobDispatcher } from "../src/modules/generation-runs/job-dispatcher.js";

interface RouteEnvelope {
  data?: {
    id?: string;
    format?: OutputFormat;
    outputFormat?: OutputFormat;
    nextStage?: string;
    approvalKind?: string;
  };
  error?: {
    code?: string;
    message?: string;
  };
}

async function invokeApp(
  app: Express,
  params: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
  },
): Promise<{ status: number; body: RouteEnvelope }> {
  const socket = new Socket();
  Object.defineProperty(socket, "remoteAddress", { value: "127.0.0.1", configurable: true });
  const req = new IncomingMessage(socket);
  Object.defineProperty(req, "ip", { value: "127.0.0.1", configurable: true });
  req.method = params.method;
  req.url = params.path;

  const rawBody = params.body !== undefined ? JSON.stringify(params.body) : "";
  const lowerHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(params.headers ?? {})) {
    lowerHeaders[k.toLowerCase()] = v;
  }
  if (rawBody.length > 0 && !lowerHeaders["content-type"]) {
    lowerHeaders["content-type"] = "application/json";
    lowerHeaders["content-length"] = String(Buffer.byteLength(rawBody));
  }
  req.headers = lowerHeaders;
  if (rawBody.length > 0) req.push(rawBody);
  req.push(null);

  const res = new ServerResponse(req);
  const chunks: Buffer[] = [];
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);

  res.write = ((chunk: unknown, ...rest: unknown[]) => {
    if (typeof chunk === "string") chunks.push(Buffer.from(chunk));
    else if (chunk instanceof Uint8Array) chunks.push(Buffer.from(chunk));
    return (origWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
  }) as ServerResponse["write"];

  return await new Promise((resolve, reject) => {
    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (typeof chunk === "string") chunks.push(Buffer.from(chunk));
      else if (chunk instanceof Uint8Array) chunks.push(Buffer.from(chunk));
      const result = (origEnd as (...args: unknown[]) => ServerResponse)(chunk, ...rest);
      const rawText = Buffer.concat(chunks).toString("utf8");
      try {
        resolve({
          status: res.statusCode,
          body: (rawText ? JSON.parse(rawText) : {}) as RouteEnvelope,
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error("Invalid JSON response"));
      }
      return result;
    }) as ServerResponse["end"];

    app(req, res);
  });
}

function createArcFormatRoutesHarness() {
  const userId = randomUUID();
  const universeId = randomUUID();
  const arc1Id = randomUUID();
  const arc2Id = randomUUID();
  const creationSessionId = randomUUID();
  const arcArtifactId = randomUUID();
  const arcRunId = randomUUID();
  const rawToken = "test-arc-format-token";
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  const csrfToken = "test-arc-format-csrf";
  const now = new Date("2026-12-06T12:00:00Z");

  const user: UserEntity = {
    id: userId,
    email: "creator@example.com",
    passwordHash: "hash",
    displayName: "Creator",
    createdAt: now,
    updatedAt: now,
  };
  const session: SessionEntity = {
    id: randomUUID(),
    userId,
    tokenHash,
    csrfToken,
    expiresAt: new Date(Date.now() + 3600_000),
    revokedAt: null,
    userAgent: null,
    ipAddress: null,
    createdAt: now,
  };
  const universe: UniverseEntity = {
    id: universeId,
    ownerId: userId,
    name: "Amber Vault",
    slug: "amber-vault",
    description: "Deep cavern relay",
    premise: "Subterranean acoustic stations",
    genre: "Mystery",
    subgenres: [],
    tone: "Atmospheric",
    targetAudience: "Adult",
    contentBoundaries: { ageRating: null, exclusions: [] },
    worldOverview: "Relay caves",
    geographySummary: "Deep chambers",
    historyAndTimeline: { summary: "Founded 1890", eras: [] },
    societyAndCulture: "Surveyors",
    factions: [],
    powerOrTechSystems: { overview: "Steam resonance", limitations: [], costs: [] },
    centralConflicts: ["Tunnel collapse"],
    centralMysteries: ["Missing team"],
    status: "approved",
    currentVersion: 1,
    isSample: false,
    createdAt: now,
    updatedAt: now,
  };

  const storyArcs = new Map<string, StoryArcEntity>([
    [
      arc1Id,
      {
        id: arc1Id,
        universeId,
        name: "Arc 1",
        synopsis: "Initial expedition",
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
      },
    ],
    [
      arc2Id,
      {
        id: arc2Id,
        universeId,
        name: "Arc 2",
        synopsis: "Studio arc review",
        plan: {},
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
      },
    ],
  ]);

  const episodes = new Map<string, EpisodeEntity>();
  const creationSessions = new Map<string, CreationSessionEntity>([
    [
      creationSessionId,
      {
        id: creationSessionId,
        userId,
        universeId,
        storyArcId: arc2Id,
        episodeId: null,
        mode: "onboarding",
        status: "active",
        stage: "arc_review",
        title: "Amber Vault",
        briefSummary: creativeBriefSchema.parse({ premise: "Subterranean stations" }),
        activeArtifactId: arcArtifactId,
        activeGenerationRunId: arcRunId,
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
    ],
  ]);

  const creationArtifacts = new Map<string, CreationArtifactEntity>([
    [
      arcArtifactId,
      {
        id: arcArtifactId,
        sessionId: creationSessionId,
        artifactType: "story_arc",
        status: "in_review",
        revision: 1,
        source: "ai",
        title: "Arc 2",
        content: {
          name: "Arc 2",
          synopsis: "Studio arc review",
          roadmap: [{ id: "rm_1", sequence: 1, title: "Descent" }],
        },
        changeSummary: null,
        linkedEntityType: "story_arc",
        linkedEntityId: arc2Id,
        createdAt: now,
        updatedAt: now,
      },
    ],
  ]);

  const creationMessages: CreationMessageEntity[] = [];
  const analytics: CreationAnalyticsEventEntity[] = [];
  const runs = new Map<string, GenerationRunEntity>([
    [
      arcRunId,
      {
        id: arcRunId,
        userId,
        universeId,
        storyArcId: arc2Id,
        episodeId: null,
        workflowType: "arc",
        status: "awaiting_review",
        idempotencyKey: "arc2-run",
        currentNode: "awaitReview",
        input: {},
        result: null,
        error: null,
        threadId: "thread-arc2",
        checkpointRef: null,
        promptVersion: "arc.v1",
        modelMetadata: {},
        usage: null,
        startedAt: now,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
  ]);

  const dispatched: Array<{
    payload: GenerationJobPayload;
    jobName?: "start" | "resume" | "convert";
    resumeData?: Record<string, unknown>;
  }> = [];
  const auditLogs: AuditLogEntity[] = [];

  const repos = {
    users: { findById: (id) => Promise.resolve(id === user.id ? user : null) } as Partial<UserRepository>,
    sessions: {
      findActiveByTokenHash: (hash) => Promise.resolve(hash === tokenHash ? session : null),
    } as Partial<SessionRepository>,
    universes: {
      findById: (id) => Promise.resolve(id === universe.id ? universe : null),
    } as Partial<UniverseRepository>,
    storyArcs: {
      findById: (id: string) => Promise.resolve(storyArcs.get(id) ?? null),
      findRoadmapItemById: () => Promise.resolve(null),
      updateWithVersion: (id: string, expectedVersion: number, data: Partial<StoryArcEntity>) => {
        const cur = storyArcs.get(id);
        if (!cur || cur.currentVersion !== expectedVersion) return Promise.resolve(null);
        const updated = { ...cur, ...data, updatedAt: new Date() };
        storyArcs.set(id, updated);
        return Promise.resolve(updated);
      },
    },
    episodes: {
      create: (input: Omit<EpisodeEntity, "id" | "createdAt" | "updatedAt"> & { id?: string }) => {
        const ep: EpisodeEntity = {
          ...input,
          id: input.id ?? randomUUID(),
          outputFormat: input.outputFormat ?? input.format,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        episodes.set(ep.id, ep);
        return Promise.resolve(ep);
      },
    },
    creationSessions: {
      findById: (id: string) => Promise.resolve(creationSessions.get(id) ?? null),
      update: (id: string, data: Partial<CreationSessionEntity>) => {
        const cur = creationSessions.get(id);
        if (!cur) throw new Error(`Missing session ${id}`);
        const updated = { ...cur, ...data, version: cur.version + 1, updatedAt: new Date() };
        creationSessions.set(id, updated);
        return Promise.resolve(updated);
      },
    },
    creationArtifacts: {
      findById: (id: string) => Promise.resolve(creationArtifacts.get(id) ?? null),
      findLatestByType: (sessionId: string, artifactType: string) => {
        const found = Array.from(creationArtifacts.values())
          .filter((a) => a.sessionId === sessionId && a.artifactType === artifactType)
          .sort((a, b) => b.revision - a.revision)[0];
        return Promise.resolve(found ?? null);
      },
      listLatestBySession: (sessionId: string) => {
        const byType = new Map<string, CreationArtifactEntity>();
        for (const art of creationArtifacts.values()) {
          if (art.sessionId !== sessionId) continue;
          const prev = byType.get(art.artifactType);
          if (!prev || art.revision > prev.revision) byType.set(art.artifactType, art);
        }
        return Promise.resolve(Array.from(byType.values()));
      },
      updateStatus: (id: string, status: CreationArtifactEntity["status"], changeSummary?: string | null) => {
        const a = creationArtifacts.get(id);
        if (!a) throw new Error(`Missing artifact ${id}`);
        const next = { ...a, status, ...(changeSummary !== undefined ? { changeSummary } : {}) };
        creationArtifacts.set(id, next);
        return Promise.resolve(next);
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
        creationMessages.push(msg);
        return Promise.resolve({ message: msg, created: true });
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
    },
    generationRuns: {
      findById: (id: string) => Promise.resolve(runs.get(id) ?? null),
    } as Partial<GenerationRunRepository>,
    auditLogs: {
      create: (input) => {
        const entry: AuditLogEntity = {
          id: randomUUID(),
          ...input,
          createdAt: new Date(),
        };
        auditLogs.push(entry);
        return Promise.resolve(entry);
      },
    } as Partial<AuditLogRepository>,
  } as unknown as RepositoryRegistry;

  const uow: UnitOfWork = {
    runInTransaction: (fn) => fn(repos),
  };

  const jobDispatcher: JobDispatcher = {
    enqueueGenerationJob: (payload, options) => {
      dispatched.push({
        payload,
        jobName: options?.jobName,
        resumeData: options?.resumeData,
      });
      return Promise.resolve({ jobId: `job-${payload.runId}`, queue: "arc-generation" });
    },
    enqueueOutboxTrigger: () => Promise.resolve(),
    getSafeJobStatus: () => Promise.resolve(null),
    close: () => Promise.resolve(),
  };

  const app = createApp({
    corsOrigin: "http://localhost:3000",
    readiness: {
      checkDatabase: () => Promise.resolve(true),
      checkRedis: () => Promise.resolve(true),
    },
    apiV1: {
      repos,
      uow,
      universeService: new UniverseService(repos, uow),
      storyArcService: new StoryArcService(repos, uow),
      episodeService: new EpisodeService(repos, uow),
      jobDispatcher,
      cookieSecure: false,
      sessionTtlHours: 24,
    },
  });

  const authHeaders = {
    cookie: `se_session=${rawToken}; se_csrf=${csrfToken}`,
    "x-csrf-token": csrfToken,
  };

  return {
    app,
    universeId,
    arc1Id,
    arc2Id,
    creationSessionId,
    arcArtifactId,
    storyArcs,
    dispatched,
    authHeaders,
  };
}

describe("Arc & Episode format routes", () => {
  it("remembers chosen format per arc on POST /universes/:universeId/episodes and inherits it when omitted", async () => {
    const h = createArcFormatRoutesHarness();

    const ep1Res = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/universes/${h.universeId}/episodes`,
      headers: h.authHeaders,
      body: {
        type: "arc_dependent",
        storyArcId: h.arc1Id,
        title: "Ep 1 Screenplay",
        format: "screenplay",
      },
    });
    expect(ep1Res.status).toBe(201);
    expect(ep1Res.body.data?.format).toBe("screenplay");
    expect(h.storyArcs.get(h.arc1Id)?.autoGenerationConfig.defaultFormat).toBe("screenplay");

    // Ep 2 omits format -> inherits screenplay from Arc 1
    const ep2Res = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/universes/${h.universeId}/episodes`,
      headers: h.authHeaders,
      body: {
        type: "arc_dependent",
        storyArcId: h.arc1Id,
        title: "Ep 2 Inherited",
      },
    });
    expect(ep2Res.status).toBe(201);
    expect(ep2Res.body.data?.format).toBe("screenplay");
    expect(ep2Res.body.data?.outputFormat).toBe("screenplay");
  });

  it("saves episodeFormat onto StoryArc.autoGenerationConfig.defaultFormat on arc_final approval without breaking optimistic lock", async () => {
    const h = createArcFormatRoutesHarness();

    const res = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/creation-sessions/${h.creationSessionId}/artifacts/${h.arcArtifactId}/approve`,
      headers: h.authHeaders,
      body: {
        expectedRevision: 1,
        decision: "approve",
        approvedProposalIds: [],
        rejectedProposalIds: [],
        intentionalWarningNotes: {},
        episodeFormat: "novel_prose",
      },
    });

    expect(res.status).toBe(202);
    expect(res.body.data?.approvalKind).toBe("arc_final");
    expect(res.body.data?.nextStage).toBe("arc_approval");

    const updatedArc = h.storyArcs.get(h.arc2Id);
    expect(updatedArc?.autoGenerationConfig.defaultFormat).toBe("novel_prose");
    expect(updatedArc?.currentVersion).toBe(1);

    expect(h.dispatched).toHaveLength(1);
    expect(h.dispatched[0]?.jobName).toBe("resume");
    expect(h.dispatched[0]?.resumeData?.["expectedVersion"]).toBe(1);
  });
});

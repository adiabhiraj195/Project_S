import { createHash, randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import type { Express } from "express";
import { describe, expect, it } from "vitest";
import type { GenerationJobPayload, OutputFormat, StructuredEpisode } from "@story-engine/contracts";
import {
  EpisodeService,
  StoryArcService,
  UniverseService,
  type AuditLogEntity,
  type AuditLogRepository,
  type EpisodeEntity,
  type EpisodeRepository,
  type EpisodeVersionEntity,
  type GenerationRunEntity,
  type GenerationRunRepository,
  type RepositoryRegistry,
  type SessionEntity,
  type SessionRepository,
  type UnitOfWork,
  type UniverseEntity,
  type UniverseRepository,
  type UserEntity,
  type UserRepository,
} from "@story-engine/domain";
import { createApp } from "../src/app.js";
import type { JobDispatcher } from "../src/modules/generation-runs/job-dispatcher.js";

interface ApiConversionEnvelope {
  data?: {
    run?: GenerationRunEntity;
    version?: EpisodeVersionEntity;
    episode?: EpisodeEntity;
    created?: boolean;
    publishedVersionId?: string | null;
    outputFormat?: OutputFormat;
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
): Promise<{ status: number; body: ApiConversionEnvelope; rawText: string }> {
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

  if (rawBody.length > 0) {
    req.push(rawBody);
  }
  req.push(null);

  const res = new ServerResponse(req);
  const chunks: Buffer[] = [];
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);

  res.write = ((chunk: unknown, ...rest: unknown[]) => {
    if (typeof chunk === "string") {
      chunks.push(Buffer.from(chunk));
    } else if (chunk instanceof Uint8Array) {
      chunks.push(Buffer.from(chunk));
    }
    return (origWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
  }) as ServerResponse["write"];

  return await new Promise((resolve, reject) => {
    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (typeof chunk === "string") {
        chunks.push(Buffer.from(chunk));
      } else if (chunk instanceof Uint8Array) {
        chunks.push(Buffer.from(chunk));
      }
      const result = (origEnd as (...args: unknown[]) => ServerResponse)(chunk, ...rest);
      const rawText = Buffer.concat(chunks).toString("utf8");
      try {
        resolve({
          status: res.statusCode,
          rawText,
          body: (rawText ? JSON.parse(rawText) : {}) as ApiConversionEnvelope,
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error("Failed to parse JSON response body"));
      }
      return result;
    }) as ServerResponse["end"];

    app(req, res);
  });
}

function makeStructured(format: OutputFormat): StructuredEpisode {
  return {
    schemaVersion: 1,
    episodeTitle: "Echoes Across the Narrows",
    synopsis: "Cora and Maren isolate the counterfeit harbor signal.",
    format,
    outputFormat: format,
    scenes: [
      {
        id: "sc_1",
        sequence: 1,
        heading: "North Spire Gallery",
        locationId: null,
        environment: "Storm-lit gallery",
        time: "Night",
        mood: "Suspenseful",
        visualDescription: "Lantern prisms spin.",
        continuityNotes: [],
        charactersPresent: ["char_cora", "char_maren"],
        beats: [
          { id: "b_1", type: "narration", text: "Rain hammered the brass glass." },
          {
            id: "b_2",
            type: "dialogue",
            speakerCharacterId: "char_cora",
            text: "The bearing locked on submerged Tower Four.",
          },
          {
            id: "b_3",
            type: "dialogue",
            speakerCharacterId: "char_maren",
            text: "Wax cylinder recording is sealed.",
          },
        ],
        soundDesign: [],
        transition: "cut",
      },
    ],
  };
}

function createApiConversionHarness() {
  const userId = randomUUID();
  const universeId = randomUUID();
  const episodeId = randomUUID();
  const v1Id = randomUUID();
  const rawToken = "test-session-token-conversion";
  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  const csrfToken = "test-csrf-token-conversion";
  const now = new Date("2026-12-01T08:00:00Z");

  const user: UserEntity = {
    id: userId,
    email: "writer@example.com",
    passwordHash: "hash",
    displayName: "Writer",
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
    name: "Tidewall Harbor",
    slug: "tidewall-harbor",
    description: "Lighthouse archipelago",
    premise: "Maritime acoustic mystery",
    genre: "Mystery",
    subgenres: [],
    tone: "Tense",
    targetAudience: "Adult",
    contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    worldOverview: "Lighthouse archipelago",
    geographySummary: "Stormy straits",
    historyAndTimeline: { summary: "Built after dead tide.", eras: [] },
    societyAndCulture: "Watch keepers",
    factions: [],
    powerOrTechSystems: { overview: "Optical acoustics", limitations: [], costs: [] },
    centralConflicts: [],
    centralMysteries: [],
    status: "approved",
    currentVersion: 1,
    isSample: false,
    createdAt: now,
    updatedAt: now,
  };

  const episodes = new Map<string, EpisodeEntity>();
  episodes.set(episodeId, {
    id: episodeId,
    universeId,
    storyArcId: null,
    roadmapItemId: null,
    type: "standalone",
    title: "Echoes Across the Narrows",
    synopsis: "Cora and Maren track the counterfeit chime.",
    durationMinutes: 5,
    narrationWordsPerMinute: 145,
    format: "novel_prose",
    outputFormat: "novel_prose",
    status: "published",
    currentDraftVersion: 1,
    publishedVersionId: v1Id,
    createdAt: now,
    updatedAt: now,
  });

  const v1Entity: EpisodeVersionEntity = {
    id: v1Id,
    episodeId,
    version: 1,
    outputFormat: "novel_prose",
    sourceVersionId: null,
    sourceFormat: null,
    structuredContent: makeStructured("novel_prose"),
    renderedContent: "Cora checked the bearing while Maren locked the cylinder.",
    wordCount: 55,
    narrationWordCount: 55,
    generationRunId: null,
    generationStatus: "completed",
    reviewStatus: "approved",
    qualityEvaluation: null,
    continuityReport: null,
    storyPreservationReport: null,
    isPublished: true,
    createdBy: userId,
    approvedBy: userId,
    approvedAt: now,
    reviewComment: null,
    changeSummary: "Approved canon novel prose",
    generationMetadata: {},
    createdAt: now,
  };

  const versions = new Map<string, EpisodeVersionEntity>();
  versions.set(v1Id, v1Entity);

  const runs = new Map<string, GenerationRunEntity>();
  const auditLogs: AuditLogEntity[] = [];
  const dispatched: Array<{
    payload: GenerationJobPayload;
    jobName?: "start" | "resume" | "convert";
    resumeData?: Record<string, unknown>;
  }> = [];

  const usersRepo: Partial<UserRepository> = {
    findById: (id) => Promise.resolve(id === user.id ? user : null),
  };
  const sessionsRepo: Partial<SessionRepository> = {
    findActiveByTokenHash: (hash) => Promise.resolve(hash === tokenHash ? session : null),
  };
  const universesRepo: Partial<UniverseRepository> = {
    findById: (id) => Promise.resolve(id === universe.id ? universe : null),
  };
  const episodesRepo: Partial<EpisodeRepository> = {
    findById: (id) => {
      const ep = episodes.get(id);
      return Promise.resolve(ep ? { ...ep } : null);
    },
    findVersionById: (id) => {
      const v = versions.get(id);
      return Promise.resolve(v ? { ...v } : null);
    },
    listVersions: (epId) =>
      Promise.resolve(
        Array.from(versions.values())
          .filter((v) => v.episodeId === epId)
          .sort((a, b) => b.version - a.version),
      ),
    allocateNextVersionNumber: (epId) => {
      const max = Array.from(versions.values())
        .filter((v) => v.episodeId === epId)
        .reduce((acc, v) => Math.max(acc, v.version), 0);
      return Promise.resolve(max + 1);
    },
    createVersion: (input) => {
      const id = input.id ?? randomUUID();
      const created: EpisodeVersionEntity = {
        id,
        episodeId: input.episodeId,
        version: input.version,
        outputFormat: input.outputFormat,
        sourceVersionId: input.sourceVersionId ?? null,
        sourceFormat: input.sourceFormat ?? null,
        structuredContent: input.structuredContent,
        renderedContent: input.renderedContent,
        wordCount: input.wordCount,
        narrationWordCount: input.narrationWordCount,
        generationRunId: input.generationRunId,
        generationStatus: input.generationStatus ?? "completed",
        reviewStatus: input.reviewStatus ?? "pending_review",
        qualityEvaluation: input.qualityEvaluation,
        continuityReport: input.continuityReport,
        storyPreservationReport: input.storyPreservationReport ?? null,
        isPublished: input.isPublished,
        createdBy: input.createdBy,
        approvedBy: input.approvedBy ?? null,
        approvedAt: input.approvedAt ?? null,
        reviewComment: input.reviewComment ?? null,
        changeSummary: input.changeSummary,
        generationMetadata: input.generationMetadata ?? {},
        createdAt: new Date(),
      };
      versions.set(id, created);
      return Promise.resolve({ ...created });
    },
    updateVersion: (id, data) => {
      const existing = versions.get(id);
      if (!existing) return Promise.reject(new Error(`Missing version ${id}`));
      const next: EpisodeVersionEntity = { ...existing, ...data };
      versions.set(id, next);
      return Promise.resolve({ ...next });
    },
  };
  const runsRepo: Partial<GenerationRunRepository> = {
    create: (input) => {
      const id = input.id ?? randomUUID();
      const created: GenerationRunEntity = {
        id,
        userId: input.userId,
        universeId: input.universeId,
        storyArcId: input.storyArcId,
        episodeId: input.episodeId,
        workflowType: input.workflowType,
        status: input.status,
        idempotencyKey: input.idempotencyKey,
        currentNode: input.currentNode,
        input: input.input,
        result: input.result,
        error: input.error,
        threadId: input.threadId,
        checkpointRef: input.checkpointRef,
        promptVersion: input.promptVersion,
        modelMetadata: input.modelMetadata,
        usage: input.usage,
        startedAt: input.startedAt,
        completedAt: input.completedAt,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      runs.set(id, created);
      return Promise.resolve({ ...created });
    },
    findById: (id) => {
      const r = runs.get(id);
      return Promise.resolve(r ? { ...r } : null);
    },
    findByIdempotencyKey: (key) => {
      const r = Array.from(runs.values()).find((item) => item.idempotencyKey === key);
      return Promise.resolve(r ? { ...r } : null);
    },
    findActiveConversionForEpisode: (epId, targetFormat) => {
      const r = Array.from(runs.values()).find(
        (item) =>
          item.episodeId === epId &&
          item.workflowType === "episode_format_conversion" &&
          item.input["targetFormat"] === targetFormat &&
          (item.status === "queued" || item.status === "running" || item.status === "revising"),
      );
      return Promise.resolve(r ? { ...r } : null);
    },
    update: (id, data) => {
      const existing = runs.get(id);
      if (!existing) return Promise.reject(new Error(`Missing run ${id}`));
      const next: GenerationRunEntity = { ...existing, ...data, updatedAt: new Date() };
      runs.set(id, next);
      return Promise.resolve({ ...next });
    },
  };
  const auditLogsRepo: Partial<AuditLogRepository> = {
    create: (input) => {
      const log: AuditLogEntity = {
        id: randomUUID(),
        userId: input.userId,
        universeId: input.universeId,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        before: input.before,
        after: input.after,
        metadata: input.metadata,
        createdAt: new Date(),
      };
      auditLogs.push(log);
      return Promise.resolve(log);
    },
  };

  const repos: RepositoryRegistry = {
    users: usersRepo as UserRepository,
    sessions: sessionsRepo as SessionRepository,
    universes: universesRepo as UniverseRepository,
    worldRules: {} as RepositoryRegistry["worldRules"],
    locations: {} as RepositoryRegistry["locations"],
    characters: {} as RepositoryRegistry["characters"],
    relationships: {} as RepositoryRegistry["relationships"],
    storyArcs: {} as RepositoryRegistry["storyArcs"],
    episodes: episodesRepo as EpisodeRepository,
    canonAndMemory: {} as RepositoryRegistry["canonAndMemory"],
    proposedChanges: {} as RepositoryRegistry["proposedChanges"],
    generationRuns: runsRepo as GenerationRunRepository,
    auditLogs: auditLogsRepo as AuditLogRepository,
    outbox: {} as RepositoryRegistry["outbox"],
    creationSessions: {} as RepositoryRegistry["creationSessions"],
    creationMessages: {} as RepositoryRegistry["creationMessages"],
    creationArtifacts: {} as RepositoryRegistry["creationArtifacts"],
    creationAnalytics: {} as RepositoryRegistry["creationAnalytics"],
  };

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
      return Promise.resolve({
        jobId: `run-${payload.runId}`,
        queue: "episode-generation",
      });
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
    userId,
    episodeId,
    v1Id,
    v1Entity,
    universeId,
    episodes,
    versions,
    runs,
    dispatched,
    authHeaders,
    cookieOnlyHeaders: { cookie: `se_session=${rawToken}; se_csrf=${csrfToken}` },
  };
}

describe("Episode alternate format conversion API routes", () => {
  it("enforces auth and CSRF on conversion endpoints", async () => {
    const h = createApiConversionHarness();

    const unauth = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/convert`,
      body: { sourceVersionId: h.v1Id, targetFormat: "screenplay" },
    });
    expect(unauth.status).toBe(401);

    const noCsrf = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/convert`,
      headers: h.cookieOnlyHeaders,
      body: { sourceVersionId: h.v1Id, targetFormat: "screenplay" },
    });
    expect(noCsrf.status).toBe(403);
  });

  it("validates approval status, format validity, same-format check, and prevents duplicate active conversions", async () => {
    const h = createApiConversionHarness();
    const ep = h.episodes.get(h.episodeId);
    if (!ep) throw new Error("Missing episode");

    ep.status = "review";
    const unapprovedRes = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/convert`,
      headers: h.authHeaders,
      body: { sourceVersionId: h.v1Id, targetFormat: "screenplay" },
    });
    expect(unapprovedRes.status).toBe(409);

    ep.status = "published";

    const invalidFormat = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/convert`,
      headers: h.authHeaders,
      body: { sourceVersionId: h.v1Id, targetFormat: "podcast_script" },
    });
    expect(invalidFormat.status).toBe(400);

    const sameFormat = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/convert`,
      headers: h.authHeaders,
      body: { sourceVersionId: h.v1Id, targetFormat: "novel_prose" },
    });
    expect(sameFormat.status).toBe(400);

    const first = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/convert`,
      headers: h.authHeaders,
      body: { sourceVersionId: h.v1Id, targetFormat: "screenplay" },
    });
    expect(first.status).toBe(202);
    expect(first.body.data?.created).toBe(true);
    expect(first.body.data?.run?.workflowType).toBe("episode_format_conversion");
    expect(first.body.data?.version?.sourceVersionId).toBe(h.v1Id);
    expect(first.body.data?.version?.outputFormat).toBe("screenplay");
    expect(h.dispatched).toHaveLength(1);
    expect(h.dispatched[0]?.jobName).toBe("convert");
    expect(h.dispatched[0]?.payload.jobType).toBe("episode_format_conversion");
    expect(h.dispatched[0]?.payload.sourceVersionId).toBe(h.v1Id);
    expect(h.dispatched[0]?.payload.targetVersionId).toBe(first.body.data?.version?.id);
    expect(h.dispatched[0]?.payload.targetFormat).toBe("screenplay");

    const dup = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/convert`,
      headers: h.authHeaders,
      body: { sourceVersionId: h.v1Id, targetFormat: "screenplay" },
    });
    expect(dup.status).toBe(409);

    const audioRes = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/convert`,
      headers: h.authHeaders,
      body: { sourceVersionId: h.v1Id, targetFormat: "audio_drama" },
    });
    expect(audioRes.status).toBe(202);
    expect(audioRes.body.data?.version?.outputFormat).toBe("audio_drama");
  });

  it("supports independent approve, reject, regenerate, chaining, and retrieves all versions while preserving canon", async () => {
    const h = createApiConversionHarness();

    const conv = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/convert`,
      headers: h.authHeaders,
      body: { sourceVersionId: h.v1Id, targetFormat: "screenplay" },
    });
    expect(conv.status).toBe(202);
    const v2Id = conv.body.data?.version?.id ?? "";
    const run2Id = conv.body.data?.run?.id ?? "";
    const v2Existing = h.versions.get(v2Id);
    const run2Existing = h.runs.get(run2Id);
    if (!v2Existing || !run2Existing) throw new Error("Missing v2 or run2");

    h.versions.set(v2Id, {
      ...v2Existing,
      generationStatus: "completed",
      reviewStatus: "pending_review",
      structuredContent: makeStructured("screenplay"),
      renderedContent: "INT. NORTH SPIRE - NIGHT\nCORA checks Tower Four.",
      storyPreservationReport: {
        schemaVersion: 1,
        sourceVersionId: h.v1Id,
        sourceFormat: "novel_prose",
        targetFormat: "screenplay",
        preservationScore: 4,
        passed: false,
        blockerCount: 1,
        warningCount: 0,
        suggestionCount: 0,
        summary: "Missing Maren action",
        findings: [
          {
            id: "sp_block",
            checkType: "deterministic",
            category: "missing_event",
            severity: "blocker",
            message: "Missing recording beat",
            acknowledgedAsIntentional: false,
          },
        ],
      },
    });
    run2Existing.status = "awaiting_review";

    const blockedApprove = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/${v2Id}/approve`,
      headers: h.authHeaders,
      body: {},
    });
    expect(blockedApprove.status).toBe(409);

    const v2Updated = h.versions.get(v2Id);
    if (!v2Updated) throw new Error("Missing v2Updated");
    v2Updated.storyPreservationReport = {
      schemaVersion: 1,
      sourceVersionId: h.v1Id,
      sourceFormat: "novel_prose",
      targetFormat: "screenplay",
      preservationScore: 9.4,
      passed: true,
      blockerCount: 0,
      warningCount: 0,
      suggestionCount: 0,
      summary: "All beats preserved",
      findings: [],
    };

    const approveV2 = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/${v2Id}/approve`,
      headers: h.authHeaders,
      body: { comment: "Screenplay ready" },
    });
    expect(approveV2.status).toBe(200);
    expect(approveV2.body.data?.version?.reviewStatus).toBe("approved");
    expect(approveV2.body.data?.version?.isPublished).toBe(false);
    expect(h.episodes.get(h.episodeId)?.publishedVersionId).toBe(h.v1Id);
    expect(h.episodes.get(h.episodeId)?.outputFormat).toBe("novel_prose");

    const chain = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/convert`,
      headers: h.authHeaders,
      body: { sourceVersionId: v2Id, targetFormat: "audiobook_narration" },
    });
    expect(chain.status).toBe(202);
    const v3Id = chain.body.data?.version?.id ?? "";
    const run3Id = chain.body.data?.run?.id ?? "";
    expect(chain.body.data?.version?.sourceVersionId).toBe(v2Id);

    const v3Existing = h.versions.get(v3Id);
    const run3Existing = h.runs.get(run3Id);
    if (!v3Existing || !run3Existing) throw new Error("Missing v3 or run3");
    h.versions.set(v3Id, {
      ...v3Existing,
      generationStatus: "completed",
      reviewStatus: "pending_review",
    });
    run3Existing.status = "awaiting_review";

    const badRunRegen = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/generation-runs/${run3Id}/review`,
      headers: h.authHeaders,
      body: {
        draftVersion: 3,
        decision: "regenerate",
        approvedProposalIds: [],
        rejectedProposalIds: [],
      },
    });
    expect(badRunRegen.status).toBe(400);

    const rejectV3 = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/${v3Id}/reject`,
      headers: h.authHeaders,
      body: { comment: "Needs warmer cadence" },
    });
    expect(rejectV3.status).toBe(200);
    expect(rejectV3.body.data?.version?.reviewStatus).toBe("rejected");
    expect(h.versions.get(v2Id)?.reviewStatus).toBe("approved");

    const regenV3 = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/${v3Id}/regenerate`,
      headers: h.authHeaders,
      body: { instructions: "Keep dialogue crisp" },
    });
    expect(regenV3.status).toBe(202);
    expect(regenV3.body.data?.version?.sourceVersionId).toBe(v2Id);
    expect(regenV3.body.data?.version?.outputFormat).toBe("audiobook_narration");

    const [epRes, versRes] = await Promise.all([
      invokeApp(h.app, {
        method: "GET",
        path: `/api/v1/episodes/${h.episodeId}`,
        headers: h.cookieOnlyHeaders,
      }),
      invokeApp(h.app, {
        method: "GET",
        path: `/api/v1/episodes/${h.episodeId}/versions`,
        headers: h.cookieOnlyHeaders,
      }),
    ]);
    expect(epRes.status).toBe(200);
    expect(epRes.body.data?.publishedVersionId).toBe(h.v1Id);
    expect(versRes.status).toBe(200);
    const parsedVersions = JSON.parse(versRes.rawText) as { data?: EpisodeVersionEntity[] };
    expect((parsedVersions.data ?? []).length).toBeGreaterThanOrEqual(4);
  });

  it("maintains backward compatibility for legacy published episodes missing outputFormat/reviewStatus columns", async () => {
    const h = createApiConversionHarness();
    const legacyStructured = makeStructured("prose");
    delete legacyStructured.outputFormat;
    h.versions.set(h.v1Id, {
      ...h.v1Entity,
      outputFormat: undefined,
      generationStatus: undefined,
      reviewStatus: undefined,
      structuredContent: legacyStructured,
      isPublished: true,
    });
    const ep = h.episodes.get(h.episodeId);
    if (!ep) throw new Error("Missing episode");
    ep.outputFormat = undefined;
    ep.format = "prose";

    const conv = await invokeApp(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${h.episodeId}/versions/convert`,
      headers: h.authHeaders,
      body: { targetFormat: "screenplay" },
    });
    expect(conv.status).toBe(202);
    expect(conv.body.data?.version?.sourceFormat).toBe("prose");
    expect(conv.body.data?.version?.outputFormat).toBe("screenplay");
  });
});

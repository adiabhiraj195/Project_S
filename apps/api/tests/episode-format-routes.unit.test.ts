import { randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import type { Express } from "express";
import { describe, expect, it } from "vitest";
import {
  CANONICAL_EPISODE_FORMAT_IDS,
  type GenerationJobPayload,
  type QueueName,
} from "@story-engine/contracts";
import {
  EpisodeService,
  GenerationRunService,
  ReviewApprovalService,
  StoryArcService,
  UniverseService,
  type EpisodeEntity,
  type GenerationRunEntity,
  type RepositoryRegistry,
  type SessionEntity,
  type UnitOfWork,
  type UniverseEntity,
  type UserEntity,
} from "@story-engine/domain";
import { createApp } from "../src/app.js";
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from "../src/middleware/auth.js";
import { hashSessionToken } from "../src/modules/auth/auth-service.js";
import type { JobDispatcher } from "../src/modules/generation-runs/job-dispatcher.js";
import { queueNameForWorkflow } from "@story-engine/shared";

interface ApiJsonEnvelope {
  data?: {
    id?: string;
    format?: string;
    outputFormat?: string;
    run?: {
      id: string;
      input: Record<string, unknown>;
    };
  };
  error?: {
    code?: string;
    message?: string;
  };
}

async function invokeExpressJson(
  app: Express,
  opts: {
    method: string;
    path: string;
    cookies: string[];
    csrfToken: string;
    body?: Record<string, unknown>;
  },
): Promise<{ status: number; body: ApiJsonEnvelope }> {
  const payload = opts.body ? Buffer.from(JSON.stringify(opts.body), "utf8") : Buffer.alloc(0);
  const socket = new Socket();
  Object.defineProperty(socket, "remoteAddress", { value: "127.0.0.1", configurable: true });
  Object.defineProperty(socket, "writable", { value: true, configurable: true });

  const req = new IncomingMessage(socket);
  req.method = opts.method;
  req.url = opts.path;
  req.headers = {
    host: "localhost",
    cookie: opts.cookies.join("; "),
    "x-csrf-token": opts.csrfToken,
    ...(opts.body
      ? {
          "content-type": "application/json",
          "content-length": String(payload.length),
        }
      : {}),
  };

  const res = new ServerResponse(req);
  const chunks: Buffer[] = [];
  res.write = ((chunk: string | Uint8Array) => {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk));
    return true;
  }) as ServerResponse["write"];

  const done = new Promise<{ status: number; body: ApiJsonEnvelope }>((resolve, reject) => {
    const originalEnd = res.end.bind(res);
    res.end = ((chunk?: string | Uint8Array | (() => void), ...rest: unknown[]) => {
      if (typeof chunk === "string" || chunk instanceof Uint8Array) {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk));
      }
      (originalEnd as (...args: unknown[]) => ServerResponse)(undefined, ...rest);
      const raw = Buffer.concat(chunks).toString("utf8");
      try {
        resolve({
          status: res.statusCode,
          body: raw.trim().length > 0 ? (JSON.parse(raw) as ApiJsonEnvelope) : {},
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
      return res;
    }) as ServerResponse["end"];
  });

  app(req, res);
  if (payload.length > 0) {
    req.push(payload);
  }
  req.push(null);

  return done;
}

function createApiFormatHarness() {
  const userId = randomUUID();
  const universeId = randomUUID();
  const rawToken = "test-session-token";
  const csrfToken = "test-csrf-token";
  const now = new Date();

  const users = new Map<string, UserEntity>([
    [
      userId,
      {
        id: userId,
        email: "creator@example.com",
        passwordHash: "hash",
        displayName: "Creator",
        createdAt: now,
        updatedAt: now,
      },
    ],
  ]);

  const sessions = new Map<string, SessionEntity>([
    [
      hashSessionToken(rawToken),
      {
        id: randomUUID(),
        userId,
        tokenHash: hashSessionToken(rawToken),
        csrfToken,
        userAgent: "vitest",
        ipAddress: "127.0.0.1",
        expiresAt: new Date(Date.now() + 3600_000),
        revokedAt: null,
        createdAt: now,
      },
    ],
  ]);

  const universes = new Map<string, UniverseEntity>([
    [
      universeId,
      {
        id: universeId,
        ownerId: userId,
        name: "Tideglass",
        slug: "tideglass",
        description: "Test universe",
        premise: "Lighthouse premise",
        genre: "Mystery",
        subgenres: [],
        tone: "Suspenseful",
        targetAudience: "Adult",
        contentBoundaries: { ageRating: "TV-14", exclusions: [] },
        worldOverview: "",
        geographySummary: "",
        historyAndTimeline: { summary: "", eras: [] },
        societyAndCulture: "",
        factions: [],
        powerOrTechSystems: { overview: "", limitations: [], costs: [] },
        centralConflicts: [],
        centralMysteries: [],
        status: "approved",
        currentVersion: 1,
        isSample: false,
        createdAt: now,
        updatedAt: now,
      },
    ],
  ]);

  const episodes = new Map<string, EpisodeEntity>();
  const runs = new Map<string, GenerationRunEntity>();
  const dispatchedPayloads: Array<{
    payload: GenerationJobPayload;
    jobName: "start" | "resume" | "convert";
    resumeData?: Record<string, unknown>;
  }> = [];

  const repos = {
    users: {
      findById: (id: string) => Promise.resolve(users.get(id) ?? null),
    },
    sessions: {
      findActiveByTokenHash: (tokenHash: string) =>
        Promise.resolve(sessions.get(tokenHash) ?? null),
    },
    universes: {
      findById: (id: string) => Promise.resolve(universes.get(id) ?? null),
    },
    storyArcs: {
      findById: () => Promise.resolve(null),
      findRoadmapItemById: () => Promise.resolve(null),
    },
    episodes: {
      create: (input: Omit<EpisodeEntity, "id" | "createdAt" | "updatedAt">) => {
        const ep: EpisodeEntity = {
          id: randomUUID(),
          createdAt: new Date(),
          updatedAt: new Date(),
          ...input,
        };
        episodes.set(ep.id, ep);
        return Promise.resolve(ep);
      },
      findById: (id: string) => Promise.resolve(episodes.get(id) ?? null),
      listByUniverse: () =>
        Promise.resolve({ items: [...episodes.values()], nextCursor: null, hasMore: false }),
      update: (id: string, data: Partial<EpisodeEntity>) => {
        const cur = episodes.get(id);
        if (!cur) throw new Error("Missing episode");
        const updated = { ...cur, ...data, updatedAt: new Date() };
        episodes.set(id, updated);
        return Promise.resolve(updated);
      },
      findVersionByNumber: () => Promise.resolve(null),
      listVersions: () => Promise.resolve([]),
      getPlaybackProgress: () => Promise.resolve(null),
    },
    generationRuns: {
      create: (input: Omit<GenerationRunEntity, "id" | "createdAt" | "updatedAt">) => {
        const run: GenerationRunEntity = {
          id: randomUUID(),
          createdAt: new Date(),
          updatedAt: new Date(),
          ...input,
        };
        runs.set(run.id, run);
        return Promise.resolve(run);
      },
      findById: (id: string) => Promise.resolve(runs.get(id) ?? null),
      findByIdempotencyKey: (key: string) =>
        Promise.resolve([...runs.values()].find((r) => r.idempotencyKey === key) ?? null),
      listByUser: () =>
        Promise.resolve({ items: [...runs.values()], nextCursor: null, hasMore: false }),
      update: (id: string, data: Partial<GenerationRunEntity>) => {
        const cur = runs.get(id);
        if (!cur) throw new Error("Missing run");
        const updated = { ...cur, ...data, updatedAt: new Date() };
        runs.set(id, updated);
        return Promise.resolve(updated);
      },
    },
    auditLogs: {
      create: () =>
        Promise.resolve({
          id: randomUUID(),
          userId,
          universeId,
          action: "TEST",
          entityType: "episode",
          entityId: universeId,
          before: null,
          after: null,
          metadata: {},
          createdAt: new Date(),
        }),
    },
  } as unknown as RepositoryRegistry;

  const uow: UnitOfWork = {
    runInTransaction: (fn) => fn(repos),
  };

  const jobDispatcher: JobDispatcher = {
    enqueueGenerationJob(payload, opts) {
      const jobName = opts?.jobName ?? "start";
      dispatchedPayloads.push({
        payload,
        jobName,
        ...(opts?.resumeData ? { resumeData: opts.resumeData } : {}),
      });
      const queue: QueueName = queueNameForWorkflow(payload.workflowType);
      return Promise.resolve({
        queue,
        jobId: `${payload.runId}:${jobName}`,
      });
    },
    enqueueOutboxTrigger: () => Promise.resolve(),
    getSafeJobStatus: () => Promise.resolve(null),
    close: () => Promise.resolve(),
  };

  const generationRunService = new GenerationRunService(repos, uow);
  const reviewApprovalService = new ReviewApprovalService(repos, uow);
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
      generationRunService,
      reviewApprovalService,
      jobDispatcher,
      cookieSecure: false,
      sessionTtlHours: 24,
    },
  });

  const cookies = [`${SESSION_COOKIE_NAME}=${rawToken}`, `${CSRF_COOKIE_NAME}=${csrfToken}`];

  return { app, universeId, repos, dispatchedPayloads, cookies, csrfToken };
}

describe("Episode API multi-format validation and dispatch routes", () => {
  it("accepts all 7 canonical formats via outputFormat and defaults omitted format to audio_drama", async () => {
    const h = createApiFormatHarness();

    for (const fmt of CANONICAL_EPISODE_FORMAT_IDS) {
      const createRes = await invokeExpressJson(h.app, {
        method: "POST",
        path: `/api/v1/universes/${h.universeId}/episodes`,
        cookies: h.cookies,
        csrfToken: h.csrfToken,
        body: {
          type: "standalone",
          title: `Format ${fmt}`,
          synopsis: "Testing format creation.",
          durationMinutes: 5,
          outputFormat: fmt,
        },
      });

      expect(createRes.status).toBe(201);
      expect(createRes.body.data?.format).toBe(fmt);
      expect(createRes.body.data?.outputFormat).toBe(fmt);

      const episodeId = createRes.body.data?.id;
      if (!episodeId) throw new Error("Expected episode id");
      const genRes = await invokeExpressJson(h.app, {
        method: "POST",
        path: `/api/v1/episodes/${episodeId}/generate`,
        cookies: h.cookies,
        csrfToken: h.csrfToken,
        body: {
          outputFormat: fmt,
          narrativeConfig: { narrativePerspective: "third_person_limited", tense: "past" },
          prompt: `Generate a ${fmt} episode.`,
        },
      });

      expect(genRes.status).toBe(202);
      const lastDispatch = h.dispatchedPayloads[h.dispatchedPayloads.length - 1];
      expect(lastDispatch?.payload.outputFormat).toBe(fmt);
      expect(lastDispatch?.payload.narrativeConfig?.tense).toBe("past");
      expect(genRes.body.data?.run?.input.outputFormat).toBe(fmt);
      expect(genRes.body.data?.run?.input.format).toBe(fmt);
    }

    // Default behavior when format and outputFormat are omitted
    const defaultCreate = await invokeExpressJson(h.app, {
      method: "POST",
      path: `/api/v1/universes/${h.universeId}/episodes`,
      cookies: h.cookies,
      csrfToken: h.csrfToken,
      body: {
        type: "standalone",
        title: "Default Format Ep",
      },
    });
    expect(defaultCreate.status).toBe(201);
    expect(defaultCreate.body.data?.format).toBe("audio_drama");
    expect(defaultCreate.body.data?.outputFormat).toBe("audio_drama");
  });

  it("rejects invalid and conflicting format inputs without silent fallback", async () => {
    const h = createApiFormatHarness();

    const invalidCreate = await invokeExpressJson(h.app, {
      method: "POST",
      path: `/api/v1/universes/${h.universeId}/episodes`,
      cookies: h.cookies,
      csrfToken: h.csrfToken,
      body: {
        type: "standalone",
        title: "Bad Format Ep",
        outputFormat: "comic_book",
      },
    });
    expect(invalidCreate.status).toBe(400);

    const conflictCreate = await invokeExpressJson(h.app, {
      method: "POST",
      path: `/api/v1/universes/${h.universeId}/episodes`,
      cookies: h.cookies,
      csrfToken: h.csrfToken,
      body: {
        type: "standalone",
        title: "Conflict Format Ep",
        format: "screenplay",
        outputFormat: "stage_play",
      },
    });
    expect(conflictCreate.status).toBe(400);

    const validEp = await invokeExpressJson(h.app, {
      method: "POST",
      path: `/api/v1/universes/${h.universeId}/episodes`,
      cookies: h.cookies,
      csrfToken: h.csrfToken,
      body: {
        type: "standalone",
        title: "Valid Base Ep",
        outputFormat: "novel_prose",
      },
    });
    const epId = validEp.body.data?.id;
    if (!epId) throw new Error("Expected episode id");

    const invalidGen = await invokeExpressJson(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${epId}/generate`,
      cookies: h.cookies,
      csrfToken: h.csrfToken,
      body: {
        outputFormat: "unsupported_xyz",
      },
    });
    expect(invalidGen.status).toBe(400);
  });

  it("propagates regenerateOutputFormat across /regenerate and /generation-runs/:runId/review", async () => {
    const h = createApiFormatHarness();

    const createRes = await invokeExpressJson(h.app, {
      method: "POST",
      path: `/api/v1/universes/${h.universeId}/episodes`,
      cookies: h.cookies,
      csrfToken: h.csrfToken,
      body: {
        type: "standalone",
        title: "Regen Format Ep",
        outputFormat: "novel_prose",
      },
    });
    const epId = createRes.body.data?.id;
    if (!epId) throw new Error("Expected episode id");

    const genRes = await invokeExpressJson(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${epId}/generate`,
      cookies: h.cookies,
      csrfToken: h.csrfToken,
      body: { outputFormat: "novel_prose", prompt: "Initial novel prose draft." },
    });
    expect(genRes.status).toBe(202);
    const runId = genRes.body.data?.run?.id;
    if (!runId) throw new Error("Expected run id");

    await h.repos.generationRuns.update(runId, { status: "awaiting_review" });

    const reviewInvalid = await invokeExpressJson(h.app, {
      method: "POST",
      path: `/api/v1/generation-runs/${runId}/review`,
      cookies: h.cookies,
      csrfToken: h.csrfToken,
      body: {
        draftVersion: 1,
        decision: "regenerate",
        regenerateOutputFormat: "invalid_fmt",
      },
    });
    expect(reviewInvalid.status).toBe(400);

    const reviewRes = await invokeExpressJson(h.app, {
      method: "POST",
      path: `/api/v1/generation-runs/${runId}/review`,
      cookies: h.cookies,
      csrfToken: h.csrfToken,
      body: {
        draftVersion: 1,
        decision: "regenerate",
        regenerateOutputFormat: "interactive_fiction",
        regeneratePrompt: "Convert into a branching interactive fiction episode.",
      },
    });
    expect(reviewRes.status).toBe(202);

    const lastDispatch = h.dispatchedPayloads[h.dispatchedPayloads.length - 1];
    expect(lastDispatch?.jobName).toBe("resume");
    expect(lastDispatch?.payload.outputFormat).toBe("interactive_fiction");
    expect(lastDispatch?.resumeData?.regenerateOutputFormat).toBe("interactive_fiction");

    const regenRes = await invokeExpressJson(h.app, {
      method: "POST",
      path: `/api/v1/episodes/${epId}/regenerate`,
      cookies: h.cookies,
      csrfToken: h.csrfToken,
      body: {
        outputFormat: "stage_play",
        prompt: "Adapt cleanly for stage performance.",
      },
    });
    expect(regenRes.status).toBe(202);
    const regenDispatch = h.dispatchedPayloads[h.dispatchedPayloads.length - 1];
    expect(regenDispatch?.payload.outputFormat).toBe("stage_play");
  });
});

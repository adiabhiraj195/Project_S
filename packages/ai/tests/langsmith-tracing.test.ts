import type { ConverseCommand, ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import type { Client } from "langsmith";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { loadAiEnv } from "@story-engine/shared";
import {
  BedrockChatModelProvider,
  DeterministicTestChatProvider,
  buildWorkflowTraceConfig,
  configureLangSmithFromEnv,
  flushLangSmithTraces,
  isLangSmithTracingEnabled,
  traceWorkflowExecution,
  type BedrockConverseClient,
} from "../src/index.js";

interface RecordedRunEvent {
  op: "create" | "update";
  id: string;
  name?: string;
  runType?: string;
  parentRunId?: string;
  traceId?: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
  extra?: Record<string, unknown>;
  inputs?: Record<string, unknown>;
  outputs?: Record<string, unknown>;
}

function createMockLangSmithClient() {
  const events: RecordedRunEvent[] = [];
  let flushed = false;

  const client = {
    tracingMode: "langsmith",
    createRun: (run: {
      id: string;
      name: string;
      run_type: string;
      parent_run_id?: string;
      trace_id?: string;
      tags?: string[];
      extra?: Record<string, unknown>;
      inputs?: Record<string, unknown>;
    }) => {
      events.push({
        op: "create",
        id: run.id,
        name: run.name,
        runType: run.run_type,
        ...(run.parent_run_id ? { parentRunId: run.parent_run_id } : {}),
        ...(run.trace_id ? { traceId: run.trace_id } : {}),
        ...(run.tags ? { tags: run.tags } : {}),
        ...(run.extra?.["metadata"]
          ? { metadata: run.extra["metadata"] as Record<string, unknown> }
          : {}),
        ...(run.extra ? { extra: run.extra } : {}),
        ...(run.inputs ? { inputs: run.inputs } : {}),
      });
      return Promise.resolve();
    },
    updateRun: (
      id: string,
      run: {
        outputs?: Record<string, unknown>;
        extra?: Record<string, unknown>;
      },
    ) => {
      events.push({
        op: "update",
        id,
        ...(run.outputs ? { outputs: run.outputs } : {}),
        ...(run.extra ? { extra: run.extra } : {}),
      });
      return Promise.resolve();
    },
    awaitPendingTraceBatches: () => {
      flushed = true;
      return Promise.resolve();
    },
  };

  return {
    client: client as unknown as Client,
    events,
    wasFlushed: () => flushed,
  };
}

describe("LangSmith tracing utilities and provider instrumentation", () => {
  it("normalizes LangSmith env configuration and detects tracing flags", () => {
    const targetEnv: NodeJS.ProcessEnv = {};
    const disabledEnv = loadAiEnv({ NODE_ENV: "test" });
    const disabledStatus = configureLangSmithFromEnv(disabledEnv, targetEnv);
    expect(disabledStatus).toEqual({
      enabled: false,
      projectName: "story-engine",
      hasApiKey: false,
    });
    expect(isLangSmithTracingEnabled(targetEnv)).toBe(false);

    const enabledEnv = loadAiEnv({
      NODE_ENV: "test",
      LANGSMITH_TRACING: "true",
      LANGSMITH_API_KEY: "lsv2_pt_example",
      LANGSMITH_PROJECT: "story-engine-dev",
      LANGSMITH_ENDPOINT: "https://api.smith.langchain.com",
    });
    const enabledStatus = configureLangSmithFromEnv(enabledEnv, targetEnv);
    expect(enabledStatus).toEqual({
      enabled: true,
      projectName: "story-engine-dev",
      hasApiKey: true,
    });
    expect(isLangSmithTracingEnabled(targetEnv)).toBe(true);
    expect(targetEnv["LANGSMITH_PROJECT"]).toBe("story-engine-dev");
    expect(targetEnv["LANGSMITH_API_KEY"]).toBe("lsv2_pt_example");
    expect(isLangSmithTracingEnabled({ LANGCHAIN_TRACING_V2: "true" })).toBe(true);
  });

  it("builds workflow graph trace config with tags and metadata", () => {
    const config = buildWorkflowTraceConfig({
      threadId: "thread-1",
      runName: "EpisodeGenerationGraph.start",
      workflowType: "episode",
      action: "start",
      runId: "run-1",
      userId: "user-1",
      universeId: "uni-1",
      storyArcId: "arc-1",
      episodeId: "ep-1",
      provider: "bedrock",
      model: "openai.gpt-oss-120b-1:0",
    });

    expect(config.configurable).toEqual({ thread_id: "thread-1" });
    expect(config.runName).toBe("EpisodeGenerationGraph.start");
    expect(config.tags).toEqual([
      "workflow:episode",
      "action:start",
      "provider:bedrock",
      "model:openai.gpt-oss-120b-1:0",
    ]);
    expect(config.metadata).toMatchObject({
      generationRunId: "run-1",
      userId: "user-1",
      universeId: "uni-1",
      storyArcId: "arc-1",
      episodeId: "ep-1",
      workflowType: "episode",
      action: "start",
      provider: "bedrock",
      model: "openai.gpt-oss-120b-1:0",
    });
  });

  it("traces workflow execution and nested Bedrock LLM calls with token usage", async () => {
    const mock = createMockLangSmithClient();
    const fakeBedrockClient: BedrockConverseClient = {
      send: (_cmd: ConverseCommand) =>
        Promise.resolve({
          $metadata: { httpStatusCode: 200 },
          output: {
            message: {
              role: "assistant",
              content: [{ text: JSON.stringify({ title: "Tideglass" }) }],
            },
          },
          stopReason: "end_turn",
          usage: { inputTokens: 120, outputTokens: 45, totalTokens: 165 },
          metrics: { latencyMs: 12 },
        } satisfies ConverseCommandOutput),
    };
    const bedrock = new BedrockChatModelProvider(fakeBedrockClient, "openai.gpt-oss-120b-1:0", {
      maxTokens: 512,
    });

    const outcome = await traceWorkflowExecution(
      {
        workflowType: "universe",
        graphName: "UniverseCreationGraph",
        run: {
          id: "run-123",
          userId: "user-123",
          universeId: "uni-123",
          threadId: "thread-123",
          input: { concept: "Lighthouse archipelago" },
        },
        action: "start",
        provider: bedrock.providerName,
        model: bedrock.modelName,
        langsmith: {
          client: mock.client,
          tracingEnabled: true,
        },
      },
      async () => {
        const res = await bedrock.generateStructured({
          promptId: "universe.world-concept.v1",
          promptVersion: "universe.world-concept.v1",
          systemPrompt: "Generate world concept JSON.",
          userPrompt: "Lighthouse archipelago",
          schema: z.object({ title: z.string() }),
          schemaName: "WorldConcept",
        });
        expect(res.data.title).toBe("Tideglass");
        return {
          status: "awaiting_review",
          checkpointRef: "thread-123",
          promptVersion: "universe.workflow.v1",
          usage: res.metadata.usage as unknown as Record<string, unknown>,
        };
      },
    );

    expect(outcome.status).toBe("awaiting_review");
    await flushLangSmithTraces(mock.client);
    expect(mock.wasFlushed()).toBe(true);

    const createdRuns = mock.events.filter((e) => e.op === "create");
    const rootRun = createdRuns.find((e) => e.name === "workflow.universe");
    const structuredRun = createdRuns.find((e) => e.name === "ChatModel.generateStructured");
    const converseRun = createdRuns.find((e) => e.name === "BedrockConverse");

    expect(rootRun).toBeDefined();
    expect(rootRun?.runType).toBe("chain");
    expect(rootRun?.metadata?.["generationRunId"]).toBe("run-123");

    expect(structuredRun).toBeDefined();
    expect(structuredRun?.parentRunId).toBe(rootRun?.id);
    expect(structuredRun?.traceId).toBe(rootRun?.traceId);
    // Ensure Zod schema object is omitted from serialized inputs
    expect(structuredRun?.inputs).not.toHaveProperty("schema");

    expect(converseRun).toBeDefined();
    expect(converseRun?.runType).toBe("llm");
    expect(converseRun?.parentRunId).toBe(structuredRun?.id);
    expect(converseRun?.traceId).toBe(rootRun?.traceId);
    expect(converseRun?.metadata).toMatchObject({
      ls_provider: "bedrock",
      ls_model_name: "openai.gpt-oss-120b-1:0",
      ls_model_type: "chat",
    });

    const converseUpdate = mock.events.find((e) => e.op === "update" && e.id === converseRun?.id);
    expect(converseUpdate?.extra?.["metadata"]).toMatchObject({
      usage_metadata: {
        input_tokens: 120,
        output_tokens: 45,
        total_tokens: 165,
      },
    });
  });

  it("emits zero trace events when tracing is disabled", async () => {
    const mock = createMockLangSmithClient();
    const chat = new DeterministicTestChatProvider();
    chat.queueStructuredResponse("test.prompt", { ok: true });

    const result = await traceWorkflowExecution(
      {
        workflowType: "arc",
        graphName: "StoryArcGraph",
        run: {
          id: "run-off",
          userId: "user-off",
          universeId: "uni-off",
          storyArcId: "arc-off",
          threadId: "thread-off",
          input: {},
        },
        action: "start",
        provider: chat.providerName,
        model: chat.modelName,
        langsmith: {
          client: mock.client,
          tracingEnabled: false,
        },
      },
      async () => {
        const res = await chat.generateStructured({
          promptId: "test.prompt",
          promptVersion: "v1",
          systemPrompt: "sys",
          userPrompt: "usr",
          schema: z.object({ ok: z.boolean() }),
          schemaName: "TestOk",
        });
        return {
          status: res.data.ok ? "approved" : "rejected",
          checkpointRef: "thread-off",
        };
      },
    );

    expect(result.status).toBe("approved");
    expect(mock.events).toHaveLength(0);
  });
});

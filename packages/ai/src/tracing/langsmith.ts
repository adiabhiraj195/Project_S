import type { Callbacks } from "@langchain/core/callbacks/manager";
import { awaitAllCallbacks } from "@langchain/core/callbacks/promises";
import type { AiEnv } from "@story-engine/shared";
import { RunTree, type Client } from "langsmith";
import { traceable, type TraceableConfig } from "langsmith/traceable";
import type { TokenUsage } from "../providers/interfaces.js";

export type LangSmithRunType = "chain" | "llm" | "retriever" | "tool" | "embedding";

export interface LangSmithRuntimeStatus {
  enabled: boolean;
  projectName: string;
  hasApiKey: boolean;
}

export interface LangSmithTraceContext {
  client?: Client;
  projectName?: string;
  tracingEnabled?: boolean;
  callbacks?: Callbacks;
}

export interface LangSmithTraceOptions<TResult = unknown> {
  name: string;
  runType?: LangSmithRunType;
  tags?: string[];
  metadata?: Record<string, unknown>;
  inputs?: Record<string, unknown>;
  projectName?: string;
  client?: Client;
  tracingEnabled?: boolean;
  getInvocationParams?: () =>
    | {
        ls_provider?: string;
        ls_model_name?: string;
        ls_model_type: "chat" | "llm";
        ls_temperature?: number;
        ls_max_tokens?: number;
      }
    | undefined;
  processOutputs?: (output: TResult) => Record<string, unknown>;
}

export interface WorkflowGraphTraceConfigParams {
  threadId: string;
  runName: string;
  workflowType: "universe" | "arc" | "episode" | "episode_format_conversion";
  action: "start" | "resume";
  runId: string;
  userId: string;
  universeId: string;
  storyArcId?: string | null;
  episodeId?: string | null;
  provider?: string;
  model?: string;
  extraTags?: string[];
  extraMetadata?: Record<string, unknown>;
  callbacks?: Callbacks;
}

const TRACING_FLAG_ENV_KEYS = [
  "LANGSMITH_TRACING",
  "LANGSMITH_TRACING_V2",
  "LANGCHAIN_TRACING_V2",
  "LANGCHAIN_TRACING",
] as const;

/**
 * Checks whether LangSmith tracing is enabled in the given environment map.
 */
export function isLangSmithTracingEnabled(sourceEnv: NodeJS.ProcessEnv = process.env): boolean {
  return TRACING_FLAG_ENV_KEYS.some((key) => {
    const val = sourceEnv[key]?.trim().toLowerCase();
    return val === "true" || val === "1";
  });
}

/**
 * Normalizes LangSmith environment variables from validated AI/Worker env config so
 * both `langsmith` (`traceable`) and `@langchain/core` (`LangChainTracer`) observe
 * consistent tracing settings.
 */
export function configureLangSmithFromEnv(
  env: Partial<AiEnv>,
  targetEnv: NodeJS.ProcessEnv = process.env,
): LangSmithRuntimeStatus {
  const enabled =
    env.LANGSMITH_TRACING === true ||
    env.LANGSMITH_TRACING_V2 === true ||
    env.LANGCHAIN_TRACING_V2 === true ||
    env.LANGCHAIN_TRACING === true ||
    isLangSmithTracingEnabled(targetEnv);

  const apiKey = (
    env.LANGSMITH_API_KEY ||
    env.LANGCHAIN_API_KEY ||
    targetEnv["LANGSMITH_API_KEY"] ||
    targetEnv["LANGCHAIN_API_KEY"] ||
    ""
  ).trim();

  const projectName = (
    targetEnv["LANGSMITH_PROJECT"] ||
    targetEnv["LANGCHAIN_PROJECT"] ||
    env.LANGSMITH_PROJECT ||
    env.LANGCHAIN_PROJECT ||
    "story-engine"
  ).trim();

  const endpoint = (
    targetEnv["LANGSMITH_ENDPOINT"] ||
    targetEnv["LANGCHAIN_ENDPOINT"] ||
    env.LANGSMITH_ENDPOINT ||
    env.LANGCHAIN_ENDPOINT ||
    ""
  ).trim();

  if (enabled) {
    targetEnv["LANGSMITH_TRACING"] = "true";
    if (apiKey && !targetEnv["LANGSMITH_API_KEY"] && !targetEnv["LANGCHAIN_API_KEY"]) {
      targetEnv["LANGSMITH_API_KEY"] = apiKey;
    }
    if (projectName && !targetEnv["LANGSMITH_PROJECT"] && !targetEnv["LANGCHAIN_PROJECT"]) {
      targetEnv["LANGSMITH_PROJECT"] = projectName;
    }
    if (endpoint && !targetEnv["LANGSMITH_ENDPOINT"] && !targetEnv["LANGCHAIN_ENDPOINT"]) {
      targetEnv["LANGSMITH_ENDPOINT"] = endpoint;
    }
  }

  return {
    enabled,
    projectName: projectName || "story-engine",
    hasApiKey: apiKey.length > 0,
  };
}

/**
 * Converts internal `TokenUsage` to LangSmith's `usage_metadata` shape.
 */
export function toLangSmithUsageMetadata(usage: TokenUsage): {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
} {
  return {
    input_tokens: usage.promptTokens,
    output_tokens: usage.completionTokens,
    total_tokens: usage.totalTokens,
  };
}

/**
 * Executes an async operation inside a LangSmith `traceable` span.
 * When tracing is disabled (and `tracingEnabled` is not forced true), LangSmith
 * executes `fn` directly with no network calls.
 */
export async function withLangSmithTrace<T>(
  options: LangSmithTraceOptions<T>,
  fn: () => Promise<T>,
): Promise<T> {
  const processOutputsFn = options.processOutputs;
  const config: TraceableConfig<(_inputs: Record<string, unknown>) => Promise<T>> = {
    name: options.name,
    run_type: options.runType ?? "chain",
    ...(options.tags && options.tags.length > 0 ? { tags: options.tags } : {}),
    ...(options.metadata ? { metadata: options.metadata } : {}),
    ...(options.projectName ? { project_name: options.projectName } : {}),
    ...(options.client ? { client: options.client } : {}),
    ...(options.tracingEnabled !== undefined ? { tracingEnabled: options.tracingEnabled } : {}),
    ...(options.getInvocationParams
      ? { getInvocationParams: () => options.getInvocationParams?.() }
      : {}),
    ...(processOutputsFn
      ? {
          processOutputs: (rawOutputs) => {
            const raw = rawOutputs as unknown as T;
            return processOutputsFn(raw);
          },
        }
      : {}),
  };

  const traced = traceable(async (_inputs: Record<string, unknown>) => fn(), config);
  return traced(options.inputs ?? {});
}

/**
 * Builds a LangGraph `RunnableConfig` populated with `thread_id`, `runName`,
 * `tags`, and `metadata` so LangGraph runs and nodes are richly labeled in LangSmith.
 */
export function buildWorkflowTraceConfig(params: WorkflowGraphTraceConfigParams): {
  configurable: { thread_id: string };
  runName: string;
  tags: string[];
  metadata: Record<string, unknown>;
  callbacks?: Callbacks;
} {
  const tags = [
    `workflow:${params.workflowType}`,
    `action:${params.action}`,
    ...(params.provider ? [`provider:${params.provider}`] : []),
    ...(params.model ? [`model:${params.model}`] : []),
    ...(params.extraTags ?? []),
  ];

  const metadata: Record<string, unknown> = {
    generationRunId: params.runId,
    userId: params.userId,
    universeId: params.universeId,
    threadId: params.threadId,
    workflowType: params.workflowType,
    action: params.action,
    ...(params.storyArcId ? { storyArcId: params.storyArcId } : {}),
    ...(params.episodeId ? { episodeId: params.episodeId } : {}),
    ...(params.provider ? { provider: params.provider } : {}),
    ...(params.model ? { model: params.model } : {}),
    ...(params.extraMetadata ?? {}),
  };

  return {
    configurable: { thread_id: params.threadId },
    runName: params.runName,
    tags: [...new Set(tags)],
    metadata,
    ...(params.callbacks ? { callbacks: params.callbacks } : {}),
  };
}

export interface WorkflowExecutionTraceParams {
  workflowType: "universe" | "arc" | "episode" | "episode_format_conversion";
  graphName: string;
  run: {
    id: string;
    userId: string;
    universeId: string;
    storyArcId?: string | null;
    episodeId?: string | null;
    threadId: string;
    input: Record<string, unknown>;
  };
  action: "start" | "resume";
  resumeData?: Record<string, unknown>;
  provider: string;
  model: string;
  langsmith?: LangSmithTraceContext;
}

/**
 * Wraps a workflow executor's run in a root LangSmith span and supplies the matching
 * LangGraph `RunnableConfig` so the graph, nodes, and provider calls share one trace.
 */
export async function traceWorkflowExecution<
  TResult extends {
    status: string;
    checkpointRef?: string;
    promptVersion?: string;
    usage?: Record<string, unknown>;
  },
>(
  params: WorkflowExecutionTraceParams,
  fn: (graphConfig: ReturnType<typeof buildWorkflowTraceConfig>) => Promise<TResult>,
): Promise<TResult> {
  const graphConfig = buildWorkflowTraceConfig({
    threadId: params.run.threadId,
    runName: `${params.graphName}.${params.action}`,
    workflowType: params.workflowType,
    action: params.action,
    runId: params.run.id,
    userId: params.run.userId,
    universeId: params.run.universeId,
    ...(params.run.storyArcId !== undefined ? { storyArcId: params.run.storyArcId } : {}),
    ...(params.run.episodeId !== undefined ? { episodeId: params.run.episodeId } : {}),
    provider: params.provider,
    model: params.model,
    ...(params.langsmith?.callbacks ? { callbacks: params.langsmith.callbacks } : {}),
  });

  return withLangSmithTrace(
    {
      name: `workflow.${params.workflowType}`,
      runType: "chain",
      tags: graphConfig.tags,
      metadata: graphConfig.metadata,
      inputs: {
        runId: params.run.id,
        universeId: params.run.universeId,
        ...(params.run.storyArcId ? { storyArcId: params.run.storyArcId } : {}),
        ...(params.run.episodeId ? { episodeId: params.run.episodeId } : {}),
        action: params.action,
        ...(params.action === "resume"
          ? { decision: params.resumeData ?? {} }
          : { input: params.run.input }),
      },
      ...(params.langsmith?.client ? { client: params.langsmith.client } : {}),
      ...(params.langsmith?.projectName ? { projectName: params.langsmith.projectName } : {}),
      ...(params.langsmith?.tracingEnabled !== undefined
        ? { tracingEnabled: params.langsmith.tracingEnabled }
        : {}),
      processOutputs: (result) => ({
        status: result.status,
        ...(result.checkpointRef ? { checkpointRef: result.checkpointRef } : {}),
        ...(result.promptVersion ? { promptVersion: result.promptVersion } : {}),
        ...(result.usage
          ? {
              usage_metadata: {
                input_tokens: Number(result.usage["promptTokens"] ?? 0),
                output_tokens: Number(result.usage["completionTokens"] ?? 0),
                total_tokens: Number(result.usage["totalTokens"] ?? 0),
              },
            }
          : {}),
      }),
    },
    () => fn(graphConfig),
  );
}

/**
 * Flushes pending LangChain callback handlers and LangSmith trace batches.
 * Safe to invoke on worker shutdown even when tracing is disabled.
 */
export async function flushLangSmithTraces(client?: Client): Promise<void> {
  await Promise.allSettled([
    awaitAllCallbacks(),
    (client ?? RunTree.getSharedClient()).awaitPendingTraceBatches(),
  ]);
}

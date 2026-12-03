import { ChatAnthropic } from "@langchain/anthropic";
import type { Embeddings } from "@langchain/core/embeddings";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from "@langchain/core/messages";
import { ChatGoogleGenerativeAI, GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { ChatOpenAI, OpenAIEmbeddings } from "@langchain/openai";
import type { z } from "zod";
import { ExternalProviderError, ValidationError, type AiEnv } from "@story-engine/shared";
import {
  ConcurrencyLimiter,
  validateOrRepairStructuredOutput,
} from "../structured-output/structured-executor.js";
import {
  configureLangSmithFromEnv,
  toLangSmithUsageMetadata,
  withLangSmithTrace,
} from "../tracing/langsmith.js";
import type {
  ChatModelProvider,
  EmbeddingProvider,
  StructuredGenerationRequest,
  StructuredGenerationResult,
  TextGenerationRequest,
  TextGenerationResult,
  TokenUsage,
} from "./interfaces.js";
import { createBedrockChatModelProviderFromEnv } from "./bedrock-provider.js";
import { ZERO_TOKEN_USAGE, mergeTokenUsage } from "./provider-utils.js";

function extractTokenUsage(message: BaseMessage | undefined): TokenUsage {
  if (!message) {
    return { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  }
  if (message instanceof AIMessage && message.usage_metadata) {
    return {
      promptTokens: message.usage_metadata.input_tokens,
      completionTokens: message.usage_metadata.output_tokens,
      totalTokens: message.usage_metadata.total_tokens,
    };
  }
  const maybeMeta = (message as unknown as { usage_metadata?: Record<string, unknown> })
    .usage_metadata;
  if (maybeMeta && typeof maybeMeta === "object") {
    const input = typeof maybeMeta["input_tokens"] === "number" ? maybeMeta["input_tokens"] : 0;
    const output = typeof maybeMeta["output_tokens"] === "number" ? maybeMeta["output_tokens"] : 0;
    const total =
      typeof maybeMeta["total_tokens"] === "number" ? maybeMeta["total_tokens"] : input + output;
    return { promptTokens: input, completionTokens: output, totalTokens: total };
  }
  return { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
}

function messageContentToString(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (typeof part === "object" && part !== null && "text" in part) {
          const textVal = (part as { text?: unknown }).text;
          return typeof textVal === "string" ? textVal : "";
        }
        return JSON.stringify(part);
      })
      .join("\n");
  }
  return JSON.stringify(content ?? "");
}

function classifyProviderError(error: unknown): ExternalProviderError {
  if (error instanceof ExternalProviderError) return error;
  const message = error instanceof Error ? error.message : String(error);
  const status =
    typeof error === "object" && error !== null && "status" in error
      ? Number((error as { status?: unknown }).status)
      : undefined;

  const isAuthOrConfigError =
    status === 401 ||
    status === 403 ||
    status === 400 ||
    /invalid api key|incorrect api key|unauthorized|authentication|model.*not found/i.test(message);

  const isRetryable =
    !isAuthOrConfigError &&
    (status === 429 ||
      (status !== undefined && status >= 500) ||
      /timeout|timed out|rate limit|ECONNRESET|ETIMEDOUT|EAI_AGAIN|429|503|502/i.test(message));

  return new ExternalProviderError(
    isAuthOrConfigError
      ? "External LLM provider rejected credentials or request configuration."
      : "External LLM provider request failed.",
    isRetryable,
    error,
  );
}

export class LangChainChatModelProvider implements ChatModelProvider {
  private readonly limiter: ConcurrencyLimiter;

  constructor(
    private readonly model: BaseChatModel,
    public readonly providerName: string,
    public readonly modelName: string,
    options: { maxConcurrency?: number; defaultTimeoutMs?: number } = {},
  ) {
    this.limiter = new ConcurrencyLimiter(options.maxConcurrency ?? 4);
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 60_000;
  }

  private readonly defaultTimeoutMs: number;

  async generateStructured<TSchema extends z.ZodTypeAny>(
    request: StructuredGenerationRequest<TSchema>,
  ): Promise<StructuredGenerationResult<z.infer<TSchema>>> {
    return withLangSmithTrace(
      {
        name: "ChatModel.generateStructured",
        runType: "chain",
        tags: [`provider:${this.providerName}`, `prompt:${request.promptId}`],
        metadata: {
          provider: this.providerName,
          model: this.modelName,
          promptId: request.promptId,
          promptVersion: request.promptVersion,
          schemaName: request.schemaName,
        },
        inputs: {
          promptId: request.promptId,
          promptVersion: request.promptVersion,
          schemaName: request.schemaName,
          systemPrompt: request.systemPrompt,
          userPrompt: request.userPrompt,
          ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        },
        processOutputs: (result) => ({
          data: result.data,
          metadata: result.metadata,
          usage_metadata: toLangSmithUsageMetadata(result.metadata.usage),
        }),
      },
      async () => {
        const startedAt = Date.now();
        const maxRepairAttempts = request.maxRepairAttempts ?? 2;
        const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
        let totalUsage: TokenUsage = { ...ZERO_TOKEN_USAGE };

        return this.limiter.run(async () => {
          const messages = [
            new SystemMessage(request.systemPrompt),
            new HumanMessage(request.userPrompt),
          ];

          let initialRaw: unknown;
          try {
            const structuredRunnable = this.model.withStructuredOutput(request.schema, {
              name: request.schemaName,
              includeRaw: true,
            });
            const response = await structuredRunnable.invoke(messages, {
              signal: AbortSignal.timeout(timeoutMs),
            });
            totalUsage = mergeTokenUsage(totalUsage, extractTokenUsage(response.raw));
            initialRaw = response.parsed;
          } catch (err) {
            // If structured output failed because of malformed JSON or schema mismatch, fallback to raw text + repair loop
            const classified = classifyProviderError(err);
            if (classified.isRetryable || /credentials|unauthorized/i.test(classified.message)) {
              throw classified;
            }
            try {
              const fallbackMsg = await this.model.invoke(
                [
                  new SystemMessage(
                    `${request.systemPrompt}\nRespond with valid JSON matching schema '${request.schemaName}' ONLY.`,
                  ),
                  new HumanMessage(request.userPrompt),
                ],
                { signal: AbortSignal.timeout(timeoutMs) },
              );
              totalUsage = mergeTokenUsage(totalUsage, extractTokenUsage(fallbackMsg));
              initialRaw = messageContentToString(fallbackMsg.content);
            } catch (fallbackErr) {
              throw classifyProviderError(fallbackErr);
            }
          }

          const validated = await validateOrRepairStructuredOutput({
            schema: request.schema,
            initialRaw,
            maxRepairAttempts,
            repairFn: async (validationSummary, priorOutput) => {
              try {
                const repairMsg = await this.model.invoke(
                  [
                    new SystemMessage(
                      `${request.systemPrompt}\nRepair your previous output so it strictly conforms to the required JSON schema. Output ONLY valid JSON without markdown fences.`,
                    ),
                    new HumanMessage(
                      [
                        `Validation errors: ${validationSummary}`,
                        `Original task: ${request.userPrompt}`,
                        `Prior output: ${typeof priorOutput === "string" ? priorOutput : JSON.stringify(priorOutput)}`,
                      ].join("\n\n"),
                    ),
                  ],
                  { signal: AbortSignal.timeout(timeoutMs) },
                );
                totalUsage = mergeTokenUsage(totalUsage, extractTokenUsage(repairMsg));
                return messageContentToString(repairMsg.content);
              } catch (repairErr) {
                throw classifyProviderError(repairErr);
              }
            },
          });

          return {
            data: validated.data,
            metadata: {
              provider: this.providerName,
              model: this.modelName,
              promptVersion: request.promptVersion,
              durationMs: Date.now() - startedAt,
              repairAttempts: validated.repairAttempts,
              usage: totalUsage,
            },
          };
        });
      },
    );
  }

  async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    return withLangSmithTrace(
      {
        name: "ChatModel.generateText",
        runType: "chain",
        tags: [`provider:${this.providerName}`, `prompt:${request.promptId}`],
        metadata: {
          provider: this.providerName,
          model: this.modelName,
          promptId: request.promptId,
          promptVersion: request.promptVersion,
        },
        inputs: {
          promptId: request.promptId,
          promptVersion: request.promptVersion,
          systemPrompt: request.systemPrompt,
          userPrompt: request.userPrompt,
          ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        },
        processOutputs: (result) => ({
          text: result.text,
          metadata: result.metadata,
          usage_metadata: toLangSmithUsageMetadata(result.metadata.usage),
        }),
      },
      async () => {
        const startedAt = Date.now();
        const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;

        return this.limiter.run(async () => {
          try {
            const message = await this.model.invoke(
              [new SystemMessage(request.systemPrompt), new HumanMessage(request.userPrompt)],
              { signal: AbortSignal.timeout(timeoutMs) },
            );
            return {
              text: messageContentToString(message.content),
              metadata: {
                provider: this.providerName,
                model: this.modelName,
                promptVersion: request.promptVersion,
                durationMs: Date.now() - startedAt,
                repairAttempts: 0,
                usage: extractTokenUsage(message),
              },
            };
          } catch (err) {
            throw classifyProviderError(err);
          }
        });
      },
    );
  }
}

export class LangChainEmbeddingProvider implements EmbeddingProvider {
  constructor(
    private readonly embeddings: Embeddings,
    public readonly providerName: string,
    public readonly modelName: string,
    public readonly dimensions = 1536,
  ) {}

  async embedDocuments(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    return withLangSmithTrace(
      {
        name: "Embedding.embedDocuments",
        runType: "embedding",
        tags: [`provider:${this.providerName}`, `model:${this.modelName}`],
        metadata: {
          provider: this.providerName,
          model: this.modelName,
          dimensions: this.dimensions,
          textCount: texts.length,
        },
        inputs: { textCount: texts.length },
        processOutputs: () => ({
          vectorCount: texts.length,
          dimensions: this.dimensions,
        }),
      },
      async () => {
        try {
          const vectors = await this.embeddings.embedDocuments(texts);
          for (const vec of vectors) {
            if (vec.length !== this.dimensions) {
              throw new ExternalProviderError(
                `Embedding vector dimension mismatch: expected ${this.dimensions}, received ${vec.length}.`,
                false,
              );
            }
          }
          return vectors;
        } catch (err) {
          throw classifyProviderError(err);
        }
      },
    );
  }

  async embedQuery(text: string): Promise<number[]> {
    return withLangSmithTrace(
      {
        name: "Embedding.embedQuery",
        runType: "embedding",
        tags: [`provider:${this.providerName}`, `model:${this.modelName}`],
        metadata: {
          provider: this.providerName,
          model: this.modelName,
          dimensions: this.dimensions,
        },
        inputs: { query: text },
        processOutputs: () => ({
          dimensions: this.dimensions,
        }),
      },
      async () => {
        try {
          const vector = await this.embeddings.embedQuery(text);
          if (vector.length !== this.dimensions) {
            throw new ExternalProviderError(
              `Query embedding dimension mismatch: expected ${this.dimensions}, received ${vector.length}.`,
              false,
            );
          }
          return vector;
        } catch (err) {
          throw classifyProviderError(err);
        }
      },
    );
  }
}

export function createChatModelProviderFromEnv(env: AiEnv): ChatModelProvider {
  configureLangSmithFromEnv(env);
  switch (env.LLM_PROVIDER) {
    case "openai": {
      if (!env.OPENAI_API_KEY) {
        throw new ValidationError("OPENAI_API_KEY is required when LLM_PROVIDER=openai.");
      }
      const chat = new ChatOpenAI({
        model: env.LLM_MODEL,
        apiKey: env.OPENAI_API_KEY,
        timeout: env.LLM_TIMEOUT_MS,
        maxRetries: 0,
      });
      return new LangChainChatModelProvider(chat, "openai", env.LLM_MODEL, {
        maxConcurrency: env.LLM_MAX_CONCURRENCY,
        defaultTimeoutMs: env.LLM_TIMEOUT_MS,
      });
    }
    case "anthropic": {
      if (!env.ANTHROPIC_API_KEY) {
        throw new ValidationError("ANTHROPIC_API_KEY is required when LLM_PROVIDER=anthropic.");
      }
      const chat = new ChatAnthropic({
        model: env.LLM_MODEL,
        apiKey: env.ANTHROPIC_API_KEY,
        maxRetries: 0,
      });
      return new LangChainChatModelProvider(chat, "anthropic", env.LLM_MODEL, {
        maxConcurrency: env.LLM_MAX_CONCURRENCY,
        defaultTimeoutMs: env.LLM_TIMEOUT_MS,
      });
    }
    case "bedrock": {
      return createBedrockChatModelProviderFromEnv(env);
    }
    case "google": {
      if (!env.GOOGLE_API_KEY) {
        throw new ValidationError("GOOGLE_API_KEY is required when LLM_PROVIDER=google.");
      }
      const chat = new ChatGoogleGenerativeAI({
        model: env.LLM_MODEL,
        apiKey: env.GOOGLE_API_KEY,
        maxRetries: 0,
      });
      return new LangChainChatModelProvider(chat, "google", env.LLM_MODEL, {
        maxConcurrency: env.LLM_MAX_CONCURRENCY,
        defaultTimeoutMs: env.LLM_TIMEOUT_MS,
      });
    }
  }
}

export function createEmbeddingProviderFromEnv(env: AiEnv): EmbeddingProvider {
  configureLangSmithFromEnv(env);
  const apiKey =
    env.EMBEDDING_API_KEY ||
    (env.EMBEDDING_PROVIDER === "openai" ? env.OPENAI_API_KEY : env.GOOGLE_API_KEY);

  switch (env.EMBEDDING_PROVIDER) {
    case "openai": {
      if (!apiKey) {
        throw new ValidationError(
          "EMBEDDING_API_KEY or OPENAI_API_KEY is required when EMBEDDING_PROVIDER=openai.",
        );
      }
      const embeddings = new OpenAIEmbeddings({
        model: env.EMBEDDING_MODEL,
        apiKey,
        dimensions: env.EMBEDDING_DIMENSIONS,
        timeout: env.LLM_TIMEOUT_MS,
        maxRetries: 0,
      });
      return new LangChainEmbeddingProvider(
        embeddings,
        "openai",
        env.EMBEDDING_MODEL,
        env.EMBEDDING_DIMENSIONS,
      );
    }
    case "google": {
      if (!apiKey) {
        throw new ValidationError(
          "EMBEDDING_API_KEY or GOOGLE_API_KEY is required when EMBEDDING_PROVIDER=google.",
        );
      }
      const embeddings = new GoogleGenerativeAIEmbeddings({
        model: env.EMBEDDING_MODEL,
        apiKey,
        outputDimensionality: env.EMBEDDING_DIMENSIONS,
      });
      return new LangChainEmbeddingProvider(
        embeddings,
        "google",
        env.EMBEDDING_MODEL,
        env.EMBEDDING_DIMENSIONS,
      );
    }
  }
}

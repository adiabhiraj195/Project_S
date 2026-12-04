import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ConverseCommandInput,
  type ConverseCommandOutput,
} from "@aws-sdk/client-bedrock-runtime";
import { toJsonSchema } from "@langchain/core/utils/json_schema";
import type { z } from "zod";
import { ExternalProviderError, ValidationError, type AiEnv } from "@story-engine/shared";
import {
  ConcurrencyLimiter,
  parseJsonCandidate,
  validateOrRepairStructuredOutput,
} from "../structured-output/structured-executor.js";
import {
  configureLangSmithFromEnv,
  toLangSmithUsageMetadata,
  withLangSmithTrace,
} from "../tracing/langsmith.js";
import type {
  ChatModelProvider,
  StructuredGenerationRequest,
  StructuredGenerationResult,
  TextGenerationRequest,
  TextGenerationResult,
  TokenUsage,
} from "./interfaces.js";
import { ZERO_TOKEN_USAGE, mergeTokenUsage } from "./provider-utils.js";

export interface BedrockConverseClient {
  send(
    command: ConverseCommand,
    options?: { abortSignal?: AbortSignal },
  ): Promise<ConverseCommandOutput>;
}

export interface BedrockChatModelOptions {
  maxTokens?: number;
  maxConcurrency?: number;
  defaultTimeoutMs?: number;
}

const DEFAULT_BEDROCK_MAX_TOKENS = 4096;
const MAX_TRUNCATION_CONTINUATIONS = 3;

interface ConverseTextMessage {
  role: "user" | "assistant";
  text: string;
}

function stripFencesFromContinuation(chunk: string): string {
  const trimmedStart = chunk.trimStart();
  if (!trimmedStart.startsWith("```")) {
    return chunk;
  }
  return trimmedStart.replace(/^```(?:json)?\s*\n?/i, "").replace(/\n?```\s*$/i, "");
}

function mergeContinuationText(existing: string, nextChunk: string): string {
  const cleaned = stripFencesFromContinuation(nextChunk);
  if (cleaned.length === 0) {
    return existing;
  }

  const tail = existing.slice(-200);
  const maxOverlap = Math.min(tail.length, cleaned.length);
  // Require a substantial overlap (>= 12 chars) so valid repeated delimiters like `}}` are preserved.
  for (let overlap = maxOverlap; overlap >= 12; overlap -= 1) {
    if (tail.endsWith(cleaned.slice(0, overlap))) {
      return existing + cleaned.slice(overlap);
    }
  }
  return existing + cleaned;
}

function extractMaxTokensLimitFromValidationError(
  error: unknown,
  currentMaxTokens: number,
  fallbackFloor: number,
): number | undefined {
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error);
  const isMaxTokensValidationError =
    (name === "ValidationException" || /validationexception/i.test(message)) &&
    /max_?tokens/i.test(message);

  if (!isMaxTokensValidationError) {
    return undefined;
  }

  const limitMatch =
    /(?:less than or equal to|maximum(?: value)?(?: of)?|at most|<=)\s*(\d+)/i.exec(message);
  if (limitMatch?.[1]) {
    const parsedLimit = Number.parseInt(limitMatch[1], 10);
    if (Number.isFinite(parsedLimit) && parsedLimit > 0 && parsedLimit < currentMaxTokens) {
      return parsedLimit;
    }
  }

  const stepDownCandidates = [16384, 8192, 4096, fallbackFloor].filter(
    (candidate) => candidate > 0 && candidate < currentMaxTokens,
  );
  return stepDownCandidates[0];
}
const RETRYABLE_BEDROCK_ERROR_NAMES = new Set([
  "ThrottlingException",
  "ServiceUnavailableException",
  "InternalServerException",
  "ModelTimeoutException",
  "ModelNotReadyException",
  "TimeoutError",
  "AbortError",
]);
const NON_RETRYABLE_BEDROCK_ERROR_NAMES = new Set([
  "AccessDeniedException",
  "ValidationException",
  "ResourceNotFoundException",
  "UnrecognizedClientException",
  "InvalidSignatureException",
  "ExpiredTokenException",
  "CredentialsProviderError",
  "ModelErrorException",
]);

function extractBedrockText(response: ConverseCommandOutput): string {
  const blocks = response.output?.message?.content ?? [];
  const parts: string[] = [];
  for (const block of blocks) {
    if ("text" in block && typeof block.text === "string" && block.text.length > 0) {
      parts.push(block.text);
    }
  }
  return parts.join("\n");
}

function extractBedrockUsage(response: ConverseCommandOutput): TokenUsage {
  const inputTokens = response.usage?.inputTokens ?? 0;
  const completionTokens = response.usage?.outputTokens ?? 0;
  const totalTokens = response.usage?.totalTokens ?? inputTokens + completionTokens;
  return {
    promptTokens: inputTokens,
    completionTokens,
    totalTokens,
  };
}

function readAwsErrorStatusCode(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("$metadata" in error)) {
    return undefined;
  }
  const metadata = (error as { $metadata?: unknown }).$metadata;
  if (typeof metadata !== "object" || metadata === null || !("httpStatusCode" in metadata)) {
    return undefined;
  }
  const status = (metadata as { httpStatusCode?: unknown }).httpStatusCode;
  return typeof status === "number" ? status : undefined;
}

export function classifyBedrockError(error: unknown): ExternalProviderError {
  if (error instanceof ExternalProviderError) {
    return error;
  }

  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error);
  const statusCode = readAwsErrorStatusCode(error);

  const isAuthOrConfigError =
    NON_RETRYABLE_BEDROCK_ERROR_NAMES.has(name) ||
    statusCode === 400 ||
    statusCode === 401 ||
    statusCode === 403 ||
    statusCode === 404 ||
    /credentials|security token|not authorized|access denied|validationexception/i.test(message);

  const isRetryable =
    !isAuthOrConfigError &&
    (RETRYABLE_BEDROCK_ERROR_NAMES.has(name) ||
      statusCode === 408 ||
      statusCode === 429 ||
      (statusCode !== undefined && statusCode >= 500) ||
      /throttl|timeout|timed out|abort|rate|ECONNRESET|ETIMEDOUT|EAI_AGAIN|503|502|429/i.test(
        message,
      ));

  return new ExternalProviderError(
    isAuthOrConfigError
      ? "AWS Bedrock rejected credentials or model request configuration."
      : "AWS Bedrock Converse request failed.",
    isRetryable,
    error,
  );
}

/**
 * AWS Bedrock ChatModelProvider backed by the Converse API (`@aws-sdk/client-bedrock-runtime`).
 * Always configures `inferenceConfig.maxTokens` explicitly to avoid full-quota throttling reservations.
 */
export class BedrockChatModelProvider implements ChatModelProvider {
  public readonly providerName = "bedrock";
  private readonly limiter: ConcurrencyLimiter;
  private readonly maxTokens: number;
  private readonly defaultTimeoutMs: number;

  constructor(
    private readonly client: BedrockConverseClient,
    public readonly modelName: string,
    options: BedrockChatModelOptions = {},
  ) {
    this.maxTokens = Math.max(1, Math.trunc(options.maxTokens ?? DEFAULT_BEDROCK_MAX_TOKENS));
    this.limiter = new ConcurrencyLimiter(options.maxConcurrency ?? 4);
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 60_000;
  }

  private async invokeConverse(params: {
    systemPrompt: string;
    userPrompt?: string;
    messages?: ConverseTextMessage[];
    maxTokens?: number;
    temperature?: number;
    timeoutMs: number;
  }): Promise<{
    text: string;
    usage: TokenUsage;
    stopReason?: string;
    effectiveMaxTokens: number;
  }> {
    const conversationMessages: ConverseTextMessage[] =
      params.messages && params.messages.length > 0
        ? params.messages
        : [{ role: "user", text: params.userPrompt ?? "" }];
    const initialMaxTokens = Math.max(1, Math.trunc(params.maxTokens ?? this.maxTokens));

    return withLangSmithTrace(
      {
        name: "BedrockConverse",
        runType: "llm",
        tags: ["provider:bedrock", `model:${this.modelName}`],
        metadata: {
          provider: this.providerName,
          model: this.modelName,
          maxTokens: initialMaxTokens,
        },
        inputs: {
          messages: [
            { role: "system", content: params.systemPrompt },
            ...conversationMessages.map((msg) => ({ role: msg.role, content: msg.text })),
          ],
        },
        getInvocationParams: () => ({
          ls_provider: "bedrock",
          ls_model_name: this.modelName,
          ls_model_type: "chat",
          ls_max_tokens: initialMaxTokens,
          ...(params.temperature !== undefined ? { ls_temperature: params.temperature } : {}),
        }),
        processOutputs: (result) => ({
          content: result.text,
          ...(result.stopReason ? { stopReason: result.stopReason } : {}),
          usage_metadata: toLangSmithUsageMetadata(result.usage),
        }),
      },
      async () => {
        const buildInput = (maxTokens: number): ConverseCommandInput => ({
          modelId: this.modelName,
          system: [{ text: params.systemPrompt }],
          messages: conversationMessages.map((msg) => ({
            role: msg.role,
            content: [{ text: msg.text }],
          })),
          inferenceConfig: {
            maxTokens,
            ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
          },
        });

        let activeMaxTokens = initialMaxTokens;
        for (let stepAttempts = 0; stepAttempts < 3; stepAttempts += 1) {
          try {
            const response = await this.client.send(
              new ConverseCommand(buildInput(activeMaxTokens)),
              {
                abortSignal: AbortSignal.timeout(params.timeoutMs),
              },
            );
            const text = extractBedrockText(response);
            if (
              !text &&
              (response.stopReason === "guardrail_intervened" ||
                response.stopReason === "content_filtered")
            ) {
              throw new ExternalProviderError(
                `AWS Bedrock stopped generation with reason: ${response.stopReason}.`,
                false,
              );
            }
            return {
              text,
              usage: extractBedrockUsage(response),
              effectiveMaxTokens: activeMaxTokens,
              ...(response.stopReason ? { stopReason: response.stopReason } : {}),
            };
          } catch (err) {
            if (activeMaxTokens > this.maxTokens) {
              const steppedDown = extractMaxTokensLimitFromValidationError(
                err,
                activeMaxTokens,
                this.maxTokens,
              );
              if (steppedDown !== undefined) {
                activeMaxTokens = steppedDown;
                continue;
              }
            }
            throw classifyBedrockError(err);
          }
        }

        throw classifyBedrockError(
          new Error("AWS Bedrock Converse request failed after maxTokens step-down."),
        );
      },
    );
  }

  async generateStructured<TSchema extends z.ZodTypeAny>(
    request: StructuredGenerationRequest<TSchema>,
  ): Promise<StructuredGenerationResult<z.infer<TSchema>>> {
    return withLangSmithTrace(
      {
        name: "ChatModel.generateStructured",
        runType: "chain",
        tags: ["provider:bedrock", `prompt:${request.promptId}`],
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
        let effectiveMaxTokens =
          request.maxTokens !== undefined
            ? Math.max(this.maxTokens, Math.trunc(request.maxTokens))
            : this.maxTokens;
        const jsonSchema = JSON.stringify(toJsonSchema(request.schema));
        const structuredSystemPrompt = [
          request.systemPrompt,
          `Respond with ONLY a valid JSON object conforming to schema "${request.schemaName}".`,
          "Do not wrap your output in markdown code fences or add commentary before or after the JSON.",
          "Output compact, minified JSON without unnecessary whitespace or indentation.",
          `JSON Schema:\n${jsonSchema}`,
        ].join("\n\n");

        let totalUsage: TokenUsage = { ...ZERO_TOKEN_USAGE };
        let lastStopReason: string | undefined;

        const invokeWithContinuation = async (
          systemPrompt: string,
          userPrompt: string,
        ): Promise<string> => {
          const first = await this.invokeConverse({
            systemPrompt,
            userPrompt,
            maxTokens: effectiveMaxTokens,
            timeoutMs,
            ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
          });
          totalUsage = mergeTokenUsage(totalUsage, first.usage);
          effectiveMaxTokens = first.effectiveMaxTokens;
          lastStopReason = first.stopReason;

          let accumulatedText = first.text;
          for (
            let cont = 0;
            lastStopReason === "max_tokens" &&
            accumulatedText.trim().length > 0 &&
            cont < MAX_TRUNCATION_CONTINUATIONS;
            cont += 1
          ) {
            const candidateAttempt = parseJsonCandidate(accumulatedText);
            if (
              candidateAttempt.isJsonValid &&
              request.schema.safeParse(candidateAttempt.parsed).success
            ) {
              break;
            }

            const continuation = await this.invokeConverse({
              systemPrompt,
              messages: [
                { role: "user", text: userPrompt },
                { role: "assistant", text: accumulatedText },
                {
                  role: "user",
                  text: "Your previous output was truncated before completing the JSON object. Continue outputting ONLY the remaining JSON starting immediately after the last character of your previous output. Do not repeat any text already emitted, do not restart from '{', and do not add markdown fences or commentary.",
                },
              ],
              maxTokens: effectiveMaxTokens,
              timeoutMs,
              ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
            });
            totalUsage = mergeTokenUsage(totalUsage, continuation.usage);
            effectiveMaxTokens = continuation.effectiveMaxTokens;
            lastStopReason = continuation.stopReason;

            if (continuation.text.trim().length === 0) {
              break;
            }
            accumulatedText = mergeContinuationText(accumulatedText, continuation.text);
          }

          return accumulatedText;
        };

        return this.limiter.run(async () => {
          const initialText = await invokeWithContinuation(
            structuredSystemPrompt,
            request.userPrompt,
          );

          const validated = await validateOrRepairStructuredOutput({
            schema: request.schema,
            initialRaw: initialText,
            maxRepairAttempts,
            repairFn: async (validationSummary, priorOutput) => {
              const wasTruncated = lastStopReason === "max_tokens";
              const repairSystemPrompt = [
                structuredSystemPrompt,
                wasTruncated
                  ? "Your previous response ran out of output tokens before finishing. Minimize reasoning and immediately emit a complete, valid, minified single-line JSON object satisfying the schema."
                  : "Repair your previous output so it strictly satisfies the JSON Schema and fixes all validation errors. Return ONLY valid minified JSON.",
              ].join("\n\n");

              const repairUserPrompt = wasTruncated
                ? [
                    `Validation errors: ${validationSummary}`,
                    `Previous output exceeded the ${effectiveMaxTokens} token limit and was truncated. Produce the complete minified JSON object concisely so it finishes cleanly within the limit.`,
                    `Original task: ${request.userPrompt}`,
                  ].join("\n\n")
                : [
                    `Validation errors: ${validationSummary}`,
                    `Original task: ${request.userPrompt}`,
                    `Prior output: ${typeof priorOutput === "string" ? priorOutput : JSON.stringify(priorOutput)}`,
                  ].join("\n\n");

              return invokeWithContinuation(repairSystemPrompt, repairUserPrompt);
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
        tags: ["provider:bedrock", `prompt:${request.promptId}`],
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
        const effectiveMaxTokens =
          request.maxTokens !== undefined
            ? Math.max(this.maxTokens, Math.trunc(request.maxTokens))
            : this.maxTokens;

        return this.limiter.run(async () => {
          const result = await this.invokeConverse({
            systemPrompt: request.systemPrompt,
            userPrompt: request.userPrompt,
            maxTokens: effectiveMaxTokens,
            timeoutMs,
            ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
          });

          return {
            text: result.text,
            metadata: {
              provider: this.providerName,
              model: this.modelName,
              promptVersion: request.promptVersion,
              durationMs: Date.now() - startedAt,
              repairAttempts: 0,
              usage: result.usage,
            },
          };
        });
      },
    );
  }
}

export function createBedrockChatModelProviderFromEnv(
  env: AiEnv,
  client?: BedrockConverseClient,
): BedrockChatModelProvider {
  configureLangSmithFromEnv(env);
  const accessKeyId = env.AWS_ACCESS_KEY_ID.trim();
  const secretAccessKey = env.AWS_SECRET_ACCESS_KEY.trim();
  const sessionToken = env.AWS_SESSION_TOKEN.trim();

  if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
    throw new ValidationError(
      "Both AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY must be set when using static AWS credentials.",
    );
  }

  const bedrockClient =
    client ??
    new BedrockRuntimeClient({
      region: env.AWS_REGION,
      maxAttempts: 3,
      ...(accessKeyId && secretAccessKey
        ? {
            credentials: {
              accessKeyId,
              secretAccessKey,
              ...(sessionToken ? { sessionToken } : {}),
            },
          }
        : {}),
    });

  return new BedrockChatModelProvider(bedrockClient, env.LLM_MODEL, {
    maxTokens: env.LLM_MAX_TOKENS,
    maxConcurrency: env.LLM_MAX_CONCURRENCY,
    defaultTimeoutMs: env.LLM_TIMEOUT_MS,
  });
}

import type { z } from "zod";
import { validateOrRepairStructuredOutput } from "../structured-output/structured-executor.js";
import { toLangSmithUsageMetadata, withLangSmithTrace } from "../tracing/langsmith.js";
import type {
  ChatModelProvider,
  EmbeddingProvider,
  StructuredGenerationRequest,
  StructuredGenerationResult,
  TextGenerationRequest,
  TextGenerationResult,
} from "../providers/interfaces.js";

export type TestStructuredResponder = (
  request: StructuredGenerationRequest<z.ZodTypeAny>,
  attempt: number,
) => unknown;

export class DeterministicTestChatProvider implements ChatModelProvider {
  public readonly providerName = "test-deterministic";
  public readonly modelName = "test-model-v1";
  public readonly recordedRequests: Array<{
    promptId: string;
    promptVersion: string;
    schemaName: string;
    userPrompt: string;
  }> = [];

  private readonly responders = new Map<string, TestStructuredResponder[]>();
  private textResponder: ((request: TextGenerationRequest) => string) | null = null;

  queueStructuredResponse(
    promptId: string,
    responder: TestStructuredResponder | Record<string, unknown> | string | number | boolean,
  ): void {
    const fn: TestStructuredResponder =
      typeof responder === "function" ? responder : () => responder;
    const queue = this.responders.get(promptId) ?? [];
    queue.push(fn);
    this.responders.set(promptId, queue);
  }

  setTextResponder(fn: (request: TextGenerationRequest) => string): void {
    this.textResponder = fn;
  }

  async generateStructured<TSchema extends z.ZodTypeAny>(
    request: StructuredGenerationRequest<TSchema>,
  ): Promise<StructuredGenerationResult<z.infer<TSchema>>> {
    return withLangSmithTrace(
      {
        name: "ChatModel.generateStructured",
        runType: "llm",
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
        },
        getInvocationParams: () => ({
          ls_provider: this.providerName,
          ls_model_name: this.modelName,
          ls_model_type: "chat",
        }),
        processOutputs: (result) => ({
          data: result.data,
          metadata: result.metadata,
          usage_metadata: toLangSmithUsageMetadata(result.metadata.usage),
        }),
      },
      async () => {
        this.recordedRequests.push({
          promptId: request.promptId,
          promptVersion: request.promptVersion,
          schemaName: request.schemaName,
          userPrompt: request.userPrompt,
        });

        const queue = this.responders.get(request.promptId) ?? [];
        const nextResponder = queue.shift();
        if (!nextResponder) {
          throw new Error(
            `DeterministicTestChatProvider has no queued response for promptId '${request.promptId}'`,
          );
        }

        let attemptCount = 0;
        const initialRaw = nextResponder(request, attemptCount);

        const validated = await validateOrRepairStructuredOutput({
          schema: request.schema,
          initialRaw,
          maxRepairAttempts: request.maxRepairAttempts ?? 2,
          repairFn: () => {
            attemptCount += 1;
            const repairResponder = queue.shift() ?? nextResponder;
            return Promise.resolve(repairResponder(request, attemptCount));
          },
        });

        return {
          data: validated.data,
          metadata: {
            provider: this.providerName,
            model: this.modelName,
            promptVersion: request.promptVersion,
            durationMs: 1,
            repairAttempts: validated.repairAttempts,
            usage: {
              promptTokens: 120,
              completionTokens: 80,
              totalTokens: 200,
            },
          },
        };
      },
    );
  }

  generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    return withLangSmithTrace(
      {
        name: "ChatModel.generateText",
        runType: "llm",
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
        },
        getInvocationParams: () => ({
          ls_provider: this.providerName,
          ls_model_name: this.modelName,
          ls_model_type: "chat",
        }),
        processOutputs: (result) => ({
          text: result.text,
          metadata: result.metadata,
          usage_metadata: toLangSmithUsageMetadata(result.metadata.usage),
        }),
      },
      () => {
        const text = this.textResponder
          ? this.textResponder(request)
          : `Deterministic text response for ${request.promptId}`;
        return Promise.resolve({
          text,
          metadata: {
            provider: this.providerName,
            model: this.modelName,
            promptVersion: request.promptVersion,
            durationMs: 1,
            repairAttempts: 0,
            usage: {
              promptTokens: 60,
              completionTokens: 40,
              totalTokens: 100,
            },
          },
        });
      },
    );
  }
}

export class DeterministicTestEmbeddingProvider implements EmbeddingProvider {
  public readonly providerName = "test-deterministic";
  public readonly modelName = "test-embed-1536";
  public shouldFail = false;

  constructor(public readonly dimensions = 1536) {}

  embedDocuments(texts: string[]): Promise<number[][]> {
    if (this.shouldFail) {
      return Promise.reject(new Error("Simulated embedding provider outage"));
    }
    return Promise.resolve(texts.map((text) => this.hashToUnitVector(text)));
  }

  embedQuery(text: string): Promise<number[]> {
    if (this.shouldFail) {
      return Promise.reject(new Error("Simulated embedding provider outage"));
    }
    return Promise.resolve(this.hashToUnitVector(text));
  }

  private hashToUnitVector(text: string): number[] {
    const vec = Array.from({ length: this.dimensions }, () => 0);
    const normalized = text.toLowerCase();
    for (let i = 0; i < normalized.length; i += 1) {
      const code = normalized.charCodeAt(i);
      const idx = (code * (i + 7)) % this.dimensions;
      vec[idx] = (vec[idx] ?? 0) + 1;
    }
    const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0)) || 1;
    return vec.map((v) => v / norm);
  }
}

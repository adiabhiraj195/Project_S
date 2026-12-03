import type { z } from "zod";

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface ModelInvocationMetadata {
  provider: string;
  model: string;
  promptVersion: string;
  durationMs: number;
  repairAttempts: number;
  usage: TokenUsage;
}

export interface StructuredGenerationRequest<TSchema extends z.ZodTypeAny> {
  promptId: string;
  promptVersion: string;
  systemPrompt: string;
  userPrompt: string;
  schema: TSchema;
  schemaName: string;
  temperature?: number;
  maxTokens?: number;
  maxRepairAttempts?: number;
  timeoutMs?: number;
}

export interface StructuredGenerationResult<TOutput> {
  data: TOutput;
  metadata: ModelInvocationMetadata;
}

export interface TextGenerationRequest {
  promptId: string;
  promptVersion: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

export interface TextGenerationResult {
  text: string;
  metadata: ModelInvocationMetadata;
}

export interface ChatModelProvider {
  readonly providerName: string;
  readonly modelName: string;
  generateStructured<TSchema extends z.ZodTypeAny>(
    request: StructuredGenerationRequest<TSchema>,
  ): Promise<StructuredGenerationResult<z.infer<TSchema>>>;
  generateText(request: TextGenerationRequest): Promise<TextGenerationResult>;
}

export interface EmbeddingProvider {
  readonly providerName: string;
  readonly modelName: string;
  readonly dimensions: number;
  embedDocuments(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

export interface TTSVoiceOption {
  id: string;
  name: string;
  description?: string;
}

export interface TTSSynthesisRequest {
  text: string;
  voiceId?: string;
  deliveryHint?: string;
  format?: "mp3" | "wav" | "ogg";
}

export interface TTSSynthesisResult {
  audioBuffer: Buffer;
  contentType: string;
  durationSeconds?: number;
}

export interface TTSProvider {
  readonly providerName: string;
  isConfigured(): boolean;
  listVoices(): Promise<TTSVoiceOption[]>;
  synthesizeSegment(request: TTSSynthesisRequest): Promise<TTSSynthesisResult>;
}

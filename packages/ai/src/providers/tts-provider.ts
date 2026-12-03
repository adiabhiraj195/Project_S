import { ExternalProviderError, ValidationError, type AiEnv } from "@story-engine/shared";
import type {
  TTSProvider,
  TTSSynthesisRequest,
  TTSSynthesisResult,
  TTSVoiceOption,
} from "./interfaces.js";

export class NoopTTSProvider implements TTSProvider {
  public readonly providerName = "none";

  isConfigured(): boolean {
    return false;
  }

  listVoices(): Promise<TTSVoiceOption[]> {
    return Promise.resolve([]);
  }

  synthesizeSegment(): Promise<TTSSynthesisResult> {
    return Promise.reject(
      new ValidationError("No server-side TTS provider is configured (TTS_PROVIDER=none)."),
    );
  }
}

export class OpenAITTSProvider implements TTSProvider {
  public readonly providerName = "openai";

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  isConfigured(): boolean {
    return this.apiKey.trim().length > 0;
  }

  listVoices(): Promise<TTSVoiceOption[]> {
    return Promise.resolve([
      { id: "alloy", name: "Alloy", description: "Balanced neutral narrator" },
      { id: "echo", name: "Echo", description: "Warm resonant baritone" },
      { id: "nova", name: "Nova", description: "Clear expressive contralto" },
      { id: "onyx", name: "Onyx", description: "Deep dramatic timbre" },
      { id: "shimmer", name: "Shimmer", description: "Bright attentive tone" },
    ]);
  }

  async synthesizeSegment(request: TTSSynthesisRequest): Promise<TTSSynthesisResult> {
    const response = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: this.model,
        voice: request.voiceId ?? "alloy",
        input: request.text,
        ...(request.deliveryHint ? { instructions: request.deliveryHint } : {}),
        response_format: request.format ?? "mp3",
      }),
      signal: AbortSignal.timeout(45_000),
    });

    if (!response.ok) {
      throw new ExternalProviderError(
        `TTS synthesis request failed with HTTP ${response.status}.`,
        response.status === 429 || response.status >= 500,
      );
    }

    const arrayBuf = await response.arrayBuffer();
    return {
      audioBuffer: Buffer.from(arrayBuf),
      contentType: `audio/${request.format ?? "mp3"}`,
    };
  }
}

export function createTTSProviderFromEnv(
  env: Pick<AiEnv, "TTS_PROVIDER" | "TTS_API_KEY" | "OPENAI_API_KEY" | "TTS_MODEL">,
): TTSProvider {
  if (env.TTS_PROVIDER === "openai") {
    const key = env.TTS_API_KEY || env.OPENAI_API_KEY;
    if (!key) {
      throw new ValidationError(
        "TTS_API_KEY or OPENAI_API_KEY is required when TTS_PROVIDER=openai.",
      );
    }
    return new OpenAITTSProvider(key, env.TTS_MODEL);
  }
  return new NoopTTSProvider();
}

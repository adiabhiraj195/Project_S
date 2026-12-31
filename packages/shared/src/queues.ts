export type SharedQueueName =
  | "universe-generation"
  | "arc-generation"
  | "episode-generation"
  | "memory-indexing"
  | "tts-generation"
  | "outbox-processing"
  | "creation-orchestration";

export type SharedWorkflowType = "universe" | "arc" | "episode" | "episode_format_conversion";

export const QUEUE_NAMES: Record<
  "UNIVERSE" | "ARC" | "EPISODE" | "MEMORY" | "TTS" | "OUTBOX" | "CREATION",
  SharedQueueName
> = {
  UNIVERSE: "universe-generation",
  ARC: "arc-generation",
  EPISODE: "episode-generation",
  MEMORY: "memory-indexing",
  TTS: "tts-generation",
  OUTBOX: "outbox-processing",
  CREATION: "creation-orchestration",
};

export function queueNameForWorkflow(workflowType: SharedWorkflowType): SharedQueueName {
  switch (workflowType) {
    case "universe":
      return QUEUE_NAMES.UNIVERSE;
    case "arc":
      return QUEUE_NAMES.ARC;
    case "episode":
    case "episode_format_conversion":
      return QUEUE_NAMES.EPISODE;
  }
}

export function buildGenerationJobId(
  runId: string,
  action: "start" | "resume" | "convert" = "start",
): string {
  if (action === "resume") {
    return `run-${runId}-resume-${Date.now()}`;
  }
  return `run-${runId}`;
}

export function buildCreationJobId(sessionId: string, messageId: string): string {
  return `creation-${sessionId}-${messageId}`;
}

export function computeExponentialBackoffWithJitterMs(
  attemptsMade: number,
  baseDelayMs = 1000,
  maxDelayMs = 60_000,
  randomFn: () => number = Math.random,
): number {
  const exponent = Math.max(0, attemptsMade - 1);
  const raw = Math.min(maxDelayMs, baseDelayMs * 2 ** exponent);
  const jitterMultiplier = 0.75 + randomFn() * 0.5;
  return Math.round(raw * jitterMultiplier);
}

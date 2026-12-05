import type { Job, Queue } from "bullmq";
import type { QueueName } from "@story-engine/contracts";
import { outboxJobPayloadSchema } from "@story-engine/contracts";
import type { OutboxService } from "@story-engine/domain";
import { QUEUE_NAMES, buildGenerationJobId, type AppLogger } from "@story-engine/shared";

export interface MemoryIndexingHandler {
  handle(payload: {
    outboxEventId: string;
    universeId: string;
    sourceType: string;
    sourceId: string;
    sourceVersion: number;
  }): Promise<void>;
}

export interface AutoEpisodeCheckHandler {
  handle(payload: {
    outboxEventId: string;
    universeId: string;
    storyArcId: string;
    publishedEpisodeId: string;
  }): Promise<void>;
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function createOutboxProcessor(deps: {
  outboxService: OutboxService;
  queues: Map<QueueName, Queue>;
  autoEpisodeHandler?: AutoEpisodeCheckHandler;
  logger: AppLogger;
}) {
  return async (job: Job) => {
    const parsed = outboxJobPayloadSchema.safeParse(
      job.data ?? { triggeredAt: new Date().toISOString() },
    );
    const batchSize = parsed.success ? parsed.data.batchSize : 25;
    const events = await deps.outboxService.claimBatch(batchSize);

    let processed = 0;
    let retried = 0;

    for (const event of events) {
      try {
        if (event.eventType === "MEMORY_INDEX_REQUESTED") {
          const memoryQueue = deps.queues.get(QUEUE_NAMES.MEMORY);
          if (!memoryQueue) {
            throw new Error("Memory indexing queue unavailable.");
          }
          await memoryQueue.add(
            "index-memory",
            {
              outboxEventId: event.id,
              universeId: readString(event.payload["universeId"]),
              sourceType: readString(event.payload["sourceType"]),
              sourceId: readString(event.payload["sourceId"]),
              sourceVersion: Number(event.payload["sourceVersion"] ?? 1),
            },
            {
              jobId: `mem-${event.id}`,
            },
          );
          await deps.outboxService.completeEvent(event.id);
          processed += 1;
        } else if (event.eventType === "EPISODE_PUBLISHED_AUTO_CHECK") {
          if (deps.autoEpisodeHandler) {
            await deps.autoEpisodeHandler.handle({
              outboxEventId: event.id,
              universeId: readString(event.payload["universeId"]),
              storyArcId: readString(event.payload["storyArcId"]),
              publishedEpisodeId: readString(event.payload["publishedEpisodeId"]),
            });
          }
          await deps.outboxService.completeEvent(event.id);
          processed += 1;
        } else if (event.eventType === "GENERATION_DISPATCH_REQUESTED") {
          const runId = readString(event.payload["runId"]);
          const userId = readString(event.payload["userId"]);
          const workflowType = readString(event.payload["workflowType"]) || "universe";
          const idempotencyKey = readString(event.payload["idempotencyKey"]);
          const explicitJobId = readString(event.payload["jobId"]);
          const targetQueueName: QueueName =
            workflowType === "arc"
              ? QUEUE_NAMES.ARC
              : workflowType === "episode"
                ? QUEUE_NAMES.EPISODE
                : QUEUE_NAMES.UNIVERSE;
          const targetQueue = deps.queues.get(targetQueueName);
          if (!targetQueue) {
            throw new Error(`Target generation queue '${targetQueueName}' unavailable.`);
          }
          if (!runId || !userId || !idempotencyKey) {
            throw new Error("GENERATION_DISPATCH_REQUESTED event missing required payload fields.");
          }
          await targetQueue.add(
            "start",
            {
              runId,
              userId,
              workflowType,
              idempotencyKey,
            },
            {
              jobId: explicitJobId || buildGenerationJobId(runId, "start"),
            },
          );
          await deps.outboxService.completeEvent(event.id);
          processed += 1;
        } else {
          await deps.outboxService.completeEvent(event.id);
          processed += 1;
        }
      } catch (err) {
        await deps.outboxService.failOrScheduleRetry(event, err);
        retried += 1;
        deps.logger.warn(
          { outboxEventId: event.id, eventType: event.eventType },
          "outbox_event_retry_scheduled",
        );
      }
    }

    return { claimed: events.length, processed, retried };
  };
}

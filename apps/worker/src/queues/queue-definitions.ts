import { Queue, type ConnectionOptions } from "bullmq";
import type { Redis } from "ioredis";
import type { QueueName } from "@story-engine/contracts";
import { QUEUE_NAMES, computeExponentialBackoffWithJitterMs } from "@story-engine/shared";

export function asBullConnection(redis: Redis): ConnectionOptions {
  return redis;
}

export const WORKER_BACKOFF_SETTINGS = {
  backoffStrategy: (attemptsMade: number) =>
    computeExponentialBackoffWithJitterMs(attemptsMade, 1500, 60_000),
};

export function createWorkerQueues(connection: Redis): Map<QueueName, Queue> {
  const names: QueueName[] = [
    QUEUE_NAMES.UNIVERSE,
    QUEUE_NAMES.ARC,
    QUEUE_NAMES.EPISODE,
    QUEUE_NAMES.MEMORY,
    QUEUE_NAMES.TTS,
    QUEUE_NAMES.OUTBOX,
    QUEUE_NAMES.CREATION,
  ];
  return new Map(
    names.map((name) => [
      name,
      new Queue(name, {
        connection: asBullConnection(connection),
        defaultJobOptions: {
          attempts: 4,
          backoff: { type: "exponential-jitter", delay: 1500 },
          removeOnComplete: 200,
          removeOnFail: 200,
        },
      }),
    ]),
  );
}

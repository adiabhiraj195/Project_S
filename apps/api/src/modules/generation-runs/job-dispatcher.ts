import { Queue, type ConnectionOptions } from "bullmq";
import type { Redis } from "ioredis";
import type {
  CreationOrchestrationJobPayload,
  GenerationJobPayload,
  QueueName,
  WorkflowType,
} from "@story-engine/contracts";
import {
  buildCreationJobId,
  buildGenerationJobId,
  QUEUE_NAMES,
  queueNameForWorkflow,
} from "@story-engine/shared";

export interface SafeJobStatus {
  jobId: string;
  queue: QueueName;
  state: string;
  attemptsMade: number;
  failedReason?: string;
}

export interface JobDispatcher {
  enqueueGenerationJob(
    payload: GenerationJobPayload,
    options?: { jobName?: "start" | "resume" | "convert"; resumeData?: Record<string, unknown> },
  ): Promise<{ jobId: string; queue: QueueName }>;
  enqueueCreationJob?(
    payload: CreationOrchestrationJobPayload,
  ): Promise<{ jobId: string; queue: QueueName }>;
  enqueueOutboxTrigger(): Promise<void>;
  getSafeJobStatus(queue: QueueName, jobId: string): Promise<SafeJobStatus | null>;
  close(): Promise<void>;
}

export class BullMqJobDispatcher implements JobDispatcher {
  private readonly queues: Map<QueueName, Queue>;

  constructor(connection: Redis) {
    const queueNames: QueueName[] = [
      QUEUE_NAMES.UNIVERSE,
      QUEUE_NAMES.ARC,
      QUEUE_NAMES.EPISODE,
      QUEUE_NAMES.MEMORY,
      QUEUE_NAMES.OUTBOX,
      QUEUE_NAMES.CREATION,
    ];
    this.queues = new Map(
      queueNames.map((name) => [
        name,
        new Queue(name, {
          connection: connection as ConnectionOptions,
          defaultJobOptions: {
            attempts: 4,
            backoff: {
              type: "exponential-jitter",
              delay: 1500,
            },
            removeOnComplete: 200,
            removeOnFail: 200,
          },
        }),
      ]),
    );
  }

  private getQueue(name: QueueName): Queue {
    const q = this.queues.get(name);
    if (!q) {
      throw new Error(`Queue '${name}' is not configured.`);
    }
    return q;
  }

  async enqueueGenerationJob(
    payload: GenerationJobPayload,
    options?: { jobName?: "start" | "resume" | "convert"; resumeData?: Record<string, unknown> },
  ): Promise<{ jobId: string; queue: QueueName }> {
    const queueName = queueNameForWorkflow(payload.workflowType);
    const queue = this.getQueue(queueName);
    const action = options?.jobName ?? "start";
    const jobId = buildGenerationJobId(payload.runId, action);

    const jobData =
      options?.resumeData !== undefined ? { ...payload, resumeData: options.resumeData } : payload;

    const job = await queue.add(action, jobData, { jobId });
    return {
      jobId: job.id ?? jobId,
      queue: queueName,
    };
  }

  async enqueueCreationJob(
    payload: CreationOrchestrationJobPayload,
  ): Promise<{ jobId: string; queue: QueueName }> {
    const queue = this.getQueue(QUEUE_NAMES.CREATION);
    const keyPart = (payload.messageId ?? payload.idempotencyKey).replace(/[^a-zA-Z0-9_-]/g, "-");
    const jobId = buildCreationJobId(payload.sessionId, keyPart);
    const job = await queue.add(payload.action, payload, { jobId });
    return {
      jobId: job.id ?? jobId,
      queue: QUEUE_NAMES.CREATION,
    };
  }

  async enqueueOutboxTrigger(): Promise<void> {
    const queue = this.getQueue(QUEUE_NAMES.OUTBOX);
    await queue.add(
      "process-outbox",
      {
        triggeredAt: new Date().toISOString(),
        batchSize: 25,
      },
      {
        jobId: `outbox-trigger-${Math.floor(Date.now() / 1000)}`,
      },
    );
  }

  async getSafeJobStatus(queueName: QueueName, jobId: string): Promise<SafeJobStatus | null> {
    const queue = this.getQueue(queueName);
    const job = await queue.getJob(jobId);
    if (!job) return null;
    const state = await job.getState();
    return {
      jobId: job.id ?? jobId,
      queue: queueName,
      state,
      attemptsMade: job.attemptsMade,
      ...(job.failedReason ? { failedReason: "Job execution encountered an error." } : {}),
    };
  }

  async close(): Promise<void> {
    await Promise.allSettled(Array.from(this.queues.values()).map((q) => q.close()));
  }
}

export function inferRunIdFromJobId(jobId: string): string | null {
  const match = /^run-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(jobId);
  return match?.[1] ?? null;
}

export function inferWorkflowFromQueue(queue: QueueName): WorkflowType | null {
  switch (queue) {
    case QUEUE_NAMES.UNIVERSE:
      return "universe";
    case QUEUE_NAMES.ARC:
      return "arc";
    case QUEUE_NAMES.EPISODE:
      return "episode";
    default:
      return null;
  }
}

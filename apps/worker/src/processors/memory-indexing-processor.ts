import { UnrecoverableError, type Job } from "bullmq";
import { withLangSmithTrace } from "@story-engine/ai";
import {
  memoryIndexingJobPayloadSchema,
  type MemoryIndexingJobPayload,
} from "@story-engine/contracts";
import type { AppLogger } from "@story-engine/shared";

export interface MemoryIndexerService {
  indexSource(params: {
    universeId: string;
    sourceType: string;
    sourceId: string;
    sourceVersion: number;
  }): Promise<void>;
}

export function createMemoryIndexingProcessor(deps: {
  indexer?: MemoryIndexerService;
  logger: AppLogger;
}) {
  return async (job: Job<MemoryIndexingJobPayload>) => {
    const parsed = memoryIndexingJobPayloadSchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError("Invalid memory indexing job payload.");
    }
    const payload = parsed.data;
    if (!deps.indexer) {
      deps.logger.debug(
        { sourceType: payload.sourceType, sourceId: payload.sourceId },
        "memory_indexer_not_attached_yet",
      );
      return { skipped: true };
    }
    const indexer = deps.indexer;
    return withLangSmithTrace(
      {
        name: "workflow.memory-indexing",
        runType: "chain",
        tags: ["workflow:memory-indexing", `source:${payload.sourceType}`],
        metadata: {
          universeId: payload.universeId,
          sourceType: payload.sourceType,
          sourceId: payload.sourceId,
          sourceVersion: payload.sourceVersion,
          ...(payload.outboxEventId ? { outboxEventId: payload.outboxEventId } : {}),
        },
        inputs: {
          universeId: payload.universeId,
          sourceType: payload.sourceType,
          sourceId: payload.sourceId,
          sourceVersion: payload.sourceVersion,
        },
      },
      async () => {
        await indexer.indexSource({
          universeId: payload.universeId,
          sourceType: payload.sourceType,
          sourceId: payload.sourceId,
          sourceVersion: payload.sourceVersion,
        });
        return { indexed: true };
      },
    );
  };
}

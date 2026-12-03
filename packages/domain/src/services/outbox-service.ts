import type { OutboxEventEntity, OutboxRepository } from "../repositories.js";

export class OutboxService {
  constructor(
    private readonly outboxRepo: OutboxRepository,
    private readonly maxAttempts = 5,
  ) {}

  async claimBatch(limit = 25): Promise<OutboxEventEntity[]> {
    return this.outboxRepo.claimPending(limit, new Date());
  }

  async completeEvent(id: string): Promise<void> {
    await this.outboxRepo.markProcessed(id);
  }

  async failOrScheduleRetry(event: OutboxEventEntity, error: unknown): Promise<OutboxEventEntity> {
    const message = error instanceof Error ? error.message : String(error);
    const backoffSeconds = Math.min(300, Math.pow(2, event.attempts) * 5);
    const nextAvailableAt = new Date(Date.now() + backoffSeconds * 1000);
    return this.outboxRepo.scheduleRetry(event.id, message, nextAvailableAt, this.maxAttempts);
  }
}

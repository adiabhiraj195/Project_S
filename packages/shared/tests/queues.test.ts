import { describe, expect, it } from "vitest";
import {
  QUEUE_NAMES,
  buildGenerationJobId,
  computeExponentialBackoffWithJitterMs,
  queueNameForWorkflow,
} from "../src/index.js";

describe("queue helpers and backoff", () => {
  it("maps workflow types to expected queue names", () => {
    expect(queueNameForWorkflow("universe")).toBe(QUEUE_NAMES.UNIVERSE);
    expect(queueNameForWorkflow("arc")).toBe(QUEUE_NAMES.ARC);
    expect(queueNameForWorkflow("episode")).toBe(QUEUE_NAMES.EPISODE);
  });

  it("builds deterministic start job IDs and jittered exponential backoffs", () => {
    expect(buildGenerationJobId("abc-123", "start")).toBe("run-abc-123");
    expect(buildGenerationJobId("abc-123", "resume")).toMatch(/^run-abc-123-resume-\d+$/);

    const low = computeExponentialBackoffWithJitterMs(1, 1000, 10_000, () => 0);
    const high = computeExponentialBackoffWithJitterMs(1, 1000, 10_000, () => 1);
    expect(low).toBe(750);
    expect(high).toBe(1250);

    const capped = computeExponentialBackoffWithJitterMs(10, 1000, 10_000, () => 0.5);
    expect(capped).toBe(10_000);
  });
});

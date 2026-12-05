"use client";

import { useEffect, useRef, useState } from "react";
import { apiClient } from "../lib/api-client";
import type { GenerationRunDto } from "../lib/types";
import { ActivityIcon, AlertTriangleIcon } from "./Icons";
import { RunStatusBadge } from "./StatusBadge";

const TERMINAL_STATUSES = new Set([
  "awaiting_review",
  "approved",
  "rejected",
  "failed",
  "cancelled",
]);

const CONVERSION_STAGE_LABELS: Record<string, string> = {
  validateConversionRequest: "Queued",
  loadConversionContext: "Queued",
  extractSourceStoryCanon: "Generating",
  convertToTargetFormat: "Generating",
  validateStoryPreservation: "Validating",
  validateTargetFormat: "Validating",
  evaluateConvertedVersion: "Evaluating",
  reviseConvertedVersion: "Generating",
  persistConvertedVersion: "Completed",
  awaitConversionReview: "Completed",
  approveConvertedVersion: "Completed",
  rejectConvertedVersion: "Completed",
};

function formatStageDisplay(run: GenerationRunDto): string {
  if (run.workflowType === "episode_format_conversion") {
    if (run.status === "failed") return "Failed";
    if (run.status === "queued") return "Queued";
    if (run.currentNode && CONVERSION_STAGE_LABELS[run.currentNode]) {
      return `${CONVERSION_STAGE_LABELS[run.currentNode]} (${run.currentNode})`;
    }
    if (run.status === "awaiting_review" || run.status === "approved") {
      return "Completed";
    }
    return "Generating";
  }
  return run.currentNode ?? "queued";
}

export function GenerationRunTracker({
  runId,
  initialRun,
  onStatusChange,
}: {
  runId: string;
  initialRun?: GenerationRunDto | null;
  onStatusChange?: (run: GenerationRunDto) => void;
}) {
  const [run, setRun] = useState<GenerationRunDto | null>(initialRun ?? null);
  const [error, setError] = useState<string | null>(null);

  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const lastSnapshotRef = useRef<string | null>(
    initialRun
      ? `${initialRun.status}:${initialRun.currentNode ?? ""}:${initialRun.updatedAt}`
      : null,
  );

  useEffect(() => {
    let active = true;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let eventSource: EventSource | null = null;

    const fetchLatest = async () => {
      try {
        const latest = await apiClient.getGenerationRun(runId);
        if (!active) return;
        setRun(latest);

        const signature = `${latest.status}:${latest.currentNode ?? ""}:${latest.updatedAt}`;
        if (signature !== lastSnapshotRef.current) {
          lastSnapshotRef.current = signature;
          onStatusChangeRef.current?.(latest);
        }

        if (TERMINAL_STATUSES.has(latest.status) && pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load run status.");
      }
    };

    void fetchLatest();

    try {
      eventSource = new EventSource(apiClient.streamRunEventsUrl(runId), {
        withCredentials: true,
      });
      eventSource.addEventListener("run-status", () => {
        void fetchLatest();
      });
      eventSource.onerror = () => {
        eventSource?.close();
        eventSource = null;
      };
    } catch {
      // Fallback gracefully to interval polling
    }

    pollTimer = setInterval(() => {
      void fetchLatest();
    }, 1200);

    return () => {
      active = false;
      if (eventSource) eventSource.close();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [runId]);

  if (error) {
    return (
      <div
        role="alert"
        className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-950/40 p-4 text-sm text-rose-200"
      >
        <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
        <span>{error}</span>
      </div>
    );
  }

  if (!run) {
    return (
      <div className="studio-card rounded-xl p-4 text-sm text-slate-300">
        Loading workflow execution state…
      </div>
    );
  }

  const isWorking =
    run.status === "queued" || run.status === "running" || run.status === "revising";

  return (
    <section
      aria-live="polite"
      aria-label="Workflow Progress"
      className="studio-card rounded-xl p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 rounded-lg border border-borderSubtle bg-surfaceElevated p-2 text-accent">
            <ActivityIcon className="h-4 w-4" />
          </span>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              {run.workflowType === "episode_format_conversion"
                ? "Format Conversion"
                : `${run.workflowType} generation`}{" "}
              · {run.id.slice(0, 8)}
            </p>
            <p className="mt-1 text-sm font-medium text-white">
              Current stage:{" "}
              <code className="rounded-md border border-borderSubtle bg-canvas px-2 py-0.5 font-mono text-xs text-amber-300">
                {formatStageDisplay(run)}
              </code>
            </p>
          </div>
        </div>
        <RunStatusBadge status={run.status} />
      </div>

      {isWorking && (
        <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-canvas">
          <div className="h-full w-2/3 animate-pulse rounded-full bg-gradient-to-r from-sky-400 to-accent" />
        </div>
      )}

      {run.status === "failed" && run.error?.message && (
        <p
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/40 p-3 text-sm text-rose-200"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span>Error: {run.error.message}</span>
        </p>
      )}
    </section>
  );
}

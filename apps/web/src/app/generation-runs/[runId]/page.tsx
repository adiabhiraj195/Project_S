"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AppShell } from "../../../components/AppShell";
import { useRequireAuth } from "../../../components/AuthProvider";
import { Breadcrumbs } from "../../../components/Breadcrumbs";
import { GenerationRunTracker } from "../../../components/GenerationRunTracker";
import { RunStatusBadge } from "../../../components/StatusBadge";
import { ApiClientError, apiClient } from "../../../lib/api-client";
import type { GenerationRunDto } from "../../../lib/types";

export default function GenerationRunDetailPage() {
  const { user, loading: authLoading } = useRequireAuth();
  const params = useParams<{ runId: string }>();
  const runId = params.runId;

  const [run, setRun] = useState<GenerationRunDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadRun = useCallback(async () => {
    if (!runId) return;
    setError(null);
    try {
      const data = await apiClient.getGenerationRun(runId);
      setRun(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load generation run.");
    } finally {
      setLoading(false);
    }
  }, [runId]);

  useEffect(() => {
    if (!user || !runId) return;
    void loadRun();
  }, [user, runId, loadRun]);

  if (authLoading || loading) {
    return (
      <AppShell>
        <p className="text-sm text-slate-300">Loading generation run telemetry…</p>
      </AppShell>
    );
  }

  if (!run) {
    return (
      <AppShell>
        <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/60 p-6">
          <h1 className="text-lg font-semibold text-white">Generation run unavailable</h1>
          <p className="mt-1 text-sm text-rose-200">{error ?? "Run not found or unauthorized."}</p>
          <Link href="/dashboard" className="mt-4 inline-block text-sm text-accent hover:underline">
            ← Return to Dashboard
          </Link>
        </div>
      </AppShell>
    );
  }

  const targetVersionId =
    typeof run.input["targetVersionId"] === "string" ? run.input["targetVersionId"] : undefined;

  const destinationHref =
    run.workflowType === "episode_format_conversion" && run.episodeId
      ? targetVersionId
        ? `/episodes/${run.episodeId}/review?versionId=${targetVersionId}`
        : `/episodes/${run.episodeId}/review?tab=versions`
      : run.workflowType === "episode" && run.episodeId
        ? `/episodes/${run.episodeId}/review`
        : run.workflowType === "arc" && run.storyArcId
          ? `/universes/${run.universeId}/arcs/${run.storyArcId}`
          : `/universes/${run.universeId}`;

  return (
    <AppShell>
      <Breadcrumbs
        items={[
          { label: "Studio Dashboard", href: "/dashboard" },
          { label: "Workflow Runs", href: "/dashboard?view=runs" },
          { label: `Run ${run.id.slice(0, 8)}` },
        ]}
      />

      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-borderSubtle pb-5">
          <div>
            <h1 className="text-2xl font-semibold text-white">
              Generation Run · <span className="font-mono text-lg">{run.id.slice(0, 8)}</span>
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Workflow: <span className="capitalize text-slate-200">{run.workflowType}</span> ·
              Prompt version: {run.promptVersion} · Thread: <code>{run.threadId}</code>
            </p>
          </div>
          <RunStatusBadge status={run.status} />
        </div>

        <GenerationRunTracker
          runId={run.id}
          initialRun={run}
          onStatusChange={(next) => setRun(next)}
        />

        <div className="flex flex-wrap gap-3">
          <Link
            href={destinationHref}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-accentHover"
          >
            {run.workflowType === "episode_format_conversion"
              ? "Open Converted Version Review →"
              : run.workflowType === "episode"
                ? "Open Episode Review Studio →"
                : "Open Workspace →"}
          </Link>
          {run.episodeId && run.status === "approved" && (
            <Link
              href={`/episodes/${run.episodeId}`}
              className="rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-4 py-2 text-sm font-semibold text-emerald-200 hover:bg-emerald-950/70"
            >
              Read &amp; Listen →
            </Link>
          )}
        </div>

        <section
          aria-labelledby="run-metadata-heading"
          className="grid gap-4 text-sm md:grid-cols-2"
        >
          <div className="studio-card rounded-2xl p-5">
            <h2 id="run-metadata-heading" className="font-semibold text-white">
              Execution Context &amp; Usage
            </h2>
            <dl className="mt-4 space-y-2 text-xs text-slate-300">
              <div className="flex justify-between gap-4 border-b border-borderSubtle/60 pb-1.5">
                <dt className="text-slate-400">Created</dt>
                <dd>{new Date(run.createdAt).toLocaleString()}</dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-borderSubtle/60 pb-1.5">
                <dt className="text-slate-400">Started</dt>
                <dd>{run.startedAt ? new Date(run.startedAt).toLocaleString() : "Pending"}</dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-borderSubtle/60 pb-1.5">
                <dt className="text-slate-400">Completed</dt>
                <dd>{run.completedAt ? new Date(run.completedAt).toLocaleString() : "Active"}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-400">Token Usage</dt>
                <dd className="font-mono">
                  {run.usage ? JSON.stringify(run.usage) : "Unavailable"}
                </dd>
              </div>
            </dl>
          </div>

          <div className="studio-card rounded-2xl p-5">
            <h2 className="font-semibold text-white">Latest Result Envelope</h2>
            <pre className="mt-3 max-h-64 overflow-auto rounded-lg border border-borderSubtle bg-canvas p-3 font-mono text-xs text-slate-300">
              {JSON.stringify(run.result ?? run.input, null, 2)}
            </pre>
          </div>
        </section>
      </div>
    </AppShell>
  );
}

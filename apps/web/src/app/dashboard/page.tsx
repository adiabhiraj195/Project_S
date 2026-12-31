"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { AppShell } from "../../components/AppShell";
import { useRequireAuth } from "../../components/AuthProvider";
import {
  ActivityIcon,
  AlertTriangleIcon,
  ChevronRightIcon,
  GlobeIcon,
  HeadphonesIcon,
  SearchIcon,
  SparklesIcon,
} from "../../components/Icons";
import {
  RunStatusBadge,
  EpisodeStatusBadge,
  UniverseStatusBadge,
} from "../../components/StatusBadge";
import { ApiClientError, apiClient } from "../../lib/api-client";
import { useUrlSearchParamState } from "../../lib/use-url-search-param-state";
import type { EpisodeSummaryDto, GenerationRunDto, UniverseDto } from "../../lib/types";

type DashboardView = "all" | "universes" | "episodes" | "runs";

const resolveDashboardView = (raw: string | null): DashboardView =>
  raw === "universes" || raw === "episodes" || raw === "runs" ? raw : "all";

function DashboardContent() {
  const { user, loading: authLoading } = useRequireAuth();
  const [activeView, setActiveView] = useUrlSearchParamState<DashboardView>(
    "view",
    resolveDashboardView,
  );

  const [universes, setUniverses] = useState<UniverseDto[]>([]);
  const [runs, setRuns] = useState<GenerationRunDto[]>([]);
  const [recentEpisodes, setRecentEpisodes] = useState<EpisodeSummaryDto[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "approved" | "draft">("all");
  const [loadingData, setLoadingData] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    const isAborted = () => controller.signal.aborted;
    const loadDashboard = async () => {
      setLoadingData(true);
      setError(null);
      try {
        const [{ items: universeList }, runList] = await Promise.all([
          apiClient.listUniverses(30),
          apiClient.listGenerationRuns({ limit: 15 }),
        ]);
        if (isAborted()) return;
        setUniverses(universeList);
        setRuns(runList);

        const episodeBatches = await Promise.all(
          universeList.slice(0, 8).map((u) => apiClient.listEpisodes(u.id, 6).catch(() => [])),
        );
        if (isAborted()) return;
        setRecentEpisodes(episodeBatches.flat().slice(0, 16));
      } catch (err) {
        if (isAborted()) return;
        setError(
          err instanceof ApiClientError ? err.message : "Failed to load dashboard workspaces.",
        );
      } finally {
        if (!isAborted()) setLoadingData(false);
      }
    };
    void loadDashboard();
    return () => {
      controller.abort();
    };
  }, [user]);

  const setView = (view: DashboardView) => {
    setActiveView(view, view === "all" ? "/dashboard" : `/dashboard?view=${view}`);
  };

  const universeNameMap = useMemo(() => new Map(universes.map((u) => [u.id, u.name])), [universes]);

  const filteredUniverses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return universes.filter((u) => {
      if (statusFilter !== "all" && u.status !== statusFilter) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.genre.toLowerCase().includes(q) ||
        u.description.toLowerCase().includes(q)
      );
    });
  }, [universes, searchQuery, statusFilter]);

  const filteredEpisodes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return recentEpisodes;
    return recentEpisodes.filter(
      (ep) =>
        ep.title.toLowerCase().includes(q) ||
        ep.synopsis.toLowerCase().includes(q) ||
        ep.format.toLowerCase().includes(q),
    );
  }, [recentEpisodes, searchQuery]);

  const approvedCount = universes.filter((u) => u.status === "approved").length;
  const publishedCount = recentEpisodes.filter((ep) => ep.status === "published").length;
  const activeOrReviewRuns = runs.filter(
    (r) =>
      r.status === "queued" ||
      r.status === "running" ||
      r.status === "revising" ||
      r.status === "awaiting_review",
  ).length;

  const viewTabs: Array<{ id: DashboardView; label: string }> = [
    { id: "all", label: "All Studio" },
    { id: "universes", label: `Universes (${universes.length})` },
    { id: "episodes", label: `Episodes (${recentEpisodes.length})` },
    { id: "runs", label: `Workflow Runs (${runs.length})` },
  ];

  return (
    <AppShell>
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-borderSubtle pb-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">
            Creative Command Center
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Studio Dashboard
          </h1>
          <p className="mt-1.5 text-sm text-slate-300">
            Manage canonical universes, inspect AI generation workflows, and jump into episode
            production.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/studio"
            className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-sm transition hover:bg-accentHover"
          >
            <SparklesIcon className="h-4 w-4" />
            <span>Story Creation Studio</span>
          </Link>
          <Link
            href="/universes/new"
            className="inline-flex items-center gap-2 rounded-lg border border-borderStrong bg-surfaceElevated px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:border-accent hover:text-accent"
          >
            + Create Universe
          </Link>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-6 flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-950/60 p-4 text-sm text-rose-200"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span>{error}</span>
        </div>
      )}

      {authLoading || loadingData ? (
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-24 animate-pulse rounded-xl border border-borderSubtle bg-surface"
            />
          ))}
        </div>
      ) : (
        <div className="mt-6 space-y-8">
          {/* Quick Metric Cards */}
          <section aria-label="Studio summary" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <button
              type="button"
              onClick={() => setView("universes")}
              className="studio-card group rounded-xl p-4 text-left transition hover:border-borderStrong"
            >
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Total Universes</span>
                <GlobeIcon className="h-4 w-4 text-accent" />
              </div>
              <p className="mt-2 text-2xl font-semibold text-white">{universes.length}</p>
              <p className="mt-0.5 text-xs text-emerald-300">{approvedCount} canonical approved</p>
            </button>

            <button
              type="button"
              onClick={() => setView("episodes")}
              className="studio-card group rounded-xl p-4 text-left transition hover:border-borderStrong"
            >
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Recent Episodes</span>
                <HeadphonesIcon className="h-4 w-4 text-accent" />
              </div>
              <p className="mt-2 text-2xl font-semibold text-white">{recentEpisodes.length}</p>
              <p className="mt-0.5 text-xs text-slate-300">{publishedCount} published</p>
            </button>

            <button
              type="button"
              onClick={() => setView("runs")}
              className="studio-card group rounded-xl p-4 text-left transition hover:border-borderStrong"
            >
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Workflow Runs</span>
                <ActivityIcon className="h-4 w-4 text-sky-400" />
              </div>
              <p className="mt-2 text-2xl font-semibold text-white">{runs.length}</p>
              <p className="mt-0.5 text-xs text-amber-200">
                {activeOrReviewRuns} active or awaiting review
              </p>
            </button>

            <div className="rounded-xl border border-borderSubtle bg-surface p-4">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Production Flow</span>
                <SparklesIcon className="h-4 w-4 text-accent" />
              </div>
              <ol className="mt-2 space-y-1 text-xs text-slate-300">
                <li>1. Create &amp; Approve Universe</li>
                <li>2. Plan &amp; Approve Story Arc</li>
                <li>3. Draft, Review &amp; Publish Episode</li>
              </ol>
            </div>
          </section>

          {/* Section View Bar & Search */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-borderSubtle bg-surface/80 p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {viewTabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={activeView === item.id}
                  onClick={() => setView(item.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeView === item.id
                      ? "bg-accent text-slate-950"
                      : "text-slate-300 hover:bg-surfaceElevated hover:text-white"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  aria-label="Filter universes and episodes"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search title or genre…"
                  className="w-52 rounded-lg border border-borderSubtle bg-canvas py-1.5 pl-8 pr-3 text-xs text-white placeholder-slate-500 focus:border-accent"
                />
              </div>
              {(activeView === "all" || activeView === "universes") && (
                <select
                  aria-label="Filter universes by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as "all" | "approved" | "draft")}
                  className="rounded-lg border border-borderSubtle bg-canvas px-2.5 py-1.5 text-xs text-slate-200 focus:border-accent"
                >
                  <option value="all">All statuses</option>
                  <option value="approved">Canonical Approved</option>
                  <option value="draft">Drafts</option>
                </select>
              )}
            </div>
          </div>

          {/* Universes Section */}
          {(activeView === "all" || activeView === "universes") && (
            <section aria-labelledby="universes-heading">
              <div className="mb-4 flex items-center justify-between">
                <h2 id="universes-heading" className="text-lg font-semibold text-white">
                  Universes ({filteredUniverses.length})
                </h2>
              </div>

              {universes.length === 0 ? (
                <div className="studio-card rounded-2xl border-dashed p-10 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-accent/30 bg-accent/10 text-accent">
                    <GlobeIcon className="h-6 w-6" />
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-white">
                    No universes created yet
                  </h3>
                  <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-300">
                    Start with a guided AI Universe Architect or craft a manual world bible from
                    scratch.
                  </p>
                  <Link
                    href="/universes/new"
                    className="mt-5 inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-accentHover"
                  >
                    Create Your First Universe
                  </Link>
                </div>
              ) : filteredUniverses.length === 0 ? (
                <div className="rounded-xl border border-borderSubtle bg-surface p-6 text-sm text-slate-400">
                  No universes match your current filter.
                </div>
              ) : (
                <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {filteredUniverses.map((u) => (
                    <article
                      key={u.id}
                      className="studio-card flex flex-col justify-between rounded-xl p-5 transition hover:border-borderStrong"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <UniverseStatusBadge status={u.status} />
                          <span className="rounded bg-surfaceElevated px-2 py-0.5 font-mono text-xs text-slate-300">
                            v{u.currentVersion}
                          </span>
                        </div>
                        <h3 className="mt-3.5 text-base font-semibold text-white">
                          <Link href={`/universes/${u.id}`} className="hover:text-accent">
                            {u.name}
                          </Link>
                        </h3>
                        <p className="mt-1 text-xs font-medium text-slate-400">
                          {u.genre} · {u.tone}
                        </p>
                        <p className="mt-2.5 line-clamp-3 text-sm text-slate-300">
                          {u.description}
                        </p>
                      </div>

                      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-borderSubtle pt-3 text-xs">
                        <span className="text-slate-400">
                          {u.isSample ? "Sample Seed" : "Owned"}
                        </span>
                        <div className="flex items-center gap-3">
                          {u.status === "approved" && (
                            <Link
                              href={`/universes/${u.id}/episodes/new`}
                              className="font-medium text-slate-300 hover:text-white"
                            >
                              + Episode
                            </Link>
                          )}
                          <Link
                            href={`/universes/${u.id}`}
                            className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
                          >
                            <span>Open Workspace</span>
                            <ChevronRightIcon className="h-3.5 w-3.5" />
                          </Link>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Episodes Section */}
          {(activeView === "all" || activeView === "episodes") && (
            <section aria-labelledby="episodes-heading">
              <div className="mb-4 flex items-center justify-between">
                <h2 id="episodes-heading" className="text-lg font-semibold text-white">
                  Recent Episodes ({filteredEpisodes.length})
                </h2>
              </div>
              {filteredEpisodes.length === 0 ? (
                <div className="rounded-xl border border-borderSubtle bg-surface p-6 text-sm text-slate-400">
                  No episodes drafted or published yet. Open an approved universe workspace to
                  begin.
                </div>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {filteredEpisodes.map((ep) => (
                    <article
                      key={ep.id}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-borderSubtle bg-surface p-4 transition hover:border-borderStrong sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <EpisodeStatusBadge status={ep.status} />
                          <span className="font-mono text-xs text-slate-400">
                            {ep.format} · {ep.durationMinutes}m
                          </span>
                        </div>
                        <h3 className="mt-2 truncate font-semibold text-white">{ep.title}</h3>
                        <p className="mt-0.5 text-xs text-slate-400">
                          {universeNameMap.get(ep.universeId) ?? "Universe"}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Link
                          href={
                            ep.status === "published"
                              ? `/episodes/${ep.id}`
                              : `/episodes/${ep.id}/review`
                          }
                          className="rounded-lg border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent transition hover:bg-accent/20"
                        >
                          {ep.status === "published" ? "Read / Listen →" : "Open Review →"}
                        </Link>
                        <Link
                          href={`/universes/${ep.universeId}`}
                          className="rounded-lg border border-borderSubtle bg-surfaceElevated px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
                        >
                          Universe
                        </Link>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Workflow Runs Section */}
          {(activeView === "all" || activeView === "runs") && (
            <section aria-labelledby="runs-heading">
              <h2 id="runs-heading" className="mb-4 text-lg font-semibold text-white">
                Recent Workflow Runs ({runs.length})
              </h2>
              {runs.length === 0 ? (
                <div className="rounded-xl border border-borderSubtle bg-surface p-6 text-sm text-slate-400">
                  No generation workflows executed yet.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-borderSubtle bg-surface">
                  <table className="w-full text-left text-sm">
                    <caption className="sr-only">Recent AI generation workflow runs</caption>
                    <thead className="border-b border-borderSubtle bg-surfaceElevated text-xs uppercase tracking-wider text-slate-400">
                      <tr>
                        <th scope="col" className="px-4 py-3">
                          Workflow
                        </th>
                        <th scope="col" className="px-4 py-3">
                          Status
                        </th>
                        <th scope="col" className="px-4 py-3">
                          Stage
                        </th>
                        <th scope="col" className="px-4 py-3">
                          Universe
                        </th>
                        <th scope="col" className="px-4 py-3 text-right">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-borderSubtle">
                      {runs.map((run) => (
                        <tr key={run.id} className="transition hover:bg-surfaceElevated/50">
                          <td className="px-4 py-3 font-medium capitalize text-white">
                            {run.workflowType}
                          </td>
                          <td className="px-4 py-3">
                            <RunStatusBadge status={run.status} />
                          </td>
                          <td className="px-4 py-3">
                            <code className="rounded bg-canvas px-2 py-0.5 font-mono text-xs text-slate-300">
                              {run.currentNode ?? "queued"}
                            </code>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-300">
                            {universeNameMap.get(run.universeId) ?? run.universeId.slice(0, 8)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex justify-end gap-3 text-xs">
                              <Link
                                href={`/generation-runs/${run.id}`}
                                className="font-medium text-slate-300 hover:text-white"
                              >
                                Run Log
                              </Link>
                              <Link
                                href={`/universes/${run.universeId}`}
                                className="font-semibold text-accent hover:underline"
                              >
                                View Universe
                              </Link>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </AppShell>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <p className="text-sm text-slate-300">Loading your studio…</p>
        </AppShell>
      }
    >
      <DashboardContent />
    </Suspense>
  );
}

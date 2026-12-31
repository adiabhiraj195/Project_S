"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState, type SyntheticEvent } from "react";
import type { OutputFormat } from "@story-engine/contracts";
import { AppShell } from "../../../../../components/AppShell";
import { useRequireAuth } from "../../../../../components/AuthProvider";
import { Breadcrumbs } from "../../../../../components/Breadcrumbs";
import { GenerationRunTracker } from "../../../../../components/GenerationRunTracker";
import {
  AlertTriangleIcon,
  BookOpenIcon,
  CheckCircleIcon,
  GitBranchIcon,
  HeadphonesIcon,
  HistoryIcon,
  UsersIcon,
} from "../../../../../components/Icons";
import { SectionTabs, type SectionTabItem } from "../../../../../components/SectionTabs";
import { ArcStatusBadge } from "../../../../../components/StatusBadge";
import { ArcRoadmapTab } from "../../../../../components/arc/ArcRoadmapTab";
import { RejectDraftDialog } from "../../../../../components/universe/RejectDraftDialog";
import { ApiClientError, apiClient } from "../../../../../lib/api-client";
import { getEpisodeFormatOptions } from "../../../../../lib/episode-formats";
import { useUrlSearchParamState } from "../../../../../lib/use-url-search-param-state";
import type {
  CharacterDto,
  EpisodeDto,
  EpisodeRoadmapItemDto,
  GenerationRunDto,
  NarrativePhaseDto,
  PlotThreadDto,
  StoryArcDto,
  StoryArcVersionDto,
  UniverseDto,
} from "../../../../../lib/types";

type ArcTab = "overview" | "phases" | "journeys" | "roadmap" | "versions";
const VALID_ARC_TABS = new Set<ArcTab>(["overview", "phases", "journeys", "roadmap", "versions"]);

const resolveArcTab = (raw: string | null): ArcTab =>
  raw && VALID_ARC_TABS.has(raw as ArcTab) ? (raw as ArcTab) : "overview";

function StoryArcWorkspaceContent() {
  const { user, loading: authLoading } = useRequireAuth();
  const params = useParams<{ universeId: string; arcId: string }>();
  const universeId = params.universeId;
  const arcId = params.arcId;

  const [tab, setTab] = useUrlSearchParamState<ArcTab>("tab", resolveArcTab);

  const handleSelectTab = (nextTab: ArcTab) => {
    setTab(nextTab, `/universes/${universeId}/arcs/${arcId}?tab=${nextTab}`);
  };

  const [universe, setUniverse] = useState<UniverseDto | null>(null);
  const [arc, setArc] = useState<StoryArcDto | null>(null);
  const [phases, setPhases] = useState<NarrativePhaseDto[]>([]);
  const [roadmap, setRoadmap] = useState<EpisodeRoadmapItemDto[]>([]);
  const [plotThreads, setPlotThreads] = useState<PlotThreadDto[]>([]);
  const [versions, setVersions] = useState<StoryArcVersionDto[]>([]);
  const [characters, setCharacters] = useState<CharacterDto[]>([]);
  const [episodes, setEpisodes] = useState<EpisodeDto[]>([]);
  const [runs, setRuns] = useState<GenerationRunDto[]>([]);

  const [editName, setEditName] = useState("");
  const [editSynopsis, setEditSynopsis] = useState("");
  const [autoEnabled, setAutoEnabled] = useState(false);
  const [autoFormat, setAutoFormat] = useState<OutputFormat | "">("");
  const [autoDuration, setAutoDuration] = useState<number | "">("");
  const [autoMaxPending, setAutoMaxPending] = useState(1);
  const [changeSummary, setChangeSummary] = useState("");
  const [expandedVersionId, setExpandedVersionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const loadArcWorkspace = useCallback(async () => {
    if (!universeId || !arcId) return;
    setError(null);
    try {
      const [u, a, ph, rm, pt, ver, chars, epList, runList] = await Promise.all([
        apiClient.getUniverse(universeId),
        apiClient.getStoryArc(arcId),
        apiClient.listArcPhases(arcId),
        apiClient.getArcRoadmap(arcId),
        apiClient.listArcPlotThreads(arcId),
        apiClient.listArcVersions(arcId),
        apiClient.listCharacters(universeId),
        apiClient.listEpisodes(universeId, 50, arcId),
        apiClient.listGenerationRuns({ universeId, limit: 15 }),
      ]);
      setUniverse(u);
      setArc(a);
      setEditName(a.name);
      setEditSynopsis(a.synopsis);
      setAutoEnabled(a.autoGenerationConfig.enabled);
      setAutoFormat(a.autoGenerationConfig.defaultFormat ?? "");
      setAutoDuration(a.autoGenerationConfig.defaultDurationMinutes ?? "");
      setAutoMaxPending(a.autoGenerationConfig.maxPendingDrafts);
      setPhases(ph);
      setRoadmap(rm);
      setPlotThreads(pt);
      setVersions(ver);
      setCharacters(chars);
      setEpisodes(epList);
      setRuns(runList.filter((r) => r.storyArcId === arcId));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load story arc workspace.");
    } finally {
      setLoading(false);
    }
  }, [universeId, arcId]);

  useEffect(() => {
    if (!user || !universeId || !arcId) return;
    void loadArcWorkspace();
  }, [user, universeId, arcId, loadArcWorkspace]);

  const activeRun = useMemo(
    () =>
      runs.find(
        (r) =>
          r.workflowType === "arc" &&
          (r.status === "queued" ||
            r.status === "running" ||
            r.status === "revising" ||
            r.status === "awaiting_review"),
      ) ?? null,
    [runs],
  );

  const awaitingReviewRun = activeRun?.status === "awaiting_review" ? activeRun : null;
  const draftPlan = awaitingReviewRun?.result?.draftPlan ?? arc?.plan;
  const validationIssues = awaitingReviewRun?.result?.validationIssues ?? [];
  const charNameMap = new Map(characters.map((c) => [c.id, c.name]));

  const handleSaveOverview = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!arc) return;
    setBusy(true);
    setError(null);
    setBanner(null);
    try {
      const updated = await apiClient.updateStoryArc(arc.id, {
        name: editName.trim(),
        synopsis: editSynopsis.trim(),
        autoGenerationConfig: {
          enabled: autoEnabled,
          approvalPolicy: "review_required",
          defaultFormat: autoFormat || null,
          defaultDurationMinutes: typeof autoDuration === "number" ? autoDuration : null,
          maxPendingDrafts: autoMaxPending,
        },
        expectedVersion: arc.currentVersion,
        ...(changeSummary.trim() ? { changeSummary: changeSummary.trim() } : {}),
      });
      setChangeSummary("");
      setBanner(`Saved story arc version v${updated.currentVersion}.`);
      await loadArcWorkspace();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.message} (${err.code})`
          : "Failed to save story arc.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async () => {
    if (!arc) return;
    setBusy(true);
    setError(null);
    setBanner(null);
    try {
      if (awaitingReviewRun) {
        await apiClient.submitRunReview(awaitingReviewRun.id, {
          draftVersion: arc.currentVersion,
          decision: "approve",
          approvedProposalIds: [],
          rejectedProposalIds: [],
          intentionalWarningNotes: {},
        });
        for (let attempt = 0; attempt < 20; attempt += 1) {
          await new Promise((r) => setTimeout(r, 350));
          const latest = await apiClient.getGenerationRun(awaitingReviewRun.id);
          if (latest.status === "approved" || latest.status === "failed") break;
        }
      } else {
        await apiClient.approveStoryArc(arc.id, arc.currentVersion);
      }
      await loadArcWorkspace();
      setBanner("Story arc promoted to Approved Canon.");
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.message} (${err.code})`
          : "Failed to approve story arc.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async (reason: string) => {
    if (!arc) return;
    setBusy(true);
    setError(null);
    setBanner(null);
    try {
      if (awaitingReviewRun) {
        await apiClient.submitRunReview(awaitingReviewRun.id, {
          draftVersion: arc.currentVersion,
          decision: "reject",
          approvedProposalIds: [],
          rejectedProposalIds: [],
          intentionalWarningNotes: {},
          ...(reason ? { comment: reason } : {}),
        });
        for (let attempt = 0; attempt < 20; attempt += 1) {
          await new Promise((r) => setTimeout(r, 300));
          const latest = await apiClient.getGenerationRun(awaitingReviewRun.id);
          if (latest.status === "rejected" || latest.status === "failed") break;
        }
      } else {
        await apiClient.rejectStoryArc(arc.id, reason || undefined);
      }
      setRejectOpen(false);
      await loadArcWorkspace();
      setBanner("Story arc draft rejected without mutating universe canon.");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to reject story arc draft.");
    } finally {
      setBusy(false);
    }
  };

  if (authLoading || loading) {
    return (
      <AppShell>
        <p className="text-sm text-slate-300">Loading story arc workspace…</p>
      </AppShell>
    );
  }

  if (!arc) {
    return (
      <AppShell>
        <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/60 p-6">
          <h1 className="text-lg font-semibold text-white">Story arc unavailable</h1>
          <p className="mt-1 text-sm text-rose-200">{error ?? "Not found or unauthorized."}</p>
          <Link
            href={`/universes/${universeId}`}
            className="mt-4 inline-block text-sm text-accent hover:underline"
          >
            ← Return to Universe
          </Link>
        </div>
      </AppShell>
    );
  }

  const tabs: Array<SectionTabItem<ArcTab>> = [
    { id: "overview", label: "Arc Overview & Plan", icon: <BookOpenIcon className="h-4 w-4" /> },
    {
      id: "phases",
      label: `Phases & Milestones (${phases.length})`,
      icon: <GitBranchIcon className="h-4 w-4" />,
    },
    {
      id: "journeys",
      label: "Character Journeys & Threads",
      icon: <UsersIcon className="h-4 w-4" />,
    },
    {
      id: "roadmap",
      label: `Episode Roadmap (${roadmap.length})`,
      icon: <HeadphonesIcon className="h-4 w-4" />,
    },
    {
      id: "versions",
      label: `Versions (${versions.length})`,
      icon: <HistoryIcon className="h-4 w-4" />,
    },
  ];

  return (
    <AppShell>
      <Breadcrumbs
        items={[
          { label: "Studio Dashboard", href: "/dashboard" },
          { label: universe?.name ?? "Universe", href: `/universes/${universeId}` },
          { label: arc.name },
        ]}
      />

      <header
        className={`studio-card rounded-2xl p-6 ${
          arc.status === "approved" || arc.status === "active"
            ? "border-emerald-500/35"
            : "border-amber-500/40"
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <ArcStatusBadge status={arc.status} />
              <span className="rounded-md border border-borderSubtle bg-surfaceElevated px-2 py-0.5 font-mono text-xs text-slate-300">
                v{arc.currentVersion}
              </span>
              <span className="text-xs text-slate-400">
                {roadmap.length} roadmap slot(s) · {phases.length} phase(s)
              </span>
            </div>
            <h1 className="mt-3 font-editorial text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              {arc.name}
            </h1>
            <p className="mt-1.5 max-w-3xl text-sm text-slate-300">{arc.synopsis}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(arc.status === "draft" || awaitingReviewRun !== null) && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleApprove()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60"
                >
                  <CheckCircleIcon className="h-4 w-4" />
                  <span>{busy ? "Processing…" : "Approve & Promote Arc"}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setRejectOpen(true)}
                  className="rounded-lg border border-rose-500/50 bg-rose-950/40 px-3 py-2 text-sm font-medium text-rose-200 transition hover:bg-rose-950/70 disabled:opacity-60"
                >
                  Reject Draft
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-950/60 p-3.5 text-sm text-rose-200"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span>{error}</span>
        </div>
      )}

      {banner && (
        <div
          role="status"
          className="mt-4 flex items-start gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-950/50 p-3.5 text-sm text-emerald-200"
        >
          <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
          <span>{banner}</span>
        </div>
      )}

      {activeRun && (
        <div className="mt-4 space-y-3">
          <GenerationRunTracker
            runId={activeRun.id}
            initialRun={activeRun}
            onStatusChange={(next) => {
              setRuns((prev) => [next, ...prev.filter((r) => r.id !== next.id)]);
              if (next.status === "awaiting_review" || next.status === "approved") {
                void loadArcWorkspace();
              }
            }}
          />
          {validationIssues.length > 0 && (
            <section
              aria-label="Validation Findings"
              className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-4 text-sm"
            >
              <h2 className="font-semibold text-amber-200">
                Validation Notes ({validationIssues.length})
              </h2>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-200">
                {validationIssues.map((issue, idx) => (
                  <li key={idx}>
                    {typeof issue === "string"
                      ? issue
                      : `[${issue.severity}] (${issue.section}) ${issue.message}`}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      <SectionTabs
        tabs={tabs}
        activeTab={tab}
        onSelect={handleSelectTab}
        ariaLabel="Story Arc Sections"
        idPrefix="arc-tab"
      />

      <div
        role="tabpanel"
        aria-labelledby={`arc-tab-${tab}`}
        className="studio-card mt-0 rounded-b-2xl rounded-tr-2xl border-t-0 p-6"
      >
        {tab === "overview" && (
          <div className="space-y-6">
            <form onSubmit={(e) => void handleSaveOverview(e)} className="space-y-4">
              <div>
                <label htmlFor="arc-edit-name" className="block text-sm font-medium text-slate-200">
                  Arc Title
                </label>
                <input
                  id="arc-edit-name"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label
                  htmlFor="arc-edit-synopsis"
                  className="block text-sm font-medium text-slate-200"
                >
                  Synopsis
                </label>
                <textarea
                  id="arc-edit-synopsis"
                  required
                  rows={3}
                  value={editSynopsis}
                  onChange={(e) => setEditSynopsis(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
                />
              </div>

              <fieldset className="space-y-3 rounded-xl border border-borderSubtle bg-canvas p-4 text-sm">
                <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Automatic Next-Episode Generation (Human Review Required)
                </legend>
                <label className="flex cursor-pointer items-center gap-2 text-slate-200">
                  <input
                    type="checkbox"
                    checked={autoEnabled}
                    onChange={(e) => setAutoEnabled(e.target.checked)}
                  />
                  <span>
                    Enable automatic draft queuing when a prerequisite episode is published
                  </span>
                </label>
                <div className="grid gap-3 md:grid-cols-3">
                  <div>
                    <label htmlFor="auto-format" className="block text-xs text-slate-400">
                      Default Format
                    </label>
                    <select
                      id="auto-format"
                      value={autoFormat}
                      onChange={(e) => setAutoFormat((e.target.value || "") as OutputFormat | "")}
                      className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="">Ask before generating (Default: Novel-style prose)</option>
                      {getEpisodeFormatOptions(autoFormat || undefined).map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.displayName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="auto-duration" className="block text-xs text-slate-400">
                      Default Duration (min)
                    </label>
                    <input
                      id="auto-duration"
                      type="number"
                      min={1}
                      max={60}
                      placeholder="Undecided"
                      value={autoDuration}
                      onChange={(e) =>
                        setAutoDuration(e.target.value ? Number(e.target.value) : "")
                      }
                      className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-xs text-white placeholder-slate-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="auto-max-pending" className="block text-xs text-slate-400">
                      Max Pending Drafts (1–5)
                    </label>
                    <input
                      id="auto-max-pending"
                      type="number"
                      min={1}
                      max={5}
                      value={autoMaxPending}
                      onChange={(e) => setAutoMaxPending(Number(e.target.value))}
                      className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-xs text-white"
                    />
                  </div>
                </div>
              </fieldset>

              <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-borderSubtle bg-surfaceElevated/50 p-4">
                <div className="min-w-[240px] flex-1">
                  <label
                    htmlFor="arc-change-summary"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Change Summary (optional)
                  </label>
                  <input
                    id="arc-change-summary"
                    value={changeSummary}
                    onChange={(e) => setChangeSummary(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-1.5 text-sm text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-accentHover disabled:opacity-60"
                >
                  Save Arc Changes (v{arc.currentVersion})
                </button>
              </div>
            </form>

            {draftPlan && (
              <section
                aria-labelledby="plan-details-heading"
                className="space-y-4 border-t border-borderSubtle pt-6 text-sm"
              >
                <h2 id="plan-details-heading" className="text-base font-semibold text-white">
                  Narrative Blueprint
                </h2>
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="rounded-xl border border-borderSubtle bg-canvas p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Central Conflict &amp; Stakes
                    </p>
                    <p className="mt-1.5 text-white">{draftPlan.centralConflict ?? "—"}</p>
                    <p className="mt-2 text-xs text-slate-300">Stakes: {draftPlan.stakes ?? "—"}</p>
                  </div>
                  <div className="rounded-xl border border-borderSubtle bg-canvas p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Dramatic Question
                    </p>
                    <p className="mt-1.5 text-white">{draftPlan.mainDramaticQuestion ?? "—"}</p>
                    <p className="mt-2 text-xs text-slate-300">
                      Theme: {draftPlan.theme ?? "—"} · Tone: {draftPlan.tone ?? "—"}
                    </p>
                  </div>
                </div>
                <div className="grid gap-3 md:grid-cols-3">
                  <div className="rounded-xl border border-borderSubtle bg-canvas p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-accent">
                      Beginning State
                    </p>
                    <p className="mt-1.5 text-slate-300">{draftPlan.beginningState ?? "—"}</p>
                  </div>
                  <div className="rounded-xl border border-borderSubtle bg-canvas p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-accent">
                      Middle Turn
                    </p>
                    <p className="mt-1.5 text-slate-300">{draftPlan.middleState ?? "—"}</p>
                  </div>
                  <div className="rounded-xl border border-borderSubtle bg-canvas p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-accent">
                      Intended Resolution
                    </p>
                    <p className="mt-1.5 text-slate-300">{draftPlan.endState ?? "—"}</p>
                  </div>
                </div>
              </section>
            )}
          </div>
        )}

        {tab === "phases" && (
          <div className="space-y-8 text-sm">
            <section aria-labelledby="phases-list-heading" className="space-y-3">
              <h2 id="phases-list-heading" className="text-base font-semibold text-white">
                Narrative Phases ({phases.length})
              </h2>
              {phases.length === 0 ? (
                <p className="text-slate-400">No phases recorded yet.</p>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {phases.map((p) => (
                    <div key={p.id} className="rounded-xl border border-borderSubtle bg-canvas p-4">
                      <p className="font-mono text-xs font-semibold text-accent">
                        PHASE {p.sequence}
                      </p>
                      <h3 className="mt-1 font-semibold text-white">{p.name}</h3>
                      <p className="mt-1.5 text-slate-300">{p.description}</p>
                      {p.objectives.length > 0 && (
                        <ul className="mt-2.5 list-disc space-y-1 pl-4 text-xs text-slate-400">
                          {p.objectives.map((obj, idx) => (
                            <li key={idx}>{obj}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section aria-labelledby="milestones-list-heading" className="space-y-3">
              <h2 id="milestones-list-heading" className="text-base font-semibold text-white">
                Milestones ({draftPlan?.milestones?.length ?? 0})
              </h2>
              {(draftPlan?.milestones?.length ?? 0) === 0 ? (
                <p className="text-slate-400">No milestones planned yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {draftPlan?.milestones?.map((m, idx) => (
                    <div
                      key={`${m.id}-${idx}`}
                      className="rounded-xl border border-borderSubtle bg-canvas p-4"
                    >
                      <p className="font-semibold text-white">
                        {m.sequence}. {m.title}
                      </p>
                      <p className="mt-1 text-slate-300">{m.description}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {tab === "journeys" && (
          <div className="space-y-8 text-sm">
            <section aria-labelledby="journeys-heading" className="space-y-3">
              <h2 id="journeys-heading" className="text-base font-semibold text-white">
                Character Journeys ({draftPlan?.characterJourneys?.length ?? 0})
              </h2>
              {(draftPlan?.characterJourneys?.length ?? 0) === 0 ? (
                <p className="text-slate-400">No character journeys planned yet.</p>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {draftPlan?.characterJourneys?.map((j, idx) => (
                    <div
                      key={`${j.characterId}-${idx}`}
                      className="rounded-xl border border-borderSubtle bg-canvas p-4"
                    >
                      <h3 className="font-semibold text-white">
                        {charNameMap.get(j.characterId) ?? j.characterId}
                      </h3>
                      <div className="mt-2.5 space-y-2 text-xs">
                        <p className="rounded bg-surfaceElevated/60 px-2.5 py-1.5 text-slate-300">
                          <span className="font-semibold text-slate-400">Start:</span>{" "}
                          {j.startingState}
                        </p>
                        <p className="text-sm text-slate-200">{j.arcTrajectory}</p>
                        <p className="rounded bg-emerald-950/40 px-2.5 py-1.5 text-emerald-300">
                          <span className="font-semibold">End State:</span> {j.intendedEndingState}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section aria-labelledby="threads-heading" className="space-y-3">
              <h2 id="threads-heading" className="text-base font-semibold text-white">
                Plot Threads (
                {plotThreads.length || (draftPlan?.unresolvedPlotThreads?.length ?? 0)})
              </h2>
              {plotThreads.length > 0 ? (
                <div className="space-y-2.5">
                  {plotThreads.map((pt) => (
                    <div
                      key={pt.id}
                      className="rounded-xl border border-borderSubtle bg-canvas p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-white">{pt.title}</span>
                        <span className="rounded bg-surfaceElevated px-2 py-0.5 font-mono text-xs text-slate-300">
                          {pt.status}
                        </span>
                      </div>
                      <p className="mt-1.5 text-slate-300">{pt.description}</p>
                    </div>
                  ))}
                </div>
              ) : draftPlan?.unresolvedPlotThreads && draftPlan.unresolvedPlotThreads.length > 0 ? (
                <div className="space-y-2.5">
                  {draftPlan.unresolvedPlotThreads.map((pt, idx) => (
                    <div
                      key={`${pt.id}-${idx}`}
                      className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-4"
                    >
                      <span className="font-semibold text-white">◇ {pt.title}</span>
                      <p className="mt-1 text-slate-300">{pt.description}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-slate-400">No plot threads defined yet.</p>
              )}
            </section>
          </div>
        )}

        {tab === "roadmap" && (
          <ArcRoadmapTab
            universeId={universeId}
            arcId={arc.id}
            arcStatus={arc.status}
            arcVersion={arc.currentVersion}
            autoGenerationConfig={arc.autoGenerationConfig}
            defaultFormat={arc.autoGenerationConfig.defaultFormat}
            items={roadmap}
            episodes={episodes}
            characters={characters}
            onChanged={loadArcWorkspace}
          />
        )}

        {tab === "versions" && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-white">
              Story Arc Version History ({versions.length})
            </h2>
            {versions.length === 0 ? (
              <p className="text-sm text-slate-400">No snapshots recorded yet.</p>
            ) : (
              <div className="space-y-3">
                {versions.map((ver) => {
                  const isOpen = expandedVersionId === ver.id;
                  return (
                    <div
                      key={ver.id}
                      className="rounded-xl border border-borderSubtle bg-canvas p-4 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="rounded bg-surfaceElevated px-2 py-0.5 font-mono text-xs font-semibold text-accent">
                              v{ver.version}
                            </span>
                            <span className="font-medium text-white">
                              {ver.changeSummary ? ver.changeSummary : `Version v${ver.version}`}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-slate-400">
                            {new Date(ver.createdAt).toLocaleString()}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => setExpandedVersionId(isOpen ? null : ver.id)}
                          className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-borderStrong hover:text-white"
                        >
                          {isOpen ? "Hide Snapshot JSON" : "Inspect Snapshot"}
                        </button>
                      </div>
                      {isOpen && (
                        <pre className="mt-3 max-h-80 overflow-auto rounded-lg border border-borderSubtle bg-surface p-3 font-mono text-xs text-slate-300">
                          {JSON.stringify(ver.snapshot, null, 2)}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <RejectDraftDialog
        open={rejectOpen}
        title={`Reject story arc draft for ${arc.name}?`}
        submitting={busy}
        onClose={() => setRejectOpen(false)}
        onConfirm={handleReject}
      />
    </AppShell>
  );
}

export default function StoryArcWorkspacePage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <p className="text-sm text-slate-300">Loading story arc workspace…</p>
        </AppShell>
      }
    >
      <StoryArcWorkspaceContent />
    </Suspense>
  );
}

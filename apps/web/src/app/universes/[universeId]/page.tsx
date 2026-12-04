"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { AppShell } from "../../../components/AppShell";
import { useRequireAuth } from "../../../components/AuthProvider";
import { Breadcrumbs } from "../../../components/Breadcrumbs";
import { GenerationRunTracker } from "../../../components/GenerationRunTracker";
import {
  AlertTriangleIcon,
  BookOpenIcon,
  CheckCircleIcon,
  GitBranchIcon,
  HeadphonesIcon,
  HistoryIcon,
  MapPinIcon,
  ScaleIcon,
  SparklesIcon,
  UsersIcon,
} from "../../../components/Icons";
import { SectionTabs, type SectionTabItem } from "../../../components/SectionTabs";
import { UniverseStatusBadge } from "../../../components/StatusBadge";
import { RejectDraftDialog } from "../../../components/universe/RejectDraftDialog";
import { UniverseCharactersTab } from "../../../components/universe/UniverseCharactersTab";
import { UniverseLocationsTab } from "../../../components/universe/UniverseLocationsTab";
import { UniverseOverviewTab } from "../../../components/universe/UniverseOverviewTab";
import { UniverseRulesTab } from "../../../components/universe/UniverseRulesTab";
import {
  UniverseArcsTab,
  UniverseEpisodesTab,
  UniverseVersionsTab,
} from "../../../components/universe/UniverseVersionsAndArcs";
import { ApiClientError, apiClient } from "../../../lib/api-client";
import type {
  CharacterDto,
  CharacterRelationshipDto,
  EpisodeDto,
  GenerationRunDto,
  LocationDto,
  StoryArcDto,
  UniverseDto,
  UniverseVersionDto,
  WorldRuleDto,
} from "../../../lib/types";

type WorkspaceTab =
  "overview" | "rules" | "locations" | "characters" | "arcs" | "episodes" | "versions";

const VALID_TABS = new Set<WorkspaceTab>([
  "overview",
  "rules",
  "locations",
  "characters",
  "arcs",
  "episodes",
  "versions",
]);

function UniverseWorkspaceContent() {
  const { user, loading: authLoading } = useRequireAuth();
  const params = useParams<{ universeId: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const universeId = params.universeId;

  const urlTab = searchParams.get("tab") as WorkspaceTab | null;
  const [tab, setTab] = useState<WorkspaceTab>(
    urlTab && VALID_TABS.has(urlTab) ? urlTab : "overview",
  );

  useEffect(() => {
    if (urlTab && VALID_TABS.has(urlTab) && urlTab !== tab) {
      setTab(urlTab);
    }
  }, [urlTab, tab]);

  const handleSelectTab = (nextTab: WorkspaceTab) => {
    setTab(nextTab);
    router.replace(`/universes/${universeId}?tab=${nextTab}`, { scroll: false });
  };

  const [universe, setUniverse] = useState<UniverseDto | null>(null);
  const [rules, setRules] = useState<WorldRuleDto[]>([]);
  const [locations, setLocations] = useState<LocationDto[]>([]);
  const [characters, setCharacters] = useState<CharacterDto[]>([]);
  const [relationships, setRelationships] = useState<CharacterRelationshipDto[]>([]);
  const [arcs, setArcs] = useState<StoryArcDto[]>([]);
  const [episodes, setEpisodes] = useState<EpisodeDto[]>([]);
  const [versions, setVersions] = useState<UniverseVersionDto[]>([]);
  const [runs, setRuns] = useState<GenerationRunDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  const loadWorkspace = useCallback(async () => {
    if (!universeId) return;
    setError(null);
    try {
      const [u, r, locs, chars, rels, arcList, epList, verList, runList] = await Promise.all([
        apiClient.getUniverse(universeId),
        apiClient.listWorldRules(universeId),
        apiClient.listLocations(universeId),
        apiClient.listCharacters(universeId),
        apiClient.listRelationships(universeId),
        apiClient.listStoryArcs(universeId),
        apiClient.listEpisodes(universeId, 30),
        apiClient.listUniverseVersions(universeId),
        apiClient.listGenerationRuns({ universeId, limit: 10 }),
      ]);
      setUniverse(u);
      setRules(r);
      setLocations(locs);
      setCharacters(chars);
      setRelationships(rels);
      setArcs(arcList);
      setEpisodes(epList);
      setVersions(verList);
      setRuns(runList);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load universe workspace.");
    } finally {
      setLoading(false);
    }
  }, [universeId]);

  useEffect(() => {
    if (!user || !universeId) return;
    void loadWorkspace();
  }, [user, universeId, loadWorkspace]);

  const activeUniverseRun = useMemo(
    () =>
      runs.find(
        (r) =>
          r.workflowType === "universe" &&
          (r.status === "queued" ||
            r.status === "running" ||
            r.status === "revising" ||
            r.status === "awaiting_review"),
      ) ?? null,
    [runs],
  );

  const awaitingReviewRun =
    activeUniverseRun?.status === "awaiting_review" ? activeUniverseRun : null;

  const draftBible = awaitingReviewRun?.result?.draftBible;
  const validationIssues = awaitingReviewRun?.result?.validationIssues ?? [];

  const handleApprove = async () => {
    if (!universe) return;
    setActionBusy(true);
    setError(null);
    setBannerMsg(null);
    try {
      if (awaitingReviewRun) {
        const dispatch = await apiClient.submitRunReview(awaitingReviewRun.id, {
          draftVersion: universe.currentVersion,
          decision: "approve",
          approvedProposalIds: [],
          rejectedProposalIds: [],
          intentionalWarningNotes: {},
        });
        setRuns((prev) => [dispatch.run, ...prev.filter((r) => r.id !== dispatch.run.id)]);
        setBannerMsg("Approval dispatched — promoting draft to canonical universe...");
        for (let attempt = 0; attempt < 20; attempt += 1) {
          await new Promise((r) => setTimeout(r, 350));
          const latestRun = await apiClient.getGenerationRun(awaitingReviewRun.id);
          if (latestRun.status === "approved" || latestRun.status === "failed") {
            break;
          }
        }
        await loadWorkspace();
        setBannerMsg("Universe promoted to Canonical Approved.");
      } else {
        await apiClient.approveUniverse(universe.id, universe.currentVersion);
        await loadWorkspace();
        setBannerMsg("Universe promoted to Canonical Approved.");
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError ? `${err.message} (${err.code})` : "Failed to approve draft.",
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleReject = async (reason: string) => {
    if (!universe) return;
    setActionBusy(true);
    setError(null);
    setBannerMsg(null);
    try {
      if (awaitingReviewRun) {
        await apiClient.submitRunReview(awaitingReviewRun.id, {
          draftVersion: universe.currentVersion,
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
        await apiClient.rejectUniverse(universe.id, reason || undefined);
      }
      setRejectOpen(false);
      await loadWorkspace();
      setBannerMsg("Draft rejected without mutating canonical entities.");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to reject draft.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleRunArchitect = async () => {
    if (!universe) return;
    setActionBusy(true);
    setError(null);
    try {
      const dispatch = await apiClient.generateUniverse(universe.id, {
        name: universe.name,
        concept: universe.premise || universe.description,
        genre: universe.genre,
        subgenres: universe.subgenres,
        tone: universe.tone,
        targetAudience: universe.targetAudience,
        contentBoundaries: universe.contentBoundaries,
      });
      setRuns((prev) => [dispatch.run, ...prev]);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to start AI architect.");
    } finally {
      setActionBusy(false);
    }
  };

  if (authLoading || loading) {
    return (
      <AppShell>
        <div className="space-y-4">
          <div className="h-32 animate-pulse rounded-2xl border border-borderSubtle bg-surface" />
          <div className="h-64 animate-pulse rounded-2xl border border-borderSubtle bg-surface" />
        </div>
      </AppShell>
    );
  }

  if (!universe) {
    return (
      <AppShell>
        <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/60 p-6">
          <h1 className="text-lg font-semibold text-white">Universe unavailable</h1>
          <p className="mt-1 text-sm text-rose-200">{error ?? "Not found or unauthorized."}</p>
          <Link href="/dashboard" className="mt-4 inline-block text-sm text-accent hover:underline">
            ← Return to Dashboard
          </Link>
        </div>
      </AppShell>
    );
  }

  const tabs: Array<SectionTabItem<WorkspaceTab>> = [
    { id: "overview", label: "Overview & Bible", icon: <BookOpenIcon className="h-4 w-4" /> },
    {
      id: "rules",
      label: `World Rules (${rules.length})`,
      icon: <ScaleIcon className="h-4 w-4" />,
    },
    {
      id: "locations",
      label: `Locations (${locations.length})`,
      icon: <MapPinIcon className="h-4 w-4" />,
    },
    {
      id: "characters",
      label: `Characters & Relationships (${characters.length})`,
      icon: <UsersIcon className="h-4 w-4" />,
    },
    {
      id: "arcs",
      label: `Story Arcs (${arcs.length})`,
      icon: <GitBranchIcon className="h-4 w-4" />,
    },
    {
      id: "episodes",
      label: `Episodes (${episodes.length})`,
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
        items={[{ label: "Studio Dashboard", href: "/dashboard" }, { label: universe.name }]}
      />

      <header
        className={`studio-card rounded-2xl p-6 ${
          universe.status === "approved" ? "border-emerald-500/35" : "border-amber-500/40"
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <UniverseStatusBadge status={universe.status} />
              <span className="rounded-md border border-borderSubtle bg-surfaceElevated px-2 py-0.5 font-mono text-xs text-slate-300">
                v{universe.currentVersion}
              </span>
              <span className="rounded-md bg-canvas/80 px-2.5 py-0.5 text-xs text-slate-300">
                {universe.genre}
              </span>
              <span className="text-xs text-slate-400">{universe.tone}</span>
            </div>
            <h1 className="mt-3 font-editorial text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              {universe.name}
            </h1>
            <p className="mt-1.5 max-w-3xl text-sm text-slate-300">{universe.description}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(universe.status === "draft" || awaitingReviewRun !== null) && (
              <>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleApprove()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60"
                >
                  <CheckCircleIcon className="h-4 w-4" />
                  <span>{actionBusy ? "Processing…" : "Approve & Promote to Canon"}</span>
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => setRejectOpen(true)}
                  className="rounded-lg border border-rose-500/50 bg-rose-950/40 px-3 py-2 text-sm font-medium text-rose-200 transition hover:bg-rose-950/70 disabled:opacity-60"
                >
                  Reject Draft
                </button>
              </>
            )}

            {universe.status === "draft" && !activeUniverseRun && (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleRunArchitect()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-accent/60 bg-surfaceElevated px-3.5 py-2 text-sm font-medium text-accent transition hover:bg-accent/10 disabled:opacity-60"
              >
                <SparklesIcon className="h-4 w-4" />
                <span>Run AI Architect</span>
              </button>
            )}

            {universe.status === "approved" && (
              <>
                <Link
                  href={`/studio?universeId=${universe.id}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-accent/50 bg-accent/15 px-3.5 py-2 text-xs font-semibold text-accent transition hover:bg-accent/25"
                >
                  <SparklesIcon className="h-3.5 w-3.5" />
                  <span>Story Director Chat</span>
                </Link>
                <Link
                  href={`/universes/${universe.id}/arcs/new`}
                  className="rounded-lg border border-borderStrong bg-surfaceElevated px-3.5 py-2 text-xs font-semibold text-white transition hover:border-accent hover:text-accent"
                >
                  + New Story Arc
                </Link>
                <Link
                  href={`/universes/${universe.id}/episodes/new`}
                  className="rounded-lg bg-accent px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-accentHover"
                >
                  + New Episode
                </Link>
              </>
            )}
          </div>
        </div>

        {/* Helpful step context bar */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-borderSubtle pt-3 text-xs text-slate-400">
          {universe.status === "approved" ? (
            <span>
              Canon locked at v{universe.currentVersion}. You can now plan Story Arcs or generate
              Episodes grounded in these rules and cast.
            </span>
          ) : (
            <span>
              Pre-approval Draft: Edit the World Bible or preview AI entities below, then click{" "}
              <strong className="text-emerald-300">Approve &amp; Promote to Canon</strong> to unlock
              arcs and episodes.
            </span>
          )}
          <div className="flex items-center gap-3 font-mono text-[11px]">
            <span>{rules.length} rules</span>
            <span>·</span>
            <span>{locations.length} locations</span>
            <span>·</span>
            <span>{characters.length} characters</span>
            <span>·</span>
            <span>{arcs.length} arcs</span>
            <span>·</span>
            <span>{episodes.length} episodes</span>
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

      {bannerMsg && (
        <div
          role="status"
          className="mt-4 flex items-start gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-950/50 p-3.5 text-sm text-emerald-200"
        >
          <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
          <span>{bannerMsg}</span>
        </div>
      )}

      {activeUniverseRun && (
        <div className="mt-4 space-y-3">
          <GenerationRunTracker
            runId={activeUniverseRun.id}
            initialRun={activeUniverseRun}
            onStatusChange={(nextRun) => {
              setRuns((prev) => [nextRun, ...prev.filter((r) => r.id !== nextRun.id)]);
              if (nextRun.status === "awaiting_review" || nextRun.status === "approved") {
                void loadWorkspace();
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
        ariaLabel="Universe sections"
        idPrefix="universe-tab"
      />

      <div
        role="tabpanel"
        aria-labelledby={`universe-tab-${tab}`}
        className="studio-card mt-0 rounded-b-2xl rounded-tr-2xl border-t-0 p-6"
      >
        {tab === "overview" && (
          <UniverseOverviewTab
            universe={universe}
            onUpdated={(updated) => {
              setUniverse(updated);
              void loadWorkspace();
            }}
          />
        )}
        {tab === "rules" && (
          <UniverseRulesTab
            universeId={universe.id}
            rules={rules}
            draftPreviewRules={draftBible?.worldRules}
            onRulesChanged={loadWorkspace}
          />
        )}
        {tab === "locations" && (
          <UniverseLocationsTab
            universeId={universe.id}
            locations={locations}
            draftPreviewLocations={draftBible?.locations}
            onLocationsChanged={loadWorkspace}
          />
        )}
        {tab === "characters" && (
          <UniverseCharactersTab
            universeId={universe.id}
            characters={characters}
            relationships={relationships}
            draftPreviewCharacters={draftBible?.characters}
            draftPreviewRelationships={draftBible?.relationships}
            onChanged={loadWorkspace}
          />
        )}
        {tab === "arcs" && (
          <UniverseArcsTab universeId={universe.id} universeStatus={universe.status} arcs={arcs} />
        )}
        {tab === "episodes" && (
          <UniverseEpisodesTab
            universeId={universe.id}
            universeStatus={universe.status}
            episodes={episodes}
          />
        )}
        {tab === "versions" && <UniverseVersionsTab versions={versions} />}
      </div>

      <RejectDraftDialog
        open={rejectOpen}
        title={`Reject draft for ${universe.name}?`}
        submitting={actionBusy}
        onClose={() => setRejectOpen(false)}
        onConfirm={handleReject}
      />
    </AppShell>
  );
}

export default function UniverseWorkspacePage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <p className="text-sm text-slate-300">Loading universe workspace…</p>
        </AppShell>
      }
    >
      <UniverseWorkspaceContent />
    </Suspense>
  );
}

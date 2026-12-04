"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState, type SyntheticEvent } from "react";
import type { EventScope, OutputFormat, StructuredEpisode } from "@story-engine/contracts";
import { AppShell } from "../../../../components/AppShell";
import { useRequireAuth } from "../../../../components/AuthProvider";
import { Breadcrumbs } from "../../../../components/Breadcrumbs";
import { GenerationRunTracker } from "../../../../components/GenerationRunTracker";
import {
  AlertTriangleIcon,
  BookOpenIcon,
  CheckCircleIcon,
  HistoryIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from "../../../../components/Icons";
import { SectionTabs, type SectionTabItem } from "../../../../components/SectionTabs";
import { EpisodeStatusBadge } from "../../../../components/StatusBadge";
import { RejectDraftDialog } from "../../../../components/universe/RejectDraftDialog";
import { ApiClientError, apiClient } from "../../../../lib/api-client";
import { getEpisodeFormatLabel, getEpisodeFormatOptions } from "../../../../lib/episode-formats";
import type {
  CharacterDto,
  EpisodeDto,
  EpisodeVersionDto,
  GenerationRunDto,
  ProposedMemoryChangeDto,
} from "../../../../lib/types";

type ReviewTab = "script" | "quality" | "proposals" | "versions";
type ProposalBatchChoice = "approve" | "reject" | "hold";
const VALID_REVIEW_TABS = new Set<ReviewTab>(["script", "quality", "proposals", "versions"]);

const DIMENSION_LABELS: Record<string, string> = {
  hookStrength: "Hook Strength",
  narrativeCoherence: "Narrative Coherence",
  emotionalImpact: "Emotional Impact",
  dialogueQuality: "Dialogue Quality",
  characterConsistency: "Character Consistency",
  pacing: "Pacing",
  visualizability: "Visualizability",
  audioSuitability: "Audio Suitability",
  payoff: "Payoff",
  continuity: "Continuity",
  originality: "Originality",
  roadmapFulfillment: "Roadmap Fulfillment",
};

function EpisodeReviewContent() {
  const { user, loading: authLoading } = useRequireAuth();
  const params = useParams<{ episodeId: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const episodeId = params.episodeId;

  const urlTab = searchParams.get("tab") as ReviewTab | null;
  const [tab, setTab] = useState<ReviewTab>(
    urlTab && VALID_REVIEW_TABS.has(urlTab) ? urlTab : "script",
  );

  useEffect(() => {
    if (urlTab && VALID_REVIEW_TABS.has(urlTab) && urlTab !== tab) {
      setTab(urlTab);
    }
  }, [urlTab, tab]);

  const handleSelectTab = (nextTab: ReviewTab) => {
    setTab(nextTab);
    router.replace(`/episodes/${episodeId}/review?tab=${nextTab}`, { scroll: false });
  };

  const [episode, setEpisode] = useState<EpisodeDto | null>(null);
  const [versions, setVersions] = useState<EpisodeVersionDto[]>([]);
  const [proposals, setProposals] = useState<ProposedMemoryChangeDto[]>([]);
  const [characters, setCharacters] = useState<CharacterDto[]>([]);
  const [runs, setRuns] = useState<GenerationRunDto[]>([]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Batch review state
  const [proposalChoices, setProposalChoices] = useState<Record<string, ProposalBatchChoice>>({});
  const [warningNotes, setWarningNotes] = useState<Record<string, string>>({});
  const [reviewComment, setReviewComment] = useState("");
  const [rejectOpen, setRejectOpen] = useState(false);
  const [expandedVersionId, setExpandedVersionId] = useState<string | null>(null);

  // Regenerate drawer
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenPrompt, setRegenPrompt] = useState("");
  const [regenFormat, setRegenFormat] = useState<OutputFormat>("audio_drama");

  // Script beat editor state
  const [editingScript, setEditingScript] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftSynopsis, setDraftSynopsis] = useState("");
  const [editableStructured, setEditableStructured] = useState<StructuredEpisode | null>(null);
  const [editSummary, setEditSummary] = useState("");

  // Proposal inline edit state
  const [editingPropId, setEditingPropId] = useState<string | null>(null);
  const [propEditScope, setPropEditScope] = useState<EventScope>("EPISODE");
  const [propEditRationale, setPropEditRationale] = useState("");

  const loadStudio = useCallback(async () => {
    if (!episodeId) return;
    setError(null);
    try {
      const [ep, verList, propList] = await Promise.all([
        apiClient.getEpisode(episodeId),
        apiClient.listEpisodeVersions(episodeId),
        apiClient.listEpisodeProposals(episodeId),
      ]);
      const [charList, runList] = await Promise.all([
        apiClient.listCharacters(ep.universeId),
        apiClient.listGenerationRuns({ universeId: ep.universeId, limit: 20 }),
      ]);

      setEpisode(ep);
      setVersions(verList);
      setProposals(propList);
      setCharacters(charList);
      setRuns(runList.filter((r) => r.episodeId === episodeId));
      setRegenFormat(ep.outputFormat ?? ep.format);
      setDraftTitle(ep.title);
      setDraftSynopsis(ep.synopsis);

      const currentVer =
        verList.find((v) => v.version === ep.currentDraftVersion) ?? verList[0] ?? null;
      if (currentVer) {
        setEditableStructured(currentVer.structuredContent);
      }

      setProposalChoices((prev) => {
        const next: Record<string, ProposalBatchChoice> = {};
        for (const p of propList) {
          if (p.status === "pending" || p.status === "edited") {
            const existing = prev[p.id];
            next[p.id] =
              existing ??
              (p.potentialConflicts.length === 0 && p.scope !== "PROPOSED" ? "approve" : "hold");
          }
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load episode studio.");
    } finally {
      setLoading(false);
    }
  }, [episodeId]);

  useEffect(() => {
    if (!user || !episodeId) return;
    void loadStudio();
  }, [user, episodeId, loadStudio]);

  const activeRun = useMemo(
    () =>
      runs.find(
        (r) =>
          r.workflowType === "episode" &&
          (r.status === "queued" || r.status === "running" || r.status === "revising"),
      ) ?? null,
    [runs],
  );

  const currentVersion = useMemo(() => {
    if (!episode || versions.length === 0) return null;
    return versions.find((v) => v.version === episode.currentDraftVersion) ?? versions[0] ?? null;
  }, [episode, versions]);

  const charNameMap = useMemo(() => new Map(characters.map((c) => [c.id, c.name])), [characters]);

  const unresolvedBlockers = useMemo(() => {
    const findings = currentVersion?.continuityReport?.findings ?? [];
    return findings.filter((f) => f.severity === "blocker" && !f.acknowledgedAsIntentional);
  }, [currentVersion]);

  const handleBeatTextChange = (sceneIdx: number, beatIdx: number, nextValue: string) => {
    if (!editableStructured) return;
    const nextScenes = editableStructured.scenes.map((scene, sIdx) => {
      if (sIdx !== sceneIdx) return scene;
      return {
        ...scene,
        beats: scene.beats.map((beat, bIdx) => {
          if (bIdx !== beatIdx) return beat;
          if (beat.type === "dialogue" || beat.type === "narration") {
            return { ...beat, text: nextValue };
          }
          if (beat.type === "action") {
            return { ...beat, description: nextValue };
          }
          return beat;
        }),
      };
    });
    setEditableStructured({
      ...editableStructured,
      formatPayload: undefined,
      scenes: nextScenes,
    });
  };

  const handleSaveScript = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!episode || !editableStructured) return;
    setBusy(true);
    setError(null);
    setBanner(null);
    try {
      const updated = await apiClient.updateEpisodeDraft(episode.id, {
        title: draftTitle.trim(),
        synopsis: draftSynopsis.trim(),
        structuredContent: {
          ...editableStructured,
          episodeTitle: draftTitle.trim(),
          synopsis: draftSynopsis.trim(),
        },
        expectedDraftVersion: episode.currentDraftVersion,
        ...(editSummary.trim() ? { changeSummary: editSummary.trim() } : {}),
      });
      setEditingScript(false);
      setEditSummary("");
      setBanner(`Saved draft version v${updated.episode.currentDraftVersion}.`);
      await loadStudio();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.message} (${err.code})`
          : "Failed to save draft edits.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePublish = async () => {
    if (!episode) return;
    setBusy(true);
    setError(null);
    setBanner(null);

    const approvedProposalIds: string[] = [];
    const rejectedProposalIds: string[] = [];
    for (const p of proposals) {
      if (p.status !== "pending" && p.status !== "edited") continue;
      const choice = proposalChoices[p.id];
      if (choice === "approve") approvedProposalIds.push(p.id);
      else if (choice === "reject") rejectedProposalIds.push(p.id);
    }

    const cleanNotes: Record<string, string> = {};
    for (const [findingId, note] of Object.entries(warningNotes)) {
      if (note.trim().length > 0) cleanNotes[findingId] = note.trim();
    }

    try {
      const res = await apiClient.publishEpisode(episode.id, {
        draftVersion: episode.currentDraftVersion,
        decision: "approve",
        approvedProposalIds,
        rejectedProposalIds,
        intentionalWarningNotes: cleanNotes,
        ...(reviewComment.trim() ? { comment: reviewComment.trim() } : {}),
      });
      setBanner(
        `Episode published (v${res.publishedVersion.version}) · ${res.appliedProposalIds.length} proposal(s) committed to canon, ${res.rejectedProposalIds.length} rejected.`,
      );
      await loadStudio();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to publish episode.");
    } finally {
      setBusy(false);
    }
  };

  const handleRejectDraft = async (reason: string) => {
    if (!episode) return;
    setBusy(true);
    setError(null);
    try {
      await apiClient.publishEpisode(episode.id, {
        draftVersion: episode.currentDraftVersion,
        decision: "reject",
        approvedProposalIds: [],
        rejectedProposalIds: [],
        intentionalWarningNotes: {},
        ...(reason ? { comment: reason } : {}),
      });
      setRejectOpen(false);
      setBanner("Episode draft rejected. Canon remains unchanged.");
      await loadStudio();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to reject episode draft.");
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerate = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!episode) return;
    setBusy(true);
    setError(null);
    setBanner(null);
    try {
      const dispatch = await apiClient.regenerateEpisode(episode.id, {
        format: regenFormat,
        outputFormat: regenFormat,
        prompt: regenPrompt.trim() || episode.synopsis || episode.title,
        focusCharacterIds: [],
        contentConstraints: [],
      });
      setRuns((prev) => [dispatch.run, ...prev.filter((r) => r.id !== dispatch.run.id)]);
      setRegenOpen(false);
      setBanner("Regeneration job queued — live status updates below.");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to queue regeneration.");
    } finally {
      setBusy(false);
    }
  };

  const handleSingleProposalAction = async (changeId: string, action: "approve" | "reject") => {
    setBusy(true);
    setError(null);
    try {
      if (action === "approve") {
        await apiClient.approveProposal(changeId);
      } else {
        await apiClient.rejectProposal(changeId);
      }
      await loadStudio();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to review proposal.");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProposalEdit = async (changeId: string) => {
    setBusy(true);
    setError(null);
    try {
      await apiClient.editProposal(changeId, {
        scope: propEditScope,
        rationale: propEditRationale.trim(),
      });
      setEditingPropId(null);
      await loadStudio();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to edit proposal.");
    } finally {
      setBusy(false);
    }
  };

  if (authLoading || loading) {
    return (
      <AppShell>
        <p className="text-sm text-slate-300">Loading Episode Review Studio…</p>
      </AppShell>
    );
  }

  if (!episode) {
    return (
      <AppShell>
        <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/60 p-6">
          <h1 className="text-lg font-semibold text-white">Episode unavailable</h1>
          <p className="mt-1 text-sm text-rose-200">{error ?? "Episode not found."}</p>
          <Link href="/dashboard" className="mt-4 inline-block text-sm text-accent hover:underline">
            ← Return to Dashboard
          </Link>
        </div>
      </AppShell>
    );
  }

  const tabs: Array<SectionTabItem<ReviewTab>> = [
    { id: "script", label: "Rendered Script & Beats", icon: <BookOpenIcon className="h-4 w-4" /> },
    { id: "quality", label: "Quality & Continuity", icon: <ShieldCheckIcon className="h-4 w-4" /> },
    {
      id: "proposals",
      label: `Memory Proposals (${proposals.length})`,
      icon: <SparklesIcon className="h-4 w-4" />,
    },
    {
      id: "versions",
      label: `Versions (${versions.length})`,
      icon: <HistoryIcon className="h-4 w-4" />,
    },
  ];

  const breadcrumbItems = [
    { label: "Studio Dashboard", href: "/dashboard" },
    { label: "Universe", href: `/universes/${episode.universeId}` },
    ...(episode.storyArcId
      ? [
          {
            label: "Story Arc",
            href: `/universes/${episode.universeId}/arcs/${episode.storyArcId}`,
          },
        ]
      : []),
    { label: `${episode.title} · Review` },
  ];

  return (
    <AppShell>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Breadcrumbs items={breadcrumbItems} />
        <Link
          href={`/episodes/${episode.id}`}
          className="rounded-lg border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent transition hover:bg-accent/20"
        >
          Open Reader &amp; Audio Player →
        </Link>
      </div>

      <header className="studio-card rounded-2xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <EpisodeStatusBadge status={episode.status} />
              <span className="rounded-md border border-borderSubtle bg-surfaceElevated px-2 py-0.5 font-mono text-xs text-slate-300">
                Draft v{episode.currentDraftVersion}
              </span>
              <span className="text-xs text-slate-400">
                {getEpisodeFormatLabel(episode.outputFormat ?? episode.format)} ·{" "}
                {episode.durationMinutes} min ({episode.narrationWordsPerMinute} WPM)
                {currentVersion ? ` · ${currentVersion.narrationWordCount} spoken words` : ""}
              </span>
            </div>
            <h1 className="mt-3 font-editorial text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              {episode.title}
            </h1>
            <p className="mt-1.5 max-w-3xl text-sm text-slate-300">{episode.synopsis}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {currentVersion && episode.status !== "published" && (
              <button
                type="button"
                disabled={busy || unresolvedBlockers.length > 0}
                onClick={() => void handlePublish()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60"
              >
                <CheckCircleIcon className="h-4 w-4" />
                <span>{busy ? "Publishing…" : "Approve & Publish Episode"}</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => setRegenOpen((prev) => !prev)}
              className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-2 text-sm font-medium text-white transition hover:border-borderStrong"
            >
              Regenerate Draft
            </button>
            {episode.status !== "published" && currentVersion && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setRejectOpen(true)}
                className="rounded-lg border border-rose-500/50 bg-rose-950/40 px-3 py-2 text-sm font-medium text-rose-200 transition hover:bg-rose-950/70"
              >
                Reject Draft
              </button>
            )}
          </div>
        </div>

        {unresolvedBlockers.length > 0 && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-lg border border-rose-500/50 bg-rose-950/50 p-3 text-xs text-rose-200"
          >
            <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
            <span>
              Publish is blocked until {unresolvedBlockers.length} continuity blocker(s) are fixed
              in the script or regenerated.
            </span>
          </div>
        )}

        {regenOpen && (
          <form
            onSubmit={(e) => void handleRegenerate(e)}
            className="mt-4 space-y-3 rounded-xl border border-borderSubtle bg-canvas p-4"
          >
            <h2 className="text-sm font-semibold text-white">Regenerate Episode Version</h2>
            <div className="grid gap-3 md:grid-cols-3">
              <div>
                <label htmlFor="regen-format" className="block text-xs text-slate-300">
                  Target Format
                </label>
                <select
                  id="regen-format"
                  value={regenFormat}
                  onChange={(e) => setRegenFormat(e.target.value as OutputFormat)}
                  className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-sm text-white"
                >
                  {getEpisodeFormatOptions(regenFormat).map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label htmlFor="regen-prompt" className="block text-xs text-slate-300">
                  Updated Direction
                </label>
                <input
                  id="regen-prompt"
                  value={regenPrompt}
                  onChange={(e) => setRegenPrompt(e.target.value)}
                  placeholder="Describe what to strengthen or adjust..."
                  className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-sm text-white"
                />
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-accentHover"
              >
                Start Regeneration Run
              </button>
              <button
                type="button"
                onClick={() => setRegenOpen(false)}
                className="rounded-lg border border-borderSubtle bg-surface px-3.5 py-1.5 text-xs text-slate-300"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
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
        <div className="mt-4">
          <GenerationRunTracker
            runId={activeRun.id}
            initialRun={activeRun}
            onStatusChange={(next) => {
              setRuns((prev) => [next, ...prev.filter((r) => r.id !== next.id)]);
              if (next.status === "awaiting_review" || next.status === "approved") {
                void loadStudio();
              }
            }}
          />
        </div>
      )}

      <SectionTabs
        tabs={tabs}
        activeTab={tab}
        onSelect={handleSelectTab}
        ariaLabel="Episode Review Sections"
        idPrefix="review-tab"
      />

      <div
        role="tabpanel"
        aria-labelledby={`review-tab-${tab}`}
        className="studio-card mt-0 rounded-b-2xl rounded-tr-2xl border-t-0 p-6"
      >
        {tab === "script" && (
          <div className="space-y-6">
            {!currentVersion ? (
              <p className="text-sm text-slate-400">
                No episode draft version generated yet. Click Regenerate Draft or start generation
                from the universe workspace.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-400">
                    Showing Version v{currentVersion.version} · {currentVersion.wordCount} total
                    words · {currentVersion.narrationWordCount} spoken narration words
                  </p>
                  <button
                    type="button"
                    onClick={() => setEditingScript((prev) => !prev)}
                    className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-semibold text-accent hover:border-accent"
                  >
                    {editingScript ? "Close Script Editor" : "Edit Script & Beats"}
                  </button>
                </div>

                {editingScript && editableStructured ? (
                  <form onSubmit={(e) => void handleSaveScript(e)} className="space-y-4">
                    <div className="grid gap-3 md:grid-cols-2">
                      <div>
                        <label htmlFor="edit-ep-title" className="block text-xs text-slate-300">
                          Episode Title
                        </label>
                        <input
                          id="edit-ep-title"
                          value={draftTitle}
                          onChange={(e) => setDraftTitle(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-1.5 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="edit-ep-summary" className="block text-xs text-slate-300">
                          Edit Note (optional)
                        </label>
                        <input
                          id="edit-ep-summary"
                          value={editSummary}
                          onChange={(e) => setEditSummary(e.target.value)}
                          placeholder="Trimmed scene 1 dialogue"
                          className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-1.5 text-sm text-white"
                        />
                      </div>
                    </div>

                    {editableStructured.scenes.map((scene, sIdx) => (
                      <section
                        key={scene.id}
                        className="space-y-3 rounded-xl border border-borderSubtle bg-canvas p-4"
                      >
                        <h3 className="font-mono text-xs font-semibold text-accent">
                          Scene {scene.sequence}: {scene.heading}
                        </h3>
                        {scene.beats.map((beat, bIdx) => {
                          if (
                            beat.type !== "dialogue" &&
                            beat.type !== "narration" &&
                            beat.type !== "action"
                          ) {
                            return (
                              <p key={beat.id} className="text-xs text-slate-400">
                                [{beat.type}]{" "}
                                {beat.type === "sound"
                                  ? beat.soundCue
                                  : beat.type === "music"
                                    ? beat.cue
                                    : beat.transitionType}
                              </p>
                            );
                          }
                          const speakerLabel =
                            beat.type === "dialogue"
                              ? `${charNameMap.get(beat.speakerCharacterId) ?? beat.speakerCharacterId} (Dialogue)`
                              : beat.type === "narration"
                                ? "Narration"
                                : "Action";
                          const val = beat.type === "action" ? beat.description : beat.text;
                          return (
                            <div key={beat.id}>
                              <label
                                htmlFor={`beat-${scene.id}-${beat.id}`}
                                className="block text-xs font-medium text-slate-300"
                              >
                                {speakerLabel}
                              </label>
                              <textarea
                                id={`beat-${scene.id}-${beat.id}`}
                                rows={2}
                                value={val}
                                onChange={(e) => handleBeatTextChange(sIdx, bIdx, e.target.value)}
                                className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-sm text-white"
                              />
                            </div>
                          );
                        })}
                      </section>
                    ))}

                    <button
                      type="submit"
                      disabled={busy}
                      className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-accentHover"
                    >
                      Save New Draft Version (Re-renders Format)
                    </button>
                  </form>
                ) : (
                  <pre className="max-h-[38rem] overflow-auto whitespace-pre-wrap rounded-xl border border-borderSubtle bg-canvas p-5 font-mono text-sm leading-relaxed text-slate-100">
                    {currentVersion.renderedContent}
                  </pre>
                )}
              </>
            )}
          </div>
        )}

        {tab === "quality" && (
          <div className="space-y-6 text-sm">
            {currentVersion?.qualityEvaluation ? (
              <section aria-labelledby="scorecard-heading" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 id="scorecard-heading" className="text-base font-semibold text-white">
                      12-Dimension Quality Scorecard
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {currentVersion.qualityEvaluation.passReason}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="rounded-lg border border-borderSubtle bg-canvas px-3 py-1.5 font-mono text-base font-bold text-accent">
                      Overall {currentVersion.qualityEvaluation.overallScore.toFixed(1)} / 10
                    </span>
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        currentVersion.qualityEvaluation.passed
                          ? "bg-emerald-950/60 text-emerald-300"
                          : "bg-rose-950/60 text-rose-200"
                      }`}
                    >
                      {currentVersion.qualityEvaluation.passed ? "✓ Passed" : "✕ Needs Revision"}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-borderSubtle bg-canvas p-3.5 text-xs text-slate-300">
                  Word Budget:{" "}
                  <strong className="text-white">
                    {currentVersion.qualityEvaluation.wordCountAssessment.actualWords}
                  </strong>{" "}
                  spoken words (target{" "}
                  {currentVersion.qualityEvaluation.wordCountAssessment.targetWordCount}, allowed{" "}
                  {currentVersion.qualityEvaluation.wordCountAssessment.minimumWords}–
                  {currentVersion.qualityEvaluation.wordCountAssessment.maximumWords}) —{" "}
                  {currentVersion.qualityEvaluation.wordCountAssessment.withinTolerance
                    ? "Within budget tolerance"
                    : "Outside budget tolerance"}
                </div>

                {currentVersion.qualityEvaluation.formatValidation && (
                  <div className="rounded-xl border border-borderSubtle bg-canvas p-3.5 text-xs text-slate-300">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-white">
                        Format Validation (
                        {getEpisodeFormatLabel(
                          currentVersion.qualityEvaluation.formatValidation.format,
                        )}
                        )
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-semibold ${
                          currentVersion.qualityEvaluation.formatValidation.passed
                            ? "bg-emerald-950/60 text-emerald-300"
                            : "bg-rose-950/60 text-rose-200"
                        }`}
                      >
                        {currentVersion.qualityEvaluation.formatValidation.passed
                          ? "✓ Format Compliant"
                          : `✕ ${currentVersion.qualityEvaluation.formatValidation.blockerCount} Blocker(s)`}
                      </span>
                    </div>
                    {currentVersion.qualityEvaluation.formatValidation.issues.length > 0 && (
                      <ul className="mt-2 space-y-1 text-slate-300">
                        {currentVersion.qualityEvaluation.formatValidation.issues.map((issue) => (
                          <li key={issue.id}>
                            <span className="font-mono uppercase text-slate-400">
                              [{issue.severity}]
                            </span>{" "}
                            {issue.message}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {Object.entries(currentVersion.qualityEvaluation.dimensionScores).map(
                    ([key, score]) => {
                      const pct = Math.max(0, Math.min(100, (score / 10) * 100));
                      return (
                        <div
                          key={key}
                          className="rounded-xl border border-borderSubtle bg-canvas p-3.5"
                        >
                          <div className="flex items-baseline justify-between gap-2">
                            <p className="text-xs text-slate-300">{DIMENSION_LABELS[key] ?? key}</p>
                            <p className="font-mono text-base font-semibold text-white">
                              {score.toFixed(1)}
                            </p>
                          </div>
                          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surfaceElevated">
                            <div
                              className={`h-full rounded-full ${
                                score >= 8
                                  ? "bg-emerald-400"
                                  : score >= 6.5
                                    ? "bg-accent"
                                    : "bg-rose-400"
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    },
                  )}
                </div>
              </section>
            ) : (
              <p className="text-slate-400">No quality evaluation attached to this version.</p>
            )}

            <section
              aria-labelledby="continuity-heading"
              className="space-y-3 border-t border-borderSubtle pt-5"
            >
              <h2 id="continuity-heading" className="text-base font-semibold text-white">
                Continuity Audit ({currentVersion?.continuityReport?.findings.length ?? 0}{" "}
                finding(s))
              </h2>
              {!currentVersion?.continuityReport ||
              currentVersion.continuityReport.findings.length === 0 ? (
                <p className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3.5 text-xs text-emerald-300">
                  <CheckCircleIcon className="h-4 w-4" />
                  <span>Zero continuity blockers or warnings flagged.</span>
                </p>
              ) : (
                <div className="space-y-3">
                  {currentVersion.continuityReport.findings.map((finding) => (
                    <div
                      key={finding.id}
                      className={`rounded-xl border p-4 ${
                        finding.severity === "blocker"
                          ? "border-rose-500/50 bg-rose-950/30"
                          : finding.severity === "warning"
                            ? "border-amber-500/40 bg-amber-950/20"
                            : "border-borderSubtle bg-canvas"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold uppercase text-white">
                          [{finding.severity}] {finding.category} ({finding.checkType})
                        </span>
                        <span className="text-slate-400">
                          Scene {finding.evidence[0]?.sceneId ?? "?"}
                          {finding.evidence[0]?.beatId
                            ? ` · Beat ${finding.evidence[0].beatId}`
                            : ""}
                        </span>
                      </div>
                      <p className="mt-1.5 text-slate-200">{finding.message}</p>
                      {finding.evidence[0]?.quote && (
                        <p className="mt-1 font-mono text-xs text-slate-400">
                          “{finding.evidence[0].quote}”
                        </p>
                      )}
                      {finding.severity === "warning" && !finding.acknowledgedAsIntentional && (
                        <div className="mt-2">
                          <label
                            htmlFor={`note-${finding.id}`}
                            className="block text-xs text-amber-200"
                          >
                            Intentional Warning Note (optional acknowledgment)
                          </label>
                          <input
                            id={`note-${finding.id}`}
                            value={warningNotes[finding.id] ?? ""}
                            onChange={(e) =>
                              setWarningNotes((prev) => ({
                                ...prev,
                                [finding.id]: e.target.value,
                              }))
                            }
                            placeholder="Explain why this deviation is intentional..."
                            className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-xs text-white"
                          />
                        </div>
                      )}
                      {finding.acknowledgedAsIntentional && (
                        <p className="mt-2 text-xs text-emerald-300">
                          ✓ Acknowledged: {finding.intentionalNote ?? "Intentional"}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {tab === "proposals" && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">
                  Proposed Canon &amp; Memory Changes ({proposals.length})
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Nothing enters Story Memory or Character Knowledge unless explicitly approved.
                </p>
              </div>
              {episode.status !== "published" && (
                <div className="w-full md:w-72">
                  <label htmlFor="publish-comment" className="block text-xs text-slate-400">
                    Publish Review Note (optional)
                  </label>
                  <input
                    id="publish-comment"
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    placeholder="Approved canon additions..."
                    className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-1.5 text-xs text-white"
                  />
                </div>
              )}
            </div>

            {proposals.length === 0 ? (
              <p className="text-slate-400">No proposed canon changes recorded for this draft.</p>
            ) : (
              <div className="space-y-3">
                {proposals.map((prop) => {
                  const isReviewable = prop.status === "pending" || prop.status === "edited";
                  const batchChoice = proposalChoices[prop.id] ?? "hold";
                  const isEditingThis = editingPropId === prop.id;
                  return (
                    <article
                      key={prop.id}
                      data-testid={`proposal-card-${prop.id}`}
                      className="rounded-xl border border-borderSubtle bg-canvas p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="rounded bg-surfaceElevated px-2 py-0.5 font-mono font-semibold text-accent">
                              {prop.changeType}
                            </span>
                            <span className="rounded border border-borderSubtle px-2 py-0.5 text-slate-300">
                              Scope: {prop.scope}
                            </span>
                            <span className="rounded bg-surface px-2 py-0.5 text-slate-300">
                              Status: {prop.status}
                            </span>
                            <span className="text-slate-400">
                              Confidence: {Math.round(prop.confidence * 100)}%
                            </span>
                          </div>
                          <h3 className="mt-2 font-semibold text-white">
                            {prop.targetEntityLabel ?? prop.targetEntityType}
                          </h3>
                          <p className="mt-1 text-slate-200">{prop.rationale}</p>
                        </div>

                        {isReviewable && episode.status !== "published" && (
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setProposalChoices((prev) => ({ ...prev, [prop.id]: "approve" }))
                              }
                              className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                                batchChoice === "approve"
                                  ? "bg-emerald-500 text-slate-950"
                                  : "border border-borderSubtle bg-surface text-slate-300"
                              }`}
                            >
                              {batchChoice === "approve" ? "✓ Approve on Publish" : "Approve"}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setProposalChoices((prev) => ({ ...prev, [prop.id]: "reject" }))
                              }
                              className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                                batchChoice === "reject"
                                  ? "bg-rose-500 text-slate-950"
                                  : "border border-borderSubtle bg-surface text-slate-300"
                              }`}
                            >
                              {batchChoice === "reject" ? "✕ Reject on Publish" : "Reject"}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingPropId(prop.id);
                                setPropEditScope(prop.scope);
                                setPropEditRationale(prop.rationale);
                              }}
                              className="rounded-lg border border-borderSubtle bg-surfaceElevated px-2.5 py-1 text-xs text-slate-200"
                            >
                              Edit
                            </button>
                          </div>
                        )}

                        {isReviewable && episode.status === "published" && (
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSingleProposalAction(prop.id, "approve")}
                              className="rounded-lg bg-emerald-500 px-2.5 py-1 text-xs font-semibold text-slate-950"
                            >
                              Approve Now
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSingleProposalAction(prop.id, "reject")}
                              className="rounded-lg bg-rose-500 px-2.5 py-1 text-xs font-semibold text-slate-950"
                            >
                              Reject Now
                            </button>
                          </div>
                        )}
                      </div>

                      {prop.potentialConflicts.length > 0 && (
                        <p className="mt-2 rounded-lg border border-amber-500/40 bg-amber-950/30 p-2 text-xs text-amber-200">
                          Conflict Warning: {prop.potentialConflicts.join("; ")}
                        </p>
                      )}

                      <div className="mt-2 text-xs text-slate-400">
                        Evidence:{" "}
                        {prop.evidence
                          .map(
                            (ev) =>
                              `${ev.sceneId}${ev.beatId ? `/${ev.beatId}` : ""}${ev.quote ? ` ("${ev.quote}")` : ""}`,
                          )
                          .join(", ")}
                      </div>

                      {isEditingThis && (
                        <div className="mt-3 space-y-2 border-t border-borderSubtle pt-3">
                          <div className="grid gap-3 md:grid-cols-3">
                            <div>
                              <label
                                htmlFor={`prop-scope-${prop.id}`}
                                className="block text-xs text-slate-300"
                              >
                                Scope
                              </label>
                              <select
                                id={`prop-scope-${prop.id}`}
                                value={propEditScope}
                                onChange={(e) => setPropEditScope(e.target.value as EventScope)}
                                className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-2 py-1 text-xs text-white"
                              >
                                <option value="EPISODE">EPISODE</option>
                                <option value="ARC">ARC</option>
                                <option value="UNIVERSE">UNIVERSE</option>
                                <option value="CHARACTER">CHARACTER</option>
                                <option value="PROPOSED">PROPOSED</option>
                              </select>
                            </div>
                            <div className="md:col-span-2">
                              <label
                                htmlFor={`prop-rat-${prop.id}`}
                                className="block text-xs text-slate-300"
                              >
                                Rationale
                              </label>
                              <input
                                id={`prop-rat-${prop.id}`}
                                value={propEditRationale}
                                onChange={(e) => setPropEditRationale(e.target.value)}
                                className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-2 py-1 text-xs text-white"
                              />
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleSaveProposalEdit(prop.id)}
                              className="rounded-lg bg-accent px-3 py-1 text-xs font-semibold text-slate-950"
                            >
                              Save Proposal Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingPropId(null)}
                              className="rounded-lg border border-borderSubtle px-3 py-1 text-xs text-slate-300"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === "versions" && (
          <div className="space-y-3 text-sm">
            <h2 className="text-base font-semibold text-white">
              Episode Version History ({versions.length})
            </h2>
            {versions.length === 0 ? (
              <p className="text-slate-400">No draft versions generated yet.</p>
            ) : (
              versions.map((ver) => {
                const isOpen = expandedVersionId === ver.id;
                return (
                  <div key={ver.id} className="rounded-xl border border-borderSubtle bg-canvas p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-surfaceElevated px-2 py-0.5 font-mono text-xs font-semibold text-accent">
                            v{ver.version}
                          </span>
                          {ver.isPublished && (
                            <span className="rounded-full bg-emerald-950/60 px-2 py-0.5 text-xs font-semibold text-emerald-300">
                              ✓ Published
                            </span>
                          )}
                          <span className="font-medium text-white">
                            {ver.changeSummary ? ver.changeSummary : `Episode v${ver.version}`}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-400">
                          {ver.narrationWordCount} spoken words ·{" "}
                          {new Date(ver.createdAt).toLocaleString()}
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => setExpandedVersionId(isOpen ? null : ver.id)}
                        className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-borderStrong hover:text-white"
                      >
                        {isOpen ? "Hide Script" : "View Rendered Script"}
                      </button>
                    </div>
                    {isOpen && (
                      <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-borderSubtle bg-surface p-3 font-mono text-xs text-slate-300">
                        {ver.renderedContent}
                      </pre>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      <RejectDraftDialog
        open={rejectOpen}
        title={`Reject draft v${episode.currentDraftVersion} of ${episode.title}?`}
        submitting={busy}
        onClose={() => setRejectOpen(false)}
        onConfirm={handleRejectDraft}
      />
    </AppShell>
  );
}

export default function EpisodeReviewStudioPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <p className="text-sm text-slate-300">Loading Episode Review Studio…</p>
        </AppShell>
      }
    >
      <EpisodeReviewContent />
    </Suspense>
  );
}

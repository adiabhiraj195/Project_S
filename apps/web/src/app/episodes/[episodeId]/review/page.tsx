"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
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
import {
  EpisodeStatusBadge,
  VersionGenerationStatusBadge,
  VersionReviewStatusBadge,
} from "../../../../components/StatusBadge";
import { GenerateAnotherFormatDialog } from "../../../../components/episode/GenerateAnotherFormatDialog";
import { RejectDraftDialog } from "../../../../components/universe/RejectDraftDialog";
import { ApiClientError, apiClient } from "../../../../lib/api-client";
import { getEpisodeFormatLabel, getEpisodeFormatOptions } from "../../../../lib/episode-formats";
import { replaceBrowserUrl, useUrlSearchParamState } from "../../../../lib/use-url-search-param-state";
import type {
  CanonicalOutputFormat,
  CharacterDto,
  EpisodeDto,
  EpisodeVersionDto,
  GenerationRunDto,
  ProposedMemoryChangeDto,
} from "../../../../lib/types";

type ReviewTab = "script" | "quality" | "proposals" | "versions";
type ProposalBatchChoice = "approve" | "reject" | "hold";
const VALID_REVIEW_TABS = new Set<ReviewTab>(["script", "quality", "proposals", "versions"]);
const ACTIVE_CONVERSION_GEN_STATUSES = new Set([
  "queued",
  "generating",
  "validating",
  "evaluating",
]);

function resolveVersionFormat(ep: EpisodeDto, ver: EpisodeVersionDto): OutputFormat {
  return ver.outputFormat ?? ver.structuredContent.outputFormat ?? ep.outputFormat ?? ep.format;
}

function isApprovedVersion(ep: EpisodeDto, ver: EpisodeVersionDto): boolean {
  return (
    ver.reviewStatus === "approved" ||
    ver.isPublished ||
    (ep.publishedVersionId === ver.id && (ep.status === "published" || ep.status === "approved"))
  );
}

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

const resolveReviewTab = (raw: string | null): ReviewTab =>
  raw && VALID_REVIEW_TABS.has(raw as ReviewTab) ? (raw as ReviewTab) : "script";

const resolveOptionalVersionId = (raw: string | null): string | null =>
  raw && raw.trim().length > 0 ? raw : null;

function EpisodeReviewContent() {
  const { user, loading: authLoading } = useRequireAuth();
  const params = useParams<{ episodeId: string }>();
  const episodeId = params.episodeId;

  const [tab, setTab] = useUrlSearchParamState<ReviewTab>("tab", resolveReviewTab);
  const [selectedVersionId, setSelectedVersionId] = useUrlSearchParamState<string | null>(
    "versionId",
    resolveOptionalVersionId,
  );

  const buildStudioUrl = (nextTab: ReviewTab, nextVersionId: string | null): string => {
    const query = new URLSearchParams({ tab: nextTab });
    if (nextVersionId) {
      query.set("versionId", nextVersionId);
    }
    return `/episodes/${episodeId}/review?${query.toString()}`;
  };

  const handleSelectTab = (nextTab: ReviewTab) => {
    setTab(nextTab, buildStudioUrl(nextTab, selectedVersionId));
  };

  const handleInspectVersion = (versionId: string | null, targetTab?: ReviewTab) => {
    const nextTab = targetTab ?? tab;
    setSelectedVersionId(versionId);
    setEditingScript(false);
    if (targetTab) {
      setTab(nextTab);
    }
    replaceBrowserUrl(buildStudioUrl(nextTab, versionId));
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
  const [rejectTargetVersion, setRejectTargetVersion] = useState<EpisodeVersionDto | null>(null);
  const [expandedVersionId, setExpandedVersionId] = useState<string | null>(null);
  const [formatDialogSourceVersion, setFormatDialogSourceVersion] =
    useState<EpisodeVersionDto | null>(null);

  // Regenerate drawer
  const [regenOpen, setRegenOpen] = useState(false);
  const [regenPrompt, setRegenPrompt] = useState("");
  const [regenFormat, setRegenFormat] = useState<OutputFormat>("novel_prose");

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

  const activeRuns = useMemo(
    () =>
      runs.filter(
        (r) =>
          (r.workflowType === "episode" || r.workflowType === "episode_format_conversion") &&
          (r.status === "queued" || r.status === "running" || r.status === "revising"),
      ),
    [runs],
  );

  const canonicalDraftVersion = useMemo(() => {
    if (!episode || versions.length === 0) return null;
    return (
      versions.find((v) => v.version === episode.currentDraftVersion) ??
      versions.find((v) => v.id === episode.publishedVersionId) ??
      versions[0] ??
      null
    );
  }, [episode, versions]);

  const currentVersion = useMemo(() => {
    if (!episode || versions.length === 0) return null;
    if (selectedVersionId) {
      const explicit = versions.find((v) => v.id === selectedVersionId);
      if (explicit) return explicit;
    }
    return canonicalDraftVersion;
  }, [episode, versions, selectedVersionId, canonicalDraftVersion]);

  const versionMap = useMemo(() => new Map(versions.map((v) => [v.id, v])), [versions]);

  const episodeIsApproved = Boolean(
    episode && (episode.status === "published" || episode.status === "approved"),
  );

  const canonicalApprovedVersion = useMemo(() => {
    if (!episode || !episodeIsApproved || versions.length === 0) return null;
    if (episode.publishedVersionId) {
      const pub = versions.find((v) => v.id === episode.publishedVersionId);
      if (pub) return pub;
    }
    return versions.find((v) => isApprovedVersion(episode, v)) ?? null;
  }, [episode, episodeIsApproved, versions]);

  const activeConversionTargetFormats = useMemo(() => {
    const active = new Set<string>();
    if (!episode) return active;
    for (const ver of versions) {
      if (ver.generationStatus && ACTIVE_CONVERSION_GEN_STATUSES.has(ver.generationStatus)) {
        active.add(resolveVersionFormat(episode, ver));
      }
    }
    for (const run of runs) {
      if (
        run.workflowType === "episode_format_conversion" &&
        (run.status === "queued" || run.status === "running" || run.status === "revising")
      ) {
        const tf = run.input["targetFormat"];
        if (typeof tf === "string") {
          active.add(tf);
        }
      }
    }
    return active;
  }, [episode, versions, runs]);

  const approvedTargetFormats = useMemo(() => {
    const approved = new Set<string>();
    if (!episode) return approved;
    for (const ver of versions) {
      if (isApprovedVersion(episode, ver)) {
        approved.add(resolveVersionFormat(episode, ver));
      }
    }
    return approved;
  }, [episode, versions]);

  const inspectedIsAlternate = Boolean(currentVersion?.sourceVersionId);
  const inspectedIsApproved = Boolean(
    episode && currentVersion && isApprovedVersion(episode, currentVersion),
  );
  const defaultConversionSource =
    inspectedIsApproved && currentVersion ? currentVersion : canonicalApprovedVersion;

  const charNameMap = useMemo(() => new Map(characters.map((c) => [c.id, c.name])), [characters]);

  const unresolvedBlockers = useMemo(() => {
    const findings = currentVersion?.continuityReport?.findings ?? [];
    return findings.filter((f) => f.severity === "blocker" && !f.acknowledgedAsIntentional);
  }, [currentVersion]);

  const preservationBlockers = currentVersion?.storyPreservationReport?.blockerCount ?? 0;
  const formatValidationBlockers =
    currentVersion?.qualityEvaluation?.formatValidation &&
    !currentVersion.qualityEvaluation.formatValidation.passed
      ? currentVersion.qualityEvaluation.formatValidation.blockerCount
      : 0;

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

  const handleStartFormatConversion = async (params: {
    targetFormat: CanonicalOutputFormat;
    instructions?: string;
  }) => {
    if (!episode || !formatDialogSourceVersion) return;
    setBusy(true);
    setError(null);
    setBanner(null);
    try {
      const dispatch = await apiClient.convertEpisodeFormat(episode.id, {
        sourceVersionId: formatDialogSourceVersion.id,
        targetFormat: params.targetFormat,
        ...(params.instructions ? { instructions: params.instructions } : {}),
      });
      setRuns((prev) => [dispatch.run, ...prev.filter((r) => r.id !== dispatch.run.id)]);
      setFormatDialogSourceVersion(null);
      handleInspectVersion(dispatch.version.id, "versions");
      setBanner(
        `Queued ${getEpisodeFormatLabel(params.targetFormat)} conversion (v${dispatch.version.version}) from v${formatDialogSourceVersion.version}. Original canon remains untouched.`,
      );
      await loadStudio();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Failed to start alternate format conversion.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleApproveConvertedVersion = async (targetVersion: EpisodeVersionDto) => {
    if (!episode) return;
    setBusy(true);
    setError(null);
    setBanner(null);

    const cleanNotes: Record<string, string> = {};
    for (const [findingId, note] of Object.entries(warningNotes)) {
      if (note.trim().length > 0) cleanNotes[findingId] = note.trim();
    }

    try {
      const res = await apiClient.reviewEpisodeVersion(episode.id, targetVersion.id, {
        decision: "approve",
        intentionalWarningNotes: cleanNotes,
        ...(reviewComment.trim() ? { comment: reviewComment.trim() } : {}),
      });
      setBanner(
        `Approved alternate format version v${res.version.version} (${getEpisodeFormatLabel(
          resolveVersionFormat(episode, res.version),
        )}). Original published episode remains unchanged.`,
      );
      await loadStudio();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Failed to approve converted version.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRejectConvertedVersion = async (reason: string) => {
    if (!episode || !rejectTargetVersion) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient.reviewEpisodeVersion(episode.id, rejectTargetVersion.id, {
        decision: "reject",
        intentionalWarningNotes: {},
        ...(reason ? { comment: reason } : {}),
      });
      setRejectTargetVersion(null);
      setBanner(
        `Rejected alternate format version v${res.version.version}. Original approved episode remains unchanged.`,
      );
      await loadStudio();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Failed to reject converted version.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerateConvertedVersion = async (targetVersion: EpisodeVersionDto) => {
    if (!episode) return;
    setBusy(true);
    setError(null);
    setBanner(null);
    try {
      const dispatch = await apiClient.regenerateEpisodeVersion(episode.id, targetVersion.id, {});
      setRuns((prev) => [dispatch.run, ...prev.filter((r) => r.id !== dispatch.run.id)]);
      handleInspectVersion(dispatch.version.id, "versions");
      setBanner(
        `Queued regenerated ${getEpisodeFormatLabel(
          resolveVersionFormat(episode, dispatch.version),
        )} version (v${dispatch.version.version}).`,
      );
      await loadStudio();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Failed to queue alternate format regeneration.",
      );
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
          href={
            selectedVersionId
              ? `/episodes/${episode.id}?versionId=${encodeURIComponent(selectedVersionId)}`
              : `/episodes/${episode.id}`
          }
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
              {currentVersion && (
                <span className="rounded-md border border-borderSubtle bg-surfaceElevated px-2 py-0.5 font-mono text-xs text-slate-300">
                  {inspectedIsAlternate
                    ? `Converted v${currentVersion.version}`
                    : `Draft v${currentVersion.version}`}
                </span>
              )}
              {currentVersion?.generationStatus && inspectedIsAlternate && (
                <VersionGenerationStatusBadge status={currentVersion.generationStatus} />
              )}
              {currentVersion && (
                <VersionReviewStatusBadge
                  status={currentVersion.reviewStatus}
                  isPublished={currentVersion.isPublished}
                />
              )}
              <span className="text-xs text-slate-400">
                {getEpisodeFormatLabel(
                  currentVersion
                    ? resolveVersionFormat(episode, currentVersion)
                    : (episode.outputFormat ?? episode.format),
                )}{" "}
                · {episode.durationMinutes} min ({episode.narrationWordsPerMinute} WPM)
                {currentVersion ? ` · ${currentVersion.narrationWordCount} spoken words` : ""}
              </span>
            </div>
            <h1 className="mt-3 font-editorial text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              {episode.title}
            </h1>
            <p className="mt-1.5 max-w-3xl text-sm text-slate-300">{episode.synopsis}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {inspectedIsAlternate && currentVersion ? (
              <>
                {currentVersion.reviewStatus === "pending_review" &&
                  (currentVersion.generationStatus ?? "completed") === "completed" && (
                    <>
                      <button
                        type="button"
                        disabled={
                          busy ||
                          preservationBlockers > 0 ||
                          formatValidationBlockers > 0 ||
                          unresolvedBlockers.length > 0
                        }
                        onClick={() => void handleApproveConvertedVersion(currentVersion)}
                        data-testid="approve-converted-version-btn"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-60"
                      >
                        <CheckCircleIcon className="h-4 w-4" />
                        <span>{busy ? "Approving…" : "Approve Version"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setRejectTargetVersion(currentVersion)}
                        data-testid="reject-converted-version-btn"
                        className="rounded-lg border border-rose-500/50 bg-rose-950/40 px-3 py-2 text-sm font-medium text-rose-200 transition hover:bg-rose-950/70"
                      >
                        Reject Version
                      </button>
                    </>
                  )}
                {!ACTIVE_CONVERSION_GEN_STATUSES.has(
                  currentVersion.generationStatus ?? "completed",
                ) &&
                  currentVersion.reviewStatus !== "approved" &&
                  !currentVersion.isPublished && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRegenerateConvertedVersion(currentVersion)}
                      data-testid="regenerate-converted-version-btn"
                      className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-2 text-sm font-medium text-white transition hover:border-borderStrong"
                    >
                      Regenerate Format
                    </button>
                  )}
                {episodeIsApproved && isApprovedVersion(episode, currentVersion) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setFormatDialogSourceVersion(currentVersion)}
                    data-testid="generate-another-format-btn"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-accentHover disabled:opacity-60"
                  >
                    <SparklesIcon className="h-4 w-4" />
                    <span>Generate Another Format</span>
                  </button>
                )}
              </>
            ) : (
              <>
                {currentVersion &&
                  episode.status !== "published" &&
                  episode.status !== "approved" && (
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
                {episodeIsApproved && defaultConversionSource && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setFormatDialogSourceVersion(defaultConversionSource)}
                    data-testid="generate-another-format-btn"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-accentHover disabled:opacity-60"
                  >
                    <SparklesIcon className="h-4 w-4" />
                    <span>Generate Another Format</span>
                  </button>
                )}
                {!episodeIsApproved && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setRegenOpen((prev) => !prev)}
                    className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-2 text-sm font-medium text-white transition hover:border-borderStrong"
                  >
                    Regenerate Draft
                  </button>
                )}
                {episode.status !== "published" &&
                  episode.status !== "approved" &&
                  currentVersion && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setRejectOpen(true)}
                      className="rounded-lg border border-rose-500/50 bg-rose-950/40 px-3 py-2 text-sm font-medium text-rose-200 transition hover:bg-rose-950/70"
                    >
                      Reject Draft
                    </button>
                  )}
              </>
            )}
          </div>
        </div>

        {inspectedIsAlternate && currentVersion && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-950/20 px-4 py-2.5 text-xs text-amber-100">
            <span>
              Viewing alternate{" "}
              <strong className="font-semibold text-white">
                {getEpisodeFormatLabel(resolveVersionFormat(episode, currentVersion))}
              </strong>{" "}
              version (v{currentVersion.version})
              {(() => {
                const sourceVer = currentVersion.sourceVersionId
                  ? versionMap.get(currentVersion.sourceVersionId)
                  : undefined;
                if (!sourceVer) return "";
                const srcFmt = currentVersion.sourceFormat ?? resolveVersionFormat(episode, sourceVer);
                return ` converted from v${sourceVer.version} (${getEpisodeFormatLabel(srcFmt)})`;
              })()}
              . Reviewing this version does not alter the original approved episode.
            </span>
            {canonicalDraftVersion && (
              <button
                type="button"
                onClick={() => handleInspectVersion(null)}
                className="font-semibold text-accent hover:underline"
              >
                Switch to Original v{canonicalDraftVersion.version}
              </button>
            )}
          </div>
        )}

        {(unresolvedBlockers.length > 0 ||
          preservationBlockers > 0 ||
          formatValidationBlockers > 0) && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-lg border border-rose-500/50 bg-rose-950/50 p-3 text-xs text-rose-200"
          >
            <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
            <span>
              {inspectedIsAlternate
                ? `Approval is blocked until blockers are resolved (${preservationBlockers} preservation, ${formatValidationBlockers} format, ${unresolvedBlockers.length} continuity). Regenerate this version if needed.`
                : `Publish is blocked until ${unresolvedBlockers.length} continuity blocker(s) are fixed in the script or regenerated.`}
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

      {activeRuns.length > 0 && (
        <div className="mt-4 space-y-3">
          {activeRuns.map((run) => (
            <GenerationRunTracker
              key={run.id}
              runId={run.id}
              initialRun={run}
              onStatusChange={(next) => {
                setRuns((prev) => [next, ...prev.filter((r) => r.id !== next.id)]);
                if (
                  next.status === "awaiting_review" ||
                  next.status === "approved" ||
                  next.status === "failed" ||
                  next.status === "rejected"
                ) {
                  if (
                    next.workflowType === "episode_format_conversion" &&
                    next.status === "awaiting_review" &&
                    typeof next.input["targetVersionId"] === "string"
                  ) {
                    const nextTargetVersionId = next.input["targetVersionId"];
                    setSelectedVersionId(
                      nextTargetVersionId,
                      buildStudioUrl(tab, nextTargetVersionId),
                    );
                  }
                  void loadStudio();
                }
              }}
            />
          ))}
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
                    Showing Version v{currentVersion.version} ·{" "}
                    {getEpisodeFormatLabel(resolveVersionFormat(episode, currentVersion))} ·{" "}
                    {currentVersion.wordCount} total words · {currentVersion.narrationWordCount}{" "}
                    spoken narration words
                  </p>
                  {!inspectedIsAlternate && !episodeIsApproved && (
                    <button
                      type="button"
                      onClick={() => setEditingScript((prev) => !prev)}
                      className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-semibold text-accent hover:border-accent"
                    >
                      {editingScript ? "Close Script Editor" : "Edit Script & Beats"}
                    </button>
                  )}
                </div>

                {currentVersion.structuredContent.formatPayload?.outputFormat ===
                  "interactive_fiction" && (
                  <div className="rounded-xl border border-indigo-400/30 bg-indigo-950/20 p-4 text-xs text-slate-200">
                    <p className="font-semibold text-indigo-200">
                      Interactive Fiction Canon Separation
                    </p>
                    {currentVersion.structuredContent.formatPayload.canonAnchors.length > 0 && (
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-300">
                        {currentVersion.structuredContent.formatPayload.canonAnchors.map(
                          (anchor, idx) => (
                            <li key={`${anchor}-${idx}`}>{anchor}</li>
                          ),
                        )}
                      </ul>
                    )}
                    <p className="mt-2 text-slate-400">
                      Canon continuation paths are marked separately from hypothetical alternative
                      branches below and never mutate universe canon automatically.
                    </p>
                  </div>
                )}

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
                        key={`${scene.id}-${sIdx}`}
                        className="space-y-3 rounded-xl border border-borderSubtle bg-canvas p-4"
                      >
                        <h3 className="font-mono text-xs font-semibold text-accent">
                          Scene {scene.sequence}: {scene.heading}
                        </h3>
                        {scene.beats.map((beat, bIdx) => {
                          const beatKey = `${beat.id}-${bIdx}`;
                          if (
                            beat.type !== "dialogue" &&
                            beat.type !== "narration" &&
                            beat.type !== "action"
                          ) {
                            return (
                              <p key={beatKey} className="text-xs text-slate-400">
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
                          const beatInputId = `beat-${sIdx}-${scene.id}-${bIdx}-${beat.id}`;
                          return (
                            <div key={beatKey}>
                              <label
                                htmlFor={beatInputId}
                                className="block text-xs font-medium text-slate-300"
                              >
                                {speakerLabel}
                              </label>
                              <textarea
                                id={beatInputId}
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
                        {currentVersion.qualityEvaluation.formatValidation.issues.map(
                          (issue, idx) => (
                            <li key={`${issue.id}-${idx}`}>
                              <span className="font-mono uppercase text-slate-400">
                                [{issue.severity}]
                              </span>{" "}
                              {issue.message}
                            </li>
                          ),
                        )}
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
              aria-labelledby="story-preservation-heading"
              className="space-y-3 border-t border-borderSubtle pt-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="story-preservation-heading" className="text-base font-semibold text-white">
                  Story Preservation Audit
                </h2>
                {currentVersion?.storyPreservationReport && (
                  <div className="flex items-center gap-2">
                    <span className="rounded-lg border border-borderSubtle bg-canvas px-2.5 py-1 font-mono text-xs font-semibold text-accent">
                      Preservation {currentVersion.storyPreservationReport.preservationScore.toFixed(1)} / 10
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        currentVersion.storyPreservationReport.passed
                          ? "bg-emerald-950/60 text-emerald-300"
                          : "bg-rose-950/60 text-rose-200"
                      }`}
                    >
                      {currentVersion.storyPreservationReport.passed
                        ? "✓ Story Preserved"
                        : `✕ ${currentVersion.storyPreservationReport.blockerCount} Critical Issue(s)`}
                    </span>
                  </div>
                )}
              </div>

              {!currentVersion?.storyPreservationReport ? (
                <p className="text-xs text-slate-400">
                  {inspectedIsAlternate
                    ? "Story preservation report will populate once conversion validation completes."
                    : "Canonical source episode version (no format conversion preservation diff required)."}
                </p>
              ) : (
                <div className="space-y-3">
                  <p className="rounded-xl border border-borderSubtle bg-canvas p-3.5 text-xs text-slate-300">
                    {currentVersion.storyPreservationReport.summary}
                  </p>
                  {currentVersion.storyPreservationReport.findings.length === 0 ? (
                    <p className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3.5 text-xs text-emerald-300">
                      <CheckCircleIcon className="h-4 w-4" />
                      <span>
                        All story events, character motivations, revelations, and outcomes preserved.
                      </span>
                    </p>
                  ) : (
                    currentVersion.storyPreservationReport.findings.map((finding, idx) => {
                      const presInputId = `pres-note-${finding.id}-${idx}`;
                      return (
                        <div
                          key={`${finding.id}-${idx}`}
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
                            {finding.targetLocationRef && (
                              <span className="font-mono text-slate-400">
                                {finding.targetLocationRef}
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 text-slate-200">{finding.message}</p>
                          {finding.sourceReference && (
                            <p className="mt-1 text-xs text-slate-400">
                              Source: {finding.sourceReference}
                            </p>
                          )}
                          {finding.recommendedFix && (
                            <p className="mt-1 text-xs text-amber-200/90">
                              Recommended: {finding.recommendedFix}
                            </p>
                          )}
                          {finding.severity === "warning" && !finding.acknowledgedAsIntentional && (
                            <div className="mt-2">
                              <label
                                htmlFor={presInputId}
                                className="block text-xs text-amber-200"
                              >
                                Adaptation Note (optional)
                              </label>
                              <input
                                id={presInputId}
                                value={warningNotes[finding.id] ?? ""}
                                onChange={(e) =>
                                  setWarningNotes((prev) => ({
                                    ...prev,
                                    [finding.id]: e.target.value,
                                  }))
                                }
                                placeholder="Explain intentional format adaptation..."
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
                      );
                    })
                  )}
                </div>
              )}
            </section>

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
                  {currentVersion.continuityReport.findings.map((finding, idx) => {
                    const noteInputId = `note-${finding.id}-${idx}`;
                    return (
                      <div
                        key={`${finding.id}-${idx}`}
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
                              htmlFor={noteInputId}
                              className="block text-xs text-amber-200"
                            >
                              Intentional Warning Note (optional acknowledgment)
                            </label>
                            <input
                              id={noteInputId}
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
                    );
                  })}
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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-white">
                Episode Versions &amp; Format Conversions ({versions.length})
              </h2>
              {episodeIsApproved && defaultConversionSource && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setFormatDialogSourceVersion(defaultConversionSource)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/20"
                >
                  <SparklesIcon className="h-3.5 w-3.5" />
                  <span>Generate Another Format</span>
                </button>
              )}
            </div>
            {versions.length === 0 ? (
              <p className="text-slate-400">No draft versions generated yet.</p>
            ) : (
              versions.map((ver) => {
                const isOpen = expandedVersionId === ver.id;
                const isInspected = currentVersion?.id === ver.id;
                const verFormat = resolveVersionFormat(episode, ver);
                const sourceVer = ver.sourceVersionId ? versionMap.get(ver.sourceVersionId) : null;
                const verIsAlt = Boolean(ver.sourceVersionId);
                const verGenStatus = ver.generationStatus ?? "completed";
                const verIsActive = ACTIVE_CONVERSION_GEN_STATUSES.has(verGenStatus);
                const verApproved = isApprovedVersion(episode, ver);
                const verBlockers =
                  (ver.storyPreservationReport?.blockerCount ?? 0) +
                  (ver.qualityEvaluation?.formatValidation &&
                  !ver.qualityEvaluation.formatValidation.passed
                    ? ver.qualityEvaluation.formatValidation.blockerCount
                    : 0) +
                  (ver.continuityReport?.findings.filter(
                    (f) => f.severity === "blocker" && !f.acknowledgedAsIntentional,
                  ).length ?? 0);

                return (
                  <div
                    key={ver.id}
                    data-testid={`episode-version-card-v${ver.version}`}
                    className={`rounded-xl border p-4 ${
                      isInspected
                        ? "border-accent/60 bg-amber-950/10"
                        : "border-borderSubtle bg-canvas"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-surfaceElevated px-2 py-0.5 font-mono text-xs font-semibold text-accent">
                            v{ver.version}
                          </span>
                          <span className="rounded-md border border-borderSubtle bg-surface px-2 py-0.5 text-xs font-medium text-white">
                            {getEpisodeFormatLabel(verFormat)}
                          </span>
                          {verIsAlt && (
                            <VersionGenerationStatusBadge status={verGenStatus} />
                          )}
                          <VersionReviewStatusBadge
                            status={ver.reviewStatus}
                            isPublished={ver.isPublished}
                          />
                          {isInspected && (
                            <span className="rounded-full border border-accent/40 bg-accent/15 px-2 py-0.5 text-[11px] font-semibold text-accent">
                              Inspecting
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-medium text-slate-200">
                          {ver.changeSummary ? ver.changeSummary : `Episode v${ver.version}`}
                        </p>
                        <p className="text-xs text-slate-400">
                          {verIsAlt
                            ? `Derived from v${sourceVer?.version ?? "?"} (${getEpisodeFormatLabel(
                                ver.sourceFormat ??
                                  (sourceVer
                                    ? resolveVersionFormat(episode, sourceVer)
                                    : episode.format),
                              )}) · `
                            : "Original Episode Track · "}
                          {ver.narrationWordCount} spoken words ·{" "}
                          {new Date(ver.createdAt).toLocaleString()}
                          {ver.qualityEvaluation
                            ? ` · Quality ${ver.qualityEvaluation.overallScore.toFixed(1)}/10`
                            : ""}
                          {ver.storyPreservationReport
                            ? ` · Preservation ${ver.storyPreservationReport.preservationScore.toFixed(1)}/10`
                            : ""}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleInspectVersion(ver.id, "script")}
                          className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-borderStrong hover:text-white"
                        >
                          Open / Review
                        </button>
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => setExpandedVersionId(isOpen ? null : ver.id)}
                          className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-borderStrong hover:text-white"
                        >
                          {isOpen ? "Hide Script" : "Preview Script"}
                        </button>
                        {verIsAlt && verGenStatus === "completed" && ver.reviewStatus === "pending_review" && (
                          <>
                            <button
                              type="button"
                              disabled={busy || verBlockers > 0}
                              onClick={() => void handleApproveConvertedVersion(ver)}
                              className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setRejectTargetVersion(ver)}
                              className="rounded-lg border border-rose-500/50 bg-rose-950/40 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-950/70"
                            >
                              Reject
                            </button>
                          </>
                        )}
                        {verIsAlt && !verIsActive && !verApproved && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRegenerateConvertedVersion(ver)}
                            className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-borderStrong"
                          >
                            Regenerate
                          </button>
                        )}
                        {episodeIsApproved && verApproved && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setFormatDialogSourceVersion(ver)}
                            className="rounded-lg border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/20"
                          >
                            Generate Another Format
                          </button>
                        )}
                      </div>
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

      <RejectDraftDialog
        open={Boolean(rejectTargetVersion)}
        title={
          rejectTargetVersion
            ? `Reject ${getEpisodeFormatLabel(resolveVersionFormat(episode, rejectTargetVersion))} version v${rejectTargetVersion.version}?`
            : "Reject alternate format version?"
        }
        submitting={busy}
        onClose={() => setRejectTargetVersion(null)}
        onConfirm={handleRejectConvertedVersion}
      />

      {formatDialogSourceVersion && (
        <GenerateAnotherFormatDialog
          open={Boolean(formatDialogSourceVersion)}
          episodeTitle={episode.title}
          sourceVersionNumber={formatDialogSourceVersion.version}
          sourceFormat={resolveVersionFormat(episode, formatDialogSourceVersion)}
          activeTargetFormats={activeConversionTargetFormats}
          approvedTargetFormats={approvedTargetFormats}
          submitting={busy}
          onClose={() => setFormatDialogSourceVersion(null)}
          onConfirm={handleStartFormatConversion}
        />
      )}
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

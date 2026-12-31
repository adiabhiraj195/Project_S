"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiClientError, apiClient } from "../../lib/api-client";
import type {
  ApproveCreationArtifactRequest,
  CreationArtifactDto,
  CreationSessionDetail,
  CreationStage,
} from "../../lib/types";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  GlobeIcon,
  PauseCircleIcon,
  PlayIcon,
  SparklesIcon,
  XIcon,
} from "../Icons";
import { ArtifactPreviewPanel } from "./ArtifactPreviewPanel";
import { ChatTimeline } from "./ChatTimeline";
import { ComposerBar } from "./ComposerBar";

const MILESTONE_STEPS = [
  { id: "concept", label: "Concept" },
  { id: "confirm_universe", label: "Confirm Build" },
  { id: "universe", label: "Universe" },
  { id: "arc", label: "Story Arc" },
  { id: "episode", label: "Episode 1" },
] as const;

function activeMilestoneIndex(stage: CreationStage): number {
  if (stage === "idea_capture" || stage === "concept_review" || stage === "concept_approval") {
    return 0;
  }
  if (stage === "universe_creation_confirmation") {
    return 1;
  }
  if (
    stage === "universe_building" ||
    stage === "world_foundation_review" ||
    stage === "character_review" ||
    stage === "universe_review" ||
    stage === "universe_approval"
  ) {
    return 2;
  }
  if (stage === "arc_building" || stage === "arc_review" || stage === "arc_approval") {
    return 3;
  }
  return 4;
}

export function StoryCreationStudio({ sessionId }: { sessionId: string }) {
  const [detail, setDetail] = useState<CreationSessionDetail | null>(null);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [awaitingAssistant, setAwaitingAssistant] = useState(false);
  const [applyingAlternativeKey, setApplyingAlternativeKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mobileArtifactOpen, setMobileArtifactOpen] = useState(false);

  const mobileDialogRef = useRef<HTMLDialogElement | null>(null);
  const lastActiveArtifactIdRef = useRef<string | null>(null);

  const refreshDetail = useCallback(async () => {
    try {
      const next = await apiClient.getCreationSession(sessionId);
      setDetail(next);
      const latestActiveId = next.activeArtifact?.id ?? null;
      const activeStageShifted = Boolean(
        latestActiveId && latestActiveId !== lastActiveArtifactIdRef.current,
      );
      if (latestActiveId) {
        lastActiveArtifactIdRef.current = latestActiveId;
      }
      setSelectedArtifactId((prev) => {
        if (activeStageShifted && latestActiveId) {
          // Prefer latest active artifact only when active stage artifact shifts
          return latestActiveId;
        }
        if (prev && next.artifacts.some((a) => a.id === prev)) {
          return prev;
        }
        return latestActiveId ?? next.artifacts[0]?.id ?? null;
      });
      setAwaitingAssistant((prev) => {
        const latestMsg = next.recentMessages[next.recentMessages.length - 1];
        if (!latestMsg) return false;
        if (latestMsg.role === "assistant" || latestMsg.role === "system") {
          setApplyingAlternativeKey(null);
          return false;
        }
        return prev;
      });
      setError(null);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Failed to load Story Creation Studio session.",
      );
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void refreshDetail();
  }, [refreshDetail]);

  // SSE subscription + safe background poll fallback
  useEffect(() => {
    const url = apiClient.streamCreationEventsUrl(sessionId);
    const eventSource = new EventSource(url, { withCredentials: true });

    const onProgress = () => {
      void refreshDetail();
    };
    eventSource.addEventListener("progress", onProgress);

    const pollTimer = setInterval(() => {
      void refreshDetail();
    }, 3000);

    return () => {
      eventSource.removeEventListener("progress", onProgress);
      eventSource.close();
      clearInterval(pollTimer);
    };
  }, [sessionId, refreshDetail]);

  // Fast poll while waiting on an immediate turn reply
  useEffect(() => {
    if (!awaitingAssistant) return;
    const fast = setInterval(() => {
      void refreshDetail();
    }, 800);
    return () => clearInterval(fast);
  }, [awaitingAssistant, refreshDetail]);

  // Sync mobile <dialog> open/close cleanly
  useEffect(() => {
    const dialog = mobileDialogRef.current;
    if (!dialog) return;
    if (mobileArtifactOpen && !dialog.open) {
      dialog.showModal();
    } else if (!mobileArtifactOpen && dialog.open) {
      dialog.close();
    }
  }, [mobileArtifactOpen]);

  const selectedArtifact: CreationArtifactDto | null = useMemo(() => {
    if (!detail) return null;
    return (
      detail.artifacts.find((a) => a.id === selectedArtifactId) ??
      detail.activeArtifact ??
      detail.artifacts[0] ??
      null
    );
  }, [detail, selectedArtifactId]);

  const handleSendMessage = async (text: string) => {
    setSending(true);
    setError(null);
    try {
      const clientMessageId =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `msg-${Date.now()}-${Math.random().toString(36).slice(2)}`;

      const res = await apiClient.sendCreationMessage(sessionId, {
        content: text,
        clientMessageId,
      });
      if (res.jobEnqueued) {
        setAwaitingAssistant(true);
      }
      await refreshDetail();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to send message.");
    } finally {
      setSending(false);
    }
  };

  const handleSaveEdit = async (
    artifactId: string,
    expectedRevision: number,
    content: Record<string, unknown>,
    changeSummary: string,
  ) => {
    setBusyAction(true);
    setError(null);
    try {
      const res = await apiClient.patchCreationArtifact(sessionId, artifactId, {
        expectedRevision,
        content,
        changeSummary,
      });
      setSelectedArtifactId(res.artifact.id);
      await refreshDetail();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to save artifact edit.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleApprove = async (artifactId: string, payload: ApproveCreationArtifactRequest) => {
    setBusyAction(true);
    setError(null);
    try {
      const res = await apiClient.approveCreationArtifact(sessionId, artifactId, payload);
      if (res.artifact?.id) {
        setSelectedArtifactId(res.artifact.id);
      }
      await refreshDetail();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to approve artifact.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleAuthorizeUniverse = async (conceptRevision: number, briefRevision: number) => {
    setBusyAction(true);
    setError(null);
    try {
      setAwaitingAssistant(true);
      await apiClient.authorizeUniverseCreation(sessionId, {
        expectedConceptRevision: conceptRevision,
        expectedBriefRevision: briefRevision,
        confirmBuild: true,
      });
      await refreshDetail();
    } catch (err) {
      setAwaitingAssistant(false);
      setError(
        err instanceof ApiClientError ? err.message : "Failed to authorize universe creation.",
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleRevise = async (
    artifactId: string,
    feedback: string,
    requestAlternatives = false,
  ) => {
    setBusyAction(true);
    setError(null);
    try {
      setAwaitingAssistant(true);
      await apiClient.reviseCreationArtifact(sessionId, artifactId, {
        expectedRevision: selectedArtifact?.revision,
        feedback,
        requestAlternatives,
      });
      await refreshDetail();
    } catch (err) {
      setAwaitingAssistant(false);
      setError(err instanceof ApiClientError ? err.message : "Failed to submit revision request.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleGoBack = async (artifactId: string, goBackToStage: CreationStage) => {
    setBusyAction(true);
    setError(null);
    try {
      await apiClient.reviseCreationArtifact(sessionId, artifactId, {
        feedback: `Return to ${goBackToStage}`,
        goBackToStage,
        requestAlternatives: false,
      });
      await refreshDetail();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to switch review stage.");
    } finally {
      setBusyAction(false);
    }
  };

  const handlePauseOrResume = async () => {
    if (!detail) return;
    setBusyAction(true);
    setError(null);
    try {
      if (detail.session.status === "paused") {
        await apiClient.resumeCreationSession(sessionId);
      } else {
        await apiClient.pauseCreationSession(sessionId);
      }
      await refreshDetail();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to update session state.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleApproveChangePlan = async (planId: string) => {
    setBusyAction(true);
    setError(null);
    setAwaitingAssistant(true);
    try {
      await apiClient.approveChangePlan(sessionId, planId, {});
      await refreshDetail();
    } catch (err) {
      setAwaitingAssistant(false);
      setError(err instanceof ApiClientError ? err.message : "Failed to approve change plan.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleRejectChangePlan = async (planId: string) => {
    setBusyAction(true);
    setError(null);
    try {
      await apiClient.rejectChangePlan(sessionId, planId, {});
      await refreshDetail();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to reject change plan.");
    } finally {
      setBusyAction(false);
    }
  };

  const handleSelectAlternativeOption = async (params: {
    alternativeSetId: string;
    alternativeId: string;
    title: string;
    expectedRevision: number;
  }) => {
    const key = `${params.alternativeSetId}:${params.alternativeId}`;
    setApplyingAlternativeKey(key);
    setError(null);
    try {
      const clientMessageId =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `alt-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const res = await apiClient.selectAlternative(sessionId, {
        alternativeSetId: params.alternativeSetId,
        alternativeId: params.alternativeId,
        expectedRevision: params.expectedRevision,
        clientMessageId,
      });
      if (res.jobEnqueued) {
        setAwaitingAssistant(true);
      } else {
        setApplyingAlternativeKey(null);
      }
      await refreshDetail();
    } catch (err) {
      setApplyingAlternativeKey(null);
      setAwaitingAssistant(false);
      setError(
        err instanceof ApiClientError ? err.message : "Could not apply this alternative option.",
      );
      await refreshDetail();
    }
  };

  const handleUndoLastRevision = async () => {
    setBusyAction(true);
    setError(null);
    try {
      const clientMessageId =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `undo-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const res = await apiClient.undoCreationMutation(sessionId, {
        expectedRevision: selectedArtifact?.revision,
        clientMessageId,
      });
      if (res.restoredArtifact?.id) {
        setSelectedArtifactId(res.restoredArtifact.id);
      }
      await refreshDetail();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Failed to undo the previous revision.",
      );
    } finally {
      setBusyAction(false);
    }
  };

  if (loading || !detail) {
    return (
      <div className="space-y-4">
        <div className="h-16 animate-pulse rounded-2xl border border-borderSubtle bg-surface" />
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="h-[60dvh] animate-pulse rounded-2xl border border-borderSubtle bg-surface" />
          <div className="h-[60dvh] animate-pulse rounded-2xl border border-borderSubtle bg-surface" />
        </div>
      </div>
    );
  }

  const { session, progress, artifacts, recentMessages, creativeDecisions, readinessEvaluation } =
    detail;
  const milestoneIdx = activeMilestoneIndex(session.stage);
  const isPaused = session.status === "paused";
  const latestConceptRevision =
    artifacts.find((a) => a.artifactType === "story_concept" && a.status !== "superseded")
      ?.revision ??
    artifacts.find((a) => a.artifactType === "story_concept")?.revision ??
    1;

  return (
    <div className="flex flex-col gap-3">
      {/* Studio Header Bar */}
      <header className="studio-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-accent/35 bg-accent/10 px-2.5 py-0.5 text-[11px] font-semibold text-accent">
              <SparklesIcon className="h-3 w-3" />
              <span>
                {session.mode === "story_director" ? "Story Director" : "Story Creation Studio"}
              </span>
            </span>
            <span className="rounded bg-surfaceElevated px-2 py-0.5 text-[11px] text-slate-300">
              {session.stage.replace(/_/g, " ")}
            </span>
            {isPaused && (
              <span className="rounded border border-amber-500/40 bg-amber-950/60 px-2 py-0.5 text-[11px] text-amber-200">
                Paused
              </span>
            )}
          </div>
          <h1 className="mt-1 truncate text-lg font-semibold text-white sm:text-xl">
            {session.title}
          </h1>
        </div>

        {/* Clean Step Indicator */}
        {session.mode === "onboarding" && (
          <nav aria-label="Creation progress" className="hidden items-center gap-1.5 md:flex">
            {MILESTONE_STEPS.map((step, idx) => {
              const done = idx < milestoneIdx || session.stage === "completed";
              const active = idx === milestoneIdx && session.stage !== "completed";
              return (
                <span
                  key={step.id}
                  aria-current={active ? "step" : undefined}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${
                    done
                      ? "bg-emerald-950/60 text-emerald-300 border border-emerald-500/30"
                      : active
                        ? "bg-accent/15 text-accent border border-accent/40"
                        : "bg-surfaceElevated text-slate-400 border border-borderSubtle"
                  }`}
                >
                  {done && <CheckCircleIcon className="h-3 w-3" />}
                  <span>{step.label}</span>
                </span>
              );
            })}
          </nav>
        )}

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setMobileArtifactOpen(true)}
            className="rounded-lg border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent lg:hidden"
          >
            Inspect Artifact
          </button>

          {session.universeId && (
            <Link
              href={`/universes/${session.universeId}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-accent"
            >
              <GlobeIcon className="h-3.5 w-3.5 text-accent" />
              <span>Universe Home</span>
            </Link>
          )}

          {session.status !== "archived" && (selectedArtifact?.revision ?? 1) > 1 && (
            <button
              type="button"
              disabled={busyAction || isPaused}
              onClick={() => void handleUndoLastRevision()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-borderStrong hover:text-white disabled:opacity-60"
            >
              <span>Undo Change</span>
            </button>
          )}

          {session.status !== "archived" && (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void handlePauseOrResume()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-borderStrong hover:text-white disabled:opacity-60"
            >
              {isPaused ? (
                <>
                  <PlayIcon className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Resume</span>
                </>
              ) : (
                <>
                  <PauseCircleIcon className="h-3.5 w-3.5 text-amber-300" />
                  <span>Pause</span>
                </>
              )}
            </button>
          )}
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-2.5 text-xs text-rose-100"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span>{error}</span>
        </div>
      )}

      {detail.pendingChangePlan && detail.pendingChangePlan.status === "proposed" && (
        <section
          aria-label="Pending structural change plan"
          className="rounded-2xl border border-amber-500/45 bg-amber-950/35 px-4 py-3 text-xs text-amber-100"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-200">
                  Proposed Change Plan ({detail.pendingChangePlan.scope.replace(/_/g, " ")})
                </span>
                <h2 className="text-sm font-semibold text-white">
                  {detail.pendingChangePlan.title}
                </h2>
              </div>
              <p className="text-amber-100/90">{detail.pendingChangePlan.summary}</p>
              <p className="text-[11px] text-amber-200/80">
                Why: {detail.pendingChangePlan.creativeRationale}
              </p>
              {detail.pendingChangePlan.impactReport.impacts.length > 0 && (
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-amber-100/85">
                  {detail.pendingChangePlan.impactReport.impacts.slice(0, 5).map((imp, idx) => (
                    <li key={`${imp.targetArtifactType}-${idx}`}>
                      <strong>{imp.targetTitle}</strong> [{imp.classification.replace(/_/g, " ")}]:{" "}
                      {imp.reason}
                    </li>
                  ))}
                </ul>
              )}
              {detail.pendingChangePlan.impactReport.approvedEpisodeWarnings.length > 0 && (
                <p className="text-[11px] font-medium text-rose-200">
                  Protected Episode Note:{" "}
                  {detail.pendingChangePlan.impactReport.approvedEpisodeWarnings.join(" · ")}
                </p>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => {
                  if (detail.pendingChangePlan) {
                    void handleApproveChangePlan(detail.pendingChangePlan.id);
                  }
                }}
                className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:brightness-110 disabled:opacity-60"
              >
                Approve &amp; Apply Plan
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => {
                  if (detail.pendingChangePlan) {
                    void handleRejectChangePlan(detail.pendingChangePlan.id);
                  }
                }}
                className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-borderStrong hover:text-white disabled:opacity-60"
              >
                Keep Canon &amp; Cancel
              </button>
            </div>
          </div>
        </section>
      )}

      {detail.conceptConsistency && !detail.conceptConsistency.valid && (
        <div
          role="alert"
          className="rounded-xl border border-amber-500/45 bg-amber-950/50 px-4 py-2.5 text-xs text-amber-100"
        >
          <p className="font-semibold text-amber-200">
            Concept Consistency Check Needed Before Approval:
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {detail.conceptConsistency.issues
              .filter((issue) => issue.severity === "error")
              .map((issue, idx) => (
                <li key={`${issue.code}-${idx}`}>{issue.explanation}</li>
              ))}
          </ul>
        </div>
      )}

      {/* Split Workspace */}
      <div className="grid min-h-[70dvh] grid-cols-1 gap-4 lg:h-[calc(100dvh-10rem)] lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        {/* Conversation Column */}
        <section
          aria-label="Creative Director Chat"
          className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-borderSubtle bg-surface"
        >
          <h2 className="visually-hidden">Creative Director Conversation</h2>
          <ChatTimeline
            messages={recentMessages}
            stage={session.stage}
            progress={progress}
            awaitingAssistant={awaitingAssistant}
            alternativeSets={detail.alternativeSets ?? []}
            currentConceptRevision={latestConceptRevision}
            applyingAlternativeKey={applyingAlternativeKey}
            onSelectStarter={handleSendMessage}
            onSelectAlternative={handleSendMessage}
            onSelectAlternativeOption={handleSelectAlternativeOption}
            onRetry={() => handleSendMessage("retry")}
          />
          <ComposerBar
            disabled={isPaused || session.status === "archived"}
            sending={sending}
            placeholder={
              isPaused
                ? "Session paused — click Resume above to continue..."
                : session.mode === "story_director" || session.stage === "completed"
                  ? "Direct your universe (e.g. 'Create Episode 2 focused on Mara')..."
                  : "Share your story idea, give feedback, or type 'you decide'..."
            }
            onSend={handleSendMessage}
          />
        </section>

        {/* Desktop Live Artifact Column */}
        <div className="hidden min-h-0 min-w-0 lg:block">
          <ArtifactPreviewPanel
            stage={session.stage}
            sessionStatus={session.status}
            universeId={session.universeId}
            storyArcId={session.storyArcId}
            episodeId={session.episodeId}
            artifacts={artifacts}
            selectedArtifact={selectedArtifact}
            creativeDecisions={creativeDecisions}
            readinessEvaluation={readinessEvaluation}
            latestConceptRevision={latestConceptRevision}
            defaultEpisodeFormat={session.briefSummary.requestedFormat}
            busy={busyAction}
            onSelectArtifact={(art) => setSelectedArtifactId(art.id)}
            onSaveEdit={handleSaveEdit}
            onApprove={handleApprove}
            onAuthorizeUniverse={handleAuthorizeUniverse}
            onRevise={handleRevise}
            onGoBack={handleGoBack}
          />
        </div>
      </div>

      {/* Accessible Mobile/Tablet Dialog Drawer for Artifact Inspection */}
      <dialog
        ref={mobileDialogRef}
        aria-label="Artifact inspection drawer"
        onClose={() => setMobileArtifactOpen(false)}
        className="m-0 h-dvh max-h-dvh w-full max-w-full bg-surface text-white backdrop:bg-black/75 lg:hidden"
      >
        {mobileArtifactOpen ? (
          <div className="flex h-full flex-col">
            <div className="flex items-center justify-between border-b border-borderSubtle px-4 py-3">
              <span className="text-sm font-semibold text-white">Live Artifact Workspace</span>
              <button
                type="button"
                aria-label="Close artifact drawer"
                onClick={() => setMobileArtifactOpen(false)}
                className="rounded-lg border border-borderSubtle p-1.5 text-slate-300 hover:text-white"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden p-3">
              <ArtifactPreviewPanel
                stage={session.stage}
                sessionStatus={session.status}
                universeId={session.universeId}
                storyArcId={session.storyArcId}
                episodeId={session.episodeId}
                artifacts={artifacts}
                selectedArtifact={selectedArtifact}
                creativeDecisions={creativeDecisions}
                readinessEvaluation={readinessEvaluation}
                latestConceptRevision={latestConceptRevision}
                defaultEpisodeFormat={session.briefSummary.requestedFormat}
                busy={busyAction}
                onSelectArtifact={(art) => setSelectedArtifactId(art.id)}
                onSaveEdit={handleSaveEdit}
                onApprove={handleApprove}
                onAuthorizeUniverse={handleAuthorizeUniverse}
                onRevise={handleRevise}
                onGoBack={handleGoBack}
              />
            </div>
          </div>
        ) : null}
      </dialog>
    </div>
  );
}

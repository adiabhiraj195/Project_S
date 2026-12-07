"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { OutputFormat } from "@story-engine/contracts";
import type {
  ApproveCreationArtifactRequest,
  CharacterCollectionArtifact,
  ConceptReadinessEvaluation,
  CreationArtifactDto,
  CreationArtifactType,
  CreationStage,
  CreativeDecision,
  EpisodeDraftArtifact,
  EpisodeRoadmapArtifact,
  RelationshipOverviewArtifact,
  StoryArcArtifact,
  StoryConceptArtifact,
  UniverseCreationBriefArtifact,
  UniverseSummaryArtifact,
  WorldFoundationArtifact,
} from "../../lib/types";
import { ChooseEpisodeFormatDialog } from "../episode/ChooseEpisodeFormatDialog";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  GlobeIcon,
  HeadphonesIcon,
  PauseIcon,
  PlayIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from "../Icons";

const ARTIFACT_LABELS: Record<CreationArtifactType, string> = {
  story_concept: "Story Concept",
  universe_creation_brief: "Universe Brief",
  world_foundation: "World Foundation",
  character_collection: "Cast & Voices",
  relationship_overview: "Relationships",
  universe_summary: "Universe Summary",
  story_arc: "Story Arc",
  episode_roadmap: "Episode Roadmap",
  episode_draft: "Episode Draft",
};

const DECISION_STATUS_LABELS: Record<CreativeDecision["status"], string> = {
  user_approved: "User Approved",
  user_established: "User Established",
  ai_proposed: "AI Proposed",
  user_rejected: "Excluded",
  needs_clarification: "Needs Clarification",
  superseded: "Superseded",
};

function getApproveButtonLabel(
  artifactType: CreationArtifactType,
  stage: CreationStage,
): string | null {
  if (
    artifactType === "story_concept" &&
    (stage === "concept_review" || stage === "concept_approval")
  ) {
    return "Approve Concept & Prepare Universe Brief";
  }
  if (artifactType === "world_foundation" && stage === "world_foundation_review") {
    return "Approve World Foundation & Review Cast";
  }
  if (
    (artifactType === "character_collection" || artifactType === "relationship_overview") &&
    stage === "character_review"
  ) {
    return "Approve Cast & Finalize Universe";
  }
  if (
    (artifactType === "universe_summary" ||
      artifactType === "world_foundation" ||
      artifactType === "character_collection" ||
      artifactType === "relationship_overview") &&
    (stage === "universe_review" || stage === "universe_approval")
  ) {
    return "Approve Universe & Generate Arc";
  }
  if (
    (artifactType === "story_arc" || artifactType === "episode_roadmap") &&
    (stage === "arc_review" || stage === "arc_approval" || stage === "story_director")
  ) {
    return "Approve Arc & Build Episode 1";
  }
  if (
    artifactType === "episode_draft" &&
    (stage === "episode_review" || stage === "episode_approval" || stage === "story_director")
  ) {
    return "Approve & Publish Episode";
  }
  return null;
}

export function ArtifactPreviewPanel({
  stage,
  sessionStatus,
  universeId,
  storyArcId,
  episodeId,
  artifacts,
  selectedArtifact,
  creativeDecisions = [],
  readinessEvaluation = null,
  latestConceptRevision = 1,
  defaultEpisodeFormat = null,
  busy,
  onSelectArtifact,
  onSaveEdit,
  onApprove,
  onAuthorizeUniverse,
  onRevise,
  onGoBack,
}: {
  stage: CreationStage;
  sessionStatus: string;
  universeId: string | null;
  storyArcId: string | null;
  episodeId: string | null;
  artifacts: CreationArtifactDto[];
  selectedArtifact: CreationArtifactDto | null;
  creativeDecisions?: CreativeDecision[];
  readinessEvaluation?: ConceptReadinessEvaluation | null;
  latestConceptRevision?: number;
  defaultEpisodeFormat?: OutputFormat | null;
  busy: boolean;
  onSelectArtifact: (artifact: CreationArtifactDto) => void;
  onSaveEdit: (
    artifactId: string,
    expectedRevision: number,
    content: Record<string, unknown>,
    changeSummary: string,
  ) => Promise<void>;
  onApprove: (artifactId: string, payload: ApproveCreationArtifactRequest) => Promise<void>;
  onAuthorizeUniverse?: (conceptRevision: number, briefRevision: number) => Promise<void>;
  onRevise: (artifactId: string, feedback: string, requestAlternatives?: boolean) => Promise<void>;
  onGoBack: (artifactId: string, goBackToStage: CreationStage) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draftContent, setDraftContent] = useState<Record<string, unknown>>({});
  const [changeNote, setChangeNote] = useState("");
  const [revisionPrompt, setRevisionPrompt] = useState("");
  const [showRevisionInput, setShowRevisionInput] = useState(false);
  const [approvedProposalIds, setApprovedProposalIds] = useState<string[]>([]);
  const [rejectedProposalIds, setRejectedProposalIds] = useState<string[]>([]);
  const [arcFormatDialogOpen, setArcFormatDialogOpen] = useState(false);

  // Lightweight Episode 1 audio playback controller
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [audioTick, setAudioTick] = useState(0);
  const audioTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    setEditing(false);
    setShowRevisionInput(false);
    setChangeNote("");
    setApprovedProposalIds([]);
    setRejectedProposalIds([]);
    setArcFormatDialogOpen(false);
    if (selectedArtifact) {
      setDraftContent(
        JSON.parse(JSON.stringify(selectedArtifact.content)) as Record<string, unknown>,
      );
    }
    return () => {
      if (audioTimerRef.current) clearInterval(audioTimerRef.current);
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [selectedArtifact?.id, selectedArtifact?.revision]);

  const togglePlayEpisodeAudio = (draft: EpisodeDraftArtifact) => {
    if (isPlayingAudio) {
      if (audioTimerRef.current) clearInterval(audioTimerRef.current);
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      setIsPlayingAudio(false);
      return;
    }

    setIsPlayingAudio(true);
    const spokenText = (draft.renderedContent || draft.synopsis || draft.title).slice(0, 1200);
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(spokenText);
      utterance.rate = 1;
      utterance.onend = () => setIsPlayingAudio(false);
      utterance.onerror = () => setIsPlayingAudio(false);
      window.speechSynthesis.speak(utterance);
    }
    audioTimerRef.current = setInterval(() => {
      setAudioTick((t) => t + 1);
    }, 1000);
  };

  const approveLabel = useMemo(
    () => (selectedArtifact ? getApproveButtonLabel(selectedArtifact.artifactType, stage) : null),
    [selectedArtifact, stage],
  );

  if (!selectedArtifact) {
    return (
      <aside
        aria-label="Live story artifact workspace"
        className="flex h-full flex-col items-center justify-center rounded-2xl border border-borderSubtle bg-surface/80 p-8 text-center"
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-full border border-accent/30 bg-accent/10 text-accent">
          <SparklesIcon className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-base font-semibold text-white">Live Artifact Workspace</h2>
        <p className="mt-2 max-w-sm text-sm text-slate-400">
          As you shape your idea with the Creative Director, your Story Concept, Universe Bible,
          Story Arc, and Episode 1 appear here for live review and direct editing.
        </p>
      </aside>
    );
  }

  const handleSaveInlineEdit = async () => {
    await onSaveEdit(
      selectedArtifact.id,
      selectedArtifact.revision,
      draftContent,
      changeNote.trim() || "Direct inline studio edit",
    );
    setEditing(false);
  };

  const handleSendRevision = async (alternatives = false) => {
    const promptText = alternatives
      ? "Suggest 2-3 distinct alternative directions while keeping our accepted constraints."
      : revisionPrompt.trim();
    if (!promptText) return;
    setRevisionPrompt("");
    setShowRevisionInput(false);
    await onRevise(selectedArtifact.id, promptText, alternatives);
  };

  const handleToggleProposalApprove = (proposalId: string, checked: boolean) => {
    setApprovedProposalIds((prev) =>
      checked ? Array.from(new Set([...prev, proposalId])) : prev.filter((id) => id !== proposalId),
    );
    if (checked) {
      setRejectedProposalIds((prev) => prev.filter((id) => id !== proposalId));
    }
  };

  const epDraft =
    selectedArtifact.artifactType === "episode_draft"
      ? (selectedArtifact.content as unknown as EpisodeDraftArtifact)
      : null;
  const blockerCount = epDraft?.continuityReport?.blockerCount ?? 0;

  const briefArtifactContent =
    selectedArtifact.artifactType === "universe_creation_brief"
      ? (selectedArtifact.content as unknown as UniverseCreationBriefArtifact)
      : null;
  const showBuildUniverseControl =
    stage === "universe_creation_confirmation" &&
    selectedArtifact.artifactType === "universe_creation_brief" &&
    Boolean(onAuthorizeUniverse);
  const conceptReadinessBlocked =
    selectedArtifact.artifactType === "story_concept" &&
    readinessEvaluation !== null &&
    !readinessEvaluation.isReady;

  return (
    <aside
      aria-label="Live story artifact workspace"
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-borderSubtle bg-surface"
    >
      {/* Artifact Tabs */}
      {artifacts.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-borderSubtle bg-canvas/60 px-3 py-2.5">
          {artifacts.map((art, idx) => {
            const active = art.id === selectedArtifact.id;
            return (
              <button
                key={`${art.id}-${idx}`}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectArtifact(art)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                  active
                    ? "border-accent bg-accent text-slate-950"
                    : "border-borderSubtle bg-surfaceElevated text-slate-300 hover:border-borderStrong hover:text-white"
                }`}
              >
                {ARTIFACT_LABELS[art.artifactType]}
              </button>
            );
          })}
        </div>
      )}

      {/* Header & Edit Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-borderSubtle px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-base font-semibold text-white">
              {selectedArtifact.title}
            </h2>
            <span className="rounded border border-borderSubtle bg-surfaceElevated px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
              Rev {selectedArtifact.revision}
            </span>
            <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] uppercase tracking-wide text-slate-300">
              {selectedArtifact.source}
            </span>
            <span
              className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                selectedArtifact.status === "approved"
                  ? "bg-emerald-950/70 text-emerald-300 border border-emerald-500/40"
                  : "bg-amber-950/60 text-amber-200 border border-amber-500/30"
              }`}
            >
              {selectedArtifact.status.replace(/_/g, " ")}
            </span>
          </div>
          {selectedArtifact.changeSummary && (
            <p className="mt-1 truncate text-xs text-slate-400">{selectedArtifact.changeSummary}</p>
          )}
        </div>

        <div className="flex items-center gap-2">
          {universeId && (
            <Link
              href={`/universes/${universeId}`}
              className="inline-flex items-center gap-1 rounded-lg border border-borderSubtle bg-surfaceElevated px-2.5 py-1.5 text-xs text-slate-200 hover:border-accent"
            >
              <GlobeIcon className="h-3.5 w-3.5 text-accent" />
              <span>Open Universe</span>
            </Link>
          )}
          <button
            type="button"
            disabled={busy || sessionStatus === "paused"}
            aria-expanded={editing}
            onClick={() => setEditing((v) => !v)}
            className="rounded-lg border border-borderStrong bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-white transition hover:border-accent disabled:opacity-50"
          >
            {editing ? "Cancel Edit" : "Edit Directly"}
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 text-sm text-slate-200">
        {editing ? (
          <ArtifactInlineEditor
            artifactType={selectedArtifact.artifactType}
            value={draftContent}
            changeNote={changeNote}
            onChange={setDraftContent}
            onChangeNote={setChangeNote}
            busy={busy}
            onSave={() => void handleSaveInlineEdit()}
          />
        ) : (
          <ArtifactReadOnlyBody
            artifact={selectedArtifact}
            universeId={universeId}
            storyArcId={storyArcId}
            episodeId={episodeId}
            creativeDecisions={creativeDecisions}
            readinessEvaluation={readinessEvaluation}
            isPlayingAudio={isPlayingAudio}
            audioTick={audioTick}
            onTogglePlay={togglePlayEpisodeAudio}
            approvedProposalIds={approvedProposalIds}
            onToggleProposalApprove={handleToggleProposalApprove}
            onSelectTabType={(targetType) => {
              const found = artifacts.find((a) => a.artifactType === targetType);
              if (found) onSelectArtifact(found);
            }}
          />
        )}
      </div>

      {/* Revision Request Popover Bar */}
      {showRevisionInput && (
        <div className="border-t border-borderSubtle bg-canvas/90 p-3">
          <label
            htmlFor="artifact-revision-input"
            className="block text-xs font-medium text-slate-300"
          >
            Describe what to change in {ARTIFACT_LABELS[selectedArtifact.artifactType]}
          </label>
          <div className="mt-1.5 flex gap-2">
            <input
              id="artifact-revision-input"
              type="text"
              value={revisionPrompt}
              onChange={(e) => setRevisionPrompt(e.target.value)}
              placeholder="e.g., Make Mara's motive more personal, or give Ep 1 a cliffhanger..."
              className="min-w-0 flex-1 rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-accent"
            />
            <button
              type="button"
              disabled={busy || !revisionPrompt.trim()}
              onClick={() => void handleSendRevision(false)}
              className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-accentHover disabled:opacity-50"
            >
              Apply Revision
            </button>
          </div>
        </div>
      )}

      {/* Contextual Action Footer */}
      {(approveLabel || selectedArtifact.artifactType !== "universe_summary" || universeId) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-borderSubtle bg-canvas/60 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || sessionStatus === "paused"}
              onClick={() => setShowRevisionInput((v) => !v)}
              className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-borderStrong hover:text-white disabled:opacity-50"
            >
              Request Revision
            </button>
            {selectedArtifact.artifactType === "story_concept" && (
              <button
                type="button"
                disabled={busy || sessionStatus === "paused"}
                onClick={() => void handleSendRevision(true)}
                className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-accent hover:text-white disabled:opacity-50"
              >
                Suggest Alternatives
              </button>
            )}
            {stage === "universe_creation_confirmation" && (
              <button
                type="button"
                disabled={busy || sessionStatus === "paused"}
                onClick={() => void onGoBack(selectedArtifact.id, "concept_review")}
                className="rounded-lg border border-borderSubtle px-2.5 py-1.5 text-xs text-slate-300 hover:border-borderStrong hover:text-white disabled:opacity-50"
              >
                Back to Concept
              </button>
            )}
            {stage === "character_review" && (
              <button
                type="button"
                disabled={busy || sessionStatus === "paused"}
                onClick={() => void onGoBack(selectedArtifact.id, "world_foundation_review")}
                className="rounded-lg border border-borderSubtle px-2.5 py-1.5 text-xs text-slate-400 hover:text-white"
              >
                Back to World
              </button>
            )}
          </div>

          {showBuildUniverseControl && onAuthorizeUniverse && (
            <button
              type="button"
              disabled={busy || sessionStatus === "paused"}
              onClick={() =>
                void onAuthorizeUniverse(
                  briefArtifactContent?.sourceConceptRevision ?? latestConceptRevision,
                  selectedArtifact.revision,
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <SparklesIcon className="h-4 w-4" />
              <span>Build this universe</span>
            </button>
          )}

          {approveLabel && (
            <button
              type="button"
              disabled={
                busy ||
                sessionStatus === "paused" ||
                conceptReadinessBlocked ||
                (selectedArtifact.artifactType === "episode_draft" && blockerCount > 0)
              }
              onClick={() => {
                const requiresArcFormatChoice =
                  (selectedArtifact.artifactType === "story_arc" ||
                    selectedArtifact.artifactType === "episode_roadmap") &&
                  (stage === "arc_review" ||
                    stage === "arc_approval" ||
                    stage === "story_director");
                if (requiresArcFormatChoice) {
                  setArcFormatDialogOpen(true);
                  return;
                }
                void onApprove(selectedArtifact.id, {
                  expectedRevision: selectedArtifact.revision,
                  decision: "approve",
                  approvedProposalIds,
                  rejectedProposalIds,
                  intentionalWarningNotes: {},
                });
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckCircleIcon className="h-4 w-4" />
              <span>{approveLabel}</span>
            </button>
          )}
        </div>
      )}

      <ChooseEpisodeFormatDialog
        open={arcFormatDialogOpen}
        title="Choose Episode Format for This Arc"
        subtitle={
          selectedArtifact.artifactType === "story_arc"
            ? ((selectedArtifact.content as { name?: string }).name ?? selectedArtifact.title)
            : selectedArtifact.title
        }
        description="Before Episode 1 is generated, choose which format to generate episodes in for this arc. Novel-style prose is selected by default, and this choice is remembered for subsequent episodes in this arc."
        confirmLabel="Approve Arc & Build Episode 1"
        defaultFormat={defaultEpisodeFormat ?? "novel_prose"}
        submitting={busy}
        onClose={() => setArcFormatDialogOpen(false)}
        onConfirm={async (episodeFormat) => {
          setArcFormatDialogOpen(false);
          await onApprove(selectedArtifact.id, {
            expectedRevision: selectedArtifact.revision,
            decision: "approve",
            approvedProposalIds,
            rejectedProposalIds,
            intentionalWarningNotes: {},
            episodeFormat,
          });
        }}
      />
    </aside>
  );
}

function ArtifactInlineEditor({
  artifactType,
  value,
  changeNote,
  onChange,
  onChangeNote,
  busy,
  onSave,
}: {
  artifactType: CreationArtifactType;
  value: Record<string, unknown>;
  changeNote: string;
  onChange: (next: Record<string, unknown>) => void;
  onChangeNote: (note: string) => void;
  busy: boolean;
  onSave: () => void;
}) {
  const setStr = (key: string, nextVal: string) => onChange({ ...value, [key]: nextVal });
  const asStr = (val: unknown) => (typeof val === "string" ? val : "");

  return (
    <div className="space-y-3">
      {(artifactType === "story_concept" || artifactType === "episode_draft") && (
        <>
          <div>
            <label htmlFor="edit-title" className="block text-xs font-medium text-slate-400">
              Title
            </label>
            <input
              id="edit-title"
              type="text"
              value={asStr(value.title)}
              onChange={(e) => setStr("title", e.target.value)}
              className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
            />
          </div>
          {"logline" in value && (
            <div>
              <label htmlFor="edit-logline" className="block text-xs font-medium text-slate-400">
                Logline
              </label>
              <textarea
                id="edit-logline"
                rows={2}
                value={asStr(value.logline)}
                onChange={(e) => setStr("logline", e.target.value)}
                className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
              />
            </div>
          )}
          {"premise" in value && (
            <div>
              <label htmlFor="edit-premise" className="block text-xs font-medium text-slate-400">
                Premise
              </label>
              <textarea
                id="edit-premise"
                rows={3}
                value={asStr(value.premise)}
                onChange={(e) => setStr("premise", e.target.value)}
                className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
              />
            </div>
          )}
          {"tone" in value && (
            <div>
              <label htmlFor="edit-tone" className="block text-xs font-medium text-slate-400">
                Tone
              </label>
              <input
                id="edit-tone"
                type="text"
                value={asStr(value.tone)}
                onChange={(e) => setStr("tone", e.target.value)}
                className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
              />
            </div>
          )}
          {"synopsis" in value && (
            <div>
              <label htmlFor="edit-synopsis" className="block text-xs font-medium text-slate-400">
                Synopsis
              </label>
              <textarea
                id="edit-synopsis"
                rows={3}
                value={asStr(value.synopsis)}
                onChange={(e) => setStr("synopsis", e.target.value)}
                className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
              />
            </div>
          )}
          {"renderedContent" in value && (
            <div>
              <label htmlFor="edit-rendered" className="block text-xs font-medium text-slate-400">
                Script / Rendered Draft
              </label>
              <textarea
                id="edit-rendered"
                rows={8}
                value={asStr(value.renderedContent)}
                onChange={(e) => setStr("renderedContent", e.target.value)}
                className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 font-mono text-xs text-white focus:border-accent"
              />
            </div>
          )}
        </>
      )}

      {(artifactType === "world_foundation" ||
        artifactType === "universe_summary" ||
        artifactType === "story_arc") && (
        <>
          <div>
            <label htmlFor="edit-name" className="block text-xs font-medium text-slate-400">
              Name
            </label>
            <input
              id="edit-name"
              type="text"
              value={asStr(value.name)}
              onChange={(e) => setStr("name", e.target.value)}
              className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
            />
          </div>
          {"tone" in value && (
            <div>
              <label htmlFor="edit-wf-tone" className="block text-xs font-medium text-slate-400">
                Tone
              </label>
              <input
                id="edit-wf-tone"
                type="text"
                value={asStr(value.tone)}
                onChange={(e) => setStr("tone", e.target.value)}
                className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
              />
            </div>
          )}
          {"worldOverview" in value && (
            <div>
              <label htmlFor="edit-overview" className="block text-xs font-medium text-slate-400">
                World Overview
              </label>
              <textarea
                id="edit-overview"
                rows={4}
                value={asStr(value.worldOverview)}
                onChange={(e) => setStr("worldOverview", e.target.value)}
                className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
              />
            </div>
          )}
          {"synopsis" in value && (
            <div>
              <label
                htmlFor="edit-arc-synopsis"
                className="block text-xs font-medium text-slate-400"
              >
                Synopsis
              </label>
              <textarea
                id="edit-arc-synopsis"
                rows={4}
                value={asStr(value.synopsis)}
                onChange={(e) => setStr("synopsis", e.target.value)}
                className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
              />
            </div>
          )}
        </>
      )}

      {artifactType === "character_collection" && Array.isArray(value.characters) && (
        <div className="space-y-3">
          {(value.characters as CharacterCollectionArtifact["characters"]).map((char, idx) => (
            <div
              key={`${char.id}-${idx}`}
              className="rounded-xl border border-borderSubtle bg-canvas p-3"
            >
              <label className="block text-xs font-medium text-slate-400">
                Character {idx + 1} Name & Role
              </label>
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={char.name}
                  onChange={(e) => {
                    const nextChars = [
                      ...(value.characters as CharacterCollectionArtifact["characters"]),
                    ];
                    nextChars[idx] = { ...char, name: e.target.value };
                    onChange({ ...value, characters: nextChars });
                  }}
                  className="rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-sm text-white"
                />
                <input
                  type="text"
                  value={char.role}
                  onChange={(e) => {
                    const nextChars = [
                      ...(value.characters as CharacterCollectionArtifact["characters"]),
                    ];
                    nextChars[idx] = { ...char, role: e.target.value };
                    onChange({ ...value, characters: nextChars });
                  }}
                  className="rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-sm text-white"
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {artifactType === "relationship_overview" && Array.isArray(value.relationships) && (
        <div className="space-y-3">
          {(value.relationships as RelationshipOverviewArtifact["relationships"]).map(
            (rel, idx) => (
              <div
                key={`${rel.id}-${idx}`}
                className="rounded-xl border border-borderSubtle bg-canvas p-3"
              >
                <label className="block text-xs font-medium text-slate-400">
                  Relationship Type & Description
                </label>
                <input
                  type="text"
                  value={rel.relationshipType}
                  onChange={(e) => {
                    const next = [
                      ...(value.relationships as RelationshipOverviewArtifact["relationships"]),
                    ];
                    next[idx] = { ...rel, relationshipType: e.target.value };
                    onChange({ ...value, relationships: next });
                  }}
                  className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-sm text-white"
                />
                <textarea
                  rows={2}
                  value={rel.description}
                  onChange={(e) => {
                    const next = [
                      ...(value.relationships as RelationshipOverviewArtifact["relationships"]),
                    ];
                    next[idx] = { ...rel, description: e.target.value };
                    onChange({ ...value, relationships: next });
                  }}
                  className="mt-2 w-full rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-sm text-white"
                />
              </div>
            ),
          )}
        </div>
      )}

      {artifactType === "episode_roadmap" && Array.isArray(value.items) && (
        <div className="space-y-3">
          {(value.items as EpisodeRoadmapArtifact["items"]).map((item, idx) => (
            <div
              key={`${item.id}-${idx}`}
              className="rounded-xl border border-borderSubtle bg-canvas p-3"
            >
              <label className="block text-xs font-medium text-slate-400">
                Episode {item.sequence} Title & Premise
              </label>
              <input
                type="text"
                value={item.title}
                onChange={(e) => {
                  const next = [...(value.items as EpisodeRoadmapArtifact["items"])];
                  next[idx] = { ...item, title: e.target.value };
                  onChange({ ...value, items: next });
                }}
                className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-sm text-white"
              />
              <textarea
                rows={2}
                value={item.premise}
                onChange={(e) => {
                  const next = [...(value.items as EpisodeRoadmapArtifact["items"])];
                  next[idx] = { ...item, premise: e.target.value };
                  onChange({ ...value, items: next });
                }}
                className="mt-2 w-full rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-sm text-white"
              />
            </div>
          ))}
        </div>
      )}

      {artifactType === "story_concept" && (
        <div className="space-y-3">
          <div>
            <label
              htmlFor="edit-central-mystery"
              className="block text-xs font-medium text-slate-400"
            >
              Central Mystery (optional)
            </label>
            <textarea
              id="edit-central-mystery"
              rows={2}
              value={asStr(value.centralMystery)}
              onChange={(e) => setStr("centralMystery", e.target.value)}
              className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
            />
          </div>
          <div>
            <label htmlFor="edit-stakes" className="block text-xs font-medium text-slate-400">
              Personal & Story Stakes (optional)
            </label>
            <textarea
              id="edit-stakes"
              rows={2}
              value={asStr(value.stakes)}
              onChange={(e) => setStr("stakes", e.target.value)}
              className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
            />
          </div>
        </div>
      )}

      {artifactType === "universe_creation_brief" && (
        <div className="space-y-3">
          <div>
            <label
              htmlFor="edit-brief-title"
              className="block text-xs font-medium text-slate-400"
            >
              Working Universe Title
            </label>
            <input
              id="edit-brief-title"
              type="text"
              value={asStr(value.workingUniverseTitle)}
              onChange={(e) => setStr("workingUniverseTitle", e.target.value)}
              className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="edit-brief-genre"
                className="block text-xs font-medium text-slate-400"
              >
                Genre
              </label>
              <input
                id="edit-brief-genre"
                type="text"
                value={asStr(value.genre)}
                onChange={(e) => setStr("genre", e.target.value)}
                className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
              />
            </div>
            <div>
              <label
                htmlFor="edit-brief-tone"
                className="block text-xs font-medium text-slate-400"
              >
                Tone
              </label>
              <input
                id="edit-brief-tone"
                type="text"
                value={asStr(value.tone)}
                onChange={(e) => setStr("tone", e.target.value)}
                className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
              />
            </div>
          </div>
          <div>
            <label
              htmlFor="edit-brief-foundation"
              className="block text-xs font-medium text-slate-400"
            >
              Narrative Foundation
            </label>
            <textarea
              id="edit-brief-foundation"
              rows={3}
              value={asStr(value.narrativeFoundation)}
              onChange={(e) => setStr("narrativeFoundation", e.target.value)}
              className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
            />
          </div>
          <div>
            <label
              htmlFor="edit-brief-setting"
              className="block text-xs font-medium text-slate-400"
            >
              Setting Direction
            </label>
            <textarea
              id="edit-brief-setting"
              rows={2}
              value={asStr(value.settingDirection)}
              onChange={(e) => setStr("settingDirection", e.target.value)}
              className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white focus:border-accent"
            />
          </div>
        </div>
      )}

      <div>
        <label htmlFor="edit-change-note" className="block text-xs font-medium text-slate-400">
          Change Note (optional)
        </label>
        <input
          id="edit-change-note"
          type="text"
          value={changeNote}
          onChange={(e) => onChangeNote(e.target.value)}
          placeholder="Summary of your edit..."
          className="mt-1 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-1.5 text-xs text-white"
        />
      </div>

      <button
        type="button"
        disabled={busy}
        onClick={onSave}
        className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-accentHover disabled:opacity-60"
      >
        {busy ? "Saving..." : "Save Direct Edit"}
      </button>
    </div>
  );
}

function ArtifactReadOnlyBody({
  artifact,
  universeId,
  storyArcId,
  episodeId,
  creativeDecisions,
  readinessEvaluation,
  isPlayingAudio,
  audioTick,
  onTogglePlay,
  approvedProposalIds,
  onToggleProposalApprove,
  onSelectTabType,
}: {
  artifact: CreationArtifactDto;
  universeId: string | null;
  storyArcId: string | null;
  episodeId: string | null;
  creativeDecisions: CreativeDecision[];
  readinessEvaluation: ConceptReadinessEvaluation | null;
  isPlayingAudio: boolean;
  audioTick: number;
  onTogglePlay: (draft: EpisodeDraftArtifact) => void;
  approvedProposalIds: string[];
  onToggleProposalApprove: (id: string, checked: boolean) => void;
  onSelectTabType: (type: CreationArtifactType) => void;
}) {
  switch (artifact.artifactType) {
    case "story_concept": {
      const c = artifact.content as unknown as StoryConceptArtifact;
      return (
        <div className="space-y-4">
          {readinessEvaluation && (
            <section
              aria-label="Concept readiness assessment"
              className={`rounded-xl border p-3.5 ${
                readinessEvaluation.isReady
                  ? "border-emerald-500/35 bg-emerald-950/30"
                  : "border-amber-500/40 bg-amber-950/30"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {readinessEvaluation.isReady ? (
                    <CheckCircleIcon className="h-4 w-4 text-emerald-300" />
                  ) : (
                    <AlertTriangleIcon className="h-4 w-4 text-amber-300" />
                  )}
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
                    {readinessEvaluation.isReady
                      ? "Concept Ready for Approval"
                      : "Clarification Needed Before Approval"}
                  </h3>
                </div>
                {readinessEvaluation.readinessScore !== undefined && (
                  <span className="rounded bg-canvas px-2 py-0.5 font-mono text-[11px] text-slate-200">
                    Readiness {readinessEvaluation.readinessScore}/100
                  </span>
                )}
              </div>

              {readinessEvaluation.blockingIssues.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-amber-200">
                  {readinessEvaluation.blockingIssues.map((issue, idx) => (
                    <li key={`${issue.topic}-${issue.reason}-${idx}`}>
                      <strong>{issue.topic.replace(/_/g, " ")}:</strong> {issue.reason}
                    </li>
                  ))}
                </ul>
              )}

              {readinessEvaluation.warnings.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-slate-300">
                  {readinessEvaluation.warnings.map((w, idx) => (
                    <li key={`${w}-${idx}`}>Note: {w}</li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <div className="rounded-xl border border-borderSubtle bg-canvas/70 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-accent">Logline</p>
            <p className="mt-1 text-base font-medium text-white">{c.logline}</p>
            <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-300">
              <span className="rounded bg-surfaceElevated px-2 py-0.5">Genre: {c.genre}</span>
              <span className="rounded bg-surfaceElevated px-2 py-0.5">Tone: {c.tone}</span>
              <span className="rounded bg-surfaceElevated px-2 py-0.5">
                Format: {c.targetFormat ? c.targetFormat.replace(/_/g, " ") : "Undecided"}
                {c.targetDurationMinutes !== null ? ` (${c.targetDurationMinutes}m)` : ""}
              </span>
              {c.targetEpisodeCount !== null && (
                <span className="rounded bg-surfaceElevated px-2 py-0.5">
                  Episodes: {c.targetEpisodeCount}
                </span>
              )}
              <span className="rounded bg-surfaceElevated px-2 py-0.5">
                Rating: {c.contentBoundaries.ageRating ?? "Undecided"}
              </span>
            </div>
          </div>
          <SectionBlock title="Premise" text={c.premise} />
          <SectionBlock title="Setting Hook" text={c.settingHook} />
          <SectionBlock title="Protagonist" text={c.protagonistHook} />
          <SectionBlock title="Central Conflict" text={c.centralConflict} />
          {c.centralMystery && <SectionBlock title="Central Mystery" text={c.centralMystery} />}
          {c.stakes && <SectionBlock title="Stakes" text={c.stakes} />}
          {c.narrativePotential && (
            <SectionBlock title="Series Potential" text={c.narrativePotential} />
          )}
          <SectionBlock title="Episode 1 Hook" text={c.episode1Hook} />

          {creativeDecisions.length > 0 && <CreativeDecisionsSection decisions={creativeDecisions} />}
        </div>
      );
    }

    case "universe_creation_brief": {
      const b = artifact.content as unknown as UniverseCreationBriefArtifact;
      return (
        <div className="space-y-4">
          <section
            aria-label="Universe build confirmation status"
            className="rounded-xl border border-accent/40 bg-accent/10 p-4"
          >
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-accent">
              <ShieldCheckIcon className="h-4 w-4" />
              <span>Story Concept Approved — Awaiting Explicit Authorization</span>
            </div>
            <p className="mt-1.5 text-sm font-medium text-white">
              {b.confirmationPrompt || "Are you ready for me to build this universe?"}
            </p>
            <p className="mt-1 text-xs text-slate-300">
              No Universe generation workflow has started yet. Review these plan assumptions, refine
              anything inline or in chat, or click Build this universe when ready.
            </p>
          </section>

          <div className="rounded-xl border border-borderSubtle bg-canvas/70 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Working Universe Title
            </p>
            <p className="mt-1 text-base font-semibold text-white">{b.workingUniverseTitle}</p>
            <div className="mt-2.5 flex flex-wrap gap-2 text-xs text-slate-300">
              <span className="rounded bg-surfaceElevated px-2 py-0.5">Type: {b.universeType}</span>
              <span className="rounded bg-surfaceElevated px-2 py-0.5">Genre: {b.genre}</span>
              <span className="rounded bg-surfaceElevated px-2 py-0.5">Tone: {b.tone}</span>
              <span className="rounded bg-surfaceElevated px-2 py-0.5">
                Concept Rev {b.sourceConceptRevision}
              </span>
            </div>
          </div>

          <SectionBlock title="Narrative Foundation" text={b.narrativeFoundation} />
          <SectionBlock title="Setting Direction" text={b.settingDirection} />

          {b.worldCharacteristics.length > 0 && (
            <BulletListSection title="World Characteristics" items={b.worldCharacteristics} />
          )}
          {b.importantWorldRulesOrAssumptions.length > 0 && (
            <BulletListSection
              title="Core Rules & Constraints"
              items={b.importantWorldRulesOrAssumptions}
            />
          )}
          {b.plannedCharacters.length > 0 && (
            <section>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Planned Cast Roles ({b.plannedCharacters.length})
              </h3>
              <ul className="mt-1.5 space-y-2">
                {b.plannedCharacters.map((ch, idx) => (
                  <li
                    key={`${ch.role}-${ch.nameOrRole}-${idx}`}
                    className="rounded-lg border border-borderSubtle bg-canvas/60 p-3 text-xs"
                  >
                    <p className="font-semibold text-white">
                      {ch.nameOrRole}{" "}
                      <span className="font-normal text-slate-400">({ch.role})</span>
                    </p>
                    {ch.notes && <p className="mt-0.5 text-slate-300">{ch.notes}</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {b.relationshipsAndConflicts.length > 0 && (
            <BulletListSection
              title="Key Tensions & Conflicts"
              items={b.relationshipsAndConflicts}
            />
          )}
          {b.creativeDirection && (
            <SectionBlock title="Creative Direction" text={b.creativeDirection} />
          )}
          {b.willEstablish.length > 0 && (
            <BulletListSection title="What Universe Creation Will Build" items={b.willEstablish} />
          )}
          <SectionBlock title="Next Step" text={b.nextStepsSummary} />
          {creativeDecisions.length > 0 && <CreativeDecisionsSection decisions={creativeDecisions} />}
        </div>
      );
    }

    case "world_foundation": {
      const w = artifact.content as unknown as WorldFoundationArtifact;
      return (
        <div className="space-y-4">
          <SectionBlock title="World Overview" text={w.worldOverview} />
          <SectionBlock title="Geography & Climate" text={w.geographySummary} />
          <SectionBlock title="Society & Culture" text={w.societyAndCulture} />
          <SectionBlock
            title={w.powerOrTechSystems.name || "Core System"}
            text={w.powerOrTechSystems.overview}
          />
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              World Rules ({w.worldRules.length})
            </h3>
            <ul className="mt-2 space-y-2">
              {w.worldRules.map((rule, idx) => (
                <li
                  key={`${rule.id}-${idx}`}
                  className="rounded-lg border border-borderSubtle bg-canvas/60 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">{rule.title}</span>
                    <span className="rounded bg-surfaceElevated px-2 py-0.5 text-[11px] uppercase text-slate-300">
                      {rule.severity}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-300">{rule.description}</p>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Key Locations ({w.locations.length})
            </h3>
            <ul className="mt-2 space-y-2">
              {w.locations.map((loc, idx) => (
                <li
                  key={`${loc.id}-${idx}`}
                  className="rounded-lg border border-borderSubtle bg-canvas/60 p-3"
                >
                  <div className="font-semibold text-white">
                    {loc.name}{" "}
                    <span className="text-xs font-normal text-slate-400">({loc.region})</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-300">{loc.description}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      );
    }

    case "character_collection": {
      const cols = artifact.content as unknown as CharacterCollectionArtifact;
      return (
        <div className="space-y-3">
          {cols.characters.map((ch, idx) => (
            <article
              key={`${ch.id}-${idx}`}
              className="rounded-xl border border-borderSubtle bg-canvas/70 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-white">{ch.name}</h3>
                <span className="rounded bg-accent/15 px-2.5 py-0.5 text-xs font-medium text-accent">
                  {ch.role}
                </span>
              </div>
              {ch.profile.backstory && (
                <p className="mt-2 text-xs leading-relaxed text-slate-300">
                  {ch.profile.backstory}
                </p>
              )}
              <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px] text-slate-300">
                <span className="rounded bg-surfaceElevated px-2 py-0.5">
                  Voice: {ch.voiceProfile.voiceDescription}
                </span>
                {ch.profile.goals.slice(0, 2).map((g, gIdx) => (
                  <span key={`${g}-${gIdx}`} className="rounded bg-surfaceElevated px-2 py-0.5">
                    Goal: {g}
                  </span>
                ))}
              </div>
            </article>
          ))}
        </div>
      );
    }

    case "relationship_overview": {
      const rels = artifact.content as unknown as RelationshipOverviewArtifact;
      return (
        <div className="space-y-3">
          {rels.summary && <p className="text-xs text-slate-400">{rels.summary}</p>}
          {rels.relationships.length === 0 ? (
            <p className="text-sm text-slate-400">No starting relationships defined yet.</p>
          ) : (
            rels.relationships.map((r, idx) => (
              <div
                key={`${r.id}-${idx}`}
                className="rounded-xl border border-borderSubtle bg-canvas/70 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">{r.relationshipType}</span>
                  <span className="rounded bg-surfaceElevated px-2 py-0.5 text-[11px] uppercase text-slate-300">
                    {r.currentState.trustLevel}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-300">{r.description}</p>
              </div>
            ))
          )}
        </div>
      );
    }

    case "universe_summary": {
      const s = artifact.content as unknown as UniverseSummaryArtifact;
      return (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <StatChip
              label="Rules"
              value={s.ruleCount}
              onClick={() => onSelectTabType("world_foundation")}
            />
            <StatChip
              label="Locations"
              value={s.locationCount}
              onClick={() => onSelectTabType("world_foundation")}
            />
            <StatChip
              label="Cast"
              value={s.characterCount}
              onClick={() => onSelectTabType("character_collection")}
            />
            <StatChip
              label="Bonds"
              value={s.relationshipCount}
              onClick={() => onSelectTabType("relationship_overview")}
            />
          </div>
          <SectionBlock title="Premise" text={s.premise} />
          <SectionBlock title="World Overview" text={s.worldOverview} />
          {s.highlights.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Highlights
              </h3>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-slate-300">
                {s.highlights.map((h, idx) => (
                  <li key={`${h}-${idx}`}>{h}</li>
                ))}
              </ul>
            </div>
          )}
          {s.readinessSummary && (
            <p className="rounded-lg border border-emerald-500/30 bg-emerald-950/30 p-3 text-xs text-emerald-200">
              {s.readinessSummary}
            </p>
          )}
        </div>
      );
    }

    case "story_arc": {
      const a = artifact.content as unknown as StoryArcArtifact;
      return (
        <div className="space-y-4">
          {universeId && storyArcId && (
            <Link
              href={`/universes/${universeId}/arcs/${storyArcId}`}
              className="inline-block text-xs font-medium text-accent hover:underline"
            >
              Inspect full Arc Workspace →
            </Link>
          )}
          <SectionBlock title="Synopsis" text={a.synopsis} />
          <SectionBlock title="Central Conflict" text={a.centralConflict} />
          <SectionBlock
            title="Dramatic Question & Stakes"
            text={`${a.mainDramaticQuestion} — ${a.stakes}`}
          />
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Narrative Phases ({a.phases.length})
            </h3>
            <ul className="mt-2 space-y-2">
              {a.phases.map((p, idx) => (
                <li
                  key={`${p.id}-${idx}`}
                  className="rounded-lg border border-borderSubtle bg-canvas/60 p-3"
                >
                  <div className="font-semibold text-white">
                    Phase {p.sequence}: {p.name}
                  </div>
                  <p className="mt-1 text-xs text-slate-300">{p.description}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      );
    }

    case "episode_roadmap": {
      const r = artifact.content as unknown as EpisodeRoadmapArtifact;
      return (
        <div className="space-y-2.5">
          {r.items.map((item, idx) => (
            <article
              key={`${item.id}-${idx}`}
              className="rounded-xl border border-borderSubtle bg-canvas/70 p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-white">
                  Ep {item.sequence}: {item.title}
                </h3>
                <span className="rounded bg-surfaceElevated px-2 py-0.5 text-[11px] text-slate-300">
                  {item.endingType} · {item.estimatedDurationMinutes}m
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-300">{item.premise}</p>
              <p className="mt-1 text-[11px] text-slate-400">Payoff: {item.expectedPayoff}</p>
            </article>
          ))}
        </div>
      );
    }

    case "episode_draft": {
      const d = artifact.content as unknown as EpisodeDraftArtifact;
      const blockers = d.continuityReport?.blockerCount ?? 0;
      const warnings = d.continuityReport?.warningCount ?? 0;

      return (
        <div className="space-y-4">
          {/* Audio Player Bar */}
          <div className="rounded-xl border border-accent/35 bg-canvas/90 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HeadphonesIcon className="h-4 w-4 text-accent" />
                <span className="text-xs font-semibold text-white">Audio Narration Preview</span>
                <span className="rounded bg-surfaceElevated px-2 py-0.5 text-[11px] text-slate-300">
                  {d.format.replace(/_/g, " ")} · {d.durationMinutes} min
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onTogglePlay(d)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-accentHover"
                >
                  {isPlayingAudio ? (
                    <>
                      <PauseIcon className="h-3.5 w-3.5" />
                      <span>Pause Audio ({audioTick}s)</span>
                    </>
                  ) : (
                    <>
                      <PlayIcon className="h-3.5 w-3.5" />
                      <span>Play Episode Audio</span>
                    </>
                  )}
                </button>
                {episodeId && (
                  <Link
                    href={`/episodes/${episodeId}`}
                    className="rounded-lg border border-borderSubtle px-2.5 py-1.5 text-xs text-slate-200 hover:border-accent"
                  >
                    Full Reader
                  </Link>
                )}
              </div>
            </div>
          </div>

          {/* Quality & Continuity Check */}
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="rounded-xl border border-borderSubtle bg-canvas/60 p-3">
              <span className="text-[11px] uppercase tracking-wider text-slate-400">
                Quality Evaluation
              </span>
              <p className="mt-1 text-lg font-semibold text-white">
                {d.qualityEvaluation?.overallScore ?? "—"} / 10
              </p>
            </div>
            <div
              className={`rounded-xl border p-3 ${
                blockers > 0
                  ? "border-rose-500/40 bg-rose-950/40"
                  : "border-emerald-500/30 bg-emerald-950/25"
              }`}
            >
              <span className="text-[11px] uppercase tracking-wider text-slate-300">
                Continuity Audit
              </span>
              <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-white">
                {blockers > 0 ? (
                  <AlertTriangleIcon className="h-4 w-4 text-rose-300" />
                ) : (
                  <ShieldCheckIcon className="h-4 w-4 text-emerald-300" />
                )}
                <span>
                  {blockers} blockers · {warnings} warnings
                </span>
              </p>
            </div>
          </div>

          {/* Proposed Memory Changes (Explicit User Approval Required) */}
          {d.proposedMemoryChanges.length > 0 && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 p-3.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-200">
                Proposed Memory Updates ({d.proposedMemoryChanges.length})
              </h3>
              <p className="mt-1 text-xs text-amber-100/80">
                Canonical memory never updates automatically. Check proposals you want to commit
                upon approval:
              </p>
              <div className="mt-2.5 space-y-2">
                {d.proposedMemoryChanges.map((prop, idx) => {
                  const propId = prop.id;
                  const isProposedScope = prop.scope === "PROPOSED";
                  const checked = approvedProposalIds.includes(propId);
                  return (
                    <label
                      key={`${propId}-${idx}`}
                      className="flex items-start gap-2.5 rounded-lg border border-borderSubtle bg-canvas/70 p-2.5 text-xs text-slate-200"
                    >
                      <input
                        type="checkbox"
                        disabled={isProposedScope}
                        checked={checked}
                        onChange={(e) => onToggleProposalApprove(propId, e.target.checked)}
                        className="mt-0.5"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-white">
                            {prop.targetEntityLabel ?? prop.targetEntityType}
                          </span>
                          <span className="rounded bg-surfaceElevated px-1.5 py-0.5 text-[10px]">
                            {prop.scope}
                          </span>
                        </div>
                        <p className="mt-0.5 text-slate-300">{prop.rationale}</p>
                        {isProposedScope && (
                          <p className="mt-0.5 text-[11px] text-amber-300">
                            Scope &apos;PROPOSED&apos; requires promotion in full review before
                            committing.
                          </p>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* Script Content */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Script / Narration Text
            </h3>
            <div className="mt-2 max-h-96 overflow-y-auto rounded-xl border border-borderSubtle bg-canvas/80 p-4 font-serif text-sm leading-relaxed text-slate-200 whitespace-pre-wrap">
              {d.renderedContent || d.synopsis}
            </div>
          </div>
        </div>
      );
    }
  }
}

function SectionBlock({ title, text }: { title: string; text: string }) {
  return (
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">{title}</h3>
      <p className="mt-1 whitespace-pre-wrap leading-relaxed text-slate-200">{text}</p>
    </div>
  );
}

function BulletListSection({ title, items }: { title: string; items: string[] }) {
  return (
    <section>
      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">{title}</h3>
      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs leading-relaxed text-slate-200">
        {items.map((item, idx) => (
          <li key={`${item}-${idx}`}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

function CreativeDecisionsSection({ decisions }: { decisions: CreativeDecision[] }) {
  return (
    <section
      aria-label="Creative decisions and constraints"
      className="rounded-xl border border-borderSubtle bg-canvas/50 p-3.5"
    >
      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
        Creative Decisions &amp; Boundaries ({decisions.length})
      </h3>
      <ul className="mt-2 space-y-1.5">
        {decisions.map((decision, idx) => (
          <li
            key={`${decision.id}-${idx}`}
            className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-borderSubtle bg-surface/60 px-2.5 py-2 text-xs"
          >
            <div className="min-w-0 flex-1">
              <span className="font-semibold text-white">{decision.topic.replace(/_/g, " ")}</span>
              <p className="mt-0.5 text-slate-300">{decision.value}</p>
            </div>
            <span
              className={`shrink-0 rounded px-2 py-0.5 text-[11px] font-medium ${
                decision.status === "user_rejected"
                  ? "border border-rose-500/40 bg-rose-950/60 text-rose-200"
                  : decision.status === "user_approved" || decision.status === "user_established"
                    ? "border border-emerald-500/40 bg-emerald-950/60 text-emerald-200"
                    : "border border-borderSubtle bg-surfaceElevated text-slate-300"
              }`}
            >
              {DECISION_STATUS_LABELS[decision.status]} (r{decision.revision})
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function StatChip({
  label,
  value,
  onClick,
}: {
  label: string;
  value: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-xl border border-borderSubtle bg-canvas/70 p-2.5 text-left transition hover:border-accent"
    >
      <span className="block text-[11px] text-slate-400">{label}</span>
      <span className="mt-0.5 block text-lg font-semibold text-white">{value}</span>
    </button>
  );
}

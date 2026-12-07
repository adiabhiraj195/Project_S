"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "../../../components/AppShell";
import { useRequireAuth } from "../../../components/AuthProvider";
import { Breadcrumbs } from "../../../components/Breadcrumbs";
import { GenerationRunTracker } from "../../../components/GenerationRunTracker";
import { HeadphonesIcon, PauseIcon, PlayIcon, SparklesIcon } from "../../../components/Icons";
import {
  EpisodeStatusBadge,
  VersionReviewStatusBadge,
} from "../../../components/StatusBadge";
import { GenerateAnotherFormatDialog } from "../../../components/episode/GenerateAnotherFormatDialog";
import type { InteractiveStateValue, OutputFormat } from "@story-engine/contracts";
import { ApiClientError, apiClient } from "../../../lib/api-client";
import { getEpisodeFormatLabel } from "../../../lib/episode-formats";
import { useUrlSearchParamState } from "../../../lib/use-url-search-param-state";
import type {
  CanonicalOutputFormat,
  CharacterDto,
  EpisodeDto,
  EpisodeVersionDto,
  GenerationRunDto,
  PlaybackProgressDto,
  TtsAudioStatusDto,
} from "../../../lib/types";

const ACTIVE_CONVERSION_GEN_STATUSES = new Set([
  "queued",
  "generating",
  "validating",
  "evaluating",
]);

function resolveReaderVersionFormat(ep: EpisodeDto, ver?: EpisodeVersionDto | null): OutputFormat {
  if (!ver) return ep.outputFormat ?? ep.format;
  return ver.outputFormat ?? ver.structuredContent.outputFormat ?? ep.outputFormat ?? ep.format;
}

function isReaderApprovedVersion(ep: EpisodeDto, ver: EpisodeVersionDto): boolean {
  return (
    ver.reviewStatus === "approved" ||
    ver.isPublished ||
    (ep.publishedVersionId === ver.id && (ep.status === "published" || ep.status === "approved"))
  );
}

interface SpokenSegment {
  sceneIndex: number;
  beatIndex: number;
  sceneHeading: string;
  beatId: string;
  label: string;
  text: string;
  estimatedSeconds: number;
  startSeconds: number;
}

const resolveOptionalVersionId = (raw: string | null): string | null =>
  raw && raw.trim().length > 0 ? raw : null;

function EpisodeReaderContent() {
  const { user, loading: authLoading } = useRequireAuth();
  const params = useParams<{ episodeId: string }>();
  const episodeId = params.episodeId;

  const [episode, setEpisode] = useState<EpisodeDto | null>(null);
  const [versions, setVersions] = useState<EpisodeVersionDto[]>([]);
  const [characters, setCharacters] = useState<CharacterDto[]>([]);
  const [runs, setRuns] = useState<GenerationRunDto[]>([]);
  const [audioStatus, setAudioStatus] = useState<TtsAudioStatusDto | null>(null);
  const [savedProgress, setSavedProgress] = useState<PlaybackProgressDto | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useUrlSearchParamState<string | null>(
    "versionId",
    resolveOptionalVersionId,
  );
  const [formatDialogOpen, setFormatDialogOpen] = useState(false);
  const [converting, setConverting] = useState(false);
  const [conversionNotice, setConversionNotice] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingProgress, setSavingProgress] = useState(false);

  // Audio player state
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [currentPositionSec, setCurrentPositionSec] = useState(0);
  const [activeSegmentIdx, setActiveSegmentIdx] = useState(0);
  const [ifNodeId, setIfNodeId] = useState<string | null>(null);
  const [ifState, setIfState] = useState<Record<string, InteractiveStateValue> | null>(null);
  const [ifHistory, setIfHistory] = useState<string[] | null>(null);
  const [showAllIfNodes, setShowAllIfNodes] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadEpisodeReader = useCallback(async () => {
    if (!episodeId) return;
    setError(null);
    try {
      const [ep, verList, tts, progress] = await Promise.all([
        apiClient.getEpisode(episodeId),
        apiClient.listEpisodeVersions(episodeId),
        apiClient.getEpisodeAudioStatus(episodeId),
        apiClient.getPlaybackProgress(episodeId),
      ]);
      const [charList, runList] = await Promise.all([
        apiClient.listCharacters(ep.universeId),
        apiClient.listGenerationRuns({ universeId: ep.universeId, limit: 20 }),
      ]);

      setEpisode(ep);
      setVersions(verList);
      setCharacters(charList);
      setRuns(runList.filter((r) => r.episodeId === episodeId));
      setAudioStatus(tts);
      setSavedProgress(progress);
      if (progress) {
        setCurrentPositionSec(Math.round(progress.positionSeconds));
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load episode reader.");
    } finally {
      setLoading(false);
    }
  }, [episodeId]);

  useEffect(() => {
    if (!user || !episodeId) return;
    void loadEpisodeReader();
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [user, episodeId, loadEpisodeReader]);

  const activeVersion = useMemo(() => {
    if (!episode || versions.length === 0) return null;
    if (selectedVersionId) {
      const chosen = versions.find((v) => v.id === selectedVersionId);
      if (chosen) return chosen;
    }
    if (episode.publishedVersionId) {
      return versions.find((v) => v.id === episode.publishedVersionId) ?? versions[0] ?? null;
    }
    return versions.find((v) => v.version === episode.currentDraftVersion) ?? versions[0] ?? null;
  }, [episode, versions, selectedVersionId]);

  const readerSwitchableVersions = useMemo(() => {
    if (!episode) return [];
    const approved = versions.filter((v) => isReaderApprovedVersion(episode, v));
    return approved.length > 0
      ? approved
      : versions.filter((v) => (v.generationStatus ?? "completed") === "completed");
  }, [episode, versions]);

  const activeConversionRuns = useMemo(
    () =>
      runs.filter(
        (r) =>
          r.workflowType === "episode_format_conversion" &&
          (r.status === "queued" || r.status === "running" || r.status === "revising"),
      ),
    [runs],
  );

  const activeConversionTargetFormats = useMemo(() => {
    const active = new Set<string>();
    if (!episode) return active;
    for (const ver of versions) {
      if (ver.generationStatus && ACTIVE_CONVERSION_GEN_STATUSES.has(ver.generationStatus)) {
        active.add(resolveReaderVersionFormat(episode, ver));
      }
    }
    for (const run of activeConversionRuns) {
      const tf = run.input["targetFormat"];
      if (typeof tf === "string") active.add(tf);
    }
    return active;
  }, [episode, versions, activeConversionRuns]);

  const approvedTargetFormats = useMemo(() => {
    const approved = new Set<string>();
    if (!episode) return approved;
    for (const ver of versions) {
      if (isReaderApprovedVersion(episode, ver)) {
        approved.add(resolveReaderVersionFormat(episode, ver));
      }
    }
    return approved;
  }, [episode, versions]);

  const episodeIsApproved = Boolean(
    episode && (episode.status === "published" || episode.status === "approved"),
  );
  const canConvertFromActive = Boolean(
    episode && activeVersion && episodeIsApproved && isReaderApprovedVersion(episode, activeVersion),
  );

  const handleSelectReaderVersion = (versionId: string) => {
    stopSpeech();
    setActiveSegmentIdx(0);
    setIfNodeId(null);
    setIfState(null);
    setIfHistory(null);
    setSelectedVersionId(
      versionId,
      `/episodes/${episodeId}?versionId=${encodeURIComponent(versionId)}`,
    );
  };

  const handleStartFormatConversion = async (input: {
    targetFormat: CanonicalOutputFormat;
    instructions?: string;
  }) => {
    if (!episode || !activeVersion) return;
    setConverting(true);
    setError(null);
    setConversionNotice(null);
    try {
      const res = await apiClient.convertEpisodeFormat(episode.id, {
        sourceVersionId: activeVersion.id,
        targetFormat: input.targetFormat,
        ...(input.instructions ? { instructions: input.instructions } : {}),
      });
      setRuns((prev) => [res.run, ...prev.filter((r) => r.id !== res.run.id)]);
      setFormatDialogOpen(false);
      setConversionNotice(
        `Queued ${getEpisodeFormatLabel(input.targetFormat)} conversion (v${res.version.version}). Open Review Studio once complete to inspect and approve.`,
      );
      await loadEpisodeReader();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Failed to queue alternate format conversion.",
      );
    } finally {
      setConverting(false);
    }
  };

  const charNameMap = useMemo(() => new Map(characters.map((c) => [c.id, c.name])), [characters]);

  const segments = useMemo<SpokenSegment[]>(() => {
    if (!activeVersion) return [];
    const list: SpokenSegment[] = [];
    let runningStart = 0;
    const wpm = episode?.narrationWordsPerMinute ?? 145;

    activeVersion.structuredContent.scenes.forEach((scene, sIdx) => {
      scene.beats.forEach((beat, bIdx) => {
        if (beat.type === "dialogue" || beat.type === "narration") {
          const words = beat.text.trim().split(/\s+/).filter(Boolean).length;
          const secs = Math.max(2, Math.round((words / wpm) * 60));
          const speaker =
            beat.type === "dialogue"
              ? (charNameMap.get(beat.speakerCharacterId) ?? beat.speakerCharacterId)
              : "Narrator";
          list.push({
            sceneIndex: sIdx,
            beatIndex: bIdx,
            sceneHeading: scene.heading,
            beatId: beat.id,
            label: speaker,
            text: beat.text,
            estimatedSeconds: secs,
            startSeconds: runningStart,
          });
          runningStart += secs;
        }
      });
    });
    return list;
  }, [activeVersion, charNameMap, episode]);

  const totalEstimatedSeconds = useMemo(
    () =>
      segments.reduce((acc, seg) => acc + seg.estimatedSeconds, 0) ||
      (episode ? episode.durationMinutes * 60 : 60),
    [segments, episode],
  );

  const persistProgress = useCallback(
    async (positionSeconds: number, completed = false) => {
      if (!episode || !activeVersion) return;
      setSavingProgress(true);
      try {
        const updated = await apiClient.upsertPlaybackProgress(episode.id, {
          episodeVersionId: activeVersion.id,
          positionSeconds: Math.max(0, Math.round(positionSeconds)),
          completed,
        });
        setSavedProgress(updated);
      } catch {
        // Non-fatal UI save failure
      } finally {
        setSavingProgress(false);
      }
    },
    [episode, activeVersion],
  );

  const stopSpeech = useCallback(() => {
    setIsPlaying(false);
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const speakFromIndex = useCallback(
    (startIndex: number) => {
      stopSpeech();
      const segment = segments[startIndex];
      if (!segment) return;

      setActiveSegmentIdx(startIndex);
      setCurrentPositionSec(segment.startSeconds);
      setIsPlaying(true);

      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        const queueNext = (idx: number) => {
          const seg = segments[idx];
          if (!seg) {
            setIsPlaying(false);
            void persistProgress(totalEstimatedSeconds, true);
            return;
          }
          setActiveSegmentIdx(idx);
          const utter = new SpeechSynthesisUtterance(`${seg.label}: ${seg.text}`);
          utter.rate = playbackRate;
          utter.onend = () => {
            queueNext(idx + 1);
          };
          window.speechSynthesis.speak(utter);
        };
        queueNext(startIndex);
      }

      timerRef.current = setInterval(() => {
        setCurrentPositionSec((prev) => Math.min(totalEstimatedSeconds, prev + 1));
      }, 1000);
    },
    [segments, stopSpeech, playbackRate, totalEstimatedSeconds, persistProgress],
  );

  const handlePauseAndSave = async () => {
    stopSpeech();
    await persistProgress(currentPositionSec, false);
  };

  const formatPayload = activeVersion?.structuredContent.formatPayload;
  const interactivePayload =
    formatPayload?.outputFormat === "interactive_fiction" ? formatPayload : null;

  const activeIfNode = useMemo(() => {
    if (!interactivePayload) return null;
    const targetId = ifNodeId ?? interactivePayload.startNodeId;
    return (
      interactivePayload.nodes.find((n) => n.id === targetId) ??
      interactivePayload.nodes[0] ??
      null
    );
  }, [interactivePayload, ifNodeId]);

  if (authLoading || loading) {
    return (
      <AppShell>
        <p className="text-sm text-slate-300">Loading episode reader…</p>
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

  const scenes = activeVersion?.structuredContent.scenes ?? [];
  const effectiveFormat = resolveReaderVersionFormat(episode, activeVersion);
  const activeSegment = isPlaying ? (segments[activeSegmentIdx] ?? null) : null;

  const resolvedIfHistory =
    ifHistory ?? (interactivePayload ? [interactivePayload.startNodeId] : []);
  const resolvedIfState = ifState ?? interactivePayload?.initialState ?? {};

  const resetInteractivePlaythrough = () => {
    if (!interactivePayload) return;
    setIfNodeId(interactivePayload.startNodeId);
    setIfState(interactivePayload.initialState);
    setIfHistory([interactivePayload.startNodeId]);
  };

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Breadcrumbs
            items={[
              { label: "Studio Dashboard", href: "/dashboard" },
              { label: "Universe", href: `/universes/${episode.universeId}` },
              { label: episode.title },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2">
            {canConvertFromActive && (
              <button
                type="button"
                disabled={converting}
                onClick={() => setFormatDialogOpen(true)}
                data-testid="generate-another-format-btn"
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-accentHover disabled:opacity-60"
              >
                <SparklesIcon className="h-3.5 w-3.5" />
                <span>Generate Another Format</span>
              </button>
            )}
            <Link
              href={
                activeVersion
                  ? `/episodes/${episode.id}/review?versionId=${encodeURIComponent(activeVersion.id)}`
                  : `/episodes/${episode.id}/review`
              }
              className="rounded-lg border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent transition hover:bg-accent/20"
            >
              Open Review Studio →
            </Link>
          </div>
        </div>

        <header className="studio-card rounded-2xl p-6">
          <div className="flex flex-wrap items-center gap-3">
            <EpisodeStatusBadge status={episode.status} />
            {activeVersion && (
              <>
                <span className="rounded-md border border-borderSubtle bg-surfaceElevated px-2 py-0.5 font-mono text-xs text-slate-300">
                  v{activeVersion.version} ·{" "}
                  {activeVersion.isPublished ? "Published Canon" : "Approved Format"}
                </span>
                <VersionReviewStatusBadge
                  status={activeVersion.reviewStatus}
                  isPublished={activeVersion.isPublished}
                />
              </>
            )}
            <span className="text-xs text-slate-400">
              {getEpisodeFormatLabel(effectiveFormat)} · {episode.durationMinutes} min
            </span>
          </div>
          <h1 className="mt-3 font-editorial text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            {episode.title}
          </h1>
          <p className="mt-1.5 max-w-3xl text-sm text-slate-300">{episode.synopsis}</p>

          {readerSwitchableVersions.length > 1 && (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-borderSubtle pt-3">
              <span className="text-xs font-medium text-slate-400">Available Formats:</span>
              {readerSwitchableVersions.map((ver) => {
                const verFormat = resolveReaderVersionFormat(episode, ver);
                const selected = activeVersion?.id === ver.id;
                return (
                  <button
                    key={ver.id}
                    type="button"
                    onClick={() => handleSelectReaderVersion(ver.id)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                      selected
                        ? "border-accent bg-accent/15 text-accent"
                        : "border-borderSubtle bg-canvas text-slate-300 hover:border-borderStrong hover:text-white"
                    }`}
                  >
                    v{ver.version} · {getEpisodeFormatLabel(verFormat)}
                    {ver.isPublished ? " (Canon)" : ""}
                  </button>
                );
              })}
            </div>
          )}
        </header>

        {conversionNotice && (
          <p
            role="status"
            className="rounded-xl border border-emerald-500/40 bg-emerald-950/40 px-4 py-3 text-xs text-emerald-200"
          >
            {conversionNotice}
          </p>
        )}

        {activeConversionRuns.length > 0 && (
          <div className="space-y-3">
            {activeConversionRuns.map((run) => (
              <GenerationRunTracker
                key={run.id}
                runId={run.id}
                initialRun={run}
                onStatusChange={(next) => {
                  setRuns((prev) => [next, ...prev.filter((r) => r.id !== next.id)]);
                  if (
                    next.status === "awaiting_review" ||
                    next.status === "approved" ||
                    next.status === "failed"
                  ) {
                    void loadEpisodeReader();
                  }
                }}
              />
            ))}
          </div>
        )}

        {/* Audio-Ready Player Panel */}
        <section
          aria-labelledby="audio-player-heading"
          className="studio-card space-y-4 rounded-2xl p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 rounded-lg border border-accent/30 bg-accent/10 p-2 text-accent">
                <HeadphonesIcon className="h-4 w-4" />
              </span>
              <div>
                <h2 id="audio-player-heading" className="text-sm font-semibold text-white">
                  Audio Narration Player
                </h2>
                <p className="text-xs text-slate-400">
                  {audioStatus?.configured
                    ? `Server TTS active (${audioStatus.provider})`
                    : "Server TTS provider not configured (TTS_PROVIDER=none) — browser Web Speech preview enabled"}
                </p>
              </div>
            </div>
            {savedProgress && (
              <span
                data-testid="saved-playback-badge"
                className="rounded-lg border border-emerald-500/30 bg-emerald-950/40 px-3 py-1 font-mono text-xs text-emerald-300"
              >
                Saved Bookmark: {Math.round(savedProgress.positionSeconds)}s
                {savedProgress.completed ? " (Completed)" : ""}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isPlaying ? (
              <button
                type="button"
                disabled={segments.length === 0}
                onClick={() => speakFromIndex(activeSegmentIdx)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-accentHover disabled:opacity-50"
              >
                <PlayIcon className="h-3.5 w-3.5" />
                <span>Play Narration</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handlePauseAndSave()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-400"
              >
                <PauseIcon className="h-3.5 w-3.5" />
                <span>Pause &amp; Save</span>
              </button>
            )}
            <button
              type="button"
              disabled={segments.length === 0 || activeSegmentIdx <= 0}
              onClick={() => speakFromIndex(Math.max(0, activeSegmentIdx - 1))}
              className="rounded-lg border border-borderSubtle bg-canvas px-3 py-1.5 text-xs text-slate-200 disabled:opacity-40"
            >
              ⏮ Prev
            </button>
            <button
              type="button"
              disabled={segments.length === 0 || activeSegmentIdx >= segments.length - 1}
              onClick={() => speakFromIndex(Math.min(segments.length - 1, activeSegmentIdx + 1))}
              className="rounded-lg border border-borderSubtle bg-canvas px-3 py-1.5 text-xs text-slate-200 disabled:opacity-40"
            >
              Next ⏭
            </button>

            <label className="ml-2 flex items-center gap-1.5 text-xs text-slate-300">
              <span>Speed</span>
              <select
                aria-label="Playback Speed"
                value={playbackRate}
                onChange={(e) => setPlaybackRate(Number(e.target.value))}
                className="rounded-lg border border-borderSubtle bg-canvas px-2 py-1 text-xs text-white"
              >
                <option value={0.85}>0.85x</option>
                <option value={1}>1.0x</option>
                <option value={1.25}>1.25x</option>
                <option value={1.5}>1.5x</option>
              </select>
            </label>

            <button
              type="button"
              disabled={savingProgress || !activeVersion}
              onClick={() => void persistProgress(currentPositionSec, false)}
              className="ml-auto rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-accent transition hover:border-accent"
            >
              {savingProgress ? "Saving…" : "Save Bookmark"}
            </button>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="audio-scrubber" className="flex justify-between text-xs text-slate-400">
              <span>Position: {currentPositionSec}s</span>
              <span>Duration: {totalEstimatedSeconds}s</span>
            </label>
            <input
              id="audio-scrubber"
              type="range"
              min={0}
              max={Math.max(1, totalEstimatedSeconds)}
              value={Math.min(currentPositionSec, totalEstimatedSeconds)}
              onChange={(e) => {
                const nextSec = Number(e.target.value);
                setCurrentPositionSec(nextSec);
                const idx = segments.findIndex((s, i) => {
                  const nextSeg = segments[i + 1];
                  return nextSec >= s.startSeconds && (!nextSeg || nextSec < nextSeg.startSeconds);
                });
                if (idx >= 0) setActiveSegmentIdx(idx);
              }}
              className="w-full"
            />
          </div>
        </section>

        {/* Scene Jump Navigation + Story Reader */}
        {!activeVersion ? (
          <div className="rounded-xl border border-borderSubtle bg-surface p-6 text-sm text-slate-400">
            No version content generated for this episode yet.
          </div>
        ) : interactivePayload && activeIfNode && !showAllIfNodes ? (
          <div className="grid gap-6 md:grid-cols-4">
            <aside className="studio-card h-fit space-y-4 rounded-2xl p-4 md:sticky md:top-20 md:col-span-1">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Interactive Path
                </h2>
                <button
                  type="button"
                  onClick={resetInteractivePlaythrough}
                  className="text-xs font-medium text-accent hover:underline"
                >
                  Restart
                </button>
              </div>
              <ol className="space-y-1 text-xs text-slate-300">
                {resolvedIfHistory.map((nodeId, idx) => {
                  const node = interactivePayload.nodes.find((n) => n.id === nodeId);
                  return (
                    <li key={`${nodeId}-${idx}`}>
                      <button
                        type="button"
                        onClick={() => setIfNodeId(nodeId)}
                        className={`w-full rounded-lg px-2 py-1 text-left transition ${
                          nodeId === activeIfNode.id
                            ? "bg-accent/15 font-semibold text-accent"
                            : "hover:bg-surfaceElevated hover:text-white"
                        }`}
                      >
                        {idx + 1}. {node?.title ?? nodeId}
                      </button>
                    </li>
                  );
                })}
              </ol>
              {Object.keys(resolvedIfState).length > 0 && (
                <div className="border-t border-borderSubtle pt-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Story State
                  </p>
                  <dl className="mt-1.5 space-y-1 text-xs">
                    {Object.entries(resolvedIfState).map(([key, value]) => (
                      <div key={key} className="flex items-center justify-between gap-2">
                        <dt className="font-mono text-slate-400">{key}</dt>
                        <dd className="font-mono text-slate-200">{String(value)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}
              <button
                type="button"
                onClick={() => setShowAllIfNodes(true)}
                className="w-full rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs text-slate-200 hover:border-borderStrong"
              >
                Inspect All Nodes ({interactivePayload.nodes.length})
              </button>
            </aside>

            <article className="studio-card space-y-6 rounded-2xl p-6 sm:p-8 md:col-span-3">
              <header className="border-b border-borderSubtle pb-3">
                <p className="font-mono text-xs uppercase tracking-wider text-accent">
                  Node {activeIfNode.sequence} · {activeIfNode.time} · {activeIfNode.mood}
                </p>
                <h2 className="mt-1 font-editorial text-xl font-semibold text-white">
                  {activeIfNode.title}
                </h2>
              </header>

              <p className="max-w-[65ch] whitespace-pre-wrap text-sm leading-relaxed text-slate-100">
                {activeIfNode.narrativeText}
              </p>

              {activeIfNode.isEnding ? (
                <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/25 p-4 text-sm text-emerald-200">
                  <p className="font-semibold">
                    Ending Reached
                    {activeIfNode.endingType
                      ? ` · ${activeIfNode.endingType.replace(/_/g, " ")}`
                      : ""}
                  </p>
                  <button
                    type="button"
                    onClick={resetInteractivePlaythrough}
                    className="mt-3 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-accentHover"
                  >
                    Play Another Path
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5 pt-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Choose Next Action
                  </p>
                  <div className="space-y-2">
                    {activeIfNode.choices.map((choice, cIdx) => (
                      <button
                        key={`${choice.id}-${cIdx}`}
                        type="button"
                        onClick={() => {
                          const targetNode = interactivePayload.nodes.find(
                            (n) => n.id === choice.targetNodeId,
                          );
                          setIfState({
                            ...resolvedIfState,
                            ...choice.stateEffects,
                            ...(targetNode?.stateChanges ?? {}),
                          });
                          setIfHistory([...resolvedIfHistory, choice.targetNodeId]);
                          setIfNodeId(choice.targetNodeId);
                        }}
                        className="block w-full rounded-xl border border-borderSubtle bg-canvas p-3.5 text-left transition hover:border-accent"
                      >
                        <p className="text-sm font-semibold text-white">{choice.label}</p>
                        <p className="mt-0.5 text-xs text-slate-400">
                          {choice.consequenceSummary}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </article>
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-4">
            <aside className="studio-card h-fit rounded-2xl p-4 md:sticky md:top-20 md:col-span-1">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Scenes ({scenes.length})
                </h2>
                {interactivePayload && (
                  <button
                    type="button"
                    onClick={() => setShowAllIfNodes(false)}
                    className="text-xs font-medium text-accent hover:underline"
                  >
                    Play Mode
                  </button>
                )}
              </div>
              <nav aria-label="Scene" className="mt-3 space-y-1">
                {scenes.map((scene, sIdx) => (
                  <a
                    key={`${scene.id}-${sIdx}`}
                    href={`#scene-${sIdx}-${scene.id}`}
                    className="block rounded-lg px-2.5 py-1.5 text-xs text-slate-300 transition hover:bg-surfaceElevated hover:text-white"
                  >
                    {scene.sequence}. {scene.heading}
                  </a>
                ))}
              </nav>
            </aside>

            <article className="studio-card space-y-10 rounded-2xl p-6 sm:p-8 md:col-span-3">
              {scenes.map((scene, sIdx) => (
                <section
                  key={`${scene.id}-${sIdx}`}
                  id={`scene-${sIdx}-${scene.id}`}
                  className="space-y-4"
                >
                  <header className="border-b border-borderSubtle pb-3">
                    <p className="font-mono text-xs uppercase tracking-wider text-accent">
                      Scene {scene.sequence} · {scene.time} · {scene.mood}
                    </p>
                    <h3 className="mt-1 font-editorial text-lg font-semibold text-white">
                      {scene.heading}
                    </h3>
                    {scene.visualDescription && (
                      <p className="mt-1 text-xs italic text-slate-400">
                        {scene.visualDescription}
                      </p>
                    )}
                  </header>

                  <div className="max-w-[65ch] space-y-3.5 text-sm leading-relaxed">
                    {scene.beats.map((beat, bIdx) => {
                      const beatKey = `${beat.id}-${bIdx}`;
                      const isCurrentBeat =
                        activeSegment !== null &&
                        activeSegment.sceneIndex === sIdx &&
                        activeSegment.beatIndex === bIdx;
                      if (beat.type === "sound") {
                        return (
                          <p
                            key={beatKey}
                            className="rounded-md bg-sky-950/30 px-3 py-1.5 font-mono text-xs text-sky-300"
                          >
                            [SFX · {beat.category.toUpperCase()}: {beat.soundCue}]
                          </p>
                        );
                      }
                      if (beat.type === "music") {
                        return (
                          <p
                            key={beatKey}
                            className="rounded-md bg-purple-950/30 px-3 py-1.5 font-mono text-xs text-purple-300"
                          >
                            [MUSIC: {beat.cue}]
                          </p>
                        );
                      }
                      if (beat.type === "transition") {
                        return (
                          <p
                            key={beatKey}
                            className="py-1 font-mono text-xs uppercase tracking-widest text-slate-400"
                          >
                            {beat.transitionType}
                          </p>
                        );
                      }
                      if (beat.type === "action") {
                        return (
                          <p key={beatKey} className="italic text-slate-300">
                            {beat.description}
                          </p>
                        );
                      }
                      if (beat.type === "narration") {
                        return (
                          <p
                            key={beatKey}
                            className={`rounded-lg px-2 py-1 text-slate-100 ${
                              isCurrentBeat ? "border-l-2 border-accent bg-accent/10" : ""
                            }`}
                          >
                            {beat.delivery ? (
                              <span className="mr-1.5 font-mono text-xs text-slate-400">
                                ({beat.delivery})
                              </span>
                            ) : null}
                            {beat.text}
                          </p>
                        );
                      }
                      const speakerName =
                        charNameMap.get(beat.speakerCharacterId) ?? beat.speakerCharacterId;
                      return (
                        <div
                          key={beatKey}
                          className={`rounded-xl border p-3.5 transition ${
                            isCurrentBeat
                              ? "border-accent bg-accent/10"
                              : "border-borderSubtle/80 bg-canvas"
                          }`}
                        >
                          <p className="font-mono text-xs font-semibold uppercase tracking-wide text-accent">
                            {speakerName}
                            {beat.delivery ? ` [${beat.delivery}]` : ""}
                            {beat.emotion ? ` · ${beat.emotion}` : ""}
                          </p>
                          <p className="mt-1.5 text-white">{beat.text}</p>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </article>
          </div>
        )}
      </div>

      {activeVersion && canConvertFromActive && (
        <GenerateAnotherFormatDialog
          open={formatDialogOpen}
          episodeTitle={episode.title}
          sourceVersionNumber={activeVersion.version}
          sourceFormat={effectiveFormat}
          activeTargetFormats={activeConversionTargetFormats}
          approvedTargetFormats={approvedTargetFormats}
          submitting={converting}
          onClose={() => setFormatDialogOpen(false)}
          onConfirm={handleStartFormatConversion}
        />
      )}
    </AppShell>
  );
}

export default function EpisodeReaderAndPlayerPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <p className="text-sm text-slate-300">Loading episode reader…</p>
        </AppShell>
      }
    >
      <EpisodeReaderContent />
    </Suspense>
  );
}

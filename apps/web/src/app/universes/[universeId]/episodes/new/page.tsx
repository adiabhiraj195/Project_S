"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState, type SyntheticEvent } from "react";
import {
  outputFormatSchema,
  type EndingType,
  type EpisodeType,
  type OutputFormat,
} from "@story-engine/contracts";
import { AppShell } from "../../../../../components/AppShell";
import { useRequireAuth } from "../../../../../components/AuthProvider";
import { Breadcrumbs } from "../../../../../components/Breadcrumbs";
import { GenerationRunTracker } from "../../../../../components/GenerationRunTracker";
import { AlertTriangleIcon, HeadphonesIcon } from "../../../../../components/Icons";
import { ApiClientError, apiClient } from "../../../../../lib/api-client";
import {
  getEpisodeFormatDescription,
  getEpisodeFormatLabel,
  getEpisodeFormatOptions,
} from "../../../../../lib/episode-formats";
import type {
  CharacterDto,
  EpisodeRoadmapItemDto,
  GenerationRunDto,
  StoryArcDto,
  UniverseDto,
} from "../../../../../lib/types";

function NewEpisodeContent() {
  const { user, loading: authLoading } = useRequireAuth();
  const params = useParams<{ universeId: string }>();
  const searchParams = useSearchParams();
  const universeId = params.universeId;

  const initialArcId = searchParams.get("arcId") ?? "";
  const initialRoadmapId = searchParams.get("roadmapItemId") ?? "";
  const rawInitialFormat = searchParams.get("format");
  const parsedInitialFormat = rawInitialFormat
    ? outputFormatSchema.safeParse(rawInitialFormat)
    : null;
  const initialFormat: OutputFormat = parsedInitialFormat?.success
    ? parsedInitialFormat.data
    : "novel_prose";

  const [universe, setUniverse] = useState<UniverseDto | null>(null);
  const [arcs, setArcs] = useState<StoryArcDto[]>([]);
  const [characters, setCharacters] = useState<CharacterDto[]>([]);
  const [roadmapItems, setRoadmapItems] = useState<EpisodeRoadmapItemDto[]>([]);
  const [loading, setLoading] = useState(true);

  const [episodeType, setEpisodeType] = useState<EpisodeType>(
    initialArcId ? "arc_dependent" : "standalone",
  );
  const [selectedArcId, setSelectedArcId] = useState(initialArcId);
  const [selectedRoadmapId, setSelectedRoadmapId] = useState(initialRoadmapId);
  const [title, setTitle] = useState("");
  const [synopsis, setSynopsis] = useState("");
  const [prompt, setPrompt] = useState("");
  const [format, setFormat] = useState<OutputFormat>(initialFormat);
  const [durationMinutes, setDurationMinutes] = useState(2);
  const [narrationWordsPerMinute, setNarrationWordsPerMinute] = useState(145);
  const [endingPreference, setEndingPreference] = useState<EndingType>("reveal");
  const [focusCharacterIds, setFocusCharacterIds] = useState<string[]>([]);
  const [constraintsText, setConstraintsText] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdEpisodeId, setCreatedEpisodeId] = useState<string | null>(null);
  const [activeRun, setActiveRun] = useState<GenerationRunDto | null>(null);

  const loadBaseData = useCallback(async () => {
    if (!universeId) return;
    setError(null);
    try {
      const [u, arcList, charList] = await Promise.all([
        apiClient.getUniverse(universeId),
        apiClient.listStoryArcs(universeId),
        apiClient.listCharacters(universeId),
      ]);
      setUniverse(u);
      const approvedArcs = arcList.filter((a) => a.status === "approved" || a.status === "active");
      setArcs(approvedArcs);
      setCharacters(charList);

      if (initialArcId && approvedArcs.some((a) => a.id === initialArcId)) {
        setSelectedArcId(initialArcId);
      } else if (approvedArcs[0] && initialArcId === "") {
        setSelectedArcId(approvedArcs[0].id);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load universe details.");
    } finally {
      setLoading(false);
    }
  }, [universeId, initialArcId]);

  useEffect(() => {
    if (!user || !universeId) return;
    void loadBaseData();
  }, [user, universeId, loadBaseData]);

  const selectedArc = useMemo(
    () => arcs.find((a) => a.id === selectedArcId) ?? null,
    [arcs, selectedArcId],
  );

  useEffect(() => {
    if (episodeType !== "arc_dependent" || !selectedArc || parsedInitialFormat?.success) return;
    setFormat(selectedArc.autoGenerationConfig.defaultFormat ?? "novel_prose");
  }, [episodeType, selectedArc, parsedInitialFormat?.success]);

  useEffect(() => {
    if (!selectedArcId || episodeType !== "arc_dependent") {
      setRoadmapItems([]);
      return;
    }
    let active = true;
    void apiClient
      .getArcRoadmap(selectedArcId)
      .then((items) => {
        if (!active) return;
        const sorted = [...items].sort((a, b) => a.sequence - b.sequence);
        setRoadmapItems(sorted);

        const preferred =
          sorted.find((item) => item.id === initialRoadmapId) ??
          sorted.find((item) => item.status === "planned" || item.status === "ready") ??
          sorted[0];
        if (preferred) {
          setSelectedRoadmapId(preferred.id);
          if (!title) setTitle(preferred.title);
          if (!synopsis) setSynopsis(preferred.premise);
          if (!prompt) {
            setPrompt(`${preferred.premise} Objective: ${preferred.objective}.`);
          }
          setDurationMinutes(preferred.estimatedDurationMinutes);
          setEndingPreference(preferred.endingType);
          setFocusCharacterIds(preferred.focusCharacterIds);
        }
      })
      .catch(() => {
        if (active) setRoadmapItems([]);
      });
    return () => {
      active = false;
    };
  }, [selectedArcId, episodeType, initialRoadmapId]);

  const roadmapDependencyStatus = useMemo(() => {
    if (episodeType !== "arc_dependent" || !selectedRoadmapId) {
      return { satisfied: true, unmetLabels: [] as string[] };
    }
    const byId = new Map(roadmapItems.map((i) => [i.id, i]));
    const selected = byId.get(selectedRoadmapId);
    if (!selected) return { satisfied: true, unmetLabels: [] as string[] };
    const unmet = selected.dependencies
      .map((depId) => byId.get(depId))
      .filter(
        (dep) =>
          dep &&
          dep.status !== "approved" &&
          dep.status !== "published" &&
          dep.status !== "skipped",
      )
      .map((dep) => `Ep ${dep?.sequence ?? "?"}: ${dep?.title ?? ""}`);
    return { satisfied: unmet.length === 0, unmetLabels: unmet };
  }, [episodeType, selectedRoadmapId, roadmapItems]);

  const wordTargets = useMemo(() => {
    const target = Math.round(durationMinutes * narrationWordsPerMinute);
    const delta = Math.round(target * 0.1);
    return {
      target,
      min: Math.max(1, target - delta),
      max: target + delta,
    };
  }, [durationMinutes, narrationWordsPerMinute]);

  const toggleFocusChar = (charId: string) => {
    setFocusCharacterIds((prev) =>
      prev.includes(charId) ? prev.filter((id) => id !== charId) : [...prev, charId],
    );
  };

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!universe || !roadmapDependencyStatus.satisfied) return;
    setSubmitting(true);
    setError(null);

    try {
      const created = await apiClient.createEpisode(universe.id, {
        type: episodeType,
        ...(episodeType === "arc_dependent" && selectedArcId ? { storyArcId: selectedArcId } : {}),
        ...(episodeType === "arc_dependent" && selectedRoadmapId
          ? { roadmapItemId: selectedRoadmapId }
          : {}),
        title: title.trim() || "Untitled Episode",
        synopsis: synopsis.trim() || prompt.trim().slice(0, 300),
        durationMinutes,
        format,
        outputFormat: format,
      });
      setCreatedEpisodeId(created.id);

      const dispatch = await apiClient.generateEpisode(created.id, {
        durationMinutes,
        narrationWordsPerMinute,
        format,
        outputFormat: format,
        prompt: prompt.trim(),
        focusCharacterIds,
        endingPreference,
        contentConstraints: constraintsText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setActiveRun(dispatch.run);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to start episode generation.");
    } finally {
      setSubmitting(false);
    }
  };

  if (authLoading || loading) {
    return (
      <AppShell>
        <p className="text-sm text-slate-300">Loading episode studio…</p>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <Breadcrumbs
        items={[
          { label: "Studio Dashboard", href: "/dashboard" },
          { label: universe?.name ?? "Universe", href: `/universes/${universeId}` },
          { label: "Generate Episode" },
        ]}
      />

      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-borderSubtle pb-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-accent">
              Step 3 · Episode Production
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">
              Generate Episode
            </h1>
            <p className="mt-1 text-sm text-slate-300">
              Configure pacing, format, and narrative direction. Generated scripts pause in the
              Review Studio before touching canon.
            </p>
          </div>
          <Link
            href={`/universes/${universeId}`}
            className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-borderStrong"
          >
            ← {universe?.name ?? "Universe"} Workspace
          </Link>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-950/60 p-3.5 text-sm text-rose-200"
          >
            <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
            <span>{error}</span>
          </div>
        )}

        {universe && universe.status !== "approved" && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-950/50 p-4 text-sm text-amber-200"
          >
            <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <span>
              Approve <strong>{universe.name}</strong> canon before generating episodes.
            </span>
          </div>
        )}

        {activeRun && createdEpisodeId && (
          <div className="space-y-4">
            <GenerationRunTracker
              runId={activeRun.id}
              initialRun={activeRun}
              onStatusChange={(next) => setActiveRun(next)}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href={`/generation-runs/${activeRun.id}`}
                className="text-xs font-medium text-slate-300 underline hover:text-white"
              >
                Open Dedicated Run Log
              </Link>
              {activeRun.status === "awaiting_review" && (
                <div className="studio-card w-full rounded-xl border-amber-400/50 p-5">
                  <div className="flex items-start gap-3">
                    <span className="rounded-lg border border-amber-400/40 bg-amber-950/60 p-2 text-amber-200">
                      <HeadphonesIcon className="h-5 w-5" />
                    </span>
                    <div>
                      <p className="text-base font-semibold text-amber-200">
                        Episode Draft Ready for Review
                      </p>
                      <p className="mt-1 text-xs text-slate-200">
                        Inspect the rendered script, 12-dimension quality scorecard, continuity
                        report, and proposed canon changes.
                      </p>
                      <Link
                        href={`/episodes/${createdEpisodeId}/review`}
                        className="mt-3 inline-block rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-accentHover"
                      >
                        Open Episode Review Studio →
                      </Link>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-6">
          <section className="studio-card space-y-4 rounded-xl p-6">
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-white">1. Episode Mode</legend>
              <div className="flex flex-wrap gap-3">
                <label
                  className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-4 py-2.5 text-sm text-white transition ${
                    episodeType === "standalone"
                      ? "border-accent bg-accent/10"
                      : "border-borderSubtle bg-canvas"
                  }`}
                >
                  <input
                    type="radio"
                    name="episodeType"
                    value="standalone"
                    checked={episodeType === "standalone"}
                    onChange={() => setEpisodeType("standalone")}
                  />
                  <span>Standalone Episode</span>
                </label>
                <label
                  className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-4 py-2.5 text-sm text-white transition ${
                    episodeType === "arc_dependent"
                      ? "border-accent bg-accent/10"
                      : "border-borderSubtle bg-canvas"
                  }`}
                >
                  <input
                    type="radio"
                    name="episodeType"
                    value="arc_dependent"
                    disabled={arcs.length === 0}
                    checked={episodeType === "arc_dependent"}
                    onChange={() => setEpisodeType("arc_dependent")}
                  />
                  <span>Arc-Dependent Episode {arcs.length === 0 ? "(No approved arcs)" : ""}</span>
                </label>
              </div>
            </fieldset>

            {episodeType === "arc_dependent" && (
              <div className="grid gap-4 rounded-xl border border-borderSubtle bg-canvas p-4 md:grid-cols-2">
                <div>
                  <label htmlFor="ep-arc" className="block text-xs font-medium text-slate-300">
                    Story Arc
                  </label>
                  <select
                    id="ep-arc"
                    value={selectedArcId}
                    onChange={(e) => setSelectedArcId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-2 text-sm text-white"
                  >
                    {arcs.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.status})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="ep-roadmap" className="block text-xs font-medium text-slate-300">
                    Roadmap Slot
                  </label>
                  <select
                    id="ep-roadmap"
                    value={selectedRoadmapId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setSelectedRoadmapId(id);
                      const found = roadmapItems.find((i) => i.id === id);
                      if (found) {
                        setTitle(found.title);
                        setSynopsis(found.premise);
                        setPrompt(`${found.premise} Objective: ${found.objective}.`);
                        setDurationMinutes(found.estimatedDurationMinutes);
                      }
                    }}
                    className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-2 text-sm text-white"
                  >
                    {roadmapItems.map((item) => (
                      <option key={item.id} value={item.id}>
                        Ep {item.sequence}: {item.title} [{item.status}]
                      </option>
                    ))}
                  </select>
                </div>
                {!roadmapDependencyStatus.satisfied && (
                  <p role="alert" className="text-xs text-rose-300 md:col-span-2">
                    Blocked until prerequisite episodes are approved/published:{" "}
                    {roadmapDependencyStatus.unmetLabels.join(", ")}
                  </p>
                )}
              </div>
            )}
          </section>

          <section className="studio-card space-y-4 rounded-xl p-6">
            <h2 className="text-sm font-semibold text-white">2. Script &amp; Audio Pacing</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="ep-title" className="block text-sm font-medium text-slate-200">
                  Episode Title
                </label>
                <input
                  id="ep-title"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Echoes Across the Narrows"
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
                />
              </div>

              <div>
                <label htmlFor="ep-format" className="block text-sm font-medium text-slate-200">
                  Output Format
                </label>
                <select
                  id="ep-format"
                  value={format}
                  onChange={(e) => setFormat(e.target.value as OutputFormat)}
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
                >
                  {getEpisodeFormatOptions(format).map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.displayName} — {option.description}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-slate-400">
                  {getEpisodeFormatDescription(format)}
                </p>
                {episodeType === "arc_dependent" && selectedArc && (
                  <p className="mt-1 text-xs text-amber-200/80">
                    {selectedArc.autoGenerationConfig.defaultFormat
                      ? `Arc format remembered: ${getEpisodeFormatLabel(selectedArc.autoGenerationConfig.defaultFormat)} (you can override here anytime).`
                      : "No format locked for this arc yet — your choice (default: Novel-style prose) will be remembered for future episodes."}
                  </p>
                )}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div>
                <label htmlFor="ep-duration" className="block text-sm font-medium text-slate-200">
                  Target Duration (minutes)
                </label>
                <input
                  id="ep-duration"
                  type="number"
                  min={1}
                  max={60}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Math.max(1, Number(e.target.value)))}
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label htmlFor="ep-wpm" className="block text-sm font-medium text-slate-200">
                  Narration WPM
                </label>
                <input
                  id="ep-wpm"
                  type="number"
                  min={100}
                  max={200}
                  value={narrationWordsPerMinute}
                  onChange={(e) => setNarrationWordsPerMinute(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label htmlFor="ep-ending" className="block text-sm font-medium text-slate-200">
                  Ending Type
                </label>
                <select
                  id="ep-ending"
                  value={endingPreference}
                  onChange={(e) => setEndingPreference(e.target.value as EndingType)}
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
                >
                  <option value="reveal">Reveal</option>
                  <option value="closure">Closure</option>
                  <option value="cliffhanger">Cliffhanger</option>
                  <option value="emotional_resolution">Emotional Resolution</option>
                  <option value="transition">Transition</option>
                  <option value="open_question">Open Question</option>
                </select>
              </div>
            </div>

            <p className="rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2.5 text-xs text-slate-300">
              Target spoken budget:{" "}
              <strong className="text-accent">{wordTargets.target} words</strong> (±10% tolerated
              band: {wordTargets.min}–{wordTargets.max} words)
            </p>
          </section>

          <section className="studio-card space-y-4 rounded-xl p-6">
            <h2 className="text-sm font-semibold text-white">3. Creative Direction &amp; Cast</h2>
            <div>
              <label htmlFor="ep-synopsis" className="block text-sm font-medium text-slate-200">
                Synopsis
              </label>
              <input
                id="ep-synopsis"
                value={synopsis}
                onChange={(e) => setSynopsis(e.target.value)}
                placeholder="Short 1-2 sentence logline"
                className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
              />
            </div>

            <div>
              <label htmlFor="ep-prompt" className="block text-sm font-medium text-slate-200">
                Episode Creative Direction &amp; Prompt
              </label>
              <textarea
                id="ep-prompt"
                required
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Describe the dramatic incident, sensory mood, conflict, and reveal..."
                className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
              />
            </div>

            {characters.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-slate-200">Focus Characters</legend>
                <div className="flex flex-wrap gap-2">
                  {characters.map((ch) => (
                    <label
                      key={ch.id}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-borderSubtle bg-canvas px-3 py-1.5 text-xs text-slate-200 hover:border-borderStrong"
                    >
                      <input
                        type="checkbox"
                        checked={focusCharacterIds.includes(ch.id)}
                        onChange={() => toggleFocusChar(ch.id)}
                      />
                      <span>{ch.name}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            <div>
              <label htmlFor="ep-constraints" className="block text-sm font-medium text-slate-200">
                Additional Content Constraints (optional, one per line)
              </label>
              <textarea
                id="ep-constraints"
                rows={2}
                value={constraintsText}
                onChange={(e) => setConstraintsText(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
              />
            </div>
          </section>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={
                submitting ||
                !universe ||
                universe.status !== "approved" ||
                !roadmapDependencyStatus.satisfied
              }
              className="rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-sm transition hover:bg-accentHover disabled:opacity-60"
            >
              {submitting ? "Dispatching Episode Pipeline…" : "Generate Episode Draft"}
            </button>
          </div>
        </form>
      </div>
    </AppShell>
  );
}

export default function NewEpisodePage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <p className="text-sm text-slate-300">Loading episode wizard…</p>
        </AppShell>
      }
    >
      <NewEpisodeContent />
    </Suspense>
  );
}

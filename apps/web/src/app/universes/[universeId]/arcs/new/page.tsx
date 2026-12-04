"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState, type SyntheticEvent } from "react";
import { AppShell } from "../../../../../components/AppShell";
import { useRequireAuth } from "../../../../../components/AuthProvider";
import { Breadcrumbs } from "../../../../../components/Breadcrumbs";
import { GenerationRunTracker } from "../../../../../components/GenerationRunTracker";
import { AlertTriangleIcon, GitBranchIcon, SparklesIcon } from "../../../../../components/Icons";
import { ApiClientError, apiClient } from "../../../../../lib/api-client";
import type { CharacterDto, GenerationRunDto, UniverseDto } from "../../../../../lib/types";

export default function NewStoryArcPage() {
  const { user, loading: authLoading } = useRequireAuth();
  const params = useParams<{ universeId: string }>();
  const router = useRouter();
  const universeId = params.universeId;

  const [universe, setUniverse] = useState<UniverseDto | null>(null);
  const [characters, setCharacters] = useState<CharacterDto[]>([]);
  const [loadingContext, setLoadingContext] = useState(true);

  const [mode, setMode] = useState<"ai" | "manual">("ai");
  const [name, setName] = useState("");
  const [concept, setConcept] = useState("");
  const [theme, setTheme] = useState("");
  const [tone, setTone] = useState("");
  const [targetEpisodeCount, setTargetEpisodeCount] = useState(4);
  const [focusIds, setFocusIds] = useState<string[]>([]);
  const [constraintsText, setConstraintsText] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeRun, setActiveRun] = useState<GenerationRunDto | null>(null);
  const [createdArcId, setCreatedArcId] = useState<string | null>(null);

  useEffect(() => {
    if (!user || !universeId) return;
    let active = true;
    const load = async () => {
      try {
        const [u, chars] = await Promise.all([
          apiClient.getUniverse(universeId),
          apiClient.listCharacters(universeId),
        ]);
        if (!active) return;
        setUniverse(u);
        setCharacters(chars);
        setTone(u.tone);
      } catch (err) {
        if (!active) return;
        setError(err instanceof ApiClientError ? err.message : "Failed to load universe context.");
      } finally {
        if (active) setLoadingContext(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [user, universeId]);

  const toggleFocusCharacter = (characterId: string) => {
    setFocusIds((prev) =>
      prev.includes(characterId) ? prev.filter((id) => id !== characterId) : [...prev, characterId],
    );
  };

  const handleSubmit = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!universe || !universeId) return;
    setError(null);
    setSubmitting(true);

    const constraints = constraintsText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const arc = await apiClient.createStoryArc(universeId, {
        name: name.trim(),
        synopsis: concept.trim().slice(0, 4000),
      });
      setCreatedArcId(arc.id);

      if (mode === "manual") {
        router.push(`/universes/${universeId}/arcs/${arc.id}`);
        return;
      }

      const dispatch = await apiClient.generateStoryArc(arc.id, {
        name: name.trim(),
        concept: concept.trim(),
        ...(theme.trim() ? { theme: theme.trim() } : {}),
        ...(tone.trim() ? { tone: tone.trim() } : {}),
        targetEpisodeCount,
        focusCharacterIds: focusIds,
        constraints,
      });
      setActiveRun(dispatch.run);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to create story arc.");
    } finally {
      setSubmitting(false);
    }
  };

  if (authLoading || loadingContext) {
    return (
      <AppShell>
        <p className="text-sm text-slate-300">Loading universe canon…</p>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <Breadcrumbs
        items={[
          { label: "Studio Dashboard", href: "/dashboard" },
          { label: universe?.name ?? "Universe", href: `/universes/${universeId}` },
          { label: "New Story Arc" },
        ]}
      />

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-borderSubtle pb-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">
            Step 2 · Arc Planning
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">
            Create Story Arc
          </h1>
          <p className="mt-1 text-sm text-slate-300">
            Plan a multi-episode narrative arc anchored strictly to canonical world rules and cast.
          </p>
        </div>
        <Link
          href={`/universes/${universeId}`}
          className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-borderStrong"
        >
          ← Back to {universe?.name ?? "Universe"}
        </Link>
      </div>

      {universe && universe.status !== "approved" && (
        <div
          role="alert"
          className="mb-6 flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-950/50 p-4 text-sm text-amber-200"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <span>
            Universe <strong>{universe.name}</strong> is currently{" "}
            <strong>{universe.status}</strong>. Approve the universe canon before starting an AI
            story arc workflow.
          </span>
        </div>
      )}

      {activeRun && createdArcId ? (
        <div className="space-y-6">
          <GenerationRunTracker
            runId={activeRun.id}
            initialRun={activeRun}
            onStatusChange={(next) => setActiveRun(next)}
          />
          {activeRun.status === "awaiting_review" && (
            <div className="studio-card rounded-xl border-amber-500/40 p-6">
              <div className="flex items-start gap-3">
                <span className="rounded-lg border border-amber-400/40 bg-amber-950/60 p-2 text-amber-200">
                  <GitBranchIcon className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-lg font-semibold text-amber-200">
                    Story Arc Draft &amp; Roadmap Ready for Review
                  </h2>
                  <p className="mt-1 text-sm text-slate-200">
                    Inspect phases, character journeys, and episode dependencies before promoting to
                    canon.
                  </p>
                  <Link
                    href={`/universes/${universeId}/arcs/${createdArcId}`}
                    className="mt-4 inline-block rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-accentHover"
                  >
                    Review Story Arc Draft →
                  </Link>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-6">
          <fieldset className="studio-card space-y-3 rounded-xl p-5">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-300">
              Creation Mode
            </legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <label
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition ${
                  mode === "ai"
                    ? "border-accent bg-accent/10"
                    : "border-borderSubtle bg-canvas hover:border-borderStrong"
                }`}
              >
                <input
                  type="radio"
                  name="arcMode"
                  checked={mode === "ai"}
                  onChange={() => setMode("ai")}
                  className="mt-1"
                />
                <div>
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-white">
                    <SparklesIcon className="h-4 w-4 text-accent" />
                    AI Story Arc Architect
                  </span>
                  <span className="mt-1 block text-xs text-slate-300">
                    Generates flexible phases, journeys, mysteries, and dependency-checked roadmap.
                  </span>
                </div>
              </label>

              <label
                className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition ${
                  mode === "manual"
                    ? "border-accent bg-accent/10"
                    : "border-borderSubtle bg-canvas hover:border-borderStrong"
                }`}
              >
                <input
                  type="radio"
                  name="arcMode"
                  checked={mode === "manual"}
                  onChange={() => setMode("manual")}
                  className="mt-1"
                />
                <div>
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-white">
                    <GitBranchIcon className="h-4 w-4 text-slate-300" />
                    Manual Arc Draft
                  </span>
                  <span className="mt-1 block text-xs text-slate-300">
                    Creates an editable blank story arc for direct authoring.
                  </span>
                </div>
              </label>
            </div>
          </fieldset>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-950/60 px-4 py-3 text-sm text-rose-200"
            >
              <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
              <span>{error}</span>
            </div>
          )}

          <div className="studio-card space-y-5 rounded-xl p-6">
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="arc-name" className="block text-sm font-medium text-slate-200">
                  Arc Title
                </label>
                <input
                  id="arc-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., The Phantom Signal"
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
                />
              </div>

              <div>
                <label htmlFor="arc-episodes" className="block text-sm font-medium text-slate-200">
                  Target Episode Count (2–24)
                </label>
                <input
                  id="arc-episodes"
                  type="number"
                  min={2}
                  max={24}
                  required
                  value={targetEpisodeCount}
                  onChange={(e) => setTargetEpisodeCount(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
                />
              </div>

              <div>
                <label htmlFor="arc-theme" className="block text-sm font-medium text-slate-200">
                  Central Theme (optional)
                </label>
                <input
                  id="arc-theme"
                  value={theme}
                  onChange={(e) => setTheme(e.target.value)}
                  placeholder="e.g., Duty vs concealed truth"
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
                />
              </div>

              <div>
                <label htmlFor="arc-tone" className="block text-sm font-medium text-slate-200">
                  Arc Tone
                </label>
                <input
                  id="arc-tone"
                  value={tone}
                  onChange={(e) => setTone(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
                />
              </div>
            </div>

            <div>
              <label htmlFor="arc-concept" className="block text-sm font-medium text-slate-200">
                Arc Concept &amp; Conflict Premise
              </label>
              <textarea
                id="arc-concept"
                required
                rows={4}
                value={concept}
                onChange={(e) => setConcept(e.target.value)}
                placeholder="Outline the overarching dramatic conflict, turning points, and intended resolution..."
                className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
              />
            </div>

            {characters.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-slate-200">
                  Focus Characters (optional)
                </legend>
                <div className="flex flex-wrap gap-2.5">
                  {characters.map((c) => (
                    <label
                      key={c.id}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-borderSubtle bg-canvas px-3 py-1.5 text-xs text-slate-200 hover:border-borderStrong"
                    >
                      <input
                        type="checkbox"
                        checked={focusIds.includes(c.id)}
                        onChange={() => toggleFocusCharacter(c.id)}
                      />
                      <span>
                        {c.name} ({c.role})
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            <div>
              <label htmlFor="arc-constraints" className="block text-sm font-medium text-slate-200">
                Canon Constraints (one per line, optional)
              </label>
              <textarea
                id="arc-constraints"
                rows={2}
                value={constraintsText}
                onChange={(e) => setConstraintsText(e.target.value)}
                placeholder="Must preserve character alliances from Episode 1..."
                className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3">
            <Link
              href={`/universes/${universeId}`}
              className="rounded-lg border border-borderSubtle bg-surfaceElevated px-4 py-2 text-sm text-slate-200 hover:border-borderStrong"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={submitting || (mode === "ai" && universe?.status !== "approved")}
              className="rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-accentHover disabled:opacity-60"
            >
              {submitting
                ? mode === "ai"
                  ? "Starting Arc Workflow…"
                  : "Creating Arc…"
                : mode === "ai"
                  ? "Generate Story Arc Plan"
                  : "Create Manual Arc"}
            </button>
          </div>
        </form>
      )}
    </AppShell>
  );
}

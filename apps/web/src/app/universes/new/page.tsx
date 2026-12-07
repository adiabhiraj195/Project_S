"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";
import { AppShell } from "../../../components/AppShell";
import { useRequireAuth } from "../../../components/AuthProvider";
import { Breadcrumbs } from "../../../components/Breadcrumbs";
import { GenerationRunTracker } from "../../../components/GenerationRunTracker";
import { AlertTriangleIcon, BookOpenIcon, SparklesIcon } from "../../../components/Icons";
import { ApiClientError, apiClient } from "../../../lib/api-client";
import type { GenerationRunDto } from "../../../lib/types";

export default function NewUniversePage() {
  const { user, loading: authLoading } = useRequireAuth();
  const router = useRouter();

  const [mode, setMode] = useState<"ai" | "manual">("ai");
  const [name, setName] = useState("");
  const [genre, setGenre] = useState("");
  const [subgenresText, setSubgenresText] = useState("");
  const [tone, setTone] = useState("");
  const [targetAudience, setTargetAudience] = useState("");
  const [ageRating, setAgeRating] = useState("");
  const [exclusionsText, setExclusionsText] = useState("");
  const [concept, setConcept] = useState("");
  const [inspiration, setInspiration] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeRun, setActiveRun] = useState<GenerationRunDto | null>(null);
  const [createdUniverseId, setCreatedUniverseId] = useState<string | null>(null);

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user) return;
    setError(null);
    setSubmitting(true);

    const subgenres = subgenresText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const exclusions = exclusionsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const universe = await apiClient.createUniverse({
        name: name.trim(),
        description: concept.trim().slice(0, 2000),
        premise: concept.trim().slice(0, 5000),
        genre: genre.trim(),
        subgenres,
        tone: tone.trim(),
        targetAudience: targetAudience.trim() || null,
        contentBoundaries: {
          ageRating: ageRating.trim() || null,
          exclusions,
        },
      });
      setCreatedUniverseId(universe.id);

      if (mode === "manual") {
        router.push(`/universes/${universe.id}`);
        return;
      }

      const dispatched = await apiClient.generateUniverse(universe.id, {
        name: name.trim(),
        concept: concept.trim(),
        genre: genre.trim(),
        subgenres,
        tone: tone.trim(),
        targetAudience: targetAudience.trim() || null,
        contentBoundaries: {
          ageRating: ageRating.trim() || null,
          exclusions,
        },
        ...(inspiration.trim() ? { inspiration: inspiration.trim() } : {}),
      });
      setActiveRun(dispatched.run);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Failed to initialize universe creation.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (authLoading) {
    return (
      <AppShell>
        <p className="text-sm text-slate-300">Checking session…</p>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <Breadcrumbs
        items={[{ label: "Studio Dashboard", href: "/dashboard" }, { label: "New Universe" }]}
      />

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-borderSubtle pb-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">
            Step 1 · Worldbuilding
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">
            Create Fictional Universe
          </h1>
          <p className="mt-1 text-sm text-slate-300">
            Generate a full world bible with rules, locations, characters, and relationships, or
            start with a blank editable draft.
          </p>
        </div>
        <Link
          href="/dashboard"
          className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-borderStrong hover:text-white"
        >
          ← Back to Dashboard
        </Link>
      </div>

      {activeRun && createdUniverseId ? (
        <div className="space-y-6">
          <GenerationRunTracker
            runId={activeRun.id}
            initialRun={activeRun}
            onStatusChange={(updated) => setActiveRun(updated)}
          />
          {activeRun.status === "awaiting_review" && (
            <div className="studio-card rounded-xl border-amber-500/40 p-6">
              <div className="flex items-start gap-3">
                <span className="rounded-lg border border-amber-400/40 bg-amber-950/60 p-2 text-amber-200">
                  <SparklesIcon className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-lg font-semibold text-amber-200">
                    Universe Draft Ready for Review
                  </h2>
                  <p className="mt-1 text-sm text-slate-200">
                    Open the workspace to inspect generated rules, characters, relationships, and
                    promote to canon.
                  </p>
                  <Link
                    href={`/universes/${createdUniverseId}`}
                    className="mt-4 inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-accentHover"
                  >
                    Review &amp; Edit Draft →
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
                  name="creationMode"
                  checked={mode === "ai"}
                  onChange={() => setMode("ai")}
                  className="mt-1"
                />
                <div>
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-white">
                    <SparklesIcon className="h-4 w-4 text-accent" />
                    AI Universe Architect
                  </span>
                  <span className="mt-1 block text-xs text-slate-300">
                    Runs the multi-stage world builder and pauses for human review before canon.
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
                  name="creationMode"
                  checked={mode === "manual"}
                  onChange={() => setMode("manual")}
                  className="mt-1"
                />
                <div>
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-white">
                    <BookOpenIcon className="h-4 w-4 text-slate-300" />
                    Manual Blank Draft
                  </span>
                  <span className="mt-1 block text-xs text-slate-300">
                    Creates an editable draft immediately so you can craft rules and cast by hand.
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

          <section className="studio-card space-y-5 rounded-xl p-6">
            <div>
              <h2 className="text-base font-semibold text-white">1. Identity &amp; Atmosphere</h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Define the title, genre classification, and tonal feel for audio storytelling.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="u-name" className="block text-sm font-medium text-slate-200">
                  Universe Name
                </label>
                <input
                  id="u-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Lantern Reach"
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white placeholder-slate-500"
                />
              </div>

              <div>
                <label htmlFor="u-genre" className="block text-sm font-medium text-slate-200">
                  Primary Genre
                </label>
                <input
                  id="u-genre"
                  required
                  value={genre}
                  onChange={(e) => setGenre(e.target.value)}
                  placeholder="e.g., Maritime Mystery"
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white placeholder-slate-500"
                />
              </div>

              <div>
                <label htmlFor="u-tone" className="block text-sm font-medium text-slate-200">
                  Tone &amp; Atmosphere
                </label>
                <input
                  id="u-tone"
                  required
                  value={tone}
                  onChange={(e) => setTone(e.target.value)}
                  placeholder="e.g., Atmospheric, tense, intimate, character-driven"
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white placeholder-slate-500"
                />
              </div>

              <div>
                <label htmlFor="u-audience" className="block text-sm font-medium text-slate-200">
                  Target Audience (optional)
                </label>
                <input
                  id="u-audience"
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value)}
                  placeholder="Undecided / leave blank unless specified"
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white placeholder-slate-500"
                />
              </div>

              <div>
                <label htmlFor="u-subgenres" className="block text-sm font-medium text-slate-200">
                  Subgenres (comma-separated)
                </label>
                <input
                  id="u-subgenres"
                  value={subgenresText}
                  onChange={(e) => setSubgenresText(e.target.value)}
                  placeholder="Slow Burn, Folk Gothic, Investigative Mystery"
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white placeholder-slate-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="u-rating" className="block text-sm font-medium text-slate-200">
                    Age Rating (optional)
                  </label>
                  <input
                    id="u-rating"
                    value={ageRating}
                    onChange={(e) => setAgeRating(e.target.value)}
                    placeholder="Undecided (e.g., PG-13, TV-14)"
                    className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white placeholder-slate-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="u-exclusions"
                    className="block text-sm font-medium text-slate-200"
                  >
                    Exclusions
                  </label>
                  <input
                    id="u-exclusions"
                    value={exclusionsText}
                    onChange={(e) => setExclusionsText(e.target.value)}
                    placeholder="Gore, Sexual violence"
                    className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white placeholder-slate-500"
                  />
                </div>
              </div>
            </div>
          </section>

          <section className="studio-card space-y-4 rounded-xl p-6">
            <div>
              <h2 className="text-base font-semibold text-white">2. Core Premise &amp; Seed</h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Describe the central tension, setting constraints, and acoustic signatures.
              </p>
            </div>

            <div>
              <label htmlFor="u-concept" className="block text-sm font-medium text-slate-200">
                High Concept &amp; Premise
              </label>
              <textarea
                id="u-concept"
                required
                rows={4}
                value={concept}
                onChange={(e) => setConcept(e.target.value)}
                placeholder="Describe the core premise, setting constraints, central tension, and what makes stories here captivating in audio..."
                className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2.5 text-sm text-white placeholder-slate-500"
              />
            </div>

            {mode === "ai" && (
              <div>
                <label htmlFor="u-inspiration" className="block text-sm font-medium text-slate-200">
                  Inspirations &amp; Constraints (optional)
                </label>
                <textarea
                  id="u-inspiration"
                  rows={2}
                  value={inspiration}
                  onChange={(e) => setInspiration(e.target.value)}
                  placeholder="Stylistic touchpoints, acoustic signatures, or specific taboo rules..."
                  className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2.5 text-sm text-white placeholder-slate-500"
                />
              </div>
            )}
          </section>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <Link
              href="/dashboard"
              className="rounded-lg border border-borderSubtle bg-surfaceElevated px-4 py-2 text-sm font-medium text-slate-200 hover:border-borderStrong"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-sm transition hover:bg-accentHover disabled:opacity-60"
            >
              {submitting
                ? mode === "ai"
                  ? "Starting AI Workflow…"
                  : "Creating Draft…"
                : mode === "ai"
                  ? "Generate Universe Bible"
                  : "Create Manual Draft"}
            </button>
          </div>
        </form>
      )}
    </AppShell>
  );
}

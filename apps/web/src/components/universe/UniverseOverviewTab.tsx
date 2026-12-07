"use client";

import { useEffect, useState, type SyntheticEvent } from "react";
import { ApiClientError, apiClient } from "../../lib/api-client";
import type { UniverseDto } from "../../lib/types";
import { AlertTriangleIcon, CheckCircleIcon } from "../Icons";

export function UniverseOverviewTab({
  universe,
  onUpdated,
}: {
  universe: UniverseDto;
  onUpdated: (next: UniverseDto) => void;
}) {
  const [name, setName] = useState(universe.name);
  const [genre, setGenre] = useState(universe.genre);
  const [tone, setTone] = useState(universe.tone);
  const [targetAudience, setTargetAudience] = useState(universe.targetAudience);
  const [description, setDescription] = useState(universe.description);
  const [premise, setPremise] = useState(universe.premise);
  const [worldOverview, setWorldOverview] = useState(universe.worldOverview);
  const [geographySummary, setGeographySummary] = useState(universe.geographySummary);
  const [societyAndCulture, setSocietyAndCulture] = useState(universe.societyAndCulture);
  const [systemName, setSystemName] = useState(universe.powerOrTechSystems.name ?? "");
  const [systemOverview, setSystemOverview] = useState(universe.powerOrTechSystems.overview);
  const [conflictsText, setConflictsText] = useState(universe.centralConflicts.join("\n"));
  const [mysteriesText, setMysteriesText] = useState(universe.centralMysteries.join("\n"));
  const [changeSummary, setChangeSummary] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(universe.name);
    setGenre(universe.genre);
    setTone(universe.tone);
    setTargetAudience(universe.targetAudience);
    setDescription(universe.description);
    setPremise(universe.premise);
    setWorldOverview(universe.worldOverview);
    setGeographySummary(universe.geographySummary);
    setSocietyAndCulture(universe.societyAndCulture);
    setSystemName(universe.powerOrTechSystems.name ?? "");
    setSystemOverview(universe.powerOrTechSystems.overview);
    setConflictsText(universe.centralConflicts.join("\n"));
    setMysteriesText(universe.centralMysteries.join("\n"));
  }, [universe]);

  const handleSave = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      const updated = await apiClient.updateUniverse(universe.id, {
        name: name.trim(),
        genre: genre.trim(),
        tone: tone.trim(),
        targetAudience: targetAudience.trim() || null,
        description: description.trim(),
        premise: premise.trim(),
        worldOverview: worldOverview.trim(),
        geographySummary: geographySummary.trim(),
        societyAndCulture: societyAndCulture.trim(),
        powerOrTechSystems: {
          ...(systemName.trim() ? { name: systemName.trim() } : {}),
          overview: systemOverview.trim(),
          limitations: universe.powerOrTechSystems.limitations,
          costs: universe.powerOrTechSystems.costs,
        },
        centralConflicts: conflictsText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        centralMysteries: mysteriesText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        expectedVersion: universe.currentVersion,
        ...(changeSummary.trim() ? { changeSummary: changeSummary.trim() } : {}),
      });
      setChangeSummary("");
      setMessage(`Saved version v${updated.currentVersion}.`);
      onUpdated(updated);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? `${err.message} (${err.code})`
          : "Failed to save universe edits.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSave(e)} className="space-y-6">
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-950/60 p-3.5 text-sm text-rose-200"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span>{error}</span>
        </div>
      )}
      {message && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-950/50 p-3.5 text-sm text-emerald-200"
        >
          <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
          <span>{message}</span>
        </div>
      )}

      <section className="space-y-4 rounded-xl border border-borderSubtle bg-canvas/70 p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-accent">
          1. Identity &amp; Classification
        </h2>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="edit-name" className="block text-sm font-medium text-slate-200">
              Universe Name
            </label>
            <input
              id="edit-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3.5 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="edit-genre" className="block text-sm font-medium text-slate-200">
              Genre
            </label>
            <input
              id="edit-genre"
              required
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3.5 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="edit-tone" className="block text-sm font-medium text-slate-200">
              Tone
            </label>
            <input
              id="edit-tone"
              required
              value={tone}
              onChange={(e) => setTone(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3.5 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="edit-audience" className="block text-sm font-medium text-slate-200">
              Target Audience
            </label>
            <input
              id="edit-audience"
              required
              value={targetAudience}
              onChange={(e) => setTargetAudience(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3.5 py-2 text-sm text-white"
            />
          </div>
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-borderSubtle bg-canvas/70 p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-accent">
          2. Premise &amp; World Bible Overview
        </h2>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="edit-description" className="block text-sm font-medium text-slate-200">
              Summary Description
            </label>
            <textarea
              id="edit-description"
              rows={3}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3.5 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="edit-premise" className="block text-sm font-medium text-slate-200">
              Core Premise
            </label>
            <textarea
              id="edit-premise"
              rows={3}
              required
              value={premise}
              onChange={(e) => setPremise(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3.5 py-2 text-sm text-white"
            />
          </div>
        </div>

        <div>
          <label htmlFor="edit-overview" className="block text-sm font-medium text-slate-200">
            World Bible Overview
          </label>
          <textarea
            id="edit-overview"
            rows={4}
            value={worldOverview}
            onChange={(e) => setWorldOverview(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3.5 py-2 text-sm text-white"
          />
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-borderSubtle bg-canvas/70 p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-accent">
          3. Geography, Culture &amp; Systems
        </h2>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="edit-geo" className="block text-sm font-medium text-slate-200">
              Geography &amp; Regions Summary
            </label>
            <textarea
              id="edit-geo"
              rows={3}
              value={geographySummary}
              onChange={(e) => setGeographySummary(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3.5 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="edit-culture" className="block text-sm font-medium text-slate-200">
              Society &amp; Culture
            </label>
            <textarea
              id="edit-culture"
              rows={3}
              value={societyAndCulture}
              onChange={(e) => setSocietyAndCulture(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3.5 py-2 text-sm text-white"
            />
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="edit-system-name" className="block text-sm font-medium text-slate-200">
              Power / Technology System Name
            </label>
            <input
              id="edit-system-name"
              value={systemName}
              onChange={(e) => setSystemName(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3.5 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label
              htmlFor="edit-system-overview"
              className="block text-sm font-medium text-slate-200"
            >
              Power / Technology System Overview
            </label>
            <textarea
              id="edit-system-overview"
              rows={2}
              value={systemOverview}
              onChange={(e) => setSystemOverview(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3.5 py-2 text-sm text-white"
            />
          </div>
        </div>
      </section>

      <section className="space-y-4 rounded-xl border border-borderSubtle bg-canvas/70 p-5">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-accent">
          4. Central Conflicts &amp; Mysteries
        </h2>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="edit-conflicts" className="block text-sm font-medium text-slate-200">
              Central Conflicts (one per line)
            </label>
            <textarea
              id="edit-conflicts"
              rows={3}
              value={conflictsText}
              onChange={(e) => setConflictsText(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3.5 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="edit-mysteries" className="block text-sm font-medium text-slate-200">
              Central Mysteries (one per line)
            </label>
            <textarea
              id="edit-mysteries"
              rows={3}
              value={mysteriesText}
              onChange={(e) => setMysteriesText(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3.5 py-2 text-sm text-white"
            />
          </div>
        </div>
      </section>

      <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-borderSubtle bg-surfaceElevated/60 p-4">
        <div className="min-w-[260px] flex-1">
          <label htmlFor="edit-change-summary" className="block text-xs font-medium text-slate-300">
            Version Change Summary (optional)
          </label>
          <input
            id="edit-change-summary"
            value={changeSummary}
            onChange={(e) => setChangeSummary(e.target.value)}
            placeholder="Describe what changed in this revision"
            className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2 text-sm text-white"
          />
        </div>
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-accentHover disabled:opacity-60"
        >
          {saving ? "Saving Changes…" : `Save Universe Changes (v${universe.currentVersion})`}
        </button>
      </div>
    </form>
  );
}

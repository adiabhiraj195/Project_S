"use client";

import { useState, type SyntheticEvent } from "react";
import type { LocationContract, LocationStatus } from "@story-engine/contracts";
import { ApiClientError, apiClient } from "../../lib/api-client";
import type { LocationDto } from "../../lib/types";
import { AlertTriangleIcon, MapPinIcon, SparklesIcon } from "../Icons";

export function UniverseLocationsTab({
  universeId,
  locations,
  draftPreviewLocations,
  onLocationsChanged,
}: {
  universeId: string;
  locations: LocationDto[];
  draftPreviewLocations?: LocationContract[];
  onLocationsChanged: () => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [region, setRegion] = useState("");
  const [description, setDescription] = useState("");
  const [atmosphere, setAtmosphere] = useState("");
  const [ambienceText, setAmbienceText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAdd = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiClient.createLocation(universeId, {
        name: name.trim(),
        region: region.trim() || "Unknown",
        description: description.trim(),
        attributes: {
          ...(atmosphere.trim() ? { atmosphere: atmosphere.trim() } : {}),
          notableFeatures: [],
          hazards: [],
          audioAmbienceHints: ambienceText
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        },
        status: "active",
      });
      setName("");
      setRegion("");
      setDescription("");
      setAtmosphere("");
      setAmbienceText("");
      await onLocationsChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to create location.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (locationId: string, status: LocationStatus) => {
    setError(null);
    try {
      await apiClient.updateLocation(universeId, locationId, { status });
      await onLocationsChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to update location.");
    }
  };

  return (
    <div className="space-y-8">
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-950/60 p-3.5 text-sm text-rose-200"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span>{error}</span>
        </div>
      )}

      {draftPreviewLocations && draftPreviewLocations.length > 0 && (
        <section
          aria-labelledby="draft-locations-heading"
          className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-5"
        >
          <h2
            id="draft-locations-heading"
            className="flex items-center gap-2 text-sm font-semibold text-amber-200"
          >
            <SparklesIcon className="h-4 w-4" />
            <span>AI Proposed Locations (Pending Canon Approval)</span>
          </h2>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {draftPreviewLocations.map((loc, idx) => (
              <div
                key={`${loc.id}-${idx}`}
                className="rounded-lg border border-amber-500/30 bg-surface p-4 text-sm"
              >
                <p className="font-semibold text-white">
                  {loc.name}{" "}
                  <span className="text-xs font-normal text-slate-400">({loc.region})</span>
                </p>
                <p className="mt-1.5 text-slate-300">{loc.description}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="saved-locations-heading" className="space-y-3">
        <h2 id="saved-locations-heading" className="text-base font-semibold text-white">
          Locations ({locations.length})
        </h2>
        {locations.length === 0 ? (
          <div className="rounded-xl border border-dashed border-borderSubtle bg-canvas/60 p-8 text-center">
            <MapPinIcon className="mx-auto h-6 w-6 text-slate-500" />
            <p className="mt-2.5 text-sm text-slate-400">No locations defined yet.</p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {locations.map((loc) => (
              <article
                key={loc.id}
                className="rounded-xl border border-borderSubtle bg-canvas p-4 text-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-white">{loc.name}</h3>
                    <p className="mt-0.5 text-xs text-slate-400">Region: {loc.region}</p>
                  </div>
                  <select
                    aria-label={`Status for ${loc.name}`}
                    value={loc.status}
                    onChange={(e) =>
                      void handleStatusChange(loc.id, e.target.value as LocationStatus)
                    }
                    className="rounded-lg border border-borderSubtle bg-surface px-2.5 py-1 text-xs text-slate-200"
                  >
                    <option value="active">active</option>
                    <option value="hidden">hidden</option>
                    <option value="abandoned">abandoned</option>
                    <option value="destroyed">destroyed</option>
                    <option value="archived">archived</option>
                  </select>
                </div>
                <p className="mt-2.5 text-slate-200">{loc.description}</p>
                {loc.attributes.audioAmbienceHints.length > 0 && (
                  <p className="mt-2.5 rounded-md bg-surfaceElevated/60 px-2.5 py-1.5 text-xs text-amber-200">
                    Audio hints: {loc.attributes.audioAmbienceHints.join(", ")}
                  </p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      <form
        onSubmit={(e) => void handleAdd(e)}
        className="space-y-4 rounded-xl border border-borderSubtle bg-canvas/80 p-5"
      >
        <h2 className="text-base font-semibold text-white">Add Location</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="loc-name" className="block text-sm font-medium text-slate-200">
              Location Name
            </label>
            <input
              id="loc-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="loc-region" className="block text-sm font-medium text-slate-200">
              Region
            </label>
            <input
              id="loc-region"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="loc-atmosphere" className="block text-sm font-medium text-slate-200">
              Atmosphere (optional)
            </label>
            <input
              id="loc-atmosphere"
              value={atmosphere}
              onChange={(e) => setAtmosphere(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="loc-ambience" className="block text-sm font-medium text-slate-200">
              Audio Ambience Hints (comma-separated)
            </label>
            <input
              id="loc-ambience"
              value={ambienceText}
              onChange={(e) => setAmbienceText(e.target.value)}
              placeholder="Foghorn, lapping harbor water"
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-2 text-sm text-white"
            />
          </div>
        </div>
        <div>
          <label htmlFor="loc-desc" className="block text-sm font-medium text-slate-200">
            Description
          </label>
          <textarea
            id="loc-desc"
            required
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-2 text-sm text-white"
          />
        </div>
        <button
          type="submit"
          disabled={submitting}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-accentHover disabled:opacity-60"
        >
          {submitting ? "Adding Location…" : "Add Location"}
        </button>
      </form>
    </div>
  );
}

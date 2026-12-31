"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type {
  ArcStatus,
  AutoGenerationConfig,
  EndingType,
  OutputFormat,
} from "@story-engine/contracts";
import { ApiClientError, apiClient } from "../../lib/api-client";
import type {
  CanonicalOutputFormat,
  CharacterDto,
  EpisodeDto,
  EpisodeRoadmapItemDto,
} from "../../lib/types";
import { ChooseEpisodeFormatDialog } from "../episode/ChooseEpisodeFormatDialog";
import { AlertTriangleIcon } from "../Icons";

export function ArcRoadmapTab({
  universeId,
  arcId,
  arcStatus,
  arcVersion,
  autoGenerationConfig,
  defaultFormat = null,
  items,
  episodes = [],
  characters,
  onChanged,
}: {
  universeId: string;
  arcId: string;
  arcStatus: ArcStatus;
  arcVersion?: number;
  autoGenerationConfig?: AutoGenerationConfig;
  defaultFormat?: OutputFormat | null;
  items: EpisodeRoadmapItemDto[];
  episodes?: EpisodeDto[];
  characters: CharacterDto[];
  onChanged: () => Promise<void>;
}) {
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editPremise, setEditPremise] = useState("");
  const [editObjective, setEditObjective] = useState("");
  const [editDuration, setEditDuration] = useState(7);
  const [editEnding, setEditEnding] = useState<EndingType>("reveal");
  const [editDeps, setEditDeps] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [savingFormatChoice, setSavingFormatChoice] = useState(false);
  const [pendingFormatItem, setPendingFormatItem] = useState<EpisodeRoadmapItemDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sorted = [...items].sort((a, b) => a.sequence - b.sequence);
  const charMap = new Map(characters.map((c) => [c.id, c.name]));
  const itemMap = new Map(sorted.map((item) => [item.id, item]));
  const episodeByRoadmapId = new Map(
    episodes.filter((ep) => ep.roadmapItemId).map((ep) => [ep.roadmapItemId as string, ep]),
  );
  const arcAllowsEpisodes = arcStatus === "approved" || arcStatus === "active";

  const startEdit = (item: EpisodeRoadmapItemDto) => {
    setEditingId(item.id);
    setEditTitle(item.title);
    setEditPremise(item.premise);
    setEditObjective(item.objective);
    setEditDuration(item.estimatedDurationMinutes);
    setEditEnding(item.endingType);
    setEditDeps(item.dependencies);
    setError(null);
  };

  const toggleDep = (depId: string) => {
    setEditDeps((prev) =>
      prev.includes(depId) ? prev.filter((id) => id !== depId) : [...prev, depId],
    );
  };

  const saveEdit = async (itemId: string) => {
    setBusy(true);
    setError(null);
    try {
      await apiClient.updateRoadmapItem(itemId, {
        title: editTitle.trim(),
        premise: editPremise.trim(),
        objective: editObjective.trim(),
        estimatedDurationMinutes: editDuration,
        endingType: editEnding,
        dependencies: editDeps,
      });
      setEditingId(null);
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to update roadmap item.");
    } finally {
      setBusy(false);
    }
  };

  const moveItem = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= sorted.length) return;

    const reordered = [...sorted];
    const [moved] = reordered.splice(index, 1);
    if (!moved) return;
    reordered.splice(targetIndex, 0, moved);

    setBusy(true);
    setError(null);
    try {
      await apiClient.reorderArcRoadmap(arcId, {
        items: reordered.map((item, idx) => ({
          id: item.id,
          sequence: idx + 1,
          dependencies: item.dependencies,
        })),
      });
      await onChanged();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Reorder rejected because it violates roadmap dependencies.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-borderSubtle pb-4">
        <div>
          <h2 className="text-base font-semibold text-white">Episode Roadmap ({sorted.length})</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Dependencies enforce a directed acyclic order: episodes can only depend on earlier
            episodes.
          </p>
        </div>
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

      {sorted.length === 0 ? (
        <p className="text-sm text-slate-400">
          No roadmap items generated yet. Generate or add plan details to populate episodes.
        </p>
      ) : (
        <ol className="space-y-4">
          {sorted.map((item, index) => {
            const isEditing = editingId === item.id;
            const earlierItems = sorted.filter((other) => other.sequence < item.sequence);
            return (
              <li
                key={item.id}
                data-testid={`roadmap-item-${item.sequence}`}
                className="rounded-xl border border-borderSubtle bg-canvas p-5 text-sm transition hover:border-borderStrong"
              >
                {isEditing ? (
                  <div className="space-y-3">
                    <div className="grid gap-3 md:grid-cols-3">
                      <div className="md:col-span-2">
                        <label
                          htmlFor={`rm-title-${item.id}`}
                          className="block text-xs font-medium text-slate-300"
                        >
                          Episode Title
                        </label>
                        <input
                          id={`rm-title-${item.id}`}
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`rm-duration-${item.id}`}
                          className="block text-xs font-medium text-slate-300"
                        >
                          Duration (min)
                        </label>
                        <input
                          id={`rm-duration-${item.id}`}
                          type="number"
                          min={1}
                          max={60}
                          value={editDuration}
                          onChange={(e) => setEditDuration(Number(e.target.value))}
                          className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-sm text-white"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor={`rm-premise-${item.id}`}
                        className="block text-xs font-medium text-slate-300"
                      >
                        Premise
                      </label>
                      <textarea
                        id={`rm-premise-${item.id}`}
                        rows={2}
                        value={editPremise}
                        onChange={(e) => setEditPremise(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-sm text-white"
                      />
                    </div>

                    <div className="grid gap-3 md:grid-cols-2">
                      <div>
                        <label
                          htmlFor={`rm-obj-${item.id}`}
                          className="block text-xs font-medium text-slate-300"
                        >
                          Objective
                        </label>
                        <input
                          id={`rm-obj-${item.id}`}
                          value={editObjective}
                          onChange={(e) => setEditObjective(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`rm-ending-${item.id}`}
                          className="block text-xs font-medium text-slate-300"
                        >
                          Ending Type
                        </label>
                        <select
                          id={`rm-ending-${item.id}`}
                          value={editEnding}
                          onChange={(e) => setEditEnding(e.target.value as EndingType)}
                          className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-sm text-white"
                        >
                          <option value="closure">closure</option>
                          <option value="reveal">reveal</option>
                          <option value="cliffhanger">cliffhanger</option>
                          <option value="emotional_resolution">emotional_resolution</option>
                          <option value="transition">transition</option>
                          <option value="open_question">open_question</option>
                        </select>
                      </div>
                    </div>

                    {earlierItems.length > 0 && (
                      <fieldset className="space-y-1">
                        <legend className="text-xs font-medium text-slate-300">
                          Prerequisites (earlier episodes only)
                        </legend>
                        <div className="flex flex-wrap gap-2">
                          {earlierItems.map((prev) => (
                            <label
                              key={prev.id}
                              className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-borderSubtle bg-surface px-2.5 py-1 text-xs text-slate-200"
                            >
                              <input
                                type="checkbox"
                                checked={editDeps.includes(prev.id)}
                                onChange={() => toggleDep(prev.id)}
                              />
                              <span>
                                Ep {prev.sequence}: {prev.title}
                              </span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    )}

                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void saveEdit(item.id)}
                        className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-accentHover"
                      >
                        Save Episode Slot
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg border border-borderSubtle bg-surface px-3.5 py-1.5 text-xs text-slate-200"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-accent/15 px-2 py-0.5 font-mono text-xs font-semibold text-accent">
                            EPISODE {item.sequence}
                          </span>
                          <span className="font-mono text-xs text-slate-400">
                            {item.estimatedDurationMinutes} min · {item.endingType} · {item.status}
                          </span>
                        </div>
                        <h3 className="mt-2 text-base font-semibold text-white">{item.title}</h3>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy || index === 0}
                          aria-label={`Move ${item.title} up`}
                          onClick={() => void moveItem(index, -1)}
                          className="rounded-lg border border-borderSubtle bg-surface px-2 py-1 text-xs text-slate-200 hover:border-borderStrong disabled:opacity-40"
                        >
                          ↑ Move Up
                        </button>
                        <button
                          type="button"
                          disabled={busy || index === sorted.length - 1}
                          aria-label={`Move ${item.title} down`}
                          onClick={() => void moveItem(index, 1)}
                          className="rounded-lg border border-borderSubtle bg-surface px-2 py-1 text-xs text-slate-200 hover:border-borderStrong disabled:opacity-40"
                        >
                          ↓ Move Down
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(item)}
                          className="rounded-lg border border-borderSubtle bg-surfaceElevated px-2.5 py-1 text-xs font-medium text-accent hover:border-accent"
                        >
                          Edit
                        </button>
                      </div>
                    </div>

                    <p className="mt-2 text-slate-200">{item.premise}</p>
                    <p className="mt-1.5 text-xs text-slate-400">
                      Objective: {item.objective} · Payoff: {item.expectedPayoff}
                    </p>

                    {item.focusCharacterIds.length > 0 && (
                      <p className="mt-1.5 text-xs text-amber-200">
                        Focus:{" "}
                        {item.focusCharacterIds
                          .map((cid) => charMap.get(cid) ?? cid.slice(0, 8))
                          .join(", ")}
                      </p>
                    )}

                    {item.dependencies.length > 0 && (
                      <p className="mt-1 text-xs text-sky-300">
                        Depends on:{" "}
                        {item.dependencies
                          .map((depId) => {
                            const dep = itemMap.get(depId);
                            return dep ? `Ep ${dep.sequence} (${dep.title})` : depId.slice(0, 8);
                          })
                          .join(", ")}
                      </p>
                    )}

                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-borderSubtle/70 pt-3">
                      {(() => {
                        const existingEp = episodeByRoadmapId.get(item.id);
                        const depsSatisfied = item.dependencies.every((depId) => {
                          const dep = itemMap.get(depId);
                          return (
                            dep?.status === "approved" ||
                            dep?.status === "published" ||
                            dep?.status === "skipped"
                          );
                        });
                        if (existingEp) {
                          return (
                            <>
                              <Link
                                href={`/episodes/${existingEp.id}/review`}
                                className="rounded-lg bg-surfaceElevated px-3 py-1.5 text-xs font-semibold text-accent hover:underline"
                              >
                                Review Episode ({existingEp.status}) →
                              </Link>
                              {existingEp.publishedVersionId && (
                                <Link
                                  href={`/episodes/${existingEp.id}`}
                                  className="rounded-lg bg-emerald-950/60 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:underline"
                                >
                                  Read &amp; Listen →
                                </Link>
                              )}
                            </>
                          );
                        }
                        if (!arcAllowsEpisodes) {
                          return (
                            <span className="text-xs text-slate-400">
                              Approve this arc before generating episodes.
                            </span>
                          );
                        }
                        if (!depsSatisfied) {
                          return (
                            <span className="rounded-md border border-amber-500/40 bg-amber-950/40 px-2.5 py-1 text-xs text-amber-200">
                              Blocked until prerequisite episodes are approved or published
                            </span>
                          );
                        }
                        if (defaultFormat) {
                          return (
                            <Link
                              href={`/universes/${universeId}/episodes/new?arcId=${arcId}&roadmapItemId=${item.id}&format=${defaultFormat}`}
                              className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-accentHover"
                            >
                              Draft Episode →
                            </Link>
                          );
                        }
                        return (
                          <button
                            type="button"
                            onClick={() => setPendingFormatItem(item)}
                            className="rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-accentHover"
                          >
                            Draft Episode →
                          </button>
                        );
                      })()}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      <ChooseEpisodeFormatDialog
        open={pendingFormatItem !== null}
        title="Choose Episode Format for This Arc"
        subtitle={
          pendingFormatItem
            ? `Episode ${pendingFormatItem.sequence}: ${pendingFormatItem.title}`
            : undefined
        }
        description="No output format has been chosen for this arc yet. Select a format below (default: Novel-style prose) — subsequent episodes in this arc will automatically remember your selection."
        confirmLabel="Continue to Episode Studio"
        defaultFormat="novel_prose"
        submitting={savingFormatChoice}
        onClose={() => setPendingFormatItem(null)}
        onConfirm={async (chosenFormat: CanonicalOutputFormat) => {
          const item = pendingFormatItem;
          if (!item) return;
          setSavingFormatChoice(true);
          try {
            if (arcVersion !== undefined && autoGenerationConfig) {
              await apiClient.updateStoryArc(arcId, {
                expectedVersion: arcVersion,
                autoGenerationConfig: {
                  ...autoGenerationConfig,
                  defaultFormat: chosenFormat,
                },
              });
              await onChanged();
            }
          } catch (err) {
            setError(err instanceof ApiClientError ? err.message : "Failed to save arc default format.");
          } finally {
            setSavingFormatChoice(false);
            setPendingFormatItem(null);
            router.push(
              `/universes/${universeId}/episodes/new?arcId=${arcId}&roadmapItemId=${item.id}&format=${chosenFormat}`,
            );
          }
        }}
      />
    </div>
  );
}

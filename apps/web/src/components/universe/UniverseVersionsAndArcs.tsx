"use client";

import Link from "next/link";
import { useState } from "react";
import type { UniverseStatus } from "@story-engine/contracts";
import type { EpisodeDto, StoryArcDto, UniverseVersionDto } from "../../lib/types";
import { ChevronRightIcon, GitBranchIcon, HeadphonesIcon, HistoryIcon } from "../Icons";
import { ArcStatusBadge, EpisodeStatusBadge } from "../StatusBadge";

export function UniverseArcsTab({
  universeId,
  universeStatus,
  arcs,
}: {
  universeId: string;
  universeStatus: UniverseStatus;
  arcs: StoryArcDto[];
}) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-borderSubtle pb-4">
        <div>
          <h2 className="text-base font-semibold text-white">Story Arcs ({arcs.length})</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Plan multi-episode arcs, character journeys, and dependency-aware episode roadmaps.
          </p>
        </div>

        {universeStatus === "approved" ? (
          <Link
            href={`/universes/${universeId}/arcs/new`}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-accentHover"
          >
            + Create Story Arc
          </Link>
        ) : (
          <span className="rounded-lg border border-amber-500/40 bg-amber-950/40 px-3 py-1.5 text-xs text-amber-200">
            Approve this universe first to create story arcs.
          </span>
        )}
      </div>

      {arcs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-borderSubtle bg-canvas/60 p-8 text-center">
          <GitBranchIcon className="mx-auto h-6 w-6 text-slate-500" />
          <p className="mt-3 text-sm text-slate-300">
            {universeStatus === "approved"
              ? "No story arcs created yet. Create a story arc to plan episodes and character journeys."
              : "Approve your universe canon first before planning story arcs."}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {arcs.map((arc) => (
            <article
              key={arc.id}
              className="flex flex-col justify-between rounded-xl border border-borderSubtle bg-canvas p-5 text-sm transition hover:border-borderStrong"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <ArcStatusBadge status={arc.status} />
                  <span className="rounded bg-surfaceElevated px-2 py-0.5 font-mono text-xs text-slate-300">
                    v{arc.currentVersion}
                  </span>
                </div>
                <h3 className="mt-3 text-base font-semibold text-white">{arc.name}</h3>
                <p className="mt-1.5 line-clamp-3 text-slate-300">{arc.synopsis}</p>
              </div>
              <div className="mt-4 border-t border-borderSubtle pt-3">
                <Link
                  href={`/universes/${universeId}/arcs/${arc.id}`}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline"
                >
                  <span>Open Story Arc Workspace</span>
                  <ChevronRightIcon className="h-3.5 w-3.5" />
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export function UniverseVersionsTab({ versions }: { versions: UniverseVersionDto[] }) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-white">
          Immutable Version History ({versions.length})
        </h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Every edit and canon promotion records an immutable snapshot.
        </p>
      </div>

      {versions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-borderSubtle bg-canvas/60 p-8 text-center">
          <HistoryIcon className="mx-auto h-6 w-6 text-slate-500" />
          <p className="mt-3 text-sm text-slate-400">No snapshots recorded yet.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {versions.map((ver) => {
            const isOpen = expandedId === ver.id;
            return (
              <div
                key={ver.id}
                className="rounded-xl border border-borderSubtle bg-canvas p-4 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-surfaceElevated px-2 py-0.5 font-mono text-xs font-semibold text-accent">
                        v{ver.version}
                      </span>
                      <span className="font-medium text-white">
                        {ver.changeSummary ? ver.changeSummary : `Version v${ver.version}`}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-400">
                      {new Date(ver.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setExpandedId(isOpen ? null : ver.id)}
                    className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-borderStrong hover:text-white"
                  >
                    {isOpen ? "Hide Snapshot JSON" : "Inspect Snapshot"}
                  </button>
                </div>
                {isOpen && (
                  <pre className="mt-3 max-h-80 overflow-auto rounded-lg border border-borderSubtle bg-surface p-3 font-mono text-xs text-slate-300">
                    {JSON.stringify(ver.snapshot, null, 2)}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function UniverseEpisodesTab({
  universeId,
  universeStatus,
  episodes,
}: {
  universeId: string;
  universeStatus: UniverseStatus;
  episodes: EpisodeDto[];
}) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-borderSubtle pb-4">
        <div>
          <h2 className="text-base font-semibold text-white">Episodes ({episodes.length})</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Create standalone or arc-linked episodes, review quality/memory proposals, and play back
            published scripts.
          </p>
        </div>

        {universeStatus === "approved" ? (
          <Link
            href={`/universes/${universeId}/episodes/new`}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-accentHover"
          >
            + Create Episode
          </Link>
        ) : (
          <span className="rounded-lg border border-amber-500/40 bg-amber-950/40 px-3 py-1.5 text-xs text-amber-200">
            Approve this universe first to create episodes.
          </span>
        )}
      </div>

      {episodes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-borderSubtle bg-canvas/60 p-8 text-center">
          <HeadphonesIcon className="mx-auto h-6 w-6 text-slate-500" />
          <p className="mt-3 text-sm text-slate-300">
            {universeStatus === "approved"
              ? "No episodes created yet. Draft a standalone episode or choose an episode from a story arc roadmap."
              : "Approve your universe canon first before drafting episodes."}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {episodes.map((ep) => (
            <article
              key={ep.id}
              className="flex flex-col justify-between rounded-xl border border-borderSubtle bg-canvas p-5 text-sm transition hover:border-borderStrong"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <EpisodeStatusBadge status={ep.status} />
                  <span className="font-mono text-xs text-slate-400">
                    v{ep.currentDraftVersion} · {ep.format} · {ep.durationMinutes}m
                  </span>
                </div>
                <h3 className="mt-3 text-base font-semibold text-white">{ep.title}</h3>
                <p className="mt-1.5 line-clamp-2 text-slate-300">
                  {ep.synopsis || "No synopsis yet."}
                </p>
              </div>
              <div className="mt-4 flex flex-wrap gap-3 border-t border-borderSubtle pt-3">
                <Link
                  href={`/episodes/${ep.id}/review`}
                  className="text-xs font-semibold text-accent hover:underline"
                >
                  Open Review Studio →
                </Link>
                {ep.publishedVersionId && (
                  <Link
                    href={`/episodes/${ep.id}`}
                    className="text-xs font-semibold text-emerald-300 hover:underline"
                  >
                    Read &amp; Listen →
                  </Link>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

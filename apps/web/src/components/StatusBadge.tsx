import type {
  ArcStatus,
  EpisodeStatus,
  GenerationRunStatus,
  UniverseStatus,
  VersionGenerationStatus,
  VersionReviewStatus,
} from "@story-engine/contracts";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  LoaderIcon,
  PauseCircleIcon,
  SparklesIcon,
  XCircleIcon,
} from "./Icons";

export function UniverseStatusBadge({ status }: { status: UniverseStatus | (string & {}) }) {
  if (status === "approved") {
    return (
      <span
        data-testid="universe-status-badge"
        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-950/60 px-2.5 py-0.5 text-xs font-semibold text-emerald-300"
      >
        <CheckCircleIcon className="h-3.5 w-3.5" />
        Canonical Approved
      </span>
    );
  }
  if (status === "archived") {
    return (
      <span
        data-testid="universe-status-badge"
        className="inline-flex items-center gap-1.5 rounded-full border border-slate-600 bg-slate-800/80 px-2.5 py-0.5 text-xs font-semibold text-slate-300"
      >
        <XCircleIcon className="h-3.5 w-3.5" />
        Archived
      </span>
    );
  }
  return (
    <span
      data-testid="universe-status-badge"
      className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-950/60 px-2.5 py-0.5 text-xs font-semibold text-amber-200"
    >
      <SparklesIcon className="h-3.5 w-3.5" />
      Draft
    </span>
  );
}

export function ArcStatusBadge({ status }: { status: ArcStatus | (string & {}) }) {
  switch (status) {
    case "approved":
      return (
        <span
          data-testid="arc-status-badge"
          className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-950/60 px-2.5 py-0.5 text-xs font-semibold text-emerald-300"
        >
          <CheckCircleIcon className="h-3.5 w-3.5" />
          Approved Canon
        </span>
      );
    case "active":
      return (
        <span
          data-testid="arc-status-badge"
          className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/50 bg-sky-950/60 px-2.5 py-0.5 text-xs font-semibold text-sky-200"
        >
          <LoaderIcon className="h-3.5 w-3.5" />
          Active Arc
        </span>
      );
    case "completed":
      return (
        <span
          data-testid="arc-status-badge"
          className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-950/40 px-2.5 py-0.5 text-xs font-semibold text-emerald-200"
        >
          <CheckCircleIcon className="h-3.5 w-3.5" />
          Completed
        </span>
      );
    case "paused":
    case "archived":
      return (
        <span
          data-testid="arc-status-badge"
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-500/50 bg-slate-800 px-2.5 py-0.5 text-xs font-semibold text-slate-300"
        >
          <PauseCircleIcon className="h-3.5 w-3.5" />
          {status === "paused" ? "Paused" : "Archived"}
        </span>
      );
    default:
      return (
        <span
          data-testid="arc-status-badge"
          className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-950/60 px-2.5 py-0.5 text-xs font-semibold text-amber-200"
        >
          <SparklesIcon className="h-3.5 w-3.5" />
          Draft
        </span>
      );
  }
}

export function RunStatusBadge({ status }: { status: GenerationRunStatus | (string & {}) }) {
  switch (status) {
    case "awaiting_review":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-amber-950/70 px-2.5 py-0.5 text-xs font-semibold text-amber-200">
          <PauseCircleIcon className="h-3.5 w-3.5" />
          Awaiting Review
        </span>
      );
    case "approved":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-950/60 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
          <CheckCircleIcon className="h-3.5 w-3.5" />
          Approved
        </span>
      );
    case "rejected":
    case "cancelled":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-500/50 bg-slate-800 px-2.5 py-0.5 text-xs font-semibold text-slate-300">
          <XCircleIcon className="h-3.5 w-3.5" />
          {status === "rejected" ? "Rejected" : "Cancelled"}
        </span>
      );
    case "failed":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/50 bg-rose-950/70 px-2.5 py-0.5 text-xs font-semibold text-rose-200">
          <AlertTriangleIcon className="h-3.5 w-3.5" />
          Failed
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-950/60 px-2.5 py-0.5 text-xs font-semibold text-sky-200">
          <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
          {status === "queued" ? "Queued" : status === "revising" ? "Revising" : "Running"}
        </span>
      );
  }
}

export function EpisodeStatusBadge({ status }: { status: EpisodeStatus | (string & {}) }) {
  switch (status) {
    case "published":
      return (
        <span
          data-testid="episode-status-badge"
          className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-950/60 px-2.5 py-0.5 text-xs font-semibold text-emerald-300"
        >
          <CheckCircleIcon className="h-3.5 w-3.5" />
          Published
        </span>
      );
    case "approved":
      return (
        <span
          data-testid="episode-status-badge"
          className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-950/40 px-2.5 py-0.5 text-xs font-semibold text-emerald-200"
        >
          <CheckCircleIcon className="h-3.5 w-3.5" />
          Approved
        </span>
      );
    case "review":
      return (
        <span
          data-testid="episode-status-badge"
          className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/50 bg-amber-950/70 px-2.5 py-0.5 text-xs font-semibold text-amber-200"
        >
          <PauseCircleIcon className="h-3.5 w-3.5" />
          In Review
        </span>
      );
    case "generating":
      return (
        <span
          data-testid="episode-status-badge"
          className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-950/60 px-2.5 py-0.5 text-xs font-semibold text-sky-200"
        >
          <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
          Generating
        </span>
      );
    case "rejected":
    case "archived":
      return (
        <span
          data-testid="episode-status-badge"
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-500/50 bg-slate-800 px-2.5 py-0.5 text-xs font-semibold text-slate-300"
        >
          <XCircleIcon className="h-3.5 w-3.5" />
          {status === "rejected" ? "Rejected" : "Archived"}
        </span>
      );
    default:
      return (
        <span
          data-testid="episode-status-badge"
          className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-950/60 px-2.5 py-0.5 text-xs font-semibold text-amber-200"
        >
          <SparklesIcon className="h-3.5 w-3.5" />
          Draft
        </span>
      );
  }
}

export function VersionGenerationStatusBadge({
  status,
}: {
  status: VersionGenerationStatus | (string & {});
}) {
  switch (status) {
    case "completed":
      return (
        <span
          data-testid="version-generation-status-badge"
          className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-950/60 px-2 py-0.5 text-xs font-semibold text-emerald-300"
        >
          <CheckCircleIcon className="h-3 w-3" />
          Completed
        </span>
      );
    case "failed":
      return (
        <span
          data-testid="version-generation-status-badge"
          className="inline-flex items-center gap-1 rounded-full border border-rose-500/50 bg-rose-950/70 px-2 py-0.5 text-xs font-semibold text-rose-200"
        >
          <AlertTriangleIcon className="h-3 w-3" />
          Failed
        </span>
      );
    case "validating":
      return (
        <span
          data-testid="version-generation-status-badge"
          className="inline-flex items-center gap-1 rounded-full border border-indigo-400/40 bg-indigo-950/60 px-2 py-0.5 text-xs font-semibold text-indigo-200"
        >
          <LoaderIcon className="h-3 w-3 animate-spin" />
          Validating
        </span>
      );
    case "evaluating":
      return (
        <span
          data-testid="version-generation-status-badge"
          className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-950/60 px-2 py-0.5 text-xs font-semibold text-amber-200"
        >
          <LoaderIcon className="h-3 w-3 animate-spin" />
          Evaluating
        </span>
      );
    case "generating":
      return (
        <span
          data-testid="version-generation-status-badge"
          className="inline-flex items-center gap-1 rounded-full border border-sky-400/40 bg-sky-950/60 px-2 py-0.5 text-xs font-semibold text-sky-200"
        >
          <LoaderIcon className="h-3 w-3 animate-spin" />
          Generating
        </span>
      );
    default:
      return (
        <span
          data-testid="version-generation-status-badge"
          className="inline-flex items-center gap-1 rounded-full border border-slate-500/40 bg-slate-800/80 px-2 py-0.5 text-xs font-semibold text-slate-200"
        >
          <LoaderIcon className="h-3 w-3 animate-spin" />
          Queued
        </span>
      );
  }
}

export function VersionReviewStatusBadge({
  status,
  isPublished,
}: {
  status?: VersionReviewStatus | (string & {});
  isPublished?: boolean;
}) {
  if (isPublished) {
    return (
      <span
        data-testid="version-review-status-badge"
        className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-950/60 px-2 py-0.5 text-xs font-semibold text-emerald-300"
      >
        <CheckCircleIcon className="h-3 w-3" />
        Published Canon
      </span>
    );
  }
  switch (status) {
    case "approved":
      return (
        <span
          data-testid="version-review-status-badge"
          className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-950/40 px-2 py-0.5 text-xs font-semibold text-emerald-200"
        >
          <CheckCircleIcon className="h-3 w-3" />
          Approved
        </span>
      );
    case "rejected":
      return (
        <span
          data-testid="version-review-status-badge"
          className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-950/50 px-2 py-0.5 text-xs font-semibold text-rose-200"
        >
          <XCircleIcon className="h-3 w-3" />
          Rejected
        </span>
      );
    case "superseded":
      return (
        <span
          data-testid="version-review-status-badge"
          className="inline-flex items-center gap-1 rounded-full border border-slate-600 bg-slate-800/80 px-2 py-0.5 text-xs font-semibold text-slate-400"
        >
          Superseded
        </span>
      );
    default:
      return (
        <span
          data-testid="version-review-status-badge"
          className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-950/60 px-2 py-0.5 text-xs font-semibold text-amber-200"
        >
          <PauseCircleIcon className="h-3 w-3" />
          Pending Review
        </span>
      );
  }
}

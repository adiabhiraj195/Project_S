"use client";

import { EPISODE_FORMAT_CATALOG, type OutputFormat } from "@story-engine/contracts";
import { useEffect, useId, useRef, useState, type MouseEvent, type SyntheticEvent } from "react";
import { getEpisodeFormatLabel } from "../../lib/episode-formats";
import type { CanonicalOutputFormat } from "../../lib/types";
import { ShieldCheckIcon, SparklesIcon, XIcon } from "../Icons";

export function GenerateAnotherFormatDialog({
  open,
  episodeTitle,
  sourceVersionNumber,
  sourceFormat,
  activeTargetFormats,
  approvedTargetFormats,
  submitting,
  onClose,
  onConfirm,
}: {
  open: boolean;
  episodeTitle: string;
  sourceVersionNumber: number;
  sourceFormat: OutputFormat;
  activeTargetFormats: ReadonlySet<string>;
  approvedTargetFormats?: ReadonlySet<string>;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (params: { targetFormat: CanonicalOutputFormat; instructions?: string }) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  const firstEligible =
    EPISODE_FORMAT_CATALOG.find(
      (opt) => opt.id !== sourceFormat && !activeTargetFormats.has(opt.id),
    )?.id ?? null;

  const [selectedFormat, setSelectedFormat] = useState<CanonicalOutputFormat | null>(firstEligible);
  const [instructions, setInstructions] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      const nextDefault =
        EPISODE_FORMAT_CATALOG.find(
          (opt) => opt.id !== sourceFormat && !activeTargetFormats.has(opt.id),
        )?.id ?? null;
      setSelectedFormat(nextDefault);
      setValidationError(null);
      if (!dialog.open) {
        dialog.returnValue = "";
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.returnValue = "";
      dialog.close();
    }
  }, [open, sourceFormat, activeTargetFormats]);

  const handleClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = "";
    }
    setValidationError(null);
    onClose();
  };

  const handleDialogClick = (event: MouseEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog || event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const clickedOutside =
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom;
    if (clickedOutside) {
      handleClose();
    }
  };

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedFormat) {
      setValidationError("Select an eligible alternate format to generate.");
      return;
    }
    if (selectedFormat === sourceFormat) {
      setValidationError("Target format cannot be the same as the source approved format.");
      return;
    }
    if (activeTargetFormats.has(selectedFormat)) {
      setValidationError("A conversion to that format is already in progress.");
      return;
    }
    setValidationError(null);
    const trimmed = instructions.trim();
    await onConfirm({
      targetFormat: selectedFormat,
      ...(trimmed ? { instructions: trimmed } : {}),
    });
    setInstructions("");
  };

  const currentFormatLabel = getEpisodeFormatLabel(sourceFormat);
  const selectedFormatLabel = selectedFormat ? getEpisodeFormatLabel(selectedFormat) : "None selected";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      onCancel={(event) => {
        event.preventDefault();
        handleClose();
      }}
      onClick={handleDialogClick}
      className="m-auto w-[min(42rem,calc(100vw-2rem))] max-h-[90dvh] overflow-y-auto rounded-2xl border border-borderStrong bg-surface p-6 text-slate-100 shadow-elevated backdrop:bg-black/75 backdrop:backdrop-blur-sm"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-accent">
            Alternate Format Conversion
          </p>
          <h1 id={titleId} className="mt-1 font-display text-2xl text-white">
            Generate Another Format
          </h1>
          <p className="mt-1 text-sm text-slate-300">{episodeTitle}</p>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close format selection dialog"
          className="rounded-lg border border-borderSubtle bg-surfaceElevated p-1.5 text-slate-300 hover:border-borderStrong hover:text-white"
        >
          <XIcon className="h-4 w-4" />
        </button>
      </div>

      {/* Clear summary of source -> target & canon preservation guarantee */}
      <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-950/25 p-3.5 text-sm">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-200">
          <span className="rounded-md border border-borderSubtle bg-surfaceElevated px-2 py-0.5 font-semibold text-white">
            Source (v{sourceVersionNumber}): {currentFormatLabel}
          </span>
          <span aria-hidden="true" className="text-slate-400">
            →
          </span>
          <span className="rounded-md border border-amber-400/40 bg-amber-950/50 px-2 py-0.5 font-semibold text-amber-200">
            Target: {selectedFormatLabel}
          </span>
        </div>
        <p className="mt-2 flex items-start gap-2 text-xs leading-relaxed text-emerald-100/90">
          <ShieldCheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
          <span>
            This converts presentation only. The original approved{" "}
            <strong className="font-semibold text-white">{currentFormatLabel}</strong> version (v
            {sourceVersionNumber}) and established universe canon remain unchanged, and story
            events, character motivations, revelations, and endings are validated for preservation.
          </span>
        </p>
      </div>

      {validationError && (
        <p
          role="alert"
          className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
        >
          {validationError}
        </p>
      )}

      <form onSubmit={(event) => void handleSubmit(event)} className="mt-4 space-y-4">
        <fieldset className="space-y-2.5">
          <legend className="text-sm font-semibold text-white">Select Target Format</legend>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {EPISODE_FORMAT_CATALOG.map((formatOption) => {
              const isCurrentSource = formatOption.id === sourceFormat;
              const isInProgress = activeTargetFormats.has(formatOption.id);
              const isAlreadyApproved = approvedTargetFormats?.has(formatOption.id) ?? false;
              const disabled = isCurrentSource || isInProgress || submitting;
              const checked = selectedFormat === formatOption.id;
              const inputId = `${titleId}-format-${formatOption.id}`;
              const descId = `${titleId}-format-desc-${formatOption.id}`;

              return (
                <div
                  key={formatOption.id}
                  className={`rounded-xl border p-3 transition ${
                    isCurrentSource || isInProgress
                      ? "border-borderSubtle/60 bg-canvas/50 opacity-65"
                      : checked
                        ? "border-accent bg-amber-950/20"
                        : "border-borderSubtle bg-surfaceElevated/60 hover:border-borderStrong"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      id={inputId}
                      type="radio"
                      name="targetFormat"
                      value={formatOption.id}
                      checked={checked}
                      disabled={disabled}
                      aria-describedby={descId}
                      onChange={() =>
                        setSelectedFormat(formatOption.id)
                      }
                      className="mt-1 h-4 w-4 accent-amber-400"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <label
                          htmlFor={inputId}
                          className={`text-sm font-semibold ${
                            disabled ? "cursor-not-allowed text-slate-400" : "cursor-pointer text-white"
                          }`}
                        >
                          {formatOption.displayName}
                        </label>
                        {isCurrentSource && (
                          <span className="rounded-full border border-emerald-500/40 bg-emerald-950/60 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-200">
                            Current Format
                          </span>
                        )}
                        {!isCurrentSource && isInProgress && (
                          <span className="rounded-full border border-sky-400/40 bg-sky-950/60 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-200">
                            In Progress
                          </span>
                        )}
                        {!isCurrentSource && !isInProgress && isAlreadyApproved && (
                          <span className="rounded-full border border-slate-500/40 bg-slate-800 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-300">
                            Version Exists
                          </span>
                        )}
                      </div>
                      <p id={descId} className="mt-1 text-xs leading-relaxed text-slate-400">
                        {formatOption.description}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </fieldset>

        <div>
          <label
            htmlFor={`${titleId}-instructions`}
            className="block text-sm font-medium text-slate-200"
          >
            Adaptation Notes (optional)
          </label>
          <p id={`${titleId}-instructions-hint`} className="mt-0.5 text-xs text-slate-400">
            Formatting or pacing preferences (story events and canon will still be preserved).
          </p>
          <textarea
            id={`${titleId}-instructions`}
            aria-describedby={`${titleId}-instructions-hint`}
            rows={2}
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder="e.g., Favor brisk visual sluglines and crisp parentheticals while keeping every beat intact."
            className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white"
          />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-borderSubtle pt-4">
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg border border-borderSubtle bg-surfaceElevated px-4 py-2 text-sm text-slate-200 hover:border-borderStrong"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !selectedFormat}
            data-testid="confirm-generate-format-btn"
            className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-canvas hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <SparklesIcon className="h-4 w-4" />
            {submitting
              ? "Queuing Conversion…"
              : selectedFormat
                ? `Generate ${selectedFormatLabel}`
                : "No Eligible Format Available"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

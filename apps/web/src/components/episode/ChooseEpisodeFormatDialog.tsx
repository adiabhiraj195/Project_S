"use client";

import { EPISODE_FORMAT_CATALOG, type OutputFormat } from "@story-engine/contracts";
import { useEffect, useId, useRef, useState, type MouseEvent, type SyntheticEvent } from "react";
import { getEpisodeFormatLabel } from "../../lib/episode-formats";
import type { CanonicalOutputFormat } from "../../lib/types";
import { SparklesIcon, XIcon } from "../Icons";

function resolveInitialCanonicalFormat(defaultFormat?: OutputFormat | null): CanonicalOutputFormat {
  if (defaultFormat) {
    const match = EPISODE_FORMAT_CATALOG.find((item) => item.id === defaultFormat);
    if (match) return match.id;
  }
  return "novel_prose";
}

export function ChooseEpisodeFormatDialog({
  open,
  title = "Choose Episode Format",
  subtitle,
  description = "Select which output format to generate this episode in. Novel-style prose is selected by default.",
  confirmLabel = "Generate Episode",
  defaultFormat,
  submitting = false,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title?: string;
  subtitle?: string;
  description?: string;
  confirmLabel?: string;
  defaultFormat?: OutputFormat | null;
  submitting?: boolean;
  onClose: () => void;
  onConfirm: (format: CanonicalOutputFormat) => Promise<void> | void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const [selectedFormat, setSelectedFormat] = useState<CanonicalOutputFormat>(() =>
    resolveInitialCanonicalFormat(defaultFormat),
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      setSelectedFormat(resolveInitialCanonicalFormat(defaultFormat));
      if (!dialog.open) {
        dialog.returnValue = "";
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.returnValue = "";
      dialog.close();
    }
  }, [open, defaultFormat]);

  const handleClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = "";
    }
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
    await onConfirm(selectedFormat);
  };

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
            Episode Output Format
          </p>
          <h1 id={titleId} className="mt-1 font-display text-2xl text-white">
            {title}
          </h1>
          {subtitle && <p className="mt-1 text-sm text-slate-300">{subtitle}</p>}
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close episode format dialog"
          className="rounded-lg border border-borderSubtle bg-surfaceElevated p-1.5 text-slate-300 hover:border-borderStrong hover:text-white"
        >
          <XIcon className="h-4 w-4" />
        </button>
      </div>

      <p className="mt-3 text-sm leading-relaxed text-slate-300">{description}</p>

      <form onSubmit={(event) => void handleSubmit(event)} className="mt-4 space-y-4">
        <fieldset className="space-y-2.5">
          <legend className="text-sm font-semibold text-white">Select Output Format</legend>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {EPISODE_FORMAT_CATALOG.map((formatOption) => {
              const checked = selectedFormat === formatOption.id;
              const isSystemDefault = formatOption.id === "novel_prose";
              const inputId = `${titleId}-fmt-${formatOption.id}`;
              const descId = `${titleId}-fmt-desc-${formatOption.id}`;

              return (
                <div
                  key={formatOption.id}
                  className={`rounded-xl border p-3 transition ${
                    checked
                      ? "border-accent bg-amber-950/20"
                      : "border-borderSubtle bg-surfaceElevated/60 hover:border-borderStrong"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      id={inputId}
                      type="radio"
                      name="episodeFormat"
                      value={formatOption.id}
                      checked={checked}
                      disabled={submitting}
                      aria-describedby={descId}
                      onChange={() => setSelectedFormat(formatOption.id)}
                      className="mt-1 h-4 w-4 accent-amber-400"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <label
                          htmlFor={inputId}
                          className="cursor-pointer text-sm font-semibold text-white"
                        >
                          {formatOption.displayName}
                        </label>
                        {isSystemDefault && (
                          <span className="rounded-full border border-amber-400/40 bg-amber-950/50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-200">
                            Default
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

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-borderSubtle pt-4">
          <p className="text-xs text-slate-400">
            Selected:{" "}
            <span className="font-semibold text-slate-200">
              {getEpisodeFormatLabel(selectedFormat)}
            </span>
          </p>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleClose}
              disabled={submitting}
              className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-borderStrong hover:text-white disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-accentHover disabled:cursor-not-allowed disabled:opacity-50"
            >
              <SparklesIcon className="h-3.5 w-3.5" />
              <span>{submitting ? "Saving..." : confirmLabel}</span>
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
}

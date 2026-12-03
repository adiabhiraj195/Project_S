"use client";

import { useEffect, useRef, useState, type SyntheticEvent } from "react";

export function RejectDraftDialog({
  open,
  title,
  submitting,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [reason, setReason] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleSubmit = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    await onConfirm(reason.trim());
    setReason("");
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="reject-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          onClose();
        }
      }}
      className="w-full max-w-md rounded-2xl border border-borderStrong bg-surface p-6 text-slate-100 shadow-elevated backdrop:bg-black/75 backdrop:backdrop-blur-sm"
    >
      <h2 id="reject-dialog-title" className="text-lg font-semibold text-white">
        {title}
      </h2>
      <p className="mt-1.5 text-sm text-slate-300">
        Canonical universe entities will remain untouched until explicitly approved.
      </p>

      <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
        <div>
          <label htmlFor="reject-reason" className="block text-sm font-medium text-slate-200">
            Rejection Note (optional)
          </label>
          <textarea
            id="reject-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Describe what needs revision before canon approval..."
            className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3 py-2 text-sm text-white"
          />
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3.5 py-1.5 text-sm text-slate-200 hover:border-borderStrong"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-lg bg-rose-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-60"
          >
            {submitting ? "Rejecting…" : "Confirm Reject"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

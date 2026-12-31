"use client";

import { useState, type KeyboardEvent, type SyntheticEvent } from "react";
import { LoaderIcon, SparklesIcon } from "../Icons";

export function ComposerBar({
  disabled,
  sending,
  placeholder,
  onSend,
}: {
  disabled: boolean;
  sending: boolean;
  placeholder: string;
  onSend: (text: string) => Promise<void>;
}) {
  const [value, setValue] = useState("");

  const submitCurrent = async () => {
    const trimmed = value.trim();
    if (!trimmed || disabled || sending) return;
    setValue("");
    await onSend(trimmed);
  };

  const handleSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    void submitCurrent();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Respect IME composition state before treating Enter as submit.
    if (event.nativeEvent.isComposing || event.key === "Process") {
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submitCurrent();
    }
  };

  return (
    <form onSubmit={handleSubmit} className="border-t border-borderSubtle bg-surface/95 p-3">
      <label htmlFor="studio-composer-input" className="sr-only">
        Message the Creative Director
      </label>
      <div className="flex items-end gap-2">
        <textarea
          id="studio-composer-input"
          rows={2}
          disabled={disabled}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="min-w-0 flex-1 resize-none rounded-xl border border-borderSubtle bg-canvas px-3.5 py-2.5 text-sm text-white placeholder-slate-500 transition focus:border-accent focus:outline-none disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={disabled || sending || value.trim().length === 0}
          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-accent px-4 text-sm font-semibold text-slate-950 transition hover:bg-accentHover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {sending ? (
            <LoaderIcon className="h-4 w-4 animate-spin" />
          ) : (
            <SparklesIcon className="h-4 w-4" />
          )}
          <span>{sending ? "Sending" : "Send"}</span>
        </button>
      </div>
      <p className="mt-1.5 text-[11px] text-slate-400">Enter to send · Shift+Enter for new line</p>
    </form>
  );
}

"use client";

import { useEffect, useRef } from "react";
import type { CreationMessageDto, CreationProgressEvent, CreationStage } from "../../lib/types";
import { AlertTriangleIcon, LoaderIcon, SparklesIcon } from "../Icons";

const STARTER_CHIPS = [
  "A mystery series about lighthouse keepers navigating resonant storm anomalies",
  "A reluctant forensic archivist uncovers forged orbital telemetry in deep space",
  "Cozy supernatural fantasy bakery investigating midnight hauntings",
  "Surprise me with an atmospheric audio-first thriller",
];

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export function ChatTimeline({
  messages,
  stage,
  progress,
  awaitingAssistant,
  onSelectStarter,
  onRetry,
}: {
  messages: CreationMessageDto[];
  stage: CreationStage;
  progress: CreationProgressEvent | null;
  awaitingAssistant: boolean;
  onSelectStarter: (prompt: string) => Promise<void>;
  onRetry: () => Promise<void>;
}) {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, awaitingAssistant]);

  const showStarterChips = stage === "idea_capture" && messages.length <= 2;

  return (
    <div
      className="flex-1 space-y-3 overflow-y-auto overscroll-contain p-4"
      aria-label="Conversation history"
    >
      {messages.map((msg) => {
        const isUser = msg.role === "user";
        const isError = msg.messageType === "error";
        const isStatus = msg.messageType === "status";

        return (
          <div key={msg.id} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
            <article
              className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                isUser
                  ? "bg-accent text-slate-950 font-medium shadow-sm"
                  : isError
                    ? "border border-rose-500/40 bg-rose-950/60 text-rose-100"
                    : isStatus
                      ? "border border-sky-500/30 bg-sky-950/35 text-sky-100"
                      : "border border-borderSubtle bg-surfaceElevated text-slate-100"
              }`}
            >
              <div className="mb-1 flex items-center justify-between gap-3 text-[11px] opacity-75">
                <span className="font-semibold uppercase tracking-wide">
                  {isUser ? "You" : msg.role === "system" ? "Studio" : "Creative Director"}
                </span>
                <span>{formatTime(msg.createdAt)}</span>
              </div>

              <div className="whitespace-pre-wrap break-words">{msg.content}</div>

              {isError && (
                <button
                  type="button"
                  onClick={() => void onRetry()}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-rose-400/50 bg-rose-900/50 px-3 py-1 text-xs font-semibold text-white transition hover:bg-rose-800/60"
                >
                  <AlertTriangleIcon className="h-3.5 w-3.5" />
                  <span>Retry Step</span>
                </button>
              )}
            </article>
          </div>
        );
      })}

      {showStarterChips && (
        <div className="rounded-xl border border-borderSubtle bg-canvas/70 p-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <SparklesIcon className="h-3.5 w-3.5 text-accent" />
            <span>Quick Spark Ideas</span>
          </p>
          <div className="flex flex-wrap gap-2">
            {STARTER_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => void onSelectStarter(chip)}
                className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-left text-xs text-slate-200 transition hover:border-accent hover:text-white"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      )}

      {(awaitingAssistant ||
        stage === "universe_building" ||
        stage === "arc_building" ||
        stage === "episode_building" ||
        stage === "universe_approval" ||
        stage === "arc_approval" ||
        stage === "episode_approval") && (
        <div
          aria-live="polite"
          className="flex items-center gap-2.5 rounded-xl border border-accent/30 bg-accent/10 px-3.5 py-2.5 text-xs text-slate-200"
        >
          <LoaderIcon className="h-4 w-4 shrink-0 animate-spin text-accent" />
          <span className="min-w-0 flex-1">
            {progress?.message ?? "Creative Director is working on your next step..."}
          </span>
          {progress && (
            <span className="shrink-0 font-mono text-[11px] text-accent">
              {progress.progressPercent}%
            </span>
          )}
        </div>
      )}

      <div ref={bottomRef} />
    </div>
  );
}

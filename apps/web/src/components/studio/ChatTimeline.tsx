"use client";

import { useEffect, useRef } from "react";
import type {
  AlternativeSet,
  ChangeImpactReport,
  CreationMessageDto,
  CreationProgressEvent,
  CreationStage,
  CreativeStrategy,
  StoryExplanation,
} from "../../lib/types";
import { AlertTriangleIcon, LoaderIcon, SparklesIcon } from "../Icons";
import { CopyActionButton, FormattedChatText, type ChatBubbleVariant } from "./FormattedChatText";

const STARTER_CHIPS = [
  "A mystery series about lighthouse keepers navigating resonant storm anomalies",
  "A reluctant forensic archivist uncovers forged orbital telemetry in deep space",
  "Cozy supernatural fantasy bakery investigating midnight hauntings",
  "Surprise me with an original mystery premise",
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
  alternativeSets = [],
  currentConceptRevision,
  applyingAlternativeKey = null,
  onSelectStarter,
  onSelectAlternative,
  onSelectAlternativeOption,
  onRetry,
}: {
  messages: CreationMessageDto[];
  stage: CreationStage;
  progress: CreationProgressEvent | null;
  awaitingAssistant: boolean;
  alternativeSets?: AlternativeSet[];
  currentConceptRevision?: number;
  applyingAlternativeKey?: string | null;
  onSelectStarter: (prompt: string) => Promise<void>;
  onSelectAlternative?: (prompt: string) => Promise<void>;
  onSelectAlternativeOption?: (params: {
    alternativeSetId: string;
    alternativeId: string;
    title: string;
    expectedRevision: number;
  }) => Promise<void>;
  onRetry: () => Promise<void>;
}) {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    bottomRef.current?.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "end",
    });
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
        const variant: ChatBubbleVariant = isUser
          ? "user"
          : isError
            ? "error"
            : isStatus
              ? "status"
              : "assistant";

        return (
          <div key={msg.id} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
            <article
              className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                isUser
                  ? "bg-accent text-slate-950 shadow-sm"
                  : isError
                    ? "border border-rose-500/40 bg-rose-950/60 text-rose-100"
                    : isStatus
                      ? "border border-sky-500/30 bg-sky-950/35 text-sky-100"
                      : "border border-borderSubtle bg-surfaceElevated text-slate-100"
              }`}
            >
              <div className="mb-1.5 flex items-center justify-between gap-3 text-[11px] opacity-75">
                <span className="font-semibold uppercase tracking-wide">
                  {isUser ? "You" : msg.role === "system" ? "Studio" : "Creative Director"}
                </span>
                <div className="flex items-center gap-1.5">
                  <span>{formatTime(msg.createdAt)}</span>
                  {!isUser && (
                    <CopyActionButton
                      text={msg.content}
                      showIdleText={false}
                      idleAriaLabel="Copy message"
                      copiedAriaLabel="Message copied"
                      className="inline-flex min-h-6 min-w-6 items-center gap-1 rounded-md px-1.5 py-0.5 text-[0.6875rem] font-medium opacity-75 transition hover:bg-white/10 hover:opacity-100 focus-visible:opacity-100"
                    />
                  )}
                </div>
              </div>

              <FormattedChatText content={msg.content} variant={variant} />

              {(() => {
                const payload = msg.structuredPayload;
                if (!payload || isUser) return null;
                const hypotheticalOnly = payload["hypotheticalOnly"] === true;
                const msgAltSet = payload["alternativeSet"] as AlternativeSet | undefined;
                const liveAltSet = msgAltSet
                  ? (alternativeSets.find((s) => s.id === msgAltSet.id) ?? msgAltSet)
                  : undefined;
                const strategy = payload["creativeStrategy"] as CreativeStrategy | undefined;
                const explanation = payload["storyExplanation"] as StoryExplanation | undefined;
                const impactReport = payload["impactReport"] as ChangeImpactReport | undefined;
                const formatPrompt = payload["formatPrompt"] as
                  | {
                      defaultFormat?: string;
                      options?: Array<{
                        id: string;
                        displayName: string;
                        description: string;
                        isDefault?: boolean;
                      }>;
                    }
                  | undefined;

                return (
                  <div className="mt-2.5 space-y-2 text-xs">
                    {hypotheticalOnly && (
                      <div className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-950/50 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
                        Hypothetical exploration — no story canon altered
                      </div>
                    )}

                    {formatPrompt?.options && formatPrompt.options.length > 0 && (
                      <div className="rounded-xl border border-accent/35 bg-canvas/70 p-2.5">
                        <p className="mb-1.5 font-semibold uppercase tracking-wider text-amber-200">
                          Choose Episode Format
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {formatPrompt.options.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => void onSelectStarter(opt.displayName)}
                              className={`rounded-lg border px-2.5 py-1 text-left text-[11px] font-medium transition ${
                                opt.isDefault
                                  ? "border-accent/70 bg-accent/15 text-amber-100 hover:bg-accent/25"
                                  : "border-borderSubtle bg-surfaceElevated text-slate-200 hover:border-accent hover:text-white"
                              }`}
                            >
                              {opt.displayName}
                              {opt.isDefault ? " (Default)" : ""}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {liveAltSet && liveAltSet.alternatives.length > 0 && (
                      <div
                        data-alternative-set-id={liveAltSet.id}
                        className="rounded-xl border border-borderSubtle bg-canvas/70 p-3"
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <p className="font-semibold uppercase tracking-wider text-slate-300">
                            Creative Alternatives (v{liveAltSet.baseRevision})
                          </p>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              liveAltSet.status === "selected"
                                ? "bg-emerald-950/70 text-emerald-300 border border-emerald-500/35"
                                : liveAltSet.status === "expired" ||
                                    liveAltSet.status === "dismissed" ||
                                    (currentConceptRevision !== undefined &&
                                      liveAltSet.baseRevision !== currentConceptRevision)
                                  ? "bg-slate-800 text-slate-400 border border-borderSubtle"
                                  : "bg-accent/15 text-accent border border-accent/35"
                            }`}
                          >
                            {liveAltSet.status === "selected"
                              ? "Applied"
                              : liveAltSet.status === "expired" ||
                                  (currentConceptRevision !== undefined &&
                                    liveAltSet.baseRevision !== currentConceptRevision)
                                ? "Expired"
                                : liveAltSet.status === "dismissed"
                                  ? "Superseded"
                                  : "Select an Option"}
                          </span>
                        </div>
                        <ul className="space-y-2">
                          {liveAltSet.alternatives.map((alt) => {
                            const key = `${liveAltSet.id}:${alt.id}`;
                            const isApplyingThis = applyingAlternativeKey === key;
                            const isSelectedThis =
                              liveAltSet.status === "selected" &&
                              liveAltSet.selectedAlternativeId === alt.id;
                            const isExpiredSet =
                              liveAltSet.status === "expired" ||
                              liveAltSet.status === "dismissed" ||
                              (currentConceptRevision !== undefined &&
                                liveAltSet.baseRevision !== currentConceptRevision);
                            const isSelectable =
                              liveAltSet.status === "presented" &&
                              !isExpiredSet &&
                              !awaitingAssistant &&
                              applyingAlternativeKey === null;

                            return (
                              <li
                                key={alt.id}
                                data-alternative-id={alt.id}
                                className={`rounded-lg border p-2.5 transition ${
                                  isSelectedThis
                                    ? "border-emerald-500/50 bg-emerald-950/25"
                                    : "border-borderSubtle bg-surfaceElevated/90"
                                }`}
                              >
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div className="min-w-0 flex-1 space-y-1">
                                    <p className="text-xs font-semibold text-white">{alt.title}</p>
                                    <p className="text-[11px] text-slate-300">
                                      {alt.premise ?? alt.description}
                                    </p>
                                    <p className="text-[11px] text-slate-400">
                                      {alt.narrativeDifference ?? alt.narrativeEffect}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={!isSelectable}
                                    aria-label={`Apply option ${alt.title}`}
                                    aria-busy={isApplyingThis || undefined}
                                    onClick={() => {
                                      if (onSelectAlternativeOption) {
                                        void onSelectAlternativeOption({
                                          alternativeSetId: liveAltSet.id,
                                          alternativeId: alt.id,
                                          title: alt.title,
                                          expectedRevision: liveAltSet.baseRevision,
                                        });
                                      } else {
                                        void (onSelectAlternative ?? onSelectStarter)(
                                          `Apply alternative "${alt.title}": ${alt.description}`,
                                        );
                                      }
                                    }}
                                    className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                                      isSelectedThis
                                        ? "border-emerald-500/50 bg-emerald-900/40 text-emerald-200"
                                        : isSelectable
                                          ? "border-accent/60 bg-accent/15 text-amber-100 hover:bg-accent/25"
                                          : "border-borderSubtle bg-surface text-slate-400 opacity-70 cursor-not-allowed"
                                    }`}
                                  >
                                    {isApplyingThis
                                      ? "Applying..."
                                      : isSelectedThis
                                        ? "Applied"
                                        : liveAltSet.status === "selected"
                                          ? "Not Selected"
                                          : isExpiredSet
                                            ? "Expired"
                                            : "Apply Option"}
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    {!liveAltSet && strategy?.alternatives && strategy.alternatives.length > 0 && (
                      <div className="rounded-xl border border-borderSubtle bg-canvas/60 p-2.5">
                        <p className="mb-1.5 font-semibold uppercase tracking-wider text-slate-300">
                          Explore an Alternative
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {strategy.alternatives.map((alt) => (
                            <button
                              key={alt.id}
                              type="button"
                              onClick={() =>
                                void (onSelectAlternative ?? onSelectStarter)(
                                  `Let's go with alternative "${alt.title}": ${alt.description}`,
                                )
                              }
                              className="rounded-lg border border-borderSubtle bg-surfaceElevated px-2.5 py-1 text-left text-[11px] text-slate-200 transition hover:border-accent hover:text-white"
                            >
                              {alt.title}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {explanation && explanation.groundedArtifactReferences.length > 0 && (
                      <div className="rounded-xl border border-borderSubtle bg-canvas/50 px-2.5 py-1.5 text-[11px] text-slate-400">
                        Canon sources: {explanation.groundedArtifactReferences.join(" · ")}
                      </div>
                    )}

                    {impactReport && impactReport.impacts.length > 0 && (
                      <div className="rounded-xl border border-amber-500/30 bg-amber-950/30 p-2.5 text-[11px] text-amber-100">
                        Impact scope: {impactReport.scope.replace(/_/g, " ")} (
                        {impactReport.impacts.length} affected item
                        {impactReport.impacts.length === 1 ? "" : "s"})
                      </div>
                    )}
                  </div>
                );
              })()}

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

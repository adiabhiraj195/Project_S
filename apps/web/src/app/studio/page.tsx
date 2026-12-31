"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState, type SyntheticEvent } from "react";
import { AppShell } from "../../components/AppShell";
import { useRequireAuth } from "../../components/AuthProvider";
import { ChevronRightIcon, GlobeIcon, SparklesIcon } from "../../components/Icons";
import { ApiClientError, apiClient } from "../../lib/api-client";
import type { CreationSessionDto } from "../../lib/types";

const QUICK_IDEA_PROMPTS = [
  "A mystery series about lighthouse keepers navigating resonant storm anomalies",
  "A reluctant forensic archivist uncovers forged orbital telemetry in deep space",
  "Cozy supernatural fantasy bakery investigating midnight hauntings",
];

function StudioEntryContent() {
  const { user, loading: authLoading } = useRequireAuth();
  const router = useRouter();
  const searchParams = useSearchParams();

  const universeIdParam = searchParams.get("universeId");
  const arcIdParam = searchParams.get("arcId");

  const [sessions, setSessions] = useState<CreationSessionDto[]>([]);
  const [ideaInput, setIdeaInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    const isAborted = () => controller.signal.aborted;

    const init = async () => {
      setLoading(true);
      setError(null);
      try {
        if (universeIdParam) {
          const existing = await apiClient.listCreationSessions({
            universeId: universeIdParam,
            mode: "story_director",
            limit: 5,
          });
          if (isAborted()) return;
          const firstExisting = existing[0];
          if (firstExisting) {
            router.replace(`/studio/${firstExisting.id}`);
            return;
          }
          const created = await apiClient.createCreationSession({
            universeId: universeIdParam,
            ...(arcIdParam ? { storyArcId: arcIdParam } : {}),
            mode: "story_director",
          });
          if (isAborted()) return;
          router.replace(`/studio/${created.session.id}`);
          return;
        }

        const list = await apiClient.listCreationSessions({ limit: 20 });
        if (isAborted()) return;
        setSessions(list);
      } catch (err) {
        if (isAborted()) return;
        setError(
          err instanceof ApiClientError ? err.message : "Failed to initialize Story Studio.",
        );
      } finally {
        if (!isAborted()) setLoading(false);
      }
    };

    void init();
    return () => {
      controller.abort();
    };
  }, [user, universeIdParam, arcIdParam, router]);

  const startNewStudioSession = async (initialIdea?: string) => {
    setCreating(true);
    setError(null);
    try {
      const clientMessageId =
        initialIdea && typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : undefined;
      const created = await apiClient.createCreationSession({
        ...(initialIdea?.trim() ? { initialIdea: initialIdea.trim() } : {}),
        ...(clientMessageId ? { clientMessageId } : {}),
      });
      router.push(`/studio/${created.session.id}`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to start creation session.");
      setCreating(false);
    }
  };

  const handleSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    void startNewStudioSession(ideaInput);
  };

  if (authLoading || loading) {
    return (
      <AppShell>
        <div className="space-y-4">
          <div className="h-44 animate-pulse rounded-2xl border border-borderSubtle bg-surface" />
          <div className="h-32 animate-pulse rounded-2xl border border-borderSubtle bg-surface" />
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-4xl space-y-6">
        <section className="studio-card rounded-2xl p-6 sm:p-8">
          <div className="inline-flex items-center gap-2 rounded-full border border-accent/35 bg-accent/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-accent">
            <SparklesIcon className="h-3.5 w-3.5" />
            <span>Story Creation Studio</span>
          </div>
          <h1 className="mt-4 font-editorial text-2xl font-semibold tracking-tight text-white sm:text-4xl">
            Create Your Story Through Conversation
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-300">
            Describe any rough spark, genre, mood, or character idea. Our Creative Director guides
            you from Story Concept to canonical Universe Bible, Story Arc Roadmap, and Episode 1 —
            with live editable previews at every checkpoint.
          </p>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-rose-500/40 bg-rose-950/60 p-3 text-xs text-rose-100"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-3">
            <label
              htmlFor="studio-initial-idea"
              className="block text-xs font-semibold text-slate-300"
            >
              Start with your story spark (or leave blank to brainstorm together)
            </label>
            <textarea
              id="studio-initial-idea"
              rows={3}
              value={ideaInput}
              onChange={(e) => setIdeaInput(e.target.value)}
              placeholder="e.g., A mystery series about lighthouse keepers navigating resonant storm anomalies..."
              className="w-full rounded-xl border border-borderSubtle bg-canvas px-4 py-3 text-sm text-white placeholder-slate-500 focus:border-accent focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-accentHover disabled:opacity-60"
                >
                  <SparklesIcon className="h-4 w-4" />
                  <span>
                    {creating
                      ? "Opening Studio..."
                      : ideaInput.trim()
                        ? "Start Studio with Idea"
                        : "Open Blank Studio Chat"}
                  </span>
                </button>
                <Link
                  href="/universes/new"
                  className="rounded-xl border border-borderSubtle bg-surfaceElevated px-4 py-2.5 text-xs font-medium text-slate-300 transition hover:border-borderStrong hover:text-white"
                >
                  Advanced / Manual Universe Form
                </Link>
              </div>
            </div>
          </form>

          <div className="mt-5 border-t border-borderSubtle pt-4">
            <p className="mb-2 text-xs font-medium text-slate-400">
              Or launch with a starter spark:
            </p>
            <div className="flex flex-wrap gap-2">
              {QUICK_IDEA_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={creating}
                  onClick={() => void startNewStudioSession(prompt)}
                  className="rounded-lg border border-borderSubtle bg-surfaceElevated px-3 py-1.5 text-left text-xs text-slate-200 transition hover:border-accent hover:text-white disabled:opacity-60"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        </section>

        {sessions.length > 0 && (
          <section aria-labelledby="recent-sessions-heading" className="space-y-3">
            <h2 id="recent-sessions-heading" className="text-base font-semibold text-white">
              Resume Recent Sessions ({sessions.length})
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {sessions.map((s) => (
                <Link
                  key={s.id}
                  href={`/studio/${s.id}`}
                  className="studio-card flex items-center justify-between gap-3 rounded-xl p-4 transition hover:border-accent"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[11px] text-slate-400">
                      <span className="rounded bg-surfaceElevated px-1.5 py-0.5 uppercase text-accent">
                        {s.mode === "story_director" ? "Director" : "Studio"}
                      </span>
                      <span>{s.stage.replace(/_/g, " ")}</span>
                      <span>· {s.status}</span>
                    </div>
                    <p className="mt-1 truncate text-sm font-semibold text-white">{s.title}</p>
                  </div>
                  <ChevronRightIcon className="h-4 w-4 shrink-0 text-slate-400" />
                </Link>
              ))}
            </div>
          </section>
        )}

        <div className="flex items-center gap-2 text-xs text-slate-400">
          <GlobeIcon className="h-4 w-4 text-accent" />
          <span>
            Prefer viewing all universes first?{" "}
            <Link href="/dashboard" className="text-accent hover:underline">
              Open Studio Dashboard
            </Link>
          </span>
        </div>
      </div>
    </AppShell>
  );
}

export default function StudioPage() {
  return (
    <Suspense
      fallback={
        <AppShell>
          <div className="h-48 animate-pulse rounded-2xl border border-borderSubtle bg-surface" />
        </AppShell>
      }
    >
      <StudioEntryContent />
    </Suspense>
  );
}

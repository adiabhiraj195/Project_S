import Link from "next/link";
import { AppShell } from "../components/AppShell";
import {
  BookOpenIcon,
  ChevronRightIcon,
  GitBranchIcon,
  GlobeIcon,
  HeadphonesIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from "../components/Icons";

const PIPELINE_STEPS = [
  {
    step: "01",
    title: "Universe Bible",
    detail: "Generate or author world rules, geography, factions, locations, and voice-first cast.",
    icon: GlobeIcon,
  },
  {
    step: "02",
    title: "Story Arc Roadmap",
    detail: "Plan multi-episode phases, character journeys, and dependency-safe episode slots.",
    icon: GitBranchIcon,
  },
  {
    step: "03",
    title: "Episode Review Studio",
    detail: "Inspect 12-dimension quality scores, continuity checks, and approve memory proposals.",
    icon: ShieldCheckIcon,
  },
  {
    step: "04",
    title: "Audio Reader & Player",
    detail:
      "Listen scene-by-scene with narration pacing controls and persistent playback bookmarks.",
    icon: HeadphonesIcon,
  },
];

export default function HomePage() {
  return (
    <AppShell>
      <section className="studio-card relative overflow-hidden rounded-2xl p-8 sm:p-12">
        <div className="relative z-10 max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest text-accent">
            <SparklesIcon className="h-3.5 w-3.5" />
            <span>Project S · Modular Story Studio</span>
          </div>
          <h1 className="mt-5 font-editorial text-3xl font-semibold tracking-tight text-white sm:text-5xl">
            Story Engine Workspace
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-300 sm:text-lg">
            An audio-first fictional universe and episodic story production studio with canonical
            versioning, continuity auditing, and human-in-the-loop canon approval.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/studio"
              className="inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-sm transition hover:bg-accentHover"
            >
              <SparklesIcon className="h-4 w-4" />
              <span>Start in Story Studio</span>
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 rounded-lg border border-borderStrong bg-surfaceElevated px-5 py-2.5 text-sm font-medium text-white transition hover:border-accent"
            >
              <span>Open Studio Dashboard</span>
              <ChevronRightIcon className="h-4 w-4" />
            </Link>
            <Link
              href="/register"
              className="rounded-lg border border-borderStrong bg-surfaceElevated px-5 py-2.5 text-sm font-medium text-slate-100 transition hover:border-slate-400 hover:text-white"
            >
              Create Account
            </Link>
            <Link
              href="/login"
              className="rounded-lg border border-borderSubtle bg-surface px-5 py-2.5 text-sm font-medium text-slate-300 transition hover:border-borderStrong hover:text-white"
            >
              Sign In
            </Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="pipeline-heading" className="mt-10">
        <div className="mb-5 flex items-baseline justify-between gap-4">
          <div>
            <h2 id="pipeline-heading" className="text-lg font-semibold text-white">
              How the Studio Works
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Every AI draft pauses for human review before updating canonical story memory.
            </p>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PIPELINE_STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="studio-card flex flex-col justify-between rounded-xl p-5 transition hover:border-borderStrong"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-accent">{item.step}</span>
                    <span className="rounded-lg border border-borderSubtle bg-surfaceElevated p-2 text-slate-200">
                      <Icon className="h-4 w-4" />
                    </span>
                  </div>
                  <h3 className="mt-4 text-sm font-semibold text-white">{item.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{item.detail}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section
        aria-labelledby="workspace-status-heading"
        className="mt-10 grid gap-5 md:grid-cols-3"
      >
        <h2 id="workspace-status-heading" className="sr-only">
          Platform Modules
        </h2>
        <div className="rounded-xl border border-borderSubtle bg-surface p-6">
          <div className="flex items-center gap-2.5 text-accent">
            <BookOpenIcon className="h-4 w-4" />
            <h3 className="text-sm font-semibold text-white">Universes &amp; Canon</h3>
          </div>
          <p className="mt-2.5 text-sm text-slate-300">
            World bibles, hard physics or magic rules, locations with audio ambience cues,
            characters, and versioned relationships.
          </p>
        </div>
        <div className="rounded-xl border border-borderSubtle bg-surface p-6">
          <div className="flex items-center gap-2.5 text-accent">
            <GitBranchIcon className="h-4 w-4" />
            <h3 className="text-sm font-semibold text-white">Story Arcs &amp; Roadmaps</h3>
          </div>
          <p className="mt-2.5 text-sm text-slate-300">
            Multi-episode arcs, narrative phases, plot threads, and prerequisite-aware episode
            roadmaps.
          </p>
        </div>
        <div className="rounded-xl border border-borderSubtle bg-surface p-6">
          <div className="flex items-center gap-2.5 text-accent">
            <HeadphonesIcon className="h-4 w-4" />
            <h3 className="text-sm font-semibold text-white">Audio-First Episodes</h3>
          </div>
          <p className="mt-2.5 text-sm text-slate-300">
            Structured episodes rendered to novel prose, short story, screenplay, audio drama,
            audiobook narration, stage play, or interactive fiction with format-aware quality and
            word-count budgets.
          </p>
        </div>
      </section>
    </AppShell>
  );
}

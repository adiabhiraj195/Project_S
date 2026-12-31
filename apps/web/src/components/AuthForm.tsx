"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";
import { ApiClientError, apiClient } from "../lib/api-client";
import { useAuth } from "./AuthProvider";
import { AlertTriangleIcon, ShieldCheckIcon, SparklesIcon } from "./Icons";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const { refreshUser } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === "register") {
        await apiClient.register({
          email: email.trim(),
          password,
          displayName: displayName.trim(),
        });
      } else {
        await apiClient.login({
          email: email.trim(),
          password,
        });
      }
      await refreshUser();
      router.push("/dashboard");
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError("Authentication failed. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <div className="studio-card rounded-2xl p-6 sm:p-8">
        <div className="inline-flex items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-accent">
          <SparklesIcon className="h-3.5 w-3.5" />
          <span>{mode === "login" ? "Studio Access" : "New Showrunner"}</span>
        </div>

        <h1 className="mt-4 text-2xl font-semibold tracking-tight text-white">
          {mode === "login" ? "Sign in to Story Engine" : "Create your studio account"}
        </h1>
        <p className="mt-1.5 text-sm text-slate-300">
          {mode === "login"
            ? "Access your fictional universes, story arcs, and audio episodes."
            : "Every universe and story stays isolated under your studio workspace."}
        </p>

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-950/60 px-3.5 py-2.5 text-sm text-rose-200"
          >
            <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
          {mode === "register" && (
            <div>
              <label
                htmlFor="auth-display-name"
                className="block text-sm font-medium text-slate-200"
              >
                Display Name
              </label>
              <input
                id="auth-display-name"
                name="displayName"
                type="text"
                required
                minLength={2}
                maxLength={80}
                autoComplete="name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2.5 text-sm text-white placeholder-slate-500 transition focus:border-accent"
                placeholder="e.g., Alex Mercer"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-sm font-medium text-slate-200">
              Email Address
            </label>
            <input
              id="auth-email"
              name="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2.5 text-sm text-white placeholder-slate-500 transition focus:border-accent"
              placeholder="you@example.com"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-sm font-medium text-slate-200">
              Password
            </label>
            <input
              id="auth-password"
              name="password"
              type="password"
              required
              minLength={10}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              aria-describedby="auth-password-help"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-canvas px-3.5 py-2.5 text-sm text-white placeholder-slate-500 transition focus:border-accent"
              placeholder="Minimum 10 characters"
            />
            <p
              id="auth-password-help"
              className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-400"
            >
              <ShieldCheckIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span>At least 10 characters; stored securely using Argon2id hashing.</span>
            </p>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-accentHover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting
              ? mode === "login"
                ? "Signing in…"
                : "Creating account…"
              : mode === "login"
                ? "Sign In"
                : "Create Account"}
          </button>
        </form>

        <div className="mt-6 border-t border-borderSubtle pt-4 text-center text-sm text-slate-300">
          {mode === "login" ? (
            <>
              Need an account?{" "}
              <Link href="/register" className="font-semibold text-accent hover:underline">
                Register here
              </Link>
            </>
          ) : (
            <>
              Already have an account?{" "}
              <Link href="/login" className="font-semibold text-accent hover:underline">
                Sign in here
              </Link>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

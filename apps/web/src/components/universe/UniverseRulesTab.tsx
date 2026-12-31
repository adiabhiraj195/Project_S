"use client";

import { useState, type SyntheticEvent } from "react";
import type {
  WorldRuleConstraintType,
  WorldRuleContract,
  WorldRuleSeverity,
} from "@story-engine/contracts";
import { ApiClientError, apiClient } from "../../lib/api-client";
import type { WorldRuleDto } from "../../lib/types";
import { AlertTriangleIcon, ScaleIcon, SparklesIcon } from "../Icons";

export function UniverseRulesTab({
  universeId,
  rules,
  draftPreviewRules,
  onRulesChanged,
}: {
  universeId: string;
  rules: WorldRuleDto[];
  draftPreviewRules?: WorldRuleContract[];
  onRulesChanged: () => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("World Physics");
  const [constraintType, setConstraintType] = useState<WorldRuleConstraintType>("limited");
  const [severity, setSeverity] = useState<WorldRuleSeverity>("hard");
  const [description, setDescription] = useState("");
  const [examplesText, setExamplesText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleAdd = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiClient.createWorldRule(universeId, {
        title: title.trim(),
        category: category.trim(),
        constraintType,
        severity,
        description: description.trim(),
        examples: examplesText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setTitle("");
      setDescription("");
      setExamplesText("");
      await onRulesChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to add world rule.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (ruleId: string) => {
    setError(null);
    try {
      await apiClient.deleteWorldRule(universeId, ruleId);
      await onRulesChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to delete rule.");
    }
  };

  return (
    <div className="space-y-8">
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-950/60 p-3.5 text-sm text-rose-200"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span>{error}</span>
        </div>
      )}

      {draftPreviewRules && draftPreviewRules.length > 0 && (
        <section
          aria-labelledby="draft-rules-heading"
          className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-5"
        >
          <h2
            id="draft-rules-heading"
            className="flex items-center gap-2 text-sm font-semibold text-amber-200"
          >
            <SparklesIcon className="h-4 w-4" />
            <span>AI Proposed Rules (Pending Canon Approval)</span>
          </h2>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {draftPreviewRules.map((rule, idx) => (
              <div
                key={`${rule.id}-${idx}`}
                className="rounded-lg border border-amber-500/30 bg-surface p-4 text-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">{rule.title}</span>
                  <span className="rounded bg-amber-950 px-2 py-0.5 font-mono text-xs text-amber-200">
                    {rule.constraintType} · {rule.severity}
                  </span>
                </div>
                <p className="mt-1.5 text-slate-300">{rule.description}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="saved-rules-heading" className="space-y-3">
        <h2 id="saved-rules-heading" className="text-base font-semibold text-white">
          World Rules ({rules.length})
        </h2>
        {rules.length === 0 ? (
          <div className="rounded-xl border border-dashed border-borderSubtle bg-canvas/60 p-8 text-center">
            <ScaleIcon className="mx-auto h-6 w-6 text-slate-500" />
            <p className="mt-2.5 text-sm text-slate-400">No rules persisted yet.</p>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {rules.map((rule) => (
              <article
                key={rule.id}
                className="flex flex-col justify-between rounded-xl border border-borderSubtle bg-canvas p-4 text-sm"
              >
                <div>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-white">{rule.title}</h3>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="rounded bg-surfaceElevated px-2 py-0.5 text-slate-300">
                          {rule.category}
                        </span>
                        <span className="rounded bg-surfaceElevated px-2 py-0.5 font-mono text-slate-300">
                          {rule.constraintType} · {rule.severity}
                        </span>
                        <span
                          className={
                            rule.isCanonical
                              ? "font-medium text-emerald-300"
                              : "font-medium text-amber-200"
                          }
                        >
                          {rule.isCanonical ? "✓ Canonical" : "◇ Draft"}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDelete(rule.id)}
                      className="rounded-lg border border-borderSubtle px-2.5 py-1 text-xs text-slate-300 transition hover:border-rose-500/60 hover:text-rose-200"
                    >
                      Remove
                    </button>
                  </div>
                  <p className="mt-2.5 text-slate-200">{rule.description}</p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <form
        onSubmit={(e) => void handleAdd(e)}
        className="space-y-4 rounded-xl border border-borderSubtle bg-canvas/80 p-5"
      >
        <h2 className="text-base font-semibold text-white">Add World Rule</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="rule-title" className="block text-sm font-medium text-slate-200">
              Rule Title
            </label>
            <input
              id="rule-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Eclipse Darkout"
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="rule-category" className="block text-sm font-medium text-slate-200">
              Category
            </label>
            <input
              id="rule-category"
              required
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="rule-constraint" className="block text-sm font-medium text-slate-200">
              Constraint Type
            </label>
            <select
              id="rule-constraint"
              value={constraintType}
              onChange={(e) => setConstraintType(e.target.value as WorldRuleConstraintType)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-2 text-sm text-white"
            >
              <option value="possible">possible</option>
              <option value="impossible">impossible</option>
              <option value="limited">limited</option>
              <option value="costly">costly</option>
              <option value="unknown">unknown</option>
            </select>
          </div>
          <div>
            <label htmlFor="rule-severity" className="block text-sm font-medium text-slate-200">
              Severity
            </label>
            <select
              id="rule-severity"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as WorldRuleSeverity)}
              className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-2 text-sm text-white"
            >
              <option value="hard">hard</option>
              <option value="soft">soft</option>
              <option value="guideline">guideline</option>
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="rule-desc" className="block text-sm font-medium text-slate-200">
            Description
          </label>
          <textarea
            id="rule-desc"
            required
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-2 text-sm text-white"
          />
        </div>

        <div>
          <label htmlFor="rule-examples" className="block text-sm font-medium text-slate-200">
            Examples (one per line, optional)
          </label>
          <textarea
            id="rule-examples"
            rows={2}
            value={examplesText}
            onChange={(e) => setExamplesText(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-2 text-sm text-white"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-accentHover disabled:opacity-60"
        >
          {submitting ? "Adding Rule…" : "Add World Rule"}
        </button>
      </form>
    </div>
  );
}

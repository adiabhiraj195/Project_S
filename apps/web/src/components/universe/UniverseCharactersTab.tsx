"use client";

import { useState, type SyntheticEvent } from "react";
import type {
  CharacterContract,
  CharacterRelationshipContract,
  RelationshipTrustLevel,
} from "@story-engine/contracts";
import { ApiClientError, apiClient } from "../../lib/api-client";
import type { CharacterDto, CharacterRelationshipDto } from "../../lib/types";
import { AlertTriangleIcon, SparklesIcon, UsersIcon } from "../Icons";

export function UniverseCharactersTab({
  universeId,
  characters,
  relationships,
  draftPreviewCharacters,
  draftPreviewRelationships,
  onChanged,
}: {
  universeId: string;
  characters: CharacterDto[];
  relationships: CharacterRelationshipDto[];
  draftPreviewCharacters?: CharacterContract[];
  draftPreviewRelationships?: CharacterRelationshipContract[];
  onChanged: () => Promise<void>;
}) {
  const [charName, setCharName] = useState("");
  const [charRole, setCharRole] = useState("");
  const [voiceDesc, setVoiceDesc] = useState("");
  const [traitsText, setTraitsText] = useState("");
  const [motivationsText, setMotivationsText] = useState("");

  const [sourceCharId, setSourceCharId] = useState("");
  const [targetCharId, setTargetCharId] = useState("");
  const [relType, setRelType] = useState("allies");
  const [trustLevel, setTrustLevel] = useState<RelationshipTrustLevel>("cautious");
  const [relStatus, setRelStatus] = useState("active");
  const [relDescription, setRelDescription] = useState("");
  const [relSummary, setRelSummary] = useState("");
  const [isSymmetric, setIsSymmetric] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const charNameMap = new Map(characters.map((c) => [c.id, c.name]));

  const handleCreateCharacter = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiClient.createCharacter(universeId, {
        name: charName.trim(),
        aliases: [],
        role: charRole.trim(),
        profile: {
          personalityTraits: traitsText
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          motivations: motivationsText
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
          goals: [],
          fears: [],
          weaknessesAndLimitations: [],
          skillsAndAbilities: [],
          secrets: [],
          valuesAndBeliefs: [],
        },
        voiceProfile: {
          voiceDescription: voiceDesc.trim(),
        },
        currentState: {
          locationId: null,
          physicalCondition: "healthy",
          emotionalState: "composed",
          possessions: [],
          injuries: [],
          activeGoals: [],
        },
        status: "active",
      });
      setCharName("");
      setCharRole("");
      setVoiceDesc("");
      setTraitsText("");
      setMotivationsText("");
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to create character.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateRelationship = async (e: SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await apiClient.createRelationship(universeId, {
        sourceCharacterId: sourceCharId,
        targetCharacterId: targetCharId,
        scopeType: "UNIVERSE",
        scopeId: null,
        relationshipType: relType.trim(),
        description: relDescription.trim(),
        isSymmetric,
        currentState: {
          trustLevel,
          status: relStatus.trim(),
          summary: relSummary.trim(),
          tensions: [],
        },
      });
      setRelDescription("");
      setRelSummary("");
      await onChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to create relationship.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-10">
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-rose-500/40 bg-rose-950/60 p-3.5 text-sm text-rose-200"
        >
          <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span>{error}</span>
        </div>
      )}

      {draftPreviewCharacters && draftPreviewCharacters.length > 0 && (
        <section
          aria-labelledby="draft-cast-heading"
          className="rounded-xl border border-amber-500/40 bg-amber-950/20 p-5"
        >
          <h2
            id="draft-cast-heading"
            className="flex items-center gap-2 text-sm font-semibold text-amber-200"
          >
            <SparklesIcon className="h-4 w-4" />
            <span>AI Proposed Characters &amp; Relationships (Pending Canon Approval)</span>
          </h2>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {draftPreviewCharacters.map((c, idx) => (
              <div
                key={`${c.id}-${idx}`}
                className="rounded-lg border border-amber-500/30 bg-surface p-3.5 text-sm"
              >
                <p className="font-semibold text-white">
                  {c.name} <span className="text-xs font-normal text-slate-400">· {c.role}</span>
                </p>
                <p className="mt-1 text-xs text-amber-200">
                  Voice: {c.voiceProfile.voiceDescription}
                </p>
              </div>
            ))}
          </div>
          {draftPreviewRelationships && draftPreviewRelationships.length > 0 && (
            <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-slate-200">
              {draftPreviewRelationships.map((r, idx) => (
                <li key={`${r.id}-${idx}`}>
                  {r.relationshipType}: {r.description} ({r.currentState.trustLevel})
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section aria-labelledby="cast-heading" className="space-y-4">
        <h2 id="cast-heading" className="text-base font-semibold text-white">
          Characters ({characters.length})
        </h2>
        {characters.length === 0 ? (
          <div className="rounded-xl border border-dashed border-borderSubtle bg-canvas/60 p-8 text-center">
            <UsersIcon className="mx-auto h-6 w-6 text-slate-500" />
            <p className="mt-2.5 text-sm text-slate-400">No canonical characters persisted yet.</p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {characters.map((ch) => (
              <article
                key={ch.id}
                className="rounded-xl border border-borderSubtle bg-canvas p-4 text-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-white">{ch.name}</h3>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {ch.role} · status: {ch.status} · v{ch.version}
                    </p>
                  </div>
                </div>
                <p className="mt-2.5 rounded-md bg-surfaceElevated/60 px-2.5 py-1.5 text-xs text-amber-200">
                  Voice Profile: {ch.voiceProfile.voiceDescription}
                </p>
                <p className="mt-2 text-xs text-slate-300">
                  State: {ch.currentState.physicalCondition} / {ch.currentState.emotionalState}
                </p>
                {ch.profile.personalityTraits.length > 0 && (
                  <p className="mt-1 text-xs text-slate-400">
                    Traits: {ch.profile.personalityTraits.join(", ")}
                  </p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="relationships-heading" className="space-y-3">
        <h2 id="relationships-heading" className="text-base font-semibold text-white">
          Character Relationships ({relationships.length})
        </h2>
        {relationships.length === 0 ? (
          <p className="text-sm text-slate-400">No relationships recorded yet.</p>
        ) : (
          <div className="space-y-2.5">
            {relationships.map((rel) => (
              <div
                key={rel.id}
                className="rounded-xl border border-borderSubtle bg-canvas p-4 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-white">
                    {charNameMap.get(rel.sourceCharacterId) ?? rel.sourceCharacterId.slice(0, 8)}{" "}
                    {rel.isSymmetric ? "↔" : "→"}{" "}
                    {charNameMap.get(rel.targetCharacterId) ?? rel.targetCharacterId.slice(0, 8)}{" "}
                    <span className="font-normal text-accent">({rel.relationshipType})</span>
                  </p>
                  <span className="rounded bg-surfaceElevated px-2.5 py-0.5 font-mono text-xs text-slate-300">
                    {rel.scopeType} · trust: {rel.currentState.trustLevel} ·{" "}
                    {rel.currentState.status}
                  </span>
                </div>
                <p className="mt-1.5 text-slate-300">{rel.description}</p>
                <p className="mt-1 text-xs text-slate-400">{rel.currentState.summary}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <form
          onSubmit={(e) => void handleCreateCharacter(e)}
          className="space-y-3 rounded-xl border border-borderSubtle bg-canvas/80 p-5"
        >
          <h2 className="text-base font-semibold text-white">Add Character</h2>
          <div>
            <label htmlFor="ch-name" className="block text-sm font-medium text-slate-200">
              Name
            </label>
            <input
              id="ch-name"
              required
              value={charName}
              onChange={(e) => setCharName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="ch-role" className="block text-sm font-medium text-slate-200">
              Role
            </label>
            <input
              id="ch-role"
              required
              value={charRole}
              onChange={(e) => setCharRole(e.target.value)}
              className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="ch-voice" className="block text-sm font-medium text-slate-200">
              Audio Voice Profile
            </label>
            <input
              id="ch-voice"
              required
              value={voiceDesc}
              onChange={(e) => setVoiceDesc(e.target.value)}
              placeholder="e.g., Warm measured contralto with slight maritime brogue"
              className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="ch-traits" className="block text-sm font-medium text-slate-200">
              Personality Traits (comma-separated)
            </label>
            <input
              id="ch-traits"
              value={traitsText}
              onChange={(e) => setTraitsText(e.target.value)}
              className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="ch-motivations" className="block text-sm font-medium text-slate-200">
              Motivations (comma-separated)
            </label>
            <input
              id="ch-motivations"
              value={motivationsText}
              onChange={(e) => setMotivationsText(e.target.value)}
              className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-3 py-1.5 text-sm text-white"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-accentHover disabled:opacity-60"
          >
            Add Character
          </button>
        </form>

        <form
          onSubmit={(e) => void handleCreateRelationship(e)}
          className="space-y-3 rounded-xl border border-borderSubtle bg-canvas/80 p-5"
        >
          <h2 className="text-base font-semibold text-white">Add Relationship</h2>
          {characters.length < 2 ? (
            <p className="text-sm text-slate-400">
              Add or approve at least 2 characters before defining relationships.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="rel-source" className="block text-xs font-medium text-slate-200">
                    Source Character
                  </label>
                  <select
                    id="rel-source"
                    required
                    value={sourceCharId}
                    onChange={(e) => setSourceCharId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-sm text-white"
                  >
                    <option value="">Select…</option>
                    {characters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="rel-target" className="block text-xs font-medium text-slate-200">
                    Target Character
                  </label>
                  <select
                    id="rel-target"
                    required
                    value={targetCharId}
                    onChange={(e) => setTargetCharId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-sm text-white"
                  >
                    <option value="">Select…</option>
                    {characters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="rel-type" className="block text-xs font-medium text-slate-200">
                    Type
                  </label>
                  <input
                    id="rel-type"
                    required
                    value={relType}
                    onChange={(e) => setRelType(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-sm text-white"
                  />
                </div>
                <div>
                  <label htmlFor="rel-trust" className="block text-xs font-medium text-slate-200">
                    Trust Level
                  </label>
                  <select
                    id="rel-trust"
                    value={trustLevel}
                    onChange={(e) => setTrustLevel(e.target.value as RelationshipTrustLevel)}
                    className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-sm text-white"
                  >
                    <option value="hostile">hostile</option>
                    <option value="distrustful">distrustful</option>
                    <option value="neutral">neutral</option>
                    <option value="cautious">cautious</option>
                    <option value="trusted">trusted</option>
                    <option value="devoted">devoted</option>
                    <option value="unknown">unknown</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="rel-status" className="block text-xs font-medium text-slate-200">
                  Relationship Status
                </label>
                <input
                  id="rel-status"
                  required
                  value={relStatus}
                  onChange={(e) => setRelStatus(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-sm text-white"
                />
              </div>

              <div>
                <label htmlFor="rel-desc" className="block text-xs font-medium text-slate-200">
                  Description
                </label>
                <input
                  id="rel-desc"
                  required
                  value={relDescription}
                  onChange={(e) => setRelDescription(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-sm text-white"
                />
              </div>

              <div>
                <label htmlFor="rel-summary" className="block text-xs font-medium text-slate-200">
                  Current Dynamic Summary
                </label>
                <input
                  id="rel-summary"
                  required
                  value={relSummary}
                  onChange={(e) => setRelSummary(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-borderSubtle bg-surface px-2.5 py-1.5 text-sm text-white"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={isSymmetric}
                  onChange={(e) => setIsSymmetric(e.target.checked)}
                />
                <span>Symmetric edge (undirected pair between these characters)</span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-accentHover disabled:opacity-60"
              >
                Add Relationship
              </button>
            </>
          )}
        </form>
      </div>
    </div>
  );
}

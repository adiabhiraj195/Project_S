import type {
  CreativeConflictFinding,
  CreativeDecision,
  CreatorPreference,
  StoryConceptArtifact,
} from "@story-engine/contracts";
import type { CreationDecisionEntity } from "../repositories.js";
import { normalizeCanonicalDecisionTopic } from "./creation-state-machine.js";

export interface CreativeConflictCheckInput {
  incomingText: string;
  decisions?: Array<CreationDecisionEntity | CreativeDecision>;
  creatorPreferences?: CreatorPreference[];
  currentConcept?: StoryConceptArtifact | null;
  exclusions?: string[];
}

export interface CreativeConflictCheckResult {
  findings: CreativeConflictFinding[];
  hasHardContradiction: boolean;
  clarifyingQuestion: string | null;
}

const PREFERENCE_CHANGE_MARKER_RE =
  /\b(actually|instead of|rather than|switch(?:ing)? to|change\b.*\bto\b|replace\b.*\bwith\b|no longer|pivot to|drop the\b.*\bfor\b)\b/i;

const EXPLICIT_OVERRIDE_RE =
  /\b(override|revisit|bring back|ignore the earlier|allow\b.*\bnow|let'?s actually include|break that rule)\b/i;

const NEGATED_CONTEXT_RE =
  /\b(?:no|not|never|without|avoid|avoids|avoiding|excluding|exclude|free of|instead of)\s+(?:\w+\s+){0,3}$/i;

function hasAffirmativeTerm(text: string, regex: RegExp): boolean {
  const globalRe = new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`);
  let match: RegExpExecArray | null;
  while ((match = globalRe.exec(text)) !== null) {
    const before = text.slice(Math.max(0, match.index - 40), match.index);
    if (!NEGATED_CONTEXT_RE.test(before)) {
      return true;
    }
  }
  return false;
}

export function classifyCreativeConflicts(
  input: CreativeConflictCheckInput,
): CreativeConflictCheckResult {
  const {
    incomingText,
    decisions = [],
    creatorPreferences = [],
    currentConcept = null,
    exclusions = [],
  } = input;
  const text = incomingText.trim();
  const lower = text.toLowerCase();
  const findings: CreativeConflictFinding[] = [];

  if (!text) {
    return { findings: [], hasHardContradiction: false, clarifyingQuestion: null };
  }

  const isPreferenceChange = PREFERENCE_CHANGE_MARKER_RE.test(lower);
  const isExplicitOverride = EXPLICIT_OVERRIDE_RE.test(lower);

  const activeDecisions = decisions.filter(
    (d) => d.status !== "superseded" && d.status !== "user_rejected",
  );
  const rejectedDecisions = decisions.filter((d) => d.status === "user_rejected");

  // 1. Self-contradictory hard rules in incoming message itself or established canon
  const existingCanonText = [
    currentConcept?.genre,
    currentConcept?.tone,
    currentConcept?.premise,
    currentConcept?.settingHook,
    ...activeDecisions.map((d) => `${d.topic}: ${d.value}`),
  ]
    .filter(Boolean)
    .join(" ");

  const strictNoMagicRe =
    /\b(strictly non-magical|no magic exists|magic does not exist|zero supernatural|strictly grounded non-supernatural|purely realistic with no magic)\b/i;
  const overtMagicRe =
    /\b(wizards?|sorcerers?|spellcasting|casts? spells?|magic academy|arcane runes?|dragon riders?|demon summoning)\b/i;

  if (
    (strictNoMagicRe.test(text) && hasAffirmativeTerm(text, overtMagicRe)) ||
    (strictNoMagicRe.test(existingCanonText) &&
      hasAffirmativeTerm(text, overtMagicRe) &&
      !isPreferenceChange &&
      !isExplicitOverride) ||
    (overtMagicRe.test(existingCanonText) &&
      strictNoMagicRe.test(text) &&
      !isPreferenceChange &&
      !isExplicitOverride)
  ) {
    findings.push({
      kind: "hard_contradiction",
      topic: "setting_rules",
      existingValue: strictNoMagicRe.test(existingCanonText)
        ? "Non-magical world rule"
        : "Spellcasting/supernatural premise",
      incomingValue: text.slice(0, 240),
      explanation:
        "This combines a strictly non-magical rule with overt spellcasting/magic elements without indicating which rule should win.",
      clarifyingQuestion:
        "Do you want a grounded non-magical story without spells, or should we pivot the world rules to allow magic?",
    });
  }

  const extremeWholesomeToneRe =
    /\b(cheerful cozy|strictly family[- ]friendly wholesome|lighthearted G-rated)\b/i;
  const extremeGrimGoreRe =
    /\b(graphic gore|brutal torture|decapitation|dismemberment|splatter horror)\b/i;
  if (
    extremeWholesomeToneRe.test(`${existingCanonText} ${text}`) &&
    hasAffirmativeTerm(text, extremeGrimGoreRe) &&
    !isExplicitOverride
  ) {
    findings.push({
      kind: "hard_contradiction",
      topic: "tone",
      existingValue: "Cozy/family-friendly tonal boundary",
      incomingValue: text.slice(0, 240),
      explanation: "Graphic gore conflicts directly with an established cozy/family-friendly tone.",
      clarifyingQuestion:
        "Should we darken the overall tone to fit gritty horror, or keep tension bloodless and atmospheric to protect the cozy tone?",
    });
  }

  // 2. Soft creative tension (valid juxtaposition: realistic/grounded emotional tone + supernatural premise)
  const groundedEmotionRe = /\b(realistic|grounded|intimate|character-driven|naturalistic)\b/i;
  const supernaturalSpeculativeRe = /\b(supernatural|powers?|ghosts?|psychic|anomaly|sci-fi|magic)\b/i;
  if (
    groundedEmotionRe.test(text) &&
    hasAffirmativeTerm(text, supernaturalSpeculativeRe) &&
    !strictNoMagicRe.test(text) &&
    !findings.some((f) => f.kind === "hard_contradiction")
  ) {
    findings.push({
      kind: "soft_tension",
      topic: "tone",
      existingValue: "Grounded/realistic human tone",
      incomingValue: "Supernatural or speculative elements",
      explanation:
        "Grounded emotional realism combined with speculative elements creates compelling contrast rather than a contradiction.",
    });
  }

  // 3. Reintroducing explicitly rejected direction or boundary
  for (const rej of rejectedDecisions) {
    const val = rej.value.trim();
    if (val.length < 4) continue;
    const escaped = val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (hasAffirmativeTerm(text, new RegExp(`\\b${escaped}\\b`, "i"))) {
      findings.push({
        kind: isExplicitOverride ? "explicit_override" : "hard_contradiction",
        topic: normalizeCanonicalDecisionTopic(rej.topic),
        existingValue: `Rejected: ${val}`,
        incomingValue: text.slice(0, 240),
        explanation: isExplicitOverride
          ? `Creator explicitly requested revisiting previously rejected direction '${val}'.`
          : `Request reintroduces previously rejected element '${val}' without confirming an override.`,
        ...(isExplicitOverride
          ? {}
          : {
              clarifyingQuestion: `Earlier you asked to avoid "${val}". Would you like to override that exclusion now, or adjust the idea to leave it out?`,
            }),
      });
    }
  }

  for (const excl of [
    ...exclusions,
    ...creatorPreferences
      .filter((p) => p.category === "content_boundary")
      .map((p) => p.preference.replace(/^content boundary:\s*/i, "")),
  ]) {
    const cleanTerm = excl
      .toLowerCase()
      .replace(/^(?:no|avoid|without|never include)\s+/i, "")
      .trim();
    if (cleanTerm.length < 3) continue;
    const escaped = cleanTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (
      hasAffirmativeTerm(text, new RegExp(`\\b${escaped}\\b`, "i")) &&
      !findings.some((f) => f.existingValue.toLowerCase().includes(cleanTerm))
    ) {
      findings.push({
        kind: isExplicitOverride ? "explicit_override" : "hard_contradiction",
        topic: "content_boundaries",
        existingValue: `Exclusion: ${excl}`,
        incomingValue: text.slice(0, 240),
        explanation: isExplicitOverride
          ? `Creator explicitly overrode previous content boundary '${excl}'.`
          : `Request conflicts with active exclusion '${excl}'.`,
        ...(isExplicitOverride
          ? {}
          : {
              clarifyingQuestion: `This touches "${cleanTerm}", which is currently on your exclusion list. Should I lift that exclusion or rework the idea around it?`,
            }),
      });
    }
  }

  // 4. Explicit preference change on established axes
  if (isPreferenceChange) {
    for (const dec of activeDecisions) {
      const topic = normalizeCanonicalDecisionTopic(dec.topic);
      if (
        (topic === "genre" || topic === "tone" || topic === "protagonist" || topic === "setting") &&
        hasAffirmativeTerm(
          text,
          new RegExp(`\\b${topic.replace(/_/g, " ")}\\b|instead of`, "i"),
        )
      ) {
        findings.push({
          kind: "preference_change",
          topic,
          existingValue: dec.value,
          incomingValue: text.slice(0, 240),
          explanation: `Creator updated preference for '${topic}', superseding prior direction '${dec.value}'.`,
        });
      }
    }
  }

  const hardContradictions = findings.filter((f) => f.kind === "hard_contradiction");
  return {
    findings,
    hasHardContradiction: hardContradictions.length > 0,
    clarifyingQuestion: hardContradictions[0]?.clarifyingQuestion ?? null,
  };
}

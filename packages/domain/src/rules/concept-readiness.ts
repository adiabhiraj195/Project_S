import type {
  ConceptNoveltyEvaluation,
  ConceptReadinessEvaluation,
  ConceptReadinessIssue,
  ConstraintComplianceEvaluation,
  CreativeBrief,
  CreativeDecision,
  CreativeQualityEvaluation,
  NarrativeSustainabilityEvaluation,
  StoryConceptArtifact,
} from "@story-engine/contracts";
import type { CreationDecisionEntity } from "../repositories.js";
import {
  evaluateConceptNovelty,
  evaluateConstraintCompliance,
  evaluateCreativeQuality,
  evaluateNarrativeSustainability,
  type PriorSessionSummary,
} from "./concept-quality.js";

const PLACEHOLDER_PATTERN =
  /^(tbd|todo|unknown|unspecified|n\/a|none|placeholder|to be decided|pending|anything|\?+)$/i;

function isMeaningfulText(value: string | undefined, minLength = 8): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (trimmed.length < minLength) return false;
  if (PLACEHOLDER_PATTERN.test(trimmed)) return false;
  return true;
}

function normalizeForMatch(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function containsWholePhrase(haystack: string, needle: string): boolean {
  const cleanNeedle = normalizeForMatch(needle);
  if (cleanNeedle.length < 3) return false;
  const escaped = cleanNeedle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}\\b`, "i").test(haystack);
}

function extractExclusionTerms(constraints: string[], exclusions: string[]): string[] {
  const terms: string[] = [];
  for (const ex of exclusions) {
    const cleaned = ex.trim();
    if (cleaned.length >= 3) terms.push(cleaned);
  }
  for (const c of constraints) {
    const match = /\b(?:no|without|avoid|exclude|never include)\s+([a-z0-9][a-z0-9\s-]{2,40})/i.exec(
      c,
    );
    if (match?.[1]) {
      const phrase = match[1].split(/[.,;!?]/)[0]?.trim();
      if (phrase && phrase.length >= 3) {
        terms.push(phrase);
      }
    }
  }
  return Array.from(new Set(terms.map((t) => t.toLowerCase())));
}

export function evaluateConceptReadiness(params: {
  concept: Partial<StoryConceptArtifact>;
  brief: CreativeBrief;
  decisions?: Array<CreationDecisionEntity | CreativeDecision>;
  conceptRevision?: number;
  priorSessionConcepts?: PriorSessionSummary[];
}): ConceptReadinessEvaluation {
  const {
    concept,
    brief,
    decisions = [],
    conceptRevision,
    priorSessionConcepts = [],
  } = params;
  const blockingIssues: ConceptReadinessIssue[] = [];
  const warnings: string[] = [];
  const strengths: string[] = [];

  // 1. Premise understandability
  if (!isMeaningfulText(concept.premise, 18)) {
    blockingIssues.push({
      topic: "premise",
      reason: "The core story premise is too vague or missing to anchor a coherent concept.",
      questionOrRecommendation:
        "What is the central situation or turning point that drives this story forward?",
    });
  } else {
    strengths.push("Clear core story premise.");
  }

  // 2. Compelling narrative hook (logline / episode1Hook)
  if (!isMeaningfulText(concept.logline, 12) && !isMeaningfulText(concept.episode1Hook, 12)) {
    blockingIssues.push({
      topic: "narrative_hook",
      reason: "The concept lacks a clear narrative hook to draw audiences into the opening scene or chapter.",
      questionOrRecommendation:
        "What immediate anomaly, incident, or dilemma kicks off the opening episode?",
    });
  } else {
    strengths.push("Defined narrative hook for story entry.");
  }

  // 3. Protagonist direction (note: does NOT require character names or detailed bios)
  if (!isMeaningfulText(concept.protagonistHook, 10)) {
    blockingIssues.push({
      topic: "protagonist",
      reason: "Protagonist direction is missing, making it unclear whose perspective anchors the story.",
      questionOrRecommendation:
        "Who is at the center of this story (role, flaw, or motivation — no name required yet)? I'd recommend grounding them directly inside the main conflict.",
    });
  } else {
    strengths.push("Clear protagonist direction without over-specifying unnecessary details.");
  }

  // 4. Central conflict or mystery
  const hasConflict = isMeaningfulText(concept.centralConflict, 10);
  const hasMystery = isMeaningfulText(concept.centralMystery, 10) || isMeaningfulText(brief.centralMystery, 10);
  if (!hasConflict && !hasMystery) {
    blockingIssues.push({
      topic: "central_conflict",
      reason: "Neither a central conflict nor a driving mystery is established yet.",
      questionOrRecommendation:
        "What opposing force, danger, or unanswered question creates sustained tension across episodes?",
    });
  } else {
    strengths.push("Established central conflict or mystery driving momentum.");
  }

  // 5. Genre and tone clarity
  if (!isMeaningfulText(concept.genre, 3)) {
    blockingIssues.push({
      topic: "genre",
      reason: "Genre direction is unspecified.",
      questionOrRecommendation:
        "Which genre best fits the tension you want (for example: psychological mystery, investigative sci-fi, or dark fantasy)?",
    });
  }
  if (!isMeaningfulText(concept.tone, 3)) {
    blockingIssues.push({
      topic: "tone",
      reason: "Story tone is unclear, which affects pacing and voice consistency.",
      questionOrRecommendation:
        "Should the tone lean tense and grounded, eerie and ambiguous, or brisk and adventurous?",
    });
  }
  if (isMeaningfulText(concept.genre, 3) && isMeaningfulText(concept.tone, 3)) {
    strengths.push(`Cohesive genre (${concept.genre}) and tone (${concept.tone}) pairing.`);
  }

  // 6. Larger story / series narrative potential
  const combinedNarrativeText = [
    concept.premise,
    concept.settingHook,
    concept.protagonistHook,
    concept.centralConflict,
    concept.centralMystery,
    concept.episode1Hook,
    concept.narrativePotential,
  ]
    .filter(Boolean)
    .join(" ");
  if (combinedNarrativeText.trim().split(/\s+/).length < 18) {
    warnings.push(
      "The concept is fairly brief; expanding the stakes or longer-term narrative tension could strengthen multi-episode potential.",
    );
  } else {
    strengths.push("Sufficient narrative scope for multi-episode expansion.");
  }

  // 7. High-impact contradictions & rejected decisions check
  const activeApprovedOrEstablished = decisions.filter(
    (d) => d.status === "user_approved" || d.status === "user_established",
  );
  const rejectedDecisions = decisions.filter((d) => d.status === "user_rejected");
  const unresolvedDecisions = decisions.filter((d) => d.status === "needs_clarification");

  const searchableConceptText = normalizeForMatch(
    [
      concept.title,
      concept.logline,
      concept.premise,
      concept.genre,
      concept.tone,
      concept.settingHook,
      concept.protagonistHook,
      concept.centralConflict,
      concept.centralMystery,
      concept.episode1Hook,
    ]
      .filter(Boolean)
      .join(" "),
  );

  for (const rejected of rejectedDecisions) {
    const isAlsoEstablished = activeApprovedOrEstablished.some(
      (a) =>
        normalizeForMatch(a.topic) === normalizeForMatch(rejected.topic) &&
        normalizeForMatch(a.value) === normalizeForMatch(rejected.value),
    );
    if (isAlsoEstablished) continue;

    if (containsWholePhrase(searchableConceptText, rejected.value)) {
      blockingIssues.push({
        topic: rejected.topic,
        reason: `The concept still includes '${rejected.value}', which you previously rejected for ${rejected.topic}.`,
        questionOrRecommendation: `Should I replace '${rejected.value}' with a different direction for ${rejected.topic}?`,
      });
    }
  }

  // 8. User constraints & exclusions check
  const exclusionTerms = extractExclusionTerms(
    brief.userConstraints,
    concept.contentBoundaries?.exclusions ?? brief.contentBoundaries.exclusions,
  );
  for (const term of exclusionTerms) {
    if (containsWholePhrase(searchableConceptText, term)) {
      // Skip if the mention itself is explicitly negated ("no <term>" / "without <term>")
      const negated = new RegExp(`\\b(?:no|without|avoid|free of)\\s+${term}\\b`, "i").test(
        searchableConceptText,
      );
      if (!negated) {
        blockingIssues.push({
          topic: "user_constraints",
          reason: `The concept appears to include '${term}', which conflicts with your content exclusions/constraints.`,
          questionOrRecommendation: `I should remove '${term}' to honor your stated constraint.`,
        });
      }
    }
  }

  // 9. Critical unresolved creative decisions
  for (const unresolved of unresolvedDecisions) {
    blockingIssues.push({
      topic: unresolved.topic,
      reason: `Creative decision '${unresolved.topic}' still needs clarification (${unresolved.value}).`,
      questionOrRecommendation:
        unresolved.rationale ||
        `How would you like to resolve '${unresolved.topic}' before locking the concept?`,
    });
  }

  // Cross-field contradiction heuristics (e.g., light/cozy tone vs horror/grimdark premise or G-rating vs intense gore)
  const toneLower = (concept.tone ?? "").toLowerCase();
  const genreLower = (concept.genre ?? "").toLowerCase();
  if (
    (toneLower.includes("cozy") || toneLower.includes("lighthearted")) &&
    (searchableConceptText.includes("brutal") || searchableConceptText.includes("sadistic"))
  ) {
    warnings.push(
      "There may be a tonal tension between a cozy/lighthearted tone and darker violent elements.",
    );
  }
  if (
    (concept.contentBoundaries?.ageRating ?? "").toUpperCase() === "G" &&
    (genreLower.includes("horror") || toneLower.includes("grimdark"))
  ) {
    blockingIssues.push({
      topic: "tone_boundaries",
      reason: "A G age rating contradicts a horror/grimdark genre or tone.",
      questionOrRecommendation:
        "Should we raise the age rating (e.g., PG-13 or TV-14) or soften the horror elements?",
    });
  }

  // Informative readiness score (never used as the sole gate!)
  let score = 100;
  score -= blockingIssues.length * 22;
  score -= warnings.length * 7;
  const readinessScore = Math.max(0, Math.min(100, score));

  const isReady = blockingIssues.length === 0;
  const hasRevisionBlocker = blockingIssues.some(
    (b) => b.topic === "user_constraints" || b.reason.includes("previously rejected"),
  );

  // Separate structural readiness from novelty, creative quality, constraint compliance, and sustainability.
  const noveltyEvaluation: ConceptNoveltyEvaluation = evaluateConceptNovelty({
    concept,
    priorSessionConcepts,
  });
  const creativeQuality: CreativeQualityEvaluation = evaluateCreativeQuality({
    concept,
    novelty: noveltyEvaluation,
  });
  const narrativeSustainability: NarrativeSustainabilityEvaluation = evaluateNarrativeSustainability({
    concept,
    brief,
  });
  let constraintCompliance: ConstraintComplianceEvaluation | undefined;
  if (
    typeof concept.title === "string" &&
    typeof concept.logline === "string" &&
    typeof concept.premise === "string" &&
    typeof concept.genre === "string" &&
    typeof concept.tone === "string" &&
    typeof concept.settingHook === "string" &&
    typeof concept.protagonistHook === "string" &&
    typeof concept.centralConflict === "string" &&
    typeof concept.episode1Hook === "string" &&
    concept.contentBoundaries
  ) {
    constraintCompliance = evaluateConstraintCompliance({
      concept: concept as StoryConceptArtifact,
      brief,
      decisions,
    });
  }

  return {
    isReady,
    readinessScore,
    blockingIssues,
    warnings,
    strengths,
    recommendedNextAction: isReady
      ? "present_concept_review"
      : hasRevisionBlocker
        ? "revise_concept"
        : "ask_question",
    evaluatedAt: new Date().toISOString(),
    ...(conceptRevision !== undefined ? { conceptRevision } : {}),
    creativeQuality,
    ...(constraintCompliance ? { constraintCompliance } : {}),
    noveltyEvaluation,
    narrativeSustainability,
  };
}

export function mergeConceptReadinessEvaluations(
  deterministic: ConceptReadinessEvaluation,
  llmEvaluation?: Partial<ConceptReadinessEvaluation> | null,
): ConceptReadinessEvaluation {
  if (!llmEvaluation) return deterministic;

  const mergedBlockers = [...deterministic.blockingIssues];
  for (const issue of llmEvaluation.blockingIssues ?? []) {
    const topicLower = issue.topic.toLowerCase();
    // Do NOT allow LLM evaluator to block on missing character names, world rules, or undecided production decisions
    if (
      /character name|protagonist name|naming|exact location|world rule|magic system|lore detail|target format|output format|episode duration|episode count|age rating|target audience|medium/i.test(
        `${issue.topic} ${issue.reason}`,
      )
    ) {
      continue;
    }
    if (!mergedBlockers.some((b) => b.topic.toLowerCase() === topicLower)) {
      mergedBlockers.push(issue);
    }
  }

  const mergedWarnings = Array.from(
    new Set([...deterministic.warnings, ...(llmEvaluation.warnings ?? [])]),
  ).slice(0, 6);
  const mergedStrengths = Array.from(
    new Set([...deterministic.strengths, ...(llmEvaluation.strengths ?? [])]),
  ).slice(0, 6);

  const isReady = mergedBlockers.length === 0;
  const score =
    llmEvaluation.readinessScore !== undefined && deterministic.readinessScore !== undefined
      ? Math.round((deterministic.readinessScore + llmEvaluation.readinessScore) / 2)
      : deterministic.readinessScore;

  return {
    isReady,
    ...(score !== undefined ? { readinessScore: score } : {}),
    blockingIssues: mergedBlockers,
    warnings: mergedWarnings,
    strengths: mergedStrengths,
    recommendedNextAction: isReady
      ? "present_concept_review"
      : (llmEvaluation.recommendedNextAction ?? deterministic.recommendedNextAction),
    evaluatedAt: deterministic.evaluatedAt ?? new Date().toISOString(),
    ...(deterministic.conceptRevision !== undefined
      ? { conceptRevision: deterministic.conceptRevision }
      : {}),
    ...(deterministic.consistencyResult ? { consistencyResult: deterministic.consistencyResult } : {}),
    ...(deterministic.creativeQuality ? { creativeQuality: deterministic.creativeQuality } : {}),
    ...(deterministic.constraintCompliance
      ? { constraintCompliance: deterministic.constraintCompliance }
      : {}),
    ...(deterministic.noveltyEvaluation
      ? { noveltyEvaluation: deterministic.noveltyEvaluation }
      : {}),
    ...(deterministic.narrativeSustainability
      ? { narrativeSustainability: deterministic.narrativeSustainability }
      : {}),
  };
}

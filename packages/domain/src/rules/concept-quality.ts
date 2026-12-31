import type {
  ConceptNoveltyEvaluation,
  ConstraintComplianceEvaluation,
  CreativeBrief,
  CreativeDecision,
  CreativeQualityEvaluation,
  CreatorPreference,
  NarrativeSustainabilityEvaluation,
  StoryConceptArtifact,
} from "@story-engine/contracts";
import type { CreationDecisionEntity } from "../repositories.js";
import { validateConceptConsistency } from "./concept-consistency.js";

export interface PriorSessionSummary {
  sessionId?: string;
  title?: string;
  premise?: string;
  genre?: string;
  protagonistHook?: string;
  centralConflict?: string;
}

const GENERIC_PATTERNS: ReadonlyArray<{
  pattern: RegExp;
  label: string;
  opportunity: string;
  recommendation: string;
}> = [
  {
    pattern:
      /\b(secret\s+(?:organization|cabal|syndicate|society|agency)|shadowy\s+(?:organization|council|group)|illuminati)\b/i,
    label: "Relies on a generic secret organization pulling all strings.",
    opportunity: "Replace anonymous shadow groups with identifiable human or institutional self-interest.",
    recommendation:
      "Ground the opposition in specific, conflicting human motives or ordinary bureaucratic pressure rather than a shadowy secret syndicate.",
  },
  {
    pattern:
      /\b(save the (?:entire )?world|fate of humanity hangs|end of the world|apocalyptic extinction|doomsday countdown)\b/i,
    label: "Escalates prematurely to generic apocalyptic/save-the-world stakes.",
    opportunity: "Personal, irreversible human stakes often hit harder than global extinction.",
    recommendation:
      "Anchor the climax on what a single relationship, community, or moral line stands to lose rather than generic world-ending stakes.",
  },
  {
    pattern:
      /\b(chosen one|ancient prophecy foretold|destined savior|bloodline of kings)\b/i,
    label: "Uses a chosen-one or prophecy shortcut for protagonist relevance.",
    opportunity: "Let the protagonist earn relevance through a compromised choice or specific skill.",
    recommendation:
      "Tie the protagonist's involvement to a flawed decision or vulnerable tie rather than inherited destiny.",
  },
  {
    pattern:
      /\b(amnesia assassin|trained sleeper agent|forgets? (?:their|his|her) past life as a killer)\b/i,
    label: "Familiar amnesiac-operative mystery structure.",
    opportunity: "Make the forgotten truth morally complicating rather than merely lethal.",
    recommendation:
      "Ensure any memory gap implicates the protagonist's current loyalties or ethics instead of acting as an action backstory.",
  },
  {
    pattern:
      /\b(dead wife|fridged|avenging (?:his|her) murdered spouse|drinks bourbon alone)\b/i,
    label: "Predictable solitary-investigator grief archetype.",
    opportunity: "Give the protagonist active living entanglements that complicate daily decisions.",
    recommendation:
      "Give the protagonist living relationships and competing present obligations that challenge their tunnel vision.",
  },
  {
    pattern:
      /\b(it was all a simulation|trapped in a dream|twist reveal everyone is dead)\b/i,
    label: "Over-familiar ontological reality-reset twist device.",
    opportunity: "Keep stakes consequential inside the primary reality rules.",
    recommendation:
      "Let consequences stay real within the established story rules rather than negating prior events with a reality-reset twist.",
  },
  {
    pattern:
      /\b(twisted mastermind playing games|cat and mouse game with a genius killer)\b/i,
    label: "Familiar cat-and-mouse mastermind formula.",
    opportunity: "Give the antagonist ordinary constraints, blind spots, or desperation.",
    recommendation:
      "Make the opposing force react imperfectly under pressure so conflict feels dynamic rather than omniscient.",
  },
];

function contentWords(text: string): Set<string> {
  const tokens = text.toLowerCase().match(/[a-z][a-z'-]{4,}/g) ?? [];
  return new Set(tokens);
}

function overlapCount(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const w of a) {
    if (b.has(w)) count += 1;
  }
  return count;
}

export function evaluateConceptNovelty(params: {
  concept: Partial<StoryConceptArtifact>;
  priorSessionConcepts?: PriorSessionSummary[];
  nowIso?: string;
}): ConceptNoveltyEvaluation {
  const { concept, priorSessionConcepts = [], nowIso = new Date().toISOString() } = params;
  const fullText = [
    concept.title,
    concept.logline,
    concept.premise,
    concept.protagonistHook,
    concept.settingHook,
    concept.centralConflict,
    concept.centralMystery,
    concept.stakes,
    concept.episode1Hook,
  ]
    .filter(Boolean)
    .join(" ");

  const familiarPatterns: string[] = [];
  const opportunities: string[] = [];
  const recommendations: string[] = [];
  const distinctiveElements: string[] = [];

  for (const check of GENERIC_PATTERNS) {
    if (check.pattern.test(fullText)) {
      familiarPatterns.push(check.label);
      opportunities.push(check.opportunity);
      recommendations.push(check.recommendation);
    }
  }

  // Detect positive originality markers (editorial signal, zero word blacklists)
  const premiseLen = (concept.premise ?? "").trim().split(/\s+/).filter(Boolean).length;
  const conflictLen = (concept.centralConflict ?? "").trim().split(/\s+/).filter(Boolean).length;
  if (premiseLen >= 18 && conflictLen >= 10) {
    distinctiveElements.push("Specific causal premise paired with concrete opposition.");
  }
  if (concept.subgenres && concept.subgenres.length >= 1) {
    distinctiveElements.push(
      `Focused genre-tone framing (${concept.genre ?? "story"}${concept.subgenres.length ? ` / ${concept.subgenres.join(", ")}` : ""}).`,
    );
  }
  if (
    concept.protagonistHook &&
    /\b(conflict|torn|hiding|owes|compromised|debt|guilt|ordinary|civic|translator|inspector|mediator|archivist)\b/i.test(
      concept.protagonistHook,
    )
  ) {
    distinctiveElements.push("Protagonist carries an active moral or role-specific vulnerability.");
  }
  if (concept.stakes && !/^(high stakes|everything|tbd|none)$/i.test(concept.stakes.trim())) {
    distinctiveElements.push("Stakes articulate specific human or relational consequences.");
  }

  // Check repetition across user's previous sessions (if supplied)
  const repeatedUserSessionPatterns: string[] = [];
  const currentTokens = contentWords(fullText);
  for (const prev of priorSessionConcepts) {
    const prevText = [
      prev.premise,
      prev.protagonistHook,
      prev.centralConflict,
    ]
      .filter(Boolean)
      .join(" ");
    if (!prevText.trim()) continue;
    const prevTokens = contentWords(prevText);
    const shared = overlapCount(currentTokens, prevTokens);
    const minSize = Math.max(1, Math.min(currentTokens.size, prevTokens.size));
    if (shared >= 6 && shared / minSize >= 0.45) {
      const label = prev.title
        ? `Shares substantial premise/conflict DNA with earlier project "${prev.title}".`
        : "Closely mirrors character/conflict framing from an earlier project in your history.";
      repeatedUserSessionPatterns.push(label);
      recommendations.push(
        `Differentiate the protagonist's core dilemma or central pressure from "${prev.title ?? "your earlier project"}" so this story stands on fresh dramatic ground.`,
      );
    }
  }

  if (distinctiveElements.length === 0 && familiarPatterns.length === 0) {
    opportunities.push(
      "Sharpen the ironic contradiction between what the setting promises and what threatens the protagonist personally.",
    );
    recommendations.push(
      "Give the protagonist a specific personal disadvantage that makes this premise uniquely hard for them.",
    );
  }

  let distinctivenessScore = 76;
  distinctivenessScore += Math.min(18, distinctiveElements.length * 5);
  distinctivenessScore -= familiarPatterns.length * 14;
  distinctivenessScore -= repeatedUserSessionPatterns.length * 15;
  distinctivenessScore = Math.max(10, Math.min(98, distinctivenessScore));

  return {
    distinctivenessScore,
    familiarPatterns: Array.from(new Set(familiarPatterns)),
    distinctiveElements: Array.from(new Set(distinctiveElements)),
    opportunities: Array.from(new Set(opportunities)),
    recommendations: Array.from(new Set(recommendations)),
    ...(repeatedUserSessionPatterns.length > 0 ? { repeatedUserSessionPatterns } : {}),
    evaluatedAt: nowIso,
  };
}

export function evaluateCreativeQuality(params: {
  concept: Partial<StoryConceptArtifact>;
  novelty?: ConceptNoveltyEvaluation;
}): CreativeQualityEvaluation {
  const { concept, novelty } = params;
  const strengths: string[] = [];
  const weaknesses: string[] = [];

  const loglineLen = (concept.logline ?? "").trim().split(/\s+/).filter(Boolean).length;
  const premiseLen = (concept.premise ?? "").trim().split(/\s+/).filter(Boolean).length;
  let hookStrength = 58;
  if (loglineLen >= 10 && premiseLen >= 16) {
    hookStrength += 18;
    strengths.push("Premise and logline give an immediate dramatic entry point.");
  } else {
    hookStrength -= 10;
    weaknesses.push("Opening hook or premise could sharpen its immediate dramatic turn.");
  }
  if (novelty?.familiarPatterns.length) {
    hookStrength -= Math.min(20, novelty.familiarPatterns.length * 10);
  }
  if (novelty?.distinctiveElements.length) {
    hookStrength += Math.min(14, novelty.distinctiveElements.length * 4);
  }

  const protText = (concept.protagonistHook ?? "").trim();
  const protLen = protText.split(/\s+/).filter(Boolean).length;
  let protagonistAgency = 55;
  if (protLen >= 8 && !/\b(passive bystander|simply watches|unspecified)\b/i.test(protText)) {
    protagonistAgency += 22;
    strengths.push("Protagonist role carries active dramatic potential.");
  } else {
    weaknesses.push("Protagonist drive/vulnerability needs sharper specificity.");
  }
  if (
    /\b(forced to|decides|risks|must choose|concealing|fighting|investigat|defend|protect|uncover)\b/i.test(
      `${protText} ${concept.centralConflict ?? ""}`,
    )
  ) {
    protagonistAgency += 12;
  }

  const conflictText = (concept.centralConflict ?? "").trim();
  const stakesText = (concept.stakes ?? "").trim();
  let conflictSpecificity = 54;
  if (conflictText.split(/\s+/).filter(Boolean).length >= 9) {
    conflictSpecificity += 18;
    strengths.push("Central conflict defines clear dramatic opposition.");
  } else {
    weaknesses.push("Central conflict feels general; specify the active opposing pressure.");
  }
  if (
    stakesText.split(/\s+/).filter(Boolean).length >= 6 &&
    !/^(high stakes|tbd|none|everything)$/i.test(stakesText)
  ) {
    conflictSpecificity += 16;
  } else {
    weaknesses.push("Clarify concrete personal stakes for the protagonist.");
  }

  const themesCount = (concept.themes ?? []).filter((t) => t.trim().length > 0).length;
  let thematicCoherence = 62;
  if (themesCount >= 1 && concept.genre && concept.tone) {
    thematicCoherence += 20;
  } else {
    weaknesses.push("Connect explicit themes directly to the central conflict.");
  }
  if (novelty && novelty.familiarPatterns.length > 0) {
    thematicCoherence -= Math.min(15, novelty.familiarPatterns.length * 8);
  }

  const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)));
  const finalHook = clamp(hookStrength);
  const finalAgency = clamp(protagonistAgency);
  const finalConflict = clamp(conflictSpecificity);
  const finalTheme = clamp(thematicCoherence);
  const overallScore = clamp((finalHook + finalAgency + finalConflict + finalTheme) / 4);

  return {
    hookStrength: finalHook,
    protagonistAgency: finalAgency,
    conflictSpecificity: finalConflict,
    thematicCoherence: finalTheme,
    overallScore,
    strengths: Array.from(new Set(strengths)),
    weaknesses: Array.from(new Set(weaknesses)),
    improvementFocus:
      weaknesses[0] ?? novelty?.recommendations[0] ?? null,
  };
}

export function evaluateConstraintCompliance(params: {
  concept: StoryConceptArtifact;
  brief: CreativeBrief;
  decisions?: Array<CreationDecisionEntity | CreativeDecision>;
  creatorPreferences?: CreatorPreference[];
}): ConstraintComplianceEvaluation {
  const { concept, brief, decisions = [], creatorPreferences = [] } = params;
  const consistency = validateConceptConsistency({
    concept,
    decisions,
    creatorPreferences,
    briefSummary: brief,
  });

  const violations = consistency.issues
    .filter((issue) => issue.severity === "error")
    .map((issue) => issue.explanation);

  const honoredConstraints: string[] = [];
  for (const dec of decisions) {
    if (dec.status === "user_established" || dec.status === "user_approved") {
      honoredConstraints.push(`${dec.topic}: ${dec.value}`);
    }
  }
  for (const excl of concept.contentBoundaries.exclusions) {
    honoredConstraints.push(`Exclusion respected: ${excl}`);
  }
  if (concept.targetFormat === null && brief.requestedFormat === null) {
    honoredConstraints.push("Kept production format undecided (format-neutral).");
  }

  return {
    compliant: violations.length === 0,
    violations,
    honoredConstraints: Array.from(new Set(honoredConstraints)).slice(0, 12),
  };
}

export function evaluateNarrativeSustainability(params: {
  concept: Partial<StoryConceptArtifact>;
  brief: CreativeBrief;
}): NarrativeSustainabilityEvaluation {
  const { concept, brief } = params;
  const epCount = concept.targetEpisodeCount ?? brief.targetEpisodeCount;
  const text = [
    concept.premise,
    concept.settingHook,
    concept.centralConflict,
    concept.centralMystery,
    concept.narrativePotential,
    concept.episode1Hook,
  ]
    .filter(Boolean)
    .join(" ");
  const lower = text.toLowerCase();

  const standaloneSignals =
    /\b(one-night|single night|chamber piece|one evening|short film|standalone|closed loop|single mission|self-contained|90 minutes|before sunrise|locked room for one night)\b/i.test(
      lower,
    ) || epCount === 1;

  const ongoingEngineSignals =
    /\b(each case|every episode|network|syndicate|factions|borderlands|seasons?|recurring|ongoing|expanding frontier|case-of-the-week|archives? of|ledger|jurisdictions?)\b/i.test(
      lower,
    ) ||
    (typeof epCount === "number" && epCount >= 6);

  const closedMysterySignals =
    Boolean(concept.centralMystery && concept.centralMystery.trim().length > 15) &&
    !ongoingEngineSignals;

  let fit: NarrativeSustainabilityEvaluation["fit"] = "undetermined";
  let storyEngineStrength: NarrativeSustainabilityEvaluation["storyEngineStrength"] = "moderate";
  let rationale: string;
  const seriesExpansionPaths: string[] = [];
  let standaloneClosureNotes: string | undefined;

  if (standaloneSignals && !ongoingEngineSignals) {
    fit = "standalone";
    storyEngineStrength = "moderate";
    rationale =
      "This premise draws power from a tight, self-contained pressure cooker rather than endless serialization; a standalone arc avoids padding.";
    standaloneClosureNotes =
      "Resolve the immediate personal dilemma cleanly without forcing cliffhangers.";
  } else if (ongoingEngineSignals) {
    fit = "continuing_series";
    storyEngineStrength = "strong";
    rationale =
      "The setting and central tension establish an evolving story engine capable of sustaining multiple interlocking episodes cleanly.";
    seriesExpansionPaths.push(
      "Deepen shifting alliances and consequences after Episode 1 resolves only the opening pressure.",
      "Escalate antagonistic pressure across interconnected cases, locations, or moral compromises.",
    );
  } else if (closedMysterySignals || (typeof epCount === "number" && epCount >= 3 && epCount <= 10)) {
    fit = "limited_series";
    storyEngineStrength = "strong";
    rationale =
      "A focused multi-part mystery or finite escalating conflict suits a tight limited series with a clear investigative or dramatic endpoint.";
    seriesExpansionPaths.push(
      "Structure key revelations across early, midpoint, and climax turns toward a decisive resolution.",
    );
    standaloneClosureNotes = "Could alternatively compress into a feature-length standalone if tightly focused on one confrontation.";
  } else {
    fit = "limited_series";
    storyEngineStrength = (concept.centralConflict ?? "").length > 35 ? "moderate" : "thin";
    rationale =
      "The core dramatic premise works well as a contained limited run unless an ongoing secondary conflict engine is introduced.";
    seriesExpansionPaths.push(
      "Consider adding a recurring systemic tension or evolving ensemble dynamic if aiming for multi-season continuation.",
    );
  }

  return {
    fit,
    rationale,
    storyEngineStrength,
    seriesExpansionPaths,
    ...(standaloneClosureNotes ? { standaloneClosureNotes } : {}),
  };
}

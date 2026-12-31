import type {
  ConceptConsistencyIssue,
  ConceptConsistencyResult,
  CreativeBrief,
  CreativeDecision,
  CreatorPreference,
  StoryConceptArtifact,
} from "@story-engine/contracts";
import type { CreationDecisionEntity } from "../repositories.js";
import { normalizeCanonicalDecisionTopic } from "./creation-state-machine.js";

export interface ConceptConsistencyCheckInput {
  concept: StoryConceptArtifact;
  conceptRevision?: number;
  decisions?: Array<CreationDecisionEntity | CreativeDecision>;
  creatorPreferences?: CreatorPreference[];
  briefSummary?: CreativeBrief | null;
  rejectedDirections?: string[];
  previousConcept?: StoryConceptArtifact | null;
  supersededDecisions?: Array<CreationDecisionEntity | CreativeDecision>;
  nowIso?: string;
}

const STOPWORDS = new Set([
  "about",
  "after",
  "against",
  "along",
  "among",
  "around",
  "because",
  "before",
  "behind",
  "being",
  "between",
  "beyond",
  "central",
  "character",
  "characters",
  "city",
  "conflict",
  "could",
  "dark",
  "discover",
  "discovers",
  "drama",
  "driven",
  "during",
  "earth",
  "elements",
  "entire",
  "episode",
  "every",
  "family",
  "first",
  "force",
  "forced",
  "forces",
  "former",
  "from",
  "future",
  "genre",
  "great",
  "ground",
  "grounded",
  "hidden",
  "human",
  "inside",
  "into",
  "keeps",
  "large",
  "later",
  "lives",
  "living",
  "local",
  "main",
  "modern",
  "more",
  "most",
  "must",
  "mystery",
  "named",
  "narrative",
  "never",
  "night",
  "only",
  "order",
  "other",
  "outside",
  "people",
  "person",
  "personal",
  "place",
  "plot",
  "power",
  "powers",
  "premise",
  "protect",
  "protagonist",
  "public",
  "real",
  "reason",
  "return",
  "returns",
  "reveal",
  "reveals",
  "secret",
  "secrets",
  "series",
  "setting",
  "several",
  "should",
  "small",
  "someone",
  "something",
  "stakes",
  "state",
  "story",
  "strange",
  "street",
  "strong",
  "struggle",
  "system",
  "their",
  "there",
  "these",
  "things",
  "this",
  "those",
  "though",
  "three",
  "through",
  "thriller",
  "title",
  "today",
  "together",
  "truth",
  "uncover",
  "uncovers",
  "under",
  "until",
  "where",
  "which",
  "while",
  "whole",
  "whose",
  "woman",
  "world",
  "would",
  "young",
]);

const ROLE_GROUPS: ReadonlyArray<{ group: string; terms: string[] }> = [
  {
    group: "law_enforcement",
    terms: ["detective", "inspector", "police officer", "cop", "sheriff", "deputy"],
  },
  {
    group: "journalism",
    terms: ["journalist", "reporter", "correspondent", "columnist", "news anchor"],
  },
  {
    group: "medical",
    terms: ["doctor", "surgeon", "physician", "paramedic", "nurse", "therapist", "psychiatrist"],
  },
  {
    group: "legal",
    terms: ["lawyer", "attorney", "prosecutor", "public defender", "judge", "barrister"],
  },
  {
    group: "criminal",
    terms: ["thief", "smuggler", "assassin", "burglar", "con artist", "hitman", "pickpocket"],
  },
  {
    group: "academic",
    terms: ["professor", "historian", "archivist", "librarian", "archaeologist"],
  },
  {
    group: "military",
    terms: ["soldier", "marine", "general", "mercenary", "commander", "sniper"],
  },
  {
    group: "clergy",
    terms: ["priest", "monk", "nun", "rabbi", "imam", "cleric"],
  },
  {
    group: "maritime",
    terms: ["sailor", "captain", "pirate", "fisherman", "coast guard"],
  },
  {
    group: "aviation_space",
    terms: ["astronaut", "cosmonaut", "fighter pilot"],
  },
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isNegatedOccurrence(text: string, term: string): boolean {
  const escaped = escapeRegex(term.trim());
  if (!escaped) return false;
  const fullMatchRegex = new RegExp(`\\b${escaped}\\b`, "gi");
  const negatedRegex = new RegExp(
    `\\b(?:no|not|never|without|avoid|avoids|avoiding|excluding|exclude|free of|lacks|lacking|devoid of|zero)\\s+(?:\\w+\\s+){0,3}${escaped}\\b`,
    "i",
  );
  let match: RegExpExecArray | null;
  let foundAny = false;
  while ((match = fullMatchRegex.exec(text)) !== null) {
    foundAny = true;
    const windowStart = Math.max(0, match.index - 45);
    const snippet = text.slice(windowStart, match.index + match[0].length + 5);
    if (!negatedRegex.test(snippet)) {
      return false; // At least one affirmative occurrence exists.
    }
  }
  return foundAny;
}

function containsAffirmatively(text: string, term: string): boolean {
  const trimmed = term.trim();
  if (trimmed.length < 3) return false;
  const regex = new RegExp(`\\b${escapeRegex(trimmed)}\\b`, "i");
  if (!regex.test(text)) return false;
  return !isNegatedOccurrence(text, trimmed);
}

function extractDistinctiveTokens(value: string): string[] {
  const matches = value.toLowerCase().match(/[a-z][a-z'-]{3,}/g) ?? [];
  return Array.from(
    new Set(
      matches.filter((token) => token.length >= 5 && !STOPWORDS.has(token)),
    ),
  );
}

function extractExclusionTerms(rawExclusion: string): string[] {
  const stripped = rawExclusion
    .toLowerCase()
    .replace(/^content boundary:\s*/i, "")
    .replace(/^(?:no|avoid|without|never include|exclude|skip|ban)\s+/i, "")
    .replace(/^(?:gratuitous|excessive|explicit|any)\s+/i, "")
    .trim();
  if (!stripped || stripped.length < 3) return [];
  const parts = stripped
    .split(/,|\/|\band\b|\bor\b/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 3);
  return parts.length > 0 ? parts : [stripped];
}

function conceptTextFields(concept: StoryConceptArtifact): Array<{ field: string; text: string }> {
  return [
    { field: "title", text: concept.title },
    { field: "logline", text: concept.logline },
    { field: "premise", text: concept.premise },
    { field: "genre", text: concept.genre },
    { field: "subgenres", text: concept.subgenres.join(" ") },
    { field: "tone", text: concept.tone },
    { field: "protagonistHook", text: concept.protagonistHook },
    { field: "settingHook", text: concept.settingHook },
    { field: "centralConflict", text: concept.centralConflict },
    { field: "centralMystery", text: concept.centralMystery ?? "" },
    { field: "stakes", text: concept.stakes ?? "" },
    { field: "themes", text: concept.themes.join(" ") },
    { field: "episode1Hook", text: concept.episode1Hook },
  ].filter((entry) => entry.text.trim().length > 0);
}

function findRoleTerms(text: string): Array<{ group: string; term: string }> {
  const lower = text.toLowerCase();
  const hits: Array<{ group: string; term: string }> = [];
  for (const roleGroup of ROLE_GROUPS) {
    for (const term of roleGroup.terms) {
      if (new RegExp(`\\b${escapeRegex(term)}s?\\b`, "i").test(lower)) {
        hits.push({ group: roleGroup.group, term });
      }
    }
  }
  return hits;
}

function tokensOverlapRatio(a: string, b: string): number {
  const aTokens = extractDistinctiveTokens(a);
  const bTokens = new Set(extractDistinctiveTokens(b));
  if (aTokens.length === 0 || bTokens.size === 0) return 1;
  let shared = 0;
  for (const t of aTokens) {
    if (bTokens.has(t)) shared += 1;
  }
  return shared / Math.max(aTokens.length, bTokens.size);
}

const CONCEPT_FIELD_BY_CANONICAL_TOPIC: Partial<Record<string, keyof StoryConceptArtifact>> = {
  working_title: "title",
  logline: "logline",
  premise: "premise",
  genre: "genre",
  tone: "tone",
  protagonist: "protagonistHook",
  setting: "settingHook",
  central_conflict: "centralConflict",
  central_mystery: "centralMystery",
  stakes: "stakes",
};

export function validateConceptConsistency(
  input: ConceptConsistencyCheckInput,
): ConceptConsistencyResult {
  const {
    concept,
    conceptRevision,
    decisions = [],
    creatorPreferences = [],
    briefSummary = null,
    rejectedDirections = [],
    previousConcept = null,
    supersededDecisions = [],
    nowIso = new Date().toISOString(),
  } = input;

  const issues: ConceptConsistencyIssue[] = [];
  const seenIssueKeys = new Set<string>();
  const addIssue = (issue: ConceptConsistencyIssue) => {
    const key = `${issue.code}:${issue.fields.join(",")}:${issue.explanation.slice(0, 80)}`;
    if (!seenIssueKeys.has(key)) {
      seenIssueKeys.add(key);
      issues.push(issue);
    }
  };

  const fields = conceptTextFields(concept);
  const activeDecisions = decisions.filter(
    (d) => d.status !== "superseded" && d.status !== "user_rejected",
  );
  const allSuperseded = [
    ...decisions.filter((d) => d.status === "superseded"),
    ...supersededDecisions,
  ];
  const activeByCanonicalTopic = new Map<string, CreationDecisionEntity | CreativeDecision>();
  for (const dec of activeDecisions) {
    activeByCanonicalTopic.set(normalizeCanonicalDecisionTopic(dec.topic), dec);
  }

  // 1. Protagonist consistency across protagonistHook, premise, logline, centralConflict, episode1Hook
  const protagonistRoles = findRoleTerms(concept.protagonistHook);
  const protagonistGroups = new Set(protagonistRoles.map((r) => r.group));
  const narrativeFields = [
    { field: "logline", text: concept.logline },
    { field: "premise", text: concept.premise },
    { field: "centralConflict", text: concept.centralConflict },
    { field: "episode1Hook", text: concept.episode1Hook },
  ];

  // Check protagonist role remnants from previousConcept or superseded protagonist decisions
  const priorProtagonistTexts = [
    ...(previousConcept?.protagonistHook ? [previousConcept.protagonistHook] : []),
    ...allSuperseded
      .filter((d) => normalizeCanonicalDecisionTopic(d.topic) === "protagonist")
      .map((d) => d.value),
  ];
  for (const priorProt of priorProtagonistTexts) {
    const priorRoles = findRoleTerms(priorProt);
    for (const priorRole of priorRoles) {
      const stillInProtagonist = new RegExp(`\\b${escapeRegex(priorRole.term)}s?\\b`, "i").test(
        concept.protagonistHook,
      );
      if (stillInProtagonist) continue;
      for (const nf of narrativeFields) {
        if (containsAffirmatively(nf.text, priorRole.term)) {
          addIssue({
            code: "PROTAGONIST_ROLE_REMNANT",
            severity: "error",
            fields: ["protagonistHook", nf.field],
            explanation: `'${nf.field}' still refers to obsolete protagonist role '${priorRole.term}' after the protagonist changed to '${concept.protagonistHook}'.`,
            suggestedResolution: `Update '${nf.field}' so the protagonist aligns with '${concept.protagonistHook}'.`,
          });
        }
      }
    }
  }

  // Also check explicit protagonist framing in logline/episode1Hook/premise against protagonistHook
  if (protagonistGroups.size > 0) {
    for (const nf of narrativeFields) {
      const text = nf.text;
      for (const roleGroup of ROLE_GROUPS) {
        if (protagonistGroups.has(roleGroup.group)) continue;
        for (const term of roleGroup.terms) {
          const subjectPattern = new RegExp(
            `(?:^|(?:follows|about|centers on|features|a story of|turns on|when)\\s+)(?:a|an|the)\\s+(?:[a-z]+\\s+){0,2}${escapeRegex(term)}\\s+(?:who|must|tries|fights|investigates|discovers|is forced)`,
            "i",
          );
          if (subjectPattern.test(text) && !containsAffirmatively(concept.protagonistHook, term)) {
            addIssue({
              code: "PROTAGONIST_ROLE_MISMATCH",
              severity: "error",
              fields: ["protagonistHook", nf.field],
              explanation: `'${nf.field}' frames the lead as a '${term}', which conflicts with protagonist '${concept.protagonistHook}'.`,
              suggestedResolution: `Align the protagonist's profession/identity across '${nf.field}' and 'protagonistHook'.`,
            });
          }
        }
      }
    }
  }

  // 2. Genre & subgenre compatibility with premise & setting
  const combinedGenreText = `${concept.genre} ${concept.subgenres.join(" ")}`.toLowerCase();
  const premiseAndSetting = `${concept.premise} ${concept.settingHook} ${concept.logline}`.toLowerCase();

  const isExplicitBlend =
    /\b(urban fantasy|science fantasy|steampunk|alternate history|genre[- ]blend|hybrid|crossover|time travel|paranormal)\b/i.test(
      `${combinedGenreText} ${premiseAndSetting}`,
    );

  if (
    /\b(historical|period piece|historical realism)\b/i.test(combinedGenreText) &&
    !isExplicitBlend &&
    /\b(starship|intergalactic|hyperdrive|spaceship|mars colony|cybernetic android)\b/i.test(
      premiseAndSetting,
    )
  ) {
    addIssue({
      code: "GENRE_SETTING_INCOMPATIBILITY",
      severity: "error",
      fields: ["genre", "settingHook", "premise"],
      explanation: `Genre '${concept.genre}' conflicts with futuristic sci-fi elements in premise/setting without an explicit alternate-history or time-travel frame.`,
      suggestedResolution: "Adjust genre/subgenres to sci-fi or alternate history, or ground the setting in the declared historical period.",
    });
  }

  if (
    /\b(hard sci-fi|hard science fiction|grounded realistic|realistic drama)\b/i.test(
      combinedGenreText,
    ) &&
    !isExplicitBlend &&
    /\b(magic wand|wizard|sorcerer|spellcasting|fire-breathing dragon|demon summoning|arcane spell)\b/i.test(
      premiseAndSetting,
    )
  ) {
    addIssue({
      code: "GENRE_PREMISE_INCOMPATIBILITY",
      severity: "error",
      fields: ["genre", "premise", "settingHook"],
      explanation: `Genre '${concept.genre}' contradicts explicit high-fantasy magic elements in the premise or setting.`,
      suggestedResolution: "Either remove high-fantasy magic elements or classify the concept explicitly as science fantasy / fantasy.",
    });
  }

  // 3. Tone vs story direction
  const toneLower = concept.tone.toLowerCase();
  const toneQualifiers = /\b(dark|black|tragic|gritty|bleak|bittersweet|macabre|satir|horror)\b/i.test(
    toneLower,
  );
  const directionText =
    `${concept.premise} ${concept.centralConflict} ${concept.stakes ?? ""} ${concept.episode1Hook}`.toLowerCase();

  if (
    /\b(cozy|whimsical|lighthearted|feel-good|wholesome|cheerful)\b/i.test(toneLower) &&
    !toneQualifiers &&
    /\b(graphic torture|dismemberment|brutal slaughter|nihilistic despair|serial killer mutilat|mass execution)\b/i.test(
      directionText,
    )
  ) {
    addIssue({
      code: "TONE_DIRECTION_CONFLICT",
      severity: "error",
      fields: ["tone", "premise", "centralConflict"],
      explanation: `Tone '${concept.tone}' conflicts directly with extreme violence/bleakness described in the premise or conflict.`,
      suggestedResolution: "Either align the tone (e.g., dark thriller) or soften the violence to match the declared tone.",
    });
  }

  if (
    /\b(grimdark|relentlessly bleak|brutal horror|nihilistic)\b/i.test(toneLower) &&
    /\b(whimsical baking contest|cheerful tea party|harmless misunderstandings|lighthearted romp)\b/i.test(
      directionText,
    )
  ) {
    addIssue({
      code: "TONE_DIRECTION_CONFLICT",
      severity: "error",
      fields: ["tone", "premise"],
      explanation: `Harsh tone '${concept.tone}' contradicts a lighthearted premise.`,
      suggestedResolution: "Reconcile the tone declaration with the emotional register of the premise.",
    });
  }

  // Check high-confidence creator tone preferences against tone
  for (const pref of creatorPreferences) {
    if (pref.category === "tone" && pref.confidence >= 0.85) {
      const prefLower = pref.preference.toLowerCase();
      if (
        prefLower.includes("noir") &&
        /\b(whimsical|slapstick|bubbly|farce)\b/i.test(toneLower)
      ) {
        addIssue({
          code: "PREFERENCE_TONE_CONFLICT",
          severity: "warning",
          fields: ["tone"],
          explanation: `Tone '${concept.tone}' conflicts with established creator preference '${pref.preference}'.`,
          suggestedResolution: "Realign tone with creator preference or confirm an intentional tonal shift.",
        });
      }
    }
  }

  // 4. Central mystery vs central conflict alignment
  if (concept.centralMystery && concept.centralMystery.trim().length > 0) {
    const mysteryLower = concept.centralMystery.toLowerCase();
    const conflictLower = concept.centralConflict.toLowerCase();
    if (
      /\b(no mystery|nothing is hidden|everyone already knows)\b/i.test(conflictLower) &&
      /\b(nobody knows|unsolved|secret|hidden truth|who killed)\b/i.test(mysteryLower)
    ) {
      addIssue({
        code: "MYSTERY_CONFLICT_CONTRADICTION",
        severity: "error",
        fields: ["centralConflict", "centralMystery"],
        explanation: "Central conflict states everything is known openly, while central mystery posits an unsolved secret.",
        suggestedResolution: "Clarify what remains hidden or disputed between centralConflict and centralMystery.",
      });
    }
    if (/^(tbd|none|n\/a|unknown|to be determined)\.?$/i.test(concept.centralMystery.trim())) {
      addIssue({
        code: "MYSTERY_PLACEHOLDER",
        severity: "warning",
        fields: ["centralMystery"],
        explanation: "Central mystery currently contains a placeholder rather than a concrete narrative question.",
        suggestedResolution: "Define a specific central mystery or leave centralMystery undefined for non-mystery stories.",
      });
    }
  }

  // 5. Character motivation vs stakes
  const stakesText = (concept.stakes ?? "").trim();
  const protagonistLower = concept.protagonistHook.toLowerCase();
  if (
    /\b(nothing left to lose|completely indifferent|refuses to care about anything)\b/i.test(
      protagonistLower,
    ) &&
    /\b(risks losing everything she loves|desperate to save|clings to)\b/i.test(
      stakesText.toLowerCase(),
    )
  ) {
    addIssue({
      code: "MOTIVATION_STAKES_CONTRADICTION",
      severity: "error",
      fields: ["protagonistHook", "stakes"],
      explanation: "Protagonist motivation indicates utter detachment ('nothing left to lose'), contradicting deeply attached stakes.",
      suggestedResolution: "Clarify what secretly still compels the protagonist to act, or align stakes with a personal vulnerability.",
    });
  }

  if (
    stakesText.length > 0 &&
    /^(high stakes|the stakes are high|everything is at risk|tbd|none)\.?$/i.test(stakesText)
  ) {
    addIssue({
      code: "GENERIC_STAKES_PLACEHOLDER",
      severity: "warning",
      fields: ["stakes"],
      explanation: "Stakes are too generic to ground what the protagonist stands to lose or gain.",
      suggestedResolution: "Specify personal, relational, or societal consequences tied directly to the protagonist.",
    });
  }

  // 6. Exclusions and content boundaries across all fields
  const rawExclusions = new Set<string>([
    ...concept.contentBoundaries.exclusions,
    ...(briefSummary ? briefSummary.contentBoundaries.exclusions : []),
    ...creatorPreferences
      .filter((p) => p.category === "content_boundary")
      .map((p) => p.preference),
  ]);
  const activeBoundaryDecision = activeByCanonicalTopic.get("content_boundaries");
  if (activeBoundaryDecision) {
    for (const part of activeBoundaryDecision.value.split(",")) {
      if (part.trim()) rawExclusions.add(part.trim());
    }
  }

  for (const rawExcl of rawExclusions) {
    const terms = extractExclusionTerms(rawExcl);
    for (const term of terms) {
      for (const entry of fields) {
        if (entry.field === "themes" && term.length < 4) continue;
        if (containsAffirmatively(entry.text, term)) {
          addIssue({
            code: "EXCLUSION_VIOLATION",
            severity: "error",
            fields: [entry.field, "contentBoundaries"],
            explanation: `Field '${entry.field}' appears to include excluded element '${term}' (from boundary '${rawExcl}').`,
            suggestedResolution: `Remove or rewrite references to '${term}' in '${entry.field}'.`,
          });
        }
      }
    }
  }

  const ageRating = (concept.contentBoundaries.ageRating ?? "").toLowerCase();
  if (/\b(g|pg|kids|children|all ages|family[- ]friendly)\b/i.test(ageRating)) {
    for (const entry of fields) {
      if (
        /\b(graphic gore|decapitation|dismemberment|torture porn|explicit sexual|brutal splatter|eviscerat)\b/i.test(
          entry.text,
        )
      ) {
        addIssue({
          code: "AGE_RATING_VIOLATION",
          severity: "error",
          fields: [entry.field, "contentBoundaries"],
          explanation: `Field '${entry.field}' contains explicit/graphic elements incompatible with age rating '${concept.contentBoundaries.ageRating}'.`,
          suggestedResolution: `Tone down explicit elements in '${entry.field}' or update contentBoundaries.ageRating.`,
        });
      }
    }
  }

  // 7. Rejected directions vs current concept
  const rejectedValues = new Set<string>([
    ...decisions.filter((d) => d.status === "user_rejected").map((d) => d.value),
    ...rejectedDirections,
  ]);
  for (const rej of rejectedValues) {
    const trimmed = rej.trim();
    if (trimmed.length < 4) continue;
    const tokens = extractDistinctiveTokens(trimmed);
    for (const entry of fields) {
      if (containsAffirmatively(entry.text, trimmed)) {
        addIssue({
          code: "REJECTED_DIRECTION_REINTRODUCED",
          severity: "error",
          fields: [entry.field],
          explanation: `Field '${entry.field}' reintroduces rejected creative direction '${trimmed}'.`,
          suggestedResolution: `Remove '${trimmed}' from '${entry.field}' to respect the rejection.`,
        });
      } else if (tokens.length >= 2) {
        const matchedTokens = tokens.filter((t) => containsAffirmatively(entry.text, t));
        if (matchedTokens.length >= Math.min(3, tokens.length) && matchedTokens.length >= 2) {
          addIssue({
            code: "REJECTED_DIRECTION_REINTRODUCED",
            severity: "warning",
            fields: [entry.field],
            explanation: `Field '${entry.field}' closely echoes rejected direction '${trimmed}' (${matchedTokens.join(", ")}).`,
            suggestedResolution: `Verify '${entry.field}' does not reintroduce the rejected element.`,
          });
        }
      }
    }
  }

  // 8. Contradictory world or plot rules inside the concept
  const combinedWorldText = `${concept.premise} ${concept.settingHook} ${concept.centralConflict} ${concept.centralMystery ?? ""} ${concept.episode1Hook} ${concept.logline}`;

  const ruleContradictions: Array<{
    code: string;
    a: RegExp;
    b: RegExp;
    unless?: RegExp;
    explanation: string;
    fields: string[];
  }> = [
    {
      code: "WORLD_RULE_CONTRADICTION_MAGIC",
      a: /\b(magic does not exist|no magic exists|strictly non-magical|devoid of magic|without magic)\b/i,
      b: /\b(casts? (?:a )?spells?|magic academy|wizardry|uses? arcane magic|summons? demons?)\b/i,
      unless: /\b(believed|thought|myth|hidden|banned|illegal)\b/i,
      explanation: "World rules declare magic does not exist while plot/premise depicts active spellcasting or magic.",
      fields: ["settingHook", "premise"],
    },
    {
      code: "WORLD_RULE_CONTRADICTION_ISOLATION",
      a: /\b(no one can leave|inescapable|sealed off forever|completely cut off from the outside|impossible to escape)\b/i,
      b: /\b(flies home every weekend|commutes from the mainland|routine commercial flights|daily ferry back and forth)\b/i,
      explanation: "Setting establishes strict isolation/impossibility of leaving while events describe routine outside travel.",
      fields: ["settingHook", "premise", "episode1Hook"],
    },
    {
      code: "WORLD_RULE_CONTRADICTION_MEMORY",
      a: /\b(all memories are erased every night|total amnesia every dawn|nobody remembers yesterday)\b/i,
      b: /\b(recalls every detail effortlessly for years|unbroken ten-year memory)\b/i,
      explanation: "Premise specifies universal memory erasure while also describing effortless long-term recall.",
      fields: ["premise", "centralConflict"],
    },
    {
      code: "WORLD_RULE_CONTRADICTION_TECH",
      a: /\b(all electronics died|no electricity exists|technology stopped working|strictly pre-industrial)\b/i,
      b: /\b(smartphone|hacks? the cloud server|orbital satellite feed|smartphone app)\b/i,
      unless: /\b(secret|exempt|immune|steampunk|time travel)\b/i,
      explanation: "World rules forbid modern electronics/power while scenes rely on connected digital technology.",
      fields: ["settingHook", "premise", "episode1Hook"],
    },
  ];

  for (const rule of ruleContradictions) {
    if (
      rule.a.test(combinedWorldText) &&
      rule.b.test(combinedWorldText) &&
      (!rule.unless || !rule.unless.test(combinedWorldText))
    ) {
      addIssue({
        code: rule.code,
        severity: "error",
        fields: rule.fields,
        explanation: rule.explanation,
        suggestedResolution: "Reconcile the contradicting world/plot rules or state the exception explicitly.",
      });
    }
  }

  // 9. Unintended remnants of superseded decisions & active decision desync
  for (const sup of allSuperseded) {
    const canonicalTopic = normalizeCanonicalDecisionTopic(sup.topic);
    const active = activeByCanonicalTopic.get(canonicalTopic);
    const mappedField = CONCEPT_FIELD_BY_CANONICAL_TOPIC[canonicalTopic];
    const currentTopicValue =
      active?.value ??
      (mappedField && typeof concept[mappedField] === "string"
        ? concept[mappedField]
        : "");
    if (!currentTopicValue) continue;
    if (sup.value.trim().toLowerCase() === currentTopicValue.trim().toLowerCase()) continue;

    const currentTokens = new Set(extractDistinctiveTokens(currentTopicValue));
    const supTokens = extractDistinctiveTokens(sup.value).filter((t) => !currentTokens.has(t));
    if (supTokens.length === 0) continue;

    // Also inspect role terms inside superseded values (e.g. "detective" vs "journalist")
    const supRoles = findRoleTerms(sup.value).map((r) => r.term);
    const currentLower = currentTopicValue.toLowerCase();
    const obsoleteTerms = Array.from(
      new Set([
        ...supRoles.filter((role) => !new RegExp(`\\b${escapeRegex(role)}\\b`, "i").test(currentLower)),
        ...supTokens.filter((tok) => tok.length >= 6),
      ]),
    );

    if (obsoleteTerms.length === 0) continue;
    const crossFields = fields.filter((f) => f.field !== mappedField);
    for (const term of obsoleteTerms) {
      for (const cf of crossFields) {
        if (containsAffirmatively(cf.text, term)) {
          // Require role match OR multiple distinctive tokens / clear leftover match for non-role tokens
          const isRoleTerm = supRoles.includes(term);
          const countInField = obsoleteTerms.filter((t) => containsAffirmatively(cf.text, t)).length;
          if (isRoleTerm || countInField >= 2) {
            addIssue({
              code: "SUPERSEDED_DECISION_REMNANT",
              severity: "error",
              fields: [cf.field, ...(mappedField ? [mappedField] : [])],
              explanation: `'${cf.field}' retains obsolete element '${term}' from superseded '${canonicalTopic}' decision ('${sup.value}').`,
              suggestedResolution: `Update '${cf.field}' to reflect the current '${canonicalTopic}' direction ('${currentTopicValue}').`,
            });
            break;
          }
        }
      }
    }
  }

  const strictSyncTopics = new Set([
    "genre",
    "tone",
    "protagonist",
    "target_format",
    "age_rating",
    "target_audience",
  ]);
  // Active protected user_approved / user_established decisions vs corresponding categorical concept axes
  for (const [canonicalTopic, active] of activeByCanonicalTopic.entries()) {
    if (active.status !== "user_approved" && active.status !== "user_established") continue;
    if (!strictSyncTopics.has(canonicalTopic)) continue;
    const fieldName = CONCEPT_FIELD_BY_CANONICAL_TOPIC[canonicalTopic];
    if (!fieldName) continue;
    const conceptVal = concept[fieldName];
    if (typeof conceptVal !== "string" || !conceptVal.trim()) continue;
    const activeTrim = active.value.trim().toLowerCase();
    const conceptTrim = conceptVal.trim().toLowerCase();
    if (canonicalTopic === "protagonist") {
      const decRoles = new Set(findRoleTerms(active.value).map((r) => r.group));
      const conRoles = new Set(findRoleTerms(conceptVal).map((r) => r.group));
      const sharesRoleGroup = Array.from(decRoles).some((g) => conRoles.has(g));
      if (sharesRoleGroup) continue;
    }
    if (
      activeTrim !== conceptTrim &&
      !conceptTrim.includes(activeTrim.slice(0, 24)) &&
      !activeTrim.includes(conceptTrim.slice(0, 24)) &&
      tokensOverlapRatio(active.value, conceptVal) < 0.12 &&
      extractDistinctiveTokens(active.value).length >= 1 &&
      extractDistinctiveTokens(conceptVal).length >= 1
    ) {
      addIssue({
        code: "DECISION_CONCEPT_DESYNC",
        severity: "error",
        fields: [fieldName],
        explanation: `Concept field '${fieldName}' diverges from active ${active.status} decision '${canonicalTopic}' ('${active.value}').`,
        suggestedResolution: `Synchronize '${fieldName}' and creative decision '${canonicalTopic}' before finalizing.`,
      });
    }
  }

  const hasError = issues.some((issue) => issue.severity === "error");
  return {
    valid: !hasError,
    ...(conceptRevision !== undefined ? { conceptRevision } : {}),
    issues,
    checkedAt: nowIso,
  };
}

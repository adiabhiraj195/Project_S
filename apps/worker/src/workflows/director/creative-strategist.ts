import { getPromptTemplate, type ChatModelProvider } from "@story-engine/ai";
import type {
  CreativeAlternative,
  CreativeBrief,
  CreativeStrategy,
  DiscoveryAssessment,
  DiscoveryMode,
  DiscoverySignals,
  DiscoveryStatus,
} from "@story-engine/contracts";
import { creativeStrategySchema } from "@story-engine/contracts";
import {
  classifyCreativeConflicts,
  evaluateConceptNovelty,
  evaluateCreativeQuality,
  evaluateNarrativeSustainability,
  type CreationArtifactEntity,
  type CreationDecisionEntity,
} from "@story-engine/domain";
import type { CreativeContextPackage } from "./creative-context-builder.js";

export type StrategistOperation = "discover" | "diverge" | "critique" | "develop" | "evaluate";

const BARE_GENRE_OR_LABEL_RE =
  /^(?:a|an|the)?\s*(?:[a-z-]+\s+){0,3}(?:story|tale|thriller|mystery|drama|comedy|fantasy|sci-fi|science fiction|romance|horror|show|series|movie|concept|idea)[.!?]*$/i;

const GENRE_KEYWORDS_RE =
  /\b(mystery|thriller|sci-fi|science fiction|fantasy|drama|comedy|noir|cyberpunk|horror|western|historical|romance|supernatural|steampunk|crime|espionage|adventure|detective)\b/i;

const TONE_KEYWORDS_RE =
  /\b(dark|gritty|hopeful|cozy|bittersweet|satirical|bleak|tense|slow[- ]burn|whimsical|noir|eerie|claustrophobic|melancholic|suspenseful|philosophical)\b/i;

const SETTING_KEYWORDS_RE =
  /\b(venice|paris|london|tokyo|mars|orbital|submerged|underwater|monastery|space station|1920s|19th[- ]century|victorian|colony|submarine|lighthouse|archive|sanctuary|cathedral|sunken|hospital|prison|island|arctic|desert|bunker|underground|transit|station|academy)\b/i;

const GENERIC_SETTING_RE =
  /\b(a city|the city|a town|some town|a village|somewhere|a modern world|an unnamed)\b/i;

const NARRATIVE_HOOK_CATALYST_RE =
  /\b(uncover|uncovers|discover|discovers|forged|implicat|until|except|secretly|stolen|vanish|vanished|erased|disappeared|resonat|trapped|locked|framed|haunted by\s+(?:his|her|their)\s+own|wakes up|every\s+(?:night|dawn|year)|who killed|missing\s+\w+|before\s+(?:oxygen|time|the tide|dawn)|turns out)\b/i;

const CHARACTER_ROLE_TRAIT_RE =
  /\b(disgraced|reluctant|corrupt|obsessed|exiled|blind|rookie|retired|widowed|compromised|embattled|undercover)\s+[a-z]+\b|\b(?:archivist|keeper|surgeon|smuggler|journalist|detective|inspector|doctor|courier|cartographer|librarian|pilot|chemist|curator)\s+(?:who|forced|auditing|investigating|hiding|trying|searching|fighting|navigating)\b/i;

const TENSION_MARKERS_RE =
  /\b(before|while hiding|against|threatens|hunted by|implicating|betray|cover[- ]up|at the cost of|or lose|versus|vs\.?|rival|blackmail|extort|sabotage|conspiracy)\b/i;

const DRAMATIC_QUESTION_RE =
  /\b(who is behind|who really|what happened to|whether\s+(?:she|he|they)\s+can|can\s+(?:she|he|they)\s+survive|why the|how to stop|truth behind)\b/i;

const OPEN_EXPLORATION_RE =
  /\b(no idea|not sure|don't know where to start|unsure what kind|pitch me|give me\s+(?:\d+\s+|some\s+|a few\s+)?(?:different\s+)?(?:ideas?|possibilities|directions?|options?|concepts?)|surprise me with\s+(?:some|a few|different)|what could we build|help me brainstorm|open exploration)\b/i;

const ALT_TOKEN_STOPWORDS = new Set([
  "about",
  "after",
  "story",
  "protagonist",
  "character",
  "central",
  "conflict",
  "becomes",
  "discovers",
  "uncovers",
  "instead",
  "through",
  "where",
  "which",
  "while",
  "their",
  "would",
  "could",
  "direction",
  "alternative",
  "option",
  "premise",
]);

export interface PremiseRichnessEvaluation {
  isSparseOrGeneric: boolean;
  weakDimensions: string[];
  reason: string;
  discoveryAssessment: DiscoveryAssessment;
}

export function extractDiscoverySignals(input: {
  messageText: string;
  brief: CreativeBrief;
  decisions: CreationDecisionEntity[];
  recentMessagesText?: string;
}): DiscoverySignals {
  const combinedText = [input.messageText, input.recentMessagesText ?? "", input.brief.premise]
    .filter(Boolean)
    .join(" ")
    .trim();
  const isBareGenreStub = BARE_GENRE_OR_LABEL_RE.test(input.messageText.trim()) &&
    !input.brief.protagonistConcept &&
    !input.brief.centralConflict;

  const hasGenre = Boolean(input.brief.genre) || GENRE_KEYWORDS_RE.test(combinedText);
  const hasTone = Boolean(input.brief.tone) || TONE_KEYWORDS_RE.test(combinedText);

  const settingText = `${input.brief.settingSummary} ${combinedText}`.trim();
  const hasGenericOnlySetting = GENERIC_SETTING_RE.test(settingText) && !SETTING_KEYWORDS_RE.test(settingText);
  const hasSetting =
    (Boolean(input.brief.settingSummary && input.brief.settingSummary.trim().length > 15) &&
      !hasGenericOnlySetting) ||
    SETTING_KEYWORDS_RE.test(settingText);

  const protagonistText = `${input.brief.protagonistConcept} ${combinedText}`;
  const hasCharacter =
    Boolean(input.brief.protagonistConcept && input.brief.protagonistConcept.trim().length > 18) ||
    (!isBareGenreStub && CHARACTER_ROLE_TRAIT_RE.test(protagonistText)) ||
    input.decisions.some(
      (d) =>
        d.status !== "superseded" &&
        d.status !== "user_rejected" &&
        d.topic.includes("protagonist") &&
        d.value.length > 15,
    );

  const hasNarrativeHook =
    Boolean(input.brief.narrativeHook && input.brief.narrativeHook.trim().length > 30) ||
    (!isBareGenreStub &&
      (NARRATIVE_HOOK_CATALYST_RE.test(combinedText) ||
        (Boolean(input.brief.premise && input.brief.premise.trim().length > 55) &&
          (Boolean(input.brief.centralConflict) || Boolean(input.brief.protagonistConcept)))));

  const hasCentralTension =
    Boolean(input.brief.centralConflict && input.brief.centralConflict.trim().length > 25) ||
    Boolean(input.brief.stakes && input.brief.stakes.trim().length > 20) ||
    (!isBareGenreStub && TENSION_MARKERS_RE.test(combinedText)) ||
    input.decisions.some(
      (d) =>
        d.status !== "superseded" &&
        d.status !== "user_rejected" &&
        (d.topic.includes("stake") || d.topic.includes("conflict")) &&
        d.value.length > 20,
    );

  const hasDramaticQuestion =
    Boolean(input.brief.centralMystery && input.brief.centralMystery.trim().length > 20) ||
    DRAMATIC_QUESTION_RE.test(combinedText);

  const hasStoryEngine =
    Boolean(input.brief.centralConflict && input.brief.protagonistConcept && hasSetting) ||
    (/\b(each week|repeatedly|every\s+(?:case|episode|day|night)|systematically|expanding|network of|ledgers?)\b/i.test(
      combinedText,
    ) &&
      hasNarrativeHook);

  return {
    hasGenre,
    hasTone,
    hasSetting,
    hasCharacter,
    hasNarrativeHook,
    hasCentralTension,
    hasDramaticQuestion,
    hasStoryEngine,
  };
}

export function evaluateDiscoveryAssessment(input: {
  messageText: string;
  brief: CreativeBrief;
  decisions: CreationDecisionEntity[];
  activeConcept: CreationArtifactEntity | null;
  delegatedToAi: boolean;
  priorAssistantTurnCount: number;
  isOpenExplorationRequest?: boolean;
  recentUserTexts?: string[];
}): DiscoveryAssessment {
  const combinedPriorUser = [...(input.recentUserTexts ?? []), input.messageText]
    .filter(Boolean)
    .join(" ");
  const signals = extractDiscoverySignals({
    messageText: input.messageText,
    brief: input.brief,
    decisions: input.decisions,
    recentMessagesText: combinedPriorUser,
  });

  const conflicts = classifyCreativeConflicts({
    incomingText: input.messageText,
    decisions: input.decisions,
    exclusions: input.brief.contentBoundaries.exclusions,
  });

  if (conflicts.hasHardContradiction) {
    return {
      status: "contradictory",
      mode: "guided_discovery",
      confidence: 0.92,
      signals,
      missingCriticalSignals: ["conflict_resolution"],
      recommendedQuestion: conflicts.clarifyingQuestion,
      summary: "Detected a direct contradiction that should be clarified before generating a full concept.",
    };
  }

  const openExploration =
    input.isOpenExplorationRequest ||
    (OPEN_EXPLORATION_RE.test(input.messageText) && !input.activeConcept && !input.brief.protagonistConcept);

  if (openExploration && !input.activeConcept) {
    return {
      status: "underspecified",
      mode: "open_exploration",
      confidence: 0.9,
      signals,
      missingCriticalSignals: ["narrative_direction", "protagonist", "central_tension"],
      recommendedQuestion: null,
      summary: "Creator requested open-ended story possibilities rather than a single locked concept.",
    };
  }

  if (input.activeConcept) {
    return {
      status: "sufficient",
      mode: "concept_development",
      confidence: 0.95,
      signals,
      missingCriticalSignals: [],
      recommendedQuestion: null,
      summary: "Existing concept is active and ready for targeted critique or development.",
    };
  }

  const hasMeaningfulSeedPrior =
    combinedPriorUser.trim().split(/\s+/).length >= 3 ||
    Boolean(input.brief.premise.trim()) ||
    Boolean(input.brief.genre) ||
    Boolean(input.brief.settingSummary);

  if (input.delegatedToAi && hasMeaningfulSeedPrior) {
    return {
      status: "sufficient",
      mode: "concept_development",
      confidence: 0.9,
      signals,
      missingCriticalSignals: [],
      recommendedQuestion: null,
      summary: "Creator delegated choices on an established spark; ready to synthesize Story Concept.",
    };
  }

  const missingCriticalSignals: string[] = [];
  if (!signals.hasNarrativeHook) missingCriticalSignals.push("narrative_hook");
  if (!signals.hasCentralTension) missingCriticalSignals.push("central_tension");
  if (!signals.hasCharacter) missingCriticalSignals.push("protagonist");
  if (!signals.hasSetting) missingCriticalSignals.push("setting");

  const coreSignalCount = [
    signals.hasCharacter,
    signals.hasNarrativeHook,
    signals.hasCentralTension,
    signals.hasDramaticQuestion,
    signals.hasSetting,
  ].filter(Boolean).length;

  const isBareGenreStub =
    BARE_GENRE_OR_LABEL_RE.test(input.messageText.trim()) &&
    !input.brief.protagonistConcept &&
    !input.brief.centralConflict;

  // Bare genre/tone labels alone NEVER satisfy sufficient concept readiness on Turn 1.
  if (isBareGenreStub || (!signals.hasNarrativeHook && !signals.hasCentralTension && coreSignalCount < 3)) {
    const status: DiscoveryStatus =
      input.priorAssistantTurnCount >= 2 ? "sufficient" : "underspecified";
    const mode: DiscoveryMode =
      status === "sufficient" ? "concept_development" : "guided_discovery";
    const recommendedQuestion = !signals.hasCharacter || !signals.hasNarrativeHook
      ? "What unexpected event disrupts your protagonist's normal life—and what personal risk forces them to act instead of walking away?"
      : "What core opposition or hidden truth keeps escalating if the protagonist doesn't solve it in time?";
    return {
      status,
      mode,
      confidence: status === "sufficient" ? 0.72 : 0.9,
      signals,
      missingCriticalSignals,
      recommendedQuestion: status === "sufficient" ? null : recommendedQuestion,
      summary:
        status === "sufficient"
          ? "Completed initial discovery turns; synthesizing Story Concept while preserving creator's seed."
          : "Premise gives genre/tone direction but needs a specific protagonist dilemma or dramatic tension before drafting.",
    };
  }

  if (coreSignalCount >= 2 && (signals.hasNarrativeHook || signals.hasCentralTension)) {
    return {
      status: "sufficient",
      mode: "concept_development",
      confidence: 0.88,
      signals,
      missingCriticalSignals: [],
      recommendedQuestion: null,
      summary: "Sufficient character, hook, and dramatic tension signals present to craft a distinctive Story Concept.",
    };
  }

  return {
    status: input.priorAssistantTurnCount >= 2 ? "sufficient" : "uncertain",
    mode: input.priorAssistantTurnCount >= 2 ? "concept_development" : "guided_discovery",
    confidence: 0.65,
    signals,
    missingCriticalSignals,
    recommendedQuestion:
      input.priorAssistantTurnCount >= 2
        ? null
        : "What personal dilemma makes your lead character uniquely vulnerable to the central conflict?",
    summary: "Signal density is borderline; one focused question will sharpen the premise before drafting.",
  };
}

export function evaluatePremiseCreativeRichness(input: {
  messageText: string;
  brief: CreativeBrief;
  decisions: CreationDecisionEntity[];
  activeConcept: CreationArtifactEntity | null;
  delegatedToAi: boolean;
  priorAssistantTurnCount: number;
  recentUserTexts?: string[];
}): PremiseRichnessEvaluation {
  const assessment = evaluateDiscoveryAssessment(input);
  const weakDimensions = assessment.missingCriticalSignals.map((sig) =>
    sig === "central_tension" ? "protagonist_personal_stakes" : sig,
  );
  return {
    isSparseOrGeneric: assessment.status !== "sufficient",
    weakDimensions,
    reason: assessment.summary ?? "Evaluated premise creative readiness.",
    discoveryAssessment: assessment,
  };
}

function alternativeTokens(alt: CreativeAlternative): Set<string> {
  const raw = [
    alt.title,
    alt.premise ?? alt.description,
    alt.narrativeDifference ?? alt.narrativeEffect,
    alt.protagonistMotivation ?? "",
    alt.coreConflict ?? "",
  ]
    .join(" ")
    .toLowerCase();
  const matches = raw.match(/[a-z][a-z'-]{3,}/g) ?? [];
  return new Set(matches.filter((t) => !ALT_TOKEN_STOPWORDS.has(t)));
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function validateAlternativeDiversity(params: {
  alternatives: CreativeAlternative[];
  rejectedValues?: string[];
  exclusions?: string[];
  minCount?: number;
}): {
  valid: boolean;
  uniqueAlternatives: CreativeAlternative[];
  reason?: string;
} {
  const { alternatives, rejectedValues = [], exclusions = [], minCount = 2 } = params;
  const forbiddenPhrases = [...rejectedValues, ...exclusions]
    .map((v) =>
      v
        .toLowerCase()
        .replace(/^(?:no|avoid|without|never include)\s+/i, "")
        .trim(),
    )
    .filter((v) => v.length >= 4);

  const uniqueAlternatives: CreativeAlternative[] = [];
  const tokenSets: Array<Set<string>> = [];

  for (const alt of alternatives) {
    if (!alt.title.trim() || !alt.description.trim()) continue;
    const combinedLower = `${alt.title} ${alt.description} ${alt.premise ?? ""} ${alt.coreConflict ?? ""}`.toLowerCase();
    const hitsForbidden = forbiddenPhrases.some((phrase) => combinedLower.includes(phrase));
    if (hitsForbidden) continue;

    const tok = alternativeTokens(alt);
    const isTooSimilar = tokenSets.some((existing) => jaccardSimilarity(existing, tok) >= 0.62);
    const sameTitle = uniqueAlternatives.some(
      (existing) => existing.title.trim().toLowerCase() === alt.title.trim().toLowerCase(),
    );
    if (isTooSimilar || sameTitle) continue;

    tokenSets.push(tok);
    uniqueAlternatives.push(alt);
  }

  if (uniqueAlternatives.length < minCount) {
    return {
      valid: false,
      uniqueAlternatives,
      reason:
        alternatives.length === 0
          ? "No alternatives generated."
          : "Generated alternatives were either repetitive, too similar, or touched excluded elements.",
    };
  }

  return {
    valid: true,
    uniqueAlternatives: uniqueAlternatives.slice(0, 3),
  };
}

export function detectProactiveCreativeWeaknesses(
  concept: Record<string, unknown> | null,
  brief: CreativeBrief,
): string[] {
  const gaps: string[] = [];
  const premise =
    (typeof concept?.premise === "string" ? concept.premise : brief.premise);
  const protagonist =
    (typeof concept?.protagonistHook === "string"
      ? concept.protagonistHook
      : brief.protagonistConcept);
  const conflict =
    (typeof concept?.centralConflict === "string"
      ? concept.centralConflict
      : brief.centralConflict);
  const stakes =
    typeof concept?.stakes === "string" ? concept.stakes : brief.stakes;

  if (premise.trim().length > 0 && premise.trim().split(/\s+/).length < 14) {
    gaps.push("premise_thinness");
  }
  if (!stakes.trim() || /^(high stakes|tbd|none)$/i.test(stakes.trim())) {
    gaps.push("protagonist_personal_stakes");
  }
  if (
    /\b(passive|watches|reluctantly pulled in with no goal|just wants to go home)\b/i.test(
      `${protagonist} ${conflict}`,
    )
  ) {
    gaps.push("protagonist_agency");
  }
  if (!conflict.trim() || /\b(shadowy figure|evil organization|unknown threat)\b/i.test(conflict)) {
    gaps.push("generic_antagonist_or_conflict");
  }
  return gaps;
}

export class CreativeStrategist {
  constructor(private readonly chatProvider: ChatModelProvider) {}

  async developStrategy(input: {
    context: CreativeContextPackage;
    latestUserMessage: string;
    focusArea: string;
    operation?: StrategistOperation;
    requestAlternatives?: boolean;
    weakDimensions?: string[];
  }): Promise<CreativeStrategy> {
    const { context, latestUserMessage, focusArea } = input;
    const operation: StrategistOperation =
      input.operation ?? (input.requestAlternatives ? "diverge" : "critique");
    const conceptArtifact = context.artifactsByType.story_concept?.content ?? null;
    const arcArtifact = context.artifactsByType.story_arc?.content ?? null;
    const proactiveWeaknesses = detectProactiveCreativeWeaknesses(
      conceptArtifact,
      context.session.briefSummary,
    );
    const noveltyEval = conceptArtifact
      ? evaluateConceptNovelty({ concept: conceptArtifact })
      : null;
    const qualityEval = conceptArtifact
      ? evaluateCreativeQuality({
          concept: conceptArtifact,
          ...(noveltyEval ? { novelty: noveltyEval } : {}),
        })
      : null;
    const sustainabilityEval = conceptArtifact
      ? evaluateNarrativeSustainability({
          concept: conceptArtifact,
          brief: context.session.briefSummary,
        })
      : null;
    const combinedWeaknesses = Array.from(
      new Set([
        ...(input.weakDimensions ?? []),
        ...proactiveWeaknesses,
        ...(noveltyEval?.familiarPatterns ?? []),
      ]),
    );
    const rejectedValues = context.decisions.userRejected.map((d) => d.value);
    const exclusions = context.session.briefSummary.contentBoundaries.exclusions;

    const runOnce = async (extraInstruction?: string): Promise<CreativeStrategy> => {
      const prompt = getPromptTemplate("director.creative-strategist.v1");
      const result = await this.chatProvider.generateStructured({
        promptId: prompt.id,
        promptVersion: prompt.version,
        systemPrompt: prompt.systemPrompt,
        userPrompt: prompt.buildUserPrompt({
          operation,
          stage: context.stage,
          focusArea,
          requestAlternatives: Boolean(input.requestAlternatives) || operation === "diverge",
          weakDimensions: combinedWeaknesses,
          ...(noveltyEval ? { noveltyRecommendations: noveltyEval.recommendations } : {}),
          ...(qualityEval ? { creativeQualityFocus: qualityEval.improvementFocus } : {}),
          ...(sustainabilityEval ? { narrativeSustainability: sustainabilityEval } : {}),
          latestUserMessage,
          ...(extraInstruction ? { regenerationGuidance: extraInstruction } : {}),
          conversationSummary: context.conversationSummary,
          recentConversation: context.recentMessages.slice(-8).map((m) => ({
            role: m.role,
            content: m.content,
          })),
          creativeBrief: context.session.briefSummary,
          storyConcept: conceptArtifact,
          storyArc: arcArtifact,
          userEstablishedOrApproved: context.decisions.userEstablishedOrApproved.map((d) => ({
            topic: d.topic,
            value: d.value,
          })),
          rejectedDirections: context.decisions.userRejected.map((d) => ({
            topic: d.topic,
            value: d.value,
          })),
          creatorPreferences: context.creatorPreferences,
        }),
        schema: creativeStrategySchema,
        schemaName: "CreativeStrategy",
        temperature: operation === "diverge" ? 0.72 : 0.55,
      });
      return result.data;
    };

    try {
      let generated = await runOnce();

      if (input.requestAlternatives || operation === "diverge") {
        let diversity = validateAlternativeDiversity({
          alternatives: generated.alternatives,
          rejectedValues,
          exclusions,
          minCount: 2,
        });

        if (!diversity.valid && generated.alternatives.length > 0) {
          // One bounded retry when LLM returned repetitive or boundary-violating alternatives
          const retried = await runOnce(
            `Ensure 2-3 genuinely structurally different alternatives (distinct hook, protagonist motivation, dramatic question, and core conflict), strictly avoiding: ${[...rejectedValues, ...exclusions].join(", ") || "cliches"}.`,
          );
          const retryDiversity = validateAlternativeDiversity({
            alternatives: retried.alternatives,
            rejectedValues,
            exclusions,
            minCount: 2,
          });
          if (retryDiversity.valid) {
            generated = retried;
            diversity = retryDiversity;
          }
        }

        return {
          ...generated,
          alternatives: diversity.valid ? diversity.uniqueAlternatives : [],
        };
      }

      return {
        ...generated,
        alternatives: generated.alternatives.slice(0, 2),
      };
    } catch {
      // Never fabricate fake alternatives when exploration fails (Milestone 1.2 & Rule 16).
      if (input.requestAlternatives || operation === "diverge") {
        return {
          focusArea,
          critiqueNotes: [],
          primaryRecommendation: null,
          recommendationReasoning: null,
          tradeoffs: [],
          purposefulQuestion: null,
          alternatives: [],
          shouldAdvanceToArtifacts: false,
        };
      }
      return this.buildDeterministicFallbackStrategy({
        ...input,
        weakDimensions: combinedWeaknesses,
      });
    }
  }

  private buildDeterministicFallbackStrategy(input: {
    context: CreativeContextPackage;
    latestUserMessage: string;
    focusArea: string;
    requestAlternatives?: boolean;
    weakDimensions?: string[];
  }): CreativeStrategy {
    const { context, latestUserMessage, focusArea } = input;
    const brief = context.session.briefSummary;
    const weak = input.weakDimensions ?? [];
    const needsPersonalStakes =
      weak.includes("protagonist_personal_stakes") || !brief.protagonistConcept;

    const primaryRecommendation = needsPersonalStakes
      ? "Tie the central conflict directly to the protagonist's past flaw or personal blind spot so every step forces a difficult personal choice, not just external plot movement."
      : "Anchor the opposing force in a specific human motive that collides directly with your protagonist's deepest blind spot.";

    const purposefulQuestion = needsPersonalStakes
      ? "What personal secret, obligation, or fear makes it impossible for your lead character to walk away cleanly?"
      : "What uncomfortable discovery near the middle of the story should force your protagonist to question their own goal?";

    return {
      focusArea,
      critiqueNotes: [
        {
          dimension: needsPersonalStakes ? "character_motivation" : "dramatic_stakes",
          strengthOrGap: "opportunity",
          observation: brief.premise || latestUserMessage.slice(0, 140),
          recommendation: primaryRecommendation,
          reasoning:
            "Audiences connect deeply when external pressure forces the protagonist to confront an internal flaw.",
          tradeoffs: [
            "Centers the narrative on character consequences rather than purely plot puzzles.",
          ],
        },
      ],
      primaryRecommendation,
      recommendationReasoning:
        "Giving the protagonist personal jeopardy sharpens dramatic tension from the first scene.",
      tradeoffs: [
        "Personal jeopardy raises emotional commitment early in the setup.",
      ],
      purposefulQuestion,
      alternatives: [],
      shouldAdvanceToArtifacts: false,
    };
  }
}

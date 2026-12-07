import { getPromptTemplate, type ChatModelProvider } from "@story-engine/ai";
import {
  creativeStrategySchema,
  type CreativeBrief,
  type CreativeStrategy,
} from "@story-engine/contracts";
import type { CreationArtifactEntity, CreationDecisionEntity } from "@story-engine/domain";
import type { CreativeContextPackage } from "./creative-context-builder.js";

const GENERIC_SETTING_RE = /\b(a city|the city|a town|some town|a village|somewhere|a modern world|an unnamed)\b/i;
const DISTINCTIVE_MARKER_RE =
  /\b(venice|paris|london|tokyo|tokyo|mars|orbital|submerged|clockwork|underwater|monastery|space station|1920s|victorian|cyberpunk|noir|haunted|cold[- ]case|cursed|amnesia|clone|syndicate|cathedral|sunken)\b/i;

export interface PremiseRichnessEvaluation {
  isSparseOrGeneric: boolean;
  weakDimensions: string[];
  reason: string;
}

export function evaluatePremiseCreativeRichness(input: {
  messageText: string;
  brief: CreativeBrief;
  decisions: CreationDecisionEntity[];
  activeConcept: CreationArtifactEntity | null;
  delegatedToAi: boolean;
  priorAssistantTurnCount: number;
}): PremiseRichnessEvaluation {
  if (input.delegatedToAi || input.activeConcept) {
    return {
      isSparseOrGeneric: false,
      weakDimensions: [],
      reason: "Delegated to AI or existing concept already underway.",
    };
  }

  // Avoid trapping the user in endless concept questioning after 2+ exploration turns.
  if (input.priorAssistantTurnCount >= 2) {
    return {
      isSparseOrGeneric: false,
      weakDimensions: [],
      reason: "Sufficient back-and-forth completed; ready to synthesize draft concept.",
    };
  }

  const trimmed = input.messageText.trim();
  const words = trimmed.split(/\s+/).filter(Boolean);
  const weakDimensions: string[] = [];

  const hasGenreOrTone =
    Boolean(input.brief.genre) ||
    Boolean(input.brief.tone) ||
    DISTINCTIVE_MARKER_RE.test(trimmed);
  const hasUniqueHook =
    DISTINCTIVE_MARKER_RE.test(trimmed) ||
    Boolean(input.brief.centralConflict && input.brief.centralConflict.length > 40) ||
    /\b(because|secretly|until|discovered|conspiracy|curse|memory|double|betray|personal|brother|sister|daughter|former)\b/i.test(
      trimmed,
    );
  const hasPersonalStake =
    /\b(personal|past|guilt|family|revenge|save|sister|brother|child|secret|career|reputation|loses|hunted)\b/i.test(
      trimmed,
    ) || input.decisions.some((d) => d.topic.includes("stake") || d.topic.includes("motivation"));
  const hasGenericSetting = GENERIC_SETTING_RE.test(trimmed) && !DISTINCTIVE_MARKER_RE.test(trimmed);

  if (words.length < 10 && !hasGenreOrTone) {
    weakDimensions.push("premise_specificity", "protagonist_stakes");
    return {
      isSparseOrGeneric: true,
      weakDimensions,
      reason: "Initial spark is brief and lacks a distinctive hook, personal stakes, or tone.",
    };
  }

  if (words.length < 22 && (!hasUniqueHook || hasGenericSetting) && !hasPersonalStake) {
    if (!hasUniqueHook) weakDimensions.push("narrative_hook");
    if (hasGenericSetting) weakDimensions.push("setting_specificity");
    weakDimensions.push("protagonist_personal_stakes");
    return {
      isSparseOrGeneric: true,
      weakDimensions,
      reason:
        "Premise states a familiar setup without specifying what makes the conflict personal, distinctive, or surprising.",
    };
  }

  return {
    isSparseOrGeneric: false,
    weakDimensions: [],
    reason: "Premise establishes enough distinctive pillars to draft a rich initial Story Concept.",
  };
}

export class CreativeStrategist {
  constructor(private readonly chatProvider: ChatModelProvider) {}

  async developStrategy(input: {
    context: CreativeContextPackage;
    latestUserMessage: string;
    focusArea: string;
    requestAlternatives?: boolean;
    weakDimensions?: string[];
  }): Promise<CreativeStrategy> {
    const { context, latestUserMessage, focusArea } = input;
    const conceptArtifact = context.artifactsByType.story_concept?.content ?? null;
    const arcArtifact = context.artifactsByType.story_arc?.content ?? null;

    try {
      const prompt = getPromptTemplate("director.creative-strategist.v1");
      const result = await this.chatProvider.generateStructured({
        promptId: prompt.id,
        promptVersion: prompt.version,
        systemPrompt: prompt.systemPrompt,
        userPrompt: prompt.buildUserPrompt({
          stage: context.stage,
          focusArea,
          requestAlternatives: Boolean(input.requestAlternatives),
          weakDimensions: input.weakDimensions ?? [],
          latestUserMessage,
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
        temperature: 0.65,
      });

      return {
        ...result.data,
        alternatives: input.requestAlternatives
          ? result.data.alternatives.slice(0, 3)
          : result.data.alternatives.slice(0, 2),
      };
    } catch {
      return this.buildDeterministicFallbackStrategy(input);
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
      ? "Tie the central conflict directly to the protagonist's past flaw or personal blind spot so every clue forces an emotional sacrifice, not just a procedural step."
      : "Anchor the antagonist in a coherent moral logic that challenges the protagonist's core belief rather than making them purely villainous.";

    const purposefulQuestion = needsPersonalStakes
      ? "What personal connection or buried mistake makes this case impossible for your protagonist to walk away from?"
      : "What revelation near the midpoint should force the audience and protagonist to question who is truly responsible?";

    return {
      focusArea,
      critiqueNotes: [
        {
          dimension: needsPersonalStakes ? "character_motivation" : "dramatic_stakes",
          strengthOrGap: "opportunity",
          observation:
            brief.premise || latestUserMessage.slice(0, 140),
          recommendation: primaryRecommendation,
          reasoning:
            "Audiences stay invested when external plot twists collide with internal character vulnerability.",
          tradeoffs: [
            "Increases emotional complexity early, requiring slightly tighter setup in Episode 1.",
          ],
        },
      ],
      primaryRecommendation,
      recommendationReasoning:
        "Giving the protagonist personal jeopardy immediately separates this story from a generic genre setup.",
      tradeoffs: [
        "Personal stakes narrow neutral detachment, making every scene emotionally charged.",
      ],
      purposefulQuestion: input.requestAlternatives ? null : purposefulQuestion,
      alternatives: [
        {
          id: "alt_personal_complicity",
          title: "Compromised Insider",
          description:
            "The protagonist discovers evidence implicating someone they once protected, turning the investigation into a cover-up dilemma.",
          narrativeEffect: "Creates immediate moral tension between loyalty and truth.",
          tradeoffs: ["Shifts tone darker and leans into thriller paranoia."],
        },
        {
          id: "alt_ideological_mirror",
          title: "Mirrored Antagonist",
          description:
            "The antagonist uses the protagonist's own former methods or abandoned principles to carry out the conflict.",
          narrativeEffect: "Sharpens thematic conflict and builds toward a philosophical climax.",
          tradeoffs: ["Requires careful seeding of backstory across early episodes."],
        },
      ],
      shouldAdvanceToArtifacts: false,
    };
  }
}

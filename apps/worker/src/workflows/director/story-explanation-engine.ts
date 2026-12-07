import { getPromptTemplate, type ChatModelProvider } from "@story-engine/ai";
import {
  storyExplanationSchema,
  type CreationArtifactType,
  type StoryExplanation,
  type StoryExplanationTopic,
} from "@story-engine/contracts";
import type { CreativeContextPackage } from "./creative-context-builder.js";

function inferExplanationTopic(question: string): StoryExplanationTopic {
  const lower = question.toLowerCase();
  if (/\b(ending|finale|finish|resolve|resolution)\b/.test(lower)) return "ending_implications";
  if (/\b(antagonist|villain|opponent)\b/.test(lower)) return "antagonist";
  if (/\b(transformation|protagonist arc|character arc|grow|change over)\b/.test(lower)) {
    return "protagonist_transformation";
  }
  if (/\b(motivation|internal conflict|why does|why would)\b/.test(lower)) {
    return "motivations_conflicts";
  }
  if (/\b(world|rule|magic|technology|system|setting)\b/.test(lower)) return "universe_rules";
  if (/\b(relationship|cast|character|characters)\b/.test(lower)) return "characters_relationships";
  if (/\b(mystery|clue|secret|revelation)\b/.test(lower)) return "central_mystery";
  if (/\b(purpose of episode|episode \d+|roadmap)\b/.test(lower)) return "episode_purpose";
  if (/\b(arc|pacing|structure|midpoint|climax)\b/.test(lower)) return "story_arc";
  if (/\b(why did we|decision|change plan|impact)\b/.test(lower)) return "creative_decisions";
  if (/\b(concept|hook|premise|idea)\b/.test(lower)) return "concept";
  return "general";
}

export class StoryExplanationEngine {
  constructor(private readonly chatProvider: ChatModelProvider) {}

  async explainStory(input: {
    context: CreativeContextPackage;
    questionText: string;
    explicitTopic?: StoryExplanationTopic;
  }): Promise<StoryExplanation> {
    const topic = input.explicitTopic ?? inferExplanationTopic(input.questionText);
    const { context } = input;

    const artifactSummaries: Array<{
      artifactType: CreationArtifactType;
      status: string;
      revision: number;
      title: string;
      content: Record<string, unknown>;
    }> = Object.values(context.artifactsByType)
      .filter((a): a is NonNullable<typeof a> => Boolean(a))
      .map((a) => ({
        artifactType: a.artifactType,
        status: a.status,
        revision: a.revision,
        title: a.title,
        content: a.content,
      }));

    try {
      const prompt = getPromptTemplate("director.story-explainer.v1");
      const result = await this.chatProvider.generateStructured({
        promptId: prompt.id,
        promptVersion: prompt.version,
        systemPrompt: prompt.systemPrompt,
        userPrompt: prompt.buildUserPrompt({
          topic,
          creatorQuestion: input.questionText,
          stage: context.stage,
          artifacts: artifactSummaries,
          canonicalFactsSummary: context.canonicalFactsSummary,
          relevantEpisodes: context.relevantEpisodes,
          establishedDecisions: context.decisions.userEstablishedOrApproved.map((d) => ({
            topic: d.topic,
            value: d.value,
            status: d.status,
            rationale: d.rationale,
          })),
          aiProposedDecisions: context.decisions.aiProposed.map((d) => ({
            topic: d.topic,
            value: d.value,
            rationale: d.rationale,
          })),
          rejectedDirections: context.decisions.userRejected.map((d) => ({
            topic: d.topic,
            value: d.value,
          })),
          pendingChangePlan: context.pendingChangePlan
            ? {
                title: context.pendingChangePlan.title,
                summary: context.pendingChangePlan.summary,
              }
            : null,
        }),
        schema: storyExplanationSchema,
        schemaName: "StoryExplanation",
        temperature: 0.3,
      });
      return result.data;
    } catch {
      return this.buildGroundedFallbackExplanation({
        context,
        topic,
        artifactSummaries,
      });
    }
  }

  private buildGroundedFallbackExplanation(input: {
    context: CreativeContextPackage;
    topic: StoryExplanationTopic;
    artifactSummaries: Array<{
      artifactType: CreationArtifactType;
      status: string;
      revision: number;
      title: string;
      content: Record<string, unknown>;
    }>;
  }): StoryExplanation {
    const { context, topic, artifactSummaries } = input;
    const concept = context.artifactsByType.story_concept?.content;
    const world = context.artifactsByType.world_foundation?.content;
    const arc = context.artifactsByType.story_arc?.content;
    const roadmap = context.artifactsByType.episode_roadmap?.content;

    const establishedFacts: string[] = [];
    const proposedIdeas: string[] = [];
    const references: string[] = [];

    for (const art of artifactSummaries) {
      references.push(`${art.artifactType} (rev ${art.revision}, ${art.status})`);
    }
    for (const d of context.decisions.userEstablishedOrApproved.slice(0, 8)) {
      establishedFacts.push(`${d.topic}: ${d.value}`);
    }
    for (const p of context.decisions.aiProposed.slice(0, 6)) {
      proposedIdeas.push(`${p.topic} (AI proposal): ${p.value}`);
    }
    if (context.pendingChangePlan) {
      proposedIdeas.push(`Pending change plan (unapproved): ${context.pendingChangePlan.summary}`);
    }

    const parts: string[] = [];
    if (concept && typeof concept.premise === "string") {
      const titleText = typeof concept.title === "string" ? concept.title : "Untitled";
      parts.push(`**Concept:** ${titleText} — ${concept.premise}`);
    }
    if (world && typeof world.premise === "string") {
      parts.push(`**World Foundation:** ${world.premise}`);
    }
    if (arc && typeof arc.centralConflict === "string") {
      const arcName = typeof arc.name === "string" ? arc.name : "Arc";
      const endState = typeof arc.endState === "string" ? arc.endState : "In development";
      parts.push(
        `**Story Arc (${arcName}):** Central conflict centers on ${arc.centralConflict}. Ending direction: ${endState}.`,
      );
    }
    if (roadmap && Array.isArray(roadmap.items)) {
      const items = roadmap.items as Array<Record<string, unknown>>;
      const summaryItems = items.slice(0, 4).map((it, idx) => {
        const seq = typeof it.sequence === "number" ? String(it.sequence) : String(idx + 1);
        const title = typeof it.title === "string" ? it.title : `Episode ${seq}`;
        return `Ep ${seq}: ${title}`;
      });
      parts.push(`**Episode Roadmap (${items.length} episodes):** ${summaryItems.join(" -> ")}`);
    }

    const explanationText =
      parts.length > 0
        ? parts.join("\n\n")
        : `We are currently in ${context.stage.replace(/_/g, " ")}. Established facts so far: ${establishedFacts.join("; ") || "initial creative spark"}.`;

    return {
      topic,
      headline: `Story Overview: ${topic.replace(/_/g, " ")}`,
      explanation: explanationText.slice(0, 5800),
      establishedFacts,
      proposedOrUnconfirmedIdeas: proposedIdeas,
      interpretiveNotes: [
        "Canon facts above come strictly from your saved artifacts and approved decisions.",
      ],
      groundedArtifactReferences: references,
    };
  }
}

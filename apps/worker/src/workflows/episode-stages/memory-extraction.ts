import { getPromptTemplate, type TokenUsage } from "@story-engine/ai";
import {
  proposedMemoryChangeSchema,
  type EpisodeGenerationRequest,
  type EvidenceReference,
  type ProposedMemoryChange,
  type RenderedEpisode,
  type StructuredEpisode,
} from "@story-engine/contracts";
import { z } from "zod";
import { addTokenUsage, type EpisodeCanonicalContext, type EpisodeStageDeps } from "./types.js";

export const extractedMemoryProposalsPayloadSchema = z.object({
  proposals: z.array(proposedMemoryChangeSchema).default([]),
});
export type ExtractedMemoryProposalsPayload = z.infer<typeof extractedMemoryProposalsPayloadSchema>;

function sanitizeProposalEvidence(
  evidence: EvidenceReference[],
  structuredEpisode: StructuredEpisode,
): { normalized: EvidenceReference[]; unknownSceneRefs: string[] } {
  const validSceneIds = new Set(structuredEpisode.scenes.map((s) => s.id));
  const fallbackSceneId = structuredEpisode.scenes[0]?.id ?? "sc_1";
  const unknownSceneRefs: string[] = [];

  const normalized = evidence.map((ref) => {
    if (!validSceneIds.has(ref.sceneId)) {
      unknownSceneRefs.push(ref.sceneId);
      return { ...ref, sceneId: fallbackSceneId };
    }
    return ref;
  });

  return { normalized, unknownSceneRefs };
}

function doesTargetEntityExist(
  proposal: ProposedMemoryChange,
  context: EpisodeCanonicalContext,
): boolean {
  if (!proposal.targetEntityId || proposal.changeType === "NEW_ENTITY") {
    return true;
  }

  const normalizedType = proposal.targetEntityType.toLowerCase();
  if (normalizedType.includes("character")) {
    return context.characters.some((c) => c.id === proposal.targetEntityId);
  }
  if (normalizedType.includes("relationship")) {
    return context.relationships.some((r) => r.id === proposal.targetEntityId);
  }
  if (normalizedType.includes("location")) {
    return context.locations.some((l) => l.id === proposal.targetEntityId);
  }
  if (normalizedType.includes("thread")) {
    return context.plotThreads.some((t) => t.id === proposal.targetEntityId);
  }
  if (normalizedType.includes("rule")) {
    return context.worldRules.some((r) => r.id === proposal.targetEntityId);
  }
  if (normalizedType.includes("event")) {
    return context.canonicalEvents.some((e) => e.id === proposal.targetEntityId);
  }
  if (normalizedType.includes("universe")) {
    return proposal.targetEntityId === context.universe.id;
  }
  if (normalizedType.includes("arc") && context.storyArc) {
    return proposal.targetEntityId === context.storyArc.id;
  }
  if (normalizedType.includes("episode")) {
    return proposal.targetEntityId === context.episode.id;
  }

  return true;
}

export async function extractMemoryChangesStep(params: {
  deps: EpisodeStageDeps;
  context: EpisodeCanonicalContext;
  request: EpisodeGenerationRequest;
  structuredEpisode: StructuredEpisode;
  renderedEpisode: RenderedEpisode;
}): Promise<{
  proposals: ProposedMemoryChange[];
  usage: TokenUsage;
}> {
  const tmpl = getPromptTemplate("memory.memory-extractor.v1");
  const interactiveGuidance =
    params.request.outputFormat === "interactive_fiction"
      ? "This episode is interactive fiction with branching choices. Treat events in canonAnchors or shared starting premises conservatively; mark branch-specific alternate outcomes with scope 'PROPOSED'."
      : undefined;
  const res = await params.deps.chatModel.generateStructured({
    promptId: tmpl.id,
    promptVersion: `${tmpl.version}:${params.request.outputFormat}`,
    systemPrompt: tmpl.systemPrompt,
    userPrompt: tmpl.buildUserPrompt({
      episode: {
        id: params.context.episode.id,
        title: params.structuredEpisode.episodeTitle,
        type: params.request.episodeType,
        outputFormat: params.request.outputFormat,
        storyArcId: params.context.storyArc?.id ?? null,
      },
      ...(interactiveGuidance ? { formatExtractionGuidance: interactiveGuidance } : {}),
      structuredEpisode: params.structuredEpisode,
      renderedText: params.renderedEpisode.text,
      knownCharacters: params.context.characters.map((c) => ({
        id: c.id,
        name: c.name,
        status: c.status,
        currentState: c.currentState,
      })),
      knownLocations: params.context.locations.map((l) => ({
        id: l.id,
        name: l.name,
        status: l.status,
      })),
      knownRelationships: params.context.relationships.map((r) => ({
        id: r.id,
        sourceCharacterId: r.sourceCharacterId,
        targetCharacterId: r.targetCharacterId,
        scopeType: r.scopeType,
        relationshipType: r.relationshipType,
        currentState: r.currentState,
      })),
      existingKnowledge: params.context.characterKnowledge.map((k) => ({
        characterId: k.characterId,
        factSummary: k.factSummary,
        knowledgeState: k.knowledgeState,
        scopeType: k.scopeType,
      })),
      knownPlotThreads: params.context.plotThreads.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
      })),
      knownWorldRules: params.context.worldRules.map((r) => ({
        id: r.id,
        title: r.title,
        constraintType: r.constraintType,
      })),
    }),
    schema: extractedMemoryProposalsPayloadSchema,
    schemaName: "ExtractedMemoryProposals",
    temperature: 0.1,
    maxTokens: 8192,
    timeoutMs: 120_000,
  });

  const normalized = res.data.proposals.map((proposal) => ({
    ...proposal,
    requiresUserApproval: true,
    status: "pending" as const,
  }));

  return {
    proposals: normalized,
    usage: res.metadata.usage,
  };
}

export function validateProposalsDeterministic(params: {
  proposals: ProposedMemoryChange[];
  context: EpisodeCanonicalContext;
  structuredEpisode: StructuredEpisode;
}): ProposedMemoryChange[] {
  const seenSignatures = new Set<string>();
  const validated: ProposedMemoryChange[] = [];

  for (const proposal of params.proposals) {
    const signature = `${proposal.changeType}:${proposal.targetEntityType.toLowerCase()}:${proposal.targetEntityId ?? "new"}:${JSON.stringify(proposal.proposal)}`;
    if (seenSignatures.has(signature)) {
      continue;
    }
    seenSignatures.add(signature);

    const conflicts = [...proposal.potentialConflicts];
    const { normalized: normalizedEvidence, unknownSceneRefs } = sanitizeProposalEvidence(
      proposal.evidence,
      params.structuredEpisode,
    );
    if (unknownSceneRefs.length > 0) {
      conflicts.push(`Unrecognized scene reference(s): ${unknownSceneRefs.join(", ")}.`);
    }

    if (!doesTargetEntityExist(proposal, params.context)) {
      conflicts.push(
        `Referenced targetEntityId "${proposal.targetEntityId}" was not found for targetEntityType "${proposal.targetEntityType}".`,
      );
    }

    if (proposal.changeType === "CHARACTER_KNOWLEDGE_CHANGE" && proposal.targetEntityId) {
      const targetCharacter = params.context.characters.find(
        (c) => c.id === proposal.targetEntityId,
      );
      if (targetCharacter && targetCharacter.status === "dead") {
        conflicts.push(
          `Cannot apply new live knowledge transition to character "${targetCharacter.name}" while status is "dead".`,
        );
      }

      const factSummary =
        typeof proposal.proposal["factSummary"] === "string"
          ? proposal.proposal["factSummary"].trim().toLowerCase()
          : "";
      const existingFact = params.context.characterKnowledge.find(
        (k) =>
          k.characterId === proposal.targetEntityId &&
          factSummary.length > 0 &&
          k.factSummary.trim().toLowerCase() === factSummary,
      );
      const proposedState =
        typeof proposal.proposal["knowledgeState"] === "string"
          ? proposal.proposal["knowledgeState"]
          : "";
      if (existingFact && existingFact.knowledgeState === proposedState) {
        conflicts.push(
          `Character already holds knowledge state "${proposedState}" for fact "${existingFact.factSummary}".`,
        );
      }
    }

    const shouldBeConservative =
      conflicts.length > 0 || (proposal.confidence < 0.65 && proposal.scope === "UNIVERSE");

    validated.push({
      ...proposal,
      evidence: normalizedEvidence,
      potentialConflicts: [...new Set(conflicts)],
      scope: shouldBeConservative ? "PROPOSED" : proposal.scope,
      severity: conflicts.length > 0 ? "warning" : proposal.severity,
      requiresUserApproval: true,
      status: "pending",
    });
  }

  return validated;
}

export async function validateMemoryProposalsStep(params: {
  deps: EpisodeStageDeps;
  context: EpisodeCanonicalContext;
  structuredEpisode: StructuredEpisode;
  rawProposals: ProposedMemoryChange[];
}): Promise<{
  proposals: ProposedMemoryChange[];
  usage: TokenUsage;
}> {
  const deterministicPrecheck = validateProposalsDeterministic({
    proposals: params.rawProposals,
    context: params.context,
    structuredEpisode: params.structuredEpisode,
  });

  if (deterministicPrecheck.length === 0) {
    return {
      proposals: [],
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    };
  }

  const tmpl = getPromptTemplate("memory.proposal-validator.v1");
  const res = await params.deps.chatModel.generateStructured({
    promptId: tmpl.id,
    promptVersion: tmpl.version,
    systemPrompt: tmpl.systemPrompt,
    userPrompt: tmpl.buildUserPrompt({
      candidateProposals: deterministicPrecheck,
      canonicalCharacters: params.context.characters.map((c) => ({
        id: c.id,
        name: c.name,
        status: c.status,
      })),
      canonicalRelationships: params.context.relationships.map((r) => ({
        id: r.id,
        sourceCharacterId: r.sourceCharacterId,
        targetCharacterId: r.targetCharacterId,
        scopeType: r.scopeType,
        currentState: r.currentState,
      })),
      recentCanonicalEvents: params.context.canonicalEvents.slice(-20).map((e) => ({
        id: e.id,
        scope: e.scope,
        eventType: e.eventType,
        description: e.description,
      })),
      characterKnowledge: params.context.characterKnowledge.map((k) => ({
        characterId: k.characterId,
        factSummary: k.factSummary,
        knowledgeState: k.knowledgeState,
      })),
    }),
    schema: extractedMemoryProposalsPayloadSchema,
    schemaName: "ValidatedMemoryProposals",
    temperature: 0.1,
    maxTokens: 8192,
    timeoutMs: 120_000,
  });

  const postChecked = validateProposalsDeterministic({
    proposals: res.data.proposals,
    context: params.context,
    structuredEpisode: params.structuredEpisode,
  });

  return {
    proposals: postChecked,
    usage: res.metadata.usage,
  };
}

export async function runMemoryExtractionSubpipeline(params: {
  deps: EpisodeStageDeps;
  context: EpisodeCanonicalContext;
  request: EpisodeGenerationRequest;
  structuredEpisode: StructuredEpisode;
  renderedEpisode: RenderedEpisode;
}): Promise<{
  proposals: ProposedMemoryChange[];
  usage: TokenUsage;
}> {
  const extracted = await extractMemoryChangesStep(params);
  const validated = await validateMemoryProposalsStep({
    deps: params.deps,
    context: params.context,
    structuredEpisode: params.structuredEpisode,
    rawProposals: extracted.proposals,
  });

  return {
    proposals: validated.proposals,
    usage: addTokenUsage(extracted.usage, validated.usage),
  };
}

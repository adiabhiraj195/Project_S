import { getPromptTemplate, type ChatModelProvider } from "@story-engine/ai";
import {
  conversationSummarySchema,
  type ConversationSummary,
  type CreationArtifactType,
  type CreationStage,
  type CreatorPreference,
} from "@story-engine/contracts";
import {
  extractCreatorPreferencesFromMessage,
  type CreationArtifactEntity,
  type CreationDecisionEntity,
  type CreationMessageEntity,
  type CreationSessionEntity,
  type EpisodeEntity,
  type RepositoryRegistry,
  type StoryChangePlanEntity,
  type StoryDependencyEntity,
} from "@story-engine/domain";
import { z } from "zod";

export type ContextProfile =
  | "intent_understanding"
  | "concept_critique"
  | "revision_and_impact"
  | "arc_restructuring"
  | "episode_direction"
  | "story_explanation"
  | "general_turn";

export interface CreativeContextPackage {
  profile: ContextProfile;
  session: CreationSessionEntity;
  stage: CreationStage;
  totalMessageCount: number;
  recentMessages: CreationMessageEntity[];
  relevantOlderMessages: CreationMessageEntity[];
  conversationSummary: ConversationSummary | null;
  referenceResolutionNotes: string[];
  activeArtifact: CreationArtifactEntity | null;
  artifactsByType: Partial<Record<CreationArtifactType, CreationArtifactEntity>>;
  canonicalFactsSummary: Record<string, unknown>;
  relevantEpisodes: Array<{
    id: string;
    title: string;
    synopsis: string;
    status: string;
    roadmapItemId: string | null;
    durationMinutes: number;
  }>;
  decisions: {
    all: CreationDecisionEntity[];
    userEstablishedOrApproved: CreationDecisionEntity[];
    aiProposed: CreationDecisionEntity[];
    needsClarification: CreationDecisionEntity[];
    userRejected: CreationDecisionEntity[];
    superseded: CreationDecisionEntity[];
  };
  creatorPreferences: CreatorPreference[];
  storyDependencies: StoryDependencyEntity[];
  pendingChangePlan: StoryChangePlanEntity | null;
}

const TOKEN_STOPWORDS = new Set([
  "about",
  "after",
  "again",
  "also",
  "before",
  "change",
  "could",
  "does",
  "earlier",
  "episode",
  "explain",
  "from",
  "have",
  "make",
  "more",
  "please",
  "should",
  "story",
  "that",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "what",
  "when",
  "where",
  "which",
  "with",
  "would",
]);

function extractSearchKeywords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length >= 4 && !TOKEN_STOPWORDS.has(token)),
    ),
  ).slice(0, 12);
}

function selectRelevantOlderMessages(
  olderMessages: CreationMessageEntity[],
  userMessageText: string,
  limit = 10,
): CreationMessageEntity[] {
  if (olderMessages.length === 0) {
    return [];
  }
  const keywords = extractSearchKeywords(userMessageText);
  const scored = olderMessages
    .map((msg, index) => {
      const lower = msg.content.toLowerCase();
      let score = 0;
      for (const kw of keywords) {
        if (lower.includes(kw)) score += 3;
      }
      if (msg.role === "user") score += 1;
      if (/\b(prefer|reject|don't want|never|always|actually|instead|change my mind|earlier)\b/i.test(msg.content)) {
        score += 2;
      }
      return { msg, score, index };
    })
    .filter((entry) => entry.score > 1)
    .sort((a, b) => b.score - a.score || b.index - a.index)
    .slice(0, limit)
    .sort((a, b) => a.index - b.index);

  return scored.map((item) => item.msg);
}

function buildReferenceResolutionNotes(params: {
  userMessageText: string;
  olderMessages: CreationMessageEntity[];
  supersededDecisions: CreationDecisionEntity[];
  rejectedDecisions: CreationDecisionEntity[];
}): string[] {
  const { userMessageText, olderMessages, supersededDecisions, rejectedDecisions } = params;
  const notes: string[] = [];
  const lower = userMessageText.toLowerCase();
  const hasTemporalOrPronounRef =
    /\b(earlier|before|previous|originally|first idea|like we discussed|bring back|undo|that idea|that twist|what we had)\b/i.test(
      lower,
    );

  if (hasTemporalOrPronounRef) {
    if (supersededDecisions.length > 0) {
      const recentSup = supersededDecisions.slice(-3);
      for (const sup of recentSup) {
        notes.push(
          `Earlier superseded decision on '${sup.topic}': "${sup.value}" (updated later).`,
        );
      }
    }
    if (rejectedDecisions.length > 0) {
      const lastRej = rejectedDecisions[rejectedDecisions.length - 1];
      if (lastRej) {
        notes.push(
          `Previously rejected direction on '${lastRej.topic}': "${lastRej.value}".`,
        );
      }
    }
    if (olderMessages.length > 0) {
      const userOlder = olderMessages.filter((m) => m.role === "user").slice(-3);
      for (const msg of userOlder) {
        notes.push(`Earlier creator remark (${msg.createdAt.toISOString().slice(0, 10)}): "${msg.content.slice(0, 180)}"`);
      }
    }
  }

  return notes;
}

export class CreativeContextBuilder {
  constructor(private readonly chatProvider: ChatModelProvider) {}

  async buildContextPackage(
    repos: RepositoryRegistry,
    params: {
      session: CreationSessionEntity;
      latestUserMessageText: string;
      profile: ContextProfile;
      refreshSummaryIfNeeded?: boolean;
    },
  ): Promise<{
    context: CreativeContextPackage;
    updatedSummary: ConversationSummary | null;
    updatedPreferences: CreatorPreference[];
  }> {
    const { session, latestUserMessageText, profile } = params;
    const nowIso = new Date().toISOString();

    const [
      allMessages,
      latestArtifacts,
      activeArtifact,
      decisions,
      storyDependencies,
      pendingChangePlan,
    ] = await Promise.all([
      repos.creationMessages.listBySession(session.id, { limit: 400, order: "asc" }),
      repos.creationArtifacts.listLatestBySession(session.id),
      session.activeArtifactId
        ? repos.creationArtifacts.findById(session.activeArtifactId)
        : Promise.resolve(null),
      repos.creationDecisions
        ? repos.creationDecisions.listBySession(session.id)
        : Promise.resolve([]),
      repos.storyDependencies
        ? repos.storyDependencies.listBySession(session.id, { status: "active" })
        : Promise.resolve([]),
      repos.storyChangePlans
        ? repos.storyChangePlans.findPendingBySession(session.id)
        : Promise.resolve(null),
    ]);

    const artifactsByType: Partial<Record<CreationArtifactType, CreationArtifactEntity>> = {};
    for (const artifact of latestArtifacts) {
      if (!artifactsByType[artifact.artifactType]) {
        artifactsByType[artifact.artifactType] = artifact;
      }
    }

    const recentWindowSize = profile === "intent_understanding" ? 14 : 18;
    const splitIndex = Math.max(0, allMessages.length - recentWindowSize);
    const olderMessages = allMessages.slice(0, splitIndex);
    const recentMessages = allMessages.slice(splitIndex);
    const relevantOlderMessages = selectRelevantOlderMessages(
      olderMessages,
      latestUserMessageText,
      8,
    );

    const creativeState = session.creativeState;
    let conversationSummary: ConversationSummary | null =
      creativeState?.conversationSummary ?? null;

    if (params.refreshSummaryIfNeeded && olderMessages.length >= 6) {
      const prevSummarizedCount = conversationSummary?.summarizedMessageCount ?? 0;
      if (olderMessages.length - prevSummarizedCount >= 8 || !conversationSummary) {
        conversationSummary = await this.buildOrRefreshConversationSummary({
          priorSummary: conversationSummary,
          olderMessages,
          decisions,
          nowIso,
        });
      }
    }

    const updatedPreferences = extractCreatorPreferencesFromMessage({
      messageText: latestUserMessageText,
      existingPreferences: creativeState?.creatorPreferences ?? [],
      nowIso,
    });

    const userEstablishedOrApproved = decisions.filter(
      (d) => d.status === "user_approved" || d.status === "user_established",
    );
    const aiProposed = decisions.filter((d) => d.status === "ai_proposed");
    const needsClarification = decisions.filter((d) => d.status === "needs_clarification");
    const userRejected = decisions.filter((d) => d.status === "user_rejected");
    const superseded = decisions.filter((d) => d.status === "superseded");

    const referenceResolutionNotes = buildReferenceResolutionNotes({
      userMessageText: latestUserMessageText,
      olderMessages,
      supersededDecisions: superseded,
      rejectedDecisions: userRejected,
    });

    let relevantEpisodes: CreativeContextPackage["relevantEpisodes"] = [];
    const canonicalFactsSummary: Record<string, unknown> = {};

    const needsCanonicalContext =
      profile === "arc_restructuring" ||
      profile === "episode_direction" ||
      profile === "story_explanation" ||
      profile === "revision_and_impact";

    if (needsCanonicalContext && session.universeId) {
      const [universe, characters, relationshipsPage, episodesPage, worldRules] = await Promise.all([
        repos.universes.findById(session.universeId),
        repos.characters.listAllByUniverse(session.universeId),
        repos.relationships.listByUniverse(session.universeId, { limit: 100 }),
        repos.episodes.listByUniverse(session.universeId, {
          limit: 50,
          ...(session.storyArcId ? { storyArcId: session.storyArcId } : {}),
        }),
        repos.worldRules.listByUniverse(session.universeId),
      ]);

      if (universe) {
        canonicalFactsSummary.universeName = universe.name;
        canonicalFactsSummary.universeTone = universe.tone;
        canonicalFactsSummary.universeStatus = universe.status;
      }
      canonicalFactsSummary.worldRules = worldRules.slice(0, 12).map((r) => ({
        id: r.id,
        title: r.title,
        category: r.category,
        description: r.description,
      }));
      canonicalFactsSummary.characters = characters.slice(0, 20).map((c) => ({
        id: c.id,
        name: c.name,
        role: c.role,
        status: c.status,
        motivations: c.profile.motivations,
        occupation: c.profile.occupation ?? "",
        backstory: c.profile.backstory ?? "",
      }));
      canonicalFactsSummary.relationships = relationshipsPage.items.slice(0, 20).map((rel) => ({
        id: rel.id,
        sourceCharacterId: rel.sourceCharacterId,
        targetCharacterId: rel.targetCharacterId,
        relationshipType: rel.relationshipType,
        description: rel.description,
      }));

      const epKeywords = extractSearchKeywords(latestUserMessageText);
      relevantEpisodes = this.selectRelevantEpisodes(episodesPage.items, epKeywords, 8);
    }

    return {
      context: {
        profile,
        session,
        stage: session.stage,
        totalMessageCount: allMessages.length,
        recentMessages,
        relevantOlderMessages,
        conversationSummary,
        referenceResolutionNotes,
        activeArtifact:
          activeArtifact && activeArtifact.status !== "superseded" ? activeArtifact : null,
        artifactsByType,
        canonicalFactsSummary,
        relevantEpisodes,
        decisions: {
          all: decisions,
          userEstablishedOrApproved,
          aiProposed,
          needsClarification,
          userRejected,
          superseded,
        },
        creatorPreferences: updatedPreferences,
        storyDependencies,
        pendingChangePlan,
      },
      updatedSummary: conversationSummary,
      updatedPreferences,
    };
  }

  private selectRelevantEpisodes(
    episodes: EpisodeEntity[],
    keywords: string[],
    limit: number,
  ): CreativeContextPackage["relevantEpisodes"] {
    if (episodes.length === 0) return [];
    const sorted = [...episodes].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const scored = sorted.map((ep, idx) => {
      let score = idx === 0 || idx === sorted.length - 1 ? 2 : 0;
      const blob = `${ep.title} ${ep.synopsis}`.toLowerCase();
      for (const kw of keywords) {
        if (blob.includes(kw)) score += 3;
      }
      if (ep.status === "approved" || ep.status === "published") score += 1;
      return { ep, score, idx };
    });
    return scored
      .sort((a, b) => b.score - a.score || b.idx - a.idx)
      .slice(0, limit)
      .sort((a, b) => a.idx - b.idx)
      .map(({ ep }) => ({
        id: ep.id,
        title: ep.title,
        synopsis: ep.synopsis,
        status: ep.status,
        roadmapItemId: ep.roadmapItemId,
        durationMinutes: ep.durationMinutes,
      }));
  }

  private async buildOrRefreshConversationSummary(params: {
    priorSummary: ConversationSummary | null;
    olderMessages: CreationMessageEntity[];
    decisions: CreationDecisionEntity[];
    nowIso: string;
  }): Promise<ConversationSummary> {
    const { priorSummary, olderMessages, decisions, nowIso } = params;
    const prevCount = priorSummary?.summarizedMessageCount ?? 0;
    const deltaMessages = olderMessages.slice(prevCount, prevCount + 24);
    const lastSummarized = olderMessages[olderMessages.length - 1];

    try {
      const prompt = getPromptTemplate("director.conversation-summarizer.v1");
      const result = await this.chatProvider.generateStructured({
        promptId: prompt.id,
        promptVersion: prompt.version,
        systemPrompt: prompt.systemPrompt,
        userPrompt: prompt.buildUserPrompt({
          priorSummary,
          elapsedMessages: deltaMessages.map((m) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            createdAt: m.createdAt.toISOString(),
          })),
          activeDecisions: decisions
            .filter((d) => d.status !== "superseded")
            .map((d) => ({ topic: d.topic, value: d.value, status: d.status })),
        }),
        schema: z.object({
          summaryText: z.string().trim().min(1).max(3800),
          keyTopicsDiscussed: z.array(z.string().trim().min(1).max(180)).default([]),
          unresolvedQuestions: z.array(z.string().trim().min(1).max(500)).default([]),
          activeExplorationTopic: z.string().trim().max(300).nullable().default(null),
        }),
        schemaName: "ConversationSummaryUpdate",
        temperature: 0.2,
      });

      return conversationSummarySchema.parse({
        summaryText: result.data.summaryText,
        keyTopicsDiscussed: result.data.keyTopicsDiscussed,
        unresolvedQuestions: result.data.unresolvedQuestions,
        activeExplorationTopic: result.data.activeExplorationTopic,
        summarizedUpToMessageId: lastSummarized?.id ?? null,
        summarizedMessageCount: olderMessages.length,
        updatedAt: nowIso,
      });
    } catch {
      const userPoints = olderMessages
        .filter((m) => m.role === "user")
        .slice(-5)
        .map((m) => m.content.slice(0, 140));
      const topics = Array.from(
        new Set([
          ...(priorSummary?.keyTopicsDiscussed ?? []),
          ...decisions.slice(0, 8).map((d) => d.topic),
        ]),
      ).slice(0, 12);
      const summaryParts = [
        priorSummary?.summaryText ? `Prior focus: ${priorSummary.summaryText}` : null,
        userPoints.length > 0 ? `Recent creator points: ${userPoints.join(" | ")}` : null,
      ].filter(Boolean);
      return conversationSummarySchema.parse({
        summaryText:
          summaryParts.join(" ").slice(0, 3800) || "Ongoing collaborative story development discussion.",
        keyTopicsDiscussed: topics,
        unresolvedQuestions: decisions
          .filter((d) => d.status === "needs_clarification")
          .map((d) => `${d.topic}: ${d.value}`)
          .slice(0, 6),
        activeExplorationTopic: priorSummary?.activeExplorationTopic ?? topics[0] ?? null,
        summarizedUpToMessageId: lastSummarized?.id ?? null,
        summarizedMessageCount: olderMessages.length,
        updatedAt: nowIso,
      });
    }
  }
}

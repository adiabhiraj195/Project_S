import { describe, expect, it, vi } from "vitest";
import {
  ReviewApprovalService,
  type CharacterEntity,
  type EpisodeEntity,
  type EpisodeVersionEntity,
  type PlotThreadEntity,
  type ProposedMemoryChangeEntity,
  type RepositoryRegistry,
  type UnitOfWork,
} from "../src/index.js";

const USER_ID = "10000000-0000-4000-8000-000000000001";
const UNIVERSE_ID = "20000000-0000-4000-8000-000000000001";
const EPISODE_ID = "30000000-0000-4000-8000-000000000001";
const VERSION_ID = "40000000-0000-4000-8000-000000000001";
const THREAD_ID = "50000000-0000-4000-8000-000000000001";
const CHAR_ID = "60000000-0000-4000-8000-000000000001";
const RUN_ID = "70000000-0000-4000-8000-000000000001";

function createBaseFixture(proposals: ProposedMemoryChangeEntity[]) {
  const now = new Date();
  const episode: EpisodeEntity = {
    id: EPISODE_ID,
    universeId: UNIVERSE_ID,
    storyArcId: null,
    roadmapItemId: null,
    type: "standalone",
    title: "Signal Silence",
    synopsis: "Synopsis",
    durationMinutes: 7,
    narrationWordsPerMinute: 145,
    format: "audio_drama",
    status: "review",
    currentDraftVersion: 2,
    publishedVersionId: null,
    createdAt: now,
    updatedAt: now,
  };

  const version: EpisodeVersionEntity = {
    id: VERSION_ID,
    episodeId: EPISODE_ID,
    version: 2,
    structuredContent: {
      schemaVersion: 1,
      episodeTitle: "Signal Silence",
      synopsis: "Synopsis",
      format: "audio_drama",
      scenes: [
        {
          id: "scene_1",
          sequence: 1,
          heading: "INT. BRIEFING ROOM",
          locationId: null,
          environment: "Room",
          time: "Night",
          mood: "Tense",
          visualDescription: "Dim",
          continuityNotes: [],
          charactersPresent: [CHAR_ID],
          soundDesign: [],
          transition: "cut",
          beats: [{ id: "beat_1", type: "narration", text: "Silence." }],
        },
      ],
    },
    renderedContent: "Silence.",
    wordCount: 1,
    narrationWordCount: 1,
    generationRunId: null,
    qualityEvaluation: null,
    continuityReport: null,
    isPublished: false,
    createdBy: USER_ID,
    changeSummary: null,
    createdAt: now,
  };

  const thread: PlotThreadEntity = {
    id: THREAD_ID,
    universeId: UNIVERSE_ID,
    storyArcId: null,
    title: "Fifth Prototype Ghost Bomb",
    description: "Locate the fifth prototype",
    status: "active",
    introducedByEpisodeId: null,
    resolvedByEpisodeId: null,
    metadata: {},
    createdAt: now,
    updatedAt: now,
  };

  const character: CharacterEntity = {
    id: CHAR_ID,
    universeId: UNIVERSE_ID,
    name: "Sol Riven",
    aliases: [],
    role: "Operative",
    profile: {
      personalityTraits: [],
      motivations: [],
      goals: [],
      fears: [],
      weaknessesAndLimitations: [],
      skillsAndAbilities: [],
      secrets: [],
      valuesAndBeliefs: [],
    },
    voiceProfile: { voiceDescription: "Calm" },
    currentState: {
      locationId: null,
      physicalCondition: "healthy",
      emotionalState: "focused",
      possessions: [],
      injuries: [],
      activeGoals: [],
    },
    status: "active",
    version: 1,
    createdAt: now,
    updatedAt: now,
  };

  const updatePlotThread = vi.fn((_id: string, data: Partial<PlotThreadEntity>) =>
    Promise.resolve({ ...thread, ...data }),
  );
  const createPlotThread = vi.fn((input: Record<string, unknown>) =>
    Promise.resolve({
      ...thread,
      ...input,
      id: "50000000-0000-4000-8000-000000000002",
    }),
  );
  const updateCharacterWithVersion = vi.fn(
    (_id: string, _expected: number, data: Partial<CharacterEntity>) =>
      Promise.resolve({ ...character, ...data }),
  );
  const findCharacterById = vi.fn((id: string) =>
    Promise.resolve(id === CHAR_ID ? character : null),
  );
  const createCharacterKnowledge = vi.fn((input: Record<string, unknown>) =>
    Promise.resolve({
      id: "80000000-0000-4000-8000-000000000001",
      validFrom: now,
      createdAt: now,
      updatedAt: now,
      ...input,
    }),
  );
  const createWorldRule = vi.fn((input: Record<string, unknown>) =>
    Promise.resolve({
      id: "90000000-0000-4000-8000-000000000001",
      createdAt: now,
      updatedAt: now,
      ...input,
    }),
  );

  let seq = 0;
  const repos = {
    universes: {
      findById: vi.fn(() =>
        Promise.resolve({
          id: UNIVERSE_ID,
          ownerId: USER_ID,
          status: "approved",
        }),
      ),
    },
    episodes: {
      findById: vi.fn(() => Promise.resolve(episode)),
      findVersionByNumber: vi.fn(() => Promise.resolve(version)),
      updateDraftWithConcurrency: vi.fn(
        (_id: string, _ver: number, data: Partial<EpisodeEntity>) =>
          Promise.resolve({ ...episode, ...data }),
      ),
      markVersionPublished: vi.fn(() => Promise.resolve({ ...version, isPublished: true })),
    },
    proposedChanges: {
      listByEpisodeVersion: vi.fn(() => Promise.resolve(proposals)),
      update: vi.fn((id: string, data: Partial<ProposedMemoryChangeEntity>) => {
        const found = proposals.find((p) => p.id === id);
        if (!found) throw new Error(`Proposal ${id} not found`);
        return Promise.resolve({ ...found, ...data });
      }),
    },
    canonAndMemory: {
      findCanonicalEventByProposalId: vi.fn(() => Promise.resolve(null)),
      getNextEffectiveSequence: vi.fn(() => Promise.resolve(++seq)),
      createCanonicalEvent: vi.fn((input: Record<string, unknown>) =>
        Promise.resolve({
          id: `ce-${seq}`,
          approvedAt: now,
          createdAt: now,
          ...input,
        }),
      ),
      findPlotThreadById: vi.fn((id: string) =>
        Promise.resolve(id === THREAD_ID ? thread : null),
      ),
      updatePlotThread,
      createPlotThread,
      createCharacterKnowledge,
    },
    characters: {
      findById: findCharacterById,
      updateWithVersion: updateCharacterWithVersion,
      create: vi.fn(),
    },
    relationships: {
      findById: vi.fn(() => Promise.resolve(null)),
      findByPairAndScope: vi.fn(() => Promise.resolve(null)),
      updateWithVersion: vi.fn(),
      addEvent: vi.fn(),
    },
    worldRules: {
      create: createWorldRule,
    },
    locations: {
      create: vi.fn(),
    },
    storyArcs: {
      findById: vi.fn(() => Promise.resolve(null)),
      updateRoadmapItem: vi.fn(),
      updateWithVersion: vi.fn(),
    },
    generationRuns: {
      update: vi.fn(),
    },
    auditLogs: {
      create: vi.fn(() => Promise.resolve({})),
    },
    outbox: {
      create: vi.fn(() => Promise.resolve({})),
    },
  } as unknown as RepositoryRegistry;

  const uow: UnitOfWork = {
    runInTransaction: async (fn) => fn(repos),
  };

  return {
    service: new ReviewApprovalService(repos, uow),
    spies: {
      updatePlotThread,
      createPlotThread,
      updateCharacterWithVersion,
      createCharacterKnowledge,
      createWorldRule,
      findCharacterById,
    },
  };
}

function makeProposal(
  overrides: Partial<ProposedMemoryChangeEntity>,
): ProposedMemoryChangeEntity {
  const now = new Date();
  return {
    id: "aaaaaaaa-0000-4000-8000-000000000001",
    generationRunId: RUN_ID,
    episodeId: EPISODE_ID,
    episodeVersionId: VERSION_ID,
    changeType: "WORLD_EVENT",
    scope: "EPISODE",
    targetEntityType: "Universe",
    targetEntityId: null,
    targetEntityLabel: "Event",
    proposal: {},
    evidence: [{ sceneId: "scene_1", beatId: "beat_1" }],
    rationale: "Rationale",
    confidence: 0.9,
    potentialConflicts: [],
    requiresUserApproval: true,
    severity: "warning",
    status: "pending",
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("ReviewApprovalService proposal normalization", () => {
  it("normalizes non-enum plot thread statuses, character statuses, knowledge fields, and non-UUID entity IDs when publishing", async () => {
    const proposals: ProposedMemoryChangeEntity[] = [
      makeProposal({
        id: "aaaaaaaa-0000-4000-8000-000000000001",
        changeType: "PLOT_THREAD_CHANGE",
        scope: "ARC",
        targetEntityType: "PlotThread",
        targetEntityId: THREAD_ID,
        proposal: { status: "recovery_initiated" },
      }),
      makeProposal({
        id: "aaaaaaaa-0000-4000-8000-000000000002",
        changeType: "PLOT_THREAD_CHANGE",
        scope: "EPISODE",
        targetEntityType: "PlotThread",
        targetEntityId: null,
        targetEntityLabel: "Side Quest",
        proposal: { status: "completed" },
      }),
      makeProposal({
        id: "aaaaaaaa-0000-4000-8000-000000000003",
        changeType: "CHARACTER_STATE_CHANGE",
        scope: "CHARACTER",
        targetEntityType: "Character",
        targetEntityId: CHAR_ID,
        proposal: { status: "wounded", emotionalState: "resolute" },
      }),
      makeProposal({
        id: "aaaaaaaa-0000-4000-8000-000000000004",
        changeType: "CHARACTER_KNOWLEDGE_CHANGE",
        scope: "CHARACTER",
        targetEntityType: "Character",
        targetEntityId: CHAR_ID,
        proposal: {
          knowledge: "Corridor closes in 30 minutes.",
          knowledgeState: "discovered",
          sourceType: "observed",
          sourceCharacterId: "Viktor Klaas",
        },
      }),
      makeProposal({
        id: "aaaaaaaa-0000-4000-8000-000000000005",
        changeType: "CHARACTER_STATE_CHANGE",
        scope: "CHARACTER",
        targetEntityType: "Character",
        targetEntityId: "non-uuid-char-id",
        proposal: { emotionalState: "calm" },
      }),
      makeProposal({
        id: "aaaaaaaa-0000-4000-8000-000000000006",
        changeType: "WORLD_RULE_ADDITION",
        scope: "UNIVERSE",
        targetEntityType: "WorldRule",
        targetEntityId: null,
        proposal: {
          title: "Deep Pressure Limit",
          constraintType: "restricted",
          severity: "critical",
        },
      }),
    ];

    const { service, spies } = createBaseFixture(proposals);
    const result = await service.publishEpisodeWithReview({
      userId: USER_ID,
      episodeId: EPISODE_ID,
      input: {
        draftVersion: 2,
        decision: "approve",
        approvedProposalIds: proposals.map((p) => p.id),
        rejectedProposalIds: [],
        intentionalWarningNotes: {},
      },
    });

    expect(result.episode.status).toBe("published");
    expect(result.appliedProposalIds).toHaveLength(6);

    expect(spies.updatePlotThread).toHaveBeenCalledWith(THREAD_ID, {
      status: "active",
      metadata: {
        lastUpdatedByProposalId: "aaaaaaaa-0000-4000-8000-000000000001",
        lastProposedStatus: "recovery_initiated",
      },
    });

    expect(spies.createPlotThread).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "resolved",
        resolvedByEpisodeId: EPISODE_ID,
      }),
    );

    const charUpdateCall = spies.updateCharacterWithVersion.mock.calls[0];
    expect(charUpdateCall?.[0]).toBe(CHAR_ID);
    expect(charUpdateCall?.[1]).toBe(1);
    expect(charUpdateCall?.[2].status).toBe("active");
    expect(charUpdateCall?.[2].currentState?.emotionalState).toBe("resolute");

    expect(spies.createCharacterKnowledge).toHaveBeenCalledWith(
      expect.objectContaining({
        factSummary: "Corridor closes in 30 minutes.",
        knowledgeState: "knows",
        sourceType: "witnessed",
        sourceCharacterId: null,
      }),
    );

    expect(spies.findCharacterById).not.toHaveBeenCalledWith("non-uuid-char-id");

    expect(spies.createWorldRule).toHaveBeenCalledWith(
      expect.objectContaining({
        constraintType: "limited",
        severity: "soft",
      }),
    );
  });
});

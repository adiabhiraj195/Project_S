import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type {
  SourceStoryBlueprint,
  StoryPreservationReport,
  StructuredEpisode,
} from "@story-engine/contracts";
import { ConflictError, NotFoundError, ValidationError } from "@story-engine/shared";
import {
  buildSourceEpisodeRepresentation,
  computeSourceVersionHash,
  EpisodeConversionService,
  isEpisodeEligibleForConversion,
  isVersionApproved,
  mergeStoryPreservationReports,
  resolveVersionOutputFormat,
  runDeterministicStoryPreservationChecks,
  type AuditLogEntity,
  type AuditLogRepository,
  type CharacterEntity,
  type EpisodeEntity,
  type EpisodeRepository,
  type EpisodeVersionEntity,
  type GenerationRunEntity,
  type GenerationRunRepository,
  type LocationEntity,
  type RepositoryRegistry,
  type UnitOfWork,
  type UniverseEntity,
  type UniverseRepository,
} from "../src/index.js";

function makeStructuredEpisode(params: {
  format: StructuredEpisode["format"];
  characterIds: string[];
  locationId: string | null;
  withIfBranches?: { includeAnchors: boolean; includeCanonPath: boolean };
}): StructuredEpisode {
  const charA = params.characterIds[0] ?? "char_cora";
  const charB = params.characterIds[1] ?? charA;
  const baseScenes: StructuredEpisode["scenes"] = [
    {
      id: "sc_1",
      sequence: 1,
      heading: "North Spire Gallery",
      locationId: params.locationId,
      environment: "Salt-sprayed stone gallery",
      time: "Night",
      mood: "Tense",
      visualDescription: "Lantern glass vibrates in the storm.",
      continuityNotes: [],
      charactersPresent: [charA, charB],
      beats: [
        {
          id: "b_1",
          type: "narration",
          text: "Rain lashed the brass turret while Cora calibrated the acoustic receiver.",
        },
        {
          id: "b_2",
          type: "dialogue",
          speakerCharacterId: charA,
          text: "The false chime originates from submerged Tower Four.",
        },
        {
          id: "b_3",
          type: "dialogue",
          speakerCharacterId: charB,
          text: "Cylinder locked. Hold the shutter until dead tide clears.",
        },
      ],
      soundDesign: [],
      transition: "cut",
    },
  ];

  if (params.format === "interactive_fiction" && params.withIfBranches) {
    return {
      schemaVersion: 1,
      episodeTitle: "Echoes Across the Narrows",
      synopsis: "Cora and Maren isolate the counterfeit beacon.",
      format: "interactive_fiction",
      outputFormat: "interactive_fiction",
      scenes: baseScenes,
      formatPayload: {
        schemaVersion: 1,
        outputFormat: "interactive_fiction",
        episodeTitle: "Echoes Across the Narrows",
        synopsis: "Cora and Maren isolate the counterfeit beacon.",
        startNodeId: "node_start",
        initialState: { beaconRecorded: false },
        canonAnchors: params.withIfBranches.includeAnchors
          ? [
              "Cora detects the counterfeit signal beneath Tower Four.",
              "Maren records proof on wax cylinder before dead tide closes.",
            ]
          : [],
        nodes: [
          {
            id: "node_start",
            sequence: 1,
            title: "Lantern Gallery Watch",
            locationId: params.locationId,
            time: "Night",
            mood: "Tense",
            charactersPresent: [charA, charB],
            continuityNotes: [],
            narrativeText: "The acoustic receiver locks onto submerged Tower Four.",
            stateChanges: {},
            isEnding: false,
            choices: [
              {
                id: "ch_canon",
                label: "Record the signal on wax cylinder",
                targetNodeId: "node_canon_end",
                consequenceSummary: "Locks undeniable acoustic proof.",
                stateEffects: { beaconRecorded: true },
                isCanonPath: params.withIfBranches.includeCanonPath,
              },
              {
                id: "ch_alt",
                label: "Abandon the shutter immediately",
                targetNodeId: "node_alt_end",
                consequenceSummary: "Hypothetical alternate divergence.",
                stateEffects: { beaconRecorded: false },
                isCanonPath: false,
              },
            ],
          },
          {
            id: "node_canon_end",
            sequence: 2,
            title: "Canon Recording Locked",
            locationId: params.locationId,
            time: "Night",
            mood: "Resolved",
            charactersPresent: [charA, charB],
            continuityNotes: [],
            narrativeText: "Cora and Maren secure the cylinder before dead tide passes.",
            stateChanges: { beaconRecorded: true },
            isEnding: true,
            endingType: params.withIfBranches.includeCanonPath
              ? "canon_continuation"
              : "alternate_outcome",
            choices: [],
          },
          {
            id: "node_alt_end",
            sequence: 3,
            title: "Darkened Gallery",
            locationId: params.locationId,
            time: "Night",
            mood: "Uncertain",
            charactersPresent: [charA, charB],
            continuityNotes: [],
            narrativeText: "The lens goes dark without recording.",
            stateChanges: {},
            isEnding: true,
            endingType: "alternate_outcome",
            choices: [],
          },
        ],
      },
    };
  }

  return {
    schemaVersion: 1,
    episodeTitle: "Echoes Across the Narrows",
    synopsis: "Cora and Maren isolate the counterfeit beacon.",
    format: params.format,
    outputFormat: params.format,
    scenes: baseScenes,
  };
}

function createConversionTestHarness() {
  const userId = randomUUID();
  const universeId = randomUUID();
  const episodeId = randomUUID();
  const sourceVersionId = randomUUID();
  const charAId = randomUUID();
  const charBId = randomUUID();
  const locId = randomUUID();
  const now = new Date("2026-12-01T12:00:00Z");

  const universe: UniverseEntity = {
    id: universeId,
    ownerId: userId,
    name: "Tidewall Harbor",
    slug: "tidewall-harbor",
    description: "Stormy lighthouse archipelago guarding the channel.",
    premise: "Maritime acoustic mystery.",
    genre: "Maritime Mystery",
    subgenres: [],
    tone: "Tense",
    targetAudience: "Adult",
    contentBoundaries: { ageRating: "PG-13", exclusions: [] },
    worldOverview: "Fogbound lighthouse network.",
    geographySummary: "Volcanic sea stacks.",
    historyAndTimeline: { summary: "Constructed before the dead tide.", eras: [] },
    societyAndCulture: "Watch keepers maintain harmonic lenses.",
    factions: [],
    powerOrTechSystems: { overview: "Harmonic prisms", limitations: [], costs: [] },
    centralConflicts: ["Sabotaged harbor beacons"],
    centralMysteries: ["Counterfeit chime from Tower Four"],
    status: "approved",
    currentVersion: 1,
    isSample: false,
    createdAt: now,
    updatedAt: now,
  };

  const characters: CharacterEntity[] = [
    {
      id: charAId,
      universeId,
      name: "Cora Vance",
      aliases: [],
      role: "protagonist",
      profile: {
        personalityTraits: ["focused"],
        motivations: ["Expose false beacon"],
        goals: ["Locate submerged transmitter"],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: ["Acoustic bearings"],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Clear measured alto" },
      currentState: {
        locationId: locId,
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
    },
    {
      id: charBId,
      universeId,
      name: "Maren Solis",
      aliases: [],
      role: "ally",
      profile: {
        personalityTraits: ["steady"],
        motivations: ["Protect harbor watch"],
        goals: ["Record acoustic proof"],
        fears: [],
        weaknessesAndLimitations: [],
        skillsAndAbilities: ["Wax cylinder telemetry"],
        secrets: [],
        valuesAndBeliefs: [],
      },
      voiceProfile: { voiceDescription: "Calm crisp baritone" },
      currentState: {
        locationId: locId,
        physicalCondition: "healthy",
        emotionalState: "composed",
        possessions: [],
        injuries: [],
        activeGoals: [],
      },
      status: "active",
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const locations: LocationEntity[] = [
    {
      id: locId,
      universeId,
      name: "North Spire Gallery",
      description: "Glass-enclosed upper gallery of North Spire lighthouse.",
      region: "Outer Narrows",
      attributes: {},
      status: "active",
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const episode: EpisodeEntity = {
    id: episodeId,
    universeId,
    storyArcId: null,
    roadmapItemId: null,
    type: "standalone",
    title: "Echoes Across the Narrows",
    synopsis: "Cora and Maren track the counterfeit chime.",
    durationMinutes: 6,
    narrationWordsPerMinute: 145,
    format: "novel_prose",
    outputFormat: "novel_prose",
    status: "published",
    currentDraftVersion: 1,
    publishedVersionId: sourceVersionId,
    createdAt: now,
    updatedAt: now,
  };

  const sourceStructured = makeStructuredEpisode({
    format: "novel_prose",
    characterIds: [charAId, charBId],
    locationId: locId,
  });

  const initialSourceVersion: EpisodeVersionEntity = {
    id: sourceVersionId,
    episodeId,
    version: 1,
    outputFormat: "novel_prose",
    sourceVersionId: null,
    sourceFormat: null,
    structuredContent: sourceStructured,
    renderedContent: "Cora checked the acoustic bearing toward submerged Tower Four.",
    wordCount: 95,
    narrationWordCount: 95,
    generationRunId: null,
    generationStatus: "completed",
    reviewStatus: "approved",
    qualityEvaluation: null,
    continuityReport: null,
    storyPreservationReport: null,
    isPublished: true,
    createdBy: userId,
    approvedBy: userId,
    approvedAt: now,
    reviewComment: null,
    changeSummary: "Initial approved novel prose",
    generationMetadata: {},
    createdAt: now,
  };

  const versions = new Map<string, EpisodeVersionEntity>();
  versions.set(sourceVersionId, initialSourceVersion);

  const runs = new Map<string, GenerationRunEntity>();
  const auditLogs: AuditLogEntity[] = [];

  const universesRepo: Partial<UniverseRepository> = {
    findById: (id) => Promise.resolve(id === universe.id ? universe : null),
  };

  const updateVersionFn = (
    versionId: string,
    data: Partial<Omit<EpisodeVersionEntity, "id" | "episodeId" | "version" | "createdAt">>,
  ): Promise<EpisodeVersionEntity> => {
    const existing = versions.get(versionId);
    if (!existing) return Promise.reject(new Error(`Missing version ${versionId}`));
    const next: EpisodeVersionEntity = { ...existing, ...data };
    versions.set(versionId, next);
    return Promise.resolve({ ...next });
  };

  const episodesRepo: Partial<EpisodeRepository> = {
    findById: (id) => Promise.resolve(id === episode.id ? { ...episode } : null),
    findVersionById: (id) => {
      const v = versions.get(id);
      return Promise.resolve(v ? { ...v } : null);
    },
    listVersions: (epId) =>
      Promise.resolve(
        Array.from(versions.values())
          .filter((v) => v.episodeId === epId)
          .sort((a, b) => b.version - a.version),
      ),
    allocateNextVersionNumber: (epId) => {
      const max = Array.from(versions.values())
        .filter((v) => v.episodeId === epId)
        .reduce((acc, v) => Math.max(acc, v.version), 0);
      return Promise.resolve(max + 1);
    },
    createVersion: (input) => {
      const id = input.id ?? randomUUID();
      const created: EpisodeVersionEntity = {
        id,
        episodeId: input.episodeId,
        version: input.version,
        outputFormat: input.outputFormat,
        sourceVersionId: input.sourceVersionId ?? null,
        sourceFormat: input.sourceFormat ?? null,
        structuredContent: input.structuredContent,
        renderedContent: input.renderedContent,
        wordCount: input.wordCount,
        narrationWordCount: input.narrationWordCount,
        generationRunId: input.generationRunId,
        generationStatus: input.generationStatus ?? "completed",
        reviewStatus: input.reviewStatus ?? "pending_review",
        qualityEvaluation: input.qualityEvaluation,
        continuityReport: input.continuityReport,
        storyPreservationReport: input.storyPreservationReport ?? null,
        isPublished: input.isPublished,
        createdBy: input.createdBy,
        approvedBy: input.approvedBy ?? null,
        approvedAt: input.approvedAt ?? null,
        reviewComment: input.reviewComment ?? null,
        changeSummary: input.changeSummary,
        generationMetadata: input.generationMetadata ?? {},
        createdAt: new Date(),
      };
      versions.set(id, created);
      return Promise.resolve({ ...created });
    },
    updateVersion: updateVersionFn,
  };

  const runsRepo: Partial<GenerationRunRepository> = {
    create: (input) => {
      const id = input.id ?? randomUUID();
      const created: GenerationRunEntity = {
        id,
        userId: input.userId,
        universeId: input.universeId,
        storyArcId: input.storyArcId,
        episodeId: input.episodeId,
        workflowType: input.workflowType,
        status: input.status,
        idempotencyKey: input.idempotencyKey,
        currentNode: input.currentNode,
        input: input.input,
        result: input.result,
        error: input.error,
        threadId: input.threadId,
        checkpointRef: input.checkpointRef,
        promptVersion: input.promptVersion,
        modelMetadata: input.modelMetadata,
        usage: input.usage,
        startedAt: input.startedAt,
        completedAt: input.completedAt,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      runs.set(id, created);
      return Promise.resolve({ ...created });
    },
    findById: (id) => {
      const r = runs.get(id);
      return Promise.resolve(r ? { ...r } : null);
    },
    findByIdempotencyKey: (key) => {
      const r = Array.from(runs.values()).find((item) => item.idempotencyKey === key);
      return Promise.resolve(r ? { ...r } : null);
    },
    findActiveConversionForEpisode: (epId, targetFormat) => {
      const r = Array.from(runs.values()).find(
        (item) =>
          item.episodeId === epId &&
          item.workflowType === "episode_format_conversion" &&
          item.input["targetFormat"] === targetFormat &&
          (item.status === "queued" || item.status === "running" || item.status === "revising"),
      );
      return Promise.resolve(r ? { ...r } : null);
    },
    update: (id, data) => {
      const existing = runs.get(id);
      if (!existing) return Promise.reject(new Error(`Missing run ${id}`));
      const next: GenerationRunEntity = { ...existing, ...data, updatedAt: new Date() };
      runs.set(id, next);
      return Promise.resolve({ ...next });
    },
  };

  const auditLogsRepo: Partial<AuditLogRepository> = {
    create: (input) => {
      const log: AuditLogEntity = {
        id: randomUUID(),
        userId: input.userId,
        universeId: input.universeId,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        before: input.before,
        after: input.after,
        metadata: input.metadata,
        createdAt: new Date(),
      };
      auditLogs.push(log);
      return Promise.resolve(log);
    },
  };

  const repos: RepositoryRegistry = {
    users: {} as RepositoryRegistry["users"],
    sessions: {} as RepositoryRegistry["sessions"],
    universes: universesRepo as UniverseRepository,
    worldRules: {} as RepositoryRegistry["worldRules"],
    locations: {} as RepositoryRegistry["locations"],
    characters: {} as RepositoryRegistry["characters"],
    relationships: {} as RepositoryRegistry["relationships"],
    storyArcs: {} as RepositoryRegistry["storyArcs"],
    episodes: episodesRepo as EpisodeRepository,
    canonAndMemory: {} as RepositoryRegistry["canonAndMemory"],
    proposedChanges: {} as RepositoryRegistry["proposedChanges"],
    generationRuns: runsRepo as GenerationRunRepository,
    auditLogs: auditLogsRepo as AuditLogRepository,
    outbox: {} as RepositoryRegistry["outbox"],
    creationSessions: {} as RepositoryRegistry["creationSessions"],
    creationMessages: {} as RepositoryRegistry["creationMessages"],
    creationArtifacts: {} as RepositoryRegistry["creationArtifacts"],
    creationAnalytics: {} as RepositoryRegistry["creationAnalytics"],
  };

  const uow: UnitOfWork = {
    runInTransaction: (fn) => fn(repos),
  };

  return {
    userId,
    universe,
    characters,
    locations,
    episode,
    sourceVersionId,
    sourceVersion: initialSourceVersion,
    charAId,
    charBId,
    locId,
    versions,
    runs,
    auditLogs,
    repos,
    updateVersionFn,
    createVersionFn: async (
      input: Parameters<EpisodeRepository["createVersion"]>[0],
    ) => (episodesRepo.createVersion ? episodesRepo.createVersion(input) : initialSourceVersion),
    updateRunFn: async (id: string, data: Partial<GenerationRunEntity>) =>
      runsRepo.update ? runsRepo.update(id, data) : Promise.reject(new Error("missing update")),
    uow,
    service: new EpisodeConversionService(repos, uow),
  };
}

describe("story preservation rules", () => {
  it("resolves format, eligibility, approval, and immutable hash cleanly (including legacy versions)", () => {
    const h = createConversionTestHarness();
    const legacyVersion: EpisodeVersionEntity = {
      ...h.sourceVersion,
      outputFormat: undefined,
      reviewStatus: undefined,
      generationStatus: undefined,
      isPublished: true,
    };

    expect(resolveVersionOutputFormat(h.episode, legacyVersion)).toBe("novel_prose");
    expect(isEpisodeEligibleForConversion(h.episode)).toBe(true);
    expect(isEpisodeEligibleForConversion({ status: "review" })).toBe(false);
    expect(isEpisodeEligibleForConversion({ status: "rejected" })).toBe(false);
    expect(isEpisodeEligibleForConversion({ status: "generating" })).toBe(false);
    expect(isVersionApproved(h.episode, legacyVersion)).toBe(true);

    const hashA = computeSourceVersionHash(legacyVersion);
    const hashB = computeSourceVersionHash({
      ...legacyVersion,
      renderedContent: `${legacyVersion.renderedContent} modified`,
    });
    expect(hashA).not.toBe(hashB);

    const repr = buildSourceEpisodeRepresentation({
      episode: h.episode,
      sourceVersion: legacyVersion,
    });
    expect(repr.sourceFormat).toBe("novel_prose");
    expect(repr.participantCharacterIds).toContain(h.charAId);
    expect(repr.locationIds).toContain(h.locId);
  });

  it("does not treat superficial wording changes in valid screenplay conversion as blockers", () => {
    const h = createConversionTestHarness();
    const blueprint: SourceStoryBlueprint = {
      schemaVersion: 1,
      sourceVersionId: h.sourceVersion.id,
      sourceFormat: "novel_prose",
      episodeTitle: h.episode.title,
      synopsis: h.episode.synopsis,
      objective: "Isolate Tower Four signal",
      hook: "Tuning fork bearing locks onto a sunken tower.",
      storyEvents: [
        {
          id: "ev_1",
          sequence: 1,
          summary: "Cora identifies false beacon under Tower Four",
          involvedCharacterIds: [h.charAId, h.charBId],
          locationId: h.locId,
          outcome: "Maren captures acoustic proof on cylinder",
          isCanonCritical: true,
        },
      ],
      characterParticipation: [
        {
          characterId: h.charAId,
          characterName: "Cora Vance",
          motivations: ["Expose false beacon"],
          keyActions: ["Checks tuning fork bearing"],
          dialogueIntents: ["Warns Maren about Tower Four"],
        },
        {
          characterId: h.charBId,
          characterName: "Maren Solis",
          motivations: ["Protect harbor watch"],
          keyActions: ["Locks cylinder shutter"],
          dialogueIntents: ["Confirms recording"],
        },
      ],
      revelations: ["Submerged Tower Four is transmitting"],
      conflictsAndOutcomes: [
        {
          conflict: "Storm interference threatens recording",
          outcome: "Wax cylinder captures proof before dead tide closes",
        },
      ],
      episodeEnding: "Both keepers lock the shutter with the cylinder secured.",
      continuityConstraints: ["Standard watch equipment operational"],
      untranslatableOrFormatSpecificElements: [],
    };

    const screenplayConverted = makeStructuredEpisode({
      format: "screenplay",
      characterIds: [h.charAId, h.charBId],
      locationId: h.locId,
    });

    const findings = runDeterministicStoryPreservationChecks({
      blueprint,
      sourceVersion: h.sourceVersion,
      convertedStructured: screenplayConverted,
      convertedRenderedText:
        "INT. NORTH SPIRE GALLERY - NIGHT\nRain lashes glass. CORA VANCE studies the bearing. MAREN SOLIS locks the cylinder.",
      targetFormat: "screenplay",
      characters: h.characters,
      locations: h.locations,
    });

    expect(findings).toEqual([]);
  });

  it("flags unknown characters, missing major participants, and missing interactive_fiction canon separation", () => {
    const h = createConversionTestHarness();
    const blueprint: SourceStoryBlueprint = {
      schemaVersion: 1,
      sourceVersionId: h.sourceVersion.id,
      sourceFormat: "novel_prose",
      episodeTitle: h.episode.title,
      synopsis: h.episode.synopsis,
      objective: "Isolate Tower Four signal",
      hook: "Tuning fork locks onto sunken tower.",
      storyEvents: [
        {
          id: "ev_1",
          sequence: 1,
          summary: "Cora and Maren record the chime",
          involvedCharacterIds: [h.charAId, h.charBId],
          locationId: h.locId,
          outcome: "Proof captured",
          isCanonCritical: true,
        },
      ],
      characterParticipation: [
        {
          characterId: h.charAId,
          characterName: "Cora Vance",
          motivations: ["Expose false beacon"],
          keyActions: ["Checks bearing"],
          dialogueIntents: ["Alerts Maren"],
        },
        {
          characterId: h.charBId,
          characterName: "Maren Solis",
          motivations: ["Protect watch"],
          keyActions: ["Records proof"],
          dialogueIntents: ["Confirms cylinder"],
        },
      ],
      revelations: [],
      conflictsAndOutcomes: [],
      episodeEnding: "Cylinder recorded.",
      continuityConstraints: [],
      untranslatableOrFormatSpecificElements: [],
    };

    const brokenConverted = makeStructuredEpisode({
      format: "interactive_fiction",
      characterIds: [h.charAId, "invented_stranger_id"],
      locationId: "invented_loc_id",
      withIfBranches: { includeAnchors: false, includeCanonPath: false },
    });

    const findings = runDeterministicStoryPreservationChecks({
      blueprint,
      sourceVersion: h.sourceVersion,
      convertedStructured: brokenConverted,
      convertedRenderedText: "Cora wanders alone in an invented place.",
      targetFormat: "interactive_fiction",
      characters: h.characters,
      locations: h.locations,
    });

    expect(findings.some((f) => f.category === "changed_character_identity")).toBe(true);
    expect(findings.some((f) => f.category === "continuity_mismatch")).toBe(true);
    expect(findings.some((f) => f.category === "missing_character_participation")).toBe(true);
    expect(findings.some((f) => f.category === "inconsistent_ending")).toBe(true);

    const merged = mergeStoryPreservationReports({
      sourceVersionId: h.sourceVersion.id,
      sourceFormat: "novel_prose",
      targetFormat: "interactive_fiction",
      deterministicFindings: findings,
      llmReport: {
        schemaVersion: 1,
        sourceVersionId: h.sourceVersion.id,
        sourceFormat: "novel_prose",
        targetFormat: "interactive_fiction",
        preservationScore: 9.2,
        passed: true,
        blockerCount: 0,
        warningCount: 0,
        suggestionCount: 0,
        summary: "LLM optimistic summary",
        findings: [],
      },
    });
    expect(merged.passed).toBe(false);
    expect(merged.blockerCount).toBeGreaterThanOrEqual(4);
    expect(merged.preservationScore).toBeLessThanOrEqual(5);
  });
});

describe("EpisodeConversionService", () => {
  it("rejects unapproved episodes, unapproved source versions, same-format conversions, and duplicate active conversions", async () => {
    const h = createConversionTestHarness();

    h.episode.status = "review";
    await expect(
      h.service.requestFormatConversion({
        userId: h.userId,
        episodeId: h.episode.id,
        input: { sourceVersionId: h.sourceVersionId, targetFormat: "screenplay" },
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    h.episode.status = "published";
    await expect(
      h.service.requestFormatConversion({
        userId: h.userId,
        episodeId: h.episode.id,
        input: { sourceVersionId: h.sourceVersionId, targetFormat: "novel_prose" },
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    const unapprovedDraftId = randomUUID();
    await h.createVersionFn({
      id: unapprovedDraftId,
      episodeId: h.episode.id,
      version: 2,
      outputFormat: "short_story",
      sourceVersionId: h.sourceVersionId,
      sourceFormat: "novel_prose",
      structuredContent: makeStructuredEpisode({
        format: "short_story",
        characterIds: [h.charAId, h.charBId],
        locationId: h.locId,
      }),
      renderedContent: "Draft short story pending review.",
      wordCount: 50,
      narrationWordCount: 50,
      generationRunId: null,
      generationStatus: "completed",
      reviewStatus: "pending_review",
      qualityEvaluation: null,
      continuityReport: null,
      isPublished: false,
      createdBy: h.userId,
      changeSummary: null,
    });

    await expect(
      h.service.requestFormatConversion({
        userId: h.userId,
        episodeId: h.episode.id,
        input: { sourceVersionId: unapprovedDraftId, targetFormat: "screenplay" },
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    const first = await h.service.requestFormatConversion({
      userId: h.userId,
      episodeId: h.episode.id,
      input: { sourceVersionId: h.sourceVersionId, targetFormat: "screenplay" },
    });
    expect(first.created).toBe(true);
    expect(first.version.generationStatus).toBe("queued");
    expect(first.version.sourceVersionId).toBe(h.sourceVersionId);

    await expect(
      h.service.requestFormatConversion({
        userId: h.userId,
        episodeId: h.episode.id,
        input: { sourceVersionId: h.sourceVersionId, targetFormat: "screenplay" },
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    const second = await h.service.requestFormatConversion({
      userId: h.userId,
      episodeId: h.episode.id,
      input: { sourceVersionId: h.sourceVersionId, targetFormat: "audio_drama" },
    });
    expect(second.created).toBe(true);
    expect(second.version.outputFormat).toBe("audio_drama");
    expect(second.version.version).toBeGreaterThan(first.version.version);
  });

  it("enforces preservation blockers, preserves original canon on approve/reject, supports lineage chaining, and regenerates cleanly", async () => {
    const h = createConversionTestHarness();

    const { version: v2, run: run2 } = await h.service.requestFormatConversion({
      userId: h.userId,
      episodeId: h.episode.id,
      input: { sourceVersionId: h.sourceVersionId, targetFormat: "screenplay" },
    });

    const failingPreservation: StoryPreservationReport = {
      schemaVersion: 1,
      sourceVersionId: h.sourceVersionId,
      sourceFormat: "novel_prose",
      targetFormat: "screenplay",
      preservationScore: 4,
      passed: false,
      blockerCount: 1,
      warningCount: 0,
      suggestionCount: 0,
      summary: "Critical climax missing.",
      findings: [
        {
          id: "sp_1",
          checkType: "llm_assisted",
          category: "missing_event",
          severity: "blocker",
          message: "Wax cylinder recording omitted.",
          acknowledgedAsIntentional: false,
        },
      ],
    };

    await h.updateVersionFn(v2.id, {
      generationStatus: "completed",
      reviewStatus: "pending_review",
      storyPreservationReport: failingPreservation,
    });
    await h.updateRunFn(run2.id, { status: "awaiting_review" });

    await expect(
      h.service.reviewConvertedVersion({
        userId: h.userId,
        episodeId: h.episode.id,
        versionId: v2.id,
        input: { decision: "approve", intentionalWarningNotes: {} },
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    await h.updateVersionFn(v2.id, {
      storyPreservationReport: {
        ...failingPreservation,
        preservationScore: 8.8,
        passed: true,
        blockerCount: 0,
        warningCount: 1,
        summary: "Preserved with minor compression.",
        findings: [
          {
            id: "sp_warn",
            checkType: "llm_assisted",
            category: "changed_dialogue_intent",
            severity: "warning",
            message: "Internal monologue rendered as brief parenthetical.",
            acknowledgedAsIntentional: false,
          },
        ],
      },
    });

    const approvedV2 = await h.service.reviewConvertedVersion({
      userId: h.userId,
      episodeId: h.episode.id,
      versionId: v2.id,
      input: {
        decision: "approve",
        comment: "Clean screenplay adaptation",
        intentionalWarningNotes: { sp_warn: "Standard visual adaptation" },
      },
    });

    expect(approvedV2.version.reviewStatus).toBe("approved");
    expect(approvedV2.version.isPublished).toBe(false);
    expect(approvedV2.version.approvedAt).toBeInstanceOf(Date);
    expect(approvedV2.version.storyPreservationReport?.findings[0]?.acknowledgedAsIntentional).toBe(
      true,
    );
    expect(h.episode.publishedVersionId).toBe(h.sourceVersionId);
    expect(h.versions.get(h.sourceVersionId)?.isPublished).toBe(true);
    expect(h.versions.get(h.sourceVersionId)?.reviewStatus).toBe("approved");

    const { version: v3, run: run3 } = await h.service.requestFormatConversion({
      userId: h.userId,
      episodeId: h.episode.id,
      input: { sourceVersionId: v2.id, targetFormat: "audiobook_narration" },
    });
    expect(v3.sourceVersionId).toBe(v2.id);
    expect(v3.sourceFormat).toBe("screenplay");
    expect(v3.outputFormat).toBe("audiobook_narration");

    await h.updateVersionFn(v3.id, {
      generationStatus: "completed",
      reviewStatus: "pending_review",
    });
    await h.updateRunFn(run3.id, { status: "awaiting_review" });

    const rejectedV3 = await h.service.reviewConvertedVersion({
      userId: h.userId,
      episodeId: h.episode.id,
      versionId: v3.id,
      input: { decision: "reject", comment: "Too stiff", intentionalWarningNotes: {} },
    });
    expect(rejectedV3.version.reviewStatus).toBe("rejected");
    expect(h.versions.get(v2.id)?.reviewStatus).toBe("approved");
    expect(h.versions.get(h.sourceVersionId)?.reviewStatus).toBe("approved");

    const regenerated = await h.service.regenerateConvertedVersion({
      userId: h.userId,
      episodeId: h.episode.id,
      versionId: v3.id,
      input: { instructions: "Use warmer audiobook cadence" },
    });
    expect(regenerated.version.sourceVersionId).toBe(v2.id);
    expect(regenerated.version.outputFormat).toBe("audiobook_narration");
    expect(regenerated.version.version).toBe(4);
    expect(regenerated.run.workflowType).toBe("episode_format_conversion");
  });

  it("throws NotFoundError when reviewing or converting mismatched episode version", async () => {
    const h = createConversionTestHarness();
    await expect(
      h.service.reviewConvertedVersion({
        userId: h.userId,
        episodeId: h.episode.id,
        versionId: randomUUID(),
        input: { decision: "approve", intentionalWarningNotes: {} },
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

import type {
  ArcStatus,
  ArtifactSource,
  ChangeImpactReport,
  ChangePlanScope,
  CreationAnalyticsEventName,
  CreationArtifactStatus,
  CreationArtifactType,
  CreationMessageRole,
  CreationMessageType,
  CreationSessionMode,
  CreationSessionStatus,
  CreationStage,
  CreativeBrief,
  CreativeDecisionOrigin,
  CreativeDecisionStatus,
  CreativeDecisionUpdate,
  ProposedChangeOperation,
  SessionCreativeState,
  StoryChangePlanStatus,
  StoryDependencyProvenance,
  StoryDependencyStatus,
  StoryDependencyType,
  AutoGenerationConfig,
  CharacterCurrentState,
  CharacterProfile,
  CharacterStatus,
  CharacterVoiceProfile,
  ContentBoundaries,
  ContinuityReport,
  EndingType,
  EpisodeStatus,
  EpisodeType,
  EventScope,
  FindingSeverity,
  GenerationRunStatus,
  KnowledgeSource,
  KnowledgeState,
  LocationStatus,
  MemoryLayer,
  OutputFormat,
  PlotThreadStatus,
  ProposalStatus,
  ProposedChangeType,
  QualityEvaluation,
  RelationshipCurrentState,
  RelationshipScope,
  RoadmapItemStatus,
  StoryArcPlan,
  StoryPreservationReport,
  StructuredEpisode,
  UniverseStatus,
  VersionGenerationStatus,
  VersionReviewStatus,
  WorkflowType,
  WorldRuleConstraintType,
  WorldRuleSeverity,
} from "@story-engine/contracts";

export interface PaginationParams {
  cursor?: string | undefined;
  limit: number;
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface UserEntity {
  id: string;
  email: string;
  passwordHash: string;
  displayName: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface SessionEntity {
  id: string;
  userId: string;
  tokenHash: string;
  csrfToken: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface UniverseEntity {
  id: string;
  ownerId: string;
  name: string;
  slug: string;
  description: string;
  premise: string;
  genre: string;
  subgenres: string[];
  tone: string;
  targetAudience: string;
  contentBoundaries: ContentBoundaries;
  worldOverview: string;
  geographySummary: string;
  historyAndTimeline: {
    summary: string;
    eras: Array<{
      id: string;
      eraName: string;
      timeframe: string;
      summary: string;
      keyEvents: string[];
    }>;
  };
  societyAndCulture: string;
  factions: Array<{
    id: string;
    name: string;
    description: string;
    goals: string[];
    influence?: string;
  }>;
  powerOrTechSystems: {
    name?: string;
    overview: string;
    limitations: string[];
    costs: string[];
  };
  centralConflicts: string[];
  centralMysteries: string[];
  status: UniverseStatus;
  currentVersion: number;
  isSample: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface UniverseVersionEntity {
  id: string;
  universeId: string;
  version: number;
  snapshot: Record<string, unknown>;
  createdBy: string;
  changeSummary: string | null;
  createdAt: Date;
}

export interface WorldRuleEntity {
  id: string;
  universeId: string;
  title: string;
  description: string;
  category: string;
  constraintType: WorldRuleConstraintType;
  severity: WorldRuleSeverity;
  examples: string[];
  isCanonical: boolean;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface LocationEntity {
  id: string;
  universeId: string;
  name: string;
  description: string;
  region: string;
  attributes: Record<string, unknown>;
  status: LocationStatus;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CharacterEntity {
  id: string;
  universeId: string;
  name: string;
  aliases: string[];
  role: string;
  profile: CharacterProfile;
  voiceProfile: CharacterVoiceProfile;
  currentState: CharacterCurrentState;
  status: CharacterStatus;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CharacterRelationshipEntity {
  id: string;
  universeId: string;
  sourceCharacterId: string;
  targetCharacterId: string;
  scopeType: RelationshipScope;
  scopeId: string | null;
  scopeKey: string;
  relationshipType: string;
  description: string;
  isSymmetric: boolean;
  currentState: RelationshipCurrentState;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface RelationshipEventEntity {
  id: string;
  relationshipId: string;
  eventId: string | null;
  previousState: RelationshipCurrentState;
  newState: RelationshipCurrentState;
  reason: string;
  episodeId: string | null;
  createdAt: Date;
}

export interface StoryArcEntity {
  id: string;
  universeId: string;
  name: string;
  synopsis: string;
  plan: StoryArcPlan | Record<string, unknown>;
  autoGenerationConfig: AutoGenerationConfig;
  status: ArcStatus;
  currentVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoryArcVersionEntity {
  id: string;
  storyArcId: string;
  version: number;
  snapshot: Record<string, unknown>;
  changeSummary: string | null;
  createdAt: Date;
}

export interface NarrativePhaseEntity {
  id: string;
  storyArcId: string;
  name: string;
  sequence: number;
  description: string;
  objectives: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface EpisodeRoadmapItemEntity {
  id: string;
  storyArcId: string;
  sequence: number;
  title: string;
  premise: string;
  objective: string;
  requiredSetup: string[];
  expectedPayoff: string;
  dependencies: string[];
  focusCharacterIds: string[];
  plotThreadIds: string[];
  expectedCharacterDevelopment: string;
  endingType: EndingType;
  estimatedDurationMinutes: number;
  status: RoadmapItemStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface EpisodeEntity {
  id: string;
  universeId: string;
  storyArcId: string | null;
  roadmapItemId: string | null;
  type: EpisodeType;
  title: string;
  synopsis: string;
  durationMinutes: number;
  narrationWordsPerMinute: number;
  format: OutputFormat;
  outputFormat?: OutputFormat;
  status: EpisodeStatus;
  currentDraftVersion: number;
  publishedVersionId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface EpisodeVersionEntity {
  id: string;
  episodeId: string;
  version: number;
  outputFormat?: OutputFormat;
  sourceVersionId?: string | null;
  sourceFormat?: OutputFormat | null;
  structuredContent: StructuredEpisode;
  renderedContent: string;
  wordCount: number;
  narrationWordCount: number;
  generationRunId: string | null;
  generationStatus?: VersionGenerationStatus;
  reviewStatus?: VersionReviewStatus;
  qualityEvaluation: QualityEvaluation | null;
  continuityReport: ContinuityReport | null;
  storyPreservationReport?: StoryPreservationReport | null;
  isPublished: boolean;
  createdBy: string;
  approvedBy?: string | null;
  approvedAt?: Date | null;
  reviewComment?: string | null;
  changeSummary: string | null;
  generationMetadata?: Record<string, unknown>;
  createdAt: Date;
}

export interface CanonicalEventEntity {
  id: string;
  universeId: string;
  storyArcId: string | null;
  episodeId: string | null;
  episodeVersionId: string | null;
  sourceProposalId: string | null;
  eventType: string;
  scope: EventScope;
  description: string;
  payload: Record<string, unknown>;
  effectiveSequence: number;
  approvedBy: string;
  approvedAt: Date;
  createdAt: Date;
}

export interface CharacterKnowledgeEntity {
  id: string;
  universeId: string;
  characterId: string;
  canonicalEventId: string | null;
  factSummary: string;
  knowledgeState: KnowledgeState;
  sourceType: KnowledgeSource;
  sourceCharacterId: string | null;
  evidence: Array<Record<string, unknown>>;
  confidence: number;
  scopeType: RelationshipScope;
  scopeId: string | null;
  validFrom: Date;
  validUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlotThreadEntity {
  id: string;
  universeId: string;
  storyArcId: string | null;
  title: string;
  description: string;
  status: PlotThreadStatus;
  introducedByEpisodeId: string | null;
  resolvedByEpisodeId: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProposedMemoryChangeEntity {
  id: string;
  generationRunId: string;
  episodeId: string;
  episodeVersionId: string;
  changeType: ProposedChangeType;
  scope: EventScope;
  targetEntityType: string;
  targetEntityId: string | null;
  targetEntityLabel: string | null;
  proposal: Record<string, unknown>;
  evidence: Array<Record<string, unknown>>;
  rationale: string;
  confidence: number;
  potentialConflicts: string[];
  requiresUserApproval: boolean;
  severity: FindingSeverity;
  status: ProposalStatus;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface GenerationRunEntity {
  id: string;
  userId: string;
  universeId: string;
  storyArcId: string | null;
  episodeId: string | null;
  workflowType: WorkflowType;
  status: GenerationRunStatus;
  idempotencyKey: string;
  currentNode: string | null;
  input: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: Record<string, unknown> | null;
  threadId: string;
  checkpointRef: string | null;
  promptVersion: string;
  modelMetadata: Record<string, unknown>;
  usage: Record<string, unknown> | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuditLogEntity {
  id: string;
  userId: string;
  universeId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface OutboxEventEntity {
  id: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  status: "pending" | "processing" | "processed" | "failed";
  attempts: number;
  availableAt: Date;
  processedAt: Date | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlaybackProgressEntity {
  id: string;
  userId: string;
  episodeId: string;
  episodeVersionId: string;
  positionSeconds: number;
  completed: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemoryRecordEntity {
  id: string;
  universeId: string;
  storyArcId: string | null;
  characterId: string | null;
  episodeId: string | null;
  memoryLayer: MemoryLayer;
  sourceType: string;
  sourceId: string;
  sourceVersion: number;
  chunkIndex: number;
  memoryType: string;
  content: string;
  metadata: Record<string, unknown>;
  embeddingModel: string | null;
  indexedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserRepository {
  findById(id: string): Promise<UserEntity | null>;
  findByEmail(email: string): Promise<UserEntity | null>;
  create(input: { email: string; passwordHash: string; displayName: string }): Promise<UserEntity>;
}

export interface SessionRepository {
  create(input: {
    userId: string;
    tokenHash: string;
    csrfToken: string;
    expiresAt: Date;
    userAgent?: string | null;
    ipAddress?: string | null;
  }): Promise<SessionEntity>;
  findActiveByTokenHash(tokenHash: string, now?: Date): Promise<SessionEntity | null>;
  revokeById(id: string): Promise<void>;
  revokeByTokenHash(tokenHash: string): Promise<void>;
}

export interface UniverseRepository {
  create(
    input: Omit<UniverseEntity, "createdAt" | "updatedAt" | "id"> & { id?: string },
  ): Promise<UniverseEntity>;
  findById(id: string): Promise<UniverseEntity | null>;
  findByOwnerAndSlug(ownerId: string, slug: string): Promise<UniverseEntity | null>;
  listByOwner(
    ownerId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<UniverseEntity>>;
  updateWithVersion(
    id: string,
    expectedVersion: number,
    data: Partial<Omit<UniverseEntity, "id" | "ownerId" | "createdAt" | "updatedAt">>,
  ): Promise<UniverseEntity | null>;
  createVersion(
    input: Omit<UniverseVersionEntity, "id" | "createdAt">,
  ): Promise<UniverseVersionEntity>;
  listVersions(
    universeId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<UniverseVersionEntity>>;
}

export interface WorldRuleRepository {
  listByUniverse(universeId: string): Promise<WorldRuleEntity[]>;
  findById(id: string): Promise<WorldRuleEntity | null>;
  create(
    input: Omit<WorldRuleEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<WorldRuleEntity>;
  update(id: string, data: Partial<WorldRuleEntity>): Promise<WorldRuleEntity>;
  delete(id: string): Promise<void>;
  markAllCanonical(universeId: string): Promise<void>;
  replaceUniverseRules(
    universeId: string,
    rules: Array<Omit<WorldRuleEntity, "id" | "universeId" | "createdAt" | "updatedAt">>,
  ): Promise<WorldRuleEntity[]>;
}

export interface LocationRepository {
  listByUniverse(universeId: string): Promise<LocationEntity[]>;
  findById(id: string): Promise<LocationEntity | null>;
  create(
    input: Omit<LocationEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<LocationEntity>;
  update(id: string, data: Partial<LocationEntity>): Promise<LocationEntity>;
}

export interface CharacterRepository {
  listByUniverse(
    universeId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<CharacterEntity>>;
  listAllByUniverse(universeId: string): Promise<CharacterEntity[]>;
  findById(id: string): Promise<CharacterEntity | null>;
  create(
    input: Omit<CharacterEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<CharacterEntity>;
  updateWithVersion(
    id: string,
    expectedVersion: number,
    data: Partial<Omit<CharacterEntity, "id" | "universeId" | "createdAt" | "updatedAt">>,
  ): Promise<CharacterEntity | null>;
}

export interface RelationshipRepository {
  listByUniverse(
    universeId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<CharacterRelationshipEntity>>;
  listAllByUniverse(
    universeId: string,
    scopeFilter?: { scopeType: RelationshipScope; scopeId?: string | null },
  ): Promise<CharacterRelationshipEntity[]>;
  findById(id: string): Promise<CharacterRelationshipEntity | null>;
  findByPairAndScope(params: {
    universeId: string;
    sourceCharacterId: string;
    targetCharacterId: string;
    scopeType: RelationshipScope;
    scopeKey: string;
  }): Promise<CharacterRelationshipEntity | null>;
  create(
    input: Omit<CharacterRelationshipEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<CharacterRelationshipEntity>;
  updateWithVersion(
    id: string,
    expectedVersion: number,
    data: Partial<
      Omit<CharacterRelationshipEntity, "id" | "universeId" | "createdAt" | "updatedAt">
    >,
  ): Promise<CharacterRelationshipEntity | null>;
  addEvent(
    input: Omit<RelationshipEventEntity, "id" | "createdAt">,
  ): Promise<RelationshipEventEntity>;
  listEvents(relationshipId: string): Promise<RelationshipEventEntity[]>;
}

export interface StoryArcRepository {
  create(
    input: Omit<StoryArcEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<StoryArcEntity>;
  findById(id: string): Promise<StoryArcEntity | null>;
  listByUniverse(
    universeId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<StoryArcEntity>>;
  updateWithVersion(
    id: string,
    expectedVersion: number,
    data: Partial<Omit<StoryArcEntity, "id" | "universeId" | "createdAt" | "updatedAt">>,
  ): Promise<StoryArcEntity | null>;
  createVersion(
    input: Omit<StoryArcVersionEntity, "id" | "createdAt">,
  ): Promise<StoryArcVersionEntity>;
  listVersions(storyArcId: string): Promise<StoryArcVersionEntity[]>;
  listPhases(storyArcId: string): Promise<NarrativePhaseEntity[]>;
  replacePhases(
    storyArcId: string,
    phases: Array<
      Omit<NarrativePhaseEntity, "id" | "storyArcId" | "createdAt" | "updatedAt"> & { id?: string }
    >,
  ): Promise<NarrativePhaseEntity[]>;
  listRoadmapItems(storyArcId: string): Promise<EpisodeRoadmapItemEntity[]>;
  findRoadmapItemById(id: string): Promise<EpisodeRoadmapItemEntity | null>;
  createRoadmapItem(
    input: Omit<EpisodeRoadmapItemEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<EpisodeRoadmapItemEntity>;
  updateRoadmapItem(
    id: string,
    data: Partial<EpisodeRoadmapItemEntity>,
  ): Promise<EpisodeRoadmapItemEntity>;
  deleteRoadmapItem?(id: string): Promise<void>;
  replaceRoadmapItems(
    storyArcId: string,
    items: Array<
      Omit<EpisodeRoadmapItemEntity, "id" | "storyArcId" | "createdAt" | "updatedAt"> & {
        id?: string;
      }
    >,
  ): Promise<EpisodeRoadmapItemEntity[]>;
}

export interface EpisodeRepository {
  create(
    input: Omit<EpisodeEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<EpisodeEntity>;
  findById(id: string): Promise<EpisodeEntity | null>;
  listByUniverse(
    universeId: string,
    pagination: PaginationParams & { storyArcId?: string },
  ): Promise<PaginatedResult<EpisodeEntity>>;
  update(id: string, data: Partial<EpisodeEntity>): Promise<EpisodeEntity>;
  updateDraftWithConcurrency(
    id: string,
    expectedDraftVersion: number,
    data: Partial<Omit<EpisodeEntity, "id" | "universeId" | "createdAt" | "updatedAt">>,
  ): Promise<EpisodeEntity | null>;
  createVersion(
    input: Omit<EpisodeVersionEntity, "id" | "createdAt"> & { id?: string },
  ): Promise<EpisodeVersionEntity>;
  updateVersion?(
    versionId: string,
    data: Partial<Omit<EpisodeVersionEntity, "id" | "episodeId" | "version" | "createdAt">>,
  ): Promise<EpisodeVersionEntity>;
  findVersionById(versionId: string): Promise<EpisodeVersionEntity | null>;
  findVersionByNumber(episodeId: string, version: number): Promise<EpisodeVersionEntity | null>;
  findActiveConversionVersion?(
    episodeId: string,
    targetFormat: OutputFormat,
  ): Promise<EpisodeVersionEntity | null>;
  allocateNextVersionNumber?(episodeId: string): Promise<number>;
  listVersions(episodeId: string): Promise<EpisodeVersionEntity[]>;
  markVersionPublished(
    versionId: string,
    continuityReport?: ContinuityReport | null,
  ): Promise<EpisodeVersionEntity>;
  getPlaybackProgress(
    userId: string,
    episodeId: string,
    episodeVersionId?: string,
  ): Promise<PlaybackProgressEntity | null>;
  upsertPlaybackProgress(input: {
    userId: string;
    episodeId: string;
    episodeVersionId: string;
    positionSeconds: number;
    completed: boolean;
  }): Promise<PlaybackProgressEntity>;
}

export interface MemoryChunkInput {
  storyArcId: string | null;
  characterId: string | null;
  episodeId: string | null;
  memoryLayer: MemoryLayer;
  sourceVersion: number;
  chunkIndex: number;
  memoryType: string;
  content: string;
  metadata: Record<string, unknown>;
  embedding?: number[] | null;
  embeddingModel?: string | null;
  indexedAt?: Date | null;
}

export interface CanonAndMemoryRepository {
  getNextEffectiveSequence(universeId: string): Promise<number>;
  createCanonicalEvent(
    input: Omit<CanonicalEventEntity, "id" | "createdAt" | "approvedAt">,
  ): Promise<CanonicalEventEntity>;
  findCanonicalEventByProposalId(proposalId: string): Promise<CanonicalEventEntity | null>;
  listCanonicalEvents(universeId: string, storyArcId?: string): Promise<CanonicalEventEntity[]>;
  createCharacterKnowledge(
    input: Omit<CharacterKnowledgeEntity, "id" | "createdAt" | "updatedAt" | "validFrom"> & {
      validFrom?: Date;
    },
  ): Promise<CharacterKnowledgeEntity>;
  listCharacterKnowledge(
    universeId: string,
    characterIds?: string[],
    scopeId?: string,
  ): Promise<CharacterKnowledgeEntity[]>;
  listPlotThreads(universeId: string, storyArcId?: string): Promise<PlotThreadEntity[]>;
  findPlotThreadById(id: string): Promise<PlotThreadEntity | null>;
  createPlotThread(
    input: Omit<PlotThreadEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<PlotThreadEntity>;
  updatePlotThread(id: string, data: Partial<PlotThreadEntity>): Promise<PlotThreadEntity>;
  replaceSourceMemoryChunks(params: {
    universeId: string;
    sourceType: string;
    sourceId: string;
    chunks: MemoryChunkInput[];
  }): Promise<MemoryRecordEntity[]>;
  deleteMemoryBySource(params: {
    universeId: string;
    sourceType: string;
    sourceId: string;
  }): Promise<number>;
  listMemoryBySource(params: {
    universeId: string;
    sourceType: string;
    sourceId: string;
  }): Promise<MemoryRecordEntity[]>;
  listMemoryByUniverse(
    universeId: string,
    filters?: {
      layers?: MemoryLayer[];
      storyArcId?: string;
      characterIds?: string[];
      sourceTypes?: string[];
    },
  ): Promise<MemoryRecordEntity[]>;
  searchMemoryBySimilarity(params: {
    universeId: string;
    queryEmbedding: number[];
    layers?: MemoryLayer[];
    storyArcId?: string;
    characterIds?: string[];
    limit?: number;
  }): Promise<Array<MemoryRecordEntity & { similarity: number }>>;
}

export interface ProposedChangeRepository {
  createMany(
    inputs: Array<
      Omit<ProposedMemoryChangeEntity, "id" | "createdAt" | "updatedAt"> & { id?: string }
    >,
  ): Promise<ProposedMemoryChangeEntity[]>;
  findById(id: string): Promise<ProposedMemoryChangeEntity | null>;
  listByGenerationRun(generationRunId: string): Promise<ProposedMemoryChangeEntity[]>;
  listByEpisodeVersion(
    episodeId: string,
    episodeVersionId: string,
  ): Promise<ProposedMemoryChangeEntity[]>;
  update(
    id: string,
    data: Partial<ProposedMemoryChangeEntity>,
  ): Promise<ProposedMemoryChangeEntity>;
  supersedePendingForEpisode(episodeId: string, exceptVersionId: string): Promise<void>;
}

export interface GenerationRunRepository {
  create(
    input: Omit<GenerationRunEntity, "id" | "createdAt" | "updatedAt"> & { id?: string },
  ): Promise<GenerationRunEntity>;
  findById(id: string): Promise<GenerationRunEntity | null>;
  findByIdempotencyKey(idempotencyKey: string): Promise<GenerationRunEntity | null>;
  findActiveForRoadmapItem(roadmapItemId: string): Promise<GenerationRunEntity | null>;
  findActiveConversionForEpisode?(
    episodeId: string,
    targetFormat: OutputFormat,
  ): Promise<GenerationRunEntity | null>;
  listByUser(
    userId: string,
    pagination: PaginationParams & { status?: GenerationRunStatus; universeId?: string },
  ): Promise<PaginatedResult<GenerationRunEntity>>;
  update(id: string, data: Partial<GenerationRunEntity>): Promise<GenerationRunEntity>;
}

export interface AuditLogRepository {
  create(input: Omit<AuditLogEntity, "id" | "createdAt">): Promise<AuditLogEntity>;
  listByUniverse(
    universeId: string,
    pagination: PaginationParams,
  ): Promise<PaginatedResult<AuditLogEntity>>;
}

export interface OutboxRepository {
  create(
    input: Omit<
      OutboxEventEntity,
      | "id"
      | "createdAt"
      | "updatedAt"
      | "attempts"
      | "processedAt"
      | "lastError"
      | "status"
      | "availableAt"
    > & { availableAt?: Date },
  ): Promise<OutboxEventEntity>;
  claimPending(limit: number, now?: Date): Promise<OutboxEventEntity[]>;
  markProcessed(id: string): Promise<void>;
  scheduleRetry(
    id: string,
    errorMessage: string,
    nextAvailableAt: Date,
    maxAttempts: number,
  ): Promise<OutboxEventEntity>;
}

export interface CreationSessionEntity {
  id: string;
  userId: string;
  universeId: string | null;
  storyArcId: string | null;
  episodeId: string | null;
  mode: CreationSessionMode;
  status: CreationSessionStatus;
  stage: CreationStage;
  title: string;
  briefSummary: CreativeBrief;
  creativeState?: SessionCreativeState;
  activeArtifactId: string | null;
  activeGenerationRunId: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreationDecisionEntity {
  id: string;
  sessionId: string;
  decisionKey: string;
  topic: string;
  value: string;
  status: CreativeDecisionStatus;
  origin: CreativeDecisionOrigin;
  rationale: string | null;
  relatedSections: string[];
  revision: number;
  artifactType: CreationArtifactType | null;
  artifactRevision: number | null;
  sourceMessageId?: string | null;
  confidence?: number | null;
  relatedDecisionIds?: string[];
  supersededByDecisionId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoryDependencyEntity {
  id: string;
  sessionId: string;
  dependencyKey: string;
  sourceType: string;
  sourceId: string;
  sourceField: string;
  targetType: string;
  targetId: string;
  targetField: string;
  dependencyType: StoryDependencyType;
  description: string;
  provenance: StoryDependencyProvenance;
  confidence: number;
  status: StoryDependencyStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoryChangePlanEntity {
  id: string;
  sessionId: string;
  title: string;
  summary: string;
  creativeRationale: string;
  tradeoffs: string[];
  scope: ChangePlanScope;
  status: StoryChangePlanStatus;
  impactReport: ChangeImpactReport;
  operations: ProposedChangeOperation[];
  sourceMessageId: string | null;
  approvedMessageId: string | null;
  executionSummary: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UniverseCreationAuthorizationEntity {
  id: string;
  sessionId: string;
  userId: string;
  conceptArtifactId: string;
  conceptRevision: number;
  briefArtifactId: string;
  briefRevision: number;
  authorizationMethod: "button" | "natural_language";
  authorizationText: string | null;
  idempotencyKey: string;
  universeId: string | null;
  generationRunId: string | null;
  jobId: string | null;
  authorizedAt: Date;
}

export interface CreationMessageEntity {
  id: string;
  sessionId: string;
  role: CreationMessageRole;
  messageType: CreationMessageType;
  content: string;
  structuredPayload: Record<string, unknown> | null;
  clientMessageId: string | null;
  createdAt: Date;
}

export interface CreationArtifactEntity {
  id: string;
  sessionId: string;
  artifactType: CreationArtifactType;
  status: CreationArtifactStatus;
  revision: number;
  source: ArtifactSource;
  title: string;
  content: Record<string, unknown>;
  changeSummary: string | null;
  linkedEntityType: string | null;
  linkedEntityId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreationAnalyticsEventEntity {
  id: string;
  sessionId: string;
  userId: string;
  eventName: CreationAnalyticsEventName;
  stage: CreationStage;
  artifactType: CreationArtifactType | null;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
}

export interface CreationSessionRepository {
  create(input: {
    userId: string;
    universeId?: string | null;
    storyArcId?: string | null;
    episodeId?: string | null;
    mode?: CreationSessionMode;
    status?: CreationSessionStatus;
    stage?: CreationStage;
    title: string;
    briefSummary: CreativeBrief;
    creativeState?: SessionCreativeState;
    activeArtifactId?: string | null;
    activeGenerationRunId?: string | null;
  }): Promise<CreationSessionEntity>;
  findById(sessionId: string): Promise<CreationSessionEntity | null>;
  listByUser(
    userId: string,
    filters?: {
      status?: CreationSessionStatus;
      mode?: CreationSessionMode;
      universeId?: string;
      limit?: number;
    },
  ): Promise<CreationSessionEntity[]>;
  listByGenerationRunId(runId: string): Promise<CreationSessionEntity[]>;
  update(
    sessionId: string,
    data: Partial<{
      universeId: string | null;
      storyArcId: string | null;
      episodeId: string | null;
      mode: CreationSessionMode;
      status: CreationSessionStatus;
      stage: CreationStage;
      title: string;
      briefSummary: CreativeBrief;
      creativeState: SessionCreativeState;
      activeArtifactId: string | null;
      activeGenerationRunId: string | null;
    }>,
    expectedVersion?: number,
  ): Promise<CreationSessionEntity>;
}

export interface CreationMessageRepository {
  create(input: {
    sessionId: string;
    role: CreationMessageRole;
    messageType: CreationMessageType;
    content: string;
    structuredPayload?: Record<string, unknown> | null;
    clientMessageId?: string | null;
  }): Promise<{ message: CreationMessageEntity; created: boolean }>;
  findById(messageId: string): Promise<CreationMessageEntity | null>;
  findByClientMessageId(
    sessionId: string,
    clientMessageId: string,
  ): Promise<CreationMessageEntity | null>;
  listBySession(
    sessionId: string,
    options?: {
      limit?: number;
      afterCreatedAt?: Date;
      order?: "asc" | "desc";
    },
  ): Promise<CreationMessageEntity[]>;
}

export interface CreationArtifactRepository {
  createRevision(input: {
    sessionId: string;
    artifactType: CreationArtifactType;
    status: CreationArtifactStatus;
    source: ArtifactSource;
    title: string;
    content: Record<string, unknown>;
    changeSummary?: string | null;
    linkedEntityType?: string | null;
    linkedEntityId?: string | null;
  }): Promise<CreationArtifactEntity>;
  findById(artifactId: string): Promise<CreationArtifactEntity | null>;
  findLatestByType(
    sessionId: string,
    artifactType: CreationArtifactType,
  ): Promise<CreationArtifactEntity | null>;
  listBySession(sessionId: string): Promise<CreationArtifactEntity[]>;
  listLatestBySession(sessionId: string): Promise<CreationArtifactEntity[]>;
  updateStatus(
    artifactId: string,
    status: CreationArtifactStatus,
    changeSummary?: string | null,
  ): Promise<CreationArtifactEntity>;
  markPreviousSuperseded(
    sessionId: string,
    artifactType: CreationArtifactType,
    exceptArtifactId: string,
  ): Promise<void>;
}

export interface CreationAnalyticsRepository {
  record(input: {
    sessionId: string;
    userId: string;
    eventName: CreationAnalyticsEventName;
    stage: CreationStage;
    artifactType?: CreationArtifactType | null;
    metadata?: Record<string, unknown> | null;
  }): Promise<CreationAnalyticsEventEntity>;
  listBySession(sessionId: string): Promise<CreationAnalyticsEventEntity[]>;
}

export interface CreationDecisionRepository {
  listBySession(
    sessionId: string,
    filters?: { status?: CreativeDecisionStatus },
  ): Promise<CreationDecisionEntity[]>;
  upsertDecision(
    sessionId: string,
    update: CreativeDecisionUpdate,
  ): Promise<CreationDecisionEntity>;
  upsertMany(
    sessionId: string,
    updates: CreativeDecisionUpdate[],
  ): Promise<CreationDecisionEntity[]>;
  supersedeDecision?(
    sessionId: string,
    decisionId: string,
    supersededByDecisionId: string | null,
  ): Promise<CreationDecisionEntity | null>;
}

export interface StoryDependencyUpsertInput {
  dependencyKey: string;
  sourceType: string;
  sourceId: string;
  sourceField?: string;
  targetType: string;
  targetId: string;
  targetField?: string;
  dependencyType: StoryDependencyType;
  description: string;
  provenance?: StoryDependencyProvenance;
  confidence?: number;
  status?: StoryDependencyStatus;
}

export interface StoryDependencyRepository {
  listBySession(
    sessionId: string,
    filters?: { status?: StoryDependencyStatus; provenance?: StoryDependencyProvenance },
  ): Promise<StoryDependencyEntity[]>;
  upsertMany(
    sessionId: string,
    dependencies: StoryDependencyUpsertInput[],
  ): Promise<StoryDependencyEntity[]>;
  markStaleForSource(
    sessionId: string,
    sourceType: string,
    sourceId: string,
    exceptKeys?: string[],
  ): Promise<void>;
}

export interface StoryChangePlanRepository {
  create(input: {
    sessionId: string;
    title: string;
    summary: string;
    creativeRationale: string;
    tradeoffs?: string[];
    scope: ChangePlanScope;
    status?: StoryChangePlanStatus;
    impactReport: ChangeImpactReport;
    operations: ProposedChangeOperation[];
    sourceMessageId?: string | null;
  }): Promise<StoryChangePlanEntity>;
  findById(planId: string): Promise<StoryChangePlanEntity | null>;
  findPendingBySession(sessionId: string): Promise<StoryChangePlanEntity | null>;
  listBySession(
    sessionId: string,
    filters?: { status?: StoryChangePlanStatus; limit?: number },
  ): Promise<StoryChangePlanEntity[]>;
  updateStatus(
    planId: string,
    data: Partial<{
      status: StoryChangePlanStatus;
      approvedMessageId: string | null;
      executionSummary: string | null;
      operations: ProposedChangeOperation[];
    }>,
  ): Promise<StoryChangePlanEntity>;
  markPendingSuperseded(sessionId: string, exceptPlanId?: string): Promise<void>;
}

export interface UniverseCreationAuthorizationRepository {
  create(input: {
    sessionId: string;
    userId: string;
    conceptArtifactId: string;
    conceptRevision: number;
    briefArtifactId: string;
    briefRevision: number;
    authorizationMethod: "button" | "natural_language";
    authorizationText?: string | null;
    idempotencyKey: string;
    universeId?: string | null;
    generationRunId?: string | null;
    jobId?: string | null;
  }): Promise<{ authorization: UniverseCreationAuthorizationEntity; created: boolean }>;
  findBySessionAndRevisions(
    sessionId: string,
    conceptRevision: number,
    briefRevision: number,
  ): Promise<UniverseCreationAuthorizationEntity | null>;
  findByIdempotencyKey(idempotencyKey: string): Promise<UniverseCreationAuthorizationEntity | null>;
  findLatestBySession(sessionId: string): Promise<UniverseCreationAuthorizationEntity | null>;
  updateDispatchRefs(
    id: string,
    data: Partial<{
      universeId: string | null;
      generationRunId: string | null;
      jobId: string | null;
    }>,
  ): Promise<UniverseCreationAuthorizationEntity>;
}

export interface RepositoryRegistry {
  users: UserRepository;
  sessions: SessionRepository;
  universes: UniverseRepository;
  worldRules: WorldRuleRepository;
  locations: LocationRepository;
  characters: CharacterRepository;
  relationships: RelationshipRepository;
  storyArcs: StoryArcRepository;
  episodes: EpisodeRepository;
  canonAndMemory: CanonAndMemoryRepository;
  proposedChanges: ProposedChangeRepository;
  generationRuns: GenerationRunRepository;
  auditLogs: AuditLogRepository;
  outbox: OutboxRepository;
  creationSessions: CreationSessionRepository;
  creationMessages: CreationMessageRepository;
  creationArtifacts: CreationArtifactRepository;
  creationAnalytics: CreationAnalyticsRepository;
  creationDecisions?: CreationDecisionRepository;
  universeAuthorizations?: UniverseCreationAuthorizationRepository;
  storyDependencies?: StoryDependencyRepository;
  storyChangePlans?: StoryChangePlanRepository;
}

export interface UnitOfWork {
  runInTransaction<T>(fn: (repos: RepositoryRegistry) => Promise<T>): Promise<T>;
}

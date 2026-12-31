import type {
  ArcStatus,
  AutoGenerationConfig,
  CanonicalOutputFormat,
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
  LocationStatus,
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
  TtsAudioStatus,
  UniverseBible,
  UniverseStatus,
  VersionGenerationStatus,
  VersionReviewStatus,
  WorkflowType,
  WorldRuleConstraintType,
  WorldRuleSeverity,
} from "@story-engine/contracts";

export interface PublicUserDto {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
  updatedAt?: string;
}

export interface AuthResponseDto {
  user: PublicUserDto;
  csrfToken: string;
}

export interface UniverseDto {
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
  createdAt: string;
  updatedAt: string;
}

export interface UniverseVersionDto {
  id: string;
  universeId: string;
  version: number;
  snapshot: Record<string, unknown>;
  createdBy: string;
  changeSummary: string | null;
  createdAt: string;
}

export interface WorldRuleDto {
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
  createdAt: string;
  updatedAt: string;
}

export interface LocationDto {
  id: string;
  universeId: string;
  name: string;
  description: string;
  region: string;
  attributes: {
    atmosphere?: string;
    climate?: string;
    notableFeatures: string[];
    hazards: string[];
    audioAmbienceHints: string[];
  };
  status: LocationStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CharacterDto {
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
  createdAt: string;
  updatedAt: string;
}

export interface CharacterRelationshipDto {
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
  createdAt: string;
  updatedAt: string;
}

export interface StoryArcDto {
  id: string;
  universeId: string;
  name: string;
  synopsis: string;
  plan: Partial<StoryArcPlan> & Record<string, unknown>;
  autoGenerationConfig: AutoGenerationConfig;
  status: ArcStatus;
  currentVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoryArcVersionDto {
  id: string;
  storyArcId: string;
  version: number;
  snapshot: Record<string, unknown>;
  changeSummary: string | null;
  createdAt: string;
}

export interface NarrativePhaseDto {
  id: string;
  storyArcId: string;
  name: string;
  sequence: number;
  description: string;
  objectives: string[];
  createdAt: string;
  updatedAt: string;
}

export interface EpisodeRoadmapItemDto {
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
  createdAt: string;
  updatedAt: string;
}

export interface PlotThreadDto {
  id: string;
  universeId: string;
  storyArcId: string | null;
  title: string;
  description: string;
  status: PlotThreadStatus;
  introducedByEpisodeId: string | null;
  resolvedByEpisodeId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface EpisodeDto {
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
  createdAt: string;
  updatedAt: string;
}

export type EpisodeSummaryDto = EpisodeDto;

export interface EpisodeVersionDto {
  id: string;
  episodeId: string;
  version: number;
  outputFormat?: OutputFormat;
  sourceVersionId?: string | null;
  sourceFormat?: OutputFormat | null;
  generationStatus?: VersionGenerationStatus;
  reviewStatus?: VersionReviewStatus;
  structuredContent: StructuredEpisode;
  renderedContent: string;
  wordCount: number;
  narrationWordCount: number;
  generationRunId: string | null;
  qualityEvaluation: QualityEvaluation | null;
  continuityReport: ContinuityReport | null;
  storyPreservationReport?: StoryPreservationReport | null;
  isPublished: boolean;
  approvedBy?: string | null;
  approvedAt?: string | null;
  reviewComment?: string | null;
  generationMetadata?: Record<string, unknown>;
  createdBy: string;
  changeSummary: string | null;
  createdAt: string;
}

export interface ConvertEpisodeFormatResponseDto {
  run: GenerationRunDto;
  version: EpisodeVersionDto;
  created: boolean;
  jobId: string;
  queue: string;
}

export interface ReviewEpisodeVersionResponseDto {
  episode: EpisodeDto;
  version: EpisodeVersionDto;
}

export type {
  CanonicalOutputFormat,
  StoryPreservationReport,
  VersionGenerationStatus,
  VersionReviewStatus,
};

export interface ProposedMemoryChangeDto {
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
  evidence: Array<{
    sceneId: string;
    beatId?: string;
    ruleId?: string;
    memorySourceId?: string;
    quote?: string;
  }>;
  rationale: string;
  confidence: number;
  potentialConflicts: string[];
  requiresUserApproval: boolean;
  severity: FindingSeverity;
  status: ProposalStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlaybackProgressDto {
  id: string;
  userId: string;
  episodeId: string;
  episodeVersionId: string;
  positionSeconds: number;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

export type TtsAudioStatusDto = TtsAudioStatus;

export interface PublishEpisodeResultDto {
  episode: EpisodeDto;
  publishedVersion: EpisodeVersionDto;
  appliedProposalIds: string[];
  rejectedProposalIds: string[];
}

export interface UniverseValidationIssueDto {
  section: string;
  severity: "blocker" | "warning";
  message: string;
  repairInstruction: string;
}

export interface GenerationRunDto {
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
  result: {
    draftVersion?: number;
    draftBible?: UniverseBible;
    draftPlan?: StoryArcPlan;
    validationIssues?: Array<string | UniverseValidationIssueDto>;
    outboxQueued?: boolean;
    [key: string]: unknown;
  } | null;
  error: {
    code?: string;
    message?: string;
    nodeName?: string;
    [key: string]: unknown;
  } | null;
  threadId: string;
  checkpointRef: string | null;
  promptVersion: string;
  modelMetadata: Record<string, unknown>;
  usage: Record<string, unknown> | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface GenerationDispatchDto {
  run: GenerationRunDto;
  created?: boolean;
  jobId: string;
  queue: string;
}

export interface PaginationMetaDto {
  limit: number;
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ApiSuccessEnvelope<T> {
  data: T;
  meta?: PaginationMetaDto;
}

export interface ApiErrorEnvelopeDto {
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: Record<string, unknown>;
  };
}

export type {
  AlternativeSet,
  ApproveCreationArtifactRequest,
  ArcRestructureProposal,
  ArtifactPatch,
  AuthorizeUniverseCreationRequest,
  ChangeImpactReport,
  CharacterCollectionArtifact,
  ConceptConsistencyResult,
  ConceptReadinessEvaluation,
  ConversationSummary,
  CreateCreationSessionRequest,
  CreationAnalyticsSummary,
  CreationArtifactDto,
  CreationArtifactStatus,
  CreationArtifactType,
  CreationMessageDto,
  CreationProgressEvent,
  CreationSessionDetail,
  CreationSessionDto,
  CreationSessionMode,
  CreationSessionStatus,
  CreationStage,
  CreativeAlternative,
  CreativeBrief,
  CreativeDecision,
  CreativeStrategy,
  CreatorPreference,
  DecideChangePlanRequest,
  EpisodeDraftArtifact,
  EpisodeRoadmapArtifact,
  PatchCreationArtifactRequest,
  RelationshipOverviewArtifact,
  ReviseCreationArtifactRequest,
  SelectAlternativeRequest,
  SendCreationMessageRequest,
  SendCreationMessageResponse,
  SessionCreativeState,
  StoryArcArtifact,
  StoryChangePlan,
  StoryConceptArtifact,
  StoryDependency,
  StoryExplanation,
  UndoCreationMutationRequest,
  UniverseCreationAuthorization,
  UniverseCreationBriefArtifact,
  UniverseSummaryArtifact,
  WorldFoundationArtifact,
} from "@story-engine/contracts";

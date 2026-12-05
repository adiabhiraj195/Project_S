import type { ChatModelProvider, TokenUsage } from "@story-engine/ai";
import type {
  EpisodeGenerationRequest,
  EpisodePlan,
  FormatValidationReport,
  NarrativeStateAnalysis,
  RenderedEpisode,
  RetrievedMemoryItem,
  SceneOutline,
  StructuredEpisode,
} from "@story-engine/contracts";
import type {
  CanonicalEventEntity,
  CharacterEntity,
  CharacterKnowledgeEntity,
  CharacterRelationshipEntity,
  EpisodeEntity,
  EpisodeRoadmapItemEntity,
  LocationEntity,
  NarrativePhaseEntity,
  PlotThreadEntity,
  RepositoryRegistry,
  StoryArcEntity,
  StoryMemoryService,
  UnitOfWork,
  UniverseEntity,
  WorldRuleEntity,
} from "@story-engine/domain";
import type { AppLogger } from "@story-engine/shared";

export interface EpisodeCanonicalContext {
  universe: UniverseEntity;
  episode: EpisodeEntity;
  worldRules: WorldRuleEntity[];
  locations: LocationEntity[];
  characters: CharacterEntity[];
  relationships: CharacterRelationshipEntity[];
  storyArc: StoryArcEntity | null;
  phases: NarrativePhaseEntity[];
  roadmapItems: EpisodeRoadmapItemEntity[];
  currentRoadmapItem: EpisodeRoadmapItemEntity | null;
  canonicalEvents: CanonicalEventEntity[];
  characterKnowledge: CharacterKnowledgeEntity[];
  plotThreads: PlotThreadEntity[];
  publishedEpisodes: EpisodeEntity[];
}

export interface EpisodeStageDeps {
  chatModel: ChatModelProvider;
  repos: RepositoryRegistry;
  uow: UnitOfWork;
  logger: AppLogger;
  memoryService?: StoryMemoryService;
}

export interface EpisodePipelineProgress {
  request: EpisodeGenerationRequest;
  canonicalContext?: EpisodeCanonicalContext;
  retrievedMemories: RetrievedMemoryItem[];
  narrativeAnalysis?: NarrativeStateAnalysis;
  episodePlan?: EpisodePlan;
  sceneOutline?: SceneOutline;
  structuredEpisode?: StructuredEpisode;
  renderedEpisode?: RenderedEpisode;
  formatValidationReport?: FormatValidationReport;
  usage: TokenUsage;
}

export const ZERO_USAGE: TokenUsage = {
  promptTokens: 0,
  completionTokens: 0,
  totalTokens: 0,
};

export function addTokenUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    totalTokens: a.totalTokens + b.totalTokens,
  };
}

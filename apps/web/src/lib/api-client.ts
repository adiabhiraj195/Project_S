import type {
  ApproveCreationArtifactRequest,
  AuthorizeUniverseCreationRequest,
  ConvertEpisodeFormatRequest,
  CreateCharacterRequest,
  CreateCreationSessionRequest,
  CreateEpisodeRequest,
  CreateEpisodeRequestInput,
  CreateLocationRequest,
  CreateRelationshipRequest,
  CreateStoryArcRequest,
  CreateUniverseRequest,
  CreateWorldRuleRequest,
  DecideChangePlanRequest,
  GenerateEpisodeBody,
  GenerateStoryArcRequest,
  LoginRequest,
  PatchCreationArtifactRequest,
  RegenerateEpisodeVersionRequest,
  RegisterRequest,
  ReorderRoadmapRequest,
  ReviewActionRequest,
  ReviewEpisodeVersionRequest,
  ReviseCreationArtifactRequest,
  SelectAlternativeRequest,
  SendCreationMessageRequest,
  UndoCreationMutationRequest,
  UniverseCreationInput,
  UpdateCharacterRequest,
  UpdateEpisodeDraftRequest,
  UpdateLocationRequest,
  UpdateProposedChangeRequest,
  UpdateRoadmapItemRequest,
  UpdateStoryArcRequest,
  UpdateUniverseRequest,
  UpdateWorldRuleRequest,
  UpsertPlaybackProgressRequest,
} from "@story-engine/contracts";
import type {
  ApiErrorEnvelopeDto,
  ApiSuccessEnvelope,
  AuthResponseDto,
  CharacterDto,
  CharacterRelationshipDto,
  ConvertEpisodeFormatResponseDto,
  CreationArtifactDto,
  CreationMessageDto,
  CreationProgressEvent,
  CreationSessionDetail,
  CreationSessionDto,
  EpisodeDto,
  EpisodeRoadmapItemDto,
  EpisodeSummaryDto,
  EpisodeVersionDto,
  GenerationDispatchDto,
  GenerationRunDto,
  LocationDto,
  NarrativePhaseDto,
  PaginationMetaDto,
  PlaybackProgressDto,
  PlotThreadDto,
  ProposedMemoryChangeDto,
  PublishEpisodeResultDto,
  ReviewEpisodeVersionResponseDto,
  SendCreationMessageResponse,
  StoryArcDto,
  StoryArcVersionDto,
  StoryChangePlan,
  TtsAudioStatusDto,
  UniverseCreationAuthorization,
  UniverseDto,
  UniverseVersionDto,
  WorldRuleDto,
} from "./types";

export class ApiClientError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") {
    return null;
  }
  const prefix = `${name}=`;
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return null;
}

export class StoryEngineApiClient {
  private csrfToken: string | null = null;
  private unauthorizedHandlers = new Set<() => void>();

  constructor(private readonly baseUrl: string) {}

  getApiBaseUrl(): string {
    return this.baseUrl.replace(/\/+$/, "");
  }

  onUnauthorized(listener: () => void): () => void {
    this.unauthorizedHandlers.add(listener);
    return () => {
      this.unauthorizedHandlers.delete(listener);
    };
  }

  private resolveCsrfToken(): string | null {
    if (this.csrfToken) return this.csrfToken;
    const cookieToken = readCookie("se_csrf");
    if (cookieToken) {
      this.csrfToken = cookieToken;
      return cookieToken;
    }
    return null;
  }

  private async ensureCsrfToken(): Promise<string | null> {
    const existing = this.resolveCsrfToken();
    if (existing) return existing;
    try {
      const me = await this.getMe();
      this.csrfToken = me.csrfToken;
      return me.csrfToken;
    } catch {
      return null;
    }
  }

  private async request<T>(
    path: string,
    options: {
      method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
      body?: unknown;
      headers?: Record<string, string>;
      skipCsrf?: boolean;
      skipUnauthorizedNotification?: boolean;
    } = {},
  ): Promise<ApiSuccessEnvelope<T>> {
    const method = options.method ?? "GET";
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...options.headers,
    };

    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    if (!options.skipCsrf && method !== "GET") {
      const token = await this.ensureCsrfToken();
      if (token) {
        headers["X-CSRF-Token"] = token;
      }
    }

    const response = await fetch(`${this.getApiBaseUrl()}/api/v1${path}`, {
      method,
      credentials: "include",
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });

    if (!response.ok) {
      let errorPayload: ApiErrorEnvelopeDto | null = null;
      try {
        errorPayload = (await response.json()) as ApiErrorEnvelopeDto;
      } catch {
        // Response was not JSON
      }

      if (response.status === 401) {
        this.csrfToken = null;
        if (!options.skipUnauthorizedNotification) {
          for (const handler of this.unauthorizedHandlers) {
            handler();
          }
        }
      }

      throw new ApiClientError(
        response.status,
        errorPayload?.error.code ?? "HTTP_ERROR",
        errorPayload?.error.message ?? `Request failed with status ${response.status}`,
        errorPayload?.error.requestId,
        errorPayload?.error.details,
      );
    }

    return (await response.json()) as ApiSuccessEnvelope<T>;
  }

  // Auth
  async register(input: RegisterRequest): Promise<AuthResponseDto> {
    const res = await this.request<AuthResponseDto>("/auth/register", {
      method: "POST",
      body: input,
      skipCsrf: true,
      skipUnauthorizedNotification: true,
    });
    this.csrfToken = res.data.csrfToken;
    return res.data;
  }

  async login(input: LoginRequest): Promise<AuthResponseDto> {
    const res = await this.request<AuthResponseDto>("/auth/login", {
      method: "POST",
      body: input,
      skipCsrf: true,
      skipUnauthorizedNotification: true,
    });
    this.csrfToken = res.data.csrfToken;
    return res.data;
  }

  async logout(): Promise<void> {
    await this.request<{ loggedOut: boolean }>("/auth/logout", {
      method: "POST",
    });
    this.csrfToken = null;
  }

  async getMe(): Promise<AuthResponseDto> {
    const res = await this.request<AuthResponseDto>("/auth/me", {
      skipUnauthorizedNotification: true,
    });
    this.csrfToken = res.data.csrfToken;
    return res.data;
  }

  // Universes
  async listUniverses(
    limit = 20,
    cursor?: string,
  ): Promise<{ items: UniverseDto[]; meta?: PaginationMetaDto }> {
    const query = new URLSearchParams({ limit: String(limit) });
    if (cursor) query.set("cursor", cursor);
    const res = await this.request<UniverseDto[]>(`/universes?${query.toString()}`);
    return { items: res.data, meta: res.meta };
  }

  async createUniverse(input: CreateUniverseRequest): Promise<UniverseDto> {
    const res = await this.request<UniverseDto>("/universes", {
      method: "POST",
      body: input,
    });
    return res.data;
  }

  async getUniverse(universeId: string): Promise<UniverseDto> {
    const res = await this.request<UniverseDto>(`/universes/${universeId}`);
    return res.data;
  }

  async updateUniverse(universeId: string, input: UpdateUniverseRequest): Promise<UniverseDto> {
    const res = await this.request<UniverseDto>(`/universes/${universeId}`, {
      method: "PATCH",
      body: input,
    });
    return res.data;
  }

  async archiveUniverse(universeId: string): Promise<UniverseDto> {
    const res = await this.request<UniverseDto>(`/universes/${universeId}`, {
      method: "DELETE",
    });
    return res.data;
  }

  async approveUniverse(universeId: string, expectedVersion?: number): Promise<UniverseDto> {
    const res = await this.request<UniverseDto>(`/universes/${universeId}/approve`, {
      method: "POST",
      body: expectedVersion !== undefined ? { expectedVersion } : {},
    });
    return res.data;
  }

  async rejectUniverse(universeId: string, reason?: string): Promise<UniverseDto> {
    const res = await this.request<UniverseDto>(`/universes/${universeId}/reject`, {
      method: "POST",
      body: reason ? { reason } : {},
    });
    return res.data;
  }

  async generateUniverse(
    universeId: string,
    input: UniverseCreationInput,
    idempotencyKey?: string,
  ): Promise<GenerationDispatchDto> {
    const res = await this.request<GenerationDispatchDto>(`/universes/${universeId}/generate`, {
      method: "POST",
      body: input,
      headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    });
    return res.data;
  }

  async listUniverseVersions(universeId: string, limit = 25): Promise<UniverseVersionDto[]> {
    const res = await this.request<UniverseVersionDto[]>(
      `/universes/${universeId}/versions?limit=${limit}`,
    );
    return res.data;
  }

  // Rules & Locations
  async listWorldRules(universeId: string): Promise<WorldRuleDto[]> {
    const res = await this.request<WorldRuleDto[]>(`/universes/${universeId}/rules`);
    return res.data;
  }

  async createWorldRule(universeId: string, input: CreateWorldRuleRequest): Promise<WorldRuleDto> {
    const res = await this.request<WorldRuleDto>(`/universes/${universeId}/rules`, {
      method: "POST",
      body: input,
    });
    return res.data;
  }

  async updateWorldRule(
    universeId: string,
    ruleId: string,
    input: UpdateWorldRuleRequest,
  ): Promise<WorldRuleDto> {
    const res = await this.request<WorldRuleDto>(`/universes/${universeId}/rules/${ruleId}`, {
      method: "PATCH",
      body: input,
    });
    return res.data;
  }

  async deleteWorldRule(universeId: string, ruleId: string): Promise<void> {
    await this.request<{ deleted: boolean }>(`/universes/${universeId}/rules/${ruleId}`, {
      method: "DELETE",
    });
  }

  async listLocations(universeId: string): Promise<LocationDto[]> {
    const res = await this.request<LocationDto[]>(`/universes/${universeId}/locations`);
    return res.data;
  }

  async createLocation(universeId: string, input: CreateLocationRequest): Promise<LocationDto> {
    const res = await this.request<LocationDto>(`/universes/${universeId}/locations`, {
      method: "POST",
      body: input,
    });
    return res.data;
  }

  async updateLocation(
    universeId: string,
    locationId: string,
    input: UpdateLocationRequest,
  ): Promise<LocationDto> {
    const res = await this.request<LocationDto>(
      `/universes/${universeId}/locations/${locationId}`,
      {
        method: "PATCH",
        body: input,
      },
    );
    return res.data;
  }

  // Characters & Relationships
  async listCharacters(universeId: string, limit = 50): Promise<CharacterDto[]> {
    const res = await this.request<CharacterDto[]>(
      `/universes/${universeId}/characters?limit=${limit}`,
    );
    return res.data;
  }

  async createCharacter(universeId: string, input: CreateCharacterRequest): Promise<CharacterDto> {
    const res = await this.request<CharacterDto>(`/universes/${universeId}/characters`, {
      method: "POST",
      body: input,
    });
    return res.data;
  }

  async updateCharacter(characterId: string, input: UpdateCharacterRequest): Promise<CharacterDto> {
    const res = await this.request<CharacterDto>(`/characters/${characterId}`, {
      method: "PATCH",
      body: input,
    });
    return res.data;
  }

  async listRelationships(universeId: string, limit = 50): Promise<CharacterRelationshipDto[]> {
    const res = await this.request<CharacterRelationshipDto[]>(
      `/universes/${universeId}/relationships?limit=${limit}`,
    );
    return res.data;
  }

  async createRelationship(
    universeId: string,
    input: CreateRelationshipRequest,
  ): Promise<CharacterRelationshipDto> {
    const res = await this.request<CharacterRelationshipDto>(
      `/universes/${universeId}/relationships`,
      {
        method: "POST",
        body: input,
      },
    );
    return res.data;
  }

  // Story Arcs & Episodes
  async listStoryArcs(universeId: string, limit = 50): Promise<StoryArcDto[]> {
    const res = await this.request<StoryArcDto[]>(`/universes/${universeId}/arcs?limit=${limit}`);
    return res.data;
  }

  async createStoryArc(universeId: string, input: CreateStoryArcRequest): Promise<StoryArcDto> {
    const res = await this.request<StoryArcDto>(`/universes/${universeId}/arcs`, {
      method: "POST",
      body: input,
    });
    return res.data;
  }

  async getStoryArc(arcId: string): Promise<StoryArcDto> {
    const res = await this.request<StoryArcDto>(`/arcs/${arcId}`);
    return res.data;
  }

  async updateStoryArc(arcId: string, input: UpdateStoryArcRequest): Promise<StoryArcDto> {
    const res = await this.request<StoryArcDto>(`/arcs/${arcId}`, {
      method: "PATCH",
      body: input,
    });
    return res.data;
  }

  async approveStoryArc(arcId: string, expectedVersion?: number): Promise<StoryArcDto> {
    const res = await this.request<StoryArcDto>(`/arcs/${arcId}/approve`, {
      method: "POST",
      body: expectedVersion !== undefined ? { expectedVersion } : {},
    });
    return res.data;
  }

  async rejectStoryArc(arcId: string, reason?: string): Promise<StoryArcDto> {
    const res = await this.request<StoryArcDto>(`/arcs/${arcId}/reject`, {
      method: "POST",
      body: reason ? { reason } : {},
    });
    return res.data;
  }

  async generateStoryArc(
    arcId: string,
    input: GenerateStoryArcRequest,
    idempotencyKey?: string,
  ): Promise<GenerationDispatchDto> {
    const res = await this.request<GenerationDispatchDto>(`/arcs/${arcId}/generate`, {
      method: "POST",
      body: input,
      headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    });
    return res.data;
  }

  async listArcVersions(arcId: string): Promise<StoryArcVersionDto[]> {
    const res = await this.request<StoryArcVersionDto[]>(`/arcs/${arcId}/versions`);
    return res.data;
  }

  async listArcPhases(arcId: string): Promise<NarrativePhaseDto[]> {
    const res = await this.request<NarrativePhaseDto[]>(`/arcs/${arcId}/phases`);
    return res.data;
  }

  async listArcPlotThreads(arcId: string): Promise<PlotThreadDto[]> {
    const res = await this.request<PlotThreadDto[]>(`/arcs/${arcId}/plot-threads`);
    return res.data;
  }

  async getArcRoadmap(arcId: string): Promise<EpisodeRoadmapItemDto[]> {
    const res = await this.request<EpisodeRoadmapItemDto[]>(`/arcs/${arcId}/roadmap`);
    return res.data;
  }

  async updateRoadmapItem(
    itemId: string,
    input: UpdateRoadmapItemRequest,
  ): Promise<EpisodeRoadmapItemDto> {
    const res = await this.request<EpisodeRoadmapItemDto>(`/roadmap-items/${itemId}`, {
      method: "PATCH",
      body: input,
    });
    return res.data;
  }

  async reorderArcRoadmap(
    arcId: string,
    input: ReorderRoadmapRequest,
  ): Promise<EpisodeRoadmapItemDto[]> {
    const res = await this.request<EpisodeRoadmapItemDto[]>(`/arcs/${arcId}/roadmap/reorder`, {
      method: "POST",
      body: input,
    });
    return res.data;
  }

  async listEpisodes(
    universeId: string,
    limit = 20,
    storyArcId?: string,
  ): Promise<EpisodeSummaryDto[]> {
    const query = new URLSearchParams({ limit: String(limit) });
    if (storyArcId) query.set("storyArcId", storyArcId);
    const res = await this.request<EpisodeSummaryDto[]>(
      `/universes/${universeId}/episodes?${query.toString()}`,
    );
    return res.data;
  }

  async createEpisode(
    universeId: string,
    input: CreateEpisodeRequest | CreateEpisodeRequestInput,
  ): Promise<EpisodeDto> {
    const res = await this.request<EpisodeDto>(`/universes/${universeId}/episodes`, {
      method: "POST",
      body: input,
    });
    return res.data;
  }

  async getEpisode(episodeId: string): Promise<EpisodeDto> {
    const res = await this.request<EpisodeDto>(`/episodes/${episodeId}`);
    return res.data;
  }

  async updateEpisodeDraft(
    episodeId: string,
    input: UpdateEpisodeDraftRequest,
  ): Promise<{ episode: EpisodeDto; version: EpisodeVersionDto | null }> {
    const res = await this.request<{ episode: EpisodeDto; version: EpisodeVersionDto | null }>(
      `/episodes/${episodeId}`,
      {
        method: "PATCH",
        body: input,
      },
    );
    return res.data;
  }

  async generateEpisode(
    episodeId: string,
    input: GenerateEpisodeBody,
    idempotencyKey?: string,
  ): Promise<GenerationDispatchDto> {
    const res = await this.request<GenerationDispatchDto>(`/episodes/${episodeId}/generate`, {
      method: "POST",
      body: input,
      headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    });
    return res.data;
  }

  async regenerateEpisode(
    episodeId: string,
    input: GenerateEpisodeBody,
    idempotencyKey?: string,
  ): Promise<GenerationDispatchDto> {
    const res = await this.request<GenerationDispatchDto>(`/episodes/${episodeId}/regenerate`, {
      method: "POST",
      body: input,
      headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    });
    return res.data;
  }

  async publishEpisode(
    episodeId: string,
    input: ReviewActionRequest,
  ): Promise<PublishEpisodeResultDto> {
    const res = await this.request<PublishEpisodeResultDto>(`/episodes/${episodeId}/publish`, {
      method: "POST",
      body: input,
    });
    return res.data;
  }

  async listEpisodeVersions(episodeId: string): Promise<EpisodeVersionDto[]> {
    const res = await this.request<EpisodeVersionDto[]>(`/episodes/${episodeId}/versions`);
    return res.data;
  }

  async getEpisodeVersion(episodeId: string, versionId: string): Promise<EpisodeVersionDto> {
    const res = await this.request<EpisodeVersionDto>(
      `/episodes/${episodeId}/versions/${versionId}`,
    );
    return res.data;
  }

  async convertEpisodeFormat(
    episodeId: string,
    input: ConvertEpisodeFormatRequest,
    idempotencyKey?: string,
  ): Promise<ConvertEpisodeFormatResponseDto> {
    const res = await this.request<ConvertEpisodeFormatResponseDto>(
      `/episodes/${episodeId}/versions/convert`,
      {
        method: "POST",
        body: input,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      },
    );
    return res.data;
  }

  async reviewEpisodeVersion(
    episodeId: string,
    versionId: string,
    input: ReviewEpisodeVersionRequest,
  ): Promise<ReviewEpisodeVersionResponseDto> {
    const res = await this.request<ReviewEpisodeVersionResponseDto>(
      `/episodes/${episodeId}/versions/${versionId}/review`,
      {
        method: "POST",
        body: input,
      },
    );
    return res.data;
  }

  async regenerateEpisodeVersion(
    episodeId: string,
    versionId: string,
    input: RegenerateEpisodeVersionRequest = {},
    idempotencyKey?: string,
  ): Promise<ConvertEpisodeFormatResponseDto> {
    const res = await this.request<ConvertEpisodeFormatResponseDto>(
      `/episodes/${episodeId}/versions/${versionId}/regenerate`,
      {
        method: "POST",
        body: input,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      },
    );
    return res.data;
  }

  async listEpisodeProposals(
    episodeId: string,
    versionId?: string,
  ): Promise<ProposedMemoryChangeDto[]> {
    const query = versionId ? `?versionId=${encodeURIComponent(versionId)}` : "";
    const res = await this.request<ProposedMemoryChangeDto[]>(
      `/episodes/${episodeId}/proposals${query}`,
    );
    return res.data;
  }

  async approveProposal(changeId: string, reviewNote?: string): Promise<ProposedMemoryChangeDto> {
    const res = await this.request<ProposedMemoryChangeDto>(
      `/proposed-changes/${changeId}/approve`,
      {
        method: "POST",
        body: reviewNote ? { reviewNote } : {},
      },
    );
    return res.data;
  }

  async rejectProposal(changeId: string, reviewNote?: string): Promise<ProposedMemoryChangeDto> {
    const res = await this.request<ProposedMemoryChangeDto>(
      `/proposed-changes/${changeId}/reject`,
      {
        method: "POST",
        body: reviewNote ? { reviewNote } : {},
      },
    );
    return res.data;
  }

  async editProposal(
    changeId: string,
    input: UpdateProposedChangeRequest,
  ): Promise<ProposedMemoryChangeDto> {
    const res = await this.request<ProposedMemoryChangeDto>(`/proposed-changes/${changeId}`, {
      method: "PATCH",
      body: input,
    });
    return res.data;
  }

  async getEpisodeAudioStatus(episodeId: string): Promise<TtsAudioStatusDto> {
    const res = await this.request<TtsAudioStatusDto>(`/episodes/${episodeId}/audio`);
    return res.data;
  }

  async getPlaybackProgress(
    episodeId: string,
    episodeVersionId?: string,
  ): Promise<PlaybackProgressDto | null> {
    const query = episodeVersionId
      ? `?episodeVersionId=${encodeURIComponent(episodeVersionId)}`
      : "";
    const res = await this.request<PlaybackProgressDto | null>(
      `/episodes/${episodeId}/playback-progress${query}`,
    );
    return res.data;
  }

  async upsertPlaybackProgress(
    episodeId: string,
    input: UpsertPlaybackProgressRequest,
  ): Promise<PlaybackProgressDto> {
    const res = await this.request<PlaybackProgressDto>(
      `/episodes/${episodeId}/playback-progress`,
      {
        method: "PUT",
        body: input,
      },
    );
    return res.data;
  }

  // Generation Runs
  async listGenerationRuns(params?: {
    limit?: number;
    universeId?: string;
    status?: string;
  }): Promise<GenerationRunDto[]> {
    const query = new URLSearchParams({ limit: String(params?.limit ?? 20) });
    if (params?.universeId) query.set("universeId", params.universeId);
    if (params?.status) query.set("status", params.status);
    const res = await this.request<GenerationRunDto[]>(`/generation-runs?${query.toString()}`);
    return res.data;
  }

  async getGenerationRun(runId: string): Promise<GenerationRunDto> {
    const res = await this.request<GenerationRunDto>(`/generation-runs/${runId}`);
    return res.data;
  }

  async submitRunReview(runId: string, input: ReviewActionRequest): Promise<GenerationDispatchDto> {
    const res = await this.request<GenerationDispatchDto>(`/generation-runs/${runId}/review`, {
      method: "POST",
      body: input,
    });
    return res.data;
  }

  streamRunEventsUrl(runId: string): string {
    return `${this.getApiBaseUrl()}/api/v1/generation-runs/${runId}/events`;
  }

  // Story Creation Studio Sessions
  async listCreationSessions(params?: {
    status?: string;
    mode?: string;
    universeId?: string;
    limit?: number;
  }): Promise<CreationSessionDto[]> {
    const query = new URLSearchParams();
    if (params?.status) query.set("status", params.status);
    if (params?.mode) query.set("mode", params.mode);
    if (params?.universeId) query.set("universeId", params.universeId);
    if (params?.limit) query.set("limit", String(params.limit));
    const qs = query.toString();
    const res = await this.request<CreationSessionDto[]>(`/creation-sessions${qs ? `?${qs}` : ""}`);
    return res.data;
  }

  async createCreationSession(input: CreateCreationSessionRequest): Promise<{
    session: CreationSessionDto;
    initialMessage: CreationMessageDto;
    jobEnqueued: boolean;
  }> {
    const res = await this.request<{
      session: CreationSessionDto;
      initialMessage: CreationMessageDto;
      jobEnqueued: boolean;
    }>("/creation-sessions", {
      method: "POST",
      body: input,
    });
    return res.data;
  }

  async getCreationSession(sessionId: string): Promise<CreationSessionDetail> {
    const res = await this.request<CreationSessionDetail>(`/creation-sessions/${sessionId}`);
    return res.data;
  }

  async sendCreationMessage(
    sessionId: string,
    input: SendCreationMessageRequest,
  ): Promise<SendCreationMessageResponse> {
    const res = await this.request<SendCreationMessageResponse>(
      `/creation-sessions/${sessionId}/messages`,
      {
        method: "POST",
        body: input,
      },
    );
    return res.data;
  }

  async listCreationMessages(sessionId: string): Promise<CreationMessageDto[]> {
    const res = await this.request<CreationMessageDto[]>(
      `/creation-sessions/${sessionId}/messages`,
    );
    return res.data;
  }

  async listCreationArtifacts(sessionId: string): Promise<CreationArtifactDto[]> {
    const res = await this.request<CreationArtifactDto[]>(
      `/creation-sessions/${sessionId}/artifacts`,
    );
    return res.data;
  }

  async patchCreationArtifact(
    sessionId: string,
    artifactId: string,
    input: PatchCreationArtifactRequest,
  ): Promise<{
    session: CreationSessionDto;
    artifact: CreationArtifactDto;
    updatedArtifacts: CreationArtifactDto[];
  }> {
    const res = await this.request<{
      session: CreationSessionDto;
      artifact: CreationArtifactDto;
      updatedArtifacts: CreationArtifactDto[];
    }>(`/creation-sessions/${sessionId}/artifacts/${artifactId}`, {
      method: "PATCH",
      body: input,
    });
    return res.data;
  }

  async approveCreationArtifact(
    sessionId: string,
    artifactId: string,
    input: ApproveCreationArtifactRequest,
  ): Promise<{
    session: CreationSessionDto;
    artifact: CreationArtifactDto | null;
    nextStage: string;
    generationRunId: string | null;
    approvalKind: string;
  }> {
    const res = await this.request<{
      session: CreationSessionDto;
      artifact: CreationArtifactDto | null;
      nextStage: string;
      generationRunId: string | null;
      approvalKind: string;
    }>(`/creation-sessions/${sessionId}/artifacts/${artifactId}/approve`, {
      method: "POST",
      body: input,
    });
    return res.data;
  }

  async authorizeUniverseCreation(
    sessionId: string,
    input: AuthorizeUniverseCreationRequest,
  ): Promise<{
    session: CreationSessionDto;
    authorization: UniverseCreationAuthorization | null;
    universeId: string;
    generationRunId: string;
    deduplicated: boolean;
  }> {
    const res = await this.request<{
      session: CreationSessionDto;
      authorization: UniverseCreationAuthorization | null;
      universeId: string;
      generationRunId: string;
      deduplicated: boolean;
    }>(`/creation-sessions/${sessionId}/authorize-universe`, {
      method: "POST",
      body: input,
    });
    return res.data;
  }

  async reviseCreationArtifact(
    sessionId: string,
    artifactId: string,
    input: ReviseCreationArtifactRequest,
  ): Promise<
    | SendCreationMessageResponse
    | { session: CreationSessionDto; artifact: CreationArtifactDto | null; jobEnqueued: boolean }
  > {
    const res = await this.request<
      | SendCreationMessageResponse
      | { session: CreationSessionDto; artifact: CreationArtifactDto | null; jobEnqueued: boolean }
    >(`/creation-sessions/${sessionId}/artifacts/${artifactId}/revise`, {
      method: "POST",
      body: input,
    });
    return res.data;
  }

  async approveChangePlan(
    sessionId: string,
    planId: string,
    input?: DecideChangePlanRequest,
  ): Promise<{ changePlan: StoryChangePlan; jobEnqueued: boolean }> {
    const res = await this.request<{ changePlan: StoryChangePlan; jobEnqueued: boolean }>(
      `/creation-sessions/${sessionId}/change-plans/${planId}/approve`,
      {
        method: "POST",
        body: input ?? {},
      },
    );
    return res.data;
  }

  async rejectChangePlan(
    sessionId: string,
    planId: string,
    input?: DecideChangePlanRequest,
  ): Promise<{ changePlan: StoryChangePlan }> {
    const res = await this.request<{ changePlan: StoryChangePlan }>(
      `/creation-sessions/${sessionId}/change-plans/${planId}/reject`,
      {
        method: "POST",
        body: input ?? {},
      },
    );
    return res.data;
  }

  async pauseCreationSession(sessionId: string): Promise<{
    session: CreationSessionDto;
    message: CreationMessageDto;
  }> {
    const res = await this.request<{ session: CreationSessionDto; message: CreationMessageDto }>(
      `/creation-sessions/${sessionId}/pause`,
      { method: "POST", body: {} },
    );
    return res.data;
  }

  async selectAlternative(
    sessionId: string,
    input: SelectAlternativeRequest,
  ): Promise<SendCreationMessageResponse> {
    const res = await this.request<SendCreationMessageResponse>(
      `/creation-sessions/${sessionId}/alternatives/select`,
      {
        method: "POST",
        body: input,
      },
    );
    return res.data;
  }

  async undoCreationMutation(
    sessionId: string,
    input?: UndoCreationMutationRequest,
  ): Promise<{
    undone: boolean;
    idempotentReplay: boolean;
    session: CreationSessionDto;
    restoredArtifact: CreationArtifactDto | null;
    revertedRevision: number | null;
    targetRevision: number | null;
  }> {
    const res = await this.request<{
      undone: boolean;
      idempotentReplay: boolean;
      session: CreationSessionDto;
      restoredArtifact: CreationArtifactDto | null;
      revertedRevision: number | null;
      targetRevision: number | null;
    }>(`/creation-sessions/${sessionId}/undo`, {
      method: "POST",
      body: input ?? {},
    });
    return res.data;
  }

  async resumeCreationSession(sessionId: string): Promise<{
    session: CreationSessionDto;
    message: CreationMessageDto;
  }> {
    const res = await this.request<{ session: CreationSessionDto; message: CreationMessageDto }>(
      `/creation-sessions/${sessionId}/resume`,
      { method: "POST", body: {} },
    );
    return res.data;
  }

  async getCreationProgress(sessionId: string): Promise<CreationProgressEvent> {
    const res = await this.request<CreationProgressEvent>(
      `/creation-sessions/${sessionId}/progress`,
    );
    return res.data;
  }

  streamCreationEventsUrl(sessionId: string): string {
    return `${this.getApiBaseUrl()}/api/v1/creation-sessions/${sessionId}/events`;
  }
}

export const apiClient = new StoryEngineApiClient(
  process.env["NEXT_PUBLIC_API_URL"] ?? "http://localhost:4000",
);
